"use strict";

const trackingStatus = document.getElementById("tracking-status");

async function trackingAction(message) {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw Error(result?.error ?? "A hirdetés mentése nem sikerült.");
}

async function renderPublished() {
    const {published = {}} = await chrome.storage.local.get("published");
    const list = document.getElementById("published-list");
    list.replaceChildren();
    for (const item of Object.values(published).sort((a, b) => b.savedAt - a.savedAt)) {
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = item.title || item.url;
        const manage = document.createElement("button");
        manage.textContent = "Megnyitás kezeléshez";
        manage.onclick = () => chrome.tabs.create({url: item.url});
        const sold = document.createElement("button");
        sold.textContent = item.sold ? "Helyi státusz visszaállítása" : "Eladva megjelölése itt";
        sold.onclick = () => trackingAction({type: "toggle-sold", url: item.url})
            .catch(error => { trackingStatus.textContent = error.message; });
        row.append(link, item.sold ? " · Eladva" : "", " ", manage, " ", sold);
        list.append(row);
    }
}

document.getElementById("save-active-listing").onclick = async () => {
    try {
        await trackingAction({type: "save-published"});
        trackingStatus.textContent = "A hirdetés linkje elmentve.";
    } catch (error) {
        trackingStatus.textContent = error.message;
    }
};
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.published) renderPublished().catch(console.error);
});
renderPublished().catch(error => { trackingStatus.textContent = error.message; });
