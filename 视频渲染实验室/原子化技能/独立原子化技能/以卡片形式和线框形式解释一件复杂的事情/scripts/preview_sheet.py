# -*- coding: utf-8 -*-
"""Generate a clean labeled 15/24-frame contact sheet for mandatory visual inspection,
or a 3-video cross-domain comparison collage.

Usage:
  python scripts/preview_sheet.py <video.mp4> <out.jpg> [--count 24] [--cols 4] [--title "标题"]
  python scripts/preview_sheet.py --collage v1.mp4 v2.mp4 v3.mp4 --labels "题材1" "题材2" "题材3" --out out.jpg
"""
import argparse
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

def load_font(size):
    for p in (r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\consola.ttf"):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()

def build_sheet(video_path, out_path, count=24, cols=4, tile_w=460, title=None):
    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    dur = total / fps
    if total <= 0:
        raise RuntimeError(f"Cannot read video frames: {video_path}")

    # For portrait videos, keep tile height reasonable and use more columns if not forced
    tile_h = int(round(tile_w * h / w))
    if h > w and tile_h > 440:
        tile_h = 440
        tile_w = int(round(tile_h * w / h))

    indices = np.linspace(max(1, int(total * 0.015)), max(1, total - 2), count).astype(int)
    rows = math.ceil(count / cols)
    hdr = 48
    pad = 8
    bar_h = 24
    cw = cols * tile_w + (cols + 1) * pad
    ch = hdr + rows * (tile_h + bar_h) + (rows + 1) * pad
    img = Image.new("RGB", (cw, ch), (11, 9, 8))
    draw = ImageDraw.Draw(img)
    ft_t = load_font(20)
    ft_s = load_font(13)
    label_text = title or f"{os.path.basename(video_path)} | {w}x{h} · {fps:.1f}fps · {dur:.2f}s ({count}帧抽检)"
    draw.text((pad + 4, 12), label_text, fill=(242, 233, 223), font=ft_t)

    for i, fi in enumerate(indices):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            continue
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        tile = Image.fromarray(rgb).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        r, c = i // cols, i % cols
        x0 = pad + c * (tile_w + pad)
        y0 = hdr + pad + r * (tile_h + bar_h + pad)
        img.paste(tile, (x0, y0))
        draw.rectangle([x0, y0, x0 + tile_w - 1, y0 + tile_h - 1], outline=(58, 46, 38), width=1)
        draw.rectangle([x0, y0 + tile_h, x0 + tile_w, y0 + tile_h + bar_h], fill=(22, 18, 15))
        t_s = fi / fps
        draw.text((x0 + 8, y0 + tile_h + 4), f"#{i+1:02d}  t={t_s:05.2f}s  f={fi:03d} ({fi/max(1,total-1)*100:04.1f}%)", fill=(236, 150, 88), font=ft_s)
    cap.release()
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    img.save(out_path, quality=92)
    print(f"Saved sheet: {out_path} ({cw}x{ch}, {count} frames)")

def build_collage(videos, labels, out_path, per_row=6, tile_w=360):
    fracs = [0.09, 0.16, 0.27, 0.45, 0.58, 0.94] if per_row == 6 else list(np.linspace(0.08, 0.94, per_row))
    tile_h = int(round(tile_w * 9 / 16))
    pad = 8
    hdr = 52
    row_hdr = 32
    cw = per_row * tile_w + (per_row + 1) * pad
    ch = hdr + len(videos) * (row_hdr + tile_h + 22 + pad) + pad
    img = Image.new("RGB", (cw, ch), (11, 9, 8))
    draw = ImageDraw.Draw(img)
    ft_t = load_font(22)
    ft_r = load_font(16)
    ft_s = load_font(12)
    draw.text((pad + 4, 12), "三题材跨领域原创成片关键帧对比拼图｜以卡片形式和线框形式解释一件复杂的事情", fill=(245, 232, 214), font=ft_t)

    y_cur = hdr
    for vi, vp in enumerate(videos):
        cap = cv2.VideoCapture(vp)
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        fps = float(cap.get(cv2.CAP_PROP_FPS)) or 30.0
        lbl = labels[vi] if vi < len(labels) else os.path.basename(vp)
        draw.text((pad + 4, y_cur + 6), f"0{vi+1}  {lbl}  ({total/fps:.1f}s)", fill=(238, 158, 96), font=ft_r)
        y_row = y_cur + row_hdr
        for ci, fr in enumerate(fracs):
            fi = min(total - 1, max(0, int(round(fr * (total - 1)))))
            cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
            ok, bgr = cap.read()
            if not ok:
                continue
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            tile = Image.fromarray(rgb).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
            x0 = pad + ci * (tile_w + pad)
            img.paste(tile, (x0, y_row))
            draw.rectangle([x0, y_row, x0 + tile_w - 1, y_row + tile_h - 1], outline=(62, 50, 42), width=1)
            draw.rectangle([x0, y_row + tile_h, x0 + tile_w, y_row + tile_h + 22], fill=(22, 18, 15))
            draw.text((x0 + 6, y_row + tile_h + 4), f"t={fi/fps:05.2f}s ({fr*100:02.0f}%)", fill=(214, 198, 182), font=ft_s)
        cap.release()
        y_cur += row_hdr + tile_h + 22 + pad

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    img.save(out_path, quality=93)
    print(f"Saved collage: {out_path} ({cw}x{ch})")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("positional", nargs="*")
    ap.add_argument("--count", type=int, default=24)
    ap.add_argument("--cols", type=int, default=4)
    ap.add_argument("--tile-w", type=int, default=460)
    ap.add_argument("--title", default=None)
    ap.add_argument("--collage", nargs="+", default=None)
    ap.add_argument("--labels", nargs="+", default=[])
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    if args.collage:
        out_p = args.out or "collage.jpg"
        build_collage(args.collage, args.labels, out_p, per_row=6, tile_w=360)
    else:
        if len(args.positional) < 2:
            ap.error("Need <video.mp4> <out.jpg>")
        build_sheet(args.positional[0], args.positional[1], count=args.count, cols=args.cols, tile_w=args.tile_w, title=args.title)

if __name__ == "__main__":
    main()
