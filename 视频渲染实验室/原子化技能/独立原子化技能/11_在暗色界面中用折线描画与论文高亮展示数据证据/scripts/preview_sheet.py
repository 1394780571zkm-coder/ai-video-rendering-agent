# -*- coding: utf-8 -*-
"""Generate a 24-frame visual review contact sheet from any rendered MP4.
Usage:
  python scripts/preview_sheet.py <video.mp4> [output.jpg] [--frames 24] [--cols 4]
"""
import argparse
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def make_preview_sheet(mp4_path, out_path, num_frames=24, cols=4):
    cap = cv2.VideoCapture(mp4_path)
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {mp4_path}")
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

    aspect = w / max(1, h)
    cell_w = 480 if aspect >= 1.2 else (360 if aspect >= 0.85 else 270)
    cell_h = max(120, int(round(cell_w / aspect)))
    rows = (num_frames + cols - 1) // cols

    indices = np.linspace(max(0, int(total * 0.015)), max(0, total - 2), num_frames).astype(int)
    sheet = Image.new("RGB", (cols * cell_w, rows * cell_h), (11, 13, 16))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/consolab.ttf", 16)
    except Exception:
        font = ImageFont.load_default()

    for idx, fi in enumerate(indices):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        im = Image.fromarray(rgb).resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        r_i, c_i = divmod(idx, cols)
        x0, y0 = c_i * cell_w, r_i * cell_h
        sheet.paste(im, (x0, y0))
        lbl = f"#{idx+1:02d} {fi / fps:05.2f}s"
        draw.rectangle([x0 + 6, y0 + 6, x0 + 132, y0 + 28], fill=(0, 0, 0))
        draw.text((x0 + 10, y0 + 8), lbl, fill=(46, 232, 142), font=font)

    cap.release()
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    sheet.save(out_path, quality=92)
    print(f"Saved preview sheet ({num_frames} frames, {w}x{h}): {out_path}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("video")
    parser.add_argument("output", nargs="?", default=None)
    parser.add_argument("--frames", type=int, default=24)
    parser.add_argument("--cols", type=int, default=4)
    args = parser.parse_args()
    out = args.output or os.path.splitext(args.video)[0] + "_24帧审图.jpg"
    make_preview_sheet(args.video, out, args.frames, args.cols)


if __name__ == "__main__":
    main()
