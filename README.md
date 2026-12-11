# Hirdetéskezelő

Chrome-oldalsáv hirdetési piszkozatok előkészítéséhez és vételi keresésekhez a Jófogáson és a HardverAprón.

## Telepítés

Chrome 116 vagy újabb verzióban nyisd meg a `chrome://extensions` oldalt, kapcsold be a fejlesztői módot, és töltsd be kicsomagolt bővítményként az `examples/listing-chrome` mappát. Ha a bővítmény már telepítve van, töltsd újra. Az ikonra kattintva megnyílik az oldalsáv.

## Használat

- Válassz készlettételt vagy adj meg saját termékadatokat és fotókat. A bővítmény az azonosítható üres mezőket tölti ki a bejelentkezett piactéri felületeken. A végleges beküldés előtt ellenőrizd a fotókat, a kategóriát és a kötelező mezőket.
- A vételi kereséseket elmentheted, módosíthatod, újrafuttathatod és törölheted. Az eladási árjavaslat legalább három egyértelmű forintárból számol. A forráslinken ellenőrizhető az ár és az elérhetőség.
- A keresőbeállításoknál saját Bright Data API-kulcs és aktív SERP-zóna vagy saját Exa API-kulcs adható meg. A kulcsokat a bővítmény az aktuális Chrome-munkamenetben tárolja.
- A feladott hirdetés linkje felismerhető átirányítás után automatikusan, az aktív hirdetési lapról pedig kézzel menthető. A helyi Eladva jelölés mellett a piactéri állapot a megnyitott hirdetésben kezelhető.
