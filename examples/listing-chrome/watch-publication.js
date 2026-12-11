"use strict";

if (!globalThis.listingPublicationWatcher) {
    globalThis.listingPublicationWatcher = true;
    document.addEventListener("click", event => {
        const button = event.target instanceof Element
            ? event.target.closest("button, input[type=submit], [role=button]") : null;
        if (!button) return;
        const label = (button.value || button.textContent || "").trim();
        if (!/^feladom a hirdetést[!.]?$/iu.test(label)) return;
        const title = document.querySelector("h1")?.textContent?.trim() || "";
        chrome.runtime.sendMessage({type: "watch-publication", title}).catch(() => {});
    }, true);
}
