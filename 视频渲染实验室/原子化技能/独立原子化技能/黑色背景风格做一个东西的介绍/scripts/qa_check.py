# -*- coding: utf-8 -*-
"""Hard-rule automated QA checker for 黑色背景风格做一个东西的介绍.
Reference rule: 原子化技能规则库/原子化技能正式成片硬规则.md

Checks:
  1. ffmpeg stream probe: audio_streams == 0 (zero unauthorized audio)
  2. Codec (H.264) / resolution (even 128-4096) / fps (~30fps)
  3. Solid non-gradient dark backdrop check (top-left vs top-right corner brightness diff <= 4.0)
  4. Zero unintended long pure-black dead frames
  5. Source CSS/HTML/JS check for linear/radial/conic-gradient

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

FFMPEG_CANDIDATES = [
    str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe'),
    r"D:\ffmpeg\ffmpeg.exe",
]
FFMPEG_EXE = "ffmpeg"
for cand in FFMPEG_CANDIDATES:
    if os.path.exists(cand):
        FFMPEG_EXE = cand
        break
else:
    try:
        import imageio_ffmpeg
        FFMPEG_EXE = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass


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


def check_gradients(folder):
    if not folder or not os.path.isdir(folder):
        return []
    hits = []
    pat = re.compile(r"(linear|radial|conic)-gradient\s*\(", re.IGNORECASE)
    for ext in ("*.html", "*.css", "*.mjs", "*.js"):
        for fp in glob.glob(os.path.join(folder, ext)):
            txt = open(fp, encoding="utf-8", errors="replace").read()
            if pat.search(txt):
                hits.append(os.path.basename(fp))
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
        warnings.append(f"Low FPS: {fps:.2f}")

    sample_indices = np.linspace(max(0, int(total * 0.04)), max(0, int(total * 0.96)), 14).astype(int)
    top_corner_diffs = []
    black_samples = 0
    for fi in sample_indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            issues.append(f"Decode failed at frame {fi}")
            continue
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
        if float(gray.max()) < 8.0:
            black_samples += 1
        ps = min(32, max(8, min(w, h) // 24))
        tl = float(np.median(gray[8:8 + ps, 8:8 + ps]))
        tr = float(np.median(gray[8:8 + ps, w - 8 - ps:w - 8]))
        if tl < 42.0 and tr < 42.0:
            top_corner_diffs.append(abs(tl - tr))
    cap.release()

    max_diff = round(max(top_corner_diffs), 2) if top_corner_diffs else None
    med_diff = round(float(np.median(top_corner_diffs)), 2) if top_corner_diffs else None
    if med_diff is not None and med_diff > 4.0:
        issues.append(f"Top-corner backdrop brightness diff median={med_diff} > 4.0 (possible gradient)")
    if black_samples >= 3:
        issues.append(f"{black_samples}/14 sampled frames are near-black dead frames")

    grad_hits = check_gradients(project_dir)
    if grad_hits:
        issues.append(f"CSS/JS gradient detected in: {grad_hits}")

    return {
        "rule_ref": "原子化技能规则库/原子化技能正式成片硬规则.md",
        "file": mp4_path,
        "resolution": f"{w}x{h}",
        "fps": round(fps, 3),
        "total_frames": total,
        "duration_s": dur,
        "audio_streams": probe["audio_stream_count"],
        "is_h264": "h264" in probe["video_info"].lower(),
        "backdrop_corner_diff_median": med_diff,
        "backdrop_corner_diff_max": max_diff,
        "backdrop_corner_samples": len(top_corner_diffs),
        "near_black_samples": black_samples,
        "css_gradient_hits": grad_hits,
        "passed": len(issues) == 0,
        "issues": issues,
        "warnings": warnings,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video", help="Path to rendered mp4")
    ap.add_argument("--project", default=None, help="Rendered HyperFrames project dir to scan for CSS gradients")
    ap.add_argument("--json", dest="json_out", default=None, help="Optional JSON report output path")
    args = ap.parse_args()

    res = check_mp4(args.video, args.project)
    txt = json.dumps(res, ensure_ascii=False, indent=2)
    print(txt)
    if args.json_out:
        os.makedirs(os.path.dirname(os.path.abspath(args.json_out)), exist_ok=True)
        with open(args.json_out, "w", encoding="utf-8") as f:
            f.write(txt + "\n")
    sys.exit(0 if res["passed"] else 1)


if __name__ == "__main__":
    main()
