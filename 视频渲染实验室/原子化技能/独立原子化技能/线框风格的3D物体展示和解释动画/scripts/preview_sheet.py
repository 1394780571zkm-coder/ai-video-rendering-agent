# -*- coding: utf-8 -*-
"""Generate crisp 15/20/24-frame review contact sheets from any rendered MP4.
Note: Timestamp labels appear ONLY on this review sheet, NEVER inside the MP4!
Usage:
  python scripts/preview_sheet.py <video.mp4> <out.jpg> [--count 24] [--cols 4] [--title "标题"]
"""
import argparse
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def get_font(sz):
    for fp in (r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\arial.ttf"):
        if os.path.exists(fp):
            return ImageFont.truetype(fp, sz)
    return ImageFont.load_default()


def build_sheet(mp4_path, out_path, count=24, cols=4, cell_w=420, title=None):
    cap = cv2.VideoCapture(mp4_path)
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    dur = total / fps
    aspect = w / max(1, h)
    cell_h = max(120, int(round(cell_w / aspect)))
    if aspect < 0.8:
        cell_w = 240
        cell_h = int(round(cell_w / aspect))
        cols = max(cols, 5)

    indices = np.linspace(max(0, int(total * 0.015)), max(0, total - 2), count).astype(int)
    rows = math.ceil(count / cols)
    pad, hdr_h, cap_h = 10, 48, 22
    W = pad + cols * (cell_w + pad)
    H = hdr_h + pad + rows * (cell_h + pad + cap_h)

    sheet = Image.new("RGB", (W, H), (14, 15, 18))
    dr = ImageDraw.Draw(sheet)
    dr.rectangle([0, 0, W, hdr_h], fill=(22, 24, 29))
    hdr = title or f"{os.path.basename(mp4_path)} | {w}x{h} @ {fps:.1f}fps | {dur:.2f}s | {count} 帧审图拼图"
    dr.text((14, 12), hdr, fill=(238, 242, 246), font=get_font(19))
    fc = get_font(13)

    for i, fi in enumerate(indices):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        r, c = divmod(i, cols)
        x = pad + c * (cell_w + pad)
        y = hdr_h + pad + r * (cell_h + pad + cap_h)
        im = Image.fromarray(rgb).resize((cell_w, cell_h), Image.Resampling.LANCZOS)
        sheet.paste(im, (x, y))
        dr.rectangle([x, y, x + cell_w - 1, y + cell_h - 1], outline=(58, 63, 70), width=1)
        t_s = fi / fps
        dr.text((x + 4, y + cell_h + 3), f"#{i+1:02d}  {t_s:05.2f}s (f{fi})", fill=(70, 240, 168), font=fc)

    cap.release()
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    sheet.save(out_path, quality=92)
    print(f"Saved preview sheet: {out_path} ({W}x{H}, {count} frames)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("output")
    ap.add_argument("--count", type=int, default=24)
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--cell-w", type=int, default=400)
    ap.add_argument("--title", default=None)
    args = ap.parse_args()
    build_sheet(args.video, args.output, args.count, args.cols, args.cell_w, args.title)


if __name__ == "__main__":
    main()
