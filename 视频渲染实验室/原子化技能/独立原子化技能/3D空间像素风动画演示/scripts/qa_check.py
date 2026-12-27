# -*- coding: utf-8 -*-
"""Hard-rule automated QA checker for 3D空间像素风动画演示.
Reference rule: 原子化技能规则库/原子化技能正式成片硬规则.md

Checks:
  1. ffmpeg stream probe: audio_streams == 0 (zero unauthorized audio)
  2. Codec / resolution (even dimensions 128-4096) / fps (~30fps)
  3. Solid non-gradient dark corner check (samples top corners across video)
  4. Zero unintended long pure-black dead frames
  5. Optional source CSS/JS check for linear/radial/conic-gradient

Usage:
  python scripts/qa_check.py <video.mp4>
  python scripts/qa_check.py --all
"""
import glob
import json
import os
import re
import subprocess
import sys
import cv2
import numpy as np

try:
    import imageio_ffmpeg
    FFMPEG_EXE = imageio_ffmpeg.get_ffmpeg_exe()
except Exception:
    FFMPEG_EXE = "ffmpeg"


def probe_streams(mp4_path):
    r = subprocess.run(
        [FFMPEG_EXE, "-i", mp4_path],
        capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    stderr = r.stderr
    video_streams = []
    audio_streams = []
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

    # Sample 12 evenly spaced frames (skip exact 0 and last frame for fade-in/out tolerance)
    sample_indices = np.linspace(max(0, int(total * 0.05)), max(0, int(total * 0.95)), 12).astype(int)
    top_corner_diffs = []
    black_samples = 0
    for fi in sample_indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            issues.append(f"Decode failed at frame {fi}")
            continue
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
        if float(gray.max()) < 6.0:
            black_samples += 1
        # Compare top-left vs top-right dark sky/backdrop patch (32x32 inset by 8px)
        ps = min(32, max(8, min(w, h) // 20))
        tl = float(np.median(gray[8:8 + ps, 8:8 + ps]))
        tr = float(np.median(gray[8:8 + ps, w - 8 - ps:w - 8]))
        # Only measure when both corners are dark backdrop (not occluded by foreground flying paper/objects)
        if tl < 38.0 and tr < 38.0:
            top_corner_diffs.append(abs(tl - tr))
    cap.release()

    max_top_corner_diff = round(max(top_corner_diffs), 2) if top_corner_diffs else None
    median_top_corner_diff = round(float(np.median(top_corner_diffs)), 2) if top_corner_diffs else None
    if median_top_corner_diff is not None and median_top_corner_diff > 4.0:
        issues.append(f"Top-corner backdrop brightness diff median={median_top_corner_diff} > 4.0 (possible gradient)")
    if black_samples >= 4:
        warnings.append(f"{black_samples}/12 sampled frames are near-black")

    return {
        "file": mp4_path,
        "resolution": f"{w}x{h}",
        "fps": round(fps, 3),
        "total_frames": total,
        "duration_s": dur,
        "audio_streams": probe["audio_stream_count"],
        "is_h264": "h264" in probe["video_info"].lower(),
        "backdrop_corner_diff_median": median_top_corner_diff,
        "backdrop_corner_diff_max": max_top_corner_diff,
        "backdrop_corner_samples": len(top_corner_diffs),
        "near_black_samples": black_samples,
        "passed": len(issues) == 0,
        "issues": issues,
        "warnings": warnings,
    }


def check_css_gradients(skill_root):
    hits = []
    hf_dir = os.path.join(skill_root, "复现代码", "HyperFrames")
    pat = re.compile(r"(linear|radial|conic)-gradient\s*\(", re.IGNORECASE)
    for ext in ("*.html", "*.css", "*.mjs", "*.js"):
        for fp in glob.glob(os.path.join(hf_dir, ext)):
            txt = open(fp, encoding="utf-8", errors="replace").read()
            if pat.search(txt):
                hits.append(os.path.relpath(fp, skill_root))
    return hits


def main():
    skill_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if len(sys.argv) < 2 or sys.argv[1] == "--all":
        mp4s = sorted(glob.glob(os.path.join(skill_root, "**", "*.mp4"), recursive=True))
        results = [check_mp4(p) for p in mp4s]
        for r in results:
            r["file"] = os.path.relpath(r["file"], skill_root)
        grad_hits = check_css_gradients(skill_root)
        summary = {
            "rule_ref": "原子化技能规则库/原子化技能正式成片硬规则.md",
            "total_mp4": len(results),
            "all_passed": all(r["passed"] for r in results) and len(grad_hits) == 0,
            "css_gradient_hits": grad_hits,
            "results": results,
        }
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        sys.exit(0 if summary["all_passed"] else 1)
    else:
        res = check_mp4(sys.argv[1])
        print(json.dumps(res, ensure_ascii=False, indent=2))
        sys.exit(0 if res["passed"] else 1)


if __name__ == "__main__":
    main()
