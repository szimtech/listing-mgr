# Hirdetéskezelő

Chrome-oldalsáv hirdetési piszkozatok előkészítéséhez és vételi keresésekhez a Jófogáson, a HardverAprón, a Facebook Marketplace-en és a Vinteden.

## Telepítés

Chrome 116 vagy újabb verzióban nyisd meg a `chrome://extensions` oldalt, kapcsold be a fejlesztői módot, és töltsd be kicsomagolt bővítményként az `examples/listing-chrome` mappát. Ha a bővítmény már telepítve van, töltsd újra. Az ikonra kattintva megnyílik az oldalsáv.

## Használat

- Válassz készlettételt vagy adj meg saját termékadatokat és fotókat. A bővítmény az azonosítható üres mezőket tölti ki a bejelentkezett piactéri felületeken, a többlépéses űrlap következő lépésein is. A hirdetést nem küldi be; beküldés előtt ellenőrizd a fotókat, a kategóriát és a kötelező mezőket.
- A vételi kereséseket elmentheted, módosíthatod, újrafuttathatod és törölheted. Az eladási árjavaslat legalább három egyértelmű forintárból számol. A forráslinken ellenőrizhető az ár és az elérhetőség.
- A keresőbeállításoknál saját Bright Data API-kulcs és aktív SERP-zóna vagy saját Exa API-kulcs adható meg. A kulcsokat a bővítmény az aktuális Chrome-munkamenetben tárolja.
- A feladott hirdetés linkje felismerhető átirányítás után automatikusan, az aktív hirdetési lapról pedig kézzel menthető. A helyi Eladva jelölés mellett a piactéri állapot a megnyitott hirdetésben kezelhető.

## Automatikus hirdetésjavaslat ChatGPT-vel

1. A `chrome://extensions` oldalon másold ki a Hirdetéskezelő 32 karakteres bővítmény-azonosítóját.
2. Node.js 20 vagy újabb verzióval indítsd a repó gyökeréből a helyi segédet: `node tools/chatgpt-bridge.mjs BŐVÍTMÉNY_AZONOSÍTÓ`.
3. Az oldalsávban válaszd a **Continue with ChatGPT** gombot, majd hagyd jóvá a ChatGPT-csomagod használatát. Ha elérhetők a modellek, válassz egy fotót is fogadó modellt, és kattints az **Üres termékmezők kitöltése** gombra.

A segéd a hivatalos loopback OAuth-folyamatot és a Responses API-t használja. Az OAuth-token a futó segéd memóriájában marad. A segéd újraindítása vagy a munkamenet lejárta után újra be kell lépni. Az állandó telepítésazonosító és a regisztráció adatai a saját gépen, a `~/.listing-manager` mappában maradnak.

## Új piactér hozzáadása

A piacterek közös leírója az `examples/listing-chrome/marketplaces.js` fájlban van. Az oldalsáv célmezői, az árkutatás domainlistája és a feladási lap ellenőrzése ezt használják. Új piactérnél add meg a feladási és a nyilvános hirdetési útvonalakat, a minimális HTTPS-engedélyt a manifestben, és ellenőrizd a mezőkitöltést az élő űrlapon. A feladás utáni linkfigyelés külön piactéri ellenőrzést igényel.
