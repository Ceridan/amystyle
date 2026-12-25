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

  const defaultRigPivots = {
    doll: { x: Math.round(canvas.width / 2), y: 1425 },
    head: { x: Math.round(canvas.width / 2), y: 455 },
    'arm-l': { x: 416, y: 522 },
    'arm-r': { x: 608, y: 522 },
    'leg-l': { x: 462, y: 850 },
    'leg-r': { x: 562, y: 850 },
    ground: { x: Math.round(canvas.width / 2), y: 1429 },
  };
  const rigPivots = { ...defaultRigPivots };
  if (rawData.rigPivots && typeof rawData.rigPivots === 'object') {
    for (const [bone, pt] of Object.entries(rawData.rigPivots)) {
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        rigPivots[bone] = { x: pt.x, y: pt.y };
      }
    }
  }

  const poses = [];
  const posesById = new Map();
  const rawPoses = Array.isArray(rawData.poses) && rawData.poses.length > 0
    ? rawData.poses
    : [{ id: 'classic', name: 'Classic', icon: '✨', transforms: {} }];
  for (const rawPose of rawPoses) {
    if (!rawPose || typeof rawPose !== 'object') continue;
    if (typeof rawPose.id !== 'string' || !rawPose.id.trim()) continue;
    const id = rawPose.id.trim();
    if (posesById.has(id)) continue;
    const transforms = {};
    if (rawPose.transforms && typeof rawPose.transforms === 'object') {
      for (const [bone, spec] of Object.entries(rawPose.transforms)) {
        if (!spec || typeof spec !== 'object') continue;
        transforms[bone] = {
          ...(Number.isFinite(spec.rotate) ? { rotate: spec.rotate } : {}),
          ...(Number.isFinite(spec.tx) ? { tx: spec.tx } : {}),
          ...(Number.isFinite(spec.ty) ? { ty: spec.ty } : {}),
          ...(Number.isFinite(spec.scale) ? { scale: spec.scale } : {}),
        };
      }
    }
    const pose = {
      id,
      name: typeof rawPose.name === 'string' && rawPose.name.trim() ? rawPose.name.trim() : id,
      icon: typeof rawPose.icon === 'string' ? rawPose.icon : '✨',
      transforms,
    };
    poses.push(pose);
    posesById.set(id, pose);
  }
  if (poses.length === 0) {
    const fallbackPose = { id: 'classic', name: 'Classic', icon: '✨', transforms: {} };
    poses.push(fallbackPose);
    posesById.set('classic', fallbackPose);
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
        pose: typeof rawData.defaultOutfit.pose === 'string' && posesById.has(rawData.defaultOutfit.pose)
          ? rawData.defaultOutfit.pose
          : poses[0].id,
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
        pose: poses[0].id,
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
    rigPivots,
    poses,
    posesById,
    categories,
    categoriesById,
    defaultOutfit,
    items,
    itemsById,
    itemsByCategory,
    baseUrl,
    resolveAssetUrl,
  };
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
      rigPivots: pack.rigPivots,
      poses: pack.poses,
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
