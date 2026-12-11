"use strict";

function publishedListingUrl(raw) {
    let url;
    try { url = new URL(raw); } catch { return null; }
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname.replace(/^www\./, "");
    if (host === "hardverapro.hu" && /^\/apro\/[^/]+(?:\/index\.html|\/)?$/.test(url.pathname)) {
        url.hostname = host;
        url.pathname = url.pathname.replace(/(?:\/index\.html|\/)?$/, "/index.html");
    } else if ((host === "jofogas.hu" || host.endsWith(".jofogas.hu")) && /[_-]\d+\.html?$/i.test(url.pathname)) {
        if (host === "jofogas.hu") url.hostname = "www.jofogas.hu";
    } else {
        return null;
    }
    url.search = "";
    url.hash = "";
    return url.href;
}
