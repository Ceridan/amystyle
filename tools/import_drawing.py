#!/usr/bin/env python3
"""AmyStyle "Draw Your Own Clothes" importer & Disney Magic stylization prompt tool.

Takes a photo or scan of a printed AmyStyle Fashion Designer Sheet (print-template.html),
detects the 4 black corner registration squares, perspective-unwarps and crops the exact
1024x1536 character canvas, strips paper and non-photo blue guide lines with smooth alpha,
generates a cropped 320x320 wardrobe thumbnail, registers the item in catalog.json under
`my_designs`, and optionally generates/re-imports "Disney Magic" AI-stylized versions.

Dependencies: Python 3.12 standard library + ImageMagick (`convert`, `identify`).
"""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Sequence

ROOT = Path(__file__).resolve().parent.parent
PACKS_DIR = ROOT / "assets" / "packs"

# =============================================================================
# Shared Geometry Contract (mirrored identically in print-template.html)
# =============================================================================
SHEET_WIDTH = 1224
SHEET_HEIGHT = 1736
CANVAS_X = 100
CANVAS_Y = 100
CANVAS_WIDTH = 1024
CANVAS_HEIGHT = 1536
MARKER_SIZE = 56
TARGET_MARKERS: tuple[tuple[float, float], ...] = (
    (50.0, 50.0),      # Top-Left     -> rect(22, 22, 56, 56)
    (1174.0, 50.0),    # Top-Right    -> rect(1146, 22, 56, 56)
    (1174.0, 1686.0),  # Bottom-Right -> rect(1146, 1658, 56, 56)
    (50.0, 1686.0),    # Bottom-Left  -> rect(22, 1658, 56, 56)
)

THUMB_SIZE = 320
THUMB_INNER_SIZE = 288
BORDER_CLEAR_PX = 8
MAX_DETECT_DIM = 800

STYLE_PRESETS: dict[str, dict[str, str]] = {
    "disney": {
        "label": "Disney Boutique 2D Animation",
        "art_direction": (
            "Transform the child's hand-drawn garment into a polished classic Disney-inspired "
            "2D animated boutique fashion illustration. Use clean, expressive colored ink outlines "
            "(matching deeper shades of each fabric color rather than harsh black), luminous soft "
            "cel-shading with gentle silky highlights, charming stitched details, and joyful "
            "fairytale sheen that harmonizes seamlessly with crisp 2D vector dress-up art."
        ),
    },
    "watercolor": {
        "label": "Storybook Gouache & Watercolor",
        "art_direction": (
            "Transform the child's hand-drawn garment into a delicate storybook watercolor and "
            "gouache fashion illustration. Use airy pastel color washes, soft painterly fabric "
            "folds, subtle paper-tooth warmth, and fine hand-inked outlines while keeping the "
            "outer silhouette crisp and clean against the transparent/white background."
        ),
    },
    "sparkle": {
        "label": "Enchanted Princess Sparkle & Shimmer",
        "art_direction": (
            "Transform the child's hand-drawn garment into an enchanted royal princess fashion "
            "illustration full of magic shimmer. Add subtle stardust glints, satin ribbon sheen, "
            "twinkling jewel-like highlights, airy tulle luminosity, and crisp 2D animated outlines "
            "without altering the child's original shape or colors."
        ),
    },
    "storybook": {
        "label": "Classic Picture-Book Illustration",
        "art_direction": (
            "Transform the child's hand-drawn garment into a warm classic children's picture-book "
            "fashion illustration. Blend cozy handcrafted fabric texture, gentle warm shading, "
            "and lively hand-inked contours so it looks like a treasured fairytale costume."
        ),
    },
}


class DrawingImportError(RuntimeError):
    """Raised when image processing, marker detection, or catalog registration fails."""


@dataclass(frozen=True)
class MarkerCandidate:
    cx: float
    cy: float
    area: int
    bw: int
    bh: int
    fill: float
    contrast: float
    score: float


# =============================================================================
# ImageMagick Utilities
# =============================================================================

def ensure_imagemagick() -> None:
    if not shutil.which("convert") or not shutil.which("identify"):
        raise DrawingImportError(
            "ImageMagick ('convert' and 'identify') is required but was not found on PATH."
        )


def run_convert(args: Sequence[str], *, input_bytes: bytes | None = None) -> bytes:
    ensure_imagemagick()
    cmd = ["convert", *args]
    proc = subprocess.run(
        cmd,
        input=input_bytes,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise DrawingImportError(f"ImageMagick convert failed ({proc.returncode}): {err}")
    return proc.stdout


def get_oriented_dimensions(image_path: Path) -> tuple[int, int]:
    out = run_convert(
        [str(image_path), "-auto-orient", "-delete", "1--1", "-format", "%w %h\n", "info:"]
    )
    first_line = out.decode("utf-8", errors="replace").strip().splitlines()[0]
    parts = first_line.split()
    if len(parts) < 2:
        raise DrawingImportError(f"Could not read dimensions of '{image_path}'.")
    return int(parts[0]), int(parts[1])


def read_png_dimensions(path: Path) -> tuple[int, int] | None:
    with path.open("rb") as fh:
        header = fh.read(24)
    if len(header) < 24 or header[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    return struct.unpack(">II", header[16:24])


def parse_pgm_p5(data: bytes) -> tuple[int, int, bytes]:
    """Parse binary PGM (P5) bytes returned by ImageMagick `pgm:-`."""
    idx = 0
    n = len(data)
    tokens: list[bytes] = []

    while len(tokens) < 4 and idx < n:
        ch = data[idx:idx + 1]
        if ch in b" \t\r\n":
            idx += 1
            continue
        if ch == b"#":
            nl = data.find(b"\n", idx)
            idx = n if nl < 0 else nl + 1
            continue
        start = idx
        while idx < n and data[idx:idx + 1] not in b" \t\r\n#":
            idx += 1
        tokens.append(data[start:idx])

    if len(tokens) < 4 or tokens[0] != b"P5":
        raise DrawingImportError("Unexpected PGM output from ImageMagick while loading grayscale image.")

    # Exactly one whitespace byte separates maxval from raw pixel payload in P5.
    if idx < n and data[idx:idx + 1] in b" \t\r\n":
        idx += 1

    width = int(tokens[1])
    height = int(tokens[2])
    maxval = int(tokens[3])
    if maxval != 255:
        raise DrawingImportError(f"Expected 8-bit PGM (maxval=255), got {maxval}.")

    payload = data[idx:idx + width * height]
    if len(payload) != width * height:
        raise DrawingImportError(
            f"Truncated PGM pixel buffer: expected {width * height} bytes, got {len(payload)}."
        )
    return width, height, payload


# =============================================================================
# 4-Corner Black Registration Marker Detection
# =============================================================================

def _percentile_from_histogram(pixels: bytes, pct: float) -> int:
    total = len(pixels)
    target = int(total * pct)
    acc = 0
    for val in range(256):
        acc += pixels.count(val)
        if acc >= target:
            return val
    return 255


def _cross_2d(o: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def _is_convex_cw(pts: Sequence[tuple[float, float]]) -> bool:
    """In screen coords (+x right, +y down), clockwise TL->TR->BR->BL has positive cross products."""
    for i in range(4):
        p0 = pts[i]
        p1 = pts[(i + 1) % 4]
        p2 = pts[(i + 2) % 4]
        if _cross_2d(p0, p1, p2) <= 0.0:
            return False
    return True


def _quad_area(pts: Sequence[tuple[float, float]]) -> float:
    s = 0.0
    for i in range(4):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % 4]
        s += x1 * y2 - x2 * y1
    return abs(s) * 0.5


def _find_marker_candidates(
    pixels: bytes, width: int, height: int, threshold: int
) -> list[MarkerCandidate]:
    total = width * height
    min_area = max(16, int(0.00018 * total))
    max_area = max(120, int(0.035 * total))

    visited = bytearray(total)
    candidates: list[MarkerCandidate] = []

    for start_idx in range(total):
        if visited[start_idx] or pixels[start_idx] > threshold:
            continue

        # Iterative 4-connected BFS flood fill
        visited[start_idx] = 1
        stack = [start_idx]
        area = 0
        sum_x = 0
        sum_y = 0
        sum_lum = 0
        min_x = width
        max_x = 0
        min_y = height
        max_y = 0
        oversized = False

        while stack:
            idx = stack.pop()
            area += 1
            y, x = divmod(idx, width)
            sum_x += x
            sum_y += y
            sum_lum += pixels[idx]
            if x < min_x:
                min_x = x
            if x > max_x:
                max_x = x
            if y < min_y:
                min_y = y
            if y > max_y:
                max_y = y

            if area > max_area:
                oversized = True

            # 4-neighbors
            if x > 0:
                ni = idx - 1
                if not visited[ni] and pixels[ni] <= threshold:
                    visited[ni] = 1
                    stack.append(ni)
            if x + 1 < width:
                ni = idx + 1
                if not visited[ni] and pixels[ni] <= threshold:
                    visited[ni] = 1
                    stack.append(ni)
            if y > 0:
                ni = idx - width
                if not visited[ni] and pixels[ni] <= threshold:
                    visited[ni] = 1
                    stack.append(ni)
            if y + 1 < height:
                ni = idx + width
                if not visited[ni] and pixels[ni] <= threshold:
                    visited[ni] = 1
                    stack.append(ni)

        if oversized or area < min_area:
            continue

        bw = max_x - min_x + 1
        bh = max_y - min_y + 1
        aspect = bw / bh
        if aspect < 0.45 or aspect > 2.2:
            continue

        fill = area / (bw * bh)
        if fill < 0.48:
            continue

        comp_mean = sum_lum / area

        # Check white quiet-zone contrast ring around the marker bounding box
        pad = max(3, int(0.35 * max(bw, bh)))
        rx0 = max(0, min_x - pad)
        rx1 = min(width - 1, max_x + pad)
        ry0 = max(0, min_y - pad)
        ry1 = min(height - 1, max_y + pad)

        ring_sum = 0
        ring_cnt = 0
        # Top and bottom ring bands
        for ry in range(ry0, min_y):
            row_off = ry * width
            for rx in range(rx0, rx1 + 1):
                ring_sum += pixels[row_off + rx]
                ring_cnt += 1
        for ry in range(max_y + 1, ry1 + 1):
            row_off = ry * width
            for rx in range(rx0, rx1 + 1):
                ring_sum += pixels[row_off + rx]
                ring_cnt += 1
        # Left and right ring bands
        for ry in range(min_y, max_y + 1):
            row_off = ry * width
            for rx in range(rx0, min_x):
                ring_sum += pixels[row_off + rx]
                ring_cnt += 1
            for rx in range(max_x + 1, rx1 + 1):
                ring_sum += pixels[row_off + rx]
                ring_cnt += 1

        if ring_cnt < 8:
            continue

        ring_mean = ring_sum / ring_cnt
        contrast = ring_mean - comp_mean
        if contrast < 35.0:
            continue

        squareness = 1.0 - min(0.5, abs(math.log(aspect)))
        score = fill * squareness * (contrast / 255.0)
        candidates.append(
            MarkerCandidate(
                cx=sum_x / area,
                cy=sum_y / area,
                area=area,
                bw=bw,
                bh=bh,
                fill=fill,
                contrast=contrast,
                score=score,
            )
        )

    return candidates


def _select_best_quad(
    candidates: list[MarkerCandidate], width: int, height: int
) -> tuple[MarkerCandidate, MarkerCandidate, MarkerCandidate, MarkerCandidate] | None:
    if len(candidates) < 4:
        return None

    # Keep the strongest candidates so combinatorics stay tiny even in busy drawings
    ranked = sorted(candidates, key=lambda c: c.score, reverse=True)[:24]

    tl_pool = sorted(ranked, key=lambda c: c.cx + c.cy)[:5]
    tr_pool = sorted(ranked, key=lambda c: c.cx - c.cy, reverse=True)[:5]
    br_pool = sorted(ranked, key=lambda c: c.cx + c.cy, reverse=True)[:5]
    bl_pool = sorted(ranked, key=lambda c: c.cx - c.cy)[:5]

    expected_aspect = (TARGET_MARKERS[1][0] - TARGET_MARKERS[0][0]) / (
        TARGET_MARKERS[2][1] - TARGET_MARKERS[1][1]
    )
    img_area = float(width * height)

    best_score = -1.0
    best_quad: tuple[MarkerCandidate, MarkerCandidate, MarkerCandidate, MarkerCandidate] | None = None

    for tl in tl_pool:
        for tr in tr_pool:
            if tr is tl or tr.cx <= tl.cx:
                continue
            for br in br_pool:
                if br is tl or br is tr or br.cy <= tr.cy:
                    continue
                for bl in bl_pool:
                    if bl is tl or bl is tr or bl is br:
                        continue
                    if bl.cy <= tl.cy or br.cx <= bl.cx:
                        continue

                    pts = ((tl.cx, tl.cy), (tr.cx, tr.cy), (br.cx, br.cy), (bl.cx, bl.cy))
                    if not _is_convex_cw(pts):
                        continue

                    areas = (tl.area, tr.area, br.area, bl.area)
                    area_ratio = max(areas) / max(1, min(areas))
                    if area_ratio > 3.5:
                        continue

                    avg_w = 0.5 * ((tr.cx - tl.cx) + (br.cx - bl.cx))
                    avg_h = 0.5 * ((bl.cy - tl.cy) + (br.cy - tr.cy))
                    if avg_w < 0.25 * width or avg_h < 0.25 * height:
                        continue

                    quad_aspect = avg_w / max(1.0, avg_h)
                    if quad_aspect < 0.35 or quad_aspect > 1.35:
                        continue

                    q_area_norm = _quad_area(pts) / img_area
                    size_consistency = 1.0 / (0.65 + 0.35 * area_ratio)
                    aspect_penalty = 1.0 / (1.0 + abs(quad_aspect - expected_aspect))
                    marker_quality = 0.25 * (tl.score + tr.score + br.score + bl.score)

                    total_score = q_area_norm * size_consistency * aspect_penalty * marker_quality
                    if total_score > best_score:
                        best_score = total_score
                        best_quad = (tl, tr, br, bl)

    return best_quad


def detect_corner_markers(image_path: Path) -> tuple[tuple[float, float], ...]:
    """Detect the 4 black corner registration squares and return TL, TR, BR, BL centroids in original px."""
    orig_w, orig_h = get_oriented_dimensions(image_path)
    pgm_bytes = run_convert(
        [
            str(image_path),
            "-auto-orient",
            "-delete", "1--1",
            "-resize", f"{MAX_DETECT_DIM}x{MAX_DETECT_DIM}>",
            "-colorspace", "Gray",
            "-depth", "8",
            "pgm:-",
        ]
    )
    work_w, work_h, pixels = parse_pgm_p5(pgm_bytes)

    p_dark = _percentile_from_histogram(pixels, 0.02)
    p_light = _percentile_from_histogram(pixels, 0.92)
    span = max(30, p_light - p_dark)

    thresholds: list[int] = []
    for frac in (0.36, 0.46, 0.26, 0.56):
        thr = max(20, min(205, int(round(p_dark + frac * span))))
        if thr not in thresholds:
            thresholds.append(thr)
    for fallback in (95, 130, 65):
        if fallback not in thresholds:
            thresholds.append(fallback)

    best_quad: tuple[MarkerCandidate, MarkerCandidate, MarkerCandidate, MarkerCandidate] | None = None
    best_quality = -1.0

    for thr in thresholds:
        candidates = _find_marker_candidates(pixels, work_w, work_h, thr)
        quad = _select_best_quad(candidates, work_w, work_h)
        if quad is not None:
            quality = sum(c.score for c in quad)
            if quality > best_quality:
                best_quality = quality
                best_quad = quad
            # Stop early when we find a strong, crisp 4-marker quad
            if all(c.fill >= 0.65 and c.contrast >= 80.0 for c in quad):
                break

    if best_quad is None:
        raise DrawingImportError(
            "Could not automatically detect all 4 black corner registration squares.\n"
            "Tips:\n"
            "  - Ensure all 4 black corner squares on the Fashion Designer Sheet are clearly visible.\n"
            "  - Photograph straight-on in bright, even lighting without shadows covering a corner.\n"
            "  - Or pass manual centroids via --corners x1,y1,x2,y2,x3,y3,x4,y4 (TL,TR,BR,BL)."
        )

    scale_x = orig_w / float(work_w)
    scale_y = orig_h / float(work_h)
    return tuple(
        ((c.cx + 0.5) * scale_x - 0.5, (c.cy + 0.5) * scale_y - 0.5)
        for c in best_quad
    )


def parse_corners_arg(raw: str) -> tuple[tuple[float, float], ...]:
    parts = [p.strip() for p in re.split(r"[,\s]+", raw.strip()) if p.strip()]
    if len(parts) != 8:
        raise DrawingImportError(
            "--corners must contain 8 numbers: x1,y1,x2,y2,x3,y3,x4,y4 (TL, TR, BR, BL)."
        )
    vals = [float(p) for p in parts]
    pts = ((vals[0], vals[1]), (vals[2], vals[3]), (vals[4], vals[5]), (vals[6], vals[7]))
    if not _is_convex_cw(pts):
        raise DrawingImportError(
            "--corners points must form a convex quadrilateral in clockwise order: TL, TR, BR, BL."
        )
    return pts


# =============================================================================
# Perspective Unwarp & Paper / Non-Photo Blue Removal
# =============================================================================

def unwarp_to_canvas(
    image_path: Path,
    out_png: Path,
    *,
    corners: Sequence[tuple[float, float]] | None,
    no_warp: bool = False,
) -> None:
    """Perspective-unwarp the photo onto the 1224x1736 sheet and crop the 1024x1536 inner canvas."""
    if no_warp:
        run_convert(
            [
                str(image_path),
                "-auto-orient",
                "-delete", "1--1",
                "-background", "white",
                "-alpha", "remove",
                "-alpha", "off",
                "-resize", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}",
                "-gravity", "center",
                "-extent", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}",
                "+repage",
                f"PNG24:{out_png}",
            ]
        )
        return

    if not corners or len(corners) != 4:
        raise DrawingImportError("4 corner marker centroids are required for perspective unwarp.")

    coord_pairs = " ".join(
        f"{sx:.3f},{sy:.3f} {tx:.1f},{ty:.1f}"
        for (sx, sy), (tx, ty) in zip(corners, TARGET_MARKERS)
    )
    run_convert(
        [
            str(image_path),
            "-auto-orient",
            "-delete", "1--1",
            "-virtual-pixel", "White",
            "-matte",
            "-define", f"distort:viewport={SHEET_WIDTH}x{SHEET_HEIGHT}+0+0",
            "-distort", "Perspective", coord_pairs,
            "+repage",
            "-crop", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}+{CANVAS_X}+{CANVAS_Y}",
            "+repage",
            "-background", "white",
            "-alpha", "remove",
            "-alpha", "off",
            f"PNG24:{out_png}",
        ]
    )


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 <= edge0:
        return 1.0 if x >= edge1 else 0.0
    t = (x - edge0) / (edge1 - edge0)
    if t <= 0.0:
        return 0.0
    if t >= 1.0:
        return 1.0
    return t * t * (3.0 - 2.0 * t)


def estimate_paper_rgb(rgb_bytes: bytes, width: int, height: int) -> tuple[float, float, float]:
    """Estimate the warm/neutral paper white point from outer quiet margins of the canvas."""
    rs: list[int] = []
    gs: list[int] = []
    bs: list[int] = []
    margin = 24
    stride = 4

    def sample_pixel(x: int, y: int) -> None:
        off = (y * width + x) * 3
        r = rgb_bytes[off]
        g = rgb_bytes[off + 1]
        b = rgb_bytes[off + 2]
        mn = min(r, g, b)
        mx = max(r, g, b)
        if mn >= 150 and (mx - mn) <= 45:
            rs.append(r)
            gs.append(g)
            bs.append(b)

    for y in range(0, margin, stride):
        for x in range(0, width, stride):
            sample_pixel(x, y)
    for y in range(height - margin, height, stride):
        for x in range(0, width, stride):
            sample_pixel(x, y)
    for y in range(margin, height - margin, stride):
        for x in range(0, margin, stride):
            sample_pixel(x, y)
        for x in range(width - margin, width, stride):
            sample_pixel(x, y)

    if len(rs) < 50:
        return (255.0, 255.0, 255.0)

    rs.sort()
    gs.sort()
    bs.sort()
    idx = int(0.80 * (len(rs) - 1))
    return (float(rs[idx]), float(gs[idx]), float(bs[idx]))


def build_alpha_lut(
    paper_rgb: tuple[float, float, float],
    *,
    paper_threshold: float = 0.86,
    blue_strength: float = 1.0,
    keep_blue: bool = False,
) -> bytes:
    """Build a 32x32x32 smooth alpha LUT mapping quantized RGB -> 8-bit alpha."""
    pr, pg, pb = paper_rgb
    gain_r = min(1.35, 255.0 / max(175.0, pr))
    gain_g = min(1.35, 255.0 / max(175.0, pg))
    gain_b = min(1.35, 255.0 / max(175.0, pb))

    paper_thr = max(0.50, min(0.99, paper_threshold))
    t_low = (1.0 - paper_thr) * 0.78
    t_high = t_low + 0.14
    eff_blue = 0.0 if keep_blue else max(0.0, blue_strength)

    lut = bytearray(32 * 32 * 32)
    idx = 0
    for ri in range(32):
        r = (ri * 255.0) / 31.0
        rn = min(1.0, (r * gain_r) / 255.0)
        for gi in range(32):
            g = (gi * 255.0) / 31.0
            gn = min(1.0, (g * gain_g) / 255.0)
            for bi in range(32):
                b = (bi * 255.0) / 31.0
                bn = min(1.0, (b * gain_b) / 255.0)

                mx = rn if rn >= gn else gn
                if bn > mx:
                    mx = bn
                mn = rn if rn <= gn else gn
                if bn < mn:
                    mn = bn

                chroma = mx - mn
                luma = 0.299 * rn + 0.587 * gn + 0.114 * bn
                darkness = 1.0 - luma
                ink = darkness if darkness >= chroma * 1.45 else chroma * 1.45
                alpha_paper = _smoothstep(t_low, t_high, ink)

                alpha_blue = 1.0
                if eff_blue > 0.0 and alpha_paper > 0.0:
                    b_excess = bn - rn
                    if b_excess > 0.02 and bn >= gn - 0.05:
                        hue_ratio = (gn - rn) / b_excess
                        s_blue = _smoothstep(0.02, 0.08, b_excess)
                        s_cyan_lo = _smoothstep(0.22, 0.36, hue_ratio)
                        s_cyan_hi = 1.0 - _smoothstep(0.95, 1.12, hue_ratio)
                        shift = 0.10 * min(1.5, eff_blue)
                        s_b_bright = _smoothstep(0.66 - shift, 0.78 - shift, bn)
                        s_g_bright = _smoothstep(0.56 - shift, 0.68 - shift, gn)
                        s_luma = _smoothstep(0.50 - 0.08 * min(1.5, eff_blue), 0.62 - 0.08 * min(1.5, eff_blue), luma)
                        npb_prob = s_blue * s_cyan_lo * s_cyan_hi * s_b_bright * s_g_bright * s_luma
                        alpha_blue = 1.0 - min(1.0, npb_prob * eff_blue)

                lut[idx] = int(round(255.0 * alpha_paper * alpha_blue))
                idx += 1

    return bytes(lut)


def clear_border_alpha(alpha_buf: bytearray, width: int, height: int, border: int = BORDER_CLEAR_PX) -> None:
    if border <= 0:
        return
    b = min(border, width // 2, height // 2)
    zero_row = bytes(width)
    for y in range(b):
        off = y * width
        alpha_buf[off:off + width] = zero_row
    for y in range(height - b, height):
        off = y * width
        alpha_buf[off:off + width] = zero_row
    zero_side = bytes(b)
    for y in range(b, height - b):
        off = y * width
        alpha_buf[off:off + b] = zero_side
        alpha_buf[off + width - b:off + width] = zero_side


def remove_paper_and_blue(
    unwarped_png: Path,
    output_rgba_png: Path,
    *,
    paper_threshold: float = 0.86,
    blue_strength: float = 1.0,
    keep_blue: bool = False,
    enhance: bool = True,
) -> dict[str, float]:
    """Strip white/warm paper & non-photo blue guides from a 1024x1536 canvas into smooth RGBA PNG."""
    rgb_bytes = run_convert([str(unwarped_png), "-depth", "8", "rgb:-"])
    expected_len = CANVAS_WIDTH * CANVAS_HEIGHT * 3
    if len(rgb_bytes) != expected_len:
        raise DrawingImportError(
            f"Unexpected unwarped canvas size: got {len(rgb_bytes)} RGB bytes (expected {expected_len})."
        )

    paper_rgb = estimate_paper_rgb(rgb_bytes, CANVAS_WIDTH, CANVAS_HEIGHT)
    lut = build_alpha_lut(
        paper_rgb,
        paper_threshold=paper_threshold,
        blue_strength=blue_strength,
        keep_blue=keep_blue,
    )

    rs = rgb_bytes[0::3]
    gs = rgb_bytes[1::3]
    bs = rgb_bytes[2::3]
    alpha_buf = bytearray(
        lut[((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)]
        for r, g, b in zip(rs, gs, bs)
    )
    clear_border_alpha(alpha_buf, CANVAS_WIDTH, CANVAS_HEIGHT, BORDER_CLEAR_PX)

    opaque_pixels = sum(1 for a in alpha_buf if a > 20)
    coverage = opaque_pixels / float(CANVAS_WIDTH * CANVAS_HEIGHT)

    # Composite the alpha channel onto the RGB image via ImageMagick (with optional gentle color boost)
    cmd = [str(unwarped_png)]
    if enhance:
        cmd.extend(["-modulate", "100,116,100"])
    cmd.extend(
        [
            "(",
            "-size", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}",
            "-depth", "8",
            "gray:-",
            ")",
            "-alpha", "off",
            "-compose", "CopyOpacity",
            "-composite",
            f"PNG32:{output_rgba_png}",
        ]
    )
    run_convert(cmd, input_bytes=bytes(alpha_buf))

    return {
        "paper_r": paper_rgb[0],
        "paper_g": paper_rgb[1],
        "paper_b": paper_rgb[2],
        "coverage": coverage,
    }


def generate_thumbnail(sprite_png: Path, thumb_png: Path, size: int = THUMB_SIZE) -> None:
    """Create a clean trimmed square transparent thumbnail centered with breathing room."""
    # Check if image has any non-transparent content before trimming
    alpha_max_out = run_convert(
        [str(sprite_png), "-alpha", "extract", "-format", "%[fx:maxima]", "info:"]
    ).decode("utf-8", errors="replace").strip()
    try:
        has_ink = float(alpha_max_out) > 0.02
    except ValueError:
        has_ink = True

    if not has_ink:
        run_convert(["-size", f"{size}x{size}", "xc:none", f"PNG32:{thumb_png}"])
        return

    inner = max(32, int(round(size * (THUMB_INNER_SIZE / float(THUMB_SIZE)))))
    run_convert(
        [
            str(sprite_png),
            "-trim",
            "+repage",
            "-resize", f"{inner}x{inner}",
            "-background", "none",
            "-gravity", "center",
            "-extent", f"{size}x{size}",
            "+repage",
            f"PNG32:{thumb_png}",
        ]
    )


# =============================================================================
# "Disney Magic" AI Stylization Prompt & Stylized Image Re-Import
# =============================================================================

def build_stylization_prompt(
    design_name: str,
    *,
    style: str = "disney",
    layer: str = "dress",
    notes: str | None = None,
    sprite_filename: str | None = None,
) -> str:
    """Build a warm, technically precise AI stylization prompt for Gemini / Nano Banana / ChatGPT."""
    preset = STYLE_PRESETS.get(style)
    if preset is None:
        raise DrawingImportError(
            f"Unknown --style '{style}'. Choose from: {', '.join(STYLE_PRESETS)}."
        )

    clean_name = strip_design_badge(design_name)
    file_hint = f" (attach `{sprite_filename}`)" if sprite_filename else ""
    notes_block = ""
    if notes and notes.strip():
        notes_block = (
            f"\nYoung Designer's Special Notes to Include:\n"
            f"- \"{notes.strip()}\"\n"
        )

    return (
        f"✨ AmyStyle \"Disney Magic\" Stylization Prompt — {clean_name}\n"
        f"Style Preset: {preset['label']} (--style {style})\n"
        f"Target Wardrobe Layer: {layer}\n"
        f"{'=' * 68}\n\n"
        f"Please stylize the attached hand-drawn children's fashion design{file_hint} "
        f"called \"{clean_name}\" ({layer}) into a magical 2D game wardrobe sprite for AmyStyle.\n\n"
        f"1. Faithfully Honor the Child's Design:\n"
        f"- Keep the young designer's exact garment silhouette, neckline, sleeves, hemline, "
        f"proportions, color choices, patterns, bows, pockets, and creative details.\n"
        f"- Elevate the line art and fabric rendering without replacing or redesigning the outfit "
        f"into a different generic garment.\n"
        f"{notes_block}\n"
        f"2. Art Direction ({preset['label']}):\n"
        f"- {preset['art_direction']}\n"
        f"- Match the bright, friendly, joyful 2D boutique look of AmyStyle's animated vector wardrobe.\n\n"
        f"3. Strict Alignment & Technical Requirements (CRITICAL):\n"
        f"- Output exact 1024×1536 pixels (2:3 portrait aspect ratio), preserving the EXACT "
        f"front-facing A-pose garment position and scale of the input image (do NOT crop, zoom, "
        f"rotate, or shift the garment).\n"
        f"- Reference body alignment anchors inside 1024×1536: vertical center x=512, shoulders y=505, "
        f"waist y=708, hips y=825, knees y=1110, floor y=1425.\n"
        f"- Render the ISOLATED GARMENT ONLY: NO doll, NO girl, NO head, NO hair, NO arms/hands, "
        f"NO legs, NO mannequin, NO coat hanger, and NO floor shadows.\n"
        f"- Background: Pure transparent PNG background (or if transparency is unavailable, a completely "
        f"flat uniform pure white #FFFFFF background with crisp clean garment edges).\n"
        f"- No text, labels, frames, borders, watermarks, or extra background scenery.\n"
    )


def _is_neutral_light(r: int, g: int, b: int, min_val: int = 180, max_chroma: int = 24) -> bool:
    mx = max(r, g, b)
    mn = min(r, g, b)
    return mn >= min_val and (mx - mn) <= max_chroma


def import_stylized_image(image_path: Path, output_rgba_png: Path) -> dict[str, object]:
    """Normalize an AI-stylized image to 1024x1536 RGBA, preserving transparency or stripping solid/checkerboard bg."""
    with tempfile.TemporaryDirectory(prefix="amystyle_magic_") as tmp:
        tmp_dir = Path(tmp)
        resized_png = tmp_dir / "resized.png"

        # Step 1: Resize to fit inside 1024x1536 WITHOUT padding yet so transparency & corner checks
        # inspect actual image pixels (handles non-2:3 AI outputs like 1024x1024 cleanly).
        run_convert(
            [
                str(image_path),
                "-auto-orient",
                "-delete", "1--1",
                "-alpha", "set",
                "-resize", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}",
                "+repage",
                f"PNG32:{resized_png}",
            ]
        )
        dims = read_png_dimensions(resized_png)
        if dims is None:
            raise DrawingImportError("Could not read normalized stylized PNG dimensions.")
        rw, rh = dims
        total_px = rw * rh

        rgba = run_convert([str(resized_png), "-depth", "8", "rgba:-"])
        if len(rgba) != total_px * 4:
            raise DrawingImportError("Unexpected RGBA buffer size while importing stylized image.")

        # Check whether the unpadded image already has meaningful transparency
        cx_pad = min(4, max(0, rw - 1))
        cy_pad = min(4, max(0, rh - 1))
        corner_coords = (
            (cx_pad, cy_pad),
            (rw - 1 - cx_pad, cy_pad),
            (rw - 1 - cx_pad, rh - 1 - cy_pad),
            (cx_pad, rh - 1 - cy_pad),
        )
        corner_alphas = [rgba[(y * rw + x) * 4 + 3] for x, y in corner_coords]
        alphas = rgba[3::4]
        transparent_count = sum(1 for a in alphas if a < 16)
        transparent_ratio = transparent_count / float(total_px)

        if all(a < 16 for a in corner_alphas) and transparent_ratio >= 0.08:
            run_convert(
                [
                    str(resized_png),
                    "-background", "none",
                    "-gravity", "center",
                    "-extent", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}",
                    "+repage",
                    f"PNG32:{output_rgba_png}",
                ]
            )
            return {"mode": "preserved_transparency", "transparent_ratio": transparent_ratio}

        # Step 2: Opaque solid / checkerboard background -> sample border pixels from unpadded image
        bg_samples: list[tuple[int, int, int]] = []
        step_x = max(1, rw // 24)
        step_y = max(1, rh // 24)
        for sx in range(0, rw, step_x):
            for sy in (1, rh - 2):
                off = (max(0, min(rh - 1, sy)) * rw + sx) * 4
                if rgba[off + 3] >= 16:
                    bg_samples.append((rgba[off], rgba[off + 1], rgba[off + 2]))
        for sy in range(0, rh, step_y):
            for sx in (1, rw - 2):
                off = (sy * rw + max(0, min(rw - 1, sx))) * 4
                if rgba[off + 3] >= 16:
                    bg_samples.append((rgba[off], rgba[off + 1], rgba[off + 2]))

        if not bg_samples:
            bg_samples = [(255, 255, 255)]

        # Cluster border samples into 1 (uniform) or 2 (checkerboard) dominant background colors
        all_neutral_light = all(
            _is_neutral_light(r, g, b, min_val=130, max_chroma=26) for r, g, b in bg_samples
        )
        min_bg_luma = min(min(c) for c in bg_samples)

        # Simple 2-bucket split by luminance to capture both light and dark squares of a checkerboard
        sorted_samples = sorted(bg_samples, key=lambda c: c[0] + c[1] + c[2])
        lo_c = sorted_samples[0]
        hi_c = sorted_samples[-1]
        is_two_tone = max(abs(hi_c[0] - lo_c[0]), abs(hi_c[1] - lo_c[1]), abs(hi_c[2] - lo_c[2])) > 32

        if is_two_tone:
            mid_sum = 0.5 * (sum(lo_c) + sum(hi_c))
            bucket_lo = [c for c in bg_samples if sum(c) <= mid_sum] or [lo_c]
            bucket_hi = [c for c in bg_samples if sum(c) > mid_sum] or [hi_c]
            bg_refs = [
                (
                    sum(c[0] for c in bucket_lo) / len(bucket_lo),
                    sum(c[1] for c in bucket_lo) / len(bucket_lo),
                    sum(c[2] for c in bucket_lo) / len(bucket_lo),
                ),
                (
                    sum(c[0] for c in bucket_hi) / len(bucket_hi),
                    sum(c[1] for c in bucket_hi) / len(bucket_hi),
                    sum(c[2] for c in bucket_hi) / len(bucket_hi),
                ),
            ]
        else:
            bg_refs = [
                (
                    sum(c[0] for c in bg_samples) / len(bg_samples),
                    sum(c[1] for c in bg_samples) / len(bg_samples),
                    sum(c[2] for c in bg_samples) / len(bg_samples),
                )
            ]

        # Precompute background-candidate LUT (32x32x32) for fast candidate classification
        neutral_floor = max(120, min_bg_luma - 22)
        cand_lut = bytearray(32 * 32 * 32)
        li = 0
        for ri in range(32):
            r = (ri * 255) // 31
            for gi in range(32):
                g = (gi * 255) // 31
                for bi in range(32):
                    b = (bi * 255) // 31
                    matched = False
                    if all_neutral_light:
                        mx = r if r >= g else g
                        if b > mx:
                            mx = b
                        mn = r if r <= g else g
                        if b < mn:
                            mn = b
                        if mn >= neutral_floor and (mx - mn) <= 28:
                            matched = True
                    if not matched:
                        for rr, rg, rb in bg_refs:
                            if abs(r - rr) <= 28 and abs(g - rg) <= 28 and abs(b - rb) <= 28:
                                matched = True
                                break
                    cand_lut[li] = 1 if matched else 0
                    li += 1

        rs = rgba[0::4]
        gs = rgba[1::4]
        bs = rgba[2::4]
        is_cand = bytearray(
            1 if (a < 16 or cand_lut[((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)]) else 0
            for r, g, b, a in zip(rs, gs, bs, alphas)
        )

        # Border-connected flood fill (scanline-friendly stack) so interior white lace/pearls stay opaque!
        bg_mask = bytearray(total_px)
        stack: list[int] = []
        last_row_off = (rh - 1) * rw
        for x in range(rw):
            if is_cand[x] and not bg_mask[x]:
                bg_mask[x] = 1
                stack.append(x)
            bot = last_row_off + x
            if is_cand[bot] and not bg_mask[bot]:
                bg_mask[bot] = 1
                stack.append(bot)
        for y in range(1, rh - 1):
            left = y * rw
            if is_cand[left] and not bg_mask[left]:
                bg_mask[left] = 1
                stack.append(left)
            right = left + rw - 1
            if is_cand[right] and not bg_mask[right]:
                bg_mask[right] = 1
                stack.append(right)

        # Fast scanline flood fill (much fewer stack operations than per-pixel BFS)
        while stack:
            seed = stack.pop()
            row_start = (seed // rw) * rw
            row_end = row_start + rw

            # Expand left along scanline
            lx = seed
            while lx > row_start and is_cand[lx - 1] and not bg_mask[lx - 1]:
                lx -= 1
                bg_mask[lx] = 1

            # Expand right along scanline
            rx = seed
            while rx + 1 < row_end and is_cand[rx + 1] and not bg_mask[rx + 1]:
                rx += 1
                bg_mask[rx] = 1

            # Push contiguous runs on row above and row below
            if row_start >= rw:
                in_run = False
                for idx in range(lx - rw, rx - rw + 1):
                    if is_cand[idx] and not bg_mask[idx]:
                        if not in_run:
                            bg_mask[idx] = 1
                            stack.append(idx)
                            in_run = True
                    else:
                        in_run = False
            if row_end < total_px:
                in_run = False
                for idx in range(lx + rw, rx + rw + 1):
                    if is_cand[idx] and not bg_mask[idx]:
                        if not in_run:
                            bg_mask[idx] = 1
                            stack.append(idx)
                            in_run = True
                    else:
                        in_run = False

        # Build alpha buffer: 0 for bg_mask, soft anti-aliased edge on 1px garment boundary, original alpha inside
        alpha_buf = bytearray(alphas)
        for idx in range(total_px):
            if bg_mask[idx]:
                alpha_buf[idx] = 0

        # Only inspect boundary pixels touching background for soft edge feathering
        for y in range(rh):
            row_off = y * rw
            for x in range(rw):
                idx = row_off + x
                if bg_mask[idx]:
                    continue
                if (
                    (x > 0 and bg_mask[idx - 1])
                    or (x + 1 < rw and bg_mask[idx + 1])
                    or (y > 0 and bg_mask[idx - rw])
                    or (y + 1 < rh and bg_mask[idx + rw])
                ):
                    off = idx * 4
                    r, g, b = rgba[off], rgba[off + 1], rgba[off + 2]
                    orig_a = alpha_buf[idx]
                    if all_neutral_light:
                        mn = min(r, g, b)
                        mx = max(r, g, b)
                        dist = max(255 - mn, mx - mn)
                        edge_a = int(round(orig_a * _smoothstep(18.0, 90.0, float(dist))))
                    else:
                        dist = min(
                            max(abs(r - rr), abs(g - rg), abs(b - rb))
                            for rr, rg, rb in bg_refs
                        )
                        edge_a = int(round(orig_a * _smoothstep(18.0, 80.0, float(dist))))
                    alpha_buf[idx] = max(0, min(255, edge_a))

        out_rgba = bytearray(rgba)
        out_rgba[3::4] = alpha_buf
        run_convert(
            [
                "-size", f"{rw}x{rh}",
                "-depth", "8",
                "rgba:-",
                "-background", "none",
                "-gravity", "center",
                "-extent", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}",
                "+repage",
                f"PNG32:{output_rgba_png}",
            ],
            input_bytes=bytes(out_rgba),
        )

        removed_ratio = bg_mask.count(1) / float(total_px)
        mode_name = (
            "border_flood_checkerboard"
            if is_two_tone
            else ("border_flood_neutral" if all_neutral_light else "border_flood_uniform")
        )
        return {
            "mode": mode_name,
            "transparent_ratio": removed_ratio,
        }


# =============================================================================
# Slug, Naming & Catalog Integration
# =============================================================================

def slugify(text: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "_", text.strip().lower()).strip("_")
    return cleaned or "custom_design"


def strip_design_badge(name: str) -> str:
    return re.sub(r"[\s]*(?:✏️|✏|✨)+$", "", name.strip()).strip() or "My Design"


def format_display_name(name: str, *, magic: bool = False) -> str:
    base = strip_design_badge(name)
    return f"{base} ✨" if magic else f"{base} ✏️"


def resolve_pack_dir(pack: str) -> Path:
    candidate = Path(pack)
    if (candidate / "catalog.json").exists():
        return candidate.resolve()
    pack_dir = PACKS_DIR / pack
    if (pack_dir / "catalog.json").exists():
        return pack_dir.resolve()
    raise DrawingImportError(
        f"Could not find catalog.json for pack '{pack}' (checked '{pack_dir}' and '{candidate}')."
    )


def register_catalog_item(
    pack_dir: Path,
    *,
    item_id: str,
    display_name: str,
    layer: str,
    sprite_rel: str,
    thumb_rel: str,
    dry_run: bool = False,
) -> dict:
    """Idempotently add or update a `my_designs` item in `<pack_dir>/catalog.json`."""
    catalog_path = pack_dir / "catalog.json"
    data = json.loads(catalog_path.read_text(encoding="utf-8"))

    valid_layers = data.get("layers", [])
    if layer not in valid_layers:
        raise DrawingImportError(
            f"Invalid --layer '{layer}'. Allowed layers in {pack_dir.name}: {', '.join(valid_layers)}"
        )

    valid_cats = {c.get("id") for c in data.get("categories", [])}
    if "my_designs" not in valid_cats:
        raise DrawingImportError(
            f"Pack '{pack_dir.name}' catalog.json does not define the 'my_designs' category."
        )

    if sprite_rel.startswith("/") or thumb_rel.startswith("/"):
        raise DrawingImportError("Catalog sprite and thumbnail paths must be strictly relative.")

    entry = {
        "id": item_id,
        "category": "my_designs",
        "name": display_name,
        "layers": {
            layer: sprite_rel,
        },
        "thumbnail": thumb_rel,
        "tintable": False,
        "offset": {
            "x": 0,
            "y": 0,
            "scale": 1,
        },
    }

    items: list[dict] = data.setdefault("items", [])
    replaced = False
    for idx, existing in enumerate(items):
        if existing.get("id") == item_id:
            items[idx] = entry
            replaced = True
            break
    if not replaced:
        items.append(entry)

    if not dry_run:
        catalog_path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    return entry


# =============================================================================
# High-Level Pipeline Orchestration
# =============================================================================

def import_drawing(
    input_path: Path,
    *,
    pack: str = "starter-disney",
    name: str | None = None,
    item_id: str | None = None,
    layer: str = "dress",
    corners: Sequence[tuple[float, float]] | None = None,
    no_warp: bool = False,
    paper_threshold: float = 0.86,
    blue_strength: float = 1.0,
    keep_blue: bool = False,
    enhance: bool = True,
    dry_run: bool = False,
    no_catalog: bool = False,
    stylize_prompt: bool = False,
    style: str = "disney",
    notes: str | None = None,
    stylize_out: Path | None = None,
) -> dict[str, object]:
    """Run the full hand-drawn Fashion Designer Sheet import pipeline."""
    if not input_path.exists():
        raise DrawingImportError(f"Input image not found: '{input_path}'")

    pack_dir = resolve_pack_dir(pack)
    raw_name = name or input_path.stem.replace("_", " ").replace("-", " ").title()
    clean_name = strip_design_badge(raw_name)
    slug = slugify(clean_name)
    resolved_id = item_id or f"my_design_{slug}"
    display_name = format_display_name(clean_name, magic=False)

    # Validate layer early even on dry runs
    catalog_data = json.loads((pack_dir / "catalog.json").read_text(encoding="utf-8"))
    if layer not in catalog_data.get("layers", []):
        raise DrawingImportError(
            f"Invalid --layer '{layer}'. Allowed layers: {', '.join(catalog_data.get('layers', []))}"
        )

    detected_corners: tuple[tuple[float, float], ...] | None = None
    if not no_warp:
        detected_corners = tuple(corners) if corners is not None else detect_corner_markers(input_path)

    sprite_rel = f"sprites/my_designs/{slug}.png"
    thumb_rel = f"sprites/my_designs/{slug}_thumb.png"
    sprite_dst = pack_dir / sprite_rel
    thumb_dst = pack_dir / thumb_rel

    with tempfile.TemporaryDirectory(prefix="amystyle_import_") as tmp:
        tmp_dir = Path(tmp)
        unwarped_png = tmp_dir / "unwarped.png"
        sprite_tmp = tmp_dir / f"{slug}.png"
        thumb_tmp = tmp_dir / f"{slug}_thumb.png"

        unwarp_to_canvas(input_path, unwarped_png, corners=detected_corners, no_warp=no_warp)
        stats = remove_paper_and_blue(
            unwarped_png,
            sprite_tmp,
            paper_threshold=paper_threshold,
            blue_strength=blue_strength,
            keep_blue=keep_blue,
            enhance=enhance,
        )
        generate_thumbnail(sprite_tmp, thumb_tmp)

        if not dry_run:
            sprite_dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(sprite_tmp, sprite_dst)
            shutil.copyfile(thumb_tmp, thumb_dst)

    catalog_entry: dict | None = None
    if not no_catalog:
        catalog_entry = register_catalog_item(
            pack_dir,
            item_id=resolved_id,
            display_name=display_name,
            layer=layer,
            sprite_rel=sprite_rel,
            thumb_rel=thumb_rel,
            dry_run=dry_run,
        )

    prompt_text: str | None = None
    prompt_path: Path | None = None
    if stylize_prompt:
        prompt_text = build_stylization_prompt(
            clean_name,
            style=style,
            layer=layer,
            notes=notes,
            sprite_filename=f"{slug}.png",
        )
        prompt_path = stylize_out if stylize_out is not None else (sprite_dst.parent / f"{slug}_stylize_prompt.txt")
        if not dry_run:
            prompt_path.parent.mkdir(parents=True, exist_ok=True)
            prompt_path.write_text(prompt_text, encoding="utf-8")

    return {
        "id": resolved_id,
        "slug": slug,
        "name": display_name,
        "layer": layer,
        "pack_dir": pack_dir,
        "sprite_path": sprite_dst,
        "thumb_path": thumb_dst,
        "sprite_rel": sprite_rel,
        "thumb_rel": thumb_rel,
        "corners": detected_corners,
        "stats": stats,
        "catalog_entry": catalog_entry,
        "prompt_text": prompt_text,
        "prompt_path": prompt_path,
        "dry_run": dry_run,
    }


def import_magic_stylized(
    stylized_path: Path,
    *,
    pack: str = "starter-disney",
    name: str | None = None,
    item_id: str | None = None,
    layer: str = "dress",
    dry_run: bool = False,
    no_catalog: bool = False,
) -> dict[str, object]:
    """Re-import an AI-stylized image into AmyStyle as '<Name> ✨'."""
    if not stylized_path.exists():
        raise DrawingImportError(f"Stylized image not found: '{stylized_path}'")

    pack_dir = resolve_pack_dir(pack)
    raw_name = name or re.sub(r"_magic$", "", stylized_path.stem).replace("_", " ").replace("-", " ").title()
    clean_name = strip_design_badge(raw_name)
    slug = slugify(clean_name)
    resolved_id = item_id or f"my_design_{slug}_magic"
    display_name = format_display_name(clean_name, magic=True)

    catalog_data = json.loads((pack_dir / "catalog.json").read_text(encoding="utf-8"))
    if layer not in catalog_data.get("layers", []):
        raise DrawingImportError(
            f"Invalid --layer '{layer}'. Allowed layers: {', '.join(catalog_data.get('layers', []))}"
        )

    sprite_rel = f"sprites/my_designs/{slug}_magic.png"
    thumb_rel = f"sprites/my_designs/{slug}_magic_thumb.png"
    sprite_dst = pack_dir / sprite_rel
    thumb_dst = pack_dir / thumb_rel

    with tempfile.TemporaryDirectory(prefix="amystyle_magic_out_") as tmp:
        tmp_dir = Path(tmp)
        sprite_tmp = tmp_dir / f"{slug}_magic.png"
        thumb_tmp = tmp_dir / f"{slug}_magic_thumb.png"

        stats = import_stylized_image(stylized_path, sprite_tmp)
        generate_thumbnail(sprite_tmp, thumb_tmp)

        if not dry_run:
            sprite_dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(sprite_tmp, sprite_dst)
            shutil.copyfile(thumb_tmp, thumb_dst)

    catalog_entry: dict | None = None
    if not no_catalog:
        catalog_entry = register_catalog_item(
            pack_dir,
            item_id=resolved_id,
            display_name=display_name,
            layer=layer,
            sprite_rel=sprite_rel,
            thumb_rel=thumb_rel,
            dry_run=dry_run,
        )

    return {
        "id": resolved_id,
        "slug": slug,
        "name": display_name,
        "layer": layer,
        "pack_dir": pack_dir,
        "sprite_path": sprite_dst,
        "thumb_path": thumb_dst,
        "sprite_rel": sprite_rel,
        "thumb_rel": thumb_rel,
        "stats": stats,
        "catalog_entry": catalog_entry,
        "dry_run": dry_run,
    }


# =============================================================================
# Synthetic Sheet Generator & Self-Test
# =============================================================================

def synthesize_test_sheet(
    out_path: Path,
    *,
    skew_targets: Sequence[tuple[float, float]] | None = None,
    paper_color: str = "#f6f0e6",
    include_dress: bool = True,
) -> tuple[tuple[float, float], ...]:
    """Synthesize a realistic Fashion Designer Sheet photo using ImageMagick for self-test & unit tests."""
    # Draw markers at exact shared geometry positions, non-photo blue silhouette & guides, and a dress
    # Marker rects: TL(22..77, 22..77), TR(1146..1201, 22..77), BR(1146..1201, 1658..1713), BL(22..77, 1658..1713)
    draw_cmds = [
        # 4 crisp black 56x56 corner registration squares
        "-fill", "#000000", "-stroke", "none",
        "-draw", "rectangle 22,22 77,77 rectangle 1146,22 1201,77 rectangle 1146,1658 1201,1713 rectangle 22,1658 77,1713",
        # Non-photo blue horizontal fit guides inside the 1024x1536 canvas (+100,+100)
        "-fill", "none", "-stroke", "#85caff", "-strokewidth", "3",
        "-draw", "line 130,605 1090,605 line 130,808 1090,808 line 130,925 1090,925 line 130,1210 1090,1210",
        # Non-photo blue head + body silhouette (shifted by +100,+100)
        "-fill", "#b9e0ff", "-stroke", "#7ec4ff", "-strokewidth", "4",
        "-draw", "ellipse 612,415 105,125 0,360",
        "-draw", "rectangle 545,605 679,925",
        "-draw", "rectangle 530,925 585,1490 rectangle 639,925 694,1490",
    ]
    if include_dress:
        # Colorful hand-drawn pink-and-gold princess dress over torso & skirt (canvas y=540..1180 -> sheet y=640..1280)
        draw_cmds.extend(
            [
                "-fill", "#eb6ca8", "-stroke", "#8a2d62", "-strokewidth", "7",
                "-draw", "polygon 555,640 669,640 682,810 780,1260 444,1260 542,810",
                # Golden waist sash & star accent
                "-fill", "#f5c443", "-stroke", "#b88616", "-strokewidth", "4",
                "-draw", "rectangle 535,792 689,828",
                "-draw", "circle 612,1010 612,1045",
            ]
        )

    cmd = ["-size", f"{SHEET_WIDTH}x{SHEET_HEIGHT}", f"xc:{paper_color}", *draw_cmds]
    if skew_targets is not None:
        coord_pairs = " ".join(
            f"{sx:.1f},{sy:.1f} {tx:.1f},{ty:.1f}"
            for (sx, sy), (tx, ty) in zip(TARGET_MARKERS, skew_targets)
        )
        cmd.extend(
            [
                "-virtual-pixel", "Edge",
                "-define", f"distort:viewport={SHEET_WIDTH}x{SHEET_HEIGHT}+0+0",
                "-distort", "Perspective", coord_pairs,
                "+repage",
            ]
        )
        expected = tuple((float(x), float(y)) for x, y in skew_targets)
    else:
        expected = TARGET_MARKERS

    cmd.append(str(out_path))
    run_convert(cmd)
    return expected


def sample_rgba_pixel(png_path: Path, x: int, y: int) -> tuple[int, int, int, int]:
    """Read a single RGBA pixel from a PNG via ImageMagick."""
    raw = run_convert(
        [str(png_path), "-crop", f"1x1+{x}+{y}", "+repage", "-alpha", "set", "-depth", "8", "rgba:-"]
    )
    if len(raw) < 4:
        raise DrawingImportError(f"Could not read pixel ({x},{y}) from '{png_path}'.")
    return raw[0], raw[1], raw[2], raw[3]


def _make_temp_pack(tmp_root: Path) -> Path:
    """Create a minimal self-contained AmyStyle pack inside tmp_root for isolated validation."""
    pack_dir = tmp_root / "assets" / "packs" / "test-pack"
    (pack_dir / "sprites" / "my_designs").mkdir(parents=True, exist_ok=True)
    catalog = {
        "packId": "test-pack",
        "name": "Self-Test Pack",
        "version": "1.0.0",
        "canvas": {"width": CANVAS_WIDTH, "height": CANVAS_HEIGHT},
        "petCanvas": {"width": 420, "height": 420},
        "layers": [
            "background", "hair_back", "back_accessory", "body", "face",
            "socks", "shoes", "bottom", "top", "dress", "outerwear",
            "hair_front", "accessory", "pet", "pet_accessory", "stickers",
        ],
        "palettes": {"outfit": [{"name": "Pink", "hex": "#eb6ca8"}]},
        "categories": [
            {"id": "dress", "label": "Dresses", "icon": "👗", "replaces": ["my_designs"]},
            {"id": "my_designs", "label": "My Designs", "icon": "✏️", "replaces": ["dress"]},
        ],
        "defaultOutfit": {"equipped": {"dress": None, "my_designs": None}},
        "items": [],
    }
    (pack_dir / "catalog.json").write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf-8")
    return pack_dir


def run_self_test() -> int:
    """Run an end-to-end self-test in an isolated TemporaryDirectory (leaves repo untouched)."""
    ensure_imagemagick()
    tools_dir = str(Path(__file__).resolve().parent)
    if tools_dir not in sys.path:
        sys.path.insert(0, tools_dir)
    import validate_pack  # type: ignore

    with tempfile.TemporaryDirectory(prefix="amystyle_selftest_") as tmp:
        tmp_root = Path(tmp)
        pack_dir = _make_temp_pack(tmp_root)
        photo_path = tmp_root / "skewed_photo.png"

        # 1. Synthesize a perspective-skewed warm-paper sheet with 4 markers, blue guides, and pink/gold dress
        skew_targets = (
            (84.0, 96.0),
            (1136.0, 68.0),
            (1152.0, 1648.0),
            (66.0, 1662.0),
        )
        expected_corners = synthesize_test_sheet(photo_path, skew_targets=skew_targets)

        # 2. Run full import + stylization prompt generation
        res = import_drawing(
            photo_path,
            pack=str(pack_dir),
            name="Starlight Rose Gown",
            layer="dress",
            stylize_prompt=True,
            style="disney",
            notes="sparkly golden sash and rose skirt",
        )

        # 3. Verify corner detection accuracy
        detected = res["corners"]
        assert isinstance(detected, tuple) and len(detected) == 4
        max_corner_err = max(
            math.hypot(dx - ex, dy - ey)
            for (dx, dy), (ex, ey) in zip(detected, expected_corners)
        )
        if max_corner_err > 5.0:
            raise AssertionError(f"Corner detection error too high: {max_corner_err:.2f}px")

        # 4. Verify output PNG dimensions
        sprite_path = Path(res["sprite_path"])
        thumb_path = Path(res["thumb_path"])
        assert read_png_dimensions(sprite_path) == (CANVAS_WIDTH, CANVAS_HEIGHT)
        assert read_png_dimensions(thumb_path) == (THUMB_SIZE, THUMB_SIZE)

        # 5. Verify transparency on paper & non-photo blue areas, and opacity on dress pixels
        paper_px = sample_rgba_pixel(sprite_path, 120, 120)
        blue_head_px = sample_rgba_pixel(sprite_path, 512, 315)
        blue_leg_px = sample_rgba_pixel(sprite_path, 456, 1260)
        dress_bodice_px = sample_rgba_pixel(sprite_path, 512, 620)
        dress_sash_px = sample_rgba_pixel(sprite_path, 512, 710)
        dress_skirt_px = sample_rgba_pixel(sprite_path, 512, 1020)

        if paper_px[3] > 10:
            raise AssertionError(f"Paper background should be transparent, got alpha={paper_px[3]}")
        if blue_head_px[3] > 20:
            raise AssertionError(f"Non-photo blue silhouette should vanish, got alpha={blue_head_px[3]}")
        if blue_leg_px[3] > 20:
            raise AssertionError(f"Non-photo blue leg guide should vanish, got alpha={blue_leg_px[3]}")
        for label, px in (("bodice", dress_bodice_px), ("sash", dress_sash_px), ("skirt", dress_skirt_px)):
            if px[3] < 220:
                raise AssertionError(f"Dress {label} pixel should be opaque, got RGBA={px}")

        # 6. Verify stylization prompt file & contents
        prompt_path = Path(res["prompt_path"])
        prompt_text = prompt_path.read_text(encoding="utf-8")
        for needle in ("1024×1536", "ISOLATED GARMENT ONLY", "Starlight Rose Gown", "sparkly golden sash"):
            if needle not in prompt_text:
                raise AssertionError(f"Stylization prompt missing expected content: '{needle}'")

        # 7. Verify --import-stylized round-trip with a solid-white-background AI output
        magic_input = tmp_root / "ai_magic_output.png"
        run_convert(
            [
                "-size", f"{CANVAS_WIDTH}x{CANVAS_HEIGHT}", "xc:#ffffff",
                "-fill", "#e85da0", "-stroke", "#8f2c60", "-strokewidth", "6",
                "-draw", "polygon 455,540 569,540 680,1180 344,1180",
                # White interior pearl detail that MUST stay opaque under border flood fill!
                "-fill", "#ffffff", "-stroke", "none",
                "-draw", "circle 512,720 512,742",
                f"PNG24:{magic_input}",
            ]
        )
        magic_res = import_magic_stylized(
            magic_input,
            pack=str(pack_dir),
            name="Starlight Rose Gown",
            layer="dress",
        )
        magic_sprite = Path(magic_res["sprite_path"])
        assert read_png_dimensions(magic_sprite) == (CANVAS_WIDTH, CANVAS_HEIGHT)
        assert sample_rgba_pixel(magic_sprite, 50, 50)[3] == 0
        assert sample_rgba_pixel(magic_sprite, 512, 900)[3] > 230
        assert sample_rgba_pixel(magic_sprite, 512, 720)[3] > 230  # interior white pearl preserved!
        assert magic_res["name"] == "Starlight Rose Gown ✨"

        # 8. Validate the temporary catalog with tools/validate_pack.py
        errors: list[str] = []
        orig_root = validate_pack.ROOT
        try:
            validate_pack.ROOT = tmp_root
            validate_pack.validate_catalog(pack_dir / "catalog.json", False, errors)
        finally:
            validate_pack.ROOT = orig_root

        if errors:
            raise AssertionError(f"validate_pack failed on temp catalog: {errors}")

        print(
            f"SELF-TEST OK: corner_err={max_corner_err:.2f}px, "
            f"sprite={CANVAS_WIDTH}x{CANVAS_HEIGHT}, thumb={THUMB_SIZE}x{THUMB_SIZE}, "
            f"paper_alpha={paper_px[3]}, blue_alpha={blue_head_px[3]}, "
            f"dress_alpha={dress_skirt_px[3]}, magic_bg_alpha=0, "
            f"catalog=2 valid items ({res['name']} & {magic_res['name']})."
        )
        return 0


# =============================================================================
# CLI Entrypoint
# =============================================================================

def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="import_drawing.py",
        description="Import a photographed AmyStyle Fashion Designer Sheet into My Designs, "
        "generate a Disney Magic AI stylization prompt, or re-import an AI-stylized outfit.",
    )
    parser.add_argument("input", nargs="?", type=Path, help="Path to photographed/scanned drawing image")
    parser.add_argument("--pack", default="starter-disney", help="Pack name under assets/packs/ or path to pack dir (default: starter-disney)")
    parser.add_argument("--name", default=None, help="Display name for the outfit (e.g. 'Butterfly Gown')")
    parser.add_argument("--id", dest="item_id", default=None, help="Custom catalog item id (default: my_design_<slug>)")
    parser.add_argument("--layer", default="dress", help="Target AmyStyle wardrobe layer (default: dress)")
    parser.add_argument("--corners", default=None, help="Manual 4 marker centroids: x1,y1,x2,y2,x3,y3,x4,y4 (TL,TR,BR,BL)")
    parser.add_argument("--no-warp", action="store_true", help="Skip marker detection & perspective unwarp for already-aligned images")
    parser.add_argument("--paper-threshold", type=float, default=0.86, help="Paper removal threshold in [0.50..0.99] (default: 0.86)")
    parser.add_argument("--blue-strength", type=float, default=1.0, help="Non-photo blue removal strength (default: 1.0, 0 disables)")
    parser.add_argument("--keep-blue", action="store_true", help="Keep light-blue ink (disable non-photo blue removal)")
    parser.add_argument("--enhance", action=argparse.BooleanOptionalAction, default=True, help="Gently boost pencil/crayon saturation (default: on)")
    parser.add_argument("--dry-run", action="store_true", help="Run processing & validation without writing pack files or catalog.json")
    parser.add_argument("--no-catalog", action="store_true", help="Write sprite & thumbnail without modifying catalog.json")

    # Disney Magic AI Stylization Prompt & Re-Import
    parser.add_argument("--stylize-prompt", action="store_true", help="Generate & save a ready-to-paste Disney Magic AI stylization prompt")
    parser.add_argument("--prompt-only", action="store_true", help="Generate & print a stylization prompt without running image import")
    parser.add_argument("--style", choices=tuple(STYLE_PRESETS.keys()), default="disney", help="Stylization art style preset (default: disney)")
    parser.add_argument("--notes", default=None, help="Child's own creative notes to weave into the AI stylization prompt")
    parser.add_argument("--stylize-out", type=Path, default=None, help="Optional file path to save the stylization prompt")
    parser.add_argument("--import-stylized", type=Path, default=None, help="Re-import an AI-stylized PNG/JPG/WebP back into My Designs as '<Name> ✨'")

    parser.add_argument("--self-test", action="store_true", help="Run self-contained synthetic end-to-end verification in a temp directory")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    try:
        if args.self_test:
            return run_self_test()

        if args.prompt_only:
            design_name = args.name or (args.input.stem.replace("_", " ").title() if args.input else "My Magical Outfit")
            prompt_text = build_stylization_prompt(
                design_name,
                style=args.style,
                layer=args.layer,
                notes=args.notes,
                sprite_filename=f"{slugify(strip_design_badge(design_name))}.png",
            )
            print(prompt_text)
            if args.stylize_out and not args.dry_run:
                args.stylize_out.parent.mkdir(parents=True, exist_ok=True)
                args.stylize_out.write_text(prompt_text, encoding="utf-8")
                print(f"Saved stylization prompt to: {args.stylize_out}", file=sys.stderr)
            return 0

        if args.import_stylized is not None:
            res = import_magic_stylized(
                args.import_stylized,
                pack=args.pack,
                name=args.name,
                item_id=args.item_id,
                layer=args.layer,
                dry_run=args.dry_run,
                no_catalog=args.no_catalog,
            )
            prefix = "[DRY RUN] " if args.dry_run else ""
            print(f"{prefix}Imported stylized design: {res['name']} (id={res['id']})")
            print(f"  Sprite:    {res['sprite_path']}")
            print(f"  Thumbnail: {res['thumb_path']}")
            print(f"  Mode:      {res['stats']['mode']}")
            return 0

        if args.input is None:
            parser.error("Provide an input image path, --import-stylized <path>, --prompt-only, or --self-test.")

        manual_corners = parse_corners_arg(args.corners) if args.corners else None
        res = import_drawing(
            args.input,
            pack=args.pack,
            name=args.name,
            item_id=args.item_id,
            layer=args.layer,
            corners=manual_corners,
            no_warp=args.no_warp,
            paper_threshold=args.paper_threshold,
            blue_strength=args.blue_strength,
            keep_blue=args.keep_blue,
            enhance=args.enhance,
            dry_run=args.dry_run,
            no_catalog=args.no_catalog,
            stylize_prompt=args.stylize_prompt,
            style=args.style,
            notes=args.notes,
            stylize_out=args.stylize_out,
        )

        prefix = "[DRY RUN] " if args.dry_run else ""
        print(f"{prefix}Imported hand-drawn design: {res['name']} (id={res['id']})")
        print(f"  Sprite:    {res['sprite_path']}")
        print(f"  Thumbnail: {res['thumb_path']}")
        print(f"  Layer:     {res['layer']}")
        if res["corners"]:
            pts_str = ", ".join(f"({x:.1f},{y:.1f})" for x, y in res["corners"])
            print(f"  Corners:   {pts_str}")
        if res["prompt_text"]:
            print()
            print(res["prompt_text"])
            if res["prompt_path"] and not args.dry_run:
                print(f"Saved stylization prompt to: {res['prompt_path']}")
        return 0

    except DrawingImportError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
