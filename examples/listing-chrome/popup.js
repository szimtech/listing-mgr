const form = document.getElementById("draft");
const button = document.getElementById("fill");
const output = document.getElementById("result");
const photoInput = document.getElementById("photos");
const photoStatus = document.getElementById("photo-status");
const sites = marketplaces;

const marketplaceFields = document.getElementById("marketplaces");
for (const [id, site] of Object.entries(sites)) {
    const target = document.createElement("label");
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.name = id;
    enabled.checked = true;
    target.append(enabled, ` ${site.name}`);
    const category = document.createElement("label");
    const input = document.createElement("input");
    input.name = `${id}Category`;
    input.placeholder = "Kategória neve a legördülő listában";
    category.append(`${site.name} kategória`, input);
    marketplaceFields.append(target, category);
}

let photos = [];
let timer;
let photoUpdate = Promise.resolve();

function readDraft() {
    const data = Object.fromEntries(new FormData(form));
    return {
        listing: Object.fromEntries(["title", "description", "price", "condition", "brand", "model", "location"]
            .map(key => [key, data[key].trim()])),
        urgency: data.urgency,
        sites: Object.keys(sites).filter(key => data[key] === "on"),
        categories: Object.fromEntries(Object.keys(sites).map(key => [key, data[`${key}Category`].trim()]))
    };
}

async function saveDraft() {
    await chrome.storage.local.set({draft: readDraft()});
}

function showError(error) {
    output.textContent = error.message || "A művelet nem sikerült.";
}

form.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => saveDraft().catch(showError), 180);
});

async function savePhotos(files) {
    if (files.length > 8 || files.reduce((total, file) => total + file.size, 0) > 5_000_000) {
        throw Error("Legfeljebb 8 fotó választható ki, összesen 5 MB méretben.");
    }
    const selected = await Promise.all(files.map(file => new Promise((resolve, reject) => {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
            reject(Error("JPEG, PNG vagy WebP képet válassz."));
            return;
        }
        const reader = new FileReader();
        reader.onerror = () => reject(Error("A fotót nem sikerült beolvasni."));
        reader.onload = () => resolve({name: file.name, type: file.type, data: reader.result.split(",")[1]});
        reader.readAsDataURL(file);
    })));
    await chrome.storage.session.set({photos: selected});
    photos = selected;
    photoStatus.textContent = photos.length ? `${photos.length} fotó előkészítve ebben a böngészőmunkamenetben.` : "";
}

photoInput.addEventListener("change", () => {
    const files = Array.from(photoInput.files);
    photoUpdate = photoUpdate.then(() => savePhotos(files)).catch(error => {
        photoInput.value = "";
        showError(error);
    });
});

function matchesSite(raw, site) {
    if (!raw) return false;
    const url = new URL(raw);
    return url.origin === new URL(site.url).origin && site.path.test(url.pathname);
}

async function findTab(site) {
    const matches = (await chrome.tabs.query({currentWindow: true})).filter(tab => matchesSite(tab.url, site));
    const active = matches.find(tab => tab.active);
    if (active) return active;
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) throw Error("Több feladási lap van nyitva. Válaszd ki a használni kívánt fület.");
    const tab = await chrome.tabs.create({url: site.url, active: false});
    for (let attempt = 0; attempt < 50; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 200));
        const current = await chrome.tabs.get(tab.id);
        if (current.status !== "complete") continue;
        if (matchesSite(current.url, site)) return current;
        if (current.url && current.url !== "about:blank") break;
    }
    throw Error("A feladási űrlap nem jelent meg. Ellenőrizd a bejelentkezést a megnyitott lapon.");
}

form.addEventListener("submit", async event => {
    event.preventDefault();
    button.disabled = true;
    const results = [];
    try {
        await photoUpdate;
        const draft = readDraft();
        if (!draft.sites.length || !draft.listing.title || !draft.listing.description) {
            throw Error("Adj meg címet és leírást, és jelölj ki legalább egy piacteret.");
        }
        await saveDraft();
        for (const key of draft.sites) {
            const site = sites[key];
            output.textContent = [...results, `${site.name} előkészítése…`].join("\n");
            try {
                const tab = await findTab(site);
                const [{result}] = await chrome.scripting.executeScript({
                    target: {tabId: tab.id},
                    func: fillListing,
                    args: [{listing: draft.listing, category: draft.categories[key], photos,
                        adapter: {origin: new URL(site.url).origin, path: site.path.source,
                            titleFallbackPath: site.titleFallbackPath, richTextFallback: site.richTextFallback}}]
                });
                results.push(`${site.name} · ${result}`);
            } catch (error) {
                results.push(`${site.name} · ${error.message}`);
            }
        }
        output.textContent = results.join("\n");
    } catch (error) {
        showError(error);
    } finally {
        button.disabled = false;
    }
});

const field = key => form.elements.namedItem(key);

const inventoryItem = document.getElementById("inventory-item");
const inventoryStatus = document.getElementById("inventory-status");
for (const [index, [title, quantity]] of inventory.entries()) {
    inventoryItem.add(new Option(`${title} · ${quantity} db`, String(index)));
}
document.getElementById("load-inventory").addEventListener("click", async () => {
    if (inventoryItem.value === "") return;
    const [title, quantity, quickPrice, askingPrice] = inventory[Number(inventoryItem.value)];
    if (["title", "description", "price", "brand", "model", "location", "condition"].some(key => field(key).value)
        && !confirm("A készlettétel betöltése lecseréli az aktuális piszkozat termékadatait. Folytatod?")) return;
    for (const key of ["brand", "model", "location", "condition", ...Object.keys(sites).map(id => `${id}Category`)]) field(key).value = "";
    field("title").value = title.slice(0, 70);
    field("description").value = title;
    field("price").value = String(field("urgency").value === "quick" ? quickPrice : askingPrice);
    comparableOffers = [];
    document.getElementById("comparables").replaceChildren();
    researchStatus.textContent = "";
    inventoryStatus.textContent = `${quantity} db. Az átvett ár darabár.`;
    await saveDraft();
});

document.getElementById("prepare").addEventListener("click", () => {
    const description = field("description").value.trim();
    if (!description) {
        output.textContent = "Fotó alapján a ChatGPT-kapcsolat használatával töltheted ki az üres termékmezőket.";
        return;
    }
    const firstLine = description.split(/[\n.!?]/)[0].trim();
    if (!field("title").value) field("title").value = firstLine.slice(0, 70);
    if (!field("condition").value) {
        const condition = description.match(/(?:^|\n)\s*(?:állapot\s*:\s*)?(újszerű|használt|hibás|új)\b/iu);
        const option = Array.from(field("condition").options).find(item =>
            item.value.toLocaleLowerCase("hu") === condition?.[1].toLocaleLowerCase("hu"));
        if (option) field("condition").value = option.value;
    }
    saveDraft().catch(showError);
    output.textContent = "Ellenőrizd a cím- és állapotmezőt.";
});

const modelPicker = document.getElementById("chat-model");
const chatStatus = document.getElementById("chat-status");
const signIn = document.getElementById("chat-sign-in");
const suggest = document.getElementById("chat-suggest");

async function chatRequest(path, body) {
    let response;
    try {
        response = await fetch(`http://127.0.0.1:14557${path}`, {
            method: "POST", headers: {"Content-Type": "application/json"},
            body: JSON.stringify(body ?? {})
        });
    } catch { throw Error("Indítsd el a helyi ChatGPT-segédet a telepítési útmutató alapján."); }
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "A ChatGPT művelet nem sikerült.");
    return result;
}

async function refreshChatModels() {
    try {
        const {models} = await chatRequest("/models");
        const selected = modelPicker.value;
        modelPicker.replaceChildren(...models.map(model => new Option(model.name, model.id)));
        if (models.some(model => model.id === selected)) modelPicker.value = selected;
        else {
            const lighter = models.find(model => /^gpt-6-luna$/.test(model.id));
            if (lighter) modelPicker.value = lighter.id;
        }
        suggest.disabled = !models.length;
        chatStatus.textContent = models.length ? "ChatGPT csatlakoztatva." : "Nincs elérhető modell.";
    } catch (error) {
        modelPicker.replaceChildren();
        suggest.disabled = true;
        chatStatus.textContent = error.message;
    }
}

signIn.addEventListener("click", async () => {
    try {
        const result = await chatRequest("/authorize");
        await chrome.tabs.create({url: result.url});
        chatStatus.textContent = "A böngészős jóváhagyás után frissül a modellválasztó.";
        for (let attempt = 0; attempt < 120; attempt += 1) {
            await new Promise(resolve => setTimeout(resolve, 1500));
            const state = await chatRequest("/status");
            if (state.connected) { await refreshChatModels(); return; }
            if (!state.pending) throw Error("A bejelentkezés megszakadt. Indítsd újra a gombbal.");
        }
        throw Error("A bejelentkezés nem fejeződött be időben.");
    } catch (error) { chatStatus.textContent = error.message; }
});
document.getElementById("chat-refresh").addEventListener("click", refreshChatModels);
document.getElementById("chat-sign-out").addEventListener("click", async () => {
    try { await chatRequest("/sign-out"); await refreshChatModels(); }
    catch (error) { chatStatus.textContent = error.message; }
});

suggest.addEventListener("click", async () => {
    const {listing} = readDraft();
    if (!listing.description && !listing.title && !photos.length) {
        chatStatus.textContent = "Adj hozzá fotót vagy leírást.";
        return;
    }
    suggest.disabled = true;
    chatStatus.textContent = "Hirdetésjavaslat készül…";
    try {
        const {suggestion} = await chatRequest("/suggest", {listing, photos, model: modelPicker.value});
        for (const key of ["title", "description", "brand", "model", "condition"]) {
            const value = typeof suggestion[key] === "string" ? suggestion[key].trim() : "";
            if (value && !field(key).value) field(key).value = key === "title" ? value.slice(0, 70) : value;
        }
        await saveDraft();
        chatStatus.textContent = "A javaslat kitöltötte az üres termékmezőket. Ellenőrizd az adatokat.";
    } catch (error) { chatStatus.textContent = error.message; }
    finally { suggest.disabled = false; }
});
refreshChatModels();

const researchButton = document.getElementById("research");
const researchStatus = document.getElementById("research-status");
let comparableOffers = [];
let lastPriceSuggestion = "";

function showPriceSuggestion() {
    const prices = comparableOffers.map(offer => offer.price).filter(Number.isSafeInteger);
    const estimate = ListingSearch.estimatePrice(prices, field("urgency").value);
    if (estimate === null) {
        researchStatus.textContent = "Árjavaslathoz legalább három, egyértelmű árral rendelkező találat kell.";
        return;
    }
    const previousPrice = field("price").value;
    if (!previousPrice || previousPrice === lastPriceSuggestion) {
        field("price").value = lastPriceSuggestion = String(estimate);
        saveDraft().catch(showError);
    }
    researchStatus.textContent = `Javasolt ár: ${estimate.toLocaleString("hu-HU")} Ft, ${prices.length} ajánlat alapján. Ellenőrizd a linkeket.`;
}

field("urgency").addEventListener("change", () => {
    if (comparableOffers.length) showPriceSuggestion();
});

researchButton.addEventListener("click", async () => {
    const {listing, sites: selected} = readDraft();
    const title = /^(?:c[ií]m|hirdet[eé]s|teszt)$/iu.test(listing.title) ? "" : listing.title;
    const identity = [listing.brand, listing.model, title].filter(Boolean).join(" ")
        || listing.description.split("\n")[0].trim();
    if (!identity) { researchStatus.textContent = "Árkutatáshoz előbb adj meg címet vagy modellt."; return; }
    researchButton.disabled = true;
    researchStatus.textContent = "Hasonló hirdetések keresése…";
    const results = document.getElementById("comparables");
    comparableOffers = [];
    results.replaceChildren();
    try {
        let fallback = false;
        comparableOffers = await ListingSearch.findOffers(`${identity} ${listing.condition}`, selected,
            () => { fallback = true; });
        ListingSearch.renderOffers(results, comparableOffers);
        if (!title) field("title").value = identity.slice(0, 70);
        if (!listing.description) field("description").value = [identity, listing.condition].filter(Boolean).join("\n");
        await saveDraft();
        showPriceSuggestion();
        if (fallback) researchStatus.textContent = "Exa tartalékkeresés · " + researchStatus.textContent;
    } catch (error) {
        researchStatus.textContent = error.message;
    } finally {
        researchButton.disabled = false;
    }
});

async function restore() {
    const [{draft}, session] = await Promise.all([
        chrome.storage.local.get("draft"), chrome.storage.session.get("photos")
    ]);
    if (draft) {
        field("urgency").value = draft.urgency ?? "balanced";
        for (const [key, value] of Object.entries(draft.listing)) {
            if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value;
        }
        for (const key of Object.keys(sites)) {
            form.elements.namedItem(key).checked = draft.sites.includes(key);
            form.elements.namedItem(`${key}Category`).value = draft.categories[key] ?? "";
        }
    }
    restorePhotos(session.photos ?? []);
    button.disabled = false;
}

function restorePhotos(savedPhotos) {
    photos = savedPhotos;
    if (photos.length) photoStatus.textContent = `${photos.length} fotó előkészítve ebben a böngészőmunkamenetben.`;
}

restore().catch(showError);

function fillListing({listing, category, photos, adapter}) {
    if (location.origin !== adapter.origin || !new RegExp(adapter.path).test(location.pathname)) {
        return "A lap már nem a bejelentkezett feladási űrlap.";
    }
    if (!listing || typeof listing.title !== "string" || !listing.title.trim()) {
        return "A hirdetés címe hiányzik.";
    }

    const normalize = value => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "")
        .toLowerCase().replace(/\s+/g, " ").trim();
    const visible = field => field.getClientRects().length > 0 && !field.disabled && !field.readOnly;
    const textFields = [...document.querySelectorAll(
        "input:not([type]),input[type=text],input[type=number],textarea,[contenteditable=true]"
    )].filter(visible);
    const labelOf = field => normalize([
        field.getAttribute("aria-label"),
        field.getAttribute("placeholder"),
        field.name,
        field.id,
        ...[...(field.labels ?? [])].map(label => label.textContent),
        field.previousElementSibling?.textContent,
        ...[...(field.parentElement?.querySelectorAll(":scope > label") ?? [])].map(label => label.textContent)
    ].filter(Boolean).join(" "));
    const uniqueField = pattern => {
        const matches = textFields.filter(field => pattern.test(labelOf(field)));
        return matches.length === 1 ? matches[0] : null;
    };
    const filled = [];
    function apply(label, field, value) {
        if (!field || typeof value !== "string" || !value.trim() || String(field.value ?? field.textContent).trim()) return;
        if (field.isContentEditable) {
            field.textContent = value;
        } else {
            const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
        }
        field.dispatchEvent(new Event("input", {bubbles: true}));
        field.dispatchEvent(new Event("change", {bubbles: true}));
        filled.push(label);
    }

    const firstStep = location.pathname.replace(/\/$/, "") === adapter.titleFallbackPath;
    const textInputs = textFields.filter(field => field instanceof HTMLInputElement);
    const title = uniqueField(/hirdetes (neve|cime)|(^|\s)(title|subject)(\s|$)/)
        ?? (firstStep && textInputs.length === 1 ? textInputs[0] : null);
    apply("cím", title, listing.title);
    const editors = textFields.filter(field => field.isContentEditable);
    const description = uniqueField(/leiras|(^|\s)(description|body)(\s|$)/)
        ?? (adapter.richTextFallback && editors.length === 1 ? editors[0] : null);
    apply("leírás", description, listing.description);
    apply("ár", uniqueField(/(^|\s)(ar|price)(\s|$)/), listing.price);
    apply("márka", uniqueField(/(^|\s)(marka|brand)(\s|$)/), listing.brand);
    apply("modell", uniqueField(/(^|\s)(modell|model)(\s|$)/), listing.model);
    apply("település", uniqueField(/(^|\s)(telepules|varos|location)(\s|$)/), listing.location);

    if (typeof category === "string" && category.trim()) {
        const selects = [...document.querySelectorAll("select")].filter(visible).filter(field => /kategoria|category/.test(labelOf(field)));
        if (selects.length === 1) {
            const select = selects[0];
            const matches = [...select.options].filter(option => normalize(option.textContent) === normalize(category));
            if (matches.length === 1 && (!select.value || select.selectedIndex === 0)) {
                select.value = matches[0].value;
                select.dispatchEvent(new Event("change", {bubbles: true}));
                filled.push("kategória");
            }
        }
    }

    if (typeof listing.condition === "string" && listing.condition) {
        const radios = [...document.querySelectorAll('input[type="radio"]')].filter(visible);
        const matches = radios.filter(radio =>
            /allapot|condition/.test(labelOf(radio)) &&
            [...(radio.labels ?? [])].some(label => normalize(label.textContent) === normalize(listing.condition)));
        if (matches.length === 1 && matches[0].name &&
            !radios.some(radio => radio.name === matches[0].name && radio.checked)) {
            matches[0].click();
            if (matches[0].checked) filled.push("állapot");
        }
    }

    const categoryMissing = typeof category === "string" && category.trim() && !filled.includes("kategória");
    const fileFields = [...document.querySelectorAll('input[type="file"]')].filter(field => !field.disabled);
    const hasPhotos = Array.isArray(photos) && photos.length > 0;
    const photoSignature = hasPhotos ? JSON.stringify(photos.map(photo => [photo.name, photo.data.length, photo.data.slice(-32)])) : "";
    const photoField = fileFields.length === 1 ? fileFields[0] : null;
    const photoAlreadyAdded = photoField && photoField.listingPhotoSignature === photoSignature;
    if (hasPhotos && photoField && !photoAlreadyAdded
        && (photoField.multiple || photos.length === 1) && !photoField.files.length) {
        const transfer = new DataTransfer();
        photos.slice(0, 8).forEach(photo => {
            const bytes = Uint8Array.from(atob(photo.data), char => char.charCodeAt(0));
            transfer.items.add(new File([bytes], photo.name, {type: photo.type}));
        });
        photoField.files = transfer.files;
        photoField.listingPhotoSignature = photoSignature;
        photoField.dispatchEvent(new Event("input", {bubbles: true}));
        photoField.dispatchEvent(new Event("change", {bubbles: true}));
        filled.push("fotók");
    }
    const details = [filled.length ? `Kitöltve: ${filled.join(", ")}.`
        : "Ezen a lépésen nem találtam üres, azonosítható mezőt."];
    if (categoryMissing) details.push("A kategóriát ellenőrizd a piactér saját választójában.");
    if (hasPhotos && !photoAlreadyAdded && !filled.includes("fotók")) {
        details.push("A fotókhoz nem találtam használható, üres feltöltőmezőt.");
    }
    return details.join(" ");
}
