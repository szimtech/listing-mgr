const form = document.getElementById("draft");
const button = document.getElementById("fill");
const output = document.getElementById("result");
const photoInput = document.getElementById("photos");
const photoStatus = document.getElementById("photo-status");
const sites = {
    jofogas: {name: "Jófogás", url: "https://www.jofogas.hu/ai/form/0", path: /^\/ai\/form\/\d+\/?$/},
    hardverapro: {name: "HardverApró", url: "https://hardverapro.hu/hirdetesfeladas/uj.php", path: /^\/hirdetesfeladas\/uj\.php$/}
};

let photos = [];
let timer;
let photoUpdate = Promise.resolve();

function readDraft() {
    const data = Object.fromEntries(new FormData(form));
    return {
        listing: Object.fromEntries(["title", "description", "price", "brand", "model", "location"]
            .map(key => [key, data[key].trim()])),
        sites: Object.keys(sites).filter(key => data[key] === "on"),
        categories: {jofogas: data.jofogasCategory.trim(), hardverapro: data.hardveraproCategory.trim()}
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
                    args: [{listing: draft.listing, category: draft.categories[key], photos}]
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

async function restore() {
    const [{draft}, session] = await Promise.all([
        chrome.storage.local.get("draft"), chrome.storage.session.get("photos")
    ]);
    if (draft) {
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

function fillListing({listing, category, photos}) {
    const site = location.hostname;
    const path = location.pathname;
    const jofogas = site === "www.jofogas.hu" && /^\/ai\/form\/\d+\/?$/.test(path);
    const hardverapro = site === "hardverapro.hu" && path === "/hirdetesfeladas/uj.php";
    if (location.protocol !== "https:" || (!jofogas && !hardverapro)) {
        return "Nyisd meg a Jófogás vagy a HardverApró bejelentkezett feladási űrlapját.";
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

    const firstStep = jofogas && path.replace(/\/$/, "") === "/ai/form/0";
    const textInputs = textFields.filter(field => field instanceof HTMLInputElement);
    const title = uniqueField(/hirdetes (neve|cime)|(^|\s)(title|subject)(\s|$)/)
        ?? (firstStep && textInputs.length === 1 ? textInputs[0] : null);
    apply("cím", title, listing.title);
    const editors = textFields.filter(field => field.isContentEditable);
    const description = uniqueField(/leiras|(^|\s)(description|body)(\s|$)/)
        ?? (hardverapro && editors.length === 1 ? editors[0] : null);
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

    const categoryMissing = typeof category === "string" && category.trim() && !filled.includes("kategória");
    const fileFields = [...document.querySelectorAll('input[type="file"]')].filter(field => !field.disabled);
    const hasPhotos = Array.isArray(photos) && photos.length > 0;
    const photoSignature = hasPhotos ? JSON.stringify(photos.map(photo => [photo.name, photo.data.length, photo.data.slice(-32)])) : "";
    const photoField = fileFields.length === 1 ? fileFields[0] : null;
    const photoAlreadyAdded = photoField && photoField.openClickyPhotoSignature === photoSignature;
    if (hasPhotos && photoField && !photoAlreadyAdded
        && (photoField.multiple || photos.length === 1) && !photoField.files.length) {
        const transfer = new DataTransfer();
        photos.slice(0, 8).forEach(photo => {
            const bytes = Uint8Array.from(atob(photo.data), char => char.charCodeAt(0));
            transfer.items.add(new File([bytes], photo.name, {type: photo.type}));
        });
        photoField.files = transfer.files;
        photoField.openClickyPhotoSignature = photoSignature;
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
