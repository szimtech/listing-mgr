'use strict';

let activeDraft;
let observer;
let applyTimer;
let categorySelectionPending = false;
let categoryActionId = 0;
let categoryLookupRetries = 0;
let categoryLookupRetryTimer;
function fillListing({ listing, category, categoryPaths, photos, adapter }) {
  if (location.origin !== adapter.origin || !new RegExp(adapter.path).test(location.pathname)) {
    return { message: 'A lap már nem a bejelentkezett feladási űrlap.', photosApplied: false };
  }
  if (!listing || typeof listing.title !== 'string' || !listing.title.trim()) {
    return { message: 'A hirdetés címe hiányzik.', photosApplied: false };
  }

  const normalize = (value) =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  const categoryKey = (value) => normalize(value).replace(/[^\p{L}\p{N}]/gu, '');
  const visible = (field) => Boolean(field && field.getClientRects().length > 0 && !field.disabled && !field.readOnly);
  const textFields = [
    ...document.querySelectorAll(
      'input:not([type]),input[type=text],input[type=number],textarea,[contenteditable=true]',
    ),
  ].filter(visible);
  const labelOf = (field) =>
    normalize(
      [
        field.getAttribute('aria-label'),
        field.getAttribute('placeholder'),
        field.name,
        field.id,
        ...[...(field.labels ?? [])].map((label) => label.textContent),
        field.previousElementSibling?.textContent,
        ...[...(field.parentElement?.querySelectorAll(':scope > label') ?? [])].map((label) => label.textContent),
      ]
        .filter(Boolean)
        .join(' '),
    );
  const uniqueField = (pattern) => {
    const matches = textFields.filter((field) => pattern.test(labelOf(field)));
    return matches.length === 1 ? matches[0] : null;
  };
  const selectFields = [...document.querySelectorAll('select')].filter(visible);
  const uniqueSelect = (pattern) => {
    const matches = selectFields.filter((select) => pattern.test(labelOf(select)));
    return matches.length === 1 ? matches[0] : null;
  };
  const filled = [];
  function apply(label, field, value, overwrite = false) {
    const currentValue = String(field?.value ?? field?.textContent ?? '').trim();
    if (
      !field ||
      typeof value !== 'string' ||
      !value.trim() ||
      (!overwrite && currentValue) ||
      (overwrite && currentValue === value.trim())
    )
      return;
    if (field.isContentEditable) {
      field.textContent = value;
    } else {
      const prototype =
        field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
    }
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    filled.push(label);
  }

  const firstStep = location.pathname.replace(/\/$/, '') === adapter.titleFallbackPath;
  const textInputs = textFields.filter((field) => field instanceof HTMLInputElement);
  const title =
    uniqueField(/hirdetes (neve|cime)|(^|\s)(title|subject)(\s|$)/) ??
    (firstStep && textInputs.length === 1 ? textInputs[0] : null);
  apply('cím', title, listing.title);
  const editors = textFields.filter((field) => field.isContentEditable);
  const description =
    uniqueField(/leiras|(^|\s)(description|body)(\s|$)/) ??
    (adapter.richTextFallback && editors.length === 1 ? editors[0] : null);
  apply('leírás', description, listing.description);
  apply('ár', uniqueField(/(^|\s)(ar|price)(\s|$)/), listing.price);
  const hardveraproBrandLabel = adapter.hierarchicalCategoryButtons
    ? [...document.querySelectorAll('label')].find((label) => categoryKey(label.textContent) === 'marka')
    : null;
  const hardveraproBrandRow = hardveraproBrandLabel?.closest('.form-group.row');
  const hardveraproBrandFields = [...(hardveraproBrandRow?.querySelectorAll('input') ?? [])].filter(
    (field) => visible(field) && !field.classList.contains('tt-hint'),
  );
  const brandField =
    hardveraproBrandFields.length === 1 ? hardveraproBrandFields[0] : uniqueField(/(^|\s)(marka|brand)(\s|$)/);
  apply('márka', brandField, listing.brand);
  apply('modell', uniqueField(/(^|\s)(modell|model)(\s|$)/), listing.model);
  const locationField = uniqueField(/(^|\s)(telepules|varos|location)(\s|$)/);
  let facebookLocationPending = false;
  let facebookLocationNeedsReview = false;
  if (adapter.facebookMarketplace && locationField && listing.location?.trim()) {
    const desiredLocation = listing.location.trim();
    if (locationField.dataset.listingManagerLocationRequested !== desiredLocation) {
      locationField.scrollIntoView({ block: 'center', inline: 'nearest' });
      locationField.focus();
      locationField.dataset.listingManagerLocationRequested = desiredLocation;
      locationField.dataset.listingManagerLocationAttempts = '0';
      apply('helyszín', locationField, desiredLocation, true);
      facebookLocationPending = true;
      setTimeout(scheduleApply, 250);
    } else if (locationField.dataset.listingManagerLocationSelected !== desiredLocation) {
      const locationCount = /([\d,.\s]+)\s+people checked in here/i;
      const optionSelector = 'button,[role="option"],[role="button"],div';
      const candidates = [...document.querySelectorAll(optionSelector)]
        .filter(visible)
        .map((element) => {
          const text = element.innerText ?? '';
          const matches = [...text.matchAll(new RegExp(locationCount.source, 'gi'))];
          if (
            matches.length !== 1 ||
            [...element.querySelectorAll(optionSelector)].some((child) => locationCount.test(child.innerText ?? ''))
          ) {
            return null;
          }
          return { element, people: Number(matches[0][1].replace(/\D/g, '')) };
        })
        .filter(Boolean)
        .sort((first, second) => second.people - first.people);
      const bestLocation = candidates[0];
      if (bestLocation) {
        bestLocation.element.click();
        locationField.dataset.listingManagerLocationSelected = desiredLocation;
        filled.push('helyszín megerősítve');
        setTimeout(scheduleApply, 250);
      } else {
        const attempts = Number(locationField.dataset.listingManagerLocationAttempts ?? 0);
        if (attempts < 16) {
          locationField.dataset.listingManagerLocationAttempts = String(attempts + 1);
          facebookLocationPending = true;
          setTimeout(scheduleApply, 250);
        } else {
          facebookLocationNeedsReview = true;
        }
      }
    }
  } else {
    apply('település', locationField, listing.location);
  }
  if (adapter.categoryButtons) {
    apply('irányítószám', uniqueField(/iranyitoszam|zipcode|zipinput/), listing.zipcode);
  }

  const selectProperty = (select, preferredValue, label) => {
    if (!select || select.value) return;
    const options = [...select.options].filter((option) => option.value);
    const preferred =
      typeof preferredValue === 'string' && preferredValue.trim()
        ? options.find((option) => categoryKey(option.textContent) === categoryKey(preferredValue))
        : null;
    const option = preferred ?? options.find((item) => categoryKey(item.textContent) === 'egyeb');
    if (!option) return;
    select.value = option.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    filled.push(label);
  };
  if (adapter.categoryButtons) {
    selectProperty(uniqueSelect(/allapot|condition/), listing.condition, 'állapot');
    selectProperty(uniqueSelect(/tipus|type/), listing.type || listing.model, 'típus');
    selectProperty(uniqueSelect(/marka|brand/), listing.brand, 'márka');
  }

  if (typeof category === 'string' && category.trim() && !facebookLocationPending) {
    if (adapter.vintedMarketplace) {
      if (document.querySelector('input[name="category"].select-proxy')?.value) filled.push('kategória');
    } else if (adapter.facebookMarketplace) {
      const path = category.split(/\s*>\s*/).filter(Boolean);
      const target = path[path.length - 1];
      const categoryField = [...document.querySelectorAll('[role="combobox"][aria-labelledby]')]
        .filter(visible)
        .find(
          (field) =>
            normalize(document.getElementById(field.getAttribute('aria-labelledby'))?.textContent) === 'category',
        );
      const categoryValue = categoryField?.querySelector('[aria-invalid]')?.innerText ?? '';
      if (categoryField && target && categoryKey(categoryValue) === categoryKey(target)) {
        filled.push('kategória');
      } else if (categoryField && target) {
        const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
        const dialog =
          dialogs.find((item) => normalize(item.getAttribute('aria-label')) === 'dropdown menu') ??
          (dialogs.length === 1 ? dialogs[0] : null);
        if (!dialog) {
          if (categoryField.getAttribute('aria-expanded') !== 'true') {
            categoryField.click();
            scheduleApply();
          }
        } else {
          const matches = [...dialog.querySelectorAll('[role="button"]')]
            .filter(visible)
            .filter((button) => categoryKey(button.innerText) === categoryKey(target));
          if (matches.length === 1) {
            matches[0].click();
            filled.push('kategória');
            scheduleApply();
          }
        }
      }
    } else if (adapter.categoryButtons) {
      const receivedPath = category.split(/\s*>\s*/).filter(Boolean);
      const leafMatches =
        receivedPath.length === 1 && Array.isArray(categoryPaths)
          ? categoryPaths.filter((candidate) => {
              const candidateParts = candidate.split(/\s*>\s*/).filter(Boolean);
              return categoryKey(candidateParts[candidateParts.length - 1]) === categoryKey(receivedPath[0]);
            })
          : [];
      const path = leafMatches.length === 1 ? leafMatches[0].split(/\s*>\s*/).filter(Boolean) : receivedPath;
      const desktopSelector = document.querySelector('[data-test="category-selector-category-1"]');
      const mobileSelector = document.querySelector('[data-test="category-selector-category-1-mobile"]');
      if (!visible(desktopSelector) && !visible(mobileSelector)) {
        const firstNext = document.querySelector('button[data-test="ai-next-2"]');
        if (
          firstNext &&
          visible(firstNext) &&
          !firstNext.disabled &&
          firstNext.getAttribute('aria-disabled') !== 'true' &&
          document.documentElement.dataset.listingManagerCategoryEntry !== 'requested'
        ) {
          document.documentElement.dataset.listingManagerCategoryEntry = 'requested';
          let attempts = 0;
          const openCategoryStep = () => {
            const nextButton = document.querySelector('button[data-test="ai-next-2"]');
            if (
              nextButton &&
              visible(nextButton) &&
              !nextButton.disabled &&
              nextButton.getAttribute('aria-disabled') !== 'true'
            ) {
              nextButton.click();
              scheduleApply();
            } else if (attempts++ < 50) {
              setTimeout(openCategoryStep, 100);
            } else {
              scheduleApply();
            }
          };
          setTimeout(openCategoryStep, 100);
        }
      } else if (visible(mobileSelector)) {
        let complete = true;
        for (let index = 0; index < path.length; index += 1) {
          const select = document.querySelector(`[data-test="category-selector-category-${index + 1}-mobile"]`);
          if (!visible(select)) {
            complete = false;
            break;
          }
          if (select.selectedIndex === 0) {
            const matches = [...select.options].filter(
              (option) => categoryKey(option.textContent) === categoryKey(path[index]),
            );
            if (matches.length === 1) {
              select.value = matches[0].value;
              select.dispatchEvent(new Event('input', { bubbles: true }));
              select.dispatchEvent(new Event('change', { bubbles: true }));
              filled.push('kategória');
              scheduleApply();
            }
            complete = false;
            break;
          }
        }
        if (complete && path.length) filled.push('kategória');
      } else {
        const categoryChoiceSelector =
          '#step2-category [data-ng-click="selectMainCat(cat)"], #step2-category .category_block [data-ng-click]';
        const choices = [...document.querySelectorAll(categoryChoiceSelector)].filter(visible);
        let complete = true;
        const labelOfChoice = (choice) => choice.querySelector('.focat-text')?.textContent ?? choice.textContent;
        const isSelected = (choice) => {
          const className = typeof choice.className === 'string' ? choice.className : '';
          return (
            choice.getAttribute('aria-pressed') === 'true' ||
            choice.getAttribute('aria-selected') === 'true' ||
            choice.getAttribute('data-selected') === 'true' ||
            /(?:^|\s)(active|selected|current|is-active|is-selected|selected-cat\d*|btn-success|btn-primary)(?:\s|$)/i.test(
              className,
            )
          );
        };
        const offerChoices = choices.filter((choice) =>
          ['kinal', 'keres'].includes(categoryKey(labelOfChoice(choice))),
        );
        const offerChoice = offerChoices.find((choice) => categoryKey(labelOfChoice(choice)) === 'kinal');
        const selectedPath = path.every((part) =>
          choices.some((choice) => categoryKey(labelOfChoice(choice)) === categoryKey(part) && isSelected(choice)),
        );
        if (categorySelectionPending && !(selectedPath && offerChoices.length)) {
          complete = false;
        } else {
          if (categorySelectionPending) categoryActionId += 1;
          categorySelectionPending = false;
          const selectAndContinue = (part, choice) => {
            const actionId = ++categoryActionId;
            categorySelectionPending = true;
            if (choice.dataset.listingManagerCategory !== part) {
              choice.dataset.listingManagerCategory = part;
              choice.click();
            }
            filled.push('kategória');
            let attempts = 0;
            const continueCategory = () => {
              if (actionId !== categoryActionId) return;
              const currentChoice = [...document.querySelectorAll(categoryChoiceSelector)]
                .filter(visible)
                .find((candidate) => categoryKey(labelOfChoice(candidate)) === categoryKey(part));
              const selectedNow = currentChoice && isSelected(currentChoice);
              const continueButton = document.querySelector('button[data-test="ai-next-2"]');
              if (
                selectedNow &&
                continueButton &&
                visible(continueButton) &&
                !continueButton.disabled &&
                continueButton.getAttribute('aria-disabled') !== 'true'
              ) {
                categorySelectionPending = false;
                continueButton.click();
                scheduleApply();
              } else if (attempts++ < 50) {
                setTimeout(continueCategory, 100);
              } else {
                categorySelectionPending = false;
              }
            };
            setTimeout(continueCategory, 200);
          };
          for (const part of path) {
            const exact = choices.filter((choice) => categoryKey(labelOfChoice(choice)) === categoryKey(part));
            const matches = exact.length
              ? exact
              : choices.filter((choice) => categoryKey(labelOfChoice(choice)).startsWith(categoryKey(part)));
            if (matches.length !== 1) {
              complete = false;
              if (categoryLookupRetries < 10 && !categoryLookupRetryTimer) {
                categoryLookupRetries += 1;
                categoryLookupRetryTimer = setTimeout(() => {
                  categoryLookupRetryTimer = undefined;
                  scheduleApply();
                }, 500);
              }
              break;
            }
            categoryLookupRetries = 0;
            const choice = matches[0];
            if (!isSelected(choice)) {
              selectAndContinue(part, choice);
              complete = false;
              break;
            }
          }
          if (complete) {
            if (offerChoice && !offerChoices.some(isSelected)) {
              complete = false;
              selectAndContinue('Kínál', offerChoice);
            }
          }
        }
        if (complete && path.length) filled.push('kategória');
      }
    } else if (adapter.hierarchicalCategoryButtons) {
      const receivedPath = category.split(/\s*>\s*/).filter(Boolean);
      const leafMatches =
        receivedPath.length === 1 && Array.isArray(categoryPaths)
          ? categoryPaths.filter((candidate) => {
              const candidateParts = candidate.split(/\s*>\s*/).filter(Boolean);
              return categoryKey(candidateParts[candidateParts.length - 1]) === categoryKey(receivedPath[0]);
            })
          : [];
      const path = leafMatches.length === 1 ? leafMatches[0].split(/\s*>\s*/).filter(Boolean) : receivedPath;
      const selector = document.querySelector('.uad-category-selector');
      let complete = Boolean(selector && path.length);
      if (complete) {
        for (let index = 0; index < path.length; index += 1) {
          const buttons = [...selector.querySelectorAll(`button[data-level="${index + 1}"]`)].filter(visible);
          const exact = buttons.filter((item) => categoryKey(item.textContent) === categoryKey(path[index]));
          const matches = exact.length
            ? exact
            : buttons.filter((item) => categoryKey(item.textContent).startsWith(categoryKey(path[index])));
          if (matches.length !== 1) {
            complete = false;
            if (categoryLookupRetries < 10 && !categoryLookupRetryTimer) {
              categoryLookupRetries += 1;
              categoryLookupRetryTimer = setTimeout(() => {
                categoryLookupRetryTimer = undefined;
                scheduleApply();
              }, 400);
            }
            break;
          }
          categoryLookupRetries = 0;
          const choice = matches[0];
          const selectedAtLevel = buttons.filter((item) => item.classList.contains('selected'));
          if (selectedAtLevel.length && !choice.classList.contains('selected')) {
            complete = false;
            break;
          }
          if (!choice.classList.contains('selected')) {
            choice.click();
            scheduleApply();
            complete = false;
            break;
          }
        }
      }
      if (complete && visible(selector.querySelector('.select-complete'))) {
        filled.push('kategória');
      } else if (complete && categoryLookupRetries < 10 && !categoryLookupRetryTimer) {
        categoryLookupRetries += 1;
        categoryLookupRetryTimer = setTimeout(() => {
          categoryLookupRetryTimer = undefined;
          scheduleApply();
        }, 400);
      }
    } else {
      const selects = [...document.querySelectorAll('select')]
        .filter(visible)
        .filter((field) => /kategoria|category/.test(labelOf(field)));
      if (selects.length === 1) {
        const select = selects[0];
        const matches = [...select.options].filter((option) => normalize(option.textContent) === normalize(category));
        if (matches.length === 1 && (!select.value || select.selectedIndex === 0)) {
          select.value = matches[0].value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          filled.push('kategória');
        }
      }
    }
  }

  if (typeof listing.condition === 'string' && listing.condition) {
    if (adapter.facebookMarketplace) {
      const facebookCondition = new Map([
        ['uj', 'New'],
        ['ujszeru', 'Used - Like New'],
        ['hasznalt', 'Used - Good'],
      ]).get(normalize(listing.condition));
      const conditionField = [...document.querySelectorAll('[role="combobox"][aria-labelledby]')]
        .filter(visible)
        .find(
          (field) =>
            normalize(document.getElementById(field.getAttribute('aria-labelledby'))?.textContent) === 'condition',
        );
      if (
        facebookCondition &&
        conditionField &&
        !normalize(conditionField.innerText).includes(normalize(facebookCondition))
      ) {
        if (conditionField.getAttribute('aria-expanded') !== 'true') {
          conditionField.click();
          scheduleApply();
        } else {
          const target = normalize(facebookCondition);
          const option = [...document.querySelectorAll('[role="option"],[role="menuitem"],span,div')]
            .filter(visible)
            .find((element) => {
              const text = normalize(element.innerText);
              return text === target && ![...element.children].some((child) => normalize(child.innerText) === target);
            });
          if (option) {
            option.click();
            filled.push('állapot');
          }
        }
      }
    }
    const radios = [...document.querySelectorAll('input[type="radio"]')].filter(visible);
    const matches = radios.filter(
      (radio) =>
        /allapot|condition/.test(labelOf(radio)) &&
        [...(radio.labels ?? [])].some((label) => normalize(label.textContent) === normalize(listing.condition)),
    );
    if (
      matches.length === 1 &&
      matches[0].name &&
      !radios.some((radio) => radio.name === matches[0].name && radio.checked)
    ) {
      matches[0].click();
      if (matches[0].checked) filled.push('állapot');
    }
  }

  const categoryMissing =
    typeof category === 'string' && category.trim() && !filled.includes('kategória') && !facebookLocationPending;
  const fileFields = [...document.querySelectorAll('input[type="file"]')].filter((field) => !field.disabled);
  const hasPhotos = Array.isArray(photos) && photos.length > 0;
  const photoSignature = hasPhotos
    ? JSON.stringify(photos.map((photo) => [photo.name, photo.data.length, photo.data.slice(-32)]))
    : '';
  const photoField = adapter.vintedMarketplace
    ? fileFields.find((field) => field.dataset.testid === 'add-photos-input')
    : adapter.facebookMarketplace
      ? fileFields.find(
          (field) =>
            field.multiple &&
            field.accept
              .toLowerCase()
              .split(',')
              .some((type) => type.trim().startsWith('image/')),
        )
      : fileFields.length === 1
        ? fileFields[0]
        : null;
  const photoAlreadyAdded = photoField && photoField.listingPhotoSignature === photoSignature;
  if (
    hasPhotos &&
    photoField &&
    !photoAlreadyAdded &&
    (photoField.multiple || photos.length === 1) &&
    !photoField.files.length
  ) {
    const transfer = new DataTransfer();
    photos.slice(0, 8).forEach((photo) => {
      const bytes = Uint8Array.from(atob(photo.data), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], photo.name, { type: photo.type }));
    });
    photoField.files = transfer.files;
    photoField.listingPhotoSignature = photoSignature;
    photoField.dispatchEvent(new Event('input', { bubbles: true }));
    photoField.dispatchEvent(new Event('change', { bubbles: true }));
    filled.push('fotók');
  }
  const details = [
    filled.length ? `Kitöltve: ${filled.join(', ')}.` : 'Ezen a lépésen nem találtam üres, azonosítható mezőt.',
  ];
  if (categoryMissing) details.push('A kategóriát ellenőrizd a piactér saját választójában.');
  if (facebookLocationNeedsReview) {
    details.push('A Facebook Location javaslatok közül nem találtam check-in adatot; ellenőrizd a helyszínt.');
  }
  if (adapter.facebookMarketplace && normalize(listing.condition) === 'hibas') {
    details.push('A Facebook nem kínál pontos „Hibás” állapotot; ezt válaszd ki kézzel.');
  }
  if (hasPhotos && !photoAlreadyAdded && !filled.includes('fotók')) {
    details.push('A fotókhoz nem találtam használható, üres feltöltőmezőt.');
  }
  return { message: details.join(' '), photosApplied: filled.includes('fotók') };
}

function applyDraft() {
  if (!activeDraft) return '';
  const outcome = fillListing(activeDraft);
  if (outcome.photosApplied) {
    activeDraft.photos = [];
    chrome.runtime.sendMessage({ type: 'listing-photos-applied' }).catch(() => {});
  }
  return outcome.message;
}

function scheduleApply() {
  clearTimeout(applyTimer);
  applyTimer = setTimeout(applyDraft, 250);
}

function watchDraft(draft) {
  activeDraft = draft;
  const result = applyDraft();
  if (observer || !document.documentElement) return result;
  observer = new MutationObserver(scheduleApply);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
  });
  window.addEventListener('popstate', scheduleApply);
  window.addEventListener('hashchange', scheduleApply);
  document.addEventListener(
    'click',
    (event) => {
      const button = event.target.closest('button,[role=button],input[type=submit]');
      if (button && /tovább|következő|folytatás|next|continue/i.test(button.textContent || button.value || '')) {
        scheduleApply();
      }
    },
    true,
  );
  return result;
}

async function readFacebookCategoryOptions() {
  const normalize = (value) =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .trim();
  const visible = (element) => element.getClientRects().length > 0;
  const categoryField = [...document.querySelectorAll('[role="combobox"][aria-labelledby]')].find(
    (field) => normalize(document.getElementById(field.getAttribute('aria-labelledby'))?.textContent) === 'category',
  );
  if (!categoryField) throw Error('A Facebook Category mező nem található.');

  let scrollParent = categoryField.parentElement;
  while (scrollParent && scrollParent !== document.body) {
    const overflowY = getComputedStyle(scrollParent).overflowY;
    if (/(auto|scroll|overlay)/.test(overflowY) && scrollParent.scrollHeight > scrollParent.clientHeight) {
      const fieldRect = categoryField.getBoundingClientRect();
      const parentRect = scrollParent.getBoundingClientRect();
      scrollParent.scrollTop += fieldRect.top - parentRect.top - (scrollParent.clientHeight - fieldRect.height) / 2;
      break;
    }
    scrollParent = scrollParent.parentElement;
  }
  if (!scrollParent || scrollParent === document.body)
    categoryField.scrollIntoView({ block: 'center', inline: 'nearest' });
  await new Promise((resolve) => setTimeout(resolve, 150));

  const findDialog = () => {
    const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
    return (
      dialogs.find((dialog) => normalize(dialog.getAttribute('aria-label')) === 'dropdown menu') ??
      (dialogs.length === 1 ? dialogs[0] : null)
    );
  };
  if (!findDialog() && categoryField.getAttribute('aria-expanded') !== 'true') categoryField.click();

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const dialog = findDialog();
    if (dialog) {
      const options = [
        ...new Set(
          [...dialog.querySelectorAll('[role="button"]')]
            .filter(visible)
            .map((button) => button.innerText.trim())
            .filter((label) => label && normalize(label) !== 'shipping available'),
        ),
      ];
      if (options.length) return options;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error('A Facebook kategórialista nem jelent meg.');
}

async function getVintedCategoryOptions() {
  const control = document.querySelector('button[data-testid="catalog-select-dropdown-input"][id="category"]');
  const categoryInput = document.querySelector('input[name="category"].select-proxy');
  if (!control || !categoryInput) throw Error('A Vinted kategóriaválasztó nem található.');
  if (categoryInput.value) return { options: [], selected: true };

  const visible = (element) => element.getClientRects().length > 0;
  const getList = () => [...document.querySelectorAll('[data-testid="category-list"]')].find(visible);
  const readOptions = (list) =>
    [...list.querySelectorAll('[role="button"][id^="catalog-"]')]
      .filter(visible)
      .map((option) => ({
        id: option.id,
        label: option.querySelector('.web_ui__Cell__title')?.innerText.trim() || option.innerText.trim(),
      }))
      .filter((option) => option.label);

  if (!getList()) {
    control.scrollIntoView({ block: 'center', inline: 'nearest' });
    control.click();
  }
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const list = getList();
    if (list) {
      const options = readOptions(list);
      if (options.length) return { options, selected: false };
    }
    if (categoryInput.value) return { options: [], selected: true };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error('A Vinted kategórialista nem jelent meg.');
}

async function selectVintedCategoryOption(id) {
  const visible = (element) => element.getClientRects().length > 0;
  const list = [...document.querySelectorAll('[data-testid="category-list"]')].find(visible);
  const control = document.querySelector('button[data-testid="catalog-select-dropdown-input"][id="category"]');
  const categoryInput = document.querySelector('input[name="category"].select-proxy');
  const option = document.getElementById(id);
  if (!list || !control || !categoryInput || !option || !list.contains(option)) {
    throw Error('A kiválasztott Vinted-kategória már nem látható.');
  }
  const before = [...list.querySelectorAll('[role="button"][id^="catalog-"]')].map((item) => item.id).join('|');
  option.click();

  for (let attempt = 0; attempt < 40; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (categoryInput.value) return { complete: true };
    const nextList = [...document.querySelectorAll('[data-testid="category-list"]')].find(visible);
    const after = nextList
      ? [...nextList.querySelectorAll('[role="button"][id^="catalog-"]')].map((item) => item.id).join('|')
      : '';
    if (after && after !== before) return { complete: false };
    if (!after && control.getAttribute('aria-expanded') === 'false') {
      const label = control.querySelector('[data-testid="catalog-select-dropdown-input--value"]')?.innerText.trim();
      if (label && label !== 'Válassz ki egy kategóriát') return { complete: true };
    }
  }
  throw Error('A Vinted kategóriaválasztó nem lépett a következő szintre.');
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'get-facebook-category-options') {
    readFacebookCategoryOptions()
      .then((options) => respond({ options }))
      .catch((error) => respond({ error: error.message }));
    return true;
  }
  if (message?.type === 'get-vinted-category-options') {
    getVintedCategoryOptions()
      .then((result) => respond(result))
      .catch((error) => respond({ error: error.message }));
    return true;
  }
  if (message?.type === 'select-vinted-category-option' && typeof message.id === 'string') {
    selectVintedCategoryOption(message.id)
      .then((result) => respond(result))
      .catch((error) => respond({ error: error.message }));
    return true;
  }
  if (message?.type !== 'apply-listing-draft' || !message.draft) return;
  const result = watchDraft(message.draft);
  respond({ result: `${result} A további űrlaplépéseket is figyeli.` });
});

chrome.runtime
  .sendMessage({ type: 'get-listing-draft' })
  .then(({ draft }) => {
    if (draft) watchDraft(draft);
  })
  .catch(() => {});
