/**
 * Wardrobe Category Tabs, Palette Swatches, and Item Grid (UI-01)
 */

import { createScrollRail } from './scroll-hints.js';

const OPTIONAL_SINGLE_CATEGORIES = new Set([
  'hair',
  'dress',
  'top',
  'bottom',
  'shoes',
  'pet',
  'pet_accessory',
]);

const PALETTE_LABELS = {
  skin: 'Skin Tone',
  eye: 'Eye Color',
  hair: 'Hair Color',
  outfit: 'Color',
};

function getCategoryItems(pack, categoryId) {
  if (pack.itemsByCategory instanceof Map) {
    return pack.itemsByCategory.get(categoryId) || [];
  }
  if (pack.itemsByCategory && Array.isArray(pack.itemsByCategory[categoryId])) {
    return pack.itemsByCategory[categoryId];
  }
  return (pack.items || []).filter((item) => item.category === categoryId);
}

function getItemById(pack, itemId) {
  if (!itemId) return null;
  if (pack.itemsById instanceof Map) {
    return pack.itemsById.get(itemId) || null;
  }
  return (pack.items || []).find((item) => item.id === itemId) || null;
}

function pickInitialCategoryId(pack) {
  const categories = pack.categories || [];
  const preferred = ['dress', 'hair', 'top', 'body'];
  for (const id of preferred) {
    const exists = categories.some((c) => c.id === id);
    if (exists && getCategoryItems(pack, id).length > 0) {
      return id;
    }
  }
  const firstWithItems = categories.find((c) => getCategoryItems(pack, c.id).length > 0);
  return firstWithItems?.id || categories[0]?.id || 'body';
}

function resolveColorKey(cat, state, pack) {
  if (!cat) return null;
  const equippedId = cat.multiSelect
    ? state.multiEquipped?.[cat.id]?.[0]
    : state.equipped?.[cat.id];
  const equippedItem = getItemById(pack, equippedId);
  if (equippedItem?.colorKey) return equippedItem.colorKey;
  if (cat.palette === 'outfit') return cat.id;
  return cat.palette || null;
}

function resolveItemPreviewUrls(item, pack) {
  const resolve = (rel) => (typeof pack.resolveAssetUrl === 'function' ? pack.resolveAssetUrl(rel) : rel);
  if (item.thumbnail) return [resolve(item.thumbnail)];
  const layers = item.layers || {};
  if (layers.hair_back && layers.hair_front) {
    return [resolve(layers.hair_back), resolve(layers.hair_front)];
  }
  const first = Object.values(layers)[0];
  return first ? [resolve(first)] : [];
}

export function mountWardrobeUI({ rootEl, pack, store, audio }) {
  if (!rootEl) throw new Error('mountWardrobeUI requires rootEl');

  let activeCategoryId = pickInitialCategoryId(pack);

  rootEl.innerHTML = '';

  const headerEl = document.createElement('div');
  headerEl.className = 'wardrobe-header';

  const tabsEl = document.createElement('div');
  tabsEl.className = 'wardrobe-tabs';
  tabsEl.setAttribute('role', 'tablist');
  tabsEl.setAttribute('aria-label', 'Wardrobe Categories');

  const tabsRail = createScrollRail(tabsEl, {
    className: 'scroll-rail--tabs',
    label: 'wardrobe categories',
  });

  const paletteBarEl = document.createElement('div');
  paletteBarEl.className = 'wardrobe-palette-bar';
  paletteBarEl.setAttribute('aria-label', 'Color Swatches');
  paletteBarEl.hidden = true;

  headerEl.append(tabsRail.railEl, paletteBarEl);

  const gridWrapEl = document.createElement('div');
  gridWrapEl.className = 'wardrobe-grid-wrap';

  const gridEl = document.createElement('div');
  gridEl.className = 'wardrobe-grid';
  gridEl.setAttribute('role', 'tabpanel');

  gridWrapEl.appendChild(gridEl);
  rootEl.append(headerEl, gridWrapEl);

  function renderTabs() {
    const prevScrollLeft = tabsEl.scrollLeft;
    tabsEl.innerHTML = '';
    for (const cat of pack.categories || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-tab';
      btn.dataset.categoryId = cat.id;
      btn.setAttribute('role', 'tab');
      const isActive = cat.id === activeCategoryId;
      btn.setAttribute('aria-selected', String(isActive));
      if (isActive) btn.classList.add('is-active');

      const iconEl = document.createElement('span');
      iconEl.className = 'cat-tab-icon';
      iconEl.setAttribute('aria-hidden', 'true');
      iconEl.textContent = cat.icon || '✨';

      const labelEl = document.createElement('span');
      labelEl.className = 'cat-tab-label';
      labelEl.textContent = cat.label || cat.id;

      btn.append(iconEl, labelEl);
      btn.addEventListener('click', () => {
        if (activeCategoryId === cat.id) return;
        activeCategoryId = cat.id;
        audio?.playPop?.();
        renderAll(store.getState());
        const activeBtn = tabsEl.querySelector(`.cat-tab[data-category-id="${cat.id}"]`);
        if (activeBtn) {
          const maxScroll = Math.max(0, tabsEl.scrollWidth - tabsEl.clientWidth);
          const centeredLeft = activeBtn.offsetLeft - (tabsEl.clientWidth - activeBtn.offsetWidth) / 2;
          tabsEl.scrollTo({
            left: Math.max(0, Math.min(maxScroll, centeredLeft)),
            behavior: 'smooth',
          });
        }
        gridWrapEl.scrollTop = 0;
      });
      tabsEl.appendChild(btn);
    }
    tabsEl.scrollLeft = prevScrollLeft;
    tabsRail.update();
  }

  function renderPaletteBar(state) {
    const activeCat = (pack.categories || []).find((c) => c.id === activeCategoryId);
    const paletteKey = activeCat?.palette;
    const swatches = paletteKey ? pack.palettes?.[paletteKey] : null;
    const colorKey = resolveColorKey(activeCat, state, pack);

    if (!swatches || !swatches.length || !colorKey) {
      paletteBarEl.hidden = true;
      paletteBarEl.innerHTML = '';
      return;
    }

    paletteBarEl.hidden = false;
    paletteBarEl.innerHTML = '';

    const labelEl = document.createElement('span');
    labelEl.className = 'palette-label';
    labelEl.textContent = `${PALETTE_LABELS[paletteKey] || 'Color'}:`;
    paletteBarEl.appendChild(labelEl);

    const activeHex = (state.colors?.[colorKey] || '').toLowerCase();

    for (const swatch of swatches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn';
      btn.title = swatch.name;
      btn.setAttribute('aria-label', `${swatch.name} color`);
      const isSelected = activeHex === swatch.hex.toLowerCase();
      if (isSelected) btn.classList.add('is-active');
      btn.setAttribute('aria-pressed', String(isSelected));

      const fillEl = document.createElement('span');
      fillEl.className = 'swatch-fill';
      fillEl.style.setProperty('--swatch-color', swatch.hex);
      fillEl.textContent = isSelected ? '✓' : '';

      btn.appendChild(fillEl);
      btn.addEventListener('click', () => {
        store.setColor(colorKey, swatch.hex);
        audio?.playPop?.();
      });
      paletteBarEl.appendChild(btn);
    }
  }

  function renderGrid(state) {
    const activeCat = (pack.categories || []).find((c) => c.id === activeCategoryId);
    const items = getCategoryItems(pack, activeCategoryId);

    gridEl.innerHTML = '';

    if (items.length === 0) {
      gridEl.style.display = 'block';
      const emptyEl = document.createElement('div');
      emptyEl.className = 'wardrobe-empty-state';

      const iconEl = document.createElement('div');
      iconEl.className = 'wardrobe-empty-icon';
      iconEl.textContent = activeCat?.id === 'my_designs' ? '✏️👗' : (activeCat?.icon || '✨');

      const titleEl = document.createElement('p');
      titleEl.className = 'wardrobe-empty-title';
      titleEl.textContent = activeCat?.id === 'my_designs'
        ? 'Your Fashion Sheet Studio'
        : `No ${activeCat?.label || 'items'} yet`;

      const hintEl = document.createElement('p');
      hintEl.className = 'wardrobe-empty-hint';
      hintEl.textContent = activeCat?.id === 'my_designs'
        ? 'Draw a dress on your Fashion Sheet to see it here! ✏️'
        : 'New boutique treasures will sparkle here soon! ✨';

      emptyEl.append(iconEl, titleEl, hintEl);
      gridEl.appendChild(emptyEl);
      return;
    }

    gridEl.style.display = 'grid';

    const isOptionalSingle = Boolean(
      activeCat &&
        !activeCat.required &&
        !activeCat.multiSelect &&
        (OPTIONAL_SINGLE_CATEGORIES.has(activeCat.id) || activeCat.id === 'my_designs')
    );

    if (isOptionalSingle) {
      const currentEquipped = state.equipped?.[activeCat.id];
      const isNoneActive = currentEquipped == null;
      const noneBtn = document.createElement('button');
      noneBtn.type = 'button';
      noneBtn.className = `item-card item-card--none${isNoneActive ? ' is-equipped' : ''}`;
      noneBtn.setAttribute('aria-pressed', String(isNoneActive));

      const thumbEl = document.createElement('div');
      thumbEl.className = 'item-card-thumb';
      const iconSpan = document.createElement('span');
      iconSpan.className = 'item-card-none-icon';
      iconSpan.textContent = '🚫';
      thumbEl.appendChild(iconSpan);

      const nameEl = document.createElement('span');
      nameEl.className = 'item-card-name';
      nameEl.textContent = 'None';

      noneBtn.append(thumbEl, nameEl);
      noneBtn.addEventListener('click', () => {
        store.unequipCategory(activeCat.id);
        audio?.playUndo?.();
      });
      gridEl.appendChild(noneBtn);
    }

    const multiList = activeCat?.multiSelect ? state.multiEquipped?.[activeCat.id] || [] : [];

    for (const item of items) {
      const isEquipped = activeCat?.multiSelect
        ? multiList.includes(item.id)
        : state.equipped?.[activeCat?.id] === item.id;

      const cardBtn = document.createElement('button');
      cardBtn.type = 'button';
      cardBtn.className = `item-card${isEquipped ? ' is-equipped' : ''}`;
      cardBtn.dataset.itemId = item.id;
      cardBtn.setAttribute('aria-pressed', String(isEquipped));

      const thumbEl = document.createElement('div');
      thumbEl.className = `item-card-thumb${item.category === 'background' ? ' item-card-thumb--scene' : ''}`;
      thumbEl.dataset.category = item.category;
      thumbEl.dataset.itemId = item.id;

      const previewUrls = resolveItemPreviewUrls(item, pack);
      for (const previewUrl of previewUrls) {
        const img = document.createElement('img');
        img.src = previewUrl;
        img.alt = item.name;
        img.loading = 'lazy';
        img.decoding = 'async';
        thumbEl.appendChild(img);
      }

      const nameEl = document.createElement('span');
      nameEl.className = 'item-card-name';
      nameEl.textContent = item.name;

      cardBtn.append(thumbEl, nameEl);

      if (isEquipped) {
        const badgeEl = document.createElement('span');
        badgeEl.className = 'item-card-badge';
        badgeEl.setAttribute('aria-hidden', 'true');
        badgeEl.textContent = '✓';
        cardBtn.appendChild(badgeEl);
      }
      cardBtn.addEventListener('click', () => {
        const changed = store.equipItem(item.id);
        if (!changed) {
          audio?.playPop?.();
        } else if (isEquipped) {
          audio?.playUndo?.();
        } else if (item.category === 'pet') {
          audio?.playMeow?.();
        } else {
          audio?.playSparkle?.();
        }
      });

      gridEl.appendChild(cardBtn);
    }
  }

  function renderAll(state) {
    renderTabs();
    renderPaletteBar(state);
    renderGrid(state);
  }

  renderAll(store.getState());
  const unsubscribe = store.subscribe(renderAll);

  return {
    setActiveCategory(categoryId) {
      if ((pack.categories || []).some((c) => c.id === categoryId)) {
        activeCategoryId = categoryId;
        renderAll(store.getState());
      }
    },
    destroy() {
      tabsRail.destroy();
      if (typeof unsubscribe === 'function') unsubscribe();
    },
  };
}
