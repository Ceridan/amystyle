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
  if (layers.socks && layers.bottom) {
    return [resolve(layers.socks), resolve(layers.bottom)];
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

  let renderedTabsBuilt = false;
  let renderedPaletteSig = null;
  let renderedGridSig = null;

  function buildTabs() {
    tabsEl.innerHTML = '';
    for (const cat of pack.categories || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-tab';
      btn.dataset.categoryId = cat.id;
      btn.setAttribute('role', 'tab');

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
    renderedTabsBuilt = true;
    tabsRail.update();
  }

  function renderTabs() {
    if (!renderedTabsBuilt) {
      buildTabs();
    }
    for (const btn of tabsEl.querySelectorAll('.cat-tab')) {
      const isActive = btn.dataset.categoryId === activeCategoryId;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    }
  }

  function renderPaletteBar(state) {
    const activeCat = (pack.categories || []).find((c) => c.id === activeCategoryId);
    const paletteKey = activeCat?.palette;
    const swatches = paletteKey ? pack.palettes?.[paletteKey] : null;
    const colorKey = resolveColorKey(activeCat, state, pack);

    if (!swatches || !swatches.length || !colorKey) {
      if (renderedPaletteSig !== 'hidden') {
        paletteBarEl.hidden = true;
        paletteBarEl.innerHTML = '';
        renderedPaletteSig = 'hidden';
      }
      return;
    }

    const activeHex = (state.colors?.[colorKey] || '').toLowerCase();
    const paletteSig = `${activeCategoryId}::${paletteKey}::${colorKey}`;

    if (renderedPaletteSig !== paletteSig) {
      paletteBarEl.hidden = false;
      paletteBarEl.innerHTML = '';

      const labelEl = document.createElement('span');
      labelEl.className = 'palette-label';
      labelEl.textContent = `${PALETTE_LABELS[paletteKey] || 'Color'}:`;
      paletteBarEl.appendChild(labelEl);

      for (const swatch of swatches) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'swatch-btn';
        btn.dataset.swatchHex = swatch.hex.toLowerCase();
        btn.title = swatch.name;
        btn.setAttribute('aria-label', `${swatch.name} color`);

        const fillEl = document.createElement('span');
        fillEl.className = 'swatch-fill';
        fillEl.style.setProperty('--swatch-color', swatch.hex);

        btn.appendChild(fillEl);
        btn.addEventListener('click', () => {
          store.setColor(colorKey, swatch.hex);
          audio?.playPop?.();
        });
        paletteBarEl.appendChild(btn);
      }
      renderedPaletteSig = paletteSig;
    }

    for (const btn of paletteBarEl.querySelectorAll('.swatch-btn')) {
      const isSelected = activeHex === btn.dataset.swatchHex;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
      const fillEl = btn.querySelector('.swatch-fill');
      if (fillEl) fillEl.textContent = isSelected ? '✓' : '';
    }
  }

  function setCardEquippedState(cardBtn, isEquipped) {
    cardBtn.classList.toggle('is-equipped', isEquipped);
    cardBtn.setAttribute('aria-pressed', String(isEquipped));
    const existingBadge = cardBtn.querySelector('.item-card-badge');
    if (isEquipped && !existingBadge) {
      const badgeEl = document.createElement('span');
      badgeEl.className = 'item-card-badge';
      badgeEl.setAttribute('aria-hidden', 'true');
      badgeEl.textContent = '✓';
      cardBtn.appendChild(badgeEl);
    } else if (!isEquipped && existingBadge) {
      existingBadge.remove();
    }
  }

  function renderGrid(state) {
    const activeCat = (pack.categories || []).find((c) => c.id === activeCategoryId);
    const items = getCategoryItems(pack, activeCategoryId);
    const gridSig = `${activeCategoryId}::${items.map((it) => it.id).join(',')}`;

    if (renderedGridSig !== gridSig) {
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
        renderedGridSig = gridSig;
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
        const noneBtn = document.createElement('button');
        noneBtn.type = 'button';
        noneBtn.className = 'item-card item-card--none';
        noneBtn.dataset.noneFor = activeCat.id;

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

      for (const item of items) {
        const cardBtn = document.createElement('button');
        cardBtn.type = 'button';
        cardBtn.className = item.themeId ? 'item-card item-card--themed' : 'item-card';
        cardBtn.dataset.itemId = item.id;
        if (item.themeId) {
          cardBtn.dataset.themeId = item.themeId;
        }

        const thumbEl = document.createElement('div');
        thumbEl.className = `item-card-thumb${item.category === 'background' ? ' item-card-thumb--scene' : ''}`;
        thumbEl.dataset.category = item.category;
        thumbEl.dataset.itemId = item.id;
        if (item.thumbZone) {
          thumbEl.dataset.thumbZone = item.thumbZone;
        }

        const previewUrls = resolveItemPreviewUrls(item, pack);
        for (const previewUrl of previewUrls) {
          const img = document.createElement('img');
          img.src = previewUrl;
          img.alt = item.name;
          img.loading = 'lazy';
          img.decoding = 'async';
          thumbEl.appendChild(img);
        }

        if (item.themeIcon) {
          const themeBadgeEl = document.createElement('span');
          themeBadgeEl.className = 'item-card-theme-badge';
          themeBadgeEl.textContent = item.themeIcon;
          themeBadgeEl.title = item.themeName || 'Theme Pack';
          themeBadgeEl.setAttribute('aria-hidden', 'true');
          cardBtn.appendChild(themeBadgeEl);
        }

        const nameEl = document.createElement('span');
        nameEl.className = 'item-card-name';
        nameEl.textContent = item.name;

        cardBtn.append(thumbEl, nameEl);

        cardBtn.addEventListener('click', () => {
          const current = store.getState();
          const wasEquipped = activeCat?.multiSelect
            ? (current.multiEquipped?.[activeCat.id] || []).includes(item.id)
            : current.equipped?.[activeCat?.id] === item.id;
          const changed = store.equipItem(item.id);
          if (!changed) {
            audio?.playPop?.();
          } else if (wasEquipped) {
            audio?.playUndo?.();
          } else if (item.category === 'pet') {
            audio?.playMeow?.();
          } else {
            audio?.playSparkle?.();
          }
        });

        gridEl.appendChild(cardBtn);
      }

      renderedGridSig = gridSig;
    }

    if (items.length === 0) return;

    // Update equipped highlights in-place so <img> thumbnails are never destroyed or flickered
    const noneBtn = gridEl.querySelector('.item-card--none');
    if (noneBtn && activeCat) {
      const isNoneActive = state.equipped?.[activeCat.id] == null;
      noneBtn.classList.toggle('is-equipped', isNoneActive);
      noneBtn.setAttribute('aria-pressed', String(isNoneActive));
    }

    const multiList = activeCat?.multiSelect ? state.multiEquipped?.[activeCat.id] || [] : [];
    for (const cardBtn of gridEl.querySelectorAll('.item-card[data-item-id]')) {
      const itemId = cardBtn.dataset.itemId;
      const isEquipped = activeCat?.multiSelect
        ? multiList.includes(itemId)
        : state.equipped?.[activeCat?.id] === itemId;
      setCardEquippedState(cardBtn, isEquipped);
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
