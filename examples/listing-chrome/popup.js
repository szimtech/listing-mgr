const input = document.getElementById("draft");
const button = document.getElementById("fill");
const output = document.getElementById("result");

input.addEventListener("change", () => { button.disabled = !input.files.length; });
button.addEventListener("click", async () => {
    button.disabled = true;
    try {
        const file = input.files[0];
        if (!file || file.size > 20_000_000) throw Error("Érvénytelen hirdetésfájl.");
        const payload = JSON.parse(await file.text());
        const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
        const [{result}] = await chrome.scripting.executeScript({
            target: {tabId: tab.id},
            func: fillListing,
            args: [payload]
        });
        output.textContent = result;
    } catch (error) {
        output.textContent = error.message || "A lap nem érhető el.";
    } finally {
        button.disabled = !input.files.length;
    }
});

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

    const fileFields = [...document.querySelectorAll('input[type="file"]')].filter(field => !field.disabled);
    if (fileFields.length === 1 && Array.isArray(photos) && photos.length > 0
        && (fileFields[0].multiple || photos.length === 1) && !fileFields[0].files.length) {
        const transfer = new DataTransfer();
        photos.slice(0, 8).forEach((photo, index) => {
            const bytes = Uint8Array.from(atob(photo), char => char.charCodeAt(0));
            transfer.items.add(new File([bytes], `foto-${index + 1}.jpg`, {type: "image/jpeg"}));
        });
        fileFields[0].files = transfer.files;
        fileFields[0].dispatchEvent(new Event("change", {bubbles: true}));
        filled.push("fotók");
    }
    return filled.length ? `Kitöltve: ${filled.join(", ")}. Ellenőrizd az adatokat és folytasd a piactér űrlapján.`
        : "Ezen a lépésen nem találtam üres, azonosítható mezőt.";
}
