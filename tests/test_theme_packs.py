#!/usr/bin/env python3
"""Unit tests for AmyStyle Theme Packs registry, Winter Christmas pack, and validator."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import validate_pack  # noqa: E402


class ThemePackTests(unittest.TestCase):
    def test_winter_christmas_pack_exists_and_validates(self) -> None:
        registry_path = ROOT / "assets" / "packs" / "themes.json"
        self.assertTrue(registry_path.exists(), "themes.json registry must exist")
        registry = json.loads(registry_path.read_text(encoding="utf-8"))
        themes = registry.get("themes", [])
        self.assertTrue(any(t.get("id") == "winter-christmas" for t in themes))

        manifest_path = ROOT / "assets" / "packs" / "themes" / "winter-christmas" / "theme.json"
        self.assertTrue(manifest_path.exists(), "winter-christmas theme.json must exist")
        theme = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(theme["themeId"], "winter-christmas")
        self.assertEqual(theme["icon"], "🎄")
        self.assertGreaterEqual(len(theme["items"]), 10)
        self.assertTrue(any(it["category"] == "background" for it in theme["items"]))
        self.assertGreaterEqual(len(theme.get("stickers", [])), 4)

        errors: list[str] = []
        base_ctx = validate_pack.validate_catalog(
            ROOT / "assets" / "packs" / "starter-disney" / "catalog.json",
            check_fragments=True,
            errors=errors,
        )
        validate_pack.validate_themes(base_ctx, errors)
        self.assertEqual(errors, [], f"Unexpected theme validation errors: {errors}")

    def test_validator_rejects_bad_theme_schedule_and_duplicate_ids(self) -> None:
        with tempfile.TemporaryDirectory(prefix="amystyle_theme_test_") as tmp:
            tmp_root = Path(tmp)
            packs_dir = tmp_root / "assets" / "packs"
            theme_dir = packs_dir / "themes" / "bad-theme"
            (theme_dir / "sprites").mkdir(parents=True)
            (theme_dir / "sprites" / "hat.svg").write_text(
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1536"></svg>',
                encoding="utf-8",
            )
            (theme_dir / "theme.json").write_text(
                json.dumps(
                    {
                        "themeId": "bad-theme",
                        "name": "Bad Theme",
                        "icon": "🎃",
                        "items": [
                            {
                                "id": "dress_ballgown",
                                "category": "accessory",
                                "name": "Colliding Hat",
                                "layers": {"accessory": "sprites/hat.svg"},
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            (packs_dir / "themes.json").write_text(
                json.dumps(
                    {
                        "themes": [
                            {
                                "id": "bad-theme",
                                "manifest": "./assets/packs/themes/bad-theme/theme.json",
                                "enabled": "auto",
                                "schedule": {"start": "13-99", "end": "01-15"},
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )

            orig_root = validate_pack.ROOT
            orig_packs = validate_pack.PACKS_DIR
            try:
                validate_pack.ROOT = tmp_root
                validate_pack.PACKS_DIR = packs_dir
                errors: list[str] = []
                base_ctx = {
                    "valid_layers": {"accessory"},
                    "valid_categories": {"accessory"},
                    "canvas": {"width": 1024, "height": 1536},
                    "pet_canvas": {"width": 420, "height": 420},
                    "item_ids": {"dress_ballgown"},
                }
                validate_pack.validate_themes(base_ctx, errors)
            finally:
                validate_pack.ROOT = orig_root
                validate_pack.PACKS_DIR = orig_packs

            joined = "\n".join(errors)
            self.assertIn("schedule.start", joined)
            self.assertIn("duplicate item id 'dress_ballgown'", joined)

    def test_sw_precaches_themes_registry(self) -> None:
        sw_text = (ROOT / "sw.js").read_text(encoding="utf-8")
        self.assertIn("./assets/packs/themes.json", sw_text)
        self.assertIn("precacheActiveThemes", sw_text)


if __name__ == "__main__":
    unittest.main()
