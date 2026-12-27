# -*- coding: utf-8 -*-
"""Generate an N-frame contact sheet JPEG for mandatory visual inspection."""
import argparse
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def make_sheet(mp4_path, out_jpg, count=24, cols=4, tile_w=460):
    cap = cv2.VideoCapture(mp4_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    tile_h = max(120, int(round(tile_w * (h / max(1, w)))))

    indices = np.linspace(0, max(0, total - 1), count).astype(int)
    rows = math.ceil(count / cols)
    pad = 8
    label_h = 22
    header_h = 34

    canvas_w = cols * tile_w + (cols + 1) * pad
    canvas_h = header_h + rows * (tile_h + label_h) + (rows + 1) * pad
    sheet = Image.new("RGB", (canvas_w, canvas_h), (12, 14, 13))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 15)
        font_h = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 19)
    except Exception:
        font = ImageFont.load_default()
        font_h = font

    title = f"{os.path.basename(mp4_path)} | {w}x{h} @ {fps:.1f}fps | {total / fps:.2f}s | {count}帧视觉抽检拼图"
    draw.text((pad, 6), title, fill=(43, 255, 150), font=font_h)

    for i, fi in enumerate(indices):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        im = Image.fromarray(rgb).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        r, c = divmod(i, cols)
        x = pad + c * (tile_w + pad)
        y = header_h + pad + r * (tile_h + label_h + pad)
        sheet.paste(im, (x, y))
        draw.rectangle([x, y + tile_h, x + tile_w, y + tile_h + label_h], fill=(20, 24, 22))
        draw.text((x + 6, y + tile_h + 2), f"#{i + 1:02d}  {fi / fps:05.2f}s (f{fi})", fill=(215, 228, 222), font=font)

    cap.release()
    os.makedirs(os.path.dirname(os.path.abspath(out_jpg)), exist_ok=True)
    sheet.save(out_jpg, quality=92)
    print(f"Saved preview sheet: {out_jpg} ({canvas_w}x{canvas_h})")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("output")
    ap.add_argument("--count", type=int, default=24)
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--tile-w", type=int, default=460)
    args = ap.parse_args()
    make_sheet(args.video, args.output, args.count, args.cols, args.tile_w)
