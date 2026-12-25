/**
 * AmyStyle Stage Renderer & PNG Compositor
 * Renders layered inline SVGs (with scoped IDs and reactive CSS custom properties)
 * plus raster sprites, draggable pet container, stickers, and iPad-safe Canvas PNG export.
 */

import { applyColorDerivation } from './state.js';

const PET_LAYERS = new Set(['pet', 'pet_accessory']);
const SPECIAL_LAYERS = new Set(['pet', 'pet_accessory', 'stickers']);
const NON_CHARACTER_LAYERS = new Set(['background', 'pet', 'pet_accessory', 'stickers']);
const HEAD_BOUND_LAYERS = new Set(['face', 'hair_back', 'hair_front']);
const LIMB_BONES = new Set(['arm-l', 'arm-r', 'leg-l', 'leg-r']);
const SVG_NS = 'http://www.w3.org/2000/svg';

const DEFAULT_RIG_PIVOTS = Object.freeze({
  doll: { x: 512, y: 1425 },
  head: { x: 512, y: 455 },
  'arm-l': { x: 416, y: 522 },
  'arm-r': { x: 608, y: 522 },
  'leg-l': { x: 462, y: 850 },
  'leg-r': { x: 562, y: 850 },
  ground: { x: 512, y: 1429 },
});

/**
 * Resolves a pose definition from a pack by ID (falls back to empty classic pose).
 * @param {object} pack
 * @param {string} poseId
 * @returns {{ id: string, transforms: Record<string, object> }}
 */
export function resolvePose(pack, poseId) {
  if (pack?.posesById instanceof Map && poseId && pack.posesById.has(poseId)) {
    return pack.posesById.get(poseId);
  }
  if (Array.isArray(pack?.poses)) {
    const found = pack.poses.find((p) => p.id === poseId);
    if (found) return found;
  }
  return { id: 'classic', transforms: {} };
}

/**
 * Formats an SVG `transform` attribute string for a single rig bone.
 * @param {object | undefined} spec
 * @param {{ x: number, y: number } | undefined} pivot
 * @returns {string}
 */
export function buildBoneTransform(spec, pivot) {
  if (!spec || typeof spec !== 'object') return '';
  const px = Number.isFinite(pivot?.x) ? pivot.x : 512;
  const py = Number.isFinite(pivot?.y) ? pivot.y : 768;
  const parts = [];

  const tx = Number.isFinite(spec.tx) ? spec.tx : 0;
  const ty = Number.isFinite(spec.ty) ? spec.ty : 0;
  if (tx !== 0 || ty !== 0) {
    parts.push(`translate(${tx} ${ty})`);
  }

  const rot = Number.isFinite(spec.rotate) ? spec.rotate : 0;
  if (rot !== 0) {
    parts.push(`rotate(${rot} ${px} ${py})`);
  }

  const sc = Number.isFinite(spec.scale) && spec.scale > 0 ? spec.scale : 1;
  if (sc !== 1) {
    parts.push(`translate(${px} ${py}) scale(${sc}) translate(${-px} ${-py})`);
  }

  return parts.join(' ');
}

function isHeadBoundSprite(layerName, item) {
  return HEAD_BOUND_LAYERS.has(layerName) || item?.rigBind === 'head';
}

function getEffectiveBoneTransforms(pose, clampLimbs = false) {
  const raw = pose?.transforms || {};
  if (!clampLimbs) return raw;
  const filtered = {};
  for (const [bone, spec] of Object.entries(raw)) {
    if (!LIMB_BONES.has(bone)) filtered[bone] = spec;
  }
  return filtered;
}

/**
 * Injects bone-rig SVG `transform` attributes into a raw SVG string for offscreen Canvas export.
 * Mirrors the exact transform hierarchy applied to live DOM SVGs.
 * @param {string} svgText
 * @param {{ layerName: string, item?: object, pose?: object, rigPivots?: object, clampLimbs?: boolean }} options
 * @returns {string}
 */
export function applyPoseToSvgString(
  svgText,
  { layerName, item = null, pose = null, rigPivots = DEFAULT_RIG_PIVOTS, clampLimbs = false } = {}
) {
  if (typeof svgText !== 'string' || !svgText) return '';
  if (NON_CHARACTER_LAYERS.has(layerName)) return svgText;

  const pivots = { ...DEFAULT_RIG_PIVOTS, ...(rigPivots || {}) };
  const transforms = getEffectiveBoneTransforms(pose, clampLimbs);
  if (Object.keys(transforms).length === 0) return svgText;

  // 1. Apply transforms to explicitly tagged elements (`data-rig="..."`)
  let result = svgText.replace(
    /<([a-zA-Z][\w:-]*)(\b[^>]*\bdata-rig\s*=\s*(["'])([^"']+)\3[^>]*?)(\/?)>/g,
    (full, tag, attrs, _q, bone, selfClose) => {
      const tf = buildBoneTransform(transforms[bone], pivots[bone]);
      if (!tf) return full;
      let nextAttrs = attrs;
      if (/\btransform\s*=\s*["'][^"']*["']/.test(nextAttrs)) {
        nextAttrs = nextAttrs.replace(
          /\btransform\s*=\s*(["'])([^"']*)\1/,
          (_m, q, existing) => `transform=${q}${tf} ${existing}${q}`
        );
      } else {
        nextAttrs += ` transform="${tf}"`;
      }
      return `<${tag}${nextAttrs}${selfClose}>`;
    }
  );

  // 2. Wrap non-<defs>, non-ground content in doll (+ optional head) rig group(s)
  const dollTf = buildBoneTransform(transforms.doll, pivots.doll);
  const headBound = isHeadBoundSprite(layerName, item);
  const headTf = headBound ? buildBoneTransform(transforms.head, pivots.head) : '';

  if (!dollTf && !headTf) return result;

  const openMatch = /<svg\b[^>]*>/i.exec(result);
  const closeIdx = result.lastIndexOf('</svg>');
  if (!openMatch || closeIdx < 0) return result;

  const openEnd = openMatch.index + openMatch[0].length;
  const inner = result.slice(openEnd, closeIdx);

  // Keep <defs>...</defs> and ground shadow element(s) outside the doll transform wrapper
  const extracted = [];
  let body = inner.replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/gi, (m) => {
    extracted.push(m);
    return '';
  });
  body = body.replace(
    /<([a-zA-Z][\w:-]*)\b[^>]*\bdata-rig\s*=\s*["']ground["'][^>]*\/>/gi,
    (m) => {
      extracted.push(m);
      return '';
    }
  );

  let wrapped = body;
  if (headTf) {
    wrapped = `<g data-rig="head" transform="${headTf}">${wrapped}</g>`;
  }
  if (dollTf) {
    wrapped = `<g data-rig-root="doll" transform="${dollTf}">${wrapped}</g>`;
  }

  return `${result.slice(0, openEnd)}${extracted.join('')}${wrapped}${result.slice(closeIdx)}`;
}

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

function applyOffsetStyle(el, offset, refWidth, refHeight, dollSpec = null, dollPivot = null) {
  const x = Number.isFinite(offset?.x) ? offset.x : 0;
  const y = Number.isFinite(offset?.y) ? offset.y : 0;
  const scale = Number.isFinite(offset?.scale) && offset.scale > 0 ? offset.scale : 1;

  const parts = [];
  if (dollSpec) {
    const dtx = Number.isFinite(dollSpec.tx) ? (dollSpec.tx / refWidth) * 100 : 0;
    const dty = Number.isFinite(dollSpec.ty) ? (dollSpec.ty / refHeight) * 100 : 0;
    const drot = Number.isFinite(dollSpec.rotate) ? dollSpec.rotate : 0;
    if (dtx !== 0 || dty !== 0) parts.push(`translate(${dtx}%, ${dty}%)`);
    if (drot !== 0) parts.push(`rotate(${drot}deg)`);
  }

  if (x !== 0 || y !== 0 || scale !== 1) {
    const xPct = (x / refWidth) * 100;
    const yPct = (y / refHeight) * 100;
    parts.push(`translate(${xPct}%, ${yPct}%) scale(${scale})`);
  }

  if (parts.length === 0) {
    el.style.transform = '';
    el.style.transformOrigin = '';
  } else {
    el.style.transform = parts.join(' ');
    if (dollSpec && dollPivot) {
      el.style.transformOrigin = `${(dollPivot.x / refWidth) * 100}% ${(dollPivot.y / refHeight) * 100}%`;
    } else {
      el.style.transformOrigin = 'center center';
    }
  }
}

function prepareRiggedSvgDom(svgEl, layerName, item) {
  if (!svgEl || NON_CHARACTER_LAYERS.has(layerName)) return;
  if (svgEl.querySelector('[data-rig-root="doll"]')) return;

  const doc = svgEl.ownerDocument || document;
  const dollGroup = doc.createElementNS(SVG_NS, 'g');
  dollGroup.setAttribute('data-rig-root', 'doll');

  let targetParent = dollGroup;
  if (isHeadBoundSprite(layerName, item)) {
    const headGroup = doc.createElementNS(SVG_NS, 'g');
    headGroup.setAttribute('data-rig', 'head');
    dollGroup.appendChild(headGroup);
    targetParent = headGroup;
  }

  const children = Array.from(svgEl.childNodes);
  for (const child of children) {
    if (child.nodeType === 1) {
      const tag = child.tagName ? child.tagName.toLowerCase() : '';
      if (tag === 'defs' || child.getAttribute?.('data-rig') === 'ground') {
        continue;
      }
    }
    targetParent.appendChild(child);
  }

  svgEl.appendChild(dollGroup);
}

function applyPoseToSvgElement(svgEl, pose, rigPivots, clampLimbs = false) {
  if (!svgEl) return;
  const pivots = { ...DEFAULT_RIG_PIVOTS, ...(rigPivots || {}) };
  const transforms = getEffectiveBoneTransforms(pose, clampLimbs);

  const dollEl = svgEl.querySelector('[data-rig-root="doll"]');
  if (dollEl) {
    const tf = buildBoneTransform(transforms.doll, pivots.doll);
    if (tf) dollEl.setAttribute('transform', tf);
    else dollEl.removeAttribute('transform');
  }

  const riggedEls = svgEl.querySelectorAll('[data-rig]');
  for (const el of riggedEls) {
    const bone = el.getAttribute('data-rig');
    if (!bone) continue;
    const tf = buildBoneTransform(transforms[bone], pivots[bone]);
    if (tf) el.setAttribute('transform', tf);
    else el.removeAttribute('transform');
  }
}

function hasRasterCharacterGarment(spritesByLayer) {
  for (const [layerName, entries] of spritesByLayer.entries()) {
    if (NON_CHARACTER_LAYERS.has(layerName)) continue;
    for (const entry of entries) {
      if (!isSvgUrl(entry.url)) return true;
    }
  }
  return false;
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
  async function renderLayer(layerName, entries, state, seq, pose, clampLimbs) {
    const layerEl = layerEls.get(layerName);
    if (!layerEl) return;

    const isPet = PET_LAYERS.has(layerName);
    const isCharacterLayer = !NON_CHARACTER_LAYERS.has(layerName);
    const refW = isPet ? petW : canvasW;
    const refH = isPet ? petH : canvasH;
    const rigPivots = pack.rigPivots || DEFAULT_RIG_PIVOTS;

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
        // Reuse existing DOM node; only update CSS vars, offset & pose transforms in-place
        applyCssVarsToElement(wrapper, getSpriteCssVars(item, state));
        const svgEl = wrapper.querySelector('svg');
        if (svgEl) {
          applyOffsetStyle(wrapper, item.offset, refW, refH);
          if (isCharacterLayer) {
            applyPoseToSvgElement(svgEl, pose, rigPivots, clampLimbs);
          }
        } else {
          applyOffsetStyle(
            wrapper,
            item.offset,
            refW,
            refH,
            isCharacterLayer ? pose?.transforms?.doll : null,
            rigPivots.doll || DEFAULT_RIG_PIVOTS.doll
          );
        }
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

      if (isSvgUrl(url)) {
        applyOffsetStyle(wrapper, item.offset, refW, refH);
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
            if (isCharacterLayer) {
              prepareRiggedSvgDom(svgEl, layerName, item);
              applyPoseToSvgElement(svgEl, pose, rigPivots, clampLimbs);
            }
          }
        } catch (err) {
          console.warn(`AmyStyle renderer: failed to load SVG "${url}"`, err);
          continue;
        }
      } else {
        applyOffsetStyle(
          wrapper,
          item.offset,
          refW,
          refH,
          isCharacterLayer ? pose?.transforms?.doll : null,
          rigPivots.doll || DEFAULT_RIG_PIVOTS.doll
        );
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
    const pose = resolvePose(pack, state.pose);
    const clampLimbs = hasRasterCharacterGarment(spritesByLayer);
    const tasks = [];
    for (const layerName of pack.layers) {
      if (layerName === 'stickers') continue;
      tasks.push(renderLayer(layerName, spritesByLayer.get(layerName) || [], state, seq, pose, clampLimbs));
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
    const pose = resolvePose(pack, state.pose);
    const clampLimbs = hasRasterCharacterGarment(spritesByLayer);
    const rigPivots = pack.rigPivots || DEFAULT_RIG_PIVOTS;
    const petBoxW = width * (petW / canvasW);
    const petBoxH = height * (petH / canvasH);
    const petPos = state.petPosition || { xPct: 77, yPct: 81 };
    const petCenterX = (petPos.xPct / 100) * width;
    const petCenterY = (petPos.yPct / 100) * height;
    const petBoxX = petCenterX - petBoxW / 2;
    const petBoxY = petCenterY - petBoxH / 2;

    const drawSpriteEntry = async (entry, boxX, boxY, boxW, boxH, refW, refH) => {
      const { item, layerName, url } = entry;
      const cssVars = getSpriteCssVars(item, state);
      const isCharacterLayer = !NON_CHARACTER_LAYERS.has(layerName);
      let img;
      let objectUrl = null;
      let rasterDollSpec = null;

      try {
        if (isSvgUrl(url)) {
          const rawSvg = await fetchSvgText(url);
          const posedSvg = isCharacterLayer
            ? applyPoseToSvgString(rawSvg, { layerName, item, pose, rigPivots, clampLimbs })
            : rawSvg;
          const concreteSvg = resolveCssVarsInSvg(posedSvg, cssVars, { width: refW, height: refH });
          const svgBlob = new Blob([concreteSvg], { type: 'image/svg+xml;charset=utf-8' });
          objectUrl = URL.createObjectURL(svgBlob);
          img = await loadImageFromSrc(objectUrl);
        } else {
          if (isCharacterLayer) rasterDollSpec = pose?.transforms?.doll || null;
          img = await loadImageFromSrc(url, { crossOrigin: !url.startsWith('data:') });
        }

        const offX = Number.isFinite(item.offset?.x) ? (item.offset.x / refW) * boxW : 0;
        const offY = Number.isFinite(item.offset?.y) ? (item.offset.y / refH) * boxH : 0;
        const scale = Number.isFinite(item.offset?.scale) && item.offset.scale > 0 ? item.offset.scale : 1;

        ctx.save();
        if (rasterDollSpec) {
          const dPivot = rigPivots.doll || DEFAULT_RIG_PIVOTS.doll;
          const dpx = boxX + (dPivot.x / refW) * boxW;
          const dpy = boxY + (dPivot.y / refH) * boxH;
          const dtx = Number.isFinite(rasterDollSpec.tx) ? (rasterDollSpec.tx / refW) * boxW : 0;
          const dty = Number.isFinite(rasterDollSpec.ty) ? (rasterDollSpec.ty / refH) * boxH : 0;
          const drot = Number.isFinite(rasterDollSpec.rotate) ? (rasterDollSpec.rotate * Math.PI) / 180 : 0;
          if (dtx !== 0 || dty !== 0) ctx.translate(dtx, dty);
          if (drot !== 0) {
            ctx.translate(dpx, dpy);
            ctx.rotate(drot);
            ctx.translate(-dpx, -dpy);
          }
        }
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
