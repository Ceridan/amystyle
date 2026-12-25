/**
 * AmyStyle Outfit State Store & Color Derivation Engine
 * Manages equipped wardrobe items, mutual exclusions, multi-select accessories,
 * color palettes, pet placement, stickers, undo/redo history, and localStorage persistence.
 */

const DEFAULT_COLORS = Object.freeze({
  skin: '#f6cbb0',
  eye: '#4a88d8',
  hair: '#6b3e26',
  dress: '#eb6ca8',
  top: '#63b3ed',
  bottom: '#a78bfa',
  shoes: '#eb6ca8',
  accessory: '#f5c443',
  pet_accessory: '#eb6ca8',
});

const DEFAULT_PET_POSITION = Object.freeze({ xPct: 77, yPct: 81 });

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Normalizes a CSS hex color string to lowercase `#rrggbb`, or returns null if invalid.
 * @param {string} hex
 * @returns {string | null}
 */
export function normalizeHex(hex) {
  if (typeof hex !== 'string') return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return null;
}

/**
 * Converts a `#rrggbb` or `#rgb` hex color to `{ h, s, l }` (`h` 0..360, `s` 0..100, `l` 0..100).
 * @param {string} hex
 * @returns {{ h: number, s: number, l: number }}
 */
export function hexToHsl(hex) {
  const norm = normalizeHex(hex) || '#eb6ca8';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;

  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) {
      h = ((g - b) / delta) % 6;
    } else if (max === g) {
      h = (b - r) / delta + 2;
    } else {
      h = (r - g) / delta + 4;
    }
    h *= 60;
    if (h < 0) h += 360;
  }

  return {
    h: round2(h),
    s: round2(s * 100),
    l: round2(l * 100),
  };
}

/**
 * Converts HSL (`h` 0..360, `s` 0..100, `l` 0..100) to `#rrggbb`.
 * @param {number} h
 * @param {number} s
 * @param {number} l
 * @returns {string}
 */
export function hslToHex(h, s, l) {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp(s, 0, 100) / 100;
  const light = clamp(l, 0, 100) / 100;

  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = light - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hue < 60) {
    r1 = c; g1 = x; b1 = 0;
  } else if (hue < 120) {
    r1 = x; g1 = c; b1 = 0;
  } else if (hue < 180) {
    r1 = 0; g1 = c; b1 = x;
  } else if (hue < 240) {
    r1 = 0; g1 = x; b1 = c;
  } else if (hue < 300) {
    r1 = x; g1 = 0; b1 = c;
  } else {
    r1 = c; g1 = 0; b1 = x;
  }

  const toHexByte = (v) => clamp(Math.round((v + m) * 255), 0, 255).toString(16).padStart(2, '0');
  return `#${toHexByte(r1)}${toHexByte(g1)}${toHexByte(b1)}`;
}

/**
 * Derives the full set of SVG CSS custom property tokens for a given colorKey and base hex.
 * - `skin`: `--skin-base`, `--skin-shade`, `--skin-blush`
 * - `eye`: `--eye-color`
 * - `hair`: `--hair-base`, `--hair-shade`, `--hair-highlight`
 * - outfit categories (`dress`, `top`, `bottom`, `shoes`, `accessory`, `pet_accessory`, etc.):
 *   `--item-primary`, `--item-secondary`, `--item-accent`
 * @param {string} colorKey
 * @param {string} hex
 * @returns {Record<string, string>}
 */
export function applyColorDerivation(colorKey, hex) {
  const fallback = DEFAULT_COLORS[colorKey] || '#eb6ca8';
  const baseHex = normalizeHex(hex) || fallback;
  const { h, s, l } = hexToHsl(baseHex);

  if (colorKey === 'skin') {
    const shade = hslToHex((h - 3 + 360) % 360, clamp(s + 5, 0, 100), clamp(l - 12, 8, 92));
    const blush = hslToHex(354, clamp(s * 0.6 + 38, 45, 76), clamp(l * 0.72 + 14, 30, 78));
    return {
      '--skin-base': baseHex,
      '--skin-shade': shade,
      '--skin-blush': blush,
    };
  }

  if (colorKey === 'eye') {
    return {
      '--eye-color': baseHex,
    };
  }

  if (colorKey === 'hair') {
    const shade = hslToHex(h, clamp(s + 6, 0, 100), clamp(l - 14, 6, 88));
    const highlight = hslToHex((h + 4) % 360, clamp(s - 4, 0, 100), clamp(l + 16, 18, 94));
    return {
      '--hair-base': baseHex,
      '--hair-shade': shade,
      '--hair-highlight': highlight,
    };
  }

  // Wardrobe & accessory items
  const secondary = l > 84
    ? hslToHex(h, clamp(s + 6, 12, 65), clamp(l - 10, 72, 90))
    : hslToHex(h, clamp(s * 0.78 + 10, 15, 92), clamp(l + 22, 68, 95));

  let accentHue;
  let accentSat;
  let accentLight;

  if (s < 18) {
    // Neutral / cream -> warm golden trim
    accentHue = 44;
    accentSat = 84;
    accentLight = 62;
  } else if (h >= 35 && h <= 75) {
    // Yellow / gold -> warm rose-coral accent
    accentHue = 344;
    accentSat = clamp(s, 62, 86);
    accentLight = 66;
  } else if (h >= 150 && h <= 285) {
    // Cool greens/blues/lavenders -> warm complementary hue
    accentHue = (h + 180) % 360;
    accentSat = clamp(Math.max(s, 64), 60, 88);
    accentLight = 64;
  } else {
    // Warm pinks/reds/corals/berries -> warm golden harmony
    accentHue = 45;
    accentSat = clamp(Math.max(s, 72), 68, 90);
    accentLight = 62;
  }

  const accent = hslToHex(accentHue, accentSat, accentLight);

  return {
    '--item-primary': baseHex,
    '--item-secondary': secondary,
    '--item-accent': accent,
  };
}

function deepCloneState(state) {
  return {
    packId: state.packId,
    equipped: { ...state.equipped },
    multiEquipped: Object.fromEntries(
      Object.entries(state.multiEquipped).map(([k, arr]) => [k, [...arr]])
    ),
    colors: { ...state.colors },
    pose: state.pose || 'classic',
    petPosition: {
      xPct: state.petPosition.xPct,
      yPct: state.petPosition.yPct,
    },
    stickers: state.stickers.map((s) => ({
      uid: s.uid,
      emoji: s.emoji,
      xPct: s.xPct,
      yPct: s.yPct,
    })),
  };
}

function statesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function resolveStorage(override) {
  if (override !== undefined) return override;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readPersistedState(storage, storageKey) {
  if (!storage || !storageKey) return null;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writePersistedState(storage, storageKey, state) {
  if (!storage || !storageKey) return;
  try {
    storage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Ignore Safari Private Mode / QuotaExceededError cleanly
  }
}

/**
 * Ensures no mutually exclusive categories are simultaneously equipped.
 * @param {object} pack
 * @param {object} equipped
 * @param {object} multiEquipped
 * @param {string | null} [priorityCategoryId=null]
 */
function enforceMutualExclusion(pack, equipped, multiEquipped, priorityCategoryId = null) {
  const clearCategory = (catId) => {
    const targetCat = pack.categoriesById.get(catId);
    if (!targetCat || targetCat.required) return;
    if (targetCat.multiSelect) {
      multiEquipped[catId] = [];
    } else if (catId in equipped) {
      equipped[catId] = null;
    }
  };

  if (priorityCategoryId) {
    const priorityCat = pack.categoriesById.get(priorityCategoryId);
    if (priorityCat) {
      for (const replacedId of priorityCat.replaces || []) {
        clearCategory(replacedId);
      }
      // Symmetric check: clear any other equipped category that declares it replaces priorityCategoryId
      for (const otherCat of pack.categories) {
        if (otherCat.id === priorityCategoryId) continue;
        if ((otherCat.replaces || []).includes(priorityCategoryId)) {
          clearCategory(otherCat.id);
        }
      }
    }
    return;
  }

  // General pass (for hydrating persisted/imported snapshots)
  for (const cat of pack.categories) {
    if (cat.multiSelect) continue;
    if (!equipped[cat.id]) continue;
    for (const replacedId of cat.replaces || []) {
      clearCategory(replacedId);
    }
  }
}

function isValidPoseId(pack, poseId) {
  if (typeof poseId !== 'string' || !poseId.trim()) return false;
  if (pack.posesById instanceof Map) return pack.posesById.has(poseId);
  if (Array.isArray(pack.poses) && pack.poses.length > 0) {
    return pack.poses.some((p) => p.id === poseId);
  }
  return poseId === 'classic';
}

function getDefaultPoseId(pack) {
  const candidate = pack.defaultOutfit?.pose;
  if (isValidPoseId(pack, candidate)) return candidate;
  if (Array.isArray(pack.poses) && pack.poses.length > 0) return pack.poses[0].id;
  return 'classic';
}

/**
 * Builds the default valid state for a pack.
 * @param {object} pack
 */
function buildDefaultState(pack) {
  const equipped = {};
  const multiEquipped = {};

  for (const cat of pack.categories) {
    if (cat.multiSelect) {
      const defaults = pack.defaultOutfit?.multiEquipped?.[cat.id] || [];
      const valid = [];
      const seen = new Set();
      for (const id of defaults) {
        const item = pack.itemsById.get(id);
        if (item && item.category === cat.id && !seen.has(id)) {
          seen.add(id);
          valid.push(id);
        }
      }
      multiEquipped[cat.id] = valid;
    } else {
      const defaultId = pack.defaultOutfit?.equipped?.[cat.id] ?? null;
      const item = defaultId ? pack.itemsById.get(defaultId) : null;
      let resolvedId = item && item.category === cat.id ? item.id : null;

      if (!resolvedId && cat.required) {
        const first = (pack.itemsByCategory.get(cat.id) || [])[0];
        resolvedId = first ? first.id : null;
      }
      equipped[cat.id] = resolvedId;
    }
  }

  enforceMutualExclusion(pack, equipped, multiEquipped);

  const colors = { ...DEFAULT_COLORS };
  if (pack.defaultOutfit?.colors && typeof pack.defaultOutfit.colors === 'object') {
    for (const [key, hex] of Object.entries(pack.defaultOutfit.colors)) {
      const norm = normalizeHex(hex);
      if (norm) colors[key] = norm;
    }
  }

  const rawPos = pack.defaultOutfit?.petPosition || DEFAULT_PET_POSITION;
  const petPosition = {
    xPct: Number.isFinite(rawPos.xPct) ? round2(clamp(rawPos.xPct, 0, 100)) : DEFAULT_PET_POSITION.xPct,
    yPct: Number.isFinite(rawPos.yPct) ? round2(clamp(rawPos.yPct, 0, 100)) : DEFAULT_PET_POSITION.yPct,
  };

  return {
    packId: pack.packId,
    equipped,
    multiEquipped,
    colors,
    pose: getDefaultPoseId(pack),
    petPosition,
    stickers: [],
  };
}

/**
 * Sanitizes an external/persisted snapshot against the active pack.
 * Drops stale item IDs, enforces required slots, and resolves conflicts.
 * @param {object} pack
 * @param {object} rawSnapshot
 * @returns {object}
 */
function sanitizeSnapshot(pack, rawSnapshot) {
  const base = buildDefaultState(pack);
  if (!rawSnapshot || typeof rawSnapshot !== 'object') {
    return base;
  }

  // Reject snapshots belonging to a different pack
  if (rawSnapshot.packId && rawSnapshot.packId !== pack.packId) {
    return base;
  }

  const equipped = { ...base.equipped };
  const multiEquipped = Object.fromEntries(
    Object.entries(base.multiEquipped).map(([k, arr]) => [k, [...arr]])
  );

  if (rawSnapshot.equipped && typeof rawSnapshot.equipped === 'object') {
    for (const cat of pack.categories) {
      if (cat.multiSelect) continue;
      if (!(cat.id in rawSnapshot.equipped)) continue;

      const candidate = rawSnapshot.equipped[cat.id];
      if (candidate === null) {
        if (!cat.required) {
          equipped[cat.id] = null;
        }
        continue;
      }

      if (typeof candidate === 'string') {
        const item = pack.itemsById.get(candidate);
        if (item && item.category === cat.id) {
          equipped[cat.id] = item.id;
        } else if (!cat.required) {
          // Stale item ID on an optional slot -> cleanly cleared
          equipped[cat.id] = null;
        }
      }
    }
  }

  if (rawSnapshot.multiEquipped && typeof rawSnapshot.multiEquipped === 'object') {
    for (const cat of pack.categories) {
      if (!cat.multiSelect) continue;
      const list = rawSnapshot.multiEquipped[cat.id];
      if (!Array.isArray(list)) continue;
      const valid = [];
      const seen = new Set();
      for (const id of list) {
        if (typeof id !== 'string' || seen.has(id)) continue;
        const item = pack.itemsById.get(id);
        if (item && item.category === cat.id) {
          seen.add(id);
          valid.push(id);
        }
      }
      multiEquipped[cat.id] = valid;
    }
  }

  enforceMutualExclusion(pack, equipped, multiEquipped);

  const colors = { ...base.colors };
  if (rawSnapshot.colors && typeof rawSnapshot.colors === 'object') {
    for (const [key, hex] of Object.entries(rawSnapshot.colors)) {
      const norm = normalizeHex(hex);
      if (norm) colors[key] = norm;
    }
  }

  const petPosition = { ...base.petPosition };
  if (rawSnapshot.petPosition && typeof rawSnapshot.petPosition === 'object') {
    if (Number.isFinite(rawSnapshot.petPosition.xPct)) {
      petPosition.xPct = round2(clamp(rawSnapshot.petPosition.xPct, 0, 100));
    }
    if (Number.isFinite(rawSnapshot.petPosition.yPct)) {
      petPosition.yPct = round2(clamp(rawSnapshot.petPosition.yPct, 0, 100));
    }
  }

  const stickers = [];
  if (Array.isArray(rawSnapshot.stickers)) {
    const seenUids = new Set();
    for (let i = 0; i < rawSnapshot.stickers.length; i += 1) {
      const entry = rawSnapshot.stickers[i];
      if (!entry || typeof entry.emoji !== 'string' || !entry.emoji.trim()) continue;
      const uid = typeof entry.uid === 'string' && entry.uid.trim() && !seenUids.has(entry.uid)
        ? entry.uid.trim()
        : `stk_hydrated_${i}`;
      seenUids.add(uid);
      stickers.push({
        uid,
        emoji: entry.emoji.trim(),
        xPct: Number.isFinite(entry.xPct) ? round2(clamp(entry.xPct, 0, 100)) : 50,
        yPct: Number.isFinite(entry.yPct) ? round2(clamp(entry.yPct, 0, 100)) : 50,
      });
    }
  }

  const pose = isValidPoseId(pack, rawSnapshot.pose) ? rawSnapshot.pose : base.pose;

  return {
    packId: pack.packId,
    equipped,
    multiEquipped,
    colors,
    pose,
    petPosition,
    stickers,
  };
}

/**
 * Creates the reactive outfit state store for a loaded Pack.
 * @param {object} pack
 * @param {{ storageKey?: string | null, maxHistory?: number, storage?: Storage | null }} [options]
 */
export function createOutfitStore(pack, options = { storageKey: 'amystyle_state_v1' }) {
  const {
    storageKey = 'amystyle_state_v1',
    maxHistory = 40,
    storage: storageOverride = undefined,
  } = options || {};

  const storage = resolveStorage(storageOverride);
  const persisted = readPersistedState(storage, storageKey);

  let state = persisted ? sanitizeSnapshot(pack, persisted) : buildDefaultState(pack);
  const undoStack = [];
  const redoStack = [];
  const listeners = new Set();
  let stickerCounter = 0;

  function notify() {
    const snapshot = deepCloneState(state);
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch (err) {
        console.error('AmyStyle store subscriber error:', err);
      }
    }
  }

  function commit(nextState) {
    if (statesEqual(state, nextState)) return false;

    undoStack.push(deepCloneState(state));
    if (undoStack.length > maxHistory) {
      undoStack.splice(0, undoStack.length - maxHistory);
    }
    redoStack.length = 0;
    state = nextState;

    writePersistedState(storage, storageKey, state);
    notify();
    return true;
  }

  function pickRandom(list, rng) {
    if (!Array.isArray(list) || list.length === 0) return null;
    const idx = Math.floor(clamp(rng(), 0, 0.9999999) * list.length);
    return list[idx];
  }

  return {
    getState() {
      return deepCloneState(state);
    },

    subscribe(listener) {
      if (typeof listener !== 'function') {
        throw new TypeError('subscribe(listener) expects a function.');
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    equipItem(itemId) {
      const item = pack.itemsById.get(itemId);
      if (!item) return false;
      const cat = pack.categoriesById.get(item.category);
      if (!cat) return false;

      const next = deepCloneState(state);

      if (cat.multiSelect) {
        const list = next.multiEquipped[cat.id] || [];
        const existingIdx = list.indexOf(item.id);
        if (existingIdx >= 0) {
          list.splice(existingIdx, 1);
        } else {
          list.push(item.id);
        }
        next.multiEquipped[cat.id] = list;
        return commit(next);
      }

      // Single-select category
      if (next.equipped[cat.id] === item.id) {
        if (cat.required) return false;
        next.equipped[cat.id] = null;
        return commit(next);
      }

      next.equipped[cat.id] = item.id;
      enforceMutualExclusion(pack, next.equipped, next.multiEquipped, cat.id);
      return commit(next);
    },

    unequipCategory(categoryId) {
      const cat = pack.categoriesById.get(categoryId);
      if (!cat || cat.required) return false;

      const next = deepCloneState(state);
      if (cat.multiSelect) {
        if (!next.multiEquipped[cat.id] || next.multiEquipped[cat.id].length === 0) {
          return false;
        }
        next.multiEquipped[cat.id] = [];
      } else {
        if (next.equipped[cat.id] === null) return false;
        next.equipped[cat.id] = null;
      }
      return commit(next);
    },

    setColor(colorKey, hex) {
      if (typeof colorKey !== 'string' || !colorKey.trim()) return false;
      const norm = normalizeHex(hex);
      if (!norm) return false;
      if (state.colors[colorKey] === norm) return false;

      const next = deepCloneState(state);
      next.colors[colorKey] = norm;
      return commit(next);
    },

    setPose(poseId) {
      if (!isValidPoseId(pack, poseId)) return false;
      if (state.pose === poseId) return false;

      const next = deepCloneState(state);
      next.pose = poseId;
      return commit(next);
    },

    setPetPosition(xPct, yPct) {
      if (!Number.isFinite(xPct) || !Number.isFinite(yPct)) return false;
      const nx = round2(clamp(xPct, 0, 100));
      const ny = round2(clamp(yPct, 0, 100));
      if (state.petPosition.xPct === nx && state.petPosition.yPct === ny) return false;

      const next = deepCloneState(state);
      next.petPosition = { xPct: nx, yPct: ny };
      return commit(next);
    },

    addSticker(emoji, xPct = 50, yPct = 50) {
      if (typeof emoji !== 'string' || !emoji.trim()) return null;
      stickerCounter += 1;
      const uid = `stk_${Date.now().toString(36)}_${stickerCounter.toString(36)}`;
      const next = deepCloneState(state);
      next.stickers.push({
        uid,
        emoji: emoji.trim(),
        xPct: Number.isFinite(xPct) ? round2(clamp(xPct, 0, 100)) : 50,
        yPct: Number.isFinite(yPct) ? round2(clamp(yPct, 0, 100)) : 50,
      });
      commit(next);
      return uid;
    },

    moveSticker(uid, xPct, yPct) {
      if (!Number.isFinite(xPct) || !Number.isFinite(yPct)) return false;
      const idx = state.stickers.findIndex((s) => s.uid === uid);
      if (idx < 0) return false;

      const nx = round2(clamp(xPct, 0, 100));
      const ny = round2(clamp(yPct, 0, 100));
      if (state.stickers[idx].xPct === nx && state.stickers[idx].yPct === ny) return false;

      const next = deepCloneState(state);
      next.stickers[idx].xPct = nx;
      next.stickers[idx].yPct = ny;
      return commit(next);
    },

    removeSticker(uid) {
      const idx = state.stickers.findIndex((s) => s.uid === uid);
      if (idx < 0) return false;

      const next = deepCloneState(state);
      next.stickers.splice(idx, 1);
      return commit(next);
    },

    clearStickers() {
      if (state.stickers.length === 0) return false;
      const next = deepCloneState(state);
      next.stickers = [];
      return commit(next);
    },

    undo() {
      if (undoStack.length === 0) return false;
      redoStack.push(deepCloneState(state));
      state = undoStack.pop();
      writePersistedState(storage, storageKey, state);
      notify();
      return true;
    },

    redo() {
      if (redoStack.length === 0) return false;
      undoStack.push(deepCloneState(state));
      if (undoStack.length > maxHistory) {
        undoStack.splice(0, undoStack.length - maxHistory);
      }
      state = redoStack.pop();
      writePersistedState(storage, storageKey, state);
      notify();
      return true;
    },

    canUndo() {
      return undoStack.length > 0;
    },

    canRedo() {
      return redoStack.length > 0;
    },

    randomize(rng = Math.random) {
      const next = deepCloneState(state);

      // Required categories: keep valid (randomize face expression if multiple exist)
      for (const cat of pack.categories) {
        if (!cat.required) continue;
        const pool = pack.itemsByCategory.get(cat.id) || [];
        if (pool.length > 1 && cat.id === 'face') {
          next.equipped[cat.id] = pickRandom(pool, rng).id;
        } else if (!next.equipped[cat.id] && pool.length > 0) {
          next.equipped[cat.id] = pool[0].id;
        }
      }

      // Hair
      const hairPool = pack.itemsByCategory.get('hair') || [];
      if (hairPool.length > 0 && 'hair' in next.equipped) {
        next.equipped.hair = pickRandom(hairPool, rng).id;
      }

      // Main outfit: mutually exclusive EITHER dress OR top+bottom
      const dressPool = pack.itemsByCategory.get('dress') || [];
      const topPool = pack.itemsByCategory.get('top') || [];
      const bottomPool = pack.itemsByCategory.get('bottom') || [];

      if ('my_designs' in next.equipped) next.equipped.my_designs = null;

      const hasDress = dressPool.length > 0;
      const hasSeparates = topPool.length > 0 || bottomPool.length > 0;

      if (hasDress && hasSeparates) {
        if (rng() < 0.5) {
          next.equipped.dress = pickRandom(dressPool, rng).id;
          if ('top' in next.equipped) next.equipped.top = null;
          if ('bottom' in next.equipped) next.equipped.bottom = null;
        } else {
          if ('dress' in next.equipped) next.equipped.dress = null;
          if ('top' in next.equipped) {
            next.equipped.top = topPool.length > 0 ? pickRandom(topPool, rng).id : null;
          }
          if ('bottom' in next.equipped) {
            next.equipped.bottom = bottomPool.length > 0 ? pickRandom(bottomPool, rng).id : null;
          }
        }
      } else if (hasDress) {
        next.equipped.dress = pickRandom(dressPool, rng).id;
        if ('top' in next.equipped) next.equipped.top = null;
        if ('bottom' in next.equipped) next.equipped.bottom = null;
      } else if (hasSeparates) {
        if ('dress' in next.equipped) next.equipped.dress = null;
        if ('top' in next.equipped) {
          next.equipped.top = topPool.length > 0 ? pickRandom(topPool, rng).id : null;
        }
        if ('bottom' in next.equipped) {
          next.equipped.bottom = bottomPool.length > 0 ? pickRandom(bottomPool, rng).id : null;
        }
      }

      // Shoes
      const shoesPool = pack.itemsByCategory.get('shoes') || [];
      if (shoesPool.length > 0 && 'shoes' in next.equipped) {
        next.equipped.shoes = pickRandom(shoesPool, rng).id;
      }

      // Multi-select accessories: 0 to 2 unique items
      const accPool = pack.itemsByCategory.get('accessory') || [];
      if ('accessory' in next.multiEquipped) {
        const maxCount = Math.min(2, accPool.length);
        const count = maxCount > 0 ? Math.floor(clamp(rng(), 0, 0.9999999) * (maxCount + 1)) : 0;
        const remaining = [...accPool];
        const chosen = [];
        for (let i = 0; i < count && remaining.length > 0; i += 1) {
          const idx = Math.floor(clamp(rng(), 0, 0.9999999) * remaining.length);
          chosen.push(remaining.splice(idx, 1)[0].id);
        }
        next.multiEquipped.accessory = chosen;
      }

      // Pet & optional pet accessory
      const petPool = pack.itemsByCategory.get('pet') || [];
      if (petPool.length > 0 && 'pet' in next.equipped) {
        next.equipped.pet = pickRandom(petPool, rng).id;
      }
      const petAccPool = pack.itemsByCategory.get('pet_accessory') || [];
      if ('pet_accessory' in next.equipped) {
        if (next.equipped.pet && petAccPool.length > 0 && rng() < 0.65) {
          next.equipped.pet_accessory = pickRandom(petAccPool, rng).id;
        } else {
          next.equipped.pet_accessory = null;
        }
      }

      // Background
      const bgPool = pack.itemsByCategory.get('background') || [];
      if (bgPool.length > 0 && 'background' in next.equipped) {
        next.equipped.background = pickRandom(bgPool, rng).id;
      }

      // Pleasant harmonious palette colors
      const hairPalette = pack.palettes?.hair || [];
      if (hairPalette.length > 0) {
        const picked = pickRandom(hairPalette, rng);
        const norm = normalizeHex(picked.hex);
        if (norm) next.colors.hair = norm;
      }

      const outfitPalette = pack.palettes?.outfit || [];
      if (outfitPalette.length > 0) {
        const mainSwatch = pickRandom(outfitPalette, rng);
        const accentSwatch = pickRandom(outfitPalette, rng);
        const mainHex = normalizeHex(mainSwatch.hex);
        const accentHex = normalizeHex(accentSwatch.hex) || mainHex;

        if (mainHex) {
          next.colors.dress = mainHex;
          next.colors.top = mainHex;
          next.colors.shoes = mainHex;
        }
        if (accentHex) {
          next.colors.bottom = accentHex;
          next.colors.accessory = accentHex;
          next.colors.pet_accessory = accentHex;
        }
      }

      // Optional fun pose variety during Surprise Me!
      if (Array.isArray(pack.poses) && pack.poses.length > 1) {
        const pickedPose = pickRandom(pack.poses, rng);
        if (pickedPose) next.pose = pickedPose.id;
      }

      // Final invariant guard
      enforceMutualExclusion(pack, next.equipped, next.multiEquipped);
      return commit(next);
    },

    reset() {
      return commit(buildDefaultState(pack));
    },

    getSnapshot() {
      return deepCloneState(state);
    },

    loadSnapshot(snapshot) {
      const sanitized = sanitizeSnapshot(pack, snapshot);
      return commit(sanitized);
    },
  };
}
