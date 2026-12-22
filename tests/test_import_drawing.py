#!/usr/bin/env python3
"""Unit and integration tests for AmyStyle's "Draw Your Own Clothes" pipeline (TOOL-01)."""

from __future__ import annotations

import json
import math
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOOLS_DIR = ROOT / "tools"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import import_drawing  # noqa: E402
import validate_pack  # noqa: E402


def make_isolated_pack(tmp_root: Path) -> Path:
    """Create a self-contained pack directory inside a TemporaryDirectory."""
    pack_dir = tmp_root / "assets" / "packs" / "unit-pack"
    (pack_dir / "sprites" / "my_designs").mkdir(parents=True, exist_ok=True)
    catalog = {
        "packId": "unit-pack",
        "name": "Unit Test Boutique",
        "version": "1.0.0",
        "canvas": {"width": 1024, "height": 1536},
        "petCanvas": {"width": 420, "height": 420},
        "layers": [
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
        ],
        "palettes": {"outfit": [{"name": "Princess Pink", "hex": "#eb6ca8"}]},
        "categories": [
            {"id": "dress", "label": "Dresses", "icon": "👗", "replaces": ["top", "bottom", "my_designs"]},
            {"id": "top", "label": "Tops", "icon": "👚", "replaces": ["dress", "my_designs"]},
            {"id": "bottom", "label": "Bottoms", "icon": "👖", "replaces": ["dress", "my_designs"]},
            {"id": "my_designs", "label": "My Designs", "icon": "✏️", "replaces": ["dress", "top", "bottom"]},
        ],
        "defaultOutfit": {"equipped": {"dress": None, "top": None, "bottom": None, "my_designs": None}},
        "items": [],
    }
    (pack_dir / "catalog.json").write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    return pack_dir


def validate_temp_catalog(tmp_root: Path, pack_dir: Path) -> list[str]:
    errors: list[str] = []
    orig_root = validate_pack.ROOT
    try:
        validate_pack.ROOT = tmp_root
        validate_pack.validate_catalog(pack_dir / "catalog.json", False, errors)
    finally:
        validate_pack.ROOT = orig_root
    return errors


class TestCornerDetectionAndUnwarp(unittest.TestCase):
    def test_straight_sheet_corner_detection(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            sheet = Path(tmp) / "straight.png"
            expected = import_drawing.synthesize_test_sheet(sheet, skew_targets=None)
            detected = import_drawing.detect_corner_markers(sheet)
            max_err = max(
                math.hypot(dx - ex, dy - ey)
                for (dx, dy), (ex, ey) in zip(detected, expected)
            )
            self.assertLess(max_err, 3.0, f"Expected <3px error on straight sheet, got {max_err:.2f}px")

    def test_perspective_skewed_sheet_detection_and_alignment(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            tmp_root = Path(tmp)
            pack_dir = make_isolated_pack(tmp_root)
            sheet = tmp_root / "skewed.png"
            skew_targets = (
                (92.0, 110.0),
                (1120.0, 74.0),
                (1148.0, 1620.0),
                (68.0, 1656.0),
            )
            expected = import_drawing.synthesize_test_sheet(sheet, skew_targets=skew_targets)
            detected = import_drawing.detect_corner_markers(sheet)
            max_err = max(
                math.hypot(dx - ex, dy - ey)
                for (dx, dy), (ex, ey) in zip(detected, expected)
            )
            self.assertLess(max_err, 4.5, f"Expected <4.5px error on skewed sheet, got {max_err:.2f}px")

            res = import_drawing.import_drawing(
                sheet,
                pack=str(pack_dir),
                name="Aligned Ballgown",
                layer="dress",
            )
            sprite = Path(res["sprite_path"])
            self.assertEqual(import_drawing.read_png_dimensions(sprite), (1024, 1536))

            # Golden waist sash in synthesize_test_sheet sits at sheet y=792..828 -> canvas y=692..728, x=512
            sash_px = import_drawing.sample_rgba_pixel(sprite, 512, 710)
            self.assertGreater(sash_px[3], 230, f"Waist sash should align at (512,710), got {sash_px}")
            self.assertGreater(sash_px[0], 180, "Waist sash should be golden-yellow")
            self.assertGreater(sash_px[1], 140, "Waist sash should be golden-yellow")
            self.assertLess(sash_px[2], 120, "Waist sash should be golden-yellow")

            # Skirt center at canvas (512, 1020) should be pink & opaque
            skirt_px = import_drawing.sample_rgba_pixel(sprite, 512, 1020)
            self.assertGreater(skirt_px[3], 230)
            self.assertGreater(skirt_px[0], 170)

    def test_sheet_on_dark_table_margin(self) -> None:
        """Simulate a photo where the white sheet sits inside a darker wooden desk border."""
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            tmp_root = Path(tmp)
            sheet = tmp_root / "sheet_inner.png"
            framed = tmp_root / "on_desk.png"
            import_drawing.synthesize_test_sheet(sheet, skew_targets=None)
            import_drawing.run_convert(
                [
                    str(sheet),
                    "-bordercolor", "#3b2c22",
                    "-border", "140x140",
                    str(framed),
                ]
            )
            detected = import_drawing.detect_corner_markers(framed)
            expected = tuple((x + 140.0, y + 140.0) for x, y in import_drawing.TARGET_MARKERS)
            max_err = max(
                math.hypot(dx - ex, dy - ey)
                for (dx, dy), (ex, ey) in zip(detected, expected)
            )
            self.assertLess(max_err, 4.0)

    def test_missing_markers_raises_helpful_error(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            blank = Path(tmp) / "blank.png"
            import_drawing.run_convert(["-size", "600x800", "xc:#ffffff", str(blank)])
            with self.assertRaises(import_drawing.DrawingImportError) as ctx:
                import_drawing.detect_corner_markers(blank)
            self.assertIn("--corners", str(ctx.exception))


class TestPaperAndBlueRemoval(unittest.TestCase):
    def test_removes_paper_and_non_photo_blue_while_preserving_dark_navy(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            tmp_root = Path(tmp)
            pack_dir = make_isolated_pack(tmp_root)
            canvas_img = tmp_root / "aligned_canvas.png"

            # Create an already-aligned 1024x1536 sheet canvas with warm paper, non-photo blue, pink, and dark navy
            import_drawing.run_convert(
                [
                    "-size", "1024x1536", "xc:#f5efe4",
                    # Non-photo blue guide block at (220..360, 300..440)
                    "-fill", "#7ec4ff", "-draw", "rectangle 220,300 360,440",
                    # Lighter non-photo blue fill at (220..360, 480..600)
                    "-fill", "#bce2ff", "-draw", "rectangle 220,480 360,600",
                    # Pink dress block at (440..580, 600..800)
                    "-fill", "#eb6ca8", "-draw", "rectangle 440,600 580,800",
                    # Dark navy belt at (440..580, 840..940) — MUST survive blue removal!
                    "-fill", "#1c2d5e", "-draw", "rectangle 440,840 580,940",
                    f"PNG24:{canvas_img}",
                ]
            )

            # Default mode: strips paper AND non-photo blue
            res = import_drawing.import_drawing(
                canvas_img,
                pack=str(pack_dir),
                name="Strip Blue Test",
                no_warp=True,
                keep_blue=False,
            )
            sprite = Path(res["sprite_path"])
            self.assertEqual(import_drawing.sample_rgba_pixel(sprite, 100, 100)[3], 0)
            self.assertLessEqual(import_drawing.sample_rgba_pixel(sprite, 290, 370)[3], 15)
            self.assertLessEqual(import_drawing.sample_rgba_pixel(sprite, 290, 540)[3], 15)
            self.assertGreater(import_drawing.sample_rgba_pixel(sprite, 510, 700)[3], 230)
            self.assertGreater(import_drawing.sample_rgba_pixel(sprite, 510, 890)[3], 230)

            # --keep-blue mode: preserves the light-blue block while still removing warm paper!
            res_keep = import_drawing.import_drawing(
                canvas_img,
                pack=str(pack_dir),
                name="Keep Blue Dress",
                no_warp=True,
                keep_blue=True,
            )
            sprite_keep = Path(res_keep["sprite_path"])
            self.assertEqual(import_drawing.sample_rgba_pixel(sprite_keep, 100, 100)[3], 0)
            self.assertGreater(
                import_drawing.sample_rgba_pixel(sprite_keep, 290, 370)[3],
                220,
                "--keep-blue must preserve sky-blue ink",
            )


class TestCatalogAndThumbnails(unittest.TestCase):
    def test_idempotent_registration_thumbnail_and_flags(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            tmp_root = Path(tmp)
            pack_dir = make_isolated_pack(tmp_root)
            sheet = tmp_root / "sheet.png"
            import_drawing.synthesize_test_sheet(sheet, skew_targets=None)

            # 1. Dry-run leaves catalog and filesystem untouched
            dry_res = import_drawing.import_drawing(
                sheet,
                pack=str(pack_dir),
                name="Dry Run Gown",
                dry_run=True,
            )
            self.assertFalse(Path(dry_res["sprite_path"]).exists())
            catalog_after_dry = json.loads((pack_dir / "catalog.json").read_text(encoding="utf-8"))
            self.assertEqual(catalog_after_dry["items"], [])

            # 2. First real import
            res1 = import_drawing.import_drawing(
                sheet,
                pack=str(pack_dir),
                name="Rainbow Princess",
                layer="dress",
            )
            self.assertEqual(res1["id"], "my_design_rainbow_princess")
            self.assertEqual(res1["name"], "Rainbow Princess ✏️")
            self.assertEqual(import_drawing.read_png_dimensions(Path(res1["sprite_path"])), (1024, 1536))
            self.assertEqual(import_drawing.read_png_dimensions(Path(res1["thumb_path"])), (320, 320))

            # 3. Re-import same design on layer 'top' updates in place (no duplicate id!)
            res2 = import_drawing.import_drawing(
                sheet,
                pack=str(pack_dir),
                name="Rainbow Princess",
                layer="top",
            )
            catalog = json.loads((pack_dir / "catalog.json").read_text(encoding="utf-8"))
            self.assertEqual(len(catalog["items"]), 1)
            item = catalog["items"][0]
            self.assertEqual(item["id"], "my_design_rainbow_princess")
            self.assertEqual(item["category"], "my_designs")
            self.assertEqual(item["layers"], {"top": "sprites/my_designs/rainbow_princess.png"})
            self.assertEqual(item["thumbnail"], "sprites/my_designs/rainbow_princess_thumb.png")
            self.assertFalse(item["tintable"])
            self.assertEqual(item["offset"], {"x": 0, "y": 0, "scale": 1})
            self.assertEqual(res2["layer"], "top")

            # 4. --no-catalog writes files without adding to catalog
            res_nocat = import_drawing.import_drawing(
                sheet,
                pack=str(pack_dir),
                name="No Catalog Skirt",
                no_catalog=True,
            )
            self.assertTrue(Path(res_nocat["sprite_path"]).exists())
            self.assertTrue(Path(res_nocat["thumb_path"]).exists())
            catalog_after_nocat = json.loads((pack_dir / "catalog.json").read_text(encoding="utf-8"))
            self.assertEqual(len(catalog_after_nocat["items"]), 1)

            # 5. Rejects invalid layer (e.g. 'my_designs' is a category, NOT a layer!)
            with self.assertRaises(import_drawing.DrawingImportError):
                import_drawing.import_drawing(
                    sheet,
                    pack=str(pack_dir),
                    name="Bad Layer",
                    layer="my_designs",
                )

            # 6. Catalog passes validate_pack
            errors = validate_temp_catalog(tmp_root, pack_dir)
            self.assertEqual(errors, [], f"Catalog validation errors: {errors}")


class TestStylizationPromptAndMagicReimport(unittest.TestCase):
    def test_stylize_prompt_all_presets_and_notes(self) -> None:
        for style in ("disney", "watercolor", "sparkle", "storybook"):
            prompt = import_drawing.build_stylization_prompt(
                "Butterfly Fairy Dress",
                style=style,
                layer="dress",
                notes="sparkly butterfly sleeves and rainbow stars",
                sprite_filename="butterfly_fairy_dress.png",
            )
            self.assertIn("Butterfly Fairy Dress", prompt)
            self.assertIn("1024×1536", prompt)
            self.assertIn("ISOLATED GARMENT ONLY", prompt)
            self.assertIn("sparkly butterfly sleeves and rainbow stars", prompt)
            self.assertIn(f"--style {style}", prompt)
            self.assertIn("butterfly_fairy_dress.png", prompt)

    def test_cli_prompt_only_and_stylize_out(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            out_txt = Path(tmp) / "prompt.txt"
            rc = import_drawing.main(
                [
                    "--prompt-only",
                    "--name", "Unicorn Cape",
                    "--style", "sparkle",
                    "--layer", "outerwear",
                    "--notes", "glitter stars and pastel trim",
                    "--stylize-out", str(out_txt),
                ]
            )
            self.assertEqual(rc, 0)
            self.assertTrue(out_txt.exists())
            content = out_txt.read_text(encoding="utf-8")
            self.assertIn("Unicorn Cape", content)
            self.assertIn("glitter stars and pastel trim", content)
            self.assertIn("outerwear", content)

    def test_import_stylized_transparent_and_solid_white_and_checkerboard(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_test_") as tmp:
            tmp_root = Path(tmp)
            pack_dir = make_isolated_pack(tmp_root)

            # Case 1: Already-transparent PNG (non-2:3 square 800x800 to test clean centering)
            trans_in = tmp_root / "transparent_magic.png"
            import_drawing.run_convert(
                [
                    "-size", "800x800", "xc:none",
                    "-fill", "#a78bfa", "-stroke", "#5b3fa8", "-strokewidth", "6",
                    "-draw", "polygon 320,140 480,140 580,680 220,680",
                    f"PNG32:{trans_in}",
                ]
            )
            res_trans = import_drawing.import_magic_stylized(
                trans_in,
                pack=str(pack_dir),
                name="Lavender Magic",
                layer="dress",
            )
            self.assertEqual(res_trans["name"], "Lavender Magic ✨")
            self.assertEqual(res_trans["stats"]["mode"], "preserved_transparency")
            trans_out = Path(res_trans["sprite_path"])
            self.assertEqual(import_drawing.read_png_dimensions(trans_out), (1024, 1536))
            self.assertEqual(import_drawing.sample_rgba_pixel(trans_out, 20, 20)[3], 0)
            self.assertGreater(import_drawing.sample_rgba_pixel(trans_out, 512, 768)[3], 230)

            # Case 2: Solid #FFFFFF opaque background with interior white pearl detail
            white_in = tmp_root / "white_magic.png"
            import_drawing.run_convert(
                [
                    "-size", "1024x1536", "xc:#ffffff",
                    "-fill", "#e0485a", "-stroke", "#8c1d2c", "-strokewidth", "6",
                    "-draw", "polygon 450,530 574,530 690,1180 334,1180",
                    "-fill", "#ffffff", "-stroke", "none",
                    "-draw", "circle 512,760 512,790",
                    f"PNG24:{white_in}",
                ]
            )
            res_white = import_drawing.import_magic_stylized(
                white_in,
                pack=str(pack_dir),
                name="Ruby Ballgown",
                layer="dress",
            )
            self.assertEqual(res_white["name"], "Ruby Ballgown ✨")
            white_out = Path(res_white["sprite_path"])
            self.assertEqual(import_drawing.read_png_dimensions(white_out), (1024, 1536))
            self.assertEqual(import_drawing.sample_rgba_pixel(white_out, 30, 30)[3], 0)
            self.assertGreater(import_drawing.sample_rgba_pixel(white_out, 512, 950)[3], 230)
            # Interior white pearl MUST stay opaque!
            self.assertGreater(import_drawing.sample_rgba_pixel(white_out, 512, 760)[3], 230)

            # Case 3: Fake gray/white checkerboard background (common AI export artifact)
            checker_in = tmp_root / "checker_magic.png"
            import_drawing.run_convert(
                [
                    "-size", "1024x1536", "pattern:checkerboard",
                    "-fill", "#ffffff", "-opaque", "grey40",
                    "-fill", "#cccccc", "-opaque", "grey60",
                    "-fill", "#5fd0a8", "-stroke", "#277d60", "-strokewidth", "6",
                    "-draw", "polygon 450,550 574,550 660,1120 364,1120",
                    f"PNG24:{checker_in}",
                ]
            )
            res_checker = import_drawing.import_magic_stylized(
                checker_in,
                pack=str(pack_dir),
                name="Mint Fairy Gown",
                layer="dress",
            )
            checker_out = Path(res_checker["sprite_path"])
            self.assertEqual(import_drawing.sample_rgba_pixel(checker_out, 15, 15)[3], 0)
            self.assertGreater(import_drawing.sample_rgba_pixel(checker_out, 512, 850)[3], 230)

            # Validate full temporary catalog with all 3 magic items
            errors = validate_temp_catalog(tmp_root, pack_dir)
            self.assertEqual(errors, [], f"Catalog validation errors: {errors}")


class TestPrintTemplateContract(unittest.TestCase):
    def test_print_template_static_checks_and_geometry_contract(self) -> None:
        html_path = ROOT / "print-template.html"
        self.assertTrue(html_path.exists(), "print-template.html must exist")
        html = html_path.read_text(encoding="utf-8")

        # 1. Privacy meta tag
        self.assertRegex(
            html,
            r'<meta\s+name=["\']robots["\']\s+content=["\'][^"\']*noindex[^"\']*nofollow',
        )

        # 2. Strictly relative paths only (no root-anchored /... in href or src)
        root_anchored = re.findall(r'(?:href|src)=["\'](/[^"\']*)["\']', html)
        self.assertEqual(root_anchored, [], f"Found forbidden root-anchored paths: {root_anchored}")

        # 3. Exact shared geometry contract mirrored in data-* attributes & viewBox
        self.assertIn(f'viewBox="0 0 {import_drawing.SHEET_WIDTH} {import_drawing.SHEET_HEIGHT}"', html)
        self.assertIn(f'data-sheet-width="{import_drawing.SHEET_WIDTH}"', html)
        self.assertIn(f'data-sheet-height="{import_drawing.SHEET_HEIGHT}"', html)
        self.assertIn(f'data-canvas-x="{import_drawing.CANVAS_X}"', html)
        self.assertIn(f'data-canvas-y="{import_drawing.CANVAS_Y}"', html)
        self.assertIn(f'data-canvas-width="{import_drawing.CANVAS_WIDTH}"', html)
        self.assertIn(f'data-canvas-height="{import_drawing.CANVAS_HEIGHT}"', html)
        self.assertIn(f'data-marker-size="{import_drawing.MARKER_SIZE}"', html)

        expected_attrs = (
            ("data-marker-tl", import_drawing.TARGET_MARKERS[0]),
            ("data-marker-tr", import_drawing.TARGET_MARKERS[1]),
            ("data-marker-br", import_drawing.TARGET_MARKERS[2]),
            ("data-marker-bl", import_drawing.TARGET_MARKERS[3]),
        )
        for attr, (mx, my) in expected_attrs:
            self.assertIn(f'{attr}="{int(mx)},{int(my)}"', html)

        # 4. All 4 black registration marker rects present with exact 56x56 dimensions
        for mid in ("marker-tl", "marker-tr", "marker-br", "marker-bl"):
            self.assertRegex(
                html,
                rf'<rect\s+id="{mid}"[^>]*width="{import_drawing.MARKER_SIZE}"\s+height="{import_drawing.MARKER_SIZE}"\s+fill="#000000"',
            )

        # 5. Embedded body silhouette & print media styles
        self.assertIn("transform=\"translate(100 100)\"", html)
        self.assertIn("M512 185", html)  # exact head silhouette path from body_classic.svg
        self.assertIn("@media print", html)
        self.assertIn("window.print()", html)
        self.assertIn("A4", html)
        self.assertIn("US Letter", html)


class TestSelfTestSubprocess(unittest.TestCase):
    def test_import_drawing_self_test_cli(self) -> None:
        proc = subprocess.run(
            [sys.executable, str(TOOLS_DIR / "import_drawing.py"), "--self-test"],
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            check=False,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"--self-test failed (rc={proc.returncode}):\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}",
        )
        self.assertIn("SELF-TEST OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
