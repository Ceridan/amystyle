#!/usr/bin/env python3
"""Unit tests for TOOL-02 external asset pack toolchain (ingest_pack.py & studio.html)."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import ingest_pack  # noqa: E402
import validate_pack  # noqa: E402


def make_test_image(dest: Path, size: str, draw: str, bg: str = "none") -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    convert_bin, _ = ingest_pack.require_imagemagick()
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
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"convert failed: {proc.stderr}")
    return dest


class ClassificationTests(unittest.TestCase):
    def test_folder_and_filename_classification_all_categories(self) -> None:
        cases = [
            (Path("body/classic_girl.png"), ("body", "body", "classic_girl")),
            (Path("girl/base_amy.png"), ("body", "body", "base_amy")),
            (Path("girl/face_smile.png"), ("face", "face", "face_smile")),
            (Path("faces/wink.png"), ("face", "face", "wink")),
            (Path("expressions/starry.png"), ("face", "face", "starry")),
            (Path("hair/wavy_back.png"), ("hair", "hair_back", "wavy")),
            (Path("hair/wavy_front.png"), ("hair", "hair_front", "wavy")),
            (Path("hair/back_ponytail.png"), ("hair", "hair_back", "ponytail")),
            (Path("hair/front_ponytail.png"), ("hair", "hair_front", "ponytail")),
            (Path("hair/cute_bob.png"), ("hair", "hair_front", "cute_bob")),
            (Path("dresses/ballgown.png"), ("dress", "dress", "ballgown")),
            (Path("tops/puff_blouse.png"), ("top", "top", "puff_blouse")),
            (Path("bottoms/pleated_skirt.png"), ("bottom", "bottom", "pleated_skirt")),
            (Path("socks/lace_socks.png"), ("accessory", "socks", "lace_socks")),
            (Path("shoes/star_sneakers.png"), ("shoes", "shoes", "star_sneakers")),
            (Path("outerwear/winter_coat.png"), ("accessory", "outerwear", "winter_coat")),
            (Path("accessories/fairy_wings.png"), ("accessory", "back_accessory", "fairy_wings")),
            (Path("accessories/cape_velvet.png"), ("accessory", "back_accessory", "cape_velvet")),
            (Path("accessories/golden_tiara.png"), ("accessory", "accessory", "golden_tiara")),
            (Path("pets/white_cat.png"), ("pet", "pet", "white_cat")),
            (Path("pet_accessories/satin_bow.png"), ("pet_accessory", "pet_accessory", "satin_bow")),
            (Path("backgrounds/castle_balcony.jpg"), ("background", "background", "castle_balcony")),
            (Path("my_designs/hand_drawn_01.png"), ("my_designs", "dress", "hand_drawn_01")),
            # Flat filename-only classification
            (Path("bg_pet_cafe.png"), ("background", "background", "bg_pet_cafe")),
            (Path("acc_cat_purse.png"), ("accessory", "accessory", "acc_cat_purse")),
            (Path("top_cat_tee.png"), ("top", "top", "top_cat_tee")),
            (Path("pet_acc_crown.png"), ("pet_accessory", "pet_accessory", "pet_acc_crown")),
            (Path("socks_striped.png"), ("accessory", "socks", "socks_striped")),
            (Path("jacket_denim.png"), ("accessory", "outerwear", "jacket_denim")),
        ]
        for rel_path, expected in cases:
            with self.subTest(path=str(rel_path)):
                self.assertEqual(ingest_pack.classify_asset(rel_path), expected)

    def test_skips_hidden_junk_and_previews(self) -> None:
        skip_paths = [
            Path(".DS_Store"),
            Path("._dress_pink.png"),
            Path("__MACOSX/dresses/pink.png"),
            Path("README.md"),
            Path("LICENSE.txt"),
            Path("preview.png"),
            Path("pack_collage.jpg"),
            Path("previews/sheet_01.png"),
        ]
        for rel_path in skip_paths:
            with self.subTest(path=str(rel_path)):
                self.assertIsNotNone(ingest_pack.should_skip_path(rel_path))

        self.assertIsNone(ingest_pack.should_skip_path(Path("dresses/rose_gown.png")))


class IngestPipelineTests(unittest.TestCase):
    def test_split_hair_pairing_and_single_hair(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "raw"
            out = root / "pack"
            make_test_image(raw / "hair" / "wavy_back.png", "400x600", "ellipse 200,300 120,200 0,360")
            make_test_image(raw / "hair" / "wavy_front.png", "400x600", "circle 200,150 200,80")
            make_test_image(raw / "hair" / "back_ponytail.png", "400x600", "rectangle 120,100 280,500")
            make_test_image(raw / "hair" / "front_ponytail.png", "400x600", "circle 200,140 200,70")
            make_test_image(raw / "hair" / "short_bob.png", "400x600", "circle 200,200 200,110")

            report = ingest_pack.ingest_pack(raw, pack_id="hair-test", out_dir=out)
            self.assertEqual(len(report.items_added), 3)

            catalog = json.loads((out / "catalog.json").read_text(encoding="utf-8"))
            by_id = {it["id"]: it for it in catalog["items"]}

            self.assertEqual(set(by_id["hair_wavy"]["layers"].keys()), {"hair_back", "hair_front"})
            self.assertEqual(set(by_id["hair_ponytail"]["layers"].keys()), {"hair_back", "hair_front"})
            self.assertEqual(set(by_id["hair_short_bob"]["layers"].keys()), {"hair_front"})

            for it in catalog["items"]:
                thumb = out / it["thumbnail"]
                self.assertTrue(thumb.exists())
                self.assertEqual(ingest_pack.read_png_dimensions(thumb), (256, 256))

    def test_normalization_dimensions_fit_modes_and_validate_pack(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            raw = tmp_root / "raw"
            out = tmp_root / "assets" / "packs" / "norm-pack"

            make_test_image(raw / "body" / "girl_base.png", "500x750", "roundrectangle 150,50 350,700 30,30")
            make_test_image(raw / "faces" / "smile.png", "300x300", "circle 150,150 150,80")
            make_test_image(raw / "dresses" / "floral.png", "600x900", "polygon 300,100 500,850 100,850")
            make_test_image(raw / "pets" / "kitty.png", "250x250", "circle 125,125 125,50")
            make_test_image(raw / "pet_accessories" / "bow.png", "180x120", "rectangle 20,20 160,100")
            make_test_image(
                raw / "backgrounds" / "garden.jpg",
                "1920x1080",
                "rectangle 0,600 1920,1080",
                bg="#9be7ff",
            )

            ingest_pack.ingest_pack(raw, pack_id="norm-pack", out_dir=out, trim=True, fit="bottom")
            catalog_path = out / "catalog.json"
            catalog = json.loads(catalog_path.read_text(encoding="utf-8"))

            for item in catalog["items"]:
                for layer_name, rel_sprite in item["layers"].items():
                    expected = (420, 420) if layer_name in {"pet", "pet_accessory"} else (1024, 1536)
                    self.assertEqual(
                        ingest_pack.read_png_dimensions(out / rel_sprite),
                        expected,
                        f"Wrong dimensions for {rel_sprite}",
                    )

            # Confirm validate_pack.validate_catalog passes with zero errors
            orig_root = validate_pack.ROOT
            try:
                validate_pack.ROOT = tmp_root
                errors: list[str] = []
                validate_pack.validate_catalog(catalog_path, False, errors)
                self.assertEqual(errors, [])
            finally:
                validate_pack.ROOT = orig_root

    def test_no_thumbs_option(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "raw"
            out = root / "pack"
            make_test_image(raw / "dresses" / "simple.png", "400x600", "rectangle 100,100 300,500")

            ingest_pack.ingest_pack(raw, pack_id="no-thumbs", out_dir=out, generate_thumbs=False)
            catalog = json.loads((out / "catalog.json").read_text(encoding="utf-8"))
            self.assertNotIn("thumbnail", catalog["items"][0])
            self.assertFalse((out / "sprites" / "thumbs").exists())

    def test_svg_preserve_and_rasterize_svg(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "raw"
            raw_dress = raw / "dresses" / "vector_gown.svg"
            raw_dress.parent.mkdir(parents=True, exist_ok=True)
            raw_dress.write_text(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1536">'
                '<rect x="300" y="500" width="424" height="700" fill="var(--item-primary, #eb6ca8)"/>'
                "</svg>\n",
                encoding="utf-8",
            )

            # Default keeps vector SVG and detects tintable CSS variables
            out_vec = root / "pack_vec"
            ingest_pack.ingest_pack(raw, pack_id="vec-pack", out_dir=out_vec, rasterize_svg=False)
            cat_vec = json.loads((out_vec / "catalog.json").read_text(encoding="utf-8"))
            item_vec = cat_vec["items"][0]
            self.assertTrue(item_vec["layers"]["dress"].endswith(".svg"))
            self.assertTrue(item_vec["tintable"])
            self.assertEqual(item_vec["colorKey"], "dress")

            # --rasterize-svg converts SVG to 1024x1536 PNG
            out_png = root / "pack_png"
            ingest_pack.ingest_pack(raw, pack_id="png-pack", out_dir=out_png, rasterize_svg=True)
            cat_png = json.loads((out_png / "catalog.json").read_text(encoding="utf-8"))
            item_png = cat_png["items"][0]
            self.assertTrue(item_png["layers"]["dress"].endswith(".png"))
            self.assertFalse(item_png["tintable"])
            self.assertEqual(
                ingest_pack.read_png_dimensions(out_png / item_png["layers"]["dress"]),
                (1024, 1536),
            )

    def test_merge_into_preserves_existing_items_and_custom_offsets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            batch1 = root / "batch1"
            batch2 = root / "batch2"
            pack_dir = root / "pack"

            make_test_image(batch1 / "body" / "amy.png", "400x600", "rectangle 120,80 280,560")
            make_test_image(batch1 / "dresses" / "star.png", "400x600", "polygon 200,100 320,520 80,520")
            ingest_pack.ingest_pack(batch1, pack_id="merge-test", out_dir=pack_dir)

            catalog_path = pack_dir / "catalog.json"
            catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
            custom_offset = {"x": 18, "y": -15, "scale": 1.12}
            for item in catalog["items"]:
                if item["id"] == "dress_star":
                    item["offset"] = custom_offset
            catalog_path.write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")

            # Second batch has overlapping dress_star + new top_ribbon
            make_test_image(batch2 / "dresses" / "star.png", "400x600", "rectangle 100,100 300,500")
            make_test_image(batch2 / "tops" / "ribbon.png", "400x400", "rectangle 80,80 320,320")

            report = ingest_pack.ingest_pack(batch2, pack_id="merge-test", merge_into=catalog_path)
            self.assertIn("dress_star", report.items_preserved)
            self.assertEqual([it["id"] for it in report.items_added], ["top_ribbon"])

            merged = json.loads(catalog_path.read_text(encoding="utf-8"))
            by_id = {it["id"]: it for it in merged["items"]}
            self.assertEqual(by_id["dress_star"]["offset"], custom_offset)
            self.assertIn("top_ribbon", by_id)
            self.assertIn("girl_body_amy", by_id)

            # Now test --overwrite-items updates dress_star
            overwrite_report = ingest_pack.ingest_pack(
                batch2,
                pack_id="merge-test",
                merge_into=catalog_path,
                overwrite_items=True,
            )
            self.assertIn("dress_star", [it["id"] for it in overwrite_report.items_updated])

    def test_dry_run_makes_zero_writes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            raw = root / "raw"
            out = root / "should_not_exist"
            make_test_image(raw / "dresses" / "gown.png", "400x600", "rectangle 100,100 300,500")

            report = ingest_pack.ingest_pack(raw, pack_id="dry-pack", out_dir=out, dry_run=True)
            self.assertTrue(report.dry_run)
            self.assertEqual(len(report.items_added), 1)
            self.assertFalse(out.exists())

    def test_cli_self_test_subprocess(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(ROOT / "tools" / "ingest_pack.py"), "--self-test"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"stderr:\n{proc.stderr}\nstdout:\n{proc.stdout}")
        self.assertIn("OK:", proc.stdout)


class StudioStaticAuditTests(unittest.TestCase):
    def test_studio_html_relative_paths_privacy_and_engine_imports(self) -> None:
        studio_path = ROOT / "tools" / "studio.html"
        self.assertTrue(studio_path.exists(), "tools/studio.html is missing")
        html = studio_path.read_text(encoding="utf-8")

        # Privacy robots meta tag
        self.assertRegex(
            html,
            r'<meta\s+name=["\']robots["\']\s+content=["\'][^"\']*noindex[^"\']*nofollow',
        )

        # Imports AmyStyle engine modules via strictly relative paths
        self.assertIn("../src/engine/catalog.js", html)
        self.assertIn("../src/engine/renderer.js", html)
        self.assertIn("../assets/packs/starter-disney/catalog.json", html)

        # Must have ZERO root-anchored `/` paths in href, src, import, fetch, or CSS url()
        root_attr_matches = re.findall(r'(?:href|src)=["\'](/[^"\']*)["\']', html)
        self.assertEqual(root_attr_matches, [], f"Root-anchored HTML attributes: {root_attr_matches}")

        root_js_matches = re.findall(
            r"""['"](/(?:assets|src|tools|sw\.js|index\.html|manifest\.webmanifest)[^'"]*)['"]""",
            html,
        )
        self.assertEqual(root_js_matches, [], f"Root-anchored JS asset paths: {root_js_matches}")

        root_css_matches = re.findall(r"""url\(\s*['"]?(/[^'")\s]+)['"]?\s*\)""", html)
        self.assertEqual(root_css_matches, [], f"Root-anchored CSS url() paths: {root_css_matches}")

        # Must match renderer.js transform parity and include core controls
        self.assertIn("transformOrigin = 'center center'", html)
        self.assertIn("Copy Offset JSON", html)
        self.assertIn("Copy Full Item JSON", html)
        self.assertIn("Download catalog.json", html)


if __name__ == "__main__":
    unittest.main()
