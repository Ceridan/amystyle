/**
 * AmyStyle Pack Catalog Loader
 * Loads and normalizes asset pack manifests using strictly relative URLs.
 */

const EXTERNAL_OR_DATA_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * Computes the directory base URL for a pack manifest URL without introducing root-anchored `/` paths.
 * @param {string} manifestUrl
 * @returns {string}
 */
export function computeBaseUrl(manifestUrl = './assets/packs/starter-disney/catalog.json') {
  const clean = String(manifestUrl || '').split(/[?#]/)[0].trim();
  if (!clean) return './';

  if (EXTERNAL_OR_DATA_RE.test(clean)) {
    const lastSlash = clean.lastIndexOf('/');
    return lastSlash >= 0 ? clean.slice(0, lastSlash + 1) : clean;
  }

  // Strip any accidental leading slashes to stay portable on subpaths
  const stripped = clean.replace(/^\/+/, '');
  const lastSlash = stripped.lastIndexOf('/');
  if (lastSlash < 0) return './';

  const dir = stripped.slice(0, lastSlash + 1);
  if (dir.startsWith('./') || dir.startsWith('../')) {
    return dir;
  }
  return `./${dir}`;
}

/**
 * Resolves a pack-relative asset path against a base URL.
 * Guarantees relative paths never become root-anchored `/`.
 * @param {string} baseUrl
 * @param {string} relPath
 * @returns {string}
 */
export function resolveRelativeAssetUrl(baseUrl, relPath) {
  if (!relPath || typeof relPath !== 'string') return '';
  const trimmed = relPath.trim();
  if (!trimmed) return '';

  // Keep data:, blob:, http(s): URLs intact
  if (EXTERNAL_OR_DATA_RE.test(trimmed)) {
    return trimmed;
  }

  // If baseUrl itself is an absolute HTTP(S) URL, resolve with URL API
  if (EXTERNAL_OR_DATA_RE.test(baseUrl)) {
    return new URL(trimmed.replace(/^\/+/, ''), baseUrl).href;
  }

  const normalizedBase = baseUrl ? baseUrl.replace(/^\/+/, '') : './';
  const normalizedRel = trimmed.replace(/^\/+/, '');
  const combined = `${normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`}${normalizedRel}`;

  // Collapse `.` and `..` segments while keeping strictly relative prefix (`./` or `../`)
  const rawParts = combined.split('/');
  const resolved = [];
  let leadingParents = 0;

  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length > 0) {
        resolved.pop();
      } else {
        leadingParents += 1;
      }
    } else {
      resolved.push(part);
    }
  }

  if (leadingParents > 0) {
    const prefix = '../'.repeat(leadingParents);
    return `${prefix}${resolved.join('/')}`;
  }
  return `./${resolved.join('/')}`;
}

/**
 * Computes a relative path from `fromBaseUrl` (e.g. `./assets/packs/starter-disney/`)
 * to `targetUrl` (e.g. `./assets/packs/themes/winter-christmas/sprites/a.svg`),
 * producing `../themes/winter-christmas/sprites/a.svg` so `resolveRelativeAssetUrl`
 * resolves cleanly back to `./assets/packs/themes/winter-christmas/sprites/a.svg`.
 * @param {string} fromBaseUrl
 * @param {string} targetUrl
 * @returns {string}
 */
export function computeRelativeAssetPath(fromBaseUrl, targetUrl) {
  if (!targetUrl || typeof targetUrl !== 'string') return '';
  const trimmed = targetUrl.trim();
  if (!trimmed || EXTERNAL_OR_DATA_RE.test(trimmed)) return trimmed;

  const toParts = (url) =>
    String(url || '')
      .replace(/^\/+/, '')
      .split('/')
      .filter((p) => p && p !== '.');

  const baseParts = toParts(fromBaseUrl);
  const targetParts = toParts(trimmed);

  let common = 0;
  while (
    common < baseParts.length &&
    common < targetParts.length &&
    baseParts[common] === targetParts[common]
  ) {
    common += 1;
  }

  const ups = '../'.repeat(baseParts.length - common);
  const rest = targetParts.slice(common).join('/');
  if (!ups) {
    return rest || '.';
  }
  return `${ups}${rest}`;
}

const MM_DD_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function parseMonthDay(mmdd) {
  if (typeof mmdd !== 'string') return null;
  const match = MM_DD_RE.exec(mmdd.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number(match[2]);
}

/**
 * Determines whether a theme registry entry is active for the given date.
 * Supports `enabled: true`, `enabled: false`, or `enabled: "auto"` with a
 * recurring `schedule: { start: "MM-DD", end: "MM-DD" }` (including year wrap-around).
 * @param {object} entry
 * @param {Date} [now=new Date()]
 * @returns {boolean}
 */
export function isThemeEntryActive(entry, now = new Date()) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.enabled === true) return true;
  if (entry.enabled === false) return false;
  if (entry.enabled !== 'auto') return false;

  const start = parseMonthDay(entry.schedule?.start);
  const end = parseMonthDay(entry.schedule?.end);
  if (start === null || end === null) return false;

  const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const current = (date.getMonth() + 1) * 100 + date.getDate();

  if (start <= end) {
    return current >= start && current <= end;
  }
  // Year wrap-around window (e.g. 12-01 through 01-15)
  return current >= start || current <= end;
}

/**
 * Normalizes a raw item definition from catalog.json or extraItems.
 * @param {object} rawItem
 * @returns {object | null}
 */
function normalizeItem(rawItem) {
  if (!rawItem || typeof rawItem !== 'object') return null;
  if (typeof rawItem.id !== 'string' || !rawItem.id.trim()) return null;
  if (typeof rawItem.category !== 'string' || !rawItem.category.trim()) return null;

  const layers = rawItem.layers && typeof rawItem.layers === 'object'
    ? { ...rawItem.layers }
    : {};

  const rawOffset = rawItem.offset && typeof rawItem.offset === 'object' ? rawItem.offset : {};
  const offset = {
    x: Number.isFinite(rawOffset.x) ? rawOffset.x : 0,
    y: Number.isFinite(rawOffset.y) ? rawOffset.y : 0,
    scale: Number.isFinite(rawOffset.scale) && rawOffset.scale > 0 ? rawOffset.scale : 1,
  };

  return {
    ...rawItem,
    id: rawItem.id.trim(),
    category: rawItem.category.trim(),
    name: typeof rawItem.name === 'string' && rawItem.name.trim() ? rawItem.name.trim() : rawItem.id.trim(),
    layers,
    tintable: Boolean(rawItem.tintable),
    offset,
  };
}

/**
 * Normalizes raw catalog JSON into the runtime Pack structure.
 * @param {object} rawData
 * @param {string} [manifestUrl='./assets/packs/starter-disney/catalog.json']
 * @param {Array<object>} [extraItems=[]]
 * @returns {object}
 */
export function normalizePack(
  rawData,
  manifestUrl = './assets/packs/starter-disney/catalog.json',
  extraItems = []
) {
  if (!rawData || typeof rawData !== 'object') {
    throw new Error('Invalid pack manifest: expected a JSON object.');
  }
  if (typeof rawData.packId !== 'string' || !rawData.packId.trim()) {
    throw new Error('Invalid pack manifest: missing required "packId".');
  }
  if (!Array.isArray(rawData.categories) || rawData.categories.length === 0) {
    throw new Error(`Invalid pack manifest "${rawData.packId}": missing "categories" array.`);
  }
  if (!Array.isArray(rawData.layers) || rawData.layers.length === 0) {
    throw new Error(`Invalid pack manifest "${rawData.packId}": missing "layers" array.`);
  }

  const baseUrl = computeBaseUrl(manifestUrl);
  const resolveAssetUrl = (relPath) => resolveRelativeAssetUrl(baseUrl, relPath);

  const canvas = {
    width: Number(rawData.canvas?.width) || 1024,
    height: Number(rawData.canvas?.height) || 1536,
  };
  const petCanvas = {
    width: Number(rawData.petCanvas?.width) || 420,
    height: Number(rawData.petCanvas?.height) || 420,
  };

  const categories = [];
  const categoriesById = new Map();
  const itemsByCategory = new Map();

  for (const rawCat of rawData.categories) {
    if (!rawCat || typeof rawCat.id !== 'string' || !rawCat.id.trim()) continue;
    const cat = {
      ...rawCat,
      id: rawCat.id.trim(),
      label: typeof rawCat.label === 'string' ? rawCat.label : rawCat.id.trim(),
      icon: typeof rawCat.icon === 'string' ? rawCat.icon : '',
      required: Boolean(rawCat.required),
      multiSelect: Boolean(rawCat.multiSelect),
      replaces: Array.isArray(rawCat.replaces) ? [...rawCat.replaces] : [],
    };
    if (!categoriesById.has(cat.id)) {
      categories.push(cat);
      categoriesById.set(cat.id, cat);
      itemsByCategory.set(cat.id, []);
    }
  }

  const items = [];
  const itemsById = new Map();
  const combinedRawItems = [
    ...(Array.isArray(rawData.items) ? rawData.items : []),
    ...(Array.isArray(extraItems) ? extraItems : []),
  ];

  for (const rawItem of combinedRawItems) {
    const item = normalizeItem(rawItem);
    if (!item) continue;

    // If a later item (e.g. from extraItems) shares an id, replace cleanly
    if (itemsById.has(item.id)) {
      const prev = itemsById.get(item.id);
      const prevIdx = items.indexOf(prev);
      if (prevIdx >= 0) items[prevIdx] = item;
      const prevBucket = itemsByCategory.get(prev.category);
      if (prevBucket) {
        const bIdx = prevBucket.indexOf(prev);
        if (bIdx >= 0) prevBucket.splice(bIdx, 1);
      }
    } else {
      items.push(item);
    }

    itemsById.set(item.id, item);
    if (!itemsByCategory.has(item.category)) {
      itemsByCategory.set(item.category, []);
    }
    itemsByCategory.get(item.category).push(item);
  }

  const palettes = {};
  if (rawData.palettes && typeof rawData.palettes === 'object') {
    for (const [key, list] of Object.entries(rawData.palettes)) {
      if (Array.isArray(list)) {
        palettes[key] = list
          .filter((entry) => entry && typeof entry.hex === 'string')
          .map((entry) => ({ name: entry.name || entry.hex, hex: entry.hex }));
      }
    }
  }

  const defaultOutfit = rawData.defaultOutfit && typeof rawData.defaultOutfit === 'object'
    ? {
        equipped: { ...(rawData.defaultOutfit.equipped || {}) },
        multiEquipped: Object.fromEntries(
          Object.entries(rawData.defaultOutfit.multiEquipped || {}).map(([k, v]) => [
            k,
            Array.isArray(v) ? [...v] : [],
          ])
        ),
        colors: { ...(rawData.defaultOutfit.colors || {}) },
        petPosition: {
          xPct: Number.isFinite(rawData.defaultOutfit.petPosition?.xPct)
            ? rawData.defaultOutfit.petPosition.xPct
            : 77,
          yPct: Number.isFinite(rawData.defaultOutfit.petPosition?.yPct)
            ? rawData.defaultOutfit.petPosition.yPct
            : 81,
        },
      }
    : {
        equipped: {},
        multiEquipped: {},
        colors: {},
        petPosition: { xPct: 77, yPct: 81 },
      };

  return {
    packId: rawData.packId.trim(),
    name: typeof rawData.name === 'string' ? rawData.name : rawData.packId.trim(),
    version: typeof rawData.version === 'string' ? rawData.version : '0.1.0',
    canvas,
    petCanvas,
    layers: [...rawData.layers],
    palettes,
    categories,
    categoriesById,
    defaultOutfit,
    items,
    itemsById,
    itemsByCategory,
    activeThemes: [],
    themeStickers: [],
    baseUrl,
    resolveAssetUrl,
  };
}

/**
 * Merges one or more loaded theme packs onto the end of a base Pack's item lists.
 * Re-bases each theme item's asset paths relative to `pack.baseUrl`, tags items with
 * `themeId` / `themeName` / `themeIcon`, and collects any theme Photo Mode stickers.
 * Does not mutate the original pack.
 * @param {object} pack
 * @param {Array<object>} [themePacks=[]]
 * @returns {object}
 */
export function mergeThemePacks(pack, themePacks = []) {
  if (!Array.isArray(themePacks) || themePacks.length === 0) {
    return pack;
  }

  const rebasedExtraItems = [];
  const activeThemes = [...(pack.activeThemes || [])];
  const stickerSet = new Set(pack.themeStickers || []);

  for (const theme of themePacks) {
    if (!theme || typeof theme !== 'object') continue;
    const themeId = typeof theme.themeId === 'string' ? theme.themeId.trim() : '';
    if (!themeId) continue;

    const themeName = typeof theme.name === 'string' && theme.name.trim() ? theme.name.trim() : themeId;
    const themeIcon = typeof theme.icon === 'string' && theme.icon.trim() ? theme.icon.trim() : '✨';
    const themeVersion = typeof theme.version === 'string' ? theme.version : '1.0.0';
    const themeBaseUrl = theme.baseUrl || './';

    activeThemes.push({
      id: themeId,
      name: themeName,
      icon: themeIcon,
      version: themeVersion,
    });

    if (Array.isArray(theme.stickers)) {
      for (const glyph of theme.stickers) {
        if (typeof glyph === 'string' && glyph.trim()) {
          stickerSet.add(glyph.trim());
        }
      }
    }

    for (const rawItem of Array.isArray(theme.items) ? theme.items : []) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const rebasedLayers = {};
      if (rawItem.layers && typeof rawItem.layers === 'object') {
        for (const [layerName, relPath] of Object.entries(rawItem.layers)) {
          if (typeof relPath !== 'string' || !relPath.trim()) continue;
          const resolvedUrl = resolveRelativeAssetUrl(themeBaseUrl, relPath);
          rebasedLayers[layerName] = computeRelativeAssetPath(pack.baseUrl, resolvedUrl);
        }
      }

      const rebasedItem = {
        ...rawItem,
        layers: rebasedLayers,
        themeId,
        themeName,
        themeIcon,
      };

      if (typeof rawItem.thumbnail === 'string' && rawItem.thumbnail.trim()) {
        const resolvedThumb = resolveRelativeAssetUrl(themeBaseUrl, rawItem.thumbnail);
        rebasedItem.thumbnail = computeRelativeAssetPath(pack.baseUrl, resolvedThumb);
      }

      rebasedExtraItems.push(rebasedItem);
    }
  }

  const merged = mergeExtraItems(pack, rebasedExtraItems);
  return {
    ...merged,
    activeThemes,
    themeStickers: Array.from(stickerSet),
  };
}

/**
 * Loads the themes registry (`themes.json`) and fetches manifests for all active themes.
 * Gracefully returns `[]` if the registry file is absent.
 * @param {string} [themesRegistryUrl='./assets/packs/themes.json']
 * @param {{ fetchImpl?: typeof fetch, now?: Date }} [options]
 * @returns {Promise<Array<object>>}
 */
export async function loadActiveThemePacks(
  themesRegistryUrl = './assets/packs/themes.json',
  options = {}
) {
  const fetchFn = options.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function' || !themesRegistryUrl) return [];

  let registry;
  try {
    const res = await fetchFn(themesRegistryUrl);
    if (!res || !res.ok) return [];
    registry = await res.json();
  } catch {
    return [];
  }

  const entries = Array.isArray(registry?.themes) ? registry.themes : [];
  const registryBaseUrl = computeBaseUrl(themesRegistryUrl);
  const activeEntries = entries.filter((entry) => isThemeEntryActive(entry, options.now));
  if (activeEntries.length === 0) return [];

  const loaded = await Promise.all(
    activeEntries.map(async (entry) => {
      if (typeof entry.manifest !== 'string' || !entry.manifest.trim()) return null;
      const manifestUrl = entry.manifest.trim().startsWith('./assets/')
        ? entry.manifest.trim()
        : resolveRelativeAssetUrl(registryBaseUrl, entry.manifest.trim());
      try {
        const res = await fetchFn(manifestUrl);
        if (!res || !res.ok) {
          console.warn(`AmyStyle: skipping theme "${entry.id}" (HTTP ${res?.status || 'error'})`);
          return null;
        }
        const rawTheme = await res.json();
        return {
          ...rawTheme,
          themeId: rawTheme.themeId || entry.id,
          baseUrl: computeBaseUrl(manifestUrl),
        };
      } catch (err) {
        console.warn(`AmyStyle: skipping theme "${entry.id}":`, err);
        return null;
      }
    })
  );

  return loaded.filter(Boolean);
}

/**
 * Loads the base pack manifest and merges any active theme packs from `themes.json`.
 * @param {string} [packManifestUrl='./assets/packs/starter-disney/catalog.json']
 * @param {string} [themesRegistryUrl='./assets/packs/themes.json']
 * @param {{ fetchImpl?: typeof fetch, extraItems?: Array<object>, now?: Date }} [options]
 * @returns {Promise<object>}
 */
export async function loadPackWithThemes(
  packManifestUrl = './assets/packs/starter-disney/catalog.json',
  themesRegistryUrl = './assets/packs/themes.json',
  options = {}
) {
  const [basePack, activeThemes] = await Promise.all([
    loadPack(packManifestUrl, options),
    loadActiveThemePacks(themesRegistryUrl, options),
  ]);
  return mergeThemePacks(basePack, activeThemes);
}

/**
 * Returns a new Pack with additional items merged in (useful for hand-drawn My Designs or extensions).
 * Does not mutate the original pack.
 * @param {object} pack
 * @param {Array<object>} extraItems
 * @returns {object}
 */
export function mergeExtraItems(pack, extraItems = []) {
  if (!Array.isArray(extraItems) || extraItems.length === 0) {
    return pack;
  }

  const manifestSyntheticUrl = `${pack.baseUrl || './'}catalog.json`;
  return normalizePack(
    {
      packId: pack.packId,
      name: pack.name,
      version: pack.version,
      canvas: pack.canvas,
      petCanvas: pack.petCanvas,
      layers: pack.layers,
      palettes: pack.palettes,
      categories: pack.categories,
      defaultOutfit: pack.defaultOutfit,
      items: pack.items,
    },
    manifestSyntheticUrl,
    extraItems
  );
}

/**
 * Fetches and normalizes a pack manifest JSON from a relative URL.
 * @param {string} [packManifestUrl='./assets/packs/starter-disney/catalog.json']
 * @param {{ fetchImpl?: typeof fetch, extraItems?: Array<object> }} [options]
 * @returns {Promise<object>}
 */
export async function loadPack(
  packManifestUrl = './assets/packs/starter-disney/catalog.json',
  options = {}
) {
  const fetchFn = options.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch is not available to load pack manifest.');
  }

  const response = await fetchFn(packManifestUrl);
  if (!response || !response.ok) {
    const status = response ? `${response.status} ${response.statusText || ''}`.trim() : 'unknown';
    throw new Error(`Failed to load pack manifest "${packManifestUrl}" (${status}).`);
  }

  const rawData = await response.json();
  return normalizePack(rawData, packManifestUrl, options.extraItems || []);
}
