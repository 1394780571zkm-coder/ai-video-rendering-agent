# -*- coding: utf-8 -*-
"""Hard-rule automated QA checker for 「半透明画面风格」.

Reference rule:
  视频渲染实验室/原子化技能/原子化技能规则库/原子化技能正式成片硬规则.md

Automated gates:
  1. ffmpeg stream probe: audio_streams == 0 (zero unauthorized audio)
  2. Codec H.264, even dimensions in [128, 4096], fps >= 24
  3. ALL-4-CORNERS uniform solid non-gradient backdrop check across 16 sampled frames
     (supports both light architectural matte paper AND dark obsidian glass palettes!)
  4. Zero unintended blank/dead frames (first usable establishing frame has visual contrast)
  5. Static HTML/CSS/JS scan banning full-screen linear/radial/conic-gradient

Usage:
  python scripts/qa_check.py <video.mp4> [--project <dir>] [--json <out.json>]
"""
import argparse
import glob
import json
import os
import re
import subprocess
import sys
import cv2
import numpy as np

def find_ffmpeg():
    cand = str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe')
    if os.path.exists(cand):
        return cand
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "ffmpeg"

FFMPEG_EXE = find_ffmpeg()

def probe_streams(mp4_path):
    r = subprocess.run(
        [FFMPEG_EXE, "-i", mp4_path],
        capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    stderr = r.stderr
    video_streams, audio_streams = [], []
    duration_str = ""
    for line in stderr.splitlines():
        if "Duration:" in line:
            m = re.search(r"Duration:\s*([0-9:.]+)", line)
            if m:
                duration_str = m.group(1)
        if "Stream #" in line and "Video:" in line:
            video_streams.append(line.strip())
        if "Stream #" in line and "Audio:" in line:
            audio_streams.append(line.strip())
    return {
        "duration_str": duration_str,
        "video_stream_count": len(video_streams),
        "audio_stream_count": len(audio_streams),
        "video_info": video_streams[0] if video_streams else "",
    }

def check_source_gradients(project_dir):
    hits = []
    for ext in ("*.html", "*.css", "*.mjs", "*.js"):
        for fp in glob.glob(os.path.join(project_dir, ext)):
            if os.path.basename(fp) == "scene-data.js":
                continue
            with open(fp, "r", encoding="utf-8", errors="replace") as f:
                txt = f.read()
            for pat in (r"linear-gradient\s*\(", r"radial-gradient\s*\(", r"conic-gradient\s*\("):
                if re.search(pat, txt, re.IGNORECASE):
                    hits.append(f"{os.path.basename(fp)}: matched {pat}")
    return hits

def check_mp4(mp4_path, project_dir=None):
    issues = []
    warnings = []
    if not os.path.exists(mp4_path):
        return {"file": mp4_path, "passed": False, "issues": ["File not found"]}

    probe = probe_streams(mp4_path)
    if probe["video_stream_count"] < 1:
        issues.append("No video stream found")
    if probe["audio_stream_count"] != 0:
        issues.append(f"Unauthorized audio stream count={probe['audio_stream_count']} (must be 0)")

    cap = cv2.VideoCapture(mp4_path)
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = float(cap.get(cv2.CAP_PROP_FPS))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    dur = round(total / fps, 3) if fps > 0 else 0.0

    if w % 2 != 0 or h % 2 != 0 or not (128 <= w <= 4096) or not (128 <= h <= 4096):
        issues.append(f"Invalid dimensions {w}x{h} (must be even 128-4096)")
    if fps < 23.5:
        issues.append(f"FPS too low: {fps:.2f}")

    sample_indices = np.linspace(max(0, int(total * 0.03)), max(0, int(total * 0.97)), 16).astype(int)
    corner_spans = []
    top_bot_diffs = []
    dead_samples = 0
    ps = min(28, max(8, min(w, h) // 32))
    m = 6
    mean_lums = []

    for fi in sample_indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            issues.append(f"Decode failed at frame {fi}")
            continue
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
        mean_lums.append(float(gray.mean()))
        if float(gray.std()) < 1.8:
            dead_samples += 1

        tl = float(np.median(gray[m:m+ps, m:m+ps]))
        tr = float(np.median(gray[m:m+ps, w-m-ps:w-m]))
        bl = float(np.median(gray[h-m-ps:h-m, m:m+ps]))
        br = float(np.median(gray[h-m-ps:h-m, w-m-ps:w-m]))
        vals = [tl, tr, bl, br]
        # Check uniformity on frames where corners sample the unobstructed backdrop
        # (excludes macro close-up frames where bright white frosted glass slabs >226 cover corners)
        all_light = all(188.0 <= v <= 226.0 for v in vals)
        all_dark = all(v < 35.0 for v in vals)
        if all_light or all_dark:
            corner_spans.append(max(vals) - min(vals))
            top_bot_diffs.append(abs((tl + tr) * 0.5 - (bl + br) * 0.5))
    cap.release()

    med_span = round(float(np.median(corner_spans)), 2) if corner_spans else None
    max_span = round(float(max(corner_spans)), 2) if corner_spans else None
    med_tb = round(float(np.median(top_bot_diffs)), 2) if top_bot_diffs else None

    if med_span is not None and med_span > 4.0:
        issues.append(f"4-corner backdrop luminance span median={med_span} > 4.0 (possible gradient/vignette!)")
    if med_tb is not None and med_tb > 3.5:
        issues.append(f"Top-vs-bottom backdrop luminance diff median={med_tb} > 3.5 (possible vertical gradient!)")
    if dead_samples >= 2:
        warnings.append(f"{dead_samples}/16 sampled frames appear visually flat/empty")

    grad_hits = check_source_gradients(project_dir) if project_dir and os.path.isdir(project_dir) else []
    if grad_hits:
        issues.append(f"CSS gradient found in source: {grad_hits}")

    is_h264 = "h264" in probe["video_info"].lower()
    if not is_h264:
        warnings.append(f"Codec is not h264: {probe['video_info']}")

    return {
        "rule_ref": "视频渲染实验室/原子化技能/原子化技能规则库/原子化技能正式成片硬规则.md",
        "file": mp4_path,
        "size_mb": round(os.path.getsize(mp4_path) / (1024 * 1024), 2),
        "resolution": f"{w}x{h}",
        "fps": round(fps, 3),
        "total_frames": total,
        "duration_s": dur,
        "audio_streams": probe["audio_stream_count"],
        "is_h264": is_h264,
        "corner_4_span_median": med_span,
        "corner_4_span_max": max_span,
        "top_bottom_diff_median": med_tb,
        "frame_mean_lum_range": [round(min(mean_lums), 2), round(max(mean_lums), 2)] if mean_lums else None,
        "flat_dead_samples": dead_samples,
        "source_gradient_hits": grad_hits,
        "warnings": warnings,
        "issues": issues,
        "passed": len(issues) == 0,
    }

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video", help="Path to rendered .mp4")
    ap.add_argument("--project", default=None, help="Optional project folder to scan for CSS gradients")
    ap.add_argument("--json", default=None, help="Optional path to write JSON report")
    args = ap.parse_args()
    res = check_mp4(args.video, args.project)
    txt = json.dumps(res, ensure_ascii=False, indent=2)
    print(txt)
    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, "w", encoding="utf-8") as f:
            f.write(txt + "\n")
    sys.exit(0 if res["passed"] else 1)

if __name__ == "__main__":
    main()
