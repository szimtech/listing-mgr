'use strict';

// Add a marketplace here and grant only its HTTPS origins in the manifest.
// The listing route must identify a public detail page, never a search or editor.
const marketplaces = Object.freeze({
  jofogas: {
    name: 'Jófogás',
    domain: 'jofogas.hu',
    url: 'https://www.jofogas.hu/ai/form/0',
    path: /^\/ai\/form\/\d+\/?$/,
    titleFallbackPath: '/ai/form/0',
    categoryButtons: true,
    listingPath: /[_-]\d+\.html?$/i,
  },
  hardverapro: {
    name: 'HardverApró',
    domain: 'hardverapro.hu',
    url: 'https://hardverapro.hu/hirdetesfeladas/uj.php',
    categoryTreeUrl: 'https://hardverapro.hu/muvelet/apro_konyvtar/listaz.php',
    hierarchicalCategoryButtons: true,
    path: /^\/hirdetesfeladas\/uj\.php$/,
    richTextFallback: true,
    listingPath: /^\/apro\/[^/]+(?:\/index\.html|\/)?$/,
  },
  facebook: {
    name: 'Facebook Marketplace',
    domain: 'facebook.com',
    url: 'https://www.facebook.com/marketplace/create/item',
    path: /^\/marketplace\/create\/item\/?$/,
    listingPath: /^\/marketplace\/item\/\d+\/?$/,
    facebookMarketplace: true,
  },
  vinted: {
    name: 'Vinted',
    domain: 'vinted.hu',
    url: 'https://www.vinted.hu/items/new',
    path: /^\/items\/new\/?$/,
    vintedMarketplace: true,
  },
});

function hardveraproCategoryPathsFromResponse(data) {
  if (!data || !data.list || !data.tree || typeof data.list !== 'object' || typeof data.tree !== 'object') {
    throw Error('A HardverApró kategóriafája nem olvasható.');
  }
  const paths = [];
  const decodeTitle = (title) => {
    let decoded = title;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const next = new DOMParser().parseFromString(decoded, 'text/html').documentElement.textContent;
      if (!next || next === decoded) break;
      decoded = next;
    }
    return decoded.trim();
  };
  const visit = (branch, parents) => {
    const children = Object.entries(branch ?? {}).sort(
      ([leftId], [rightId]) => (data.list[leftId]?.ord ?? 0) - (data.list[rightId]?.ord ?? 0),
    );
    for (const [id, descendants] of children) {
      const title = data.list[id]?.title;
      if (typeof title !== 'string' || !title.trim()) continue;
      const path = [...parents, decodeTitle(title)];
      if (descendants && typeof descendants === 'object' && Object.keys(descendants).length) {
        visit(descendants, path);
      } else {
        paths.push(path.join(' > '));
      }
    }
  };
  visit(data.tree, []);
  if (!paths.length) throw Error('A HardverApró kategóriafája üres.');
  return [...new Set(paths)];
}

const jofogasCategories = Object.freeze({
  topLevel: Object.freeze([
    'Ingatlan',
    'Jármű',
    'Állásajánlatok, álláskeresés',
    'Otthon, háztartás',
    'Műszaki cikkek, elektronika',
    'Szabadidő, sport',
    'Divat, ruházat',
    'Üzlet, szolgáltatás',
    'Baba-mama',
  ]),
  coveredRoot: 'Műszaki cikkek, elektronika',
  branches: Object.freeze([
    { name: 'Mobiltelefon, kommunikáció', children: ['Mobiltelefon', 'Tokok és kiegészítők', 'Vezetékes telefon'] },
    {
      name: 'Fényképezőgép, kamera',
      children: [
        'Digitális fényképezők',
        'Filmes fényképezők',
        'Videokamerák',
        'Vakuk, szűrők, lencsék',
        'Objektívek',
        'Videokamera tartozékok',
        'Egyéb kiegészítők',
      ],
    },
    {
      name: 'Videó, audió eszközök',
      children: [
        'DVD és videó lejátszó',
        'Discman, walkman, mp3 lejátszó',
        'Hifi torony, mini hifi',
        'Házi mozi rendszer, erősítő, hangfal',
        'Rádió, lemezjátszó',
        'Fejhallgató, fülhallgató',
        'Egyéb videó, audió',
      ],
    },
    { name: 'TV', children: ['Led-LCD', 'Plazma', 'TV kiegészítők', 'Műholdas eszköz, antenna', 'Egyéb TV'] },
    {
      name: 'Számítástechnika',
      children: [
        'Videókártya',
        'Memória',
        'Processzor, alaplap',
        'Optikai meghajtó',
        'Monitor',
        'Adattároló, merevlemez',
        'Hálózati termék',
        'Alkatrész, kiegészítő',
        'Laptop és kiegészítők',
        'Asztali PC és kiegészítők',
        'Tablet, e-book olvasó és kiegészítők',
        'Szoftver',
      ],
    },
    {
      name: 'Konzol, videojáték',
      children: [
        'Xbox konzol és játékok',
        'Playstation konzol és játékok',
        'Nintendo konzol és játékok',
        'PC játékok',
        'PSP és játékok',
        'Egyéb játékok és konzolok',
      ],
    },
    { name: 'Műszaki, elektronikai alkatrészek', children: ['Kínál', 'Keres'] },
  ]),
});

const jofogasCategoryPaths = Object.freeze(
  jofogasCategories.branches.flatMap((branch) =>
    branch.children.map((category) => `${jofogasCategories.coveredRoot} > ${branch.name} > ${category}`),
  ),
);
