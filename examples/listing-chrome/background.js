chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true}).catch(console.error);

importScripts("listing-url.js");

let trackingQueue = Promise.resolve();
function isListingForm(rawUrl) {
    if (!rawUrl) return false;
    const url = new URL(rawUrl);
    return (
        (url.origin === "https://www.jofogas.hu" && /^\/ai\/form\/\d+\/?$/.test(url.pathname)) ||
        (url.origin === "https://hardverapro.hu" && url.pathname === "/hirdetesfeladas/uj.php")
    );
}

function updateTracking(operation) {
    const next = trackingQueue.then(operation);
    trackingQueue = next.catch(console.error);
    return next;
}

async function savePublished(rawUrl, title) {
    const url = publishedListingUrl(rawUrl);
    if (!url) throw Error("Az oldalon nem található menthető piactéri hirdetéslink.");
    const {published = {}} = await chrome.storage.local.get("published");
    published[url] ??= {url, title: String(title || "").slice(0, 120), savedAt: Date.now(), sold: false};
    await chrome.storage.local.set({published});
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === "get-listing-draft") {
        if (!sender.tab || sender.frameId !== 0 || !isListingForm(sender.url)) {
            respond({draft: null});
            return;
        }
        const key = `listingDraft:${sender.tab.id}`;
        Promise.all([chrome.storage.session.get(key), chrome.storage.session.get("photos")])
            .then(([values, photoValues]) => {
                const draft = values[key];
                if (!draft || Date.now() - draft.savedAt > 30 * 60 * 1000) {
                    chrome.storage.session.remove(key);
                    respond({draft: null});
                    return;
                }
                respond({draft: {...draft, photos: draft.photosApplied ? [] : (photoValues.photos ?? [])}});
            })
            .catch(() => respond({draft: null}));
        return true;
    }
    if (message?.type === "listing-photos-applied") {
        if (!sender.tab || sender.frameId !== 0 || !isListingForm(sender.url)) {
            respond({ok: false});
            return;
        }
        const key = `listingDraft:${sender.tab.id}`;
        chrome.storage.session
            .get(key)
            .then((values) => {
                const draft = values[key];
                if (draft) {
                    draft.photosApplied = true;
                    return chrome.storage.session.set({[key]: draft});
                }
            })
            .then(
                () => respond({ok: true}),
                () => respond({ok: false})
            );
        return true;
    }
    if (message?.type === "watch-publication") {
        const tab = sender.tab;
        if (!tab || sender.frameId !== 0 || !sender.url) return;
        const url = new URL(sender.url);
        const jofogas = url.origin === "https://www.jofogas.hu" && /^\/ai\/form\/\d+\/?$/.test(url.pathname);
        const hardverapro = url.origin === "https://hardverapro.hu" && url.pathname === "/hirdetesfeladas/uj.php";
        if (!jofogas && !hardverapro) return;
        updateTracking(async () => {
            await chrome.storage.session.set({
                [`publication:${tab.id}`]: {
                    host: url.hostname,
                    title: message.title,
                    startedAt: Date.now()
                }
            });
        }).then(
            () => respond({ok: true}),
            () => respond({ok: false})
        );
        return true;
    }
    if (sender.tab || !sender.url?.startsWith(chrome.runtime.getURL("popup.html"))) return;
    if (!["save-published", "toggle-sold"].includes(message?.type)) return;
    updateTracking(async () => {
        if (message.type === "save-published") {
            const [tab] = await chrome.tabs.query({currentWindow: true, active: true});
            await savePublished(tab?.url, tab?.title);
            return;
        }
        const {published = {}} = await chrome.storage.local.get("published");
        const saved = published[message.url];
        if (!saved) throw Error("A mentett hirdetés már nem érhető el.");
        saved.sold = !saved.sold;
        await chrome.storage.local.set({published});
    }).then(
        () => respond({ok: true}),
        (error) => respond({error: error.message})
    );
    return true;
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.url && !isListingForm(change.url)) {
        updateTracking(() => chrome.storage.session.remove(`listingDraft:${tabId}`));
    }
    if (change.status !== "complete" || !tab.url) return;
    updateTracking(async () => {
        const key = `publication:${tabId}`;
        const pending = (await chrome.storage.session.get(key))[key];
        if (!pending) return;
        if (Date.now() - pending.startedAt > 120_000) {
            await chrome.storage.session.remove(key);
            return;
        }
        const url = publishedListingUrl(tab.url);
        if (!url || new URL(tab.url).hostname.replace(/^www\./, "") !== pending.host.replace(/^www\./, "")) return;
        await savePublished(url, pending.title || tab.title);
        await chrome.storage.session.remove(key);
    });
});

chrome.tabs.onRemoved.addListener((tabId) => {
    updateTracking(() => chrome.storage.session.remove([`publication:${tabId}`, `listingDraft:${tabId}`]));
});
