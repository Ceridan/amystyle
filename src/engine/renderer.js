/**
 * AmyStyle Stage Renderer & PNG Compositor
 * Renders layered inline SVGs (with scoped IDs and reactive CSS custom properties)
 * plus raster sprites, draggable pet container, stickers, and iPad-safe Canvas PNG export.
 */

import { applyColorDerivation } from './state.js';

const PET_LAYERS = new Set(['pet', 'pet_accessory']);
const SPECIAL_LAYERS = new Set(['pet', 'pet_accessory', 'stickers']);

/**
 * Determines whether an asset URL points to an SVG sprite.
 * @param {string} url
 * @returns {boolean}
 */
export function isSvgUrl(url) {
  if (typeof url !== 'string') return false;
  return /\.svg(?:[?#].*)?$/i.test(url.trim());
}

/**
 * Scopes all `id="..."` attributes and matching `url(#...)`, `href="#..."`,
 * and `xlink:href="#..."` references inside an SVG string so multiple inlined
 * sprites never suffer `<linearGradient>` / `<clipPath>` / `<mask>` ID collisions.
 * @param {string} svgText
 * @param {string} scopePrefix
 * @returns {string}
 */
export function scopeSvgIds(svgText, scopePrefix) {
  if (typeof svgText !== 'string' || !svgText) return '';
  const safePrefix = String(scopePrefix || 'layer').replace(/[^a-zA-Z0-9_-]/g, '_');

  const ids = new Set();
  const idScanRe = /\bid\s*=\s*(["'])([^"']+)\1/g;
  let match;
  while ((match = idScanRe.exec(svgText)) !== null) {
    if (match[2]) ids.add(match[2]);
  }

  if (ids.size === 0) return svgText;

  const prefixToken = `${safePrefix}__`;
  const mapId = (id) => (id.startsWith(prefixToken) ? id : `${prefixToken}${id}`);

  let scoped = svgText.replace(
    /(\bid\s*=\s*)(["'])([^"']+)\2/g,
    (full, attr, quote, id) => (ids.has(id) ? `${attr}${quote}${mapId(id)}${quote}` : full)
  );

  scoped = scoped.replace(
    /url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,
    (full, _quote, id) => (ids.has(id) ? `url(#${mapId(id)})` : full)
  );

  scoped = scoped.replace(
    /(\b(?:xlink:)?href\s*=\s*)(["'])#([^"']+)\2/g,
    (full, attr, quote, id) => (ids.has(id) ? `${attr}${quote}#${mapId(id)}${quote}` : full)
  );

  return scoped;
}

/**
 * Splits the top-level arguments of a CSS `var(...)` expression into `[varName, fallback]`.
 * Properly respects nested parentheses such as `var(--a, rgb(255, 0, 128))`.
 * @param {string} inner
 * @returns {[string, string | null]}
 */
function splitVarArgs(inner) {
  let depth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      return [inner.slice(0, i).trim(), inner.slice(i + 1).trim()];
    }
  }
  return [inner.trim(), null];
}

/**
 * Replaces CSS `var(--token, fallback)` calls in an SVG string with concrete color values
 * and ensures explicit `xmlns`, `width`, and `height` attributes for iPad Safari Canvas export.
 * @param {string} svgText
 * @param {Record<string, string>} cssVars
 * @param {{ width?: number, height?: number }} [dimensions]
 * @returns {string}
 */
export function resolveCssVarsInSvg(svgText, cssVars = {}, dimensions = null) {
  if (typeof svgText !== 'string' || !svgText) return '';

  const resolveString = (input, depth = 0) => {
    if (depth > 6 || !input.includes('var(')) return input;
    let out = '';
    let idx = 0;

    while (idx < input.length) {
      const start = input.indexOf('var(', idx);
      if (start < 0) {
        out += input.slice(idx);
        break;
      }

      out += input.slice(idx, start);

      // Find matching closing parenthesis
      let cursor = start + 4;
      let parenDepth = 1;
      while (cursor < input.length && parenDepth > 0) {
        if (input[cursor] === '(') parenDepth += 1;
        else if (input[cursor] === ')') parenDepth -= 1;
        cursor += 1;
      }

      if (parenDepth !== 0) {
        // Malformed var(), emit verbatim
        out += input.slice(start);
        break;
      }

      const inner = input.slice(start + 4, cursor - 1);
      const [tokenName, fallback] = splitVarArgs(inner);
      if (tokenName && Object.prototype.hasOwnProperty.call(cssVars, tokenName) && cssVars[tokenName]) {
        out += cssVars[tokenName];
      } else if (fallback !== null) {
        out += resolveString(fallback, depth + 1);
      } else {
        out += input.slice(start, cursor);
      }

      idx = cursor;
    }

    return out;
  };

  let resolved = resolveString(svgText);

  // Ensure root <svg ...> tag carries xmlns and explicit width/height for Safari SVG-to-Canvas
  resolved = resolved.replace(/<svg\b([^>]*)>/i, (full, attrs) => {
    let nextAttrs = attrs;

    if (!/\bxmlns\s*=/.test(nextAttrs)) {
      nextAttrs += ' xmlns="http://www.w3.org/2000/svg"';
    }

    let width = dimensions?.width;
    let height = dimensions?.height;
    if (!width || !height) {
      const vbMatch = /\bviewBox\s*=\s*["']\s*[-0-9.]+\s+[-0-9.]+\s+([0-9.]+)\s+([0-9.]+)\s*["']/i.exec(nextAttrs);
      if (vbMatch) {
        width = width || Number(vbMatch[1]);
        height = height || Number(vbMatch[2]);
      }
    }

    if (width) {
      if (/\bwidth\s*=\s*["'][^"']*%[^"']*["']/i.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(/\bwidth\s*=\s*["'][^"']*["']/i, `width="${width}"`);
      } else if (!/\bwidth\s*=/.test(nextAttrs)) {
        nextAttrs += ` width="${width}"`;
      }
    }
    if (height) {
      if (/\bheight\s*=\s*["'][^"']*%[^"']*["']/i.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(/\bheight\s*=\s*["'][^"']*["']/i, `height="${height}"`);
      } else if (!/\bheight\s*=/.test(nextAttrs)) {
        nextAttrs += ` height="${height}"`;
      }
    }

    return `<svg${nextAttrs}>`;
  });

  return resolved;
}

/**
 * Computes global character CSS custom properties (skin, eye, hair) from state.colors.
 * @param {object} state
 * @returns {Record<string, string>}
 */
export function getGlobalCssVars(state) {
  const colors = state?.colors || {};
  return {
    ...applyColorDerivation('skin', colors.skin || '#f6cbb0'),
    ...applyColorDerivation('eye', colors.eye || '#4a88d8'),
    ...applyColorDerivation('hair', colors.hair || '#6b3e26'),
  };
}

/**
 * Computes CSS custom properties for a specific equipped item.
 * @param {object} item
 * @param {object} state
 * @returns {Record<string, string>}
 */
export function getSpriteCssVars(item, state) {
  const globalVars = getGlobalCssVars(state);
  if (!item || !item.tintable) {
    return globalVars;
  }

  const colors = state?.colors || {};
  const colorKey = item.colorKey || item.category;
  const hex = colors[colorKey] || colors[item.category];
  if (!hex) return globalVars;

  return {
    ...globalVars,
    ...applyColorDerivation(colorKey, hex),
  };
}

/**
 * Collects all currently active sprite entries grouped by layer name in deterministic order.
 * @param {object} pack
 * @param {object} state
 * @returns {Map<string, Array<{ item: object, layerName: string, url: string }>>}
 */
function collectActiveSpritesByLayer(pack, state) {
  const byLayer = new Map();
  for (const layerName of pack.layers) {
    byLayer.set(layerName, []);
  }

  const activeItems = [];
  const hasPet = Boolean(state.equipped?.pet && pack.itemsById.has(state.equipped.pet));

  for (const cat of pack.categories) {
    if (cat.multiSelect) {
      const ids = state.multiEquipped?.[cat.id] || [];
      for (const id of ids) {
        const item = pack.itemsById.get(id);
        if (item) activeItems.push(item);
      }
    } else {
      if (cat.id === 'pet_accessory' && !hasPet) continue;
      const id = state.equipped?.[cat.id];
      if (!id) continue;
      const item = pack.itemsById.get(id);
      if (item) activeItems.push(item);
    }
  }

  for (const item of activeItems) {
    if (!item.layers || typeof item.layers !== 'object') continue;
    for (const [layerName, relPath] of Object.entries(item.layers)) {
      if (!byLayer.has(layerName) || !relPath) continue;
      const url = pack.resolveAssetUrl(relPath);
      if (!url) continue;
      byLayer.get(layerName).push({ item, layerName, url });
    }
  }

  return byLayer;
}

function applyOffsetStyle(el, offset, refWidth, refHeight) {
  const x = Number.isFinite(offset?.x) ? offset.x : 0;
  const y = Number.isFinite(offset?.y) ? offset.y : 0;
  const scale = Number.isFinite(offset?.scale) && offset.scale > 0 ? offset.scale : 1;

  if (x === 0 && y === 0 && scale === 1) {
    el.style.transform = '';
    el.style.transformOrigin = '';
  } else {
    const xPct = (x / refWidth) * 100;
    const yPct = (y / refHeight) * 100;
    el.style.transform = `translate(${xPct}%, ${yPct}%) scale(${scale})`;
    el.style.transformOrigin = 'center center';
  }
}

function applyCssVarsToElement(el, vars) {
  for (const [prop, val] of Object.entries(vars)) {
    el.style.setProperty(prop, val);
  }
}

function loadImageFromSrc(src, { crossOrigin = false } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image for canvas export: ${src.slice(0, 80)}`));
    img.src = src;
  });
}

/**
 * Creates the layered stage renderer mounted into `stageContainerEl`.
 * @param {HTMLElement} stageContainerEl
 * @param {object} pack
 * @param {{ fetchImpl?: typeof fetch }} [options]
 */
export function createStageRenderer(stageContainerEl, pack, options = {}) {
  if (!stageContainerEl) {
    throw new Error('createStageRenderer requires a valid stageContainerEl.');
  }

  const fetchFn = options.fetchImpl || globalThis.fetch;
  const svgCache = new Map();
  let renderSeq = 0;

  const canvasW = pack.canvas?.width || 1024;
  const canvasH = pack.canvas?.height || 1536;
  const petW = pack.petCanvas?.width || 420;
  const petH = pack.petCanvas?.height || 420;

  // Build deterministic layered DOM scaffold inside stageContainerEl
  stageContainerEl.innerHTML = '';

  const dollCanvasEl = document.createElement('div');
  dollCanvasEl.className = 'doll-canvas';
  dollCanvasEl.style.position = 'relative';
  dollCanvasEl.style.aspectRatio = `${canvasW} / ${canvasH}`;
  dollCanvasEl.style.overflow = 'hidden';

  const layerEls = new Map();

  for (const layerName of pack.layers) {
    if (SPECIAL_LAYERS.has(layerName)) continue;
    const layerEl = document.createElement('div');
    layerEl.className = `stage-layer stage-layer--${layerName}`;
    layerEl.dataset.layer = layerName;
    layerEl.style.position = 'absolute';
    layerEl.style.inset = '0';
    layerEl.style.pointerEvents = 'none';
    dollCanvasEl.appendChild(layerEl);
    layerEls.set(layerName, layerEl);
  }

  // Pet companion container (pet + pet_accessory drag together as one unit)
  const petLayerEl = document.createElement('div');
  petLayerEl.className = 'pet-layer';
  petLayerEl.dataset.layer = 'pet-group';
  petLayerEl.dataset.draggable = 'pet';
  petLayerEl.style.position = 'absolute';
  petLayerEl.style.width = `${(petW / canvasW) * 100}%`;
  petLayerEl.style.aspectRatio = `${petW} / ${petH}`;
  petLayerEl.style.transform = 'translate(-50%, -50%)';
  petLayerEl.style.touchAction = 'none';
  petLayerEl.style.cursor = 'grab';
  petLayerEl.style.userSelect = 'none';

  for (const petLayerName of ['pet', 'pet_accessory']) {
    if (!pack.layers.includes(petLayerName)) continue;
    const subLayerEl = document.createElement('div');
    subLayerEl.className = `stage-layer stage-layer--${petLayerName}`;
    subLayerEl.dataset.layer = petLayerName;
    subLayerEl.style.position = 'absolute';
    subLayerEl.style.inset = '0';
    subLayerEl.style.pointerEvents = 'none';
    petLayerEl.appendChild(subLayerEl);
    layerEls.set(petLayerName, subLayerEl);
  }
  dollCanvasEl.appendChild(petLayerEl);

  // Stickers overlay
  const stickersLayerEl = document.createElement('div');
  stickersLayerEl.className = 'stickers-layer';
  stickersLayerEl.dataset.layer = 'stickers';
  stickersLayerEl.style.position = 'absolute';
  stickersLayerEl.style.inset = '0';
  stickersLayerEl.style.pointerEvents = 'none';
  dollCanvasEl.appendChild(stickersLayerEl);

  stageContainerEl.appendChild(dollCanvasEl);

  /**
   * Fetches and caches raw SVG text per URL.
   * @param {string} url
   * @returns {Promise<string>}
   */
  function fetchSvgText(url) {
    if (svgCache.has(url)) {
      return svgCache.get(url);
    }
    const promise = Promise.resolve()
      .then(() => fetchFn(url))
      .then((res) => {
        if (!res || !res.ok) {
          throw new Error(`HTTP ${res ? res.status : 'error'} loading sprite ${url}`);
        }
        return res.text();
      })
      .catch((err) => {
        svgCache.delete(url);
        throw err;
      });
    svgCache.set(url, promise);
    return promise;
  }

  /**
   * Reconciles all sprites in a single layer DOM node with minimal DOM churn.
   */
  async function renderLayer(layerName, entries, state, seq) {
    const layerEl = layerEls.get(layerName);
    if (!layerEl) return;

    const isPet = PET_LAYERS.has(layerName);
    const refW = isPet ? petW : canvasW;
    const refH = isPet ? petH : canvasH;

    // Index existing sprite wrappers by key for flicker-free reuse
    const existingByKey = new Map();
    for (const child of Array.from(layerEl.children)) {
      const key = child.dataset?.spriteKey;
      if (key) existingByKey.set(key, child);
    }

    const desiredKeys = new Set();
    const pendingNodes = [];

    for (const entry of entries) {
      const { item, url } = entry;
      const key = `${layerName}::${item.id}::${url}`;
      desiredKeys.add(key);

      let wrapper = existingByKey.get(key);
      if (wrapper) {
        // Reuse existing DOM node; only update CSS vars & offset
        applyCssVarsToElement(wrapper, getSpriteCssVars(item, state));
        applyOffsetStyle(wrapper, item.offset, refW, refH);
        pendingNodes.push(wrapper);
        continue;
      }

      wrapper = document.createElement('div');
      wrapper.className = 'stage-sprite';
      wrapper.dataset.spriteKey = key;
      wrapper.dataset.itemId = item.id;
      wrapper.dataset.layer = layerName;
      wrapper.style.position = 'absolute';
      wrapper.style.inset = '0';
      applyCssVarsToElement(wrapper, getSpriteCssVars(item, state));
      applyOffsetStyle(wrapper, item.offset, refW, refH);

      if (isSvgUrl(url)) {
        try {
          const rawSvg = await fetchSvgText(url);
          if (seq !== renderSeq) return; // Stale render superseded
          const scopedSvg = scopeSvgIds(rawSvg, `${item.id}_${layerName}`);
          wrapper.innerHTML = scopedSvg;
          const svgEl = wrapper.querySelector('svg');
          if (svgEl) {
            svgEl.style.width = '100%';
            svgEl.style.height = '100%';
            svgEl.style.display = 'block';
            svgEl.setAttribute('aria-hidden', 'true');
          }
        } catch (err) {
          console.warn(`AmyStyle renderer: failed to load SVG "${url}"`, err);
          continue;
        }
      } else {
        const img = document.createElement('img');
        img.className = 'stage-sprite-img';
        img.src = url;
        img.alt = item.name || '';
        img.draggable = false;
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'contain';
        img.style.display = 'block';
        wrapper.appendChild(img);
      }

      pendingNodes.push(wrapper);
    }

    if (seq !== renderSeq) return;

    // Remove sprites no longer active in this layer
    for (const child of Array.from(layerEl.children)) {
      if (!desiredKeys.has(child.dataset?.spriteKey)) {
        layerEl.removeChild(child);
      }
    }

    // Ensure exact z-order matching entries
    for (let i = 0; i < pendingNodes.length; i += 1) {
      const node = pendingNodes[i];
      if (layerEl.children[i] !== node) {
        layerEl.insertBefore(node, layerEl.children[i] || null);
      }
    }
  }

  function renderStickers(stickers = []) {
    const existingByUid = new Map();
    for (const child of Array.from(stickersLayerEl.children)) {
      const uid = child.dataset?.stickerUid;
      if (uid) existingByUid.set(uid, child);
    }

    const activeUids = new Set();
    const ordered = [];

    for (const sticker of stickers) {
      activeUids.add(sticker.uid);
      let el = existingByUid.get(sticker.uid);
      if (!el) {
        el = document.createElement('div');
        el.className = 'stage-sticker sticker-item';
        el.dataset.stickerUid = sticker.uid;
        el.dataset.draggable = 'sticker';
        el.style.position = 'absolute';
        el.style.transform = 'translate(-50%, -50%)';
        el.style.pointerEvents = 'auto';
        el.style.touchAction = 'none';
        el.style.userSelect = 'none';
        el.style.cursor = 'grab';
        el.style.lineHeight = '1';

        const glyphEl = document.createElement('span');
        glyphEl.className = 'sticker-glyph';
        el.appendChild(glyphEl);
      }
      const glyphEl = el.querySelector('.sticker-glyph');
      if (glyphEl) {
        glyphEl.textContent = sticker.emoji;
      } else {
        el.textContent = sticker.emoji;
      }
      el.style.left = `${sticker.xPct}%`;
      el.style.top = `${sticker.yPct}%`;
      ordered.push(el);
    }

    for (const child of Array.from(stickersLayerEl.children)) {
      if (!activeUids.has(child.dataset?.stickerUid)) {
        stickersLayerEl.removeChild(child);
      }
    }

    for (let i = 0; i < ordered.length; i += 1) {
      if (stickersLayerEl.children[i] !== ordered[i]) {
        stickersLayerEl.insertBefore(ordered[i], stickersLayerEl.children[i] || null);
      }
    }
  }

  /**
   * Renders the given outfit state into the stage DOM.
   * Returns a Promise that resolves once any newly fetched SVGs are mounted.
   * @param {object} state
   * @returns {Promise<void>}
   */
  function render(state) {
    renderSeq += 1;
    const seq = renderSeq;

    // 1. Update global character CSS custom properties (instant, 0-flicker)
    applyCssVarsToElement(dollCanvasEl, getGlobalCssVars(state));

    // 2. Position & show/hide draggable pet companion container
    const hasPet = Boolean(state.equipped?.pet && pack.itemsById.has(state.equipped.pet));
    const petPos = state.petPosition || { xPct: 77, yPct: 81 };
    petLayerEl.style.left = `${petPos.xPct}%`;
    petLayerEl.style.top = `${petPos.yPct}%`;
    petLayerEl.hidden = !hasPet;
    petLayerEl.style.display = hasPet ? '' : 'none';

    // 3. Render stickers immediately
    renderStickers(state.stickers || []);

    // 4. Reconcile all sprite layers in pack.layers order
    const spritesByLayer = collectActiveSpritesByLayer(pack, state);
    const tasks = [];
    for (const layerName of pack.layers) {
      if (layerName === 'stickers') continue;
      tasks.push(renderLayer(layerName, spritesByLayer.get(layerName) || [], state, seq));
    }

    return Promise.all(tasks).then(() => undefined);
  }

  /**
   * Composites all active layers, pet + pet accessory at petPosition, and stickers
   * onto an offscreen HTML5 Canvas with resolved concrete SVG colors for iPad Safari.
   * @param {object} state
   * @param {{ width?: number, height?: number }} [exportOptions]
   * @returns {Promise<Blob>}
   */
  async function exportToPngBlob(state, { width = 1024, height = 1536 } = {}) {
    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;
    const ctx = offscreen.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context for PNG export.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Soft boutique fallback backdrop in case no background is equipped
    ctx.fillStyle = '#fff7fb';
    ctx.fillRect(0, 0, width, height);

    const spritesByLayer = collectActiveSpritesByLayer(pack, state);
    const petBoxW = width * (petW / canvasW);
    const petBoxH = height * (petH / canvasH);
    const petPos = state.petPosition || { xPct: 77, yPct: 81 };
    const petCenterX = (petPos.xPct / 100) * width;
    const petCenterY = (petPos.yPct / 100) * height;
    const petBoxX = petCenterX - petBoxW / 2;
    const petBoxY = petCenterY - petBoxH / 2;

    const drawSpriteEntry = async (entry, boxX, boxY, boxW, boxH, refW, refH) => {
      const { item, url } = entry;
      const cssVars = getSpriteCssVars(item, state);
      let img;
      let objectUrl = null;

      try {
        if (isSvgUrl(url)) {
          const rawSvg = await fetchSvgText(url);
          const concreteSvg = resolveCssVarsInSvg(rawSvg, cssVars, { width: refW, height: refH });
          const svgBlob = new Blob([concreteSvg], { type: 'image/svg+xml;charset=utf-8' });
          objectUrl = URL.createObjectURL(svgBlob);
          img = await loadImageFromSrc(objectUrl);
        } else {
          img = await loadImageFromSrc(url, { crossOrigin: !url.startsWith('data:') });
        }

        const offX = Number.isFinite(item.offset?.x) ? (item.offset.x / refW) * boxW : 0;
        const offY = Number.isFinite(item.offset?.y) ? (item.offset.y / refH) * boxH : 0;
        const scale = Number.isFinite(item.offset?.scale) && item.offset.scale > 0 ? item.offset.scale : 1;

        ctx.save();
        ctx.translate(boxX + boxW / 2 + offX, boxY + boxH / 2 + offY);
        if (scale !== 1) ctx.scale(scale, scale);
        ctx.drawImage(img, -boxW / 2, -boxH / 2, boxW, boxH);
        ctx.restore();
      } catch (err) {
        console.warn(`AmyStyle export: skipping failed sprite "${url}"`, err);
      } finally {
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
        }
      }
    };

    for (const layerName of pack.layers) {
      if (layerName === 'stickers') {
        const stickers = state.stickers || [];
        if (stickers.length > 0) {
          const fontSize = Math.round(width * 0.085);
          ctx.save();
          ctx.font = `${fontSize}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const sticker of stickers) {
            const sx = (sticker.xPct / 100) * width;
            const sy = (sticker.yPct / 100) * height;
            ctx.fillText(sticker.emoji, sx, sy);
          }
          ctx.restore();
        }
        continue;
      }

      const entries = spritesByLayer.get(layerName) || [];
      const isPet = PET_LAYERS.has(layerName);

      for (const entry of entries) {
        if (isPet) {
          await drawSpriteEntry(entry, petBoxX, petBoxY, petBoxW, petBoxH, petW, petH);
        } else {
          await drawSpriteEntry(entry, 0, 0, width, height, canvasW, canvasH);
        }
      }
    }

    return new Promise((resolve, reject) => {
      offscreen.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas toBlob returned null.'));
      }, 'image/png');
    });
  }

  return {
    render,
    exportToPngBlob,
  };
}
