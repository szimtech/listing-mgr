"use strict";

const ListingSearch = (() => {
    const domains = {jofogas: "jofogas.hu", hardverapro: "hardverapro.hu"};
    const provider = document.getElementById("search-provider");
    const brightKey = document.getElementById("bright-key");
    const brightZone = document.getElementById("bright-zone");
    const exaKey = document.getElementById("exa-key");

    function showProvider() {
        document.getElementById("bright-settings").hidden = provider.value !== "bright";
        document.getElementById("exa-settings").hidden = provider.value !== "exa";
    }

    function showSettingsError(error) {
        document.getElementById("search-status").textContent = error.message;
    }

    Promise.all([
        chrome.storage.session.get(["brightKey", "exaKey"]),
        chrome.storage.local.get(["searchProvider", "brightZone"])
    ]).then(([keys, preferences]) => {
        if (!brightKey.value) brightKey.value = keys.brightKey ?? "";
        if (!exaKey.value) exaKey.value = keys.exaKey ?? "";
        if (!brightZone.value) brightZone.value = preferences.brightZone ?? "";
        provider.value = preferences.searchProvider === "exa" ? "exa" : "bright";
        showProvider();
    }).catch(showSettingsError);

    provider.addEventListener("change", () => {
        showProvider();
        chrome.storage.local.set({searchProvider: provider.value}).catch(showSettingsError);
    });

    for (const [name, input] of Object.entries({brightKey, exaKey})) {
        input.addEventListener("change", () => {
            chrome.storage.session.set({[name]: input.value.trim()}).catch(showSettingsError);
        });
    }
    brightZone.addEventListener("change", () => {
        chrome.storage.local.set({brightZone: brightZone.value.trim()}).catch(showSettingsError);
    });

    function missingSettings(message) {
        document.getElementById("research-settings").open = true;
        return Error(message);
    }

    async function request(endpoint, headers, body, service) {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {"Content-Type": "application/json", ...headers},
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify(body)
        });
        if (!response.ok) {
            const code = response.headers.get("x-brd-err-code") ?? response.headers.get("x-brd-error-code");
            const detail = code && /^[a-z0-9_-]{1,60}$/i.test(code) ? ` (${code})` : "";
            const hint = service === "Bright Data" && [401, 403].includes(response.status)
                ? " Ellenőrizd, hogy a kulcs a zónához tartozik, és az aktív zóna típusa SERP API." : "";
            throw Object.assign(Error(`${service} keresési hiba (HTTP ${response.status})${detail}.${hint}`),
                {status: response.status});
        }
        return response.json();
    }

    async function searchBright(query, includeDomains) {
        const key = brightKey.value.trim();
        const enteredZone = brightZone.value.trim();
        const zone = enteredZone.match(/^brd-customer-[a-z0-9_-]+?-zone-([a-z0-9_-]+)$/i)?.[1] ?? enteredZone;
        if (!key || !zone) throw missingSettings("Add meg a Bright Data API-kulcsot és a SERP API-zóna nevét.");
        const url = new URL("https://www.google.com/search");
        const sites = includeDomains.map(domain => `site:${domain}`).join(" OR ");
        url.search = new URLSearchParams({q: `${query} eladó (${sites})`, hl: "hu", gl: "hu", brd_json: "1"});
        const payload = await request("https://ub.api.brightdata.com/request", {Authorization: `Bearer ${key}`},
            {zone, url: url.href, format: "raw"}, "Bright Data");
        const organic = Array.isArray(payload.organic) ? payload.organic
            : Array.isArray(payload.results) ? payload.results.filter(item => item?.type === "organic") : null;
        if (!organic) throw Error("A Bright Data válaszában nincs organikus találati lista.");
        return organic.map(item => ({
            title: item?.title, url: item?.link ?? item?.url,
            highlights: [item?.description, item?.snippet]
        }));
    }

    async function searchExa(query, includeDomains) {
        const key = exaKey.value.trim();
        if (!key) throw missingSettings("Adj meg egy Exa API-kulcsot a beállításoknál.");
        const payload = await request("https://api.exa.ai/search", {"x-api-key": key}, {
            query: `Magyarország, eladó ${query}, termékhirdetés, ár Ft-ban`,
            type: "lite",
            numResults: 10,
            includeDomains,
            contents: {highlights: true}
        }, "Exa");
        if (!Array.isArray(payload.results)) throw Error("Az Exa válaszában nincs találati lista.");
        return payload.results;
    }

    function parseOffer(result) {
        if (!result || typeof result.title !== "string" || typeof result.url !== "string") return null;
        let url;
        try { url = new URL(result.url); } catch { return null; }
        if (url.protocol !== "https:" || url.username || url.password) return null;
        const host = url.hostname.replace(/^www\./, "");
        const isListing = (host === domains.hardverapro && /^\/apro\/[^/]+(?:\/|$)/.test(url.pathname))
            || ((host === domains.jofogas || host.endsWith(".jofogas.hu")) && /[_-]\d+\.html?$/i.test(url.pathname));
        if (!isListing) return null;
        url.search = "";
        url.hash = "";
        const highlights = Array.isArray(result.highlights) ? result.highlights.filter(x => typeof x === "string") : [];
        const evidence = [result.title, ...highlights].join("\n");
        if (/\b(?:elkelt|eladva|inaktív|törölt hirdetés|jegelve)\b/iu.test(result.title)
            || /(?:a hirdetés (?:már nem elérhető|elkelt|inaktív)|az apróhirdetés (?:inaktív|törölve lett))/iu.test(evidence)) {
            return null;
        }
        const prices = new Set([...evidence.matchAll(/(?<![\d.,-])(\d{1,3}(?:[ .\u00a0\u202f]\d{3})+|\d{3,8})(?!\d)\s*(?:Ft|HUF)(?!\p{L})/giu)]
            .map(match => Number(match[1].replace(/\D/g, ""))).filter(price => price > 0));
        return {url: url.href, title: result.title.trim(), price: prices.size === 1 ? [...prices][0] : null};
    }

    async function findOffers(query, selected = Object.keys(domains), onFallback = () => {}) {
        const requestedDomains = [...new Set(selected.map(site => domains[site]).filter(Boolean))];
        const includeDomains = requestedDomains.length ? requestedDomains : Object.values(domains);
        const search = provider.value === "exa" ? searchExa : searchBright;
        const term = query.trim().slice(0, 250);
        let results;
        try {
            results = await search(term, includeDomains);
        } catch (error) {
            if (search !== searchBright || ![401, 403].includes(error.status) || !exaKey.value.trim()) throw error;
            onFallback();
            results = await searchExa(term, includeDomains);
        }
        const offers = new Map();
        for (const result of results) {
            const offer = parseOffer(result);
            const host = offer && new URL(offer.url).hostname;
            if (offer && includeDomains.some(domain => host === domain || host.endsWith(`.${domain}`))
                && (!offers.has(offer.url) || (offers.get(offer.url).price === null && offer.price !== null))) {
                offers.set(offer.url, offer);
            }
        }
        return [...offers.values()].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    }

    function estimatePrice(prices, urgency) {
        if (prices.length < 3) return null;
        const sorted = [...prices].sort((a, b) => a - b);
        const index = (sorted.length - 1) * ({quick: .25, balanced: .5, higher: .75}[urgency] ?? .5);
        const low = sorted[Math.floor(index)];
        const high = sorted[Math.ceil(index)];
        return Math.round(low + (high - low) * (index % 1));
    }

    function renderOffers(container, offers, budget = null) {
        container.replaceChildren();
        let count = 0;
        for (const offer of offers) {
            if (budget !== null && offer.price !== null && offer.price > budget) continue;
            const row = document.createElement("li");
            const link = document.createElement("a");
            link.href = offer.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = offer.title || new URL(offer.url).hostname;
            const price = offer.price === null ? "Ár nem egyértelmű" : `${offer.price.toLocaleString("hu-HU")} Ft`;
            row.append(link, ` · ${price}`);
            container.append(row);
            count += 1;
        }
        return count;
    }

    return {findOffers, estimatePrice, renderOffers};
})();

const searchForm = document.getElementById("searches");
const savedSearch = document.getElementById("saved-search");
const searchStatus = document.getElementById("search-status");
const deleteSearch = document.getElementById("delete-search");
const saveSearch = document.getElementById("save-search");

function searchValues() {
    const data = new FormData(searchForm);
    return {query: String(data.get("query") ?? "").trim(), budget: Number(data.get("budget")) || null};
}

function showSavedSearch(search) {
    searchForm.elements.namedItem("query").value = search?.query ?? "";
    searchForm.elements.namedItem("budget").value = search?.budget ?? "";
    deleteSearch.disabled = !search;
}

async function savedSearches() {
    return (await chrome.storage.local.get("savedSearches")).savedSearches ?? [];
}

async function refreshSavedSearches(id = "") {
    const searches = await savedSearches();
    savedSearch.replaceChildren(new Option("Új keresés", ""));
    for (const search of searches) savedSearch.add(new Option(search.query, search.id));
    savedSearch.value = id;
    showSavedSearch(searches.find(search => search.id === id));
}

savedSearch.addEventListener("change", () => refreshSavedSearches(savedSearch.value).catch(error => {
    searchStatus.textContent = error.message;
}));

async function changeSavedSearch(remove) {
    if (!remove && !searchForm.reportValidity()) return;
    const id = savedSearch.value || crypto.randomUUID();
    const values = searchValues();
    if (!remove && !values.query) return;
    saveSearch.disabled = true;
    deleteSearch.disabled = true;
    try {
        const searches = await savedSearches();
        const updated = searches.filter(search => search.id !== id);
        if (!remove) updated.push({...values, id});
        await chrome.storage.local.set({savedSearches: updated});
        await refreshSavedSearches(remove ? "" : id);
        searchStatus.textContent = remove ? "Keresés törölve." : "Keresés mentve.";
    } catch (error) {
        searchStatus.textContent = error.message;
        deleteSearch.disabled = !savedSearch.value;
    } finally {
        saveSearch.disabled = false;
    }
}
saveSearch.addEventListener("click", () => changeSavedSearch(false));
deleteSearch.addEventListener("click", () => changeSavedSearch(true));

searchForm.addEventListener("submit", async event => {
    event.preventDefault();
    const {query, budget} = searchValues();
    if (!query) return;
    const button = event.submitter ?? searchForm.querySelector('button[type="submit"]');
    const results = document.getElementById("search-results");
    button.disabled = true;
    results.replaceChildren();
    searchStatus.textContent = "Ajánlatok keresése…";
    try {
        let fallback = false;
        const offers = await ListingSearch.findOffers(query, undefined, () => { fallback = true; });
        const count = ListingSearch.renderOffers(results, offers, budget);
        searchStatus.textContent = count
            ? `${fallback ? "Exa tartalékkeresés · " : ""}${count} találat. Az aktív állapotot és az árat a hirdetésben ellenőrizd.`
            : "Nem találtam megjeleníthető ajánlatot a megadott feltételekkel.";
    } catch (error) {
        searchStatus.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});
refreshSavedSearches().catch(error => { searchStatus.textContent = error.message; });
