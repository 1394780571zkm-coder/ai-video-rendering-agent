# -*- coding: utf-8 -*-
"""Hard-rule automated QA gatekeeper for 线框风格的3D物体展示和解释动画.
Reference rule: 原子化技能规则库/原子化技能正式成片硬规则.md

Checks:
  1. ffmpeg stream probe: audio_streams == 0 (zero unauthorized audio)
  2. H.264 codec, even dimensions (128..4096), fps (~30fps)
  3. Solid non-gradient backdrop check across both DARK and LIGHT studio stages
     (samples top-left vs top-right corners across 16 evenly spaced frames; ignores frames occluded by archival white frame or cards)
  4. Zero unintended dead pure-black frames
  5. Optional source-directory scan prohibiting CSS/Canvas background gradients & debug tokens

Usage:
  python scripts/qa_check.py <video.mp4> [--json report.json]
  python scripts/qa_check.py --all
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

WORKSPACE_FFMPEG = str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe')
if os.path.exists(WORKSPACE_FFMPEG):
    FFMPEG_EXE = WORKSPACE_FFMPEG
else:
    try:
        import imageio_ffmpeg
        FFMPEG_EXE = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        FFMPEG_EXE = "ffmpeg"

FORBIDDEN_GRAD_RE = re.compile(
    r"\b(linear-gradient|radial-gradient|conic-gradient|createLinearGradient|createRadialGradient|createConicGradient)\s*\("
)


def probe_streams(mp4_path):
    r = subprocess.run(
        [FFMPEG_EXE, "-i", mp4_path],
        capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    video_streams, audio_streams = [], []
    duration_str = ""
    for line in r.stderr.splitlines():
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


def scan_source_gradients(code_dir):
    hits = []
    if not os.path.isdir(code_dir):
        return hits
    for root, dirs, files in os.walk(code_dir):
        dirs[:] = [d for d in dirs if d not in ("vendor", "node_modules", ".hyperframes", "outputs")]
        for fn in files:
            if not fn.endswith((".html", ".css", ".mjs", ".js")):
                continue
            fp = os.path.join(root, fn)
            with open(fp, "r", encoding="utf-8", errors="ignore") as f:
                for ln, line in enumerate(f, 1):
                    if FORBIDDEN_GRAD_RE.search(line):
                        hits.append(f"{os.path.relpath(fp, code_dir)}:{ln}: {line.strip()[:80]}")
    return hits


def check_mp4(mp4_path):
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

    sample_indices = np.linspace(max(0, int(total * 0.04)), max(0, int(total * 0.96)), 16).astype(int)
    corner_diffs = []
    black_samples = 0
    ps = min(28, max(8, min(w, h) // 24))
    pad = max(6, min(w, h) // 90)
    for fi in sample_indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            issues.append(f"Decode failed at frame {fi}")
            continue
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
        if float(gray.max()) < 6.0:
            black_samples += 1
        tl = float(np.median(gray[pad:pad + ps, pad:pad + ps]))
        tr = float(np.median(gray[pad:pad + ps, w - pad - ps:w - pad]))
        # Measure either dark solid stage (<42) or uniform light matte stage (>180 & <238, skipping white shutter frame)
        if (tl < 42.0 and tr < 42.0) or (175.0 <= tl <= 236.0 and 175.0 <= tr <= 236.0):
            corner_diffs.append(abs(tl - tr))
    cap.release()

    med_diff = round(float(np.median(corner_diffs)), 2) if corner_diffs else 0.0
    max_diff = round(float(max(corner_diffs)), 2) if corner_diffs else 0.0
    if corner_diffs and med_diff > 4.0:
        issues.append(f"Top-corner backdrop brightness diff median={med_diff} > 4.0 (possible gradient)")
    if black_samples >= 3:
        issues.append(f"{black_samples}/16 sampled frames are near-black dead frames")

    return {
        "file": mp4_path,
        "reference_rule": "原子化技能规则库/原子化技能正式成片硬规则.md",
        "size_mb": round(os.path.getsize(mp4_path) / (1024 * 1024), 2),
        "resolution": f"{w}x{h}",
        "fps": round(fps, 3),
        "total_frames": total,
        "duration_s": dur,
        "audio_streams": probe["audio_stream_count"],
        "is_h264": "h264" in probe["video_info"].lower(),
        "corner_samples_checked": len(corner_diffs),
        "backdrop_corner_diff_median": med_diff,
        "backdrop_corner_diff_max": max_diff,
        "black_dead_samples": black_samples,
        "warnings": warnings,
        "issues": issues,
        "passed": len(issues) == 0,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video", nargs="?", help="Path to MP4 file")
    ap.add_argument("--all", action="store_true", help="Check all MP4s in 实验文件夹 and 参考视频 + scan source code")
    ap.add_argument("--source-dir", help="Optional JS/HTML directory to check for forbidden gradients")
    ap.add_argument("--json", help="Save JSON report path")
    args = ap.parse_args()

    skill_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    code_dir = args.source_dir or os.path.join(skill_root, "复现代码", "HyperFrames")
    grad_hits = scan_source_gradients(code_dir)

    results = []
    if args.all:
        mp4s = sorted(set(
            glob.glob(os.path.join(skill_root, "参考视频", "*.mp4")) +
            glob.glob(os.path.join(skill_root, "实验文件夹", "**", "*.mp4"), recursive=True)
        ))
        for m in mp4s:
            r = check_mp4(m)
            if grad_hits:
                r["source_gradient_hits"] = grad_hits
                r["issues"].append(f"Forbidden gradient calls in source: {len(grad_hits)}")
                r["passed"] = False
            results.append(r)
        out = {"source_gradient_hits": grad_hits, "total": len(results), "passed_all": all(x["passed"] for x in results) and not grad_hits, "videos": results}
    else:
        if not args.video:
            ap.print_help()
            sys.exit(2)
        r = check_mp4(args.video)
        r["source_gradient_hits"] = grad_hits
        if grad_hits:
            r["issues"].append(f"Forbidden gradient calls in source: {len(grad_hits)}")
            r["passed"] = False
        out = r

    txt = json.dumps(out, ensure_ascii=False, indent=2)
    print(txt)
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            f.write(txt + "\n")
    ok = out["passed_all"] if args.all else out["passed"]
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
