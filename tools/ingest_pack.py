#!/usr/bin/env python3
"""Batch-ingest external modular paper-doll assets into a valid AmyStyle asset pack.

Uses Python 3.12 stdlib + ImageMagick (`convert`, `identify`) to:
  - Auto-classify files by subfolder name or filename prefix/tokens
  - Pair split `*_back` + `*_front` hair sprites into a single multi-layer item
  - Normalize sprites to 1024x1536 (character/wardrobe/background) or 420x420 (pet)
  - Generate cropped 256x256 PNG thumbnails under sprites/thumbs/
  - Scaffold or merge into a schema-compliant catalog.json
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

CANVAS_SIZE = (1024, 1536)
PET_CANVAS_SIZE = (420, 420)
THUMB_SIZE = (256, 256)
THUMB_INNER_SIZE = (224, 224)

PET_LAYERS = {"pet", "pet_accessory"}

LAYERS = [
    "background",
    "hair_back",
    "back_accessory",
    "body",
    "face",
    "socks",
    "shoes",
    "bottom",
    "top",
    "dress",
    "outerwear",
    "hair_front",
    "accessory",
    "pet",
    "pet_accessory",
    "stickers",
]

PALETTES = {
    "skin": [
        {"name": "Porcelain", "hex": "#fde2d0"},
        {"name": "Peach", "hex": "#f6cbb0"},
        {"name": "Warm Honey", "hex": "#e4ae86"},
        {"name": "Caramel", "hex": "#c68657"},
        {"name": "Chestnut", "hex": "#9b603b"},
        {"name": "Espresso", "hex": "#6c3f26"},
    ],
    "eye": [
        {"name": "Sky Blue", "hex": "#4a88d8"},
        {"name": "Emerald", "hex": "#3ca374"},
        {"name": "Hazel", "hex": "#9a7438"},
        {"name": "Warm Brown", "hex": "#6a4128"},
        {"name": "Violet", "hex": "#8c5cd6"},
        {"name": "Teal", "hex": "#2fa1a8"},
    ],
    "hair": [
        {"name": "Chestnut", "hex": "#6b3e26"},
        {"name": "Golden Blonde", "hex": "#e6b85c"},
        {"name": "Strawberry", "hex": "#d9734e"},
        {"name": "Raven", "hex": "#2c2838"},
        {"name": "Copper", "hex": "#b84f2c"},
        {"name": "Rose Pink", "hex": "#e678aa"},
        {"name": "Lavender", "hex": "#a882e8"},
        {"name": "Ocean Blue", "hex": "#4f9ae6"},
    ],
    "outfit": [
        {"name": "Princess Pink", "hex": "#eb6ca8"},
        {"name": "Sky Blue", "hex": "#63b3ed"},
        {"name": "Lavender", "hex": "#a78bfa"},
        {"name": "Mint", "hex": "#5fd0a8"},
        {"name": "Sunny Gold", "hex": "#f5c443"},
        {"name": "Ruby Red", "hex": "#e0485a"},
        {"name": "Coral", "hex": "#f7836c"},
        {"name": "Royal Navy", "hex": "#3b5998"},
        {"name": "Cream", "hex": "#f7efe4"},
        {"name": "Berry", "hex": "#9c3d7b"},
    ],
}

CATEGORIES = [
    {"id": "body", "label": "Girl", "icon": "✨", "palette": "skin", "required": True},
    {"id": "face", "label": "Face", "icon": "😊", "palette": "eye", "required": True},
    {"id": "hair", "label": "Hair", "icon": "💇‍♀️", "palette": "hair"},
    {
        "id": "dress",
        "label": "Dresses",
        "icon": "👗",
        "palette": "outfit",
        "replaces": ["top", "bottom", "my_designs"],
    },
    {
        "id": "top",
        "label": "Tops",
        "icon": "👚",
        "palette": "outfit",
        "replaces": ["dress", "my_designs"],
    },
    {
        "id": "bottom",
        "label": "Bottoms",
        "icon": "👖",
        "palette": "outfit",
        "replaces": ["dress", "my_designs"],
    },
    {"id": "shoes", "label": "Shoes", "icon": "👠", "palette": "outfit"},
    {
        "id": "accessory",
        "label": "Extras",
        "icon": "👑",
        "palette": "outfit",
        "multiSelect": True,
    },
    {"id": "pet", "label": "Pets", "icon": "🐾"},
    {"id": "pet_accessory", "label": "Pet Style", "icon": "🎀", "palette": "outfit"},
    {"id": "background", "label": "Scenes", "icon": "🏰"},
    {
        "id": "my_designs",
        "label": "My Designs",
        "icon": "✏️",
        "replaces": ["dress", "top", "bottom"],
    },
]

DEFAULT_COLORS = {
    "skin": "#f6cbb0",
    "eye": "#4a88d8",
    "hair": "#6b3e26",
    "dress": "#eb6ca8",
    "top": "#63b3ed",
    "bottom": "#a78bfa",
    "shoes": "#eb6ca8",
    "accessory": "#f5c443",
    "pet_accessory": "#eb6ca8",
}

DEFAULT_PET_POSITION = {"xPct": 77, "yPct": 81}

CATEGORY_SUBDIR = {
    "body": "girl",
    "face": "girl",
    "hair": "hair",
    "dress": "clothes",
    "top": "clothes",
    "bottom": "clothes",
    "shoes": "clothes",
    "accessory": "accessories",
    "pet": "pets",
    "pet_accessory": "pet_accessories",
    "background": "backgrounds",
    "my_designs": "my_designs",
}

CATEGORY_ID_PREFIX = {
    "body": "girl_body_",
    "face": "girl_face_",
    "hair": "hair_",
    "dress": "dress_",
    "top": "top_",
    "bottom": "bottom_",
    "shoes": "shoes_",
    "accessory": "acc_",
    "pet": "pet_",
    "pet_accessory": "pet_acc_",
    "background": "bg_",
    "my_designs": "design_",
}

CATEGORY_COLOR_KEY = {
    "body": "skin",
    "face": "eye",
    "hair": "hair",
    "dress": "dress",
    "top": "top",
    "bottom": "bottom",
    "shoes": "shoes",
    "accessory": "accessory",
    "pet_accessory": "pet_accessory",
}

SUPPORTED_IMAGE_EXTS = {
    ".png",
    ".webp",
    ".svg",
    ".jpg",
    ".jpeg",
    ".tif",
    ".tiff",
    ".gif",
    ".bmp",
}

SKIP_DIR_NAMES = {
    "__macosx",
    "previews",
    "preview",
    "thumbs",
    "thumbnails",
    "mockups",
    "promo",
    "docs",
    "documentation",
}

SKIP_STEM_TOKENS = {
    "preview",
    "collage",
    "showcase",
    "mockup",
    "promo",
    "banner",
    "readme",
    "license",
    "licence",
    "credits",
    "credit",
    "contact_sheet",
    "spritesheet",
    "sprite_sheet",
    "thumbnail",
    "thumbs",
    "catalog",
    "cover_art",
}

FIT_MODES = ("contain", "cover", "pad", "bottom")


@dataclass
class AssetSource:
    path: Path
    rel_path: Path
    category: str
    layer: str
    base_stem: str


@dataclass
class IngestReport:
    pack_id: str
    out_dir: Path
    catalog_path: Path
    items_added: list[dict] = field(default_factory=list)
    items_updated: list[dict] = field(default_factory=list)
    items_preserved: list[str] = field(default_factory=list)
    skipped: list[tuple[str, str]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    dry_run: bool = False


def normalize_token(text: str) -> str:
    """Lowercase and collapse separators to underscores."""
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", text.strip().lower())
    return cleaned.strip("_")


def tokenize(text: str) -> list[str]:
    norm = normalize_token(text)
    return [tok for tok in norm.split("_") if tok]


def humanize_name(stem: str, category: str) -> str:
    """Convert a sanitized file stem into a display-friendly title."""
    norm = normalize_token(stem)
    strip_prefixes = {
        "body": ("girl_body_", "body_", "girl_", "base_"),
        "face": ("girl_face_", "face_", "expression_", "expr_"),
        "hair": ("hair_front_", "hair_back_", "hair_"),
        "dress": ("dress_",),
        "top": ("top_",),
        "bottom": ("bottom_",),
        "shoes": ("shoes_", "shoe_"),
        "accessory": ("back_accessory_", "back_acc_", "acc_", "accessory_"),
        "pet": ("pet_",),
        "pet_accessory": ("pet_accessory_", "pet_acc_"),
        "background": ("background_", "scene_", "bg_"),
        "my_designs": ("my_designs_", "design_"),
    }.get(category, ())

    trimmed = norm
    for pref in strip_prefixes:
        if trimmed.startswith(pref) and len(trimmed) > len(pref):
            trimmed = trimmed[len(pref) :]
            break

    words = [w.capitalize() for w in trimmed.split("_") if w]
    return " ".join(words) if words else category.replace("_", " ").title()


def make_item_id(stem: str, category: str) -> str:
    norm = normalize_token(stem) or "item"
    prefix = CATEGORY_ID_PREFIX.get(category, f"{category}_")
    already_prefixed = (
        norm.startswith(prefix)
        or (category == "body" and norm.startswith(("body_", "girl_")))
        or (category == "face" and norm.startswith(("face_", "girl_face_")))
        or (category == "accessory" and norm.startswith(("acc_", "accessory_")))
        or (category == "pet_accessory" and norm.startswith(("pet_acc_", "pet_accessory_")))
        or (category == "background" and norm.startswith(("bg_", "background_", "scene_")))
    )
    if already_prefixed:
        # Normalize long prefixes to canonical short forms where appropriate
        if category == "accessory" and norm.startswith("accessory_"):
            return f"acc_{norm[len('accessory_'):]}"
        if category == "pet_accessory" and norm.startswith("pet_accessory_"):
            return f"pet_acc_{norm[len('pet_accessory_'):]}"
        if category == "background" and norm.startswith("background_"):
            return f"bg_{norm[len('background_'):]}"
        if category == "body" and norm.startswith("body_"):
            return f"girl_{norm}"
        if category == "face" and norm.startswith("face_"):
            return f"girl_{norm}"
        return norm
    return f"{prefix}{norm}"


def should_skip_path(rel_path: Path) -> str | None:
    """Return a skip reason if a file is hidden, macOS junk, non-image, or preview collage."""
    for part in rel_path.parts:
        if part.startswith("."):
            return "hidden file/folder"
        if part.lower() in SKIP_DIR_NAMES:
            return f"skipped folder '{part}'"

    suffix = rel_path.suffix.lower()
    if suffix not in SUPPORTED_IMAGE_EXTS:
        return f"unsupported file type '{suffix or 'no extension'}'"

    norm_stem = normalize_token(rel_path.stem)
    tokens = set(norm_stem.split("_")) if norm_stem else set()
    if norm_stem in SKIP_STEM_TOKENS:
        return f"preview/metadata image '{rel_path.name}'"
    if any(
        bad in norm_stem
        for bad in ("contact_sheet", "sprite_sheet", "spritesheet", "cover_art")
    ):
        return f"preview/sheet image '{rel_path.name}'"
    if tokens & {"preview", "collage", "showcase", "mockup", "promo", "readme", "license", "licence", "credits"}:
        return f"preview/metadata image '{rel_path.name}'"

    return None


def split_hair_variant(stem: str, folder_tokens: list[str]) -> tuple[str, str | None]:
    """Extract (base_stem, 'hair_back' | 'hair_front' | None) for hair assets."""
    norm = normalize_token(stem)
    # Check suffix: <stem>_back / <stem>_front
    suffix_match = re.match(r"^(.+?)_(back|front)$", norm)
    if suffix_match:
        return suffix_match.group(1), f"hair_{suffix_match.group(2)}"

    # Check prefix: back_<stem> / front_<stem> or hair_back_<stem> / hair_front_<stem>
    prefix_match = re.match(r"^(?:hair_)?(back|front)_(.+)$", norm)
    if prefix_match:
        return prefix_match.group(2), f"hair_{prefix_match.group(1)}"

    # Check folder name: hair_back / hair_front / hair/back / hair/front
    for folder in folder_tokens:
        if folder in {"hair_back", "back"}:
            return norm, "hair_back"
        if folder in {"hair_front", "front"}:
            return norm, "hair_front"

    return norm, None


def _classify_filename(norm_stem: str, tokens: set[str]) -> tuple[str, str] | None:
    """Classify an asset strictly from its normalized filename stem and tokens."""
    # 1. Explicit prefixes (highest priority so e.g. bg_pet_cafe or acc_cat_ears never collide)
    if norm_stem.startswith(("pet_acc_", "pet_accessory_")):
        return ("pet_accessory", "pet_accessory")
    if norm_stem.startswith(("back_acc_", "back_accessory_")):
        return ("accessory", "back_accessory")
    if norm_stem.startswith("outerwear_"):
        return ("accessory", "outerwear")
    if norm_stem.startswith(("socks_", "sock_")):
        return ("accessory", "socks")
    if norm_stem.startswith(("my_designs_", "mydesigns_", "custom_design_")):
        return ("my_designs", "dress")
    if norm_stem.startswith(("bg_", "background_", "scene_", "backdrop_")):
        return ("background", "background")
    if norm_stem.startswith(("hair_back_", "hair_front_", "hair_")):
        _, hair_layer = split_hair_variant(norm_stem, [])
        return ("hair", hair_layer or "hair_front")
    if norm_stem.startswith(("girl_face_", "face_", "expr_", "expression_")):
        return ("face", "face")
    if norm_stem.startswith(("girl_body_", "body_", "base_", "doll_")):
        return ("body", "body")
    if norm_stem.startswith(("dress_", "gown_")):
        return ("dress", "dress")
    if norm_stem.startswith(("top_", "shirt_", "blouse_")):
        return ("top", "top")
    if norm_stem.startswith(("bottom_", "skirt_", "pants_", "shorts_", "jeans_")):
        return ("bottom", "bottom")
    if norm_stem.startswith(("shoes_", "shoe_", "boots_", "sneakers_")):
        return ("shoes", "shoes")
    if norm_stem.startswith("pet_"):
        return ("pet", "pet")
    if norm_stem.startswith(("acc_", "accessory_")):
        if tokens & {"wings", "wing", "cape", "capes", "cloak", "cloaks"}:
            return ("accessory", "back_accessory")
        if tokens & {"outerwear", "coat", "coats", "jacket", "jackets", "cardigan", "vest"}:
            return ("accessory", "outerwear")
        if tokens & {"socks", "sock", "tights", "stockings"}:
            return ("accessory", "socks")
        return ("accessory", "accessory")

    # 2. Compound keyword rules
    if "pet" in tokens and bool(
        tokens & {"acc", "accessory", "bow", "crown", "scarf", "collar", "hat", "glasses", "shades"}
    ):
        return ("pet_accessory", "pet_accessory")

    if tokens & {"wings", "wing", "cape", "capes", "cloak", "cloaks"}:
        return ("accessory", "back_accessory")

    if tokens & {"outerwear", "coat", "coats", "jacket", "jackets", "cardigan", "cardigans", "vest", "vests", "poncho", "shawl", "trench"}:
        return ("accessory", "outerwear")

    if tokens & {"socks", "sock", "tights", "stockings", "legwarmers"}:
        return ("accessory", "socks")

    # 3. Standard category keywords
    if tokens & {"hair", "hairstyle", "ponytail", "braid", "braids", "buns", "bangs", "bob", "pigtails"}:
        _, hair_layer = split_hair_variant(norm_stem, [])
        return ("hair", hair_layer or "hair_front")

    if tokens & {"face", "expression", "smile", "wink", "starry", "eyes", "blush"}:
        return ("face", "face")

    if tokens & {"body", "base", "mannequin"}:
        return ("body", "body")

    if tokens & {"dress", "dresses", "gown", "ballgown", "sundress", "romper", "jumpsuit"}:
        return ("dress", "dress")

    if tokens & {"top", "tops", "shirt", "blouse", "tee", "tshirt", "sweater", "hoodie", "bodice", "tank"}:
        return ("top", "top")

    if tokens & {"bottom", "bottoms", "skirt", "pants", "jeans", "shorts", "trousers", "leggings", "tutu"}:
        return ("bottom", "bottom")

    if tokens & {"shoes", "shoe", "boots", "boot", "sneakers", "sneaker", "slippers", "slipper", "heels", "sandals", "flats", "loafers"}:
        return ("shoes", "shoes")

    if tokens & {"background", "backgrounds", "scene", "scenes", "bg", "backdrop", "balcony", "bedroom", "garden", "cafe", "meadow", "castle"}:
        return ("background", "background")

    if tokens & {"pet", "pets", "cat", "cats", "kitten", "kitty", "dog", "dogs", "puppy", "corgi", "bunny", "rabbit"}:
        if tokens & {"ears", "purse", "bag", "hat", "headband", "glasses", "tiara", "bow", "necklace"}:
            return ("accessory", "accessory")
        return ("pet", "pet")

    if tokens & {"accessory", "accessories", "hat", "hats", "tiara", "crown", "glasses", "shades", "bag", "purse", "handbag", "headband", "bow", "ribbon", "necklace", "earrings", "wand", "scarf", "earmuffs"}:
        return ("accessory", "accessory")

    return None


def classify_asset(rel_path: Path) -> tuple[str, str, str] | None:
    """Classify a relative path into (category, layer, base_stem) or None if unrecognized."""
    folder_names = [normalize_token(p) for p in rel_path.parts[:-1]]
    norm_stem = normalize_token(rel_path.stem)
    stem_tokens = set(norm_stem.split("_")) if norm_stem else set()

    # Check folders from innermost to outermost
    for folder in reversed(folder_names):
        if folder in {"pet_accessory", "pet_accessories", "pet_acc", "pet_style", "pet_items"}:
            return ("pet_accessory", "pet_accessory", norm_stem)

        if folder in {"background", "backgrounds", "scene", "scenes", "bg", "bgs", "backdrop", "backdrops"}:
            return ("background", "background", norm_stem)

        if folder in {"pet", "pets", "cat", "cats", "dog", "dogs", "companion", "companions"}:
            if norm_stem.startswith(("pet_acc_", "pet_accessory_")):
                return ("pet_accessory", "pet_accessory", norm_stem)
            return ("pet", "pet", norm_stem)

        if folder in {"hair", "hairs", "hairstyle", "hairstyles", "hair_front", "hair_back"}:
            base, hair_layer = split_hair_variant(norm_stem, folder_names)
            return ("hair", hair_layer or "hair_front", base)

        if folder in {"face", "faces", "expression", "expressions"}:
            return ("face", "face", norm_stem)

        if folder in {"back_accessory", "back_accessories", "back_acc", "wings", "capes"}:
            return ("accessory", "back_accessory", norm_stem)

        if folder in {"outerwear", "coat", "coats", "jacket", "jackets"}:
            return ("accessory", "outerwear", norm_stem)

        if folder in {"socks", "sock", "tights", "stockings"}:
            return ("accessory", "socks", norm_stem)

        if folder in {"dress", "dresses", "gown", "gowns"}:
            return ("dress", "dress", norm_stem)

        if folder in {"top", "tops", "shirt", "shirts", "blouse", "blouses"}:
            return ("top", "top", norm_stem)

        if folder in {"bottom", "bottoms", "skirt", "skirts", "pants", "shorts"}:
            return ("bottom", "bottom", norm_stem)

        if folder in {"shoes", "shoe", "boots", "sneakers", "footwear"}:
            if stem_tokens & {"socks", "sock", "tights", "stockings"}:
                return ("accessory", "socks", norm_stem)
            return ("shoes", "shoes", norm_stem)

        if folder in {"my_designs", "mydesigns"}:
            return ("my_designs", "dress", norm_stem)

        if folder in {"accessory", "accessories", "acc", "extras", "hats", "bags", "glasses", "props"}:
            # Allow sub-layer refinement (back_accessory / outerwear / socks) from filename
            if norm_stem.startswith(("back_acc_", "back_accessory_")) or bool(
                stem_tokens & {"wings", "wing", "cape", "capes", "cloak"}
            ):
                return ("accessory", "back_accessory", norm_stem)
            if norm_stem.startswith("outerwear_") or bool(
                stem_tokens & {"outerwear", "coat", "coats", "jacket", "jackets", "cardigan", "vest"}
            ):
                return ("accessory", "outerwear", norm_stem)
            if norm_stem.startswith(("socks_", "sock_")) or bool(
                stem_tokens & {"socks", "sock", "tights", "stockings"}
            ):
                return ("accessory", "socks", norm_stem)
            return ("accessory", "accessory", norm_stem)

        if folder in {"body", "bodies", "girl", "girls", "base", "bases", "doll", "dolls", "character"}:
            if norm_stem.startswith(("girl_face_", "face_", "expr_", "expression_")) or bool(
                stem_tokens & {"face", "expression", "smile", "wink", "starry"}
            ):
                return ("face", "face", norm_stem)
            return ("body", "body", norm_stem)

        if folder in {"clothes", "clothing", "wardrobe", "outfits"}:
            inferred = _classify_filename(norm_stem, stem_tokens)
            if inferred:
                cat, layer = inferred
                if cat == "hair":
                    base, hair_layer = split_hair_variant(norm_stem, folder_names)
                    return (cat, hair_layer or layer, base)
                return (cat, layer, norm_stem)

    # Fallback: classify purely from filename
    inferred = _classify_filename(norm_stem, stem_tokens)
    if inferred:
        cat, layer = inferred
        if cat == "hair":
            base, hair_layer = split_hair_variant(norm_stem, folder_names)
            return (cat, hair_layer or layer, base)
        return (cat, layer, norm_stem)

    return None


def require_imagemagick() -> tuple[str, str]:
    """Verify ImageMagick `convert` and `identify` are installed and return their paths."""
    convert_bin = shutil.which("convert")
    identify_bin = shutil.which("identify")
    if not convert_bin or not identify_bin:
        raise RuntimeError(
            "ImageMagick (`convert` and `identify`) is required on PATH. "
            "Install it via your system package manager (e.g. `sudo apt install imagemagick`)."
        )
    return convert_bin, identify_bin


def read_png_dimensions(path: Path) -> tuple[int, int] | None:
    with path.open("rb") as fh:
        header = fh.read(24)
    if len(header) < 24 or header[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return struct.unpack(">II", header[16:24])


def read_svg_viewbox(path: Path) -> tuple[float, float, float, float] | None:
    try:
        tree = ET.parse(path)
    except ET.ParseError:
        return None
    root = tree.getroot()
    vb = root.attrib.get("viewBox")
    if not vb:
        return None
    parts = [float(p) for p in re.split(r"[,\s]+", vb.strip()) if p]
    if len(parts) != 4:
        return None
    return parts[0], parts[1], parts[2], parts[3]


def svg_has_css_vars(path: Path) -> bool:
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return False
    return "var(--" in text


def _resolve_svg_var_fallbacks(svg_text: str) -> str:
    """Resolve `var(--token, fallback)` to fallback values for clean ImageMagick thumbnail rendering."""
    pattern = re.compile(r"var\(\s*--[a-zA-Z0-9_-]+\s*,\s*([^)]+)\)")
    prev = None
    out = svg_text
    for _ in range(5):
        if out == prev:
            break
        prev = out
        out = pattern.sub(lambda m: m.group(1).strip(), out)
    return out


def _run_convert(cmd: list[str]) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(
            f"ImageMagick convert failed (exit {proc.returncode}):\n"
            f"  cmd: {' '.join(cmd)}\n"
            f"  stderr: {proc.stderr.strip()}"
        )


def normalize_image(
    src: Path,
    dest: Path,
    target_size: tuple[int, int],
    fit_mode: str = "contain",
    trim: bool = False,
    strip: bool = True,
    rasterize_svg: bool = False,
    warnings: list[str] | None = None,
) -> tuple[Path, bool]:
    """Normalize a single asset to target_size. Returns (actual_dest_path, is_tintable)."""
    convert_bin, _ = require_imagemagick()
    w, h = target_size
    suffix = src.suffix.lower()
    dest.parent.mkdir(parents=True, exist_ok=True)

    # Keep SVG as vector by default unless --rasterize-svg is set
    if suffix == ".svg" and not rasterize_svg:
        svg_dest = dest.with_suffix(".svg")
        vb = read_svg_viewbox(src)
        if vb is None:
            msg = (
                f"SVG '{src.name}' is missing a valid viewBox; expected 0 0 {w} {h}. "
                "Re-run with --rasterize-svg or fix the viewBox before validating."
            )
            if warnings is not None:
                warnings.append(msg)
        elif int(vb[2]) != w or int(vb[3]) != h:
            msg = (
                f"SVG '{src.name}' has viewBox {vb[2]:g}x{vb[3]:g} != expected {w}x{h}. "
                "Re-run with --rasterize-svg or update its viewBox."
            )
            if warnings is not None:
                warnings.append(msg)
        shutil.copy2(src, svg_dest)
        return svg_dest, svg_has_css_vars(svg_dest)

    png_dest = dest.with_suffix(".png")
    temp_svg: Path | None = None
    try:
        cmd: list[str] = [convert_bin, "-background", "none"]
        if suffix == ".svg":
            cmd.extend(["-density", "300"])
            raw_svg = src.read_text(encoding="utf-8", errors="ignore")
            concrete_svg = _resolve_svg_var_fallbacks(raw_svg)
            if concrete_svg != raw_svg:
                tmp = tempfile.NamedTemporaryFile(
                    mode="w", suffix=".svg", encoding="utf-8", delete=False
                )
                tmp.write(concrete_svg)
                tmp.close()
                temp_svg = Path(tmp.name)
                src_arg = str(temp_svg)
            else:
                src_arg = str(src)
        else:
            # Use [0] frame selector to avoid multi-page TIFF / animated GIF producing multiple output files
            src_arg = f"{src}[0]"

        cmd.append(src_arg)

        if trim:
            cmd.extend(["-trim", "+repage"])

        if fit_mode == "contain":
            cmd.extend(["-resize", f"{w}x{h}", "-gravity", "center", "-extent", f"{w}x{h}"])
        elif fit_mode == "cover":
            cmd.extend(["-resize", f"{w}x{h}^", "-gravity", "center", "-extent", f"{w}x{h}"])
        elif fit_mode == "pad":
            cmd.extend(["-resize", f"{w}x{h}>", "-gravity", "center", "-extent", f"{w}x{h}"])
        elif fit_mode == "bottom":
            cmd.extend(["-resize", f"{w}x{h}", "-gravity", "south", "-extent", f"{w}x{h}"])
        else:
            raise ValueError(f"Unsupported fit mode '{fit_mode}'. Choose from: {', '.join(FIT_MODES)}")

        if strip:
            cmd.append("-strip")

        cmd.append(f"PNG32:{png_dest}")

        try:
            _run_convert(cmd)
        except RuntimeError:
            if trim:
                # Retry without -trim in case input was completely blank/transparent
                fallback_cmd = [tok for tok in cmd if tok not in {"-trim", "+repage"}]
                _run_convert(fallback_cmd)
            else:
                raise
    finally:
        if temp_svg is not None:
            temp_svg.unlink(missing_ok=True)

    return png_dest, False


def generate_thumbnail(
    sprite_paths: list[Path],
    thumb_dest: Path,
    is_background: bool = False,
    strip: bool = True,
) -> Path:
    """Create a 256x256 PNG thumbnail (trimmed & padded for sprites, cover-cropped for backgrounds)."""
    convert_bin, _ = require_imagemagick()
    thumb_dest.parent.mkdir(parents=True, exist_ok=True)
    tw, th = THUMB_SIZE
    iw, ih = THUMB_INNER_SIZE

    temp_files: list[Path] = []
    resolved_inputs: list[str] = []
    try:
        for sp in sprite_paths:
            if sp.suffix.lower() == ".svg":
                # Resolve CSS var(--token, fallback) into a temporary SVG so IM renders real colors
                raw = sp.read_text(encoding="utf-8", errors="ignore")
                concrete = _resolve_svg_var_fallbacks(raw)
                tmp = tempfile.NamedTemporaryFile(
                    mode="w", suffix=".svg", encoding="utf-8", delete=False
                )
                tmp.write(concrete)
                tmp.close()
                tmp_path = Path(tmp.name)
                temp_files.append(tmp_path)
                resolved_inputs.append(str(tmp_path))
            else:
                resolved_inputs.append(f"{sp}[0]")

        cmd: list[str] = [convert_bin, "-background", "none"]
        if len(resolved_inputs) == 1:
            cmd.append(resolved_inputs[0])
        else:
            # Composite layers in order (e.g. hair_back under hair_front)
            cmd.append(resolved_inputs[0])
            for extra in resolved_inputs[1:]:
                cmd.extend([extra, "-composite"])

        if is_background:
            cmd.extend(["-resize", f"{tw}x{th}^", "-gravity", "center", "-extent", f"{tw}x{th}"])
        else:
            cmd.extend(
                [
                    "-trim",
                    "+repage",
                    "-resize",
                    f"{iw}x{ih}",
                    "-gravity",
                    "center",
                    "-extent",
                    f"{tw}x{th}",
                ]
            )

        if strip:
            cmd.append("-strip")
        cmd.append(f"PNG32:{thumb_dest}")

        try:
            _run_convert(cmd)
        except RuntimeError:
            # Fallback without -trim if sprite is fully transparent
            fallback_cmd = [tok for tok in cmd if tok not in {"-trim", "+repage"}]
            _run_convert(fallback_cmd)
    finally:
        for tmp_path in temp_files:
            tmp_path.unlink(missing_ok=True)

    return thumb_dest


def build_default_equipped(items: list[dict]) -> dict[str, str | None]:
    """Select sensible defaultOutfit.equipped IDs strictly from the available items."""
    first_by_cat: dict[str, str] = {}
    for item in items:
        cat = item.get("category")
        if cat and cat not in first_by_cat:
            first_by_cat[cat] = item["id"]

    has_dress = "dress" in first_by_cat
    return {
        "body": first_by_cat.get("body"),
        "face": first_by_cat.get("face"),
        "hair": first_by_cat.get("hair"),
        "dress": first_by_cat.get("dress") if has_dress else None,
        "top": None if has_dress else first_by_cat.get("top"),
        "bottom": None if has_dress else first_by_cat.get("bottom"),
        "shoes": first_by_cat.get("shoes"),
        "pet": first_by_cat.get("pet"),
        "pet_accessory": None,
        "background": first_by_cat.get("background"),
        "my_designs": None,
    }


def scaffold_catalog(pack_id: str, pack_name: str, items: list[dict]) -> dict:
    return {
        "packId": pack_id,
        "name": pack_name,
        "version": "1.0.0",
        "canvas": {"width": CANVAS_SIZE[0], "height": CANVAS_SIZE[1]},
        "petCanvas": {"width": PET_CANVAS_SIZE[0], "height": PET_CANVAS_SIZE[1]},
        "layers": list(LAYERS),
        "palettes": copy.deepcopy(PALETTES),
        "categories": copy.deepcopy(CATEGORIES),
        "defaultOutfit": {
            "equipped": build_default_equipped(items),
            "multiEquipped": {"accessory": []},
            "colors": dict(DEFAULT_COLORS),
            "petPosition": dict(DEFAULT_PET_POSITION),
        },
        "items": items,
    }


def discover_assets(input_dir: Path) -> tuple[list[AssetSource], list[tuple[str, str]]]:
    """Walk input_dir deterministically, classifying valid assets and logging skipped files."""
    if not input_dir.exists() or not input_dir.is_dir():
        raise FileNotFoundError(f"Input directory does not exist: {input_dir}")

    assets: list[AssetSource] = []
    skipped: list[tuple[str, str]] = []

    for path in sorted(input_dir.rglob("*")):
        if not path.is_file():
            continue
        rel_path = path.relative_to(input_dir)
        skip_reason = should_skip_path(rel_path)
        if skip_reason:
            skipped.append((str(rel_path), skip_reason))
            continue

        classified = classify_asset(rel_path)
        if classified is None:
            skipped.append((str(rel_path), "could not infer category/layer from folder or filename"))
            continue

        cat, layer, base_stem = classified
        assets.append(
            AssetSource(
                path=path,
                rel_path=rel_path,
                category=cat,
                layer=layer,
                base_stem=base_stem,
            )
        )

    return assets, skipped


def group_assets_into_items(assets: list[AssetSource]) -> list[tuple[str, str, dict[str, AssetSource]]]:
    """Group classified assets into item records, pairing split hair_back + hair_front files."""
    grouped: list[tuple[str, str, dict[str, AssetSource]]] = []
    hair_groups: dict[str, int] = {}

    for asset in assets:
        if asset.category == "hair":
            key = asset.base_stem
            if key in hair_groups:
                idx = hair_groups[key]
                existing_layers = grouped[idx][2]
                if asset.layer not in existing_layers:
                    existing_layers[asset.layer] = asset
                    continue
                # Duplicate layer with same hair stem -> emit as separate item
            hair_groups[key] = len(grouped)
            grouped.append(("hair", key, {asset.layer: asset}))
        else:
            grouped.append((asset.category, asset.base_stem, {asset.layer: asset}))

    return grouped


def ingest_pack(
    input_dir: Path,
    pack_id: str,
    pack_name: str | None = None,
    out_dir: Path | None = None,
    merge_into: Path | None = None,
    overwrite_items: bool = False,
    fit: str = "contain",
    bg_fit: str = "cover",
    trim: bool = False,
    strip: bool = True,
    rasterize_svg: bool = False,
    generate_thumbs: bool = True,
    dry_run: bool = False,
) -> IngestReport:
    """Ingest external assets into a new or existing AmyStyle pack."""
    if fit not in FIT_MODES:
        raise ValueError(f"Invalid --fit '{fit}'. Choose from: {', '.join(FIT_MODES)}")
    if bg_fit not in FIT_MODES:
        raise ValueError(f"Invalid --bg-fit '{bg_fit}'. Choose from: {', '.join(FIT_MODES)}")

    existing_catalog: dict | None = None
    if merge_into is not None:
        if not merge_into.exists():
            raise FileNotFoundError(f"--merge-into catalog not found: {merge_into}")
        existing_catalog = json.loads(merge_into.read_text(encoding="utf-8"))
        pack_id = existing_catalog.get("packId", pack_id)
        if out_dir is None:
            out_dir = merge_into.parent

    safe_pack_id = re.sub(r"[^a-zA-Z0-9_-]+", "-", pack_id.strip().lower()).strip("-")
    if not safe_pack_id:
        raise ValueError(f"Invalid pack_id '{pack_id}'")

    resolved_pack_name = pack_name or " ".join(
        w.capitalize() for w in re.split(r"[-_]+", safe_pack_id) if w
    )
    resolved_out_dir = out_dir if out_dir is not None else (ROOT / "assets" / "packs" / safe_pack_id)
    catalog_path = merge_into if merge_into is not None else (resolved_out_dir / "catalog.json")

    assets, skipped = discover_assets(input_dir)
    grouped = group_assets_into_items(assets)

    report = IngestReport(
        pack_id=safe_pack_id,
        out_dir=resolved_out_dir,
        catalog_path=catalog_path,
        skipped=skipped,
        dry_run=dry_run,
    )

    if not dry_run:
        require_imagemagick()

    existing_by_id: dict[str, dict] = {}
    if existing_catalog is not None:
        for item in existing_catalog.get("items", []):
            if isinstance(item, dict) and isinstance(item.get("id"), str):
                existing_by_id[item["id"]] = item

    used_new_ids: set[str] = set()
    ingested_items: list[dict] = []

    for category, base_stem, layer_map in grouped:
        base_id = make_item_id(base_stem, category)
        item_id = base_id
        suffix_num = 2
        while item_id in used_new_ids:
            item_id = f"{base_id}_{suffix_num}"
            suffix_num += 1
        used_new_ids.add(item_id)

        # When merging without --overwrite-items, keep existing item untouched
        if existing_catalog is not None and item_id in existing_by_id and not overwrite_items:
            report.items_preserved.append(item_id)
            continue

        subdir = CATEGORY_SUBDIR.get(category, category)
        ordered_layers = [
            layer_name
            for layer_name in LAYERS
            if layer_name in layer_map
        ] + [
            layer_name
            for layer_name in layer_map
            if layer_name not in LAYERS
        ]

        out_layers: dict[str, str] = {}
        written_sprite_paths: list[Path] = []
        any_tintable = False

        for layer_name in ordered_layers:
            src_asset = layer_map[layer_name]
            target_size = PET_CANVAS_SIZE if layer_name in PET_LAYERS else CANVAS_SIZE
            layer_fit = bg_fit if layer_name == "background" else fit

            # Build clean output filename inside sprites/<subdir>/
            if category == "hair" and len(ordered_layers) > 1:
                role = "back" if layer_name == "hair_back" else "front"
                out_stem = f"{base_stem}_{role}"
            elif category == "hair" and layer_name == "hair_back":
                out_stem = f"{base_stem}_back"
            else:
                out_stem = base_stem

            ext = ".svg" if (src_asset.path.suffix.lower() == ".svg" and not rasterize_svg) else ".png"
            dest_abs = resolved_out_dir / "sprites" / subdir / f"{out_stem}{ext}"

            if dry_run:
                rel_sprite = f"sprites/{subdir}/{out_stem}{ext}"
                out_layers[layer_name] = rel_sprite
                if ext == ".svg" and svg_has_css_vars(src_asset.path):
                    any_tintable = True
            else:
                actual_path, is_tintable = normalize_image(
                    src=src_asset.path,
                    dest=dest_abs,
                    target_size=target_size,
                    fit_mode=layer_fit,
                    trim=trim,
                    strip=strip,
                    rasterize_svg=rasterize_svg,
                    warnings=report.warnings,
                )
                rel_sprite = actual_path.relative_to(resolved_out_dir).as_posix()
                out_layers[layer_name] = rel_sprite
                written_sprite_paths.append(actual_path)
                if is_tintable:
                    any_tintable = True

        item_def: dict = {
            "id": item_id,
            "category": category,
            "name": humanize_name(base_stem, category),
            "layers": out_layers,
            "tintable": any_tintable,
            "offset": {"x": 0, "y": 0, "scale": 1},
        }
        if any_tintable and category in CATEGORY_COLOR_KEY:
            item_def["colorKey"] = CATEGORY_COLOR_KEY[category]

        if generate_thumbs:
            thumb_rel = f"sprites/thumbs/{item_id}.png"
            if not dry_run and written_sprite_paths:
                generate_thumbnail(
                    sprite_paths=written_sprite_paths,
                    thumb_dest=resolved_out_dir / thumb_rel,
                    is_background=(category == "background"),
                    strip=strip,
                )
            item_def["thumbnail"] = thumb_rel

        if existing_catalog is not None and item_id in existing_by_id:
            report.items_updated.append(item_def)
        else:
            report.items_added.append(item_def)
        ingested_items.append(item_def)

    # Assemble final catalog
    if existing_catalog is not None:
        final_catalog = copy.deepcopy(existing_catalog)
        updated_map = {item["id"]: item for item in report.items_updated}
        merged_items: list[dict] = []
        for item in final_catalog.get("items", []):
            iid = item.get("id")
            if iid in updated_map:
                merged_items.append(updated_map[iid])
            else:
                merged_items.append(item)
        merged_items.extend(report.items_added)
        final_catalog["items"] = merged_items

        # Fill any missing required defaults without clobbering existing equipped values
        default_eq = final_catalog.setdefault("defaultOutfit", {}).setdefault("equipped", {})
        fallback_eq = build_default_equipped(merged_items)
        for req_cat in ("body", "face"):
            if not default_eq.get(req_cat) and fallback_eq.get(req_cat):
                default_eq[req_cat] = fallback_eq[req_cat]
    else:
        final_catalog = scaffold_catalog(safe_pack_id, resolved_pack_name, ingested_items)

    if not dry_run:
        catalog_path.parent.mkdir(parents=True, exist_ok=True)
        catalog_path.write_text(
            json.dumps(final_catalog, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

    return report


def run_self_test() -> int:
    """Self-contained end-to-end test in a temporary directory (zero repo mutations)."""
    convert_bin, _ = require_imagemagick()
    sys.path.insert(0, str(ROOT / "tools"))
    import validate_pack  # noqa: E402

    print("Running ingest_pack self-test in temporary directory...")

    with tempfile.TemporaryDirectory(prefix="amystyle_ingest_selftest_") as tmp:
        tmp_root = Path(tmp)
        raw_dir = tmp_root / "raw_pack"
        out_dir = tmp_root / "assets" / "packs" / "demo-pack"

        def make_sprite(rel: str, size: str, draw: str, bg: str = "none", base_dir: Path = raw_dir) -> None:
            dest = base_dir / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            fmt = "JPEG" if dest.suffix.lower() in {".jpg", ".jpeg"} else "PNG32"
            cmd = [
                convert_bin,
                "-size",
                size,
                f"xc:{bg}",
                "-fill",
                "#e85d9f",
                "-draw",
                draw,
                f"{fmt}:{dest}",
            ]
            _run_convert(cmd)

        # Synthesize realistic external pack folder
        make_sprite("body/classic_girl.png", "600x900", "roundrectangle 200,80 400,820 40,40")
        make_sprite("faces/happy_smile.png", "500x500", "circle 250,250 250,150")
        make_sprite("hair/wavy_back.png", "600x800", "ellipse 300,320 180,260 0,360")
        make_sprite("hair/wavy_front.png", "600x800", "circle 300,200 300,80")
        make_sprite("dresses/star_gown.png", "700x1000", "polygon 350,200 580,900 120,900")
        make_sprite("shoes/ruby_slippers.png", "400x300", "roundrectangle 40,120 360,260 20,20")
        make_sprite("accessories/fairy_wings.png", "800x600", "ellipse 200,300 160,220 0,360")
        make_sprite("pets/fluffy_cat.png", "300x300", "circle 150,160 150,60")
        make_sprite("pet_accessories/pink_bow.png", "200x200", "polygon 20,60 180,140 180,60 20,140")
        make_sprite(
            "backgrounds/sunny_meadow.jpg",
            "1600x900",
            "rectangle 0,550 1600,900",
            bg="#87ceeb",
        )

        # Add junk files that must be skipped cleanly
        (raw_dir / ".DS_Store").write_bytes(b"junk")
        (raw_dir / "README.txt").write_text("License info", encoding="utf-8")
        make_sprite("preview.png", "400x400", "rectangle 0,0 400,400", bg="#ffffff")

        report = ingest_pack(
            input_dir=raw_dir,
            pack_id="demo-pack",
            pack_name="Demo Pack",
            out_dir=out_dir,
        )

        assert len(report.items_added) == 9, f"Expected 9 items (paired hair), got {len(report.items_added)}"
        assert len(report.skipped) == 3, f"Expected 3 skipped junk files, got {report.skipped}"

        catalog_path = out_dir / "catalog.json"
        catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
        items_by_id = {it["id"]: it for it in catalog["items"]}

        # Verify split hair pairing
        assert "hair_wavy" in items_by_id, f"Missing paired hair_wavy in {list(items_by_id)}"
        assert set(items_by_id["hair_wavy"]["layers"].keys()) == {"hair_back", "hair_front"}

        # Verify fairy wings classified to back_accessory
        assert "acc_fairy_wings" in items_by_id
        assert items_by_id["acc_fairy_wings"]["category"] == "accessory"
        assert "back_accessory" in items_by_id["acc_fairy_wings"]["layers"]

        # Verify exact dimensions for all sprites & thumbnails
        for item in catalog["items"]:
            for layer_name, rel_sprite in item["layers"].items():
                expected = PET_CANVAS_SIZE if layer_name in PET_LAYERS else CANVAS_SIZE
                dims = read_png_dimensions(out_dir / rel_sprite)
                assert dims == expected, f"{rel_sprite}: {dims} != {expected}"
            thumb = item.get("thumbnail")
            assert thumb and (out_dir / thumb).exists(), f"Missing thumbnail for {item['id']}"
            assert read_png_dimensions(out_dir / thumb) == THUMB_SIZE

        # Validate with validate_pack.validate_catalog
        orig_root = validate_pack.ROOT
        try:
            validate_pack.ROOT = tmp_root
            errors: list[str] = []
            validate_pack.validate_catalog(catalog_path, False, errors)
            assert not errors, f"validate_catalog failed: {errors}"
        finally:
            validate_pack.ROOT = orig_root

        # Test --merge-into preserving custom hand-tuned offsets
        custom_offset = {"x": 14, "y": -22, "scale": 1.08}
        items_by_id["dress_star_gown"]["offset"] = custom_offset
        catalog_path.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")

        extra_dir = tmp_root / "extra_batch"
        make_sprite("dresses/star_gown.png", "700x1000", "rectangle 200,200 500,800", base_dir=extra_dir)
        make_sprite("tops/pastel_blouse.png", "500x500", "rectangle 100,100 400,400", base_dir=extra_dir)
        merge_report = ingest_pack(
            input_dir=extra_dir,
            pack_id="demo-pack",
            merge_into=catalog_path,
        )

        assert "dress_star_gown" in merge_report.items_preserved
        assert any(it["id"] == "top_pastel_blouse" for it in merge_report.items_added)

        merged_catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
        merged_by_id = {it["id"]: it for it in merged_catalog["items"]}
        assert merged_by_id["dress_star_gown"]["offset"] == custom_offset
        assert "top_pastel_blouse" in merged_by_id

        orig_root = validate_pack.ROOT
        try:
            validate_pack.ROOT = tmp_root
            errors = []
            validate_pack.validate_catalog(catalog_path, False, errors)
            assert not errors, f"Merged validate_catalog failed: {errors}"
        finally:
            validate_pack.ROOT = orig_root

    print("OK: ingest_pack self-test passed (dimensions, split hair, thumbs, validate_pack, merge-into).")
    return 0


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Batch-ingest external paper-doll artwork into a valid AmyStyle asset pack."
    )
    parser.add_argument(
        "input_dir",
        nargs="?",
        type=Path,
        help="Folder containing external asset images (organized by subfolder or filename prefix).",
    )
    parser.add_argument(
        "--pack-id",
        default=None,
        help="Target pack slug (e.g. 'royal-garden'). Defaults to input folder name.",
    )
    parser.add_argument(
        "--pack-name",
        default=None,
        help="Human-friendly pack name for catalog.json (defaults to title-cased pack-id).",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=None,
        help="Output pack directory (defaults to assets/packs/<pack-id>, or catalog parent with --merge-into).",
    )
    parser.add_argument(
        "--merge-into",
        type=Path,
        default=None,
        help="Path to an existing catalog.json to append newly ingested items into.",
    )
    parser.add_argument(
        "--overwrite-items",
        action="store_true",
        help="When using --merge-into, overwrite existing items with matching IDs instead of preserving them.",
    )
    parser.add_argument(
        "--fit",
        choices=FIT_MODES,
        default="contain",
        help="Fit mode for character/wardrobe/pet sprites (default: contain).",
    )
    parser.add_argument(
        "--bg-fit",
        choices=FIT_MODES,
        default="cover",
        help="Fit mode for background scenes (default: cover).",
    )
    parser.add_argument(
        "--trim",
        action="store_true",
        help="Trim transparent margins before resizing/fitting.",
    )
    parser.add_argument(
        "--no-strip",
        action="store_true",
        help="Keep image metadata (by default metadata is stripped to reduce pack size).",
    )
    parser.add_argument(
        "--rasterize-svg",
        action="store_true",
        help="Rasterize input SVG files to target PNG dimensions instead of keeping them as vectors.",
    )
    parser.add_argument(
        "--no-thumbs",
        action="store_true",
        help="Skip generating 256x256 PNG thumbnails in sprites/thumbs/.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview classification and planned outputs without writing any files.",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Run a self-contained end-to-end test in a temporary directory and exit.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.self_test:
        try:
            return run_self_test()
        except Exception as exc:
            print(f"SELF-TEST FAILED: {exc}", file=sys.stderr)
            return 1

    if args.input_dir is None:
        parser.error("input_dir is required unless --self-test is passed.")

    pack_id = args.pack_id or normalize_token(args.input_dir.resolve().name).replace("_", "-")
    try:
        report = ingest_pack(
            input_dir=args.input_dir,
            pack_id=pack_id,
            pack_name=args.pack_name,
            out_dir=args.out_dir,
            merge_into=args.merge_into,
            overwrite_items=args.overwrite_items,
            fit=args.fit,
            bg_fit=args.bg_fit,
            trim=args.trim,
            strip=not args.no_strip,
            rasterize_svg=args.rasterize_svg,
            generate_thumbs=not args.no_thumbs,
            dry_run=args.dry_run,
        )
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    prefix = "[DRY RUN] " if report.dry_run else ""
    print(f"{prefix}Pack '{report.pack_id}' -> {report.out_dir}")
    print(
        f"  Added: {len(report.items_added)} | Updated: {len(report.items_updated)} | "
        f"Preserved: {len(report.items_preserved)} | Skipped: {len(report.skipped)}"
    )
    for item in report.items_added:
        layers_str = ", ".join(f"{k}={v}" for k, v in item["layers"].items())
        print(f"  + {item['id']} ({item['category']}): {layers_str}")
    for item in report.items_updated:
        layers_str = ", ".join(f"{k}={v}" for k, v in item["layers"].items())
        print(f"  ~ {item['id']} ({item['category']}): {layers_str}")
    for iid in report.items_preserved:
        print(f"  = {iid} (preserved existing item)")
    for rel, reason in report.skipped:
        print(f"  - skipped {rel}: {reason}")
    for warn in report.warnings:
        print(f"  ! WARNING: {warn}", file=sys.stderr)

    if not report.dry_run:
        print(f"Wrote catalog: {report.catalog_path}")
        print("Next step: run `python3 tools/validate_pack.py` and fine-tune offsets in tools/studio.html.")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
