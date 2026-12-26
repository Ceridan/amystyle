#!/usr/bin/env python3
"""Validate AmyStyle asset packs, sprite files, and relative-path portability."""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKS_DIR = ROOT / "assets" / "packs"

PET_LAYERS = {"pet", "pet_accessory"}
REQUIRED_CATALOG_KEYS = {
    "packId",
    "name",
    "canvas",
    "petCanvas",
    "layers",
    "palettes",
    "categories",
    "defaultOutfit",
    "items",
}
REQUIRED_THEME_KEYS = {
    "themeId",
    "name",
    "icon",
    "items",
}
MM_DD_RE = re.compile(r"^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")


def read_png_dimensions(path: Path) -> tuple[int, int] | None:
    with path.open("rb") as fh:
        header = fh.read(24)
    if len(header) < 24 or header[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    width, height = struct.unpack(">II", header[16:24])
    return width, height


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


def validate_sprite(
    sprite_path: Path,
    layer: str,
    canvas: dict,
    pet_canvas: dict,
    label: str,
    errors: list[str],
) -> None:
    if not sprite_path.exists():
        errors.append(f"{label}: missing file {sprite_path.relative_to(ROOT)}")
        return

    expected = pet_canvas if layer in PET_LAYERS else canvas
    exp_w, exp_h = int(expected["width"]), int(expected["height"])
    suffix = sprite_path.suffix.lower()

    if suffix == ".svg":
        vb = read_svg_viewbox(sprite_path)
        if vb is None:
            errors.append(f"{label}: invalid XML or missing viewBox in {sprite_path.relative_to(ROOT)}")
        elif int(vb[2]) != exp_w or int(vb[3]) != exp_h:
            errors.append(
                f"{label}: viewBox {vb[2]}x{vb[3]} != expected {exp_w}x{exp_h} in {sprite_path.relative_to(ROOT)}"
            )
    elif suffix == ".png":
        dims = read_png_dimensions(sprite_path)
        if dims is None:
            errors.append(f"{label}: unreadable PNG header in {sprite_path.relative_to(ROOT)}")
        elif dims != (exp_w, exp_h):
            errors.append(
                f"{label}: PNG size {dims[0]}x{dims[1]} != expected {exp_w}x{exp_h} in {sprite_path.relative_to(ROOT)}"
            )


def validate_items(
    items: list,
    pack_dir: Path,
    valid_layers: set[str],
    valid_categories: set[str],
    canvas: dict,
    pet_canvas: dict,
    source_name: str,
    errors: list[str],
) -> set[str]:
    seen_ids: set[str] = set()
    for idx, item in enumerate(items):
        label = f"{source_name}:item[{idx}]"
        if not isinstance(item, dict):
            errors.append(f"{label}: item must be an object")
            continue
        item_id = item.get("id")
        if not item_id or not isinstance(item_id, str):
            errors.append(f"{label}: missing string 'id'")
            continue
        label = f"{source_name}:{item_id}"
        if item_id in seen_ids:
            errors.append(f"{label}: duplicate item id")
        seen_ids.add(item_id)

        cat = item.get("category")
        if cat not in valid_categories:
            errors.append(f"{label}: unknown category '{cat}'")

        layers = item.get("layers")
        if not isinstance(layers, dict) or not layers:
            errors.append(f"{label}: 'layers' must be a non-empty object")
            continue
        for layer_name, rel_path in layers.items():
            if layer_name not in valid_layers:
                errors.append(f"{label}: unknown layer '{layer_name}'")
            if not isinstance(rel_path, str) or rel_path.startswith("/"):
                errors.append(f"{label}: layer '{layer_name}' path must be relative (got '{rel_path}')")
                continue
            validate_sprite(pack_dir / rel_path, layer_name, canvas, pet_canvas, label, errors)

        thumb = item.get("thumbnail")
        if thumb is not None:
            if not isinstance(thumb, str) or thumb.startswith("/"):
                errors.append(f"{label}: thumbnail path must be relative")
            elif not (pack_dir / thumb).exists():
                errors.append(f"{label}: missing thumbnail {(pack_dir / thumb).relative_to(ROOT)}")

    return seen_ids


def validate_catalog(catalog_path: Path, check_fragments: bool, errors: list[str]) -> dict | None:
    pack_dir = catalog_path.parent
    rel_catalog = catalog_path.relative_to(ROOT)
    try:
        data = json.loads(catalog_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        errors.append(f"{rel_catalog}: invalid JSON ({exc})")
        return None

    missing = REQUIRED_CATALOG_KEYS - set(data.keys())
    if missing:
        errors.append(f"{rel_catalog}: missing top-level keys {sorted(missing)}")
        return None

    valid_layers = set(data["layers"])
    categories = data["categories"]
    valid_categories: set[str] = set()
    for cat in categories:
        cid = cat.get("id")
        if not cid:
            errors.append(f"{rel_catalog}: category missing 'id'")
            continue
        if cid in valid_categories:
            errors.append(f"{rel_catalog}: duplicate category '{cid}'")
        valid_categories.add(cid)

    for cat in categories:
        for rep in cat.get("replaces", []):
            if rep not in valid_categories:
                errors.append(f"{rel_catalog}: category '{cat['id']}' replaces unknown category '{rep}'")

    canvas = data["canvas"]
    pet_canvas = data["petCanvas"]
    item_ids = validate_items(
        data["items"],
        pack_dir,
        valid_layers,
        valid_categories,
        canvas,
        pet_canvas,
        str(rel_catalog),
        errors,
    )

    default_equipped = data["defaultOutfit"].get("equipped", {})
    for cat_id, item_id in default_equipped.items():
        if cat_id not in valid_categories:
            errors.append(f"{rel_catalog}: defaultOutfit.equipped references unknown category '{cat_id}'")
        if item_id is not None and item_id not in item_ids:
            errors.append(f"{rel_catalog}: defaultOutfit.equipped['{cat_id}'] references missing item '{item_id}'")

    if check_fragments:
        frag_dir = pack_dir / "fragments"
        if frag_dir.exists():
            for frag_path in sorted(frag_dir.glob("*.json")):
                try:
                    frag = json.loads(frag_path.read_text(encoding="utf-8"))
                except json.JSONDecodeError as exc:
                    errors.append(f"{frag_path.relative_to(ROOT)}: invalid JSON ({exc})")
                    continue
                validate_items(
                    frag.get("items", []),
                    pack_dir,
                    valid_layers,
                    valid_categories,
                    canvas,
                    pet_canvas,
                    str(frag_path.relative_to(ROOT)),
                    errors,
                )

    return {
        "valid_layers": valid_layers,
        "valid_categories": valid_categories,
        "canvas": canvas,
        "pet_canvas": pet_canvas,
        "item_ids": item_ids,
    }


def validate_themes(base_context: dict | None, errors: list[str]) -> None:
    registry_path = PACKS_DIR / "themes.json"
    themes_dir = PACKS_DIR / "themes"
    if not registry_path.exists() and not themes_dir.exists():
        return

    valid_layers = base_context["valid_layers"] if base_context else set()
    valid_categories = base_context["valid_categories"] if base_context else set()
    canvas = base_context["canvas"] if base_context else {"width": 1024, "height": 1536}
    pet_canvas = base_context["pet_canvas"] if base_context else {"width": 420, "height": 420}
    seen_global_ids = set(base_context["item_ids"]) if base_context else set()

    validated_manifests: set[Path] = set()

    def _validate_theme_manifest(manifest_path: Path, expected_id: str | None = None) -> None:
        resolved = manifest_path.resolve()
        if resolved in validated_manifests:
            return
        validated_manifests.add(resolved)
        rel_manifest = manifest_path.relative_to(ROOT)
        try:
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"{rel_manifest}: invalid JSON ({exc})")
            return

        missing = REQUIRED_THEME_KEYS - set(data.keys())
        if missing:
            errors.append(f"{rel_manifest}: missing top-level keys {sorted(missing)}")
            return

        if expected_id and data.get("themeId") != expected_id:
            errors.append(
                f"{rel_manifest}: themeId '{data.get('themeId')}' does not match registry id '{expected_id}'"
            )

        if "stickers" in data:
            if not isinstance(data["stickers"], list) or not all(
                isinstance(s, str) and s.strip() for s in data["stickers"]
            ):
                errors.append(f"{rel_manifest}: 'stickers' must be a list of non-empty strings")

        theme_item_ids = validate_items(
            data["items"],
            manifest_path.parent,
            valid_layers,
            valid_categories,
            canvas,
            pet_canvas,
            str(rel_manifest),
            errors,
        )
        for tid in sorted(theme_item_ids):
            if tid in seen_global_ids:
                errors.append(f"{rel_manifest}: duplicate item id '{tid}' collides with base pack or another theme")
            seen_global_ids.add(tid)

    if registry_path.exists():
        rel_reg = registry_path.relative_to(ROOT)
        try:
            registry = json.loads(registry_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"{rel_reg}: invalid JSON ({exc})")
            registry = None

        if isinstance(registry, dict):
            entries = registry.get("themes")
            if not isinstance(entries, list):
                errors.append(f"{rel_reg}: 'themes' must be an array")
            else:
                seen_theme_ids: set[str] = set()
                for idx, entry in enumerate(entries):
                    label = f"{rel_reg}:themes[{idx}]"
                    if not isinstance(entry, dict):
                        errors.append(f"{label}: entry must be an object")
                        continue
                    tid = entry.get("id")
                    if not isinstance(tid, str) or not tid.strip():
                        errors.append(f"{label}: missing string 'id'")
                        continue
                    if tid in seen_theme_ids:
                        errors.append(f"{label}: duplicate theme id '{tid}'")
                    seen_theme_ids.add(tid)

                    enabled = entry.get("enabled")
                    if not (isinstance(enabled, bool) or enabled == "auto"):
                        errors.append(f"{label}: 'enabled' must be true, false, or 'auto'")

                    schedule = entry.get("schedule")
                    if schedule is not None:
                        if not isinstance(schedule, dict):
                            errors.append(f"{label}: 'schedule' must be an object")
                        else:
                            for bound in ("start", "end"):
                                val = schedule.get(bound)
                                if not isinstance(val, str) or not MM_DD_RE.match(val):
                                    errors.append(
                                        f"{label}: schedule.{bound} must be 'MM-DD' (got '{val}')"
                                    )
                    elif enabled == "auto":
                        errors.append(f"{label}: enabled='auto' requires schedule {{start, end}}")

                    manifest_rel = entry.get("manifest")
                    if not isinstance(manifest_rel, str) or not manifest_rel.strip():
                        errors.append(f"{label}: missing 'manifest' path")
                        continue
                    if manifest_rel.startswith("/"):
                        errors.append(f"{label}: manifest path '{manifest_rel}' must be relative")
                        continue
                    manifest_path = (ROOT / manifest_rel).resolve()
                    if not manifest_path.exists():
                        errors.append(f"{label}: missing theme manifest '{manifest_rel}'")
                        continue
                    _validate_theme_manifest(manifest_path, expected_id=tid)

    if themes_dir.exists():
        for manifest_path in sorted(themes_dir.glob("*/theme.json")):
            _validate_theme_manifest(manifest_path)


def audit_relative_paths(errors: list[str], root: Path = ROOT) -> None:
    index_path = root / "index.html"
    if index_path.exists():
        text = index_path.read_text(encoding="utf-8")
        for match in re.finditer(r'(?:href|src)=["\'](/[^"\']*)["\']', text):
            errors.append(f"index.html: root-anchored path '{match.group(1)}' must be relative './...'")
        if not re.search(r'<meta\s+name=["\']robots["\']\s+content=["\'][^"\']*noindex', text, re.IGNORECASE):
            errors.append("index.html: missing <meta name=\"robots\" content=\"noindex...\"> privacy tag")

    manifest_path = root / "manifest.webmanifest"
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            errors.append(f"manifest.webmanifest: invalid JSON ({exc})")
            return
        for key in ("start_url", "scope"):
            val = manifest.get(key, "")
            if isinstance(val, str) and val.startswith("/"):
                errors.append(f"manifest.webmanifest: '{key}' must be relative (got '{val}')")
        for icon in manifest.get("icons", []):
            src = icon.get("src", "")
            if src.startswith("/"):
                errors.append(f"manifest.webmanifest: icon src '{src}' must be relative")
            else:
                icon_file = (root / src).resolve()
                if not icon_file.exists():
                    errors.append(f"manifest.webmanifest: missing icon file '{src}'")

    sw_path = root / "sw.js"
    if sw_path.exists():
        sw_text = sw_path.read_text(encoding="utf-8")
        app_ver_match = re.search(r"""const\s+APP_VERSION\s*=\s*['"]([^'"]+)['"]\s*;""", sw_text)
        semver_re = re.compile(
            r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
            r"(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
            r"(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$"
        )
        if not app_ver_match:
            errors.append("sw.js: missing SemVer APP_VERSION constant")
        elif not semver_re.match(app_ver_match.group(1)):
            errors.append(
                f"sw.js: APP_VERSION '{app_ver_match.group(1)}' must be valid SemVer (e.g. 0.1.0)"
            )
        else:
            version_js_path = root / "src" / "version.js"
            if version_js_path.exists():
                ver_text = version_js_path.read_text(encoding="utf-8")
                ver_match = re.search(
                    r"""export\s+const\s+APP_VERSION\s*=\s*['"]([^'"]+)['"]\s*;""",
                    ver_text,
                )
                if not ver_match:
                    errors.append("src/version.js: missing exported APP_VERSION constant")
                elif ver_match.group(1) != app_ver_match.group(1):
                    errors.append(
                        f"src/version.js: APP_VERSION '{ver_match.group(1)}' does not match sw.js '{app_ver_match.group(1)}'"
                    )
        if not re.search(r"""const\s+CACHE_VERSION\s*=""", sw_text):
            errors.append("sw.js: missing CACHE_VERSION constant")
        for match in re.finditer(
            r'["\'](/(?:assets|src|sw\.js|index\.html|manifest\.webmanifest)[^"\']*)["\']',
            sw_text,
        ):
            errors.append(f"sw.js: root-anchored path '{match.group(1)}' must be relative './...'")

        core_match = re.search(r"const\s+CORE_ASSETS\s*=\s*\[(.*?)\];", sw_text, re.DOTALL)
        if core_match:
            for entry in re.findall(r"""['"]([^'"]+)['"]""", core_match.group(1)):
                if entry.startswith("/"):
                    errors.append(f"sw.js: CORE_ASSETS entry '{entry}' must be relative './...'")
                elif entry != "./":
                    asset_file = (root / entry).resolve()
                    if not asset_file.exists():
                        errors.append(f"sw.js: CORE_ASSETS entry '{entry}' does not exist")

    src_dir = root / "src"
    if src_dir.exists():
        root_asset_re = re.compile(
            r"""['"](/(?:assets|src|sw\.js|index\.html|manifest\.webmanifest)[^'"]*)['"]"""
        )
        css_url_re = re.compile(r"""url\(\s*['"]?(/[^'")\s]+)['"]?\s*\)""")
        for file_path in sorted(src_dir.rglob("*")):
            if not file_path.is_file():
                continue
            rel = file_path.relative_to(root)
            if file_path.suffix == ".js":
                content = file_path.read_text(encoding="utf-8")
                for match in root_asset_re.finditer(content):
                    errors.append(f"{rel}: root-anchored path '{match.group(1)}' must be relative './...'")
            elif file_path.suffix == ".css":
                content = file_path.read_text(encoding="utf-8")
                for match in css_url_re.finditer(content):
                    errors.append(f"{rel}: root-anchored CSS url '{match.group(1)}' must be relative './...'")

    nojekyll_path = root / ".nojekyll"
    if not nojekyll_path.exists():
        errors.append("Missing .nojekyll file required for GitHub Pages static serving")

    robots_path = root / "robots.txt"
    if not robots_path.exists():
        errors.append("Missing robots.txt privacy file")
    else:
        robots_text = robots_path.read_text(encoding="utf-8")
        if "Disallow: /" not in robots_text:
            errors.append("robots.txt: expected 'Disallow: /' rule")


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate AmyStyle asset packs and PWA paths.")
    parser.add_argument("--fragments", action="store_true", help="Also validate pack fragments/*.json")
    args = parser.parse_args()

    errors: list[str] = []
    base_context: dict | None = None
    if not PACKS_DIR.exists():
        errors.append("assets/packs directory does not exist")
    else:
        catalogs = sorted(PACKS_DIR.glob("*/catalog.json"))
        if not catalogs:
            errors.append("No catalog.json found under assets/packs/*/")
        for catalog in catalogs:
            ctx = validate_catalog(catalog, args.fragments, errors)
            if base_context is None and ctx is not None:
                base_context = ctx
        validate_themes(base_context, errors)

    audit_relative_paths(errors)

    if errors:
        print("VALIDATION FAILED:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print("OK: all packs, sprites, icons, and relative paths validated cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
