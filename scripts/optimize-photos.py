#!/usr/bin/env python3
"""
Optimize oversized gallery photos in photos/ for fast mobile loading.

Resizes full-size JPEGs wider/taller than 1600px down to 1600px on the longest
edge (preserving EXIF orientation via ImageOps.exif_transpose so portrait phone
photos never rotate sideways), strips GPS/EXIF metadata, and re-encodes as
progressive JPEG (quality 82).

Skips photos/thumbs/ (already thumbnails) and only replaces a file when the
optimized output is at least 10% smaller — so already-optimized images are
never re-compressed.

Usage:
    python3 scripts/optimize-photos.py --dry-run
    python3 scripts/optimize-photos.py
"""

import argparse
import io
import pathlib
import sys
from PIL import Image, ImageOps

ROOT = pathlib.Path(__file__).resolve().parent.parent
PHOTOS_DIR = ROOT / "photos"

MAX_EDGE = 1600
QUALITY = 82
MIN_SAVINGS_RATIO = 0.10  # only rewrite if at least 10% smaller


def optimize_one(path, dry_run=False):
    before = path.stat().st_size
    with Image.open(path) as raw:
        img = ImageOps.exif_transpose(raw)
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        w, h = img.size
        if max(w, h) > MAX_EDGE:
            img.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=QUALITY, optimize=True, progressive=True)
        out_bytes = buf.getvalue()

    after = len(out_bytes)
    if after >= before * (1.0 - MIN_SAVINGS_RATIO):
        return before, before, False

    if not dry_run:
        path.write_bytes(out_bytes)
    return before, after, True


def main():
    ap = argparse.ArgumentParser(description="Optimize oversized JPEGs under photos/.")
    ap.add_argument("--dry-run", action="store_true", help="Report savings without writing files.")
    args = ap.parse_args()

    total_before = total_after = changed = 0
    for path in sorted(PHOTOS_DIR.rglob("*")):
        if not path.is_file() or "thumbs" in path.parts:
            continue
        if path.suffix.lower() not in (".jpg", ".jpeg"):
            continue
        before, after, did_change = optimize_one(path, dry_run=args.dry_run)
        total_before += before
        total_after += after
        if did_change:
            changed += 1

    saved = total_before - total_after
    pct = (saved / total_before * 100) if total_before else 0
    mode = " (dry run)" if args.dry_run else ""
    print(
        f"Optimized {changed} photo(s){mode}: "
        f"{total_before/1e6:.1f} MB -> {total_after/1e6:.1f} MB "
        f"(saved {saved/1e6:.1f} MB, -{pct:.0f}%)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
