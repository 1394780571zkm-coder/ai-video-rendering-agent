# -*- coding: utf-8 -*-
"""GPU-Accelerated Temporally Consistent Person Matting & Safe-Zone Analyzer (RVM ResNet50 / MobileNetV3).

Automatically resolves local RVM TorchScript models from:
  1. --model explicit path
  2. <skill>/scripts/models/
  3. <workspace>/视频渲染实验室/原子化技能/共享依赖/rvm_models/
Outputs:
  - <out_dir>/person_alpha.mp4   (grayscale alpha matte matching source fps/dims)
  - <out_dir>/person_bounds.json (speakerCentroid, speakerBBox, faceProtectedZone, openSide)
  - <out_dir>/matte_preview_6f.jpg
"""
import argparse
import json
import os
import subprocess
import time
from pathlib import Path
import cv2
import numpy as np
import torch
from PIL import Image, ImageDraw

SCRIPT_DIR = Path(__file__).resolve().parent


def find_ffmpeg():
    for cand in (
        str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe'),
        r"D:\ffmpeg\ffmpeg.exe",
    ):
        if os.path.exists(cand):
            return cand
    return "ffmpeg"


def find_rvm_model(backbone="resnet50", explicit=None):
    if explicit and os.path.exists(explicit):
        return explicit
    fname_r50 = "rvm_resnet50_fp32.torchscript"
    fname_mb3 = "rvm_mobilenetv3_fp32.torchscript"
    preferred = [fname_r50, fname_mb3] if backbone == "resnet50" else [fname_mb3, fname_r50]
    search_dirs = [
        SCRIPT_DIR / "models",
        SCRIPT_DIR.parents[2] / "共享依赖" / "rvm_models",
        Path(str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '视频渲染实验室/原子化技能/共享依赖/rvm_models')),
    ]
    for d in search_dirs:
        for fn in preferred:
            p = d / fn
            if p.exists():
                return str(p)
    raise FileNotFoundError(f"RVM model not found in {[str(d) for d in search_dirs]}")


def run_matting(video_path, out_dir, backbone="resnet50", model_path=None, start_sec=0.0, duration=None):
    os.makedirs(out_dir, exist_ok=True)
    mpath = find_rvm_model(backbone, model_path)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"[matte_person] Loading {os.path.basename(mpath)} on {device}", flush=True)
    with open(mpath, "rb") as mf:
        model = torch.jit.load(mf, map_location=device)
    model.eval()
    if device.type == "cuda":
        torch.backends.cudnn.benchmark = True

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {video_path}")
    W = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    H = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    total_src = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

    # Downsample to 1080p max for crisp & fast alpha matte extraction if input is 4K
    out_w, out_h = W, H
    if max(W, H) > 1920:
        scale = 1920.0 / max(W, H)
        out_w = int(round(W * scale / 2)) * 2
        out_h = int(round(H * scale / 2)) * 2

    start_f = max(0, int(round(start_sec * fps)))
    if start_f > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, start_f)
    max_f = int(round(duration * fps)) if duration else (total_src - start_f)
    max_f = max(1, min(max_f, total_src - start_f))

    ds_ratio = min(0.5, 512.0 / max(out_w, out_h))
    alpha_mp4 = os.path.join(out_dir, "person_alpha.mp4")
    ffmpeg = find_ffmpeg()
    ff_cmd = [
        ffmpeg, "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{out_w}x{out_h}",
        "-r", f"{fps:.6f}", "-i", "pipe:0",
        "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p", "-an", alpha_mp4,
    ]
    proc = subprocess.Popen(ff_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    rec = [None, None, None, None]
    prev_pha = None
    cxs, cys, x0s, y0s, x1s, y1s = [], [], [], [], [], []
    preview_samples = []
    sample_indices = set(int(round(i * (max_f - 1) / 5.0)) for i in range(6)) if max_f >= 6 else set(range(max_f))

    t0 = time.time()
    processed = 0
    with torch.no_grad():
        for idx in range(max_f):
            ok, bgr = cap.read()
            if not ok:
                break
            if out_w != W or out_h != H:
                bgr = cv2.resize(bgr, (out_w, out_h), interpolation=cv2.INTER_AREA)
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            src_t = torch.from_numpy(rgb).to(device=device, dtype=torch.float32).permute(2, 0, 1).unsqueeze(0) / 255.0
            _, pha, *rec = model(src_t, *rec, ds_ratio)
            # Temporal EMA smoothing to eliminate hair flicker
            if prev_pha is not None:
                pha = pha * 0.84 + prev_pha * 0.16
            prev_pha = pha
            alpha_u8 = (pha[0, 0].clamp(0.0, 1.0) * 255.0).round().to(torch.uint8).cpu().numpy()
            proc.stdin.write(alpha_u8.tobytes())
            processed += 1

            if idx % 5 == 0:
                ys, xs = np.where(alpha_u8 > 110)
                if len(xs) > 100:
                    cxs.append(float(xs.mean()) / out_w)
                    cys.append(float(ys.mean()) / out_h)
                    x0s.append(float(np.percentile(xs, 2)) / out_w)
                    x1s.append(float(np.percentile(xs, 98)) / out_w)
                    y0s.append(float(np.percentile(ys, 1)) / out_h)
                    y1s.append(float(np.percentile(ys, 99)) / out_h)

            if idx in sample_indices and len(preview_samples) < 6:
                preview_samples.append((rgb.copy(), alpha_u8.copy()))

            if (idx + 1) % 150 == 0 or (idx + 1) == max_f:
                el = time.time() - t0
                print(f"[matte_person] {idx + 1}/{max_f} frames ({(idx + 1)/max(el, 0.01):.1f} fps)", flush=True)

    cap.release()
    proc.stdin.close()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg alpha encode failed ({rc})")

    cx = float(np.median(cxs)) if cxs else 0.5
    cy = float(np.median(cys)) if cys else 0.55
    bbox = [
        round(float(np.median(x0s)) if x0s else 0.22, 4),
        round(float(np.median(y0s)) if y0s else 0.06, 4),
        round(float(np.median(x1s)) if x1s else 0.78, 4),
        round(float(np.median(y1s)) if y1s else 0.99, 4),
    ]
    pw = max(0.14, bbox[2] - bbox[0])
    ph = max(0.24, bbox[3] - bbox[1])
    face_box = [
        round(max(0.0, cx - pw * 0.34), 4),
        round(max(0.0, bbox[1]), 4),
        round(min(1.0, cx + pw * 0.34), 4),
        round(min(1.0, bbox[1] + ph * 0.46), 4),
    ]
    open_side = "right" if cx < 0.43 else ("left" if cx > 0.57 else "bilateral")

    bounds = {
        "sourceVideo": os.path.abspath(video_path),
        "width": out_w,
        "height": out_h,
        "sourceWidth": W,
        "sourceHeight": H,
        "fps": round(fps, 3),
        "frames": processed,
        "duration": round(processed / fps, 3),
        "startSeconds": start_sec,
        "speakerCentroid": [round(cx, 4), round(cy, 4)],
        "speakerBBox": bbox,
        "faceProtectedZone": face_box,
        "openSide": open_side,
    }
    bounds_path = os.path.join(out_dir, "person_bounds.json")
    with open(bounds_path, "w", encoding="utf-8") as f:
        json.dump(bounds, f, ensure_ascii=False, indent=2)

    # Save 6-frame inspection preview collage
    if preview_samples:
        cw, ch = 360, int(round(360 * out_h / out_w))
        sheet = Image.new("RGB", (cw * 3, ch * min(3, len(preview_samples))), (20, 22, 26))
        for i, (rgb, a8) in enumerate(preview_samples[:3]):
            im_o = Image.fromarray(rgb).resize((cw, ch))
            im_a = Image.fromarray(np.stack([a8, a8, a8], axis=-1)).resize((cw, ch))
            af = (a8.astype(np.float32) / 255.0)[:, :, None]
            cut = (rgb.astype(np.float32) * af + np.array([28, 34, 46], dtype=np.float32) * (1.0 - af)).clip(0, 255).astype(np.uint8)
            im_c = Image.fromarray(cut).resize((cw, ch))
            sheet.paste(im_o, (0, i * ch))
            sheet.paste(im_a, (cw, i * ch))
            sheet.paste(im_c, (cw * 2, i * ch))
        sheet.save(os.path.join(out_dir, "matte_preview_6f.jpg"), quality=88)

    print(f"[matte_person] Done -> {alpha_mp4} (centroid={[round(cx,2), round(cy,2)]}, openSide={open_side})", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--video", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--backbone", default="resnet50", choices=["resnet50", "mobilenetv3"])
    ap.add_argument("--model", default=None)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--duration", type=float, default=None)
    args = ap.parse_args()
    run_matting(args.video, args.out_dir, args.backbone, args.model, args.start, args.duration)


if __name__ == "__main__":
    main()
