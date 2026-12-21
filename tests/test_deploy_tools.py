#!/usr/bin/env python3
"""Unit tests for DEPLOY-01 tooling (validate_pack.py, bump_version.py, sw.js)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

import bump_version  # noqa: E402
import validate_pack  # noqa: E402


class BumpVersionTests(unittest.TestCase):
    def test_patch_minor_major_bumps(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sw = Path(tmp) / "sw.js"
            sw.write_text(
                "const APP_VERSION = '0.1.0';\nconst CACHE_VERSION = `amystyle-${APP_VERSION}`;\n",
                encoding="utf-8",
            )
            self.assertEqual(bump_version.bump_app_version(sw, part="patch"), ("0.1.0", "0.1.1"))
            self.assertEqual(bump_version.bump_app_version(sw, part="minor"), ("0.1.1", "0.2.0"))
            self.assertEqual(bump_version.bump_app_version(sw, part="major"), ("0.2.0", "1.0.0"))
            self.assertIn("const APP_VERSION = '1.0.0';", sw.read_text(encoding="utf-8"))

    def test_explicit_set_and_build_metadata(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sw = Path(tmp) / "sw.js"
            sw.write_text("const APP_VERSION = '0.1.0';\n", encoding="utf-8")
            self.assertEqual(
                bump_version.bump_app_version(sw, explicit_version="1.2.0"),
                ("0.1.0", "1.2.0"),
            )
            self.assertEqual(
                bump_version.bump_app_version(sw, build_meta="abc1234567"),
                ("1.2.0", "1.2.0+abc1234567"),
            )
            self.assertIn("const APP_VERSION = '1.2.0+abc1234567';", sw.read_text(encoding="utf-8"))
            # Subsequent patch bump strips build metadata cleanly
            self.assertEqual(
                bump_version.bump_app_version(sw, part="patch"),
                ("1.2.0+abc1234567", "1.2.1"),
            )

    def test_dry_run_does_not_modify_file(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sw = Path(tmp) / "sw.js"
            original = "const APP_VERSION = '0.1.9';\n"
            sw.write_text(original, encoding="utf-8")
            current, target = bump_version.bump_app_version(sw, dry_run=True)
            self.assertEqual((current, target), ("0.1.9", "0.1.10"))
            self.assertEqual(sw.read_text(encoding="utf-8"), original)

    def test_rejects_invalid_semver_and_build_meta(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            sw = Path(tmp) / "sw.js"
            sw.write_text("const APP_VERSION = '0.1.0';\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                bump_version.bump_app_version(sw, explicit_version="v1")
            with self.assertRaises(ValueError):
                bump_version.bump_app_version(sw, build_meta="bad meta/slash")

    def test_syncs_src_version_js_when_present(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sw = root / "sw.js"
            src_dir = root / "src"
            src_dir.mkdir()
            version_js = src_dir / "version.js"
            sw.write_text("const APP_VERSION = '0.1.0';\n", encoding="utf-8")
            version_js.write_text("export const APP_VERSION = '0.1.0';\n", encoding="utf-8")

            bump_version.bump_app_version(sw, part="patch")
            self.assertIn("export const APP_VERSION = '0.1.1';", version_js.read_text(encoding="utf-8"))

            bump_version.bump_app_version(sw, build_meta="deadbeef01")
            self.assertIn(
                "export const APP_VERSION = '0.1.1+deadbeef01';",
                version_js.read_text(encoding="utf-8"),
            )


class DeployAuditTests(unittest.TestCase):
    def test_repo_passes_relative_path_and_deploy_audit(self) -> None:
        errors: list[str] = []
        validate_pack.audit_relative_paths(errors, root=ROOT)
        self.assertEqual(errors, [])

    def test_audit_catches_root_anchored_js_and_css_and_invalid_semver(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "index.html").write_text('<a href="/assets/bad.svg">bad</a>', encoding="utf-8")
            (root / "manifest.webmanifest").write_text(
                json.dumps({"start_url": "./", "scope": "./", "icons": []}), encoding="utf-8"
            )
            (root / "sw.js").write_text(
                "const APP_VERSION = 'not-semver';\n"
                "const CACHE_VERSION = `amystyle-${APP_VERSION}`;\n"
                "const CORE_ASSETS = ['./', './missing.js'];\n",
                encoding="utf-8",
            )
            (root / "src" / "styles").mkdir(parents=True)
            (root / "src" / "app.js").write_text("fetch('/assets/packs/x/catalog.json');", encoding="utf-8")
            (root / "src" / "styles" / "main.css").write_text("body { background: url('/assets/bg.png'); }", encoding="utf-8")

            errors: list[str] = []
            validate_pack.audit_relative_paths(errors, root=root)
            joined = "\n".join(errors)
            self.assertIn("index.html: root-anchored path", joined)
            self.assertIn("noindex", joined)
            self.assertIn("must be valid SemVer", joined)
            self.assertIn("CORE_ASSETS entry './missing.js'", joined)
            self.assertIn("src/app.js: root-anchored path", joined)
            self.assertIn("src/styles/main.css: root-anchored CSS url", joined)
            self.assertIn(".nojekyll", joined)
            self.assertIn("robots.txt", joined)

    def test_sw_precaches_pack_manifests(self) -> None:
        sw_text = (ROOT / "sw.js").read_text(encoding="utf-8")
        self.assertIn("APP_VERSION", sw_text)
        self.assertIn("PACK_MANIFESTS", sw_text)
        self.assertIn("precachePackSprites", sw_text)
        self.assertIn("cache: 'no-cache'", sw_text)


if __name__ == "__main__":
    unittest.main()
