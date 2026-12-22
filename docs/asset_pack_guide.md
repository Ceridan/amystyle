# AmyStyle External Asset Pack Guide

A practical parent guide for buying, normalizing, aligning, and validating third-party modular paper-doll asset packs for AmyStyle.

---

## 1. Buying & Selection Checklist

Before purchasing or downloading a paper-doll art pack, verify it checks these boxes so every piece snaps cleanly onto AmyStyle's layered engine:

- **Front-facing natural A-pose:** Character stands straight facing forward with arms angled gently outward so sleeves, coats, and skirts never clip into each other.
- **Consistent base canvas & pose:** Every garment, hairstyle, face, and shoe is exported on the **exact same canvas dimensions** relative to one shared base doll (or clearly centered per body zone).
- **Separated transparent layers:** Individual PNG, WebP, or SVG files with clean alpha transparency (or layered PSD/Procreate files you can export as separate transparent PNGs).
- **Split hair (`hair_back` + `hair_front`):** Long hair looks vastly better when split into a back layer (rendered behind the neck, shoulders, and dress) and a front layer (bangs/side locks rendered over the face and collar).
- **Matching pets & pet accessories:** Look for companion packs drawn in the same line weight and color palette, with separate pet hats, bows, crowns, or scarves.
- **Clean edges:** Anti-aliased transparent edges with no white matte halo or stray background pixels.

### Red Flags to Skip

- **Baked poses or 3/4 angles:** Outfits drawn for tilted hips, crossed legs, or bent elbows will not swap cleanly across items.
- **Flattened sprite sheets without grids:** Single-image collages require tedious manual slicing before ingestion.
- **Unsplit long hair:** Single-layer long hair either covers the clothes awkwardly (`hair_front`) or hides the bangs behind the face (`hair_back`).
- **Opaque white backgrounds:** JPEG-only wardrobe items without transparency require background removal before use.
- **Mismatched art styles:** Mixing thick-outline chibi art with thin-line anime/storybook proportions looks jarring in the same pack.

---

## 2. Licensing & Privacy Reminder

- **Never commit paid third-party packs to a public GitHub Pages repository.** Most commercial/personal asset licenses prohibit redistributing raw PNG/SVG files publicly on the open internet.
- **Move to private hosting before adding paid packs:** Switch to a **private Git repository** deployed on **Cloudflare Pages** (with optional **Cloudflare Access** email/PIN gate) so only your family's iPads can load the app.
- Keep `robots.txt` (`Disallow: /`) and `<meta name="robots" content="noindex, nofollow">` in place on all HTML pages (including `tools/studio.html`).
- Keep your license receipt / author credit note outside the web-served `assets/` folder (note: `tools/ingest_pack.py` automatically skips `README*` and `LICENSE*` files during ingestion).

---

## 3. AmyStyle Canvas, Layer & Recoloring Spec

### Main Character & Wardrobe Canvas (`1024 × 1536`)

All character, wardrobe, accessory, and background sprites normalize to **`1024 × 1536`** (RGBA PNG or `viewBox="0 0 1024 1536"` SVG).

| Anchor | Coordinate | Notes |
| --- | --- | --- |
| Center vertical axis | `x = 512` | Symmetrical front-facing axis |
| Head center | `(512, 315)` | Width ~`215` (`x = 404..620`), crown `y = 185`, chin `y = 440` |
| Eyes line | `y = 320` | Left eye `x = 466`, right eye `x = 558` |
| Mouth line | `y = 388` | Centered on `x = 512` |
| Neck | `x = 482..542`, `y = 434..492` | Joins head to collar |
| Shoulders | `x = 404..620`, `y = 505` | Garment shoulder seam |
| Left arm (A-pose) | `(408, 515) → (354, 688) → (318, 845) → (304, 912)` | Shoulder → elbow → wrist → hand tip |
| Right arm (A-pose) | `(616, 515) → (670, 688) → (706, 845) → (720, 912)` | Shoulder → elbow → wrist → hand tip |
| Waist | `x = 442..582`, `y = 708` | Skirt/pants waistband & dress waist |
| Hips | `x = 414..610`, `y = 825` | Hip widest point |
| Knees | Left `(456, 1110)`, Right `(568, 1110)` | Shorts / tall boots reference |
| Ankles | Left `(458, 1348)`, Right `(566, 1348)` | Shoe collar & socks |
| Standing floor line | `y = 1425` | Bottom soles of shoes |

### Pet Companion Canvas (`420 × 420`)

All `pet` and `pet_accessory` sprites normalize to **`420 × 420`** so the pet and its accessories drag together as one unit on stage.

| Anchor | Coordinate | Notes |
| --- | --- | --- |
| Center vertical axis | `x = 210` | Centered pet silhouette |
| Head center | `(210, 165)` | Width ~`150`, top of head `y = 100` |
| Ears zone | Left `(148, 88)`, Right `(272, 88)` | Ear bow at `(265, 96)`, mini crown at `(210, 86)` |
| Eyes line | `y = 165` | Left `x = 178`, right `x = 242` |
| Neck / collar zone | `y = 236` | Scarf drapes cleanly at `y = 246` |
| Paws floor line | `y = 385` | Ground contact line |

### Z-Order Layer Stack (Back → Front)

1. `background` — Full-bleed `1024 × 1536` scene backdrop
2. `hair_back` — Long hair behind neck & clothes
3. `back_accessory` — Wings, capes, cloaks (`category: "accessory"`)
4. `body` — Base character silhouette
5. `face` — Eyes, eyebrows, blush, mouth
6. `socks` — Socks, tights, stockings (`category: "accessory"`)
7. `shoes` — Footwear
8. `bottom` — Skirts, pants, jeans, shorts
9. `top` — Shirts, blouses, hoodies, sweaters
10. `dress` — Full dresses / gowns (replaces `top` + `bottom`)
11. `outerwear` — Coats, jackets, cardigans (`category: "accessory"`)
12. `hair_front` — Bangs, crown, front hair locks
13. `accessory` — Hats, tiaras, glasses, bags, headbands (`multiSelect: true`)
14. `pet` — Companion pet (`420 × 420`)
15. `pet_accessory` — Pet bows, crowns, glasses, scarves (`420 × 420`)
16. `stickers` — Draggable photo-mode emoji stickers (runtime only)

### Dynamic SVG Recoloring vs. Raster PNGs

- **Tintable SVGs:** When an SVG uses CSS custom properties with fallbacks, AmyStyle's palette swatches recolor it live with zero flicker:
  - Skin (`body`): `var(--skin-base, #f6cbb0)`, `var(--skin-shade, #e4ad8d)`, `var(--skin-blush, #f499a2)`
  - Eyes (`face`): `var(--eye-color, #4a88d8)`
  - Hair (`hair_back`, `hair_front`): `var(--hair-base, #6b3e26)`, `var(--hair-shade, #482615)`, `var(--hair-highlight, #9e6440)`
  - Wardrobe & accessories: `var(--item-primary, #e96ca8)`, `var(--item-secondary, #ffd6ea)`, `var(--item-accent, #f7c948)`
- **Raster PNGs:** External PNG/WebP packs are marked `"tintable": false` automatically by `tools/ingest_pack.py` so they render with their original painted shading intact.

---

## 4. Folder Naming & Ingestion Walkthrough

### Step 1 — Organize Raw Files

Drop downloaded files into a temporary working folder organized by subfolder name (or use filename prefixes like `dress_`, `top_`, `hair_`, `pet_acc_`, `bg_`):

```text
~/Downloads/fairy-boutique-raw/
├── body/
│   └── classic_girl.png
├── faces/
│   ├── smile.png
│   └── wink.png
├── hair/
│   ├── long_waves_back.png      # auto-paired with _front into one item!
│   ├── long_waves_front.png
│   └── short_bob.png            # single-layer hair also works
├── dresses/
│   └── rose_ballgown.png
├── tops/
│   └── star_blouse.png
├── bottoms/
│   └── pleated_skirt.png
├── socks/
│   └── lace_socks.png           # category=accessory, layer=socks
├── shoes/
│   └── velvet_slippers.png
├── outerwear/
│   └── cozy_jacket.png          # category=accessory, layer=outerwear
├── accessories/
│   ├── golden_tiara.png         # category=accessory, layer=accessory
│   └── fairy_wings.png          # auto-routed to layer=back_accessory!
├── pets/
│   └── white_cat.png            # normalized to 420x420
├── pet_accessories/
│   └── satin_bow.png            # normalized to 420x420
└── backgrounds/
    └── flower_garden.jpg        # cover-cropped to 1024x1536
```

`tools/ingest_pack.py` automatically skips hidden files (`.DS_Store`, `._*`), `__MACOSX/`, `README*`, `LICENSE*`, and preview/collage images.

### Step 2 — Dry-Run & Ingest with `tools/ingest_pack.py`

Preview the classification first (zero files written):

```bash
python3 tools/ingest_pack.py ~/Downloads/fairy-boutique-raw \
  --pack-id fairy-boutique \
  --pack-name "Fairy Boutique" \
  --dry-run
```

Run the real ingestion (normalizes to RGBA `PNG32`, generates `256 × 256` cropped thumbnails in `sprites/thumbs/`, and scaffolds `catalog.json`):

```bash
python3 tools/ingest_pack.py ~/Downloads/fairy-boutique-raw \
  --pack-id fairy-boutique \
  --pack-name "Fairy Boutique"
```

Useful flags:
- `--fit contain|cover|pad|bottom` — Sprite fit mode (default `contain`; backgrounds default to `--bg-fit cover` so scenes fill `1024 × 1536` edge-to-edge without transparent bars).
- `--trim` — Trim extra transparent margins before fitting.
- `--rasterize-svg` — Render input SVGs to target PNG dimensions instead of keeping them as vectors.
- `--no-thumbs` — Skip generating `sprites/thumbs/*.png`.
- `--merge-into assets/packs/fairy-boutique/catalog.json` — Add a second batch of items into an existing pack while preserving all existing items and hand-tuned `offset` coordinates (add `--overwrite-items` only if you want to replace matching IDs).

### Step 3 — Visually Align Items in `tools/studio.html`

Start a local preview server from the repository root:

```bash
python3 -m http.server 8080
```

Open `http://localhost:8080/tools/studio.html` in your browser:

1. Enter your relative pack path (e.g. `../assets/packs/fairy-boutique/catalog.json`) and click **Load Pack**.
2. Toggle **Anatomical Guides** and **Checkerboard** to check proportions against the `1024 × 1536` (or `420 × 420` **Pet**) anchor lines.
3. Select each item (or drag-and-drop a raw sprite file directly into the **Local Sprite** dropzone to test-fit before ingesting).
4. **Drag directly on the stage**, use **Arrow keys** (`±1px`) / **Shift+Arrow** (`±10px`), or dial in the **X / Y / Scale** sliders and **Z-Order Layer** dropdown. Use the **Onion** opacity slider to verify seam fit against the base doll.
5. Click **Copy Offset JSON** or **Copy Full Item JSON** for single-item edits, or click **Download catalog.json** to save every tweak from your session back over `assets/packs/<pack-id>/catalog.json`.

### Step 4 — Validate & Bump PWA Version

Verify every sprite dimension, relative path, and manifest reference:

```bash
python3 tools/validate_pack.py
```

If you added a new pack or updated sprites for installed iPads, bump the offline service worker version so iPad Safari refreshes its cache automatically:

```bash
python3 tools/bump_version.py --minor
```

*(Note: if you want a newly added pack precached offline by default, also add its relative `./assets/packs/<pack-id>/catalog.json` entry to `PACK_MANIFESTS` in `sw.js`.)*

---

## 5. Storefront Tips & Search Queries

Great places to look for modular paper-doll and dress-up assets:

- **itch.io** (often the best source for clean layered game-ready PNGs):
  - `"paper doll dress up layered png"`
  - `"chibi character creator modular clothes"`
  - `"cute girl dress up sprites transparent"`
- **Creative Market** (high-resolution storybook & watercolor sets):
  - `"paper doll dress up kit png"`
  - `"princess dress up clipart layered"`
  - `"cute girl character creator wardrobe"`
- **Etsy** (hand-painted princess, fairy, and kawaii wardrobe bundles):
  - `"printable paper doll transparent png commercial"`
  - `"dress up doll maker png layers"`
- **Freepik** (vector packs — look for `.svg` / `.ai` files with clearly grouped layers):
  - `"dress up doll vector clothes set"`
  - `"cute cat pet accessories vector"`

**Quick tip before buying:** Check the product preview for a "layer list" screenshot or message the seller to confirm whether outfits are exported on identical canvas dimensions with transparent backgrounds.
