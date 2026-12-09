"use strict";

const ListingSearch = (() => {
    const domains = {jofogas: "jofogas.hu", hardverapro: "hardverapro.hu"};
    const keyInput = document.getElementById("exa-key");

    chrome.storage.session.get("exaKey").then(({exaKey}) => {
        if (!keyInput.value) keyInput.value = exaKey ?? "";
    }).catch(() => {});

    keyInput.addEventListener("change", () => {
        chrome.storage.session.set({exaKey: keyInput.value.trim()}).catch(error => {
            document.getElementById("search-status").textContent = error.message;
        });
    });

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

    async function findOffers(query, selected = Object.keys(domains)) {
        const key = keyInput.value.trim();
        if (!key) {
            document.getElementById("research-settings").open = true;
            throw Error("Adj meg egy Exa API-kulcsot a beállításoknál.");
        }
        await chrome.storage.session.set({exaKey: key});
        const includeDomains = [...new Set(selected.map(site => domains[site]).filter(Boolean))];
        const response = await fetch("https://api.exa.ai/search", {
            method: "POST",
            headers: {"Content-Type": "application/json", "x-api-key": key},
            signal: AbortSignal.timeout(25000),
            body: JSON.stringify({
                query: `Magyarország, eladó ${query.trim().slice(0, 250)}, termékhirdetés, ár Ft-ban`,
                type: "auto",
                numResults: 12,
                includeDomains: includeDomains.length ? includeDomains : Object.values(domains),
                contents: {highlights: true}
            })
        });
        if (!response.ok) throw Error(`Exa-keresési hiba (HTTP ${response.status}).`);
        const payload = await response.json();
        if (!Array.isArray(payload.results)) throw Error("Az Exa válaszában nincs találati lista.");
        const offers = new Map();
        for (const result of payload.results) {
            const offer = parseOffer(result);
            if (offer && (!offers.has(offer.url) || (offers.get(offer.url).price === null && offer.price !== null))) {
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
    searchStatus.textContent = "Ajánlatok keresése az Exával…";
    try {
        const offers = await ListingSearch.findOffers(query);
        const count = ListingSearch.renderOffers(results, offers, budget);
        searchStatus.textContent = count
            ? `${count} találat. Az aktív állapotot és az árat a hirdetésben ellenőrizd.`
            : "Nem találtam megjeleníthető ajánlatot a megadott feltételekkel.";
    } catch (error) {
        searchStatus.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});
refreshSavedSearches().catch(error => { searchStatus.textContent = error.message; });
