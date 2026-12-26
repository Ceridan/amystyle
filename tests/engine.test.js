/**
 * AmyStyle Engine Unit Tests (ENG-01)
 * Pure ES Module test suite runnable via tests/runner.html in any modern browser.
 */

import {
  computeBaseUrl,
  resolveRelativeAssetUrl,
  computeRelativeAssetPath,
  isThemeEntryActive,
  normalizePack,
  mergeExtraItems,
  mergeThemePacks,
  loadPack,
  loadPackWithThemes,
} from '../src/engine/catalog.js';
import {
  normalizeHex,
  hexToHsl,
  hslToHex,
  applyColorDerivation,
  createOutfitStore,
} from '../src/engine/state.js';
import {
  isSvgUrl,
  scopeSvgIds,
  resolveCssVarsInSvg,
  getSpriteCssVars,
  createStageRenderer,
} from '../src/engine/renderer.js';
import { createAudioEngine } from '../src/engine/audio.js';

// --- Minimal zero-dependency assertion & test runner ---

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(
      `${message || 'assertEqual failed'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    );
  }
}

function assertDeepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${message || 'assertDeepEqual failed'}:\n  expected: ${b}\n  actual:   ${a}`);
  }
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    _dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function createRichFixtureCatalog() {
  return {
    packId: 'starter-disney',
    name: 'Enchanted Boutique',
    version: '0.1.0',
    canvas: { width: 1024, height: 1536 },
    petCanvas: { width: 420, height: 420 },
    layers: [
      'background',
      'hair_back',
      'back_accessory',
      'body',
      'face',
      'socks',
      'shoes',
      'bottom',
      'top',
      'dress',
      'outerwear',
      'hair_front',
      'accessory',
      'pet',
      'pet_accessory',
      'stickers',
    ],
    palettes: {
      skin: [
        { name: 'Porcelain', hex: '#fde2d0' },
        { name: 'Peach', hex: '#f6cbb0' },
        { name: 'Espresso', hex: '#6c3f26' },
      ],
      eye: [
        { name: 'Sky Blue', hex: '#4a88d8' },
        { name: 'Emerald', hex: '#3ca374' },
      ],
      hair: [
        { name: 'Chestnut', hex: '#6b3e26' },
        { name: 'Golden Blonde', hex: '#e6b85c' },
        { name: 'Rose Pink', hex: '#e678aa' },
      ],
      outfit: [
        { name: 'Princess Pink', hex: '#eb6ca8' },
        { name: 'Sky Blue', hex: '#63b3ed' },
        { name: 'Lavender', hex: '#a78bfa' },
        { name: 'Sunny Gold', hex: '#f5c443' },
        { name: 'Cream', hex: '#f7efe4' },
      ],
    },
    categories: [
      { id: 'body', label: 'Girl', icon: '✨', palette: 'skin', required: true },
      { id: 'face', label: 'Face', icon: '😊', palette: 'eye', required: true },
      { id: 'hair', label: 'Hair', icon: '💇‍♀️', palette: 'hair' },
      { id: 'dress', label: 'Dresses', icon: '👗', palette: 'outfit', replaces: ['top', 'bottom', 'my_designs'] },
      { id: 'top', label: 'Tops', icon: '👚', palette: 'outfit', replaces: ['dress', 'my_designs'] },
      { id: 'bottom', label: 'Bottoms', icon: '👖', palette: 'outfit', replaces: ['dress', 'my_designs'] },
      { id: 'shoes', label: 'Shoes', icon: '👠', palette: 'outfit' },
      { id: 'accessory', label: 'Extras', icon: '👑', palette: 'outfit', multiSelect: true },
      { id: 'pet', label: 'Pets', icon: '🐾' },
      { id: 'pet_accessory', label: 'Pet Style', icon: '🎀', palette: 'outfit' },
      { id: 'background', label: 'Scenes', icon: '🏰' },
      { id: 'my_designs', label: 'My Designs', icon: '✏️', replaces: ['dress', 'top', 'bottom'] },
    ],
    defaultOutfit: {
      equipped: {
        body: 'girl_body_classic',
        face: 'girl_face_smile',
        hair: 'hair_long_waves',
        dress: null,
        top: null,
        bottom: null,
        shoes: null,
        pet: 'pet_white_cat',
        pet_accessory: null,
        background: 'bg_castle_balcony',
        my_designs: null,
      },
      multiEquipped: {
        accessory: [],
      },
      colors: {
        skin: '#f6cbb0',
        eye: '#4a88d8',
        hair: '#6b3e26',
        dress: '#eb6ca8',
        top: '#63b3ed',
        bottom: '#a78bfa',
        shoes: '#eb6ca8',
        accessory: '#f5c443',
        pet_accessory: '#eb6ca8',
      },
      petPosition: { xPct: 77, yPct: 81 },
    },
    items: [
      {
        id: 'girl_body_classic',
        category: 'body',
        name: 'Amy',
        layers: { body: 'sprites/girl/body.svg' },
        tintable: true,
        colorKey: 'skin',
        offset: { x: 0, y: 0, scale: 1 },
      },
      {
        id: 'girl_face_smile',
        category: 'face',
        name: 'Warm Smile',
        layers: { face: 'sprites/girl/face_smile.svg' },
        tintable: true,
        colorKey: 'eye',
      },
      {
        id: 'girl_face_wink',
        category: 'face',
        name: 'Playful Wink',
        layers: { face: 'sprites/girl/face_wink.svg' },
        tintable: true,
        colorKey: 'eye',
      },
      {
        id: 'hair_long_waves',
        category: 'hair',
        name: 'Long Waves',
        layers: { hair_back: 'sprites/hair/waves_back.svg', hair_front: 'sprites/hair/waves_front.svg' },
        tintable: true,
        colorKey: 'hair',
      },
      {
        id: 'hair_bun',
        category: 'hair',
        name: 'Princess Bun',
        layers: { hair_back: 'sprites/hair/bun_back.svg', hair_front: 'sprites/hair/bun_front.svg' },
        tintable: true,
        colorKey: 'hair',
      },
      {
        id: 'dress_ballgown',
        category: 'dress',
        name: 'Ballgown',
        layers: { dress: 'sprites/clothes/ballgown.svg' },
        tintable: true,
        colorKey: 'dress',
      },
      {
        id: 'dress_sun',
        category: 'dress',
        name: 'Sun Dress',
        layers: { dress: 'sprites/clothes/sundress.svg' },
        tintable: true,
        colorKey: 'dress',
      },
      {
        id: 'top_puff',
        category: 'top',
        name: 'Puff Blouse',
        layers: { top: 'sprites/clothes/top_puff.svg' },
        tintable: true,
        colorKey: 'top',
      },
      {
        id: 'bottom_tutu',
        category: 'bottom',
        name: 'Tulle Skirt',
        layers: { bottom: 'sprites/clothes/bottom_tutu.svg' },
        tintable: true,
        colorKey: 'bottom',
      },
      {
        id: 'shoes_slippers',
        category: 'shoes',
        name: 'Sparkle Slippers',
        layers: { shoes: 'sprites/clothes/slippers.svg' },
        tintable: true,
        colorKey: 'shoes',
      },
      {
        id: 'acc_tiara',
        category: 'accessory',
        name: 'Tiara',
        layers: { accessory: 'sprites/accessories/tiara.svg' },
        tintable: true,
        colorKey: 'accessory',
      },
      {
        id: 'acc_wings',
        category: 'accessory',
        name: 'Fairy Wings',
        layers: { back_accessory: 'sprites/accessories/wings.svg' },
        tintable: true,
        colorKey: 'accessory',
      },
      {
        id: 'acc_wand',
        category: 'accessory',
        name: 'Star Wand',
        layers: { accessory: 'sprites/accessories/wand.svg' },
        tintable: true,
        colorKey: 'accessory',
      },
      {
        id: 'pet_white_cat',
        category: 'pet',
        name: 'Snowbell',
        layers: { pet: 'sprites/pets/white_cat.svg' },
        tintable: false,
      },
      {
        id: 'pet_puppy',
        category: 'pet',
        name: 'Biscuit',
        layers: { pet: 'sprites/pets/puppy.svg' },
        tintable: false,
      },
      {
        id: 'pet_acc_bow',
        category: 'pet_accessory',
        name: 'Ear Bow',
        layers: { pet_accessory: 'sprites/pet_accessories/bow.svg' },
        tintable: true,
        colorKey: 'pet_accessory',
      },
      {
        id: 'bg_castle_balcony',
        category: 'background',
        name: 'Castle Balcony',
        layers: { background: 'sprites/backgrounds/castle.svg' },
        tintable: false,
      },
      {
        id: 'design_rainbow_png',
        category: 'my_designs',
        name: 'Rainbow Drawing',
        layers: { dress: 'sprites/custom/rainbow.png' },
        tintable: false,
        offset: { x: 10, y: -20, scale: 1.05 },
      },
    ],
  };
}

// --- Test Suite Definitions ---

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// 1. Catalog tests
test('catalog: computeBaseUrl & resolveRelativeAssetUrl stay strictly relative', () => {
  const base = computeBaseUrl('./assets/packs/starter-disney/catalog.json');
  assertEqual(base, './assets/packs/starter-disney/');
  assert(!base.startsWith('/'), 'baseUrl must never start with /');

  const spriteUrl = resolveRelativeAssetUrl(base, 'sprites/girl/body.svg');
  assertEqual(spriteUrl, './assets/packs/starter-disney/sprites/girl/body.svg');
  assert(!spriteUrl.startsWith('/'), 'resolved asset URL must never start with /');

  assertEqual(
    resolveRelativeAssetUrl(base, './sprites/girl/body.svg'),
    './assets/packs/starter-disney/sprites/girl/body.svg'
  );
  assertEqual(
    resolveRelativeAssetUrl(base, '../shared/sparkle.svg'),
    './assets/packs/shared/sparkle.svg'
  );
  // Strips accidental leading slash
  assertEqual(
    resolveRelativeAssetUrl(base, '/sprites/girl/body.svg'),
    './assets/packs/starter-disney/sprites/girl/body.svg'
  );
  // Preserves data: and https: URLs untouched
  assertEqual(
    resolveRelativeAssetUrl(base, 'data:image/png;base64,AAAA'),
    'data:image/png;base64,AAAA'
  );
  assertEqual(
    resolveRelativeAssetUrl('../assets/packs/starter-disney/', 'sprites/a.svg'),
    '../assets/packs/starter-disney/sprites/a.svg'
  );
});

test('catalog: normalizePack builds Maps and mergeExtraItems stays immutable', () => {
  const raw = createRichFixtureCatalog();
  const pack = normalizePack(raw, './assets/packs/starter-disney/catalog.json');

  assertEqual(pack.packId, 'starter-disney');
  assert(pack.itemsById instanceof Map, 'itemsById should be a Map');
  assert(pack.itemsByCategory instanceof Map, 'itemsByCategory should be a Map');
  assert(pack.categoriesById instanceof Map, 'categoriesById should be a Map');
  assertEqual(pack.itemsById.get('dress_ballgown').name, 'Ballgown');
  assertEqual(pack.itemsByCategory.get('dress').length, 2);
  assertEqual(pack.categoriesById.get('accessory').multiSelect, true);
  assertEqual(
    pack.resolveAssetUrl('sprites/girl/body.svg'),
    './assets/packs/starter-disney/sprites/girl/body.svg'
  );

  const extended = mergeExtraItems(pack, [
    {
      id: 'design_star_dress',
      category: 'my_designs',
      name: 'Star Drawing',
      layers: { dress: 'data:image/png;base64,BBBB' },
      tintable: false,
    },
  ]);

  assert(!pack.itemsById.has('design_star_dress'), 'original pack must not be mutated');
  assert(extended.itemsById.has('design_star_dress'), 'extended pack has new item');
  assertEqual(extended.itemsByCategory.get('my_designs').length, 2);
});

test('catalog: loadPack fetches via fetchImpl and rejects bad responses', async () => {
  const raw = createRichFixtureCatalog();
  const mockFetch = async (url) => ({
    ok: url.endsWith('catalog.json'),
    status: url.endsWith('catalog.json') ? 200 : 404,
    statusText: url.endsWith('catalog.json') ? 'OK' : 'Not Found',
    json: async () => raw,
  });

  const pack = await loadPack('./assets/packs/starter-disney/catalog.json', {
    fetchImpl: mockFetch,
  });
  assertEqual(pack.packId, 'starter-disney');
  assertEqual(pack.items.length, raw.items.length);

  let failed = false;
  try {
    await loadPack('./assets/packs/missing/nope.json', { fetchImpl: mockFetch });
  } catch {
    failed = true;
  }
  assert(failed, 'loadPack should reject on HTTP 404');
});

// 2. Color derivation tests
test('colors: normalizeHex, hexToHsl & hslToHex round-trip cleanly', () => {
  assertEqual(normalizeHex('#ABC'), '#aabbcc');
  assertEqual(normalizeHex('f6cbb0'), '#f6cbb0');
  assertEqual(normalizeHex('not-a-color'), null);

  for (const hex of ['#f6cbb0', '#4a88d8', '#6b3e26', '#eb6ca8', '#f5c443', '#3b5998']) {
    const { h, s, l } = hexToHsl(hex);
    const back = hslToHex(h, s, l);
    // Allow +/- 2 per RGB channel from rounding
    const rDiff = Math.abs(parseInt(hex.slice(1, 3), 16) - parseInt(back.slice(1, 3), 16));
    const gDiff = Math.abs(parseInt(hex.slice(3, 5), 16) - parseInt(back.slice(3, 5), 16));
    const bDiff = Math.abs(parseInt(hex.slice(5, 7), 16) - parseInt(back.slice(5, 7), 16));
    assert(rDiff <= 2 && gDiff <= 2 && bDiff <= 2, `Round-trip drift too large for ${hex} -> ${back}`);
  }
});

test('colors: applyColorDerivation produces distinct harmonious tokens per target', () => {
  const skin = applyColorDerivation('skin', '#f6cbb0');
  assertEqual(skin['--skin-base'], '#f6cbb0');
  assert(hexToHsl(skin['--skin-shade']).l < hexToHsl(skin['--skin-base']).l, 'skin shade should be darker');
  assert(normalizeHex(skin['--skin-blush']) !== null, 'skin blush should be valid hex');

  const eye = applyColorDerivation('eye', '#4a88d8');
  assertEqual(eye['--eye-color'], '#4a88d8');

  const hair = applyColorDerivation('hair', '#6b3e26');
  assertEqual(hair['--hair-base'], '#6b3e26');
  assert(hexToHsl(hair['--hair-shade']).l < hexToHsl(hair['--hair-base']).l, 'hair shade darker');
  assert(hexToHsl(hair['--hair-highlight']).l > hexToHsl(hair['--hair-base']).l, 'hair highlight lighter');

  const dress = applyColorDerivation('dress', '#eb6ca8');
  assertEqual(dress['--item-primary'], '#eb6ca8');
  assert(hexToHsl(dress['--item-secondary']).l > hexToHsl(dress['--item-primary']).l, 'pastel secondary lighter');
  assert(dress['--item-accent'] !== dress['--item-primary'], 'accent differs from primary');

  // Cream edge case: already very light, secondary should step slightly darker to stay visible
  const cream = applyColorDerivation('dress', '#f7efe4');
  assert(hexToHsl(cream['--item-secondary']).l < hexToHsl(cream['--item-primary']).l, 'cream secondary visible');

  // Sunny Gold edge case: accent shifts away from yellow into warm rose/coral
  const gold = applyColorDerivation('dress', '#f5c443');
  const goldAccentH = hexToHsl(gold['--item-accent']).h;
  assert(goldAccentH > 280 || goldAccentH < 30, 'gold accent should shift away from yellow');
});

// 3. Outfit Store tests
test('state: single-select toggle vs required category protection', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null });

  assertEqual(store.getState().equipped.body, 'girl_body_classic');
  assertEqual(store.getState().equipped.face, 'girl_face_smile');

  // Required categories cannot be toggled off or unequipped
  assertEqual(store.equipItem('girl_body_classic'), false);
  assertEqual(store.unequipCategory('body'), false);
  assertEqual(store.getState().equipped.body, 'girl_body_classic');

  // Switching face works, toggling same face does NOT remove it
  assertEqual(store.equipItem('girl_face_wink'), true);
  assertEqual(store.getState().equipped.face, 'girl_face_wink');
  assertEqual(store.equipItem('girl_face_wink'), false);
  assertEqual(store.getState().equipped.face, 'girl_face_wink');

  // Optional category toggles ON then OFF when equipped again
  assertEqual(store.equipItem('shoes_slippers'), true);
  assertEqual(store.getState().equipped.shoes, 'shoes_slippers');
  assertEqual(store.equipItem('shoes_slippers'), true);
  assertEqual(store.getState().equipped.shoes, null);
});

test('state: mutual exclusion dress <-> top+bottom <-> my_designs', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null });

  // Equip top + bottom together -> both stay equipped
  store.equipItem('top_puff');
  store.equipItem('bottom_tutu');
  let st = store.getState();
  assertEqual(st.equipped.top, 'top_puff');
  assertEqual(st.equipped.bottom, 'bottom_tutu');
  assertEqual(st.equipped.dress, null);

  // Equip dress -> clears BOTH top and bottom
  store.equipItem('dress_ballgown');
  st = store.getState();
  assertEqual(st.equipped.dress, 'dress_ballgown');
  assertEqual(st.equipped.top, null);
  assertEqual(st.equipped.bottom, null);
  assertEqual(st.equipped.my_designs, null);

  // Equip my_designs -> clears dress
  store.equipItem('design_rainbow_png');
  st = store.getState();
  assertEqual(st.equipped.my_designs, 'design_rainbow_png');
  assertEqual(st.equipped.dress, null);

  // Equip top -> clears my_designs and dress
  store.equipItem('top_puff');
  st = store.getState();
  assertEqual(st.equipped.top, 'top_puff');
  assertEqual(st.equipped.my_designs, null);
  assertEqual(st.equipped.dress, null);
});

test('state: multi-select accessories toggle independently', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null });

  store.equipItem('acc_tiara');
  store.equipItem('acc_wings');
  assertDeepEqual(store.getState().multiEquipped.accessory, ['acc_tiara', 'acc_wings']);

  // Toggle tiara off while keeping wings
  store.equipItem('acc_tiara');
  assertDeepEqual(store.getState().multiEquipped.accessory, ['acc_wings']);

  // Clear all accessories
  store.unequipCategory('accessory');
  assertDeepEqual(store.getState().multiEquipped.accessory, []);
});

test('state: colors, petPosition clamping, stickers CRUD, and subscriptions', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null });

  let notifyCount = 0;
  const unsub = store.subscribe(() => {
    notifyCount += 1;
  });

  assertEqual(store.setColor('dress', '#63B3ED'), true);
  assertEqual(store.getState().colors.dress, '#63b3ed');
  assertEqual(store.setColor('dress', 'invalid'), false);

  store.setPetPosition(120, -15);
  assertDeepEqual(store.getState().petPosition, { xPct: 100, yPct: 0 });

  const uid = store.addSticker('⭐', 30, 40);
  assert(typeof uid === 'string' && uid.length > 0, 'addSticker should return uid');
  assertEqual(store.getState().stickers.length, 1);

  store.moveSticker(uid, 55, 65);
  assertEqual(store.getState().stickers[0].xPct, 55);
  assertEqual(store.getState().stickers[0].yPct, 65);

  store.removeSticker(uid);
  assertEqual(store.getState().stickers.length, 0);

  store.addSticker('💖', 20, 20);
  store.addSticker('🦋', 80, 30);
  store.clearStickers();
  assertEqual(store.getState().stickers.length, 0);

  assert(notifyCount >= 6, 'subscribers should be notified on state mutations');
  const prevCount = notifyCount;
  unsub();
  store.setColor('hair', '#e6b85c');
  assertEqual(notifyCount, prevCount, 'unsubscribed listener should not fire');

  // Immutability check: mutating returned getState() must not corrupt store
  const leaked = store.getState();
  leaked.equipped.body = null;
  leaked.colors.skin = '#000000';
  assertEqual(store.getState().equipped.body, 'girl_body_classic');
  assertEqual(store.getState().colors.skin, '#f6cbb0');
});

test('state: undo/redo stack and history cap', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null, maxHistory: 5 });

  assertEqual(store.canUndo(), false);
  assertEqual(store.canRedo(), false);

  store.equipItem('dress_ballgown');
  store.setColor('dress', '#63b3ed');
  store.setPetPosition(50, 50);

  assertEqual(store.canUndo(), true);
  assertEqual(store.undo(), true);
  assertDeepEqual(store.getState().petPosition, { xPct: 77, yPct: 81 });
  assertEqual(store.canRedo(), true);

  assertEqual(store.undo(), true);
  assertEqual(store.getState().colors.dress, '#eb6ca8');

  assertEqual(store.redo(), true);
  assertEqual(store.getState().colors.dress, '#63b3ed');

  // New mutation clears redo stack
  store.equipItem('shoes_slippers');
  assertEqual(store.canRedo(), false);

  // Exceed maxHistory=5 cap
  for (let i = 0; i < 10; i += 1) {
    store.setPetPosition(10 + i * 5, 50);
  }
  let undoSteps = 0;
  while (store.undo()) undoSteps += 1;
  assertEqual(undoSteps, 5, 'undo stack should respect maxHistory cap');
});

test('state: smart randomize never creates conflicts and covers dress & separates', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null });

  let sawDress = false;
  let sawSeparates = false;

  // Deterministic LCG RNG for reproducible CI-like testing
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < 30; i += 1) {
    store.randomize(rng);
    const st = store.getState();

    // Required categories always populated
    assert(pack.itemsById.has(st.equipped.body), 'body must be valid');
    assert(pack.itemsById.has(st.equipped.face), 'face must be valid');

    // No mutual-exclusion conflict between dress and top/bottom/my_designs
    if (st.equipped.dress) {
      sawDress = true;
      assertEqual(st.equipped.top, null, 'dress must not coexist with top');
      assertEqual(st.equipped.bottom, null, 'dress must not coexist with bottom');
      assertEqual(st.equipped.my_designs, null, 'dress must not coexist with my_designs');
    } else {
      sawSeparates = true;
      assert(st.equipped.top !== null && st.equipped.bottom !== null, 'separates mode equips top + bottom');
      assertEqual(st.equipped.my_designs, null);
    }

    // Accessories count 0..2 and unique valid IDs
    const accs = st.multiEquipped.accessory;
    assert(accs.length >= 0 && accs.length <= 2, 'accessories should be 0..2');
    assertEqual(new Set(accs).size, accs.length, 'accessories must be distinct');
    for (const id of accs) {
      assert(pack.itemsById.has(id), `accessory ${id} must exist`);
    }

    // All non-null single-select items exist in pack
    for (const [catId, id] of Object.entries(st.equipped)) {
      if (id !== null) {
        const item = pack.itemsById.get(id);
        assert(item && item.category === catId, `item ${id} must match category ${catId}`);
      }
    }
  }

  assert(sawDress && sawSeparates, 'randomize should choose both dresses and separates across runs');
});

test('state: localStorage persistence, stale-ID resilience, and private-mode tolerance', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const storage = createMemoryStorage();

  const store1 = createOutfitStore(pack, { storageKey: 'amystyle_test_v1', storage });
  store1.equipItem('dress_ballgown');
  store1.equipItem('acc_tiara');
  store1.setColor('hair', '#e678aa');

  // Re-hydrate from persisted storage
  const store2 = createOutfitStore(pack, { storageKey: 'amystyle_test_v1', storage });
  assertEqual(store2.getState().equipped.dress, 'dress_ballgown');
  assertDeepEqual(store2.getState().multiEquipped.accessory, ['acc_tiara']);
  assertEqual(store2.getState().colors.hair, '#e678aa');

  // Inject stale/deleted IDs and conflicting slots into storage
  storage.setItem(
    'amystyle_test_v1',
    JSON.stringify({
      packId: 'starter-disney',
      equipped: {
        body: 'deleted_body_id',
        face: 'girl_face_wink',
        dress: 'dress_ballgown',
        top: 'top_puff', // conflict with dress!
        shoes: 'stale_removed_shoe',
      },
      multiEquipped: {
        accessory: ['acc_tiara', 'stale_removed_acc', 'acc_tiara'],
      },
      colors: { skin: '#fde2d0', hair: 'bad-hex' },
    })
  );

  const store3 = createOutfitStore(pack, { storageKey: 'amystyle_test_v1', storage });
  const st3 = store3.getState();
  assertEqual(st3.equipped.body, 'girl_body_classic', 'required stale ID falls back to default');
  assertEqual(st3.equipped.face, 'girl_face_wink');
  assertEqual(st3.equipped.shoes, null, 'optional stale ID cleared cleanly');
  assert(!(st3.equipped.dress && st3.equipped.top), 'hydrated conflict must be resolved');
  assertDeepEqual(st3.multiEquipped.accessory, ['acc_tiara'], 'stale & duplicate accessories stripped');
  assertEqual(st3.colors.skin, '#fde2d0');
  assertEqual(st3.colors.hair, '#6b3e26', 'invalid color falls back to default');

  // Throwing storage (Safari private mode simulation) must never crash
  const brokenStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  const store4 = createOutfitStore(pack, { storageKey: 'amystyle_test_v1', storage: brokenStorage });
  assertEqual(store4.equipItem('dress_sun'), true);
  assertEqual(store4.getState().equipped.dress, 'dress_sun');
});

test('state: getSnapshot, loadSnapshot, and reset are undoable', () => {
  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null });

  store.equipItem('dress_ballgown');
  const snap = store.getSnapshot();
  store.reset();
  assertEqual(store.getState().equipped.dress, null);
  store.undo();
  assertEqual(store.getState().equipped.dress, 'dress_ballgown');

  store.reset();
  store.loadSnapshot(snap);
  assertEqual(store.getState().equipped.dress, 'dress_ballgown');
});

// 3b. Theme Pack registry, scheduling & merge tests
test('theme packs: isThemeEntryActive supports true, false, and auto wrap-around schedules', () => {
  assertEqual(isThemeEntryActive({ enabled: true }), true);
  assertEqual(isThemeEntryActive({ enabled: false }), false);
  assertEqual(isThemeEntryActive({ enabled: 'auto' }), false, 'auto without schedule is inactive');

  const winterEntry = { enabled: 'auto', schedule: { start: '12-01', end: '01-15' } };
  assertEqual(isThemeEntryActive(winterEntry, new Date(2026, 11, 26)), true, 'Dec 26 active');
  assertEqual(isThemeEntryActive(winterEntry, new Date(2027, 0, 5)), true, 'Jan 5 active');
  assertEqual(isThemeEntryActive(winterEntry, new Date(2026, 11, 1)), true, 'Dec 1 boundary active');
  assertEqual(isThemeEntryActive(winterEntry, new Date(2027, 0, 15)), true, 'Jan 15 boundary active');
  assertEqual(isThemeEntryActive(winterEntry, new Date(2026, 6, 15)), false, 'Jul 15 inactive');
  assertEqual(isThemeEntryActive(winterEntry, new Date(2026, 10, 30)), false, 'Nov 30 inactive');

  const autumnEntry = { enabled: 'auto', schedule: { start: '10-15', end: '11-02' } };
  assertEqual(isThemeEntryActive(autumnEntry, new Date(2026, 9, 31)), true, 'Oct 31 active');
  assertEqual(isThemeEntryActive(autumnEntry, new Date(2026, 10, 3)), false, 'Nov 3 inactive');
});

test('theme packs: mergeThemePacks appends items to end, rebases asset URLs, and collects stickers', () => {
  const basePack = normalizePack(
    createRichFixtureCatalog(),
    './assets/packs/starter-disney/catalog.json'
  );
  const rel = computeRelativeAssetPath(
    './assets/packs/starter-disney/',
    './assets/packs/themes/winter-christmas/sprites/clothes/dress_santa.svg'
  );
  assertEqual(rel, '../themes/winter-christmas/sprites/clothes/dress_santa.svg');

  const merged = mergeThemePacks(basePack, [
    {
      themeId: 'winter-christmas',
      name: 'Winter Christmas',
      icon: '🎄',
      version: '1.0.0',
      baseUrl: './assets/packs/themes/winter-christmas/',
      stickers: ['🎄', '❄️'],
      items: [
        {
          id: 'dress_santa',
          category: 'dress',
          name: 'Santa Princess',
          layers: { dress: 'sprites/clothes/dress_santa.svg' },
          tintable: true,
          colorKey: 'dress',
        },
      ],
    },
  ]);

  const dresses = merged.itemsByCategory.get('dress');
  assertEqual(dresses[dresses.length - 1].id, 'dress_santa', 'theme item appended to end of category');
  assertEqual(dresses[dresses.length - 1].themeId, 'winter-christmas');
  assertEqual(dresses[dresses.length - 1].themeIcon, '🎄');
  assertEqual(
    merged.resolveAssetUrl(dresses[dresses.length - 1].layers.dress),
    './assets/packs/themes/winter-christmas/sprites/clothes/dress_santa.svg',
    'rebased theme sprite resolves to exact theme folder URL'
  );
  assertEqual(merged.activeThemes.length, 1);
  assertEqual(merged.themeStickers.join(','), '🎄,❄️');
});

test('theme packs: loadPackWithThemes filters inactive themes via mock fetch', async () => {
  const baseCatalog = createRichFixtureCatalog();
  const mockResponses = {
    './assets/packs/starter-disney/catalog.json': baseCatalog,
    './assets/packs/themes.json': {
      themes: [
        {
          id: 'winter-christmas',
          manifest: './assets/packs/themes/winter-christmas/theme.json',
          enabled: 'auto',
          schedule: { start: '12-01', end: '01-15' },
        },
      ],
    },
    './assets/packs/themes/winter-christmas/theme.json': {
      themeId: 'winter-christmas',
      name: 'Winter Christmas',
      icon: '🎄',
      stickers: ['🎄'],
      items: [
        {
          id: 'acc_santa_hat',
          category: 'accessory',
          name: 'Santa Hat',
          layers: { accessory: 'sprites/accessories/acc_santa_hat.svg' },
          tintable: true,
        },
      ],
    },
  };
  const mockFetch = async (url) => {
    if (url in mockResponses) {
      return { ok: true, status: 200, json: async () => mockResponses[url] };
    }
    return { ok: false, status: 404 };
  };

  const winterPack = await loadPackWithThemes(
    './assets/packs/starter-disney/catalog.json',
    './assets/packs/themes.json',
    { fetchImpl: mockFetch, now: new Date(2026, 11, 26) }
  );
  assert(winterPack.itemsById.has('acc_santa_hat'), 'Winter item loaded in December');

  const summerPack = await loadPackWithThemes(
    './assets/packs/starter-disney/catalog.json',
    './assets/packs/themes.json',
    { fetchImpl: mockFetch, now: new Date(2026, 6, 15) }
  );
  assert(!summerPack.itemsById.has('acc_santa_hat'), 'Winter item omitted in July');
});

// 4. Renderer pure utility tests
test('renderer: scopeSvgIds isolates gradients/clipPaths and avoids partial ID collisions', () => {
  const sampleSvg = `<svg viewBox="0 0 100 100">
    <defs>
      <linearGradient id="g1"><stop offset="0%" stop-color="#fff"/></linearGradient>
      <linearGradient id="g10"><stop offset="0%" stop-color="#000"/></linearGradient>
      <clipPath id="clip-skirt"><rect width="50" height="50"/></clipPath>
      <path id="star" d="M0 0 L10 10"/>
    </defs>
    <style>.a { fill: url('#g1'); }</style>
    <rect fill="url(#g1)" clip-path="url(#clip-skirt)"/>
    <rect fill="url(#g10)"/>
    <use href="#star"/>
    <use xlink:href="#star"/>
    <use href="#external-unknown"/>
  </svg>`;

  const scopedA = scopeSvgIds(sampleSvg, 'dress_ballgown_dress');
  const scopedB = scopeSvgIds(sampleSvg, 'hair_waves_hair_front');

  assert(scopedA.includes('id="dress_ballgown_dress__g1"'), 'g1 definition scoped');
  assert(scopedA.includes('id="dress_ballgown_dress__g10"'), 'g10 definition scoped');
  assert(scopedA.includes('fill="url(#dress_ballgown_dress__g1)"'), 'g1 url() scoped');
  assert(scopedA.includes('fill="url(#dress_ballgown_dress__g10)"'), 'g10 url() not clobbered by g1');
  assert(scopedA.includes('url(#dress_ballgown_dress__clip-skirt)'), 'clipPath url() scoped');
  assert(scopedA.includes('href="#dress_ballgown_dress__star"'), 'href scoped');
  assert(scopedA.includes('xlink:href="#dress_ballgown_dress__star"'), 'xlink:href scoped');
  assert(scopedA.includes('href="#external-unknown"'), 'unknown external refs stay untouched');
  assert(scopedA !== scopedB, 'two layers get distinct scoped IDs');
});

test('renderer: resolveCssVarsInSvg injects concrete colors & Safari SVG dimensions', () => {
  const svg = `<svg viewBox="0 0 1024 1536" width="100%" height="100%">
    <path fill="var(--item-primary, #e96ca8)" stroke="var(--item-accent, rgb(247, 201, 72))"/>
    <circle fill="var(--missing-var, #123456)"/>
    <rect fill="var(--skin-base)"/>
  </svg>`;

  const out = resolveCssVarsInSvg(
    svg,
    {
      '--item-primary': '#63b3ed',
      '--item-accent': '#f5c443',
      '--skin-base': '#fde2d0',
    },
    { width: 1024, height: 1536 }
  );

  assert(out.includes('fill="#63b3ed"'), 'primary var resolved');
  assert(out.includes('stroke="#f5c443"'), 'accent var with rgb() fallback resolved cleanly');
  assert(out.includes('fill="#123456"'), 'missing var falls back cleanly');
  assert(out.includes('fill="#fde2d0"'), 'var without fallback resolved');
  assert(out.includes('xmlns="http://www.w3.org/2000/svg"'), 'xmlns ensured');
  assert(out.includes('width="1024"') && out.includes('height="1536"'), 'percentage dimensions replaced with pixels');
  assert(!out.includes('var(--'), 'no unresolved var() calls left');
});

test('renderer: isSvgUrl and getSpriteCssVars classify sprites accurately', () => {
  assertEqual(isSvgUrl('./assets/packs/p/sprites/dress.svg'), true);
  assertEqual(isSvgUrl('./assets/packs/p/sprites/dress.SVG?v=2'), true);
  assertEqual(isSvgUrl('./assets/packs/p/sprites/drawing.png'), false);
  assertEqual(isSvgUrl('data:image/png;base64,abc'), false);

  const pack = normalizePack(createRichFixtureCatalog());
  const store = createOutfitStore(pack, { storageKey: null });
  store.setColor('dress', '#63b3ed');
  const vars = getSpriteCssVars(pack.itemsById.get('dress_ballgown'), store.getState());
  assertEqual(vars['--item-primary'], '#63b3ed');
  assert(Boolean(vars['--item-secondary']), 'derived secondary present');
  assert(Boolean(vars['--skin-base']), 'global skin var included');
});

// 5. DOM Renderer test (runs automatically in browser environments)
if (typeof document !== 'undefined') {
  test('renderer DOM: mounts layers in pack order, scopes inline SVGs, supports PNG, pet drag & stickers', async () => {
    const pack = normalizePack(createRichFixtureCatalog());
    const store = createOutfitStore(pack, { storageKey: null });
    store.equipItem('dress_ballgown');
    store.equipItem('hair_long_waves');
    store.equipItem('pet_acc_bow');
    store.setPetPosition(72, 80);
    const stickerUid = store.addSticker('🌟', 25, 35);

    const fakeSvg = `<svg viewBox="0 0 1024 1536"><defs><linearGradient id="g"><stop stop-color="var(--item-primary, #f0f)"/></linearGradient></defs><rect fill="url(#g)"/></svg>`;
    const mockFetch = async () => ({ ok: true, status: 200, text: async () => fakeSvg });

    const container = document.createElement('div');
    const renderer = createStageRenderer(container, pack, { fetchImpl: mockFetch });
    await renderer.render(store.getState());

    const dollCanvas = container.querySelector('.doll-canvas');
    assert(dollCanvas !== null, '.doll-canvas should exist');

    // Verify layer order matches pack.layers (excluding special layers handled as pet-group & stickers)
    const mainLayers = Array.from(dollCanvas.querySelectorAll(':scope > .stage-layer')).map(
      (el) => el.dataset.layer
    );
    const expectedMain = pack.layers.filter((l) => !['pet', 'pet_accessory', 'stickers'].includes(l));
    assertDeepEqual(mainLayers, expectedMain, 'main DOM layers must match pack.layers order');

    // Verify pet layer container has data-draggable="pet" and both pet + pet_accessory inside
    const petLayer = dollCanvas.querySelector('.pet-layer[data-draggable="pet"]');
    assert(petLayer !== null, '.pet-layer with data-draggable="pet" should exist');
    assertEqual(petLayer.style.left, '72%');
    assertEqual(petLayer.style.top, '80%');
    assert(petLayer.querySelector('[data-layer="pet"] svg') !== null, 'pet SVG rendered');
    assert(petLayer.querySelector('[data-layer="pet_accessory"] svg') !== null, 'pet_accessory SVG rendered');

    // Verify zero duplicate gradient IDs across all inlined SVGs
    const allIds = Array.from(dollCanvas.querySelectorAll('[id]')).map((el) => el.id);
    assert(allIds.length >= 4, 'multiple scoped IDs should exist');
    assertEqual(new Set(allIds).size, allIds.length, 'all inlined SVG IDs must be globally unique');

    // Verify sticker rendered with data-sticker-uid
    const stickerEl = dollCanvas.querySelector(`.stickers-layer [data-sticker-uid="${stickerUid}"]`);
    assert(stickerEl !== null, 'sticker element should render with data-sticker-uid');
    assertEqual(stickerEl.textContent, '🌟');

    // Switch to raster PNG item (my_designs) and confirm <img> renders with offset transform
    store.equipItem('design_rainbow_png');
    await renderer.render(store.getState());
    const imgEl = dollCanvas.querySelector('[data-layer="dress"] img.stage-sprite-img');
    assert(imgEl !== null, 'PNG sprite should render as <img>');
    assert(imgEl.parentElement.style.transform.includes('scale(1.05)'), 'offset scale transform applied');
  });
}

// 6. Audio Engine tests
test('audio: mute persistence and safe playback without throwing', () => {
  const storage = createMemoryStorage();
  const audio1 = createAudioEngine({ storageKey: 'amystyle_audio_test', storage });
  assertEqual(audio1.isMuted(), false);

  // Mute and verify persistence
  assertEqual(audio1.toggleMute(), true);
  assertEqual(audio1.isMuted(), true);

  const audio2 = createAudioEngine({ storageKey: 'amystyle_audio_test', storage });
  assertEqual(audio2.isMuted(), true);

  // Playback calls must never throw when muted or unmuted
  audio2.playPop();
  audio2.playSparkle();
  audio2.playMeow();
  audio2.playShutter();
  audio2.playUndo();

  assertEqual(audio2.toggleMute(), false);
  audio2.playPop();
  audio2.playSparkle();
  audio2.playMeow();
  audio2.playShutter();
  audio2.playUndo();
});

export async function runAllTests() {
  const results = [];
  let passed = 0;
  let failed = 0;

  for (const t of tests) {
    const start = performance.now ? performance.now() : Date.now();
    try {
      await t.fn();
      const durationMs = Math.round(((performance.now ? performance.now() : Date.now()) - start) * 100) / 100;
      passed += 1;
      results.push({ name: t.name, ok: true, durationMs });
    } catch (err) {
      const durationMs = Math.round(((performance.now ? performance.now() : Date.now()) - start) * 100) / 100;
      failed += 1;
      results.push({
        name: t.name,
        ok: false,
        durationMs,
        error: err && err.stack ? err.stack : String(err),
      });
    }
  }

  return { passed, failed, total: tests.length, results };
}
