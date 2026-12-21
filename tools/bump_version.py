#!/usr/bin/env python3
"""Bump or stamp SemVer APP_VERSION in sw.js and optionally run pack validation."""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SW = ROOT / "sw.js"

APP_VERSION_RE = re.compile(
    r"""((?:export\s+)?const\s+APP_VERSION\s*=\s*['"])([^'"]+)(['"]\s*;)"""
)
SEMVER_RE = re.compile(
    r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)"
    r"(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?"
    r"(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$"
)
BUILD_META_RE = re.compile(r"^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$")


def parse_semver(version: str) -> tuple[int, int, int, str | None, str | None]:
    match = SEMVER_RE.match(version.strip())
    if not match:
        raise ValueError(
            f"Invalid SemVer '{version}': expected MAJOR.MINOR.PATCH (optional -prerelease/+build)."
        )
    return (
        int(match.group(1)),
        int(match.group(2)),
        int(match.group(3)),
        match.group(4),
        match.group(5),
    )


def compute_next_semver(current: str, part: str = "patch") -> str:
    major, minor, patch, _, _ = parse_semver(current)
    if part == "major":
        return f"{major + 1}.0.0"
    if part == "minor":
        return f"{major}.{minor + 1}.0"
    if part == "patch":
        return f"{major}.{minor}.{patch + 1}"
    raise ValueError(f"Unknown bump part '{part}': choose patch, minor, or major.")


def apply_build_metadata(current: str, build_meta: str) -> str:
    meta = build_meta.strip()
    if not BUILD_META_RE.match(meta):
        raise ValueError(
            f"Invalid SemVer build metadata '{build_meta}': use alphanumerics, '-', and '.'."
        )
    major, minor, patch, prerelease, _ = parse_semver(current)
    base = f"{major}.{minor}.{patch}"
    if prerelease:
        base = f"{base}-{prerelease}"
    return f"{base}+{meta}"


def bump_app_version(
    sw_path: Path,
    part: str = "patch",
    explicit_version: str | None = None,
    build_meta: str | None = None,
    dry_run: bool = False,
) -> tuple[str, str]:
    if not sw_path.exists():
        raise FileNotFoundError(f"Service worker file not found: {sw_path}")

    content = sw_path.read_text(encoding="utf-8")
    match = APP_VERSION_RE.search(content)
    if not match:
        raise ValueError(f"Could not find APP_VERSION assignment in {sw_path}")

    current = match.group(2)
    parse_semver(current)

    if explicit_version is not None:
        target = explicit_version.strip()
        parse_semver(target)
        if build_meta is not None:
            target = apply_build_metadata(target, build_meta)
    elif build_meta is not None:
        target = apply_build_metadata(current, build_meta)
    else:
        target = compute_next_semver(current, part=part)

    updated = APP_VERSION_RE.sub(
        lambda m: f"{m.group(1)}{target}{m.group(3)}",
        content,
        count=1,
    )

    if not dry_run:
        sw_path.write_text(updated, encoding="utf-8")
        version_js = sw_path.parent / "src" / "version.js"
        if version_js.exists():
            ver_content = version_js.read_text(encoding="utf-8")
            if APP_VERSION_RE.search(ver_content):
                ver_updated = APP_VERSION_RE.sub(
                    lambda m: f"{m.group(1)}{target}{m.group(3)}",
                    ver_content,
                    count=1,
                )
                version_js.write_text(ver_updated, encoding="utf-8")

    return current, target


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Bump or stamp AmyStyle's SemVer APP_VERSION (automatically renewing the offline PWA cache)."
    )
    parser.add_argument(
        "--sw",
        type=Path,
        default=DEFAULT_SW,
        help="Path to sw.js (default: repo root sw.js)",
    )
    bump_group = parser.add_mutually_exclusive_group()
    bump_group.add_argument(
        "--patch",
        action="store_const",
        const="patch",
        dest="part",
        help="Increment PATCH version (default: 0.1.0 -> 0.1.1)",
    )
    bump_group.add_argument(
        "--minor",
        action="store_const",
        const="minor",
        dest="part",
        help="Increment MINOR version (0.1.0 -> 0.2.0)",
    )
    bump_group.add_argument(
        "--major",
        action="store_const",
        const="major",
        dest="part",
        help="Increment MAJOR version (0.1.0 -> 1.0.0)",
    )
    bump_group.add_argument(
        "--set",
        dest="explicit_version",
        default=None,
        help="Set an explicit SemVer version (e.g. 1.0.0)",
    )
    parser.add_argument(
        "--build",
        dest="build_meta",
        default=None,
        help="Stamp SemVer build metadata without incrementing numbers (e.g. 0.1.0+<sha>)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Show the current and target APP_VERSION without modifying sw.js",
    )
    parser.add_argument(
        "--skip-validate",
        action="store_true",
        help="Skip running tools/validate_pack.py after updating sw.js",
    )
    parser.set_defaults(part="patch")
    args = parser.parse_args(argv)

    try:
        current, target = bump_app_version(
            args.sw,
            part=args.part,
            explicit_version=args.explicit_version,
            build_meta=args.build_meta,
            dry_run=args.dry_run,
        )
    except (FileNotFoundError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    action = "Would bump" if args.dry_run else "Bumped"
    print(f"{action} AmyStyle version in {args.sw}: {current} -> {target}")

    if not args.dry_run and not args.skip_validate:
        validator = ROOT / "tools" / "validate_pack.py"
        if validator.exists():
            result = subprocess.run([sys.executable, str(validator)], check=False)
            if result.returncode != 0:
                return result.returncode

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
