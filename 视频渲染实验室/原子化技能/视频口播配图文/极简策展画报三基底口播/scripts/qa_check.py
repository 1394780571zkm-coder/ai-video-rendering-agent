# -*- coding: utf-8 -*-
"""Hard-Rule Automated QA Gatekeeper for Talking-Head Atomic Skills.
Checks:
  1. audio_streams == 0 (strictly silent asset for formal workbench delivery unless --allow-audio)
  2. H.264 yuv420p encoding & valid even dimensions
  3. Zero dead black frames
  4. Zero HTML/JS CSS linear/radial/conic gradients in project template (if --project-dir provided)
"""
import argparse, json, os, re, subprocess, sys
from pathlib import Path
import cv2, numpy as np

FFPROBE = str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffprobe.exe')
if not os.path.exists(FFPROBE):
    FFPROBE = "ffprobe"


def run_qa(video_path, project_dir=None, allow_audio=False, report_path=None):
    errors = []
    probe = json.loads(subprocess.check_output([
        FFPROBE, "-v", "error", "-show_streams", "-show_format", "-of", "json", video_path
    ]).decode("utf-8"))
    v_streams = [s for s in probe.get("streams", []) if s.get("codec_type") == "video"]
    a_streams = [s for s in probe.get("streams", []) if s.get("codec_type") == "audio"]
    if not v_streams:
        errors.append("Missing video stream")
        v = {}
    else:
        v = v_streams[0]
    w, h = int(v.get("width", 0)), int(v.get("height", 0))
    dur = float(probe.get("format", {}).get("duration", 0))
    codec = v.get("codec_name", "")
    pix = v.get("pix_fmt", "")

    if not allow_audio and len(a_streams) != 0:
        errors.append(f"audio_streams={len(a_streams)} != 0 (violates hard rule)")
    if codec != "h264":
        errors.append(f"codec={codec} != h264")
    if pix != "yuv420p":
        errors.append(f"pix_fmt={pix} != yuv420p")
    if w % 2 != 0 or h % 2 != 0 or w < 128 or h < 128:
        errors.append(f"invalid resolution {w}x{h}")

    # Sample 12 frames evenly for dead-black check
    cap = cv2.VideoCapture(video_path)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    black_frames = 0
    luma_vals = []
    for i in range(12):
        idx = min(max(0, total - 1), int(round(i * (total - 1) / 11.0)))
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ok, fr = cap.read()
        if not ok:
            continue
        mean_luma = float(fr.mean())
        luma_vals.append(round(mean_luma, 1))
        if mean_luma < 3.0:
            black_frames += 1
    cap.release()
    if black_frames > 0:
        errors.append(f"Detected {black_frames} dead-black frame(s)")

    # Static zero-gradient check in source code
    grad_hits = []
    if project_dir and os.path.isdir(project_dir):
        pat = re.compile(r"(linear-gradient|radial-gradient|conic-gradient|createLinearGradient|createRadialGradient)", re.I)
        for p in Path(project_dir).rglob("*"):
            if p.suffix.lower() in (".html", ".css", ".js", ".mjs") and "vendor" not in str(p):
                txt = p.read_text(encoding="utf-8", errors="ignore")
                if pat.search(txt):
                    grad_hits.append(str(p.name))
    if grad_hits:
        errors.append(f"Gradient forbidden by hard rule found in: {grad_hits}")

    report = {
        "ok": len(errors) == 0,
        "video": os.path.abspath(video_path),
        "resolution": f"{w}x{h}",
        "duration": round(dur, 3),
        "codec": codec,
        "pix_fmt": pix,
        "audio_streams": len(a_streams),
        "black_frames": black_frames,
        "sampled_luma": luma_vals,
        "gradient_hits": grad_hits,
        "errors": errors,
    }
    if report_path:
        Path(report_path).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if errors:
        sys.exit(1)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--project-dir", default=None)
    ap.add_argument("--allow-audio", action="store_true")
    ap.add_argument("--report", default=None)
    args = ap.parse_args()
    run_qa(args.video, args.project_dir, args.allow_audio, args.report)
