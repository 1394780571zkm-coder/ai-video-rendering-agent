# -*- coding: utf-8 -*-
"""Reusable 8fps (<=30 frames/sheet) sentence contact-sheet & overview builder.

Follows `ai学习流程.canvas` yellow-box rule:
  - Sample every sentence at 8 fps (dt = 0.125s)
  - Pack at most 30 frames per contact sheet (split into P1, P2, ... if > 30)
  - Label each tile with unit-relative and source-video timestamps
"""
import argparse
import json
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def _load_font(size: int):
    candidates = [
        r"C:\Windows\Fonts\msyhbd.ttc",
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\consola.ttf",
    ]
    for p in candidates:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def build_sheet(frames_rgb, labels, title, out_path, cols=6, tw=288, th=162):
    n = len(frames_rgb)
    if n == 0:
        return None
    use_cols = min(cols, n)
    rows = math.ceil(n / use_cols)
    pad = 4
    header_h = 34
    label_h = 18
    cw = use_cols * (tw + pad) + pad
    ch = header_h + rows * (th + label_h + pad) + pad
    canvas = Image.new("RGB", (cw, ch), (14, 16, 18))
    draw = ImageDraw.Draw(canvas)
    f_title = _load_font(15)
    f_lbl = _load_font(11)
    draw.rectangle([0, 0, cw, header_h - 2], fill=(20, 24, 26))
    draw.rectangle([0, 0, 4, header_h - 2], fill=(22, 224, 146))
    draw.text((12, 8), title, fill=(230, 242, 236), font=f_title)
    for i, (rgb, lbl) in enumerate(zip(frames_rgb, labels)):
        r, c = divmod(i, use_cols)
        x = pad + c * (tw + pad)
        y = header_h + pad + r * (th + label_h + pad)
        im = Image.fromarray(rgb).resize((tw, th), Image.Resampling.LANCZOS)
        canvas.paste(im, (x, y))
        draw.rectangle([x, y, x + tw - 1, y + th - 1], outline=(42, 50, 48), width=1)
        draw.text((x + 3, y + th + 2), lbl, fill=(130, 232, 188), font=f_lbl)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path, quality=88, optimize=True)
    return {"path": out_path, "width": cw, "height": ch, "frames": n}


def sample_video_contact_sheet(video_path, out_path, num_frames=15, cols=5, title=None, tw=320, th=180):
    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    vw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    vh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if vh > vw:
        tw, th = 180, 320
    elif abs(vw - vh) < 4:
        tw, th = 240, 240
    indices = np.linspace(0, max(0, total - 1), num_frames, dtype=int)
    frames, labels = [], []
    for idx in indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(idx))
        ok, bgr = cap.read()
        if not ok:
            continue
        frames.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
        labels.append(f"t={idx/fps:05.2f}s | f{int(idx):04d}")
    cap.release()
    hdr = title or f"{os.path.basename(video_path)} · {vw}x{vh} @ {fps:.1f}fps · {num_frames}帧"
    return build_sheet(frames, labels, hdr, out_path, cols=cols, tw=tw, th=th)


def run_distillation_extraction(sentences_json, skill_root, sample_fps=8.0, max_per_sheet=30):
    with open(sentences_json, "r", encoding="utf-8") as f:
        data = json.load(f)

    caps = {}
    for src_key, src_info in data["sources"].items():
        cap = cv2.VideoCapture(src_info["path"])
        if not cap.isOpened():
            raise RuntimeError(f"Cannot open video: {src_info['path']}")
        caps[src_key] = cap

    index = {
        "skill": data["skill"],
        "sampleFps": sample_fps,
        "maxFramesPerSheet": max_per_sheet,
        "totalUnits": len(data["units"]),
        "totalSentences": 0,
        "totalSampledFrames": 0,
        "totalSheets": 0,
        "units": [],
    }

    overview_frames = []
    overview_labels = []

    for unit in data["units"]:
        uid = unit["unitId"]
        unum = int(uid[1:])
        cap = caps[unit["sourceKey"]]
        vfps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        vtotal = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        u_start = unit["startSec"]
        u_end = unit["endSec"]
        out_sub = os.path.join(skill_root, "参考帧", f"第{unum:02d}单元原片8fps")
        os.makedirs(out_sub, exist_ok=True)

        # 6 overview frames per unit
        for k_t in np.linspace(u_start + 0.15, max(u_start + 0.16, u_end - 0.15), 6):
            fi = min(max(0, int(round(k_t * vfps))), vtotal - 1)
            cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
            ok, bgr = cap.read()
            if ok:
                overview_frames.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
                overview_labels.append(f"{uid} {k_t:05.2f}s (rel {k_t-u_start:05.2f}s)")

        u_entry = {
            "unitId": uid,
            "title": unit["title"],
            "sourceKey": unit["sourceKey"],
            "sourceFile": data["sources"][unit["sourceKey"]]["filename"],
            "startSec": u_start,
            "endSec": u_end,
            "durationSec": round(u_end - u_start, 3),
            "sheetDir": f"参考帧/第{unum:02d}单元原片8fps",
            "sentences": [],
        }

        dt = 1.0 / sample_fps
        for sent in unit["sentences"]:
            sid = sent["sentenceId"]
            s0, s1 = sent["startSec"], sent["endSec"]
            times = []
            t = s0
            while t <= s1 - 1e-4:
                times.append(t)
                t += dt
            if not times:
                times = [s0]
            if (s1 - times[-1]) >= dt * 0.55 and s1 < unit["endSec"]:
                times.append(max(s0, s1 - 1.0 / vfps))

            s_frames, s_labels = [], []
            for tt in times:
                fi = min(max(0, int(round(tt * vfps))), vtotal - 1)
                cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
                ok, bgr = cap.read()
                if not ok:
                    continue
                s_frames.append(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
                s_labels.append(f"src {tt:05.2f}s | +{tt-u_start:05.2f}s | f{fi}")

            parts = math.ceil(len(s_frames) / max_per_sheet)
            sheet_rels = []
            for pi in range(parts):
                a = pi * max_per_sheet
                b = min(len(s_frames), (pi + 1) * max_per_sheet)
                t_a = times[a] - u_start
                t_b = times[b - 1] - u_start
                ptag = f"_P{pi+1}" if parts > 1 else ""
                fname = f"{sid}{ptag}_8fps_{t_a:05.2f}s-{t_b:05.2f}s_{b-a}f.jpg"
                fpath = os.path.join(out_sub, fname)
                hdr = f"{uid}-{sid}{ptag}｜{s0:05.2f}s–{s1:05.2f}s ({b-a}f @ 8fps)｜{sent['text']}"
                build_sheet(s_frames[a:b], s_labels[a:b], hdr, fpath, cols=6, tw=240, th=135)
                sheet_rels.append(f"参考帧/第{unum:02d}单元原片8fps/{fname}")
                index["totalSheets"] += 1

            index["totalSentences"] += 1
            index["totalSampledFrames"] += len(s_frames)
            u_entry["sentences"].append({
                "sentenceId": sid,
                "text": sent["text"],
                "startSec": s0,
                "endSec": s1,
                "relStartSec": round(s0 - u_start, 3),
                "relEndSec": round(s1 - u_start, 3),
                "durationSec": round(s1 - s0, 3),
                "frameCount": len(s_frames),
                "sheets": sheet_rels,
            })
        index["units"].append(u_entry)

    for cap in caps.values():
        cap.release()

    ov_path = os.path.join(skill_root, "参考帧", "00_全片6单元总览关键帧.jpg")
    build_sheet(
        overview_frames,
        overview_labels,
        "线框画细节拆解｜三源片（04 / 05 / 10）全 6 单元 36 关键帧总览",
        ov_path,
        cols=6,
        tw=288,
        th=162,
    )

    idx_path = os.path.join(skill_root, "技能说明", "单元分析", "timeline_index.json")
    os.makedirs(os.path.dirname(idx_path), exist_ok=True)
    with open(idx_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)

    print(json.dumps({
        "totalUnits": index["totalUnits"],
        "totalSentences": index["totalSentences"],
        "totalSampledFrames": index["totalSampledFrames"],
        "totalSheets": index["totalSheets"],
        "overview": ov_path,
        "index": idx_path,
    }, ensure_ascii=False, indent=2))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--distill", help="Path to 原片逐句时间.json")
    ap.add_argument("--skill-root", default=os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
    ap.add_argument("--video", help="Single video contact sheet mode")
    ap.add_argument("--out", help="Output jpg path for single video mode")
    ap.add_argument("--frames", type=int, default=15)
    ap.add_argument("--cols", type=int, default=5)
    ap.add_argument("--title", default=None)
    args = ap.parse_args()
    if args.distill:
        run_distillation_extraction(args.distill, args.skill_root)
    elif args.video and args.out:
        res = sample_video_contact_sheet(args.video, args.out, args.frames, args.cols, args.title)
        print(json.dumps(res, ensure_ascii=False))
    else:
        ap.print_help()


if __name__ == "__main__":
    main()
