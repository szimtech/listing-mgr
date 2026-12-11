"use strict";

// Add a marketplace here and grant only its HTTPS origins in the manifest.
// The listing route must identify a public detail page, never a search or editor.
const marketplaces = Object.freeze({
    jofogas: {
        name: "Jófogás", domain: "jofogas.hu",
        url: "https://www.jofogas.hu/ai/form/0", path: /^\/ai\/form\/\d+\/?$/,
        titleFallbackPath: "/ai/form/0",
        listingPath: /[_-]\d+\.html?$/i
    },
    hardverapro: {
        name: "HardverApró", domain: "hardverapro.hu",
        url: "https://hardverapro.hu/hirdetesfeladas/uj.php", path: /^\/hirdetesfeladas\/uj\.php$/,
        richTextFallback: true,
        listingPath: /^\/apro\/[^/]+(?:\/index\.html|\/)?$/
    }
});
