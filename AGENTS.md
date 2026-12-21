# AmyStyle — Repository Code Rules & Contracts

## Stack & Portability Rules
- **Zero-build vanilla web stack:** Native ES Modules (`<script type="module">`), modern CSS, and HTML5 Canvas. No Node.js, npm, or bundlers.
- **Strictly relative `./` paths everywhere:** Never use root-anchored `/` paths in `index.html`, `manifest.webmanifest`, `sw.js`, `catalog.json`, or JS `fetch()` calls. The app must run identically at `http://localhost:8080/`, `https://<user>.github.io/amystyle/`, and `https://amystyle.pages.dev/`.
- **Validation:** Every task must pass `python3 tools/validate_pack.py` (and `python3 tools/validate_pack.py --fragments` for `ART-*` tasks) before reporting done.
- **No AI attribution:** Never add `Co-Authored-By` or "Generated with ..." trailers to commits.

---

## Coordinate & Layer Contracts

### 1. Main Character & Wardrobe Canvas (`1024 × 1536`)
All `background`, `hair_back`, `back_accessory`, `body`, `face`, `socks`, `shoes`, `bottom`, `top`, `dress`, `outerwear`, `hair_front`, and `accessory` SVGs MUST use `viewBox="0 0 1024 1536"`.

Anatomical anchor guide (symmetrical front-facing natural A-pose — lively Disney-inspired animated **girl**, not a toy/mannequin):
- Center vertical axis: `x = 512`
- Head center: `(512, 315)`, width ~`215` (`x = 404..620`), top of crown `y = 185`, chin `y = 440`
- Eyes line: `y = 320`, left eye center `x = 466`, right eye center `x = 558`
- Mouth line: `y = 388`
- Neck: `x = 482..542`, `y = 434..492`
- Shoulders: `x = 404..620`, `y = 505`
- Arms (gentle outward A-pose so sleeves/skirts never collide):
  - Left shoulder `(408, 515)` → elbow `(354, 688)` → wrist `(318, 845)` → hand tip `(304, 912)`
  - Right shoulder `(616, 515)` → elbow `(670, 688)` → wrist `(706, 845)` → hand tip `(720, 912)`
- Waist: `x = 442..582`, `y = 708`
- Hips: `x = 414..610`, `y = 825`
- Knees: left `(456, 1110)`, right `(568, 1110)`
- Ankles: left `(458, 1348)`, right `(566, 1348)`
- Feet standing floor line: `y = 1425`

### 2. Pet Companion Canvas (`420 × 420`)
All `pet` and `pet_accessory` SVGs MUST use `viewBox="0 0 420 420"` so the pet and its accessories drag together as one unit on stage:
- Center vertical axis: `x = 210`
- Head center: `(210, 165)` (width ~`150`, top of head `y = 100`)
- Ears zone: left `(148, 88)`, right `(272, 88)`
- Eyes line: `y = 165` (left `x = 178`, right `x = 242`)
- Neck / collar zone: `y = 236` (note: featured white cat already wears a **red collar with a golden bell** here; pet accessories should complement it rather than clash—e.g. ear bow at `(265, 96)`, mini crown at `(210, 86)`, sunglasses at `y = 165`, cozy scarf draped neatly below `y = 246`)
- Paws floor line: `y = 385`

### 3. Dynamic SVG Recoloring Tokens
Tintable SVG sprites MUST use CSS custom properties with graceful fallback colors:
- **Skin (`body`):** `var(--skin-base, #f6cbb0)`, `var(--skin-shade, #e4ad8d)`, `var(--skin-blush, #f499a2)`
- **Eyes (`face`):** `var(--eye-color, #4a88d8)`
- **Hair (`hair_back`, `hair_front`):** `var(--hair-base, #6b3e26)`, `var(--hair-shade, #482615)`, `var(--hair-highlight, #9e6440)`
- **Wardrobe & Accessories:** `var(--item-primary, #e96ca8)`, `var(--item-secondary, #ffd6ea)`, `var(--item-accent, #f7c948)`

---

## JavaScript Module Contracts (`ENG-01` ↔ `UI-01` ↔ `INT-01`)

### `src/engine/catalog.js`
```js
export async function loadPack(packManifestUrl = './assets/packs/starter-disney/catalog.json')
// Resolves to Pack:
// {
//   packId, name, canvas, petCanvas, layers, palettes, categories, defaultOutfit,
//   items, itemsById: Map<string, Item>, itemsByCategory: Map<string, Item[]>,
//   baseUrl, resolveAssetUrl(relPath)
// }
```

### `src/engine/state.js`
```js
export function createOutfitStore(pack, options = { storageKey: 'amystyle_state_v1' })
// State shape:
// {
//   packId: string,
//   equipped: Record<string, string | null>,   // single-select categories: body, face, hair, top, bottom, dress, shoes, pet, pet_accessory, background, my_designs
//   multiEquipped: Record<string, string[]>,   // multi-select categories: accessory
//   colors: Record<string, string>,            // keyed by palette target: skin, eye, hair, dress, top, bottom, shoes, accessory, pet_accessory
//   petPosition: { xPct: number, yPct: number }, // default { xPct: 77, yPct: 81 }
//   stickers: Array<{ uid: string, emoji: string, xPct: number, yPct: number }>
// }
// Store API:
// {
//   getState(), subscribe(listener),
//   equipItem(itemId), unequipCategory(categoryId),
//   setColor(colorKey, hex),
//   setPetPosition(xPct, yPct),
//   addSticker(emoji, xPct, yPct), moveSticker(uid, xPct, yPct), removeSticker(uid), clearStickers(),
//   undo(), redo(), canUndo(), canRedo(),
//   randomize(), reset(),
//   getSnapshot(), loadSnapshot(snapshot)
// }
```

### `src/engine/renderer.js`
```js
export function createStageRenderer(stageContainerEl, pack)
// Returns:
// {
//   render(state),                              // updates DOM layered SVG/IMG stack + CSS color vars
//   exportToPngBlob(state, { width, height })   // composites all layers + pet + stickers onto offscreen Canvas -> Promise<Blob>
// }
```

### `src/engine/audio.js`
```js
export function createAudioEngine(options = { storageKey: 'amystyle_muted_v1' })
// Returns:
// { playPop(), playSparkle(), playMeow(), playShutter(), playUndo(), isMuted(), toggleMute() }
```

### `src/ui/` Modules
- `src/ui/stage.js`: `export function mountStageUI({ rootEl, pack, store, renderer, audio, onOpenLookbook, onOpenPhoto })`
- `src/ui/wardrobe.js`: `export function mountWardrobeUI({ rootEl, pack, store, audio })`
- `src/ui/lookbook.js`: `export function mountLookbookUI({ lookbookModalEl, photoModalEl, pack, store, renderer, audio })` → returns `{ openLookbook(), openPhotoMode(), closeAll() }`

---

## Folder Ownership by Task
- `ENG-01`: `src/engine/`, `tests/`
- `UI-01`: `src/ui/`, `src/styles/`, `sw.js`
- `ART-01`: `assets/packs/starter-disney/sprites/{girl,hair,clothes,accessories}/`, `assets/packs/starter-disney/fragments/girl_wardrobe.json`
- `ART-02`: `assets/packs/starter-disney/sprites/{pets,pet_accessories,backgrounds}/`, `assets/packs/starter-disney/fragments/pets_scenes.json`
- `INT-01`: `src/main.js`, `assets/packs/starter-disney/catalog.json`, `index.html` (wiring only)
