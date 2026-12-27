# -*- coding: utf-8 -*-
"""Generate a crisp timestamped multi-frame contact sheet for mandatory visual review.
Usage:
  python scripts/preview_sheet.py <video.mp4> <out.jpg> [--count 24] [--cols 4]
"""
import argparse
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw


def make_sheet(mp4_path, out_path, count=20, cols=4, tile_w=480):
    cap = cv2.VideoCapture(mp4_path)
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {mp4_path}")
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    if total <= 0:
        raise RuntimeError("Empty video")

    tile_h = max(120, int(round(tile_w * h / max(1, w))))
    indices = np.linspace(0, max(0, total - 1), count).astype(int)
    rows = math.ceil(len(indices) / cols)
    sheet = Image.new("RGB", (cols * tile_w, rows * tile_h), (24, 24, 26))

    for i, fi in enumerate(indices):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        im = Image.fromarray(rgb).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        d = ImageDraw.Draw(im)
        t_sec = fi / fps
        label = f"#{i+1:02d}  {t_sec:05.2f}s (f{fi:03d})"
        d.rectangle([6, 6, 178, 28], fill=(20, 20, 22))
        d.text((12, 10), label, fill=(255, 240, 120))
        r, c = divmod(i, cols)
        sheet.paste(im, (c * tile_w, r * tile_h))

    cap.release()
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    sheet.save(out_path, quality=93)
    print(f"[preview_sheet] Saved {len(indices)}-frame sheet ({cols}x{rows}) -> {out_path}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("output")
    ap.add_argument("--count", type=int, default=20)
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--tile-w", type=int, default=480)
    args = ap.parse_args()
    make_sheet(args.video, args.output, args.count, args.cols, args.tile_w)


if __name__ == "__main__":
    main()
