const form = document.getElementById('draft');
const button = document.getElementById('fill');
const output = document.getElementById('result');
const photoInput = document.getElementById('photos');
const photoStatus = document.getElementById('photo-status');
const photoList = document.getElementById('photo-list');
const sites = marketplaces;

const marketplaceFields = document.getElementById('marketplaces');
for (const [id, site] of Object.entries(sites)) {
  const target = document.createElement('label');
  const enabled = document.createElement('input');
  enabled.type = 'checkbox';
  enabled.name = id;
  enabled.checked = true;
  target.append(enabled, ` ${site.name}`);
  const category = document.createElement('label');
  const input = document.createElement('input');
  input.name = `${id}Category`;
  input.placeholder = 'Főkategória > alkategória > kategória';
  category.append(`${site.name} kategória`, input);
  marketplaceFields.append(target, category);
}

let photos = [];
let timer;
let photoUpdate = Promise.resolve();

function readDraft() {
  const data = Object.fromEntries(new FormData(form));
  return {
    listing: Object.fromEntries(
      ['title', 'description', 'price', 'condition', 'brand', 'model', 'location', 'zipcode'].map((key) => [
        key,
        data[key].trim(),
      ]),
    ),
    urgency: data.urgency,
    sites: Object.keys(sites).filter((key) => data[key] === 'on'),
    categories: Object.fromEntries(Object.keys(sites).map((key) => [key, data[`${key}Category`].trim()])),
  };
}

async function saveDraft() {
  await chrome.storage.local.set({ draft: readDraft() });
}
function showError(error) {
  output.textContent = error.message || 'A művelet nem sikerült.';
}

function showPhotoError(error) {
  photoStatus.textContent = error.message || 'A fotót nem sikerült hozzáadni.';
}

form.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => saveDraft().catch(showError), 180);
});

let hardveraproCategoryPathsPromise;
function loadHardveraproCategoryPaths() {
  if (!hardveraproCategoryPathsPromise) {
    hardveraproCategoryPathsPromise = fetch(sites.hardverapro.categoryTreeUrl, {
      headers: { Accept: 'application/json' },
    })
      .then((response) => {
        if (!response.ok) throw Error(`A HardverApró kategóriafa lekérése sikertelen (${response.status}).`);
        return response.json();
      })
      .then(hardveraproCategoryPathsFromResponse)
      .catch((error) => {
        hardveraproCategoryPathsPromise = undefined;
        throw error;
      });
  }
  return hardveraproCategoryPathsPromise;
}

async function savePhotos(files) {
  if (!files.length) return;
  const storedBytes = photos.reduce((total, photo) => {
    const padding = photo.data.endsWith('==') ? 2 : photo.data.endsWith('=') ? 1 : 0;
    return total + Math.floor((photo.data.length * 3) / 4) - padding;
  }, 0);
  if (
    photos.length + files.length > 8 ||
    storedBytes + files.reduce((total, file) => total + file.size, 0) > 5_800_000
  ) {
    throw Error('Legfeljebb 8 fotó választható ki, összesen 5,8 MB méretben.');
  }
  const selected = await Promise.all(
    files.map(
      (file) =>
        new Promise((resolve, reject) => {
          if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            reject(Error('JPEG, PNG vagy WebP képet válassz.'));
            return;
          }
          const reader = new FileReader();
          reader.onerror = () => reject(Error('A fotót nem sikerült beolvasni.'));
          reader.onload = () => resolve({ name: file.name, type: file.type, data: reader.result.split(',')[1] });
          reader.readAsDataURL(file);
        }),
    ),
  );
  const combined = [...photos, ...selected];
  await chrome.storage.session.set({ photos: combined });
  photos = combined;
  renderPhotos();
}

function renderPhotos() {
  photoList.replaceChildren();
  photos.forEach((photo, index) => {
    const item = document.createElement('li');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Eltávolítás';
    remove.addEventListener('click', () => removePhoto(index).catch(showPhotoError));
    item.append(`${photo.name} `, remove);
    photoList.append(item);
  });
  photoStatus.textContent = photos.length ? `${photos.length}/8 fotó előkészítve ebben a böngészőmunkamenetben.` : '';
}

async function removePhoto(index) {
  const remaining = photos.filter((_, itemIndex) => itemIndex !== index);
  await chrome.storage.session.set({ photos: remaining });
  photos = remaining;
  renderPhotos();
}

photoInput.addEventListener('change', () => {
  const files = Array.from(photoInput.files);
  photoUpdate = photoUpdate
    .then(() => savePhotos(files))
    .catch((error) => {
      photoInput.value = '';
      showPhotoError(error);
    })
    .finally(() => {
      photoInput.value = '';
    });
});

function matchesSite(raw, site) {
  if (!raw) return false;
  const url = new URL(raw);
  return url.origin === new URL(site.url).origin && site.path.test(url.pathname);
}

async function findTab(site) {
  const matches = (await chrome.tabs.query({ currentWindow: true })).filter((tab) => matchesSite(tab.url, site));
  const active = matches.find((tab) => tab.active);
  if (active) return active;
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw Error('Több feladási lap van nyitva. Válaszd ki a használni kívánt fület.');
  const tab = await chrome.tabs.create({ url: site.url, active: false });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const current = await chrome.tabs.get(tab.id);
    if (current.status !== 'complete') continue;
    if (matchesSite(current.url, site)) return current;
    if (current.url && current.url !== 'about:blank') break;
  }
  throw Error('A feladási űrlap nem jelent meg. Ellenőrizd a bejelentkezést a megnyitott lapon.');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  const results = [];
  try {
    await photoUpdate;
    const draft = readDraft();
    if (!draft.sites.length || !draft.listing.title || !draft.listing.description) {
      throw Error('Adj meg címet és leírást, és jelölj ki legalább egy piacteret.');
    }
    await saveDraft();
    for (const key of draft.sites) {
      const site = sites[key];
      output.textContent = [...results, `${site.name} előkészítése…`].join('\n');
      try {
        const tab = await findTab(site);
        let categoryPaths = site.categoryButtons ? jofogasCategoryPaths : [];
        let categoryPathWarning = '';
        if (site.categoryButtons && !draft.categories[key]) {
          try {
            const { suggestion } = await chatRequest('/suggest', {
              listing: draft.listing,
              photos,
              model: modelPicker.value,
              categoryPaths: jofogasCategoryPaths,
              hardveraproCategoryPaths: [],
            });
            const suggestedCategory = typeof suggestion.category === 'string' ? suggestion.category.trim() : '';
            if (suggestedCategory) {
              draft.categories[key] = suggestedCategory;
              field('jofogasCategory').value = suggestedCategory;
              await saveDraft();
            } else {
              categoryPathWarning = ' Az AI nem adott Jófogás kategóriaútvonalat.';
            }
          } catch (error) {
            categoryPathWarning = ` A Jófogás kategóriajavaslat nem sikerült: ${error.message}`;
          }
        }
        if (site.hierarchicalCategoryButtons) {
          try {
            categoryPaths = await loadHardveraproCategoryPaths();
            if (!draft.categories[key]) {
              const { suggestion } = await chatRequest('/suggest', {
                listing: draft.listing,
                photos,
                model: modelPicker.value,
                categoryPaths: jofogasCategoryPaths,
                hardveraproCategoryPaths: categoryPaths,
              });
              const suggestedCategory =
                typeof suggestion.hardveraproCategory === 'string' ? suggestion.hardveraproCategory.trim() : '';
              if (suggestedCategory) {
                draft.categories[key] = suggestedCategory;
                field('hardveraproCategory').value = suggestedCategory;
                await saveDraft();
              } else {
                categoryPathWarning = ' Az AI nem talált biztos HardverApró kategóriát.';
              }
            }
          } catch (error) {
            categoryPathWarning = ` A kategóriajavaslat nem sikerült: ${error.message}`;
          }
        }
        if (site.facebookMarketplace) {
          try {
            const { options, error } = await chrome.tabs.sendMessage(tab.id, {
              type: 'get-facebook-category-options',
            });
            if (error) throw Error(error);
            if (!Array.isArray(options) || !options.length) throw Error('A Facebook nem adott kategória-opciókat.');
            const { suggestion } = await chatRequest('/suggest', {
              listing: draft.listing,
              photos,
              model: modelPicker.value,
              categoryPaths: jofogasCategoryPaths,
              hardveraproCategoryPaths: [],
              facebookCategoryOptions: options,
            });
            const suggestedCategory =
              typeof suggestion.facebookCategory === 'string' ? suggestion.facebookCategory.trim() : '';
            if (
              !options.includes(suggestedCategory) ||
              !Number.isInteger(suggestion.facebookCategoryMatchPercent) ||
              suggestion.facebookCategoryMatchPercent < 0 ||
              suggestion.facebookCategoryMatchPercent > 100
            ) {
              throw Error(
                'A helyi ChatGPT-segéd régi verziójú vagy érvénytelen választ adott. Állítsd le, majd indítsd újra a tools/chatgpt-bridge.mjs folyamatot.',
              );
            }
            draft.categories[key] = suggestedCategory;
            field(`${key}Category`).value = suggestedCategory;
            await saveDraft();
            categoryPathWarning = ` ChatGPT-becslés: ${suggestedCategory} (${suggestion.facebookCategoryMatchPercent}% egyezés).`;
          } catch (error) {
            categoryPathWarning = ` A Facebook-kategóriajavaslat nem sikerült: ${error.message}`;
          }
        }
        if (site.vintedMarketplace) {
          try {
            const selectedPath = [];
            let selectedScore = 0;
            let complete = false;
            for (let level = 0; level < 12; level += 1) {
              const state = await chrome.tabs.sendMessage(tab.id, { type: 'get-vinted-category-options' });
              if (state.error) throw Error(state.error);
              if (state.selected) {
                complete = true;
                break;
              }
              if (!Array.isArray(state.options) || !state.options.length) {
                throw Error('A Vinted nem adott kategória-opciókat.');
              }
              const { suggestion } = await chatRequest('/suggest', {
                listing: draft.listing,
                photos,
                model: modelPicker.value,
                categoryPaths: jofogasCategoryPaths,
                hardveraproCategoryPaths: [],
                vintedCategoryOptions: state.options.map((option) => option.label),
                vintedCategoryPath: selectedPath,
              });
              const option = state.options.find((item) => item.label === suggestion.vintedCategory);
              if (
                !option ||
                !Number.isInteger(suggestion.vintedCategoryMatchPercent) ||
                suggestion.vintedCategoryMatchPercent < 0 ||
                suggestion.vintedCategoryMatchPercent > 100
              ) {
                throw Error('A ChatGPT érvénytelen Vinted-kategóriajavaslatot adott.');
              }
              selectedPath.push(option.label);
              selectedScore = suggestion.vintedCategoryMatchPercent;
              const selection = await chrome.tabs.sendMessage(tab.id, {
                type: 'select-vinted-category-option',
                id: option.id,
              });
              if (selection.error) throw Error(selection.error);
              complete = Boolean(selection.complete);
            }
            if (!complete) throw Error('A Vinted kategóriafa túl mély vagy nem fejeződött be.');
            if (selectedPath.length) {
              draft.categories[key] = selectedPath.join(' > ');
              field(`${key}Category`).value = draft.categories[key];
              await saveDraft();
              categoryPathWarning = ` ChatGPT Vinted-kategória: ${draft.categories[key]} (${selectedScore}% egyezés az utolsó szinten).`;
            }
          } catch (error) {
            categoryPathWarning = ` A Vinted-kategóriaválasztás nem sikerült: ${error.message}`;
          }
        }
        const autofill = {
          listing: draft.listing,
          category: draft.categories[key],
          categoryPaths,
          photos,
          adapter: {
            origin: new URL(site.url).origin,
            path: site.path.source,
            titleFallbackPath: site.titleFallbackPath,
            richTextFallback: site.richTextFallback,
            categoryButtons: site.categoryButtons,
            hierarchicalCategoryButtons: site.hierarchicalCategoryButtons,
            facebookMarketplace: site.facebookMarketplace,
            vintedMarketplace: site.vintedMarketplace,
          },
        };
        const pending = {
          listing: draft.listing,
          category: draft.categories[key],
          categoryPaths,
          adapter: autofill.adapter,
          photosApplied: false,
          savedAt: Date.now(),
        };
        await chrome.storage.session.set({ [`listingDraft:${tab.id}`]: pending });
        const { result } = await chrome.tabs.sendMessage(tab.id, {
          type: 'apply-listing-draft',
          draft: autofill,
        });
        results.push(`${site.name} · ${result}${categoryPathWarning}`);
      } catch (error) {
        results.push(`${site.name} · ${error.message}`);
      }
    }
    output.textContent = results.join('\n');
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
});

const field = (key) => form.elements.namedItem(key);

const inventoryItem = document.getElementById('inventory-item');
const inventoryStatus = document.getElementById('inventory-status');
for (const [index, [title, quantity]] of inventory.entries()) {
  inventoryItem.add(new Option(`${title} · ${quantity} db`, String(index)));
}
document.getElementById('load-inventory').addEventListener('click', async () => {
  if (inventoryItem.value === '') return;
  const [title, quantity, quickPrice, askingPrice] = inventory[Number(inventoryItem.value)];
  if (
    ['title', 'description', 'price', 'brand', 'model', 'location', 'condition'].some((key) => field(key).value) &&
    !confirm('A készlettétel betöltése lecseréli az aktuális piszkozat termékadatait. Folytatod?')
  )
    return;
  for (const key of ['brand', 'model', 'location', 'condition', ...Object.keys(sites).map((id) => `${id}Category`)])
    field(key).value = '';
  field('title').value = title.slice(0, 70);
  field('description').value = title;
  field('price').value = String(field('urgency').value === 'quick' ? quickPrice : askingPrice);
  comparableOffers = [];
  document.getElementById('comparables').replaceChildren();
  researchStatus.textContent = '';
  inventoryStatus.textContent = `${quantity} db. Az átvett ár darabár.`;
  await saveDraft();
});

document.getElementById('prepare').addEventListener('click', () => {
  const description = field('description').value.trim();
  if (!description) {
    output.textContent = 'Fotó alapján a ChatGPT-kapcsolat használatával töltheted ki az üres termékmezőket.';
    return;
  }
  const firstLine = description.split(/[\n.!?]/)[0].trim();
  if (!field('title').value) field('title').value = firstLine.slice(0, 70);
  if (!field('condition').value) {
    const condition = description.match(/(?:^|\n)\s*(?:állapot\s*:\s*)?(újszerű|használt|hibás|új)\b/iu);
    const option = Array.from(field('condition').options).find(
      (item) => item.value.toLocaleLowerCase('hu') === condition?.[1].toLocaleLowerCase('hu'),
    );
    if (option) field('condition').value = option.value;
  }
  saveDraft().catch(showError);
  output.textContent = 'Ellenőrizd a cím- és állapotmezőt.';
});

const modelPicker = document.getElementById('chat-model');
const chatStatus = document.getElementById('chat-status');
const signIn = document.getElementById('chat-sign-in');
const suggest = document.getElementById('chat-suggest');

async function chatRequest(path, body) {
  let response;
  try {
    response = await fetch(`http://127.0.0.1:14557${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw Error('Indítsd el a helyi ChatGPT-segédet a telepítési útmutató alapján.');
  }
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'A ChatGPT művelet nem sikerült.');
  return result;
}

async function refreshChatModels() {
  try {
    const { models } = await chatRequest('/models');
    const selected = modelPicker.value;
    modelPicker.replaceChildren(...models.map((model) => new Option(model.name, model.id)));
    if (models.some((model) => model.id === selected)) modelPicker.value = selected;
    else {
      const lighter = models.find((model) => /^gpt-6-luna$/.test(model.id));
      if (lighter) modelPicker.value = lighter.id;
    }
    suggest.disabled = !models.length;
    chatStatus.textContent = models.length ? 'ChatGPT csatlakoztatva.' : 'Nincs elérhető modell.';
  } catch (error) {
    modelPicker.replaceChildren();
    suggest.disabled = true;
    chatStatus.textContent = error.message;
  }
}

signIn.addEventListener('click', async () => {
  try {
    const result = await chatRequest('/authorize');
    await chrome.tabs.create({ url: result.url });
    chatStatus.textContent = 'A böngészős jóváhagyás után frissül a modellválasztó.';
    for (let attempt = 0; attempt < 120; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const state = await chatRequest('/status');
      if (state.connected) {
        await refreshChatModels();
        return;
      }
      if (!state.pending) throw Error('A bejelentkezés megszakadt. Indítsd újra a gombbal.');
    }
    throw Error('A bejelentkezés nem fejeződött be időben.');
  } catch (error) {
    chatStatus.textContent = error.message;
  }
});
document.getElementById('chat-refresh').addEventListener('click', refreshChatModels);
document.getElementById('chat-sign-out').addEventListener('click', async () => {
  try {
    await chatRequest('/sign-out');
    await refreshChatModels();
  } catch (error) {
    chatStatus.textContent = error.message;
  }
});

suggest.addEventListener('click', async () => {
  const draft = readDraft();
  if (!draft.listing.description && !draft.listing.title && !photos.length) {
    chatStatus.textContent = 'Adj hozzá fotót vagy leírást.';
    return;
  }
  suggest.disabled = true;
  chatStatus.textContent = 'Hirdetésjavaslat készül…';
  try {
    let hardveraproCategoryPaths = [];
    let categoryPathWarning = '';
    if (draft.sites.includes('hardverapro')) {
      try {
        hardveraproCategoryPaths = await loadHardveraproCategoryPaths();
      } catch (error) {
        categoryPathWarning = ` A HardverApró kategóriafa nem töltődött be: ${error.message}`;
      }
    }
    const { suggestion } = await chatRequest('/suggest', {
      listing: draft.listing,
      photos,
      model: modelPicker.value,
      categoryPaths: jofogasCategoryPaths,
      hardveraproCategoryPaths,
    });
    for (const key of ['title', 'description', 'brand', 'model', 'condition']) {
      const value = typeof suggestion[key] === 'string' ? suggestion[key].trim() : '';
      if (value && !field(key).value) field(key).value = key === 'title' ? value.slice(0, 70) : value;
    }
    const categoryField = field('jofogasCategory');
    const categorySuggestion = typeof suggestion.category === 'string' && suggestion.category && !categoryField.value;
    if (categorySuggestion) categoryField.value = suggestion.category;
    const hardveraproCategoryField = field('hardveraproCategory');
    const hardveraproCategorySuggestion =
      draft.sites.includes('hardverapro') &&
      typeof suggestion.hardveraproCategory === 'string' &&
      suggestion.hardveraproCategory &&
      !hardveraproCategoryField.value;
    if (hardveraproCategorySuggestion) hardveraproCategoryField.value = suggestion.hardveraproCategory;
    await saveDraft();
    const categoryLabels = [
      categorySuggestion && 'Jófogás kategória',
      hardveraproCategorySuggestion && 'HardverApró kategória',
    ].filter(Boolean);
    chatStatus.textContent = `A javaslat kitöltötte az üres termékmezőket${categoryLabels.length ? ` és a ${categoryLabels.join(' és ')} mezőt` : ''}. Ellenőrizd az adatokat.${categoryPathWarning}`;
  } catch (error) {
    chatStatus.textContent = error.message;
  } finally {
    suggest.disabled = false;
  }
});
refreshChatModels();

const researchButton = document.getElementById('research');
const researchStatus = document.getElementById('research-status');
let comparableOffers = [];
let lastPriceSuggestion = '';

function showPriceSuggestion() {
  const prices = comparableOffers.map((offer) => offer.price).filter(Number.isSafeInteger);
  const estimate = ListingSearch.estimatePrice(prices, field('urgency').value);
  if (!Number.isSafeInteger(estimate)) {
    researchStatus.textContent = 'Árjavaslathoz legalább három, egyértelmű árral rendelkező találat kell.';
    return;
  }
  const previousPrice = field('price').value;
  if (!previousPrice || previousPrice === lastPriceSuggestion) {
    field('price').value = lastPriceSuggestion = String(estimate);
    saveDraft().catch(showError);
  }
  researchStatus.textContent = `Javasolt ár: ${estimate.toLocaleString('hu-HU')} Ft, ${prices.length} ajánlat alapján. Ellenőrizd a linkeket.`;
}

field('urgency').addEventListener('change', () => {
  if (comparableOffers.length) showPriceSuggestion();
});

researchButton.addEventListener('click', async () => {
  const { listing, sites: selected } = readDraft();
  const title = /^(?:c[ií]m|hirdet[eé]s|teszt)$/iu.test(listing.title) ? '' : listing.title;
  const identity =
    [listing.brand, listing.model, title].filter(Boolean).join(' ') || listing.description.split('\n')[0].trim();
  if (!identity) {
    researchStatus.textContent = 'Árkutatáshoz előbb adj meg címet vagy modellt.';
    return;
  }
  researchButton.disabled = true;
  researchStatus.textContent = 'Hasonló hirdetések keresése…';
  const results = document.getElementById('comparables');
  comparableOffers = [];
  results.replaceChildren();
  try {
    let fallback = false;
    comparableOffers = await ListingSearch.findOffers(`${identity} ${listing.condition}`, selected, () => {
      fallback = true;
    });
    ListingSearch.renderOffers(results, comparableOffers);
    if (!title) field('title').value = identity.slice(0, 70);
    if (!listing.description) field('description').value = [identity, listing.condition].filter(Boolean).join('\n');
    await saveDraft();
    showPriceSuggestion();
    if (fallback) researchStatus.textContent = 'Exa tartalékkeresés · ' + researchStatus.textContent;
  } catch (error) {
    researchStatus.textContent = error.message;
  } finally {
    researchButton.disabled = false;
  }
});

async function restore() {
  const [{ draft }, session] = await Promise.all([
    chrome.storage.local.get('draft'),
    chrome.storage.session.get('photos'),
  ]);
  if (draft) {
    field('urgency').value = draft.urgency ?? 'balanced';
    for (const [key, value] of Object.entries(draft.listing)) {
      if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value;
    }
    for (const key of Object.keys(sites)) {
      form.elements.namedItem(key).checked = draft.sites.includes(key);
      form.elements.namedItem(`${key}Category`).value = draft.categories[key] ?? '';
    }
  }
  restorePhotos(session.photos ?? []);
  button.disabled = false;
}

function restorePhotos(savedPhotos) {
  photos = savedPhotos;
  renderPhotos();
}

restore().catch(showError);
