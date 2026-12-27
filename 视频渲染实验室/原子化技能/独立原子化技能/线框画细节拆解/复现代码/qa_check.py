# -*- coding: utf-8 -*-
"""Hard-rule automated QA checker (12 gates) for 线框画细节拆解.

Reference rule: 原子化技能规则库/原子化技能正式成片硬规则.md

Usage:
  python qa_check.py scene_spec.json                          # pre-flight check
  python qa_check.py scene_spec.json output.mp4 [--report qa_report.json]
"""
import argparse
import json
import os
import re
import subprocess
import sys
import cv2
import numpy as np


FORBIDDEN_DEBUG_RE = re.compile(
    r"(DEMO|SAMPLE|TEST[_\-\s]?\d|FRAME\s*\d|镜头编号|测试编号|样片|差评君|bilibili|水印)",
    re.IGNORECASE,
)


def resolve_ffmpeg() -> str:
    c = str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe')
    if os.path.exists(c):
        return c
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "ffmpeg"


def probe_streams(mp4_path: str) -> dict:
    ff = resolve_ffmpeg()
    r = subprocess.run([ff, "-i", mp4_path], capture_output=True, text=True, encoding="utf-8", errors="replace")
    video_streams, audio_streams = [], []
    dur_str = ""
    for line in r.stderr.splitlines():
        if "Duration:" in line:
            m = re.search(r"Duration:\s*([0-9:.]+)", line)
            if m:
                dur_str = m.group(1)
        if "Stream #" in line and "Video:" in line:
            video_streams.append(line.strip())
        if "Stream #" in line and "Audio:" in line:
            audio_streams.append(line.strip())
    return {
        "duration_str": dur_str,
        "video_streams": len(video_streams),
        "audio_streams": len(audio_streams),
        "video_desc": video_streams[0] if video_streams else "",
    }


def _collect_visible_strings(spec: dict) -> list:
    out = []
    for sh in spec.get("shots", []):
        for k in ("left_label", "right_label", "formula_title", "num_label", "denom_label",
                  "result_label", "table_title", "table_subtitle", "table_footer",
                  "selected_part_title", "selected_part_sub", "micro_caption"):
            if k in sh and isinstance(sh[k], str) and sh[k].strip():
                out.append((k, sh[k]))
        for lbl in sh.get("exterior_labels", []):
            out.append(("exterior_label", str(lbl.get("text", ""))))
        arr = sh.get("array", {})
        for k in ("core_label", "base_label", "extra_label"):
            if k in arr:
                out.append((k, str(arr[k])))
        for tg in sh.get("tags", []):
            out.append(("tag", str(tg)))
        for nt in sh.get("note_tags", []):
            out.append(("note_tag", str(nt.get("text", ""))))
        for ch in sh.get("channels", []):
            out.append(("channel", str(ch.get("text", ""))))
        for k in ("badge", "title_badge", "chip_label"):
            if k in sh and isinstance(sh[k], dict):
                out.append((k, str(sh[k].get("text", ""))))
        mdl = sh.get("model", {})
        for ps in mdl.get("part_styles", {}).values():
            if "label" in ps:
                out.append(("part_label", str(ps["label"])))
    return out


def check_source_no_gradient() -> dict:
    here = os.path.dirname(os.path.abspath(__file__))
    hits = []
    pat = re.compile(r"(linear-gradient|radial-gradient|conic-gradient)", re.IGNORECASE)
    for fn in os.listdir(here):
        if fn.endswith((".py", ".css", ".html", ".js", ".mjs")) and fn != "qa_check.py":
            txt = open(os.path.join(here, fn), encoding="utf-8", errors="ignore").read()
            if pat.search(txt):
                hits.append(fn)
    return {"passed": len(hits) == 0, "hits": hits}


def run_qa(spec_path: str, mp4_path: str = None) -> dict:
    with open(spec_path, "r", encoding="utf-8") as f:
        spec = json.load(f)

    checks = {}
    # Gate 1: bg_mode solid_matte
    bg_mode = spec.get("bg_mode", "solid_matte")
    checks["bg_mode_solid"] = {"passed": bg_mode == "solid_matte", "value": bg_mode}

    # Gate 2: Zero debug/watermark strings in rendered text
    vis = _collect_visible_strings(spec)
    bad_dbg = [(k, v) for k, v in vis if FORBIDDEN_DEBUG_RE.search(v)]
    checks["zero_debug_or_watermark_text"] = {"passed": len(bad_dbg) == 0, "violations": bad_dbg}

    # Gate 3: Zero long burned-in subtitle sentences (short high-entropy labels only)
    long_lbls = [(k, v, len(v)) for k, v in vis if k not in ("table_footer", "micro_caption", "table_subtitle") and len(v) > 16]
    checks["short_labels_no_subtitles"] = {"passed": len(long_lbls) == 0, "violations": long_lbls}

    # Gate 4: Source code zero CSS/gradient check
    checks["source_no_gradient"] = check_source_no_gradient()

    if mp4_path:
        if not os.path.exists(mp4_path):
            raise FileNotFoundError(mp4_path)
        sp = probe_streams(mp4_path)
        checks["audio_streams_zero"] = {"passed": sp["audio_streams"] == 0, "audio_streams": sp["audio_streams"]}
        is_h264 = ("h264" in sp["video_desc"].lower()) and ("yuv420p" in sp["video_desc"].lower())
        checks["codec_h264_yuv420p"] = {"passed": is_h264, "desc": sp["video_desc"]}

        cap = cv2.VideoCapture(mp4_path)
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        fps = float(cap.get(cv2.CAP_PROP_FPS))
        nf = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))

        even_ok = (w % 2 == 0 and h % 2 == 0 and 128 <= w <= 4096 and 128 <= h <= 4096)
        checks["even_resolution"] = {"passed": even_ok, "width": w, "height": h}
        checks["fps_30"] = {"passed": 29.5 <= fps <= 30.5, "fps": round(fps, 3)}

        # Determine split-screen time windows (including outgoing cross-shot transition_in)
        split_windows = []
        shots_list = spec.get("shots", [])
        cur_t = 0.0
        for si, sh in enumerate(shots_list):
            d = float(sh["duration"])
            if sh.get("mode") == "matrix_table_sync":
                tail = 0.0
                if si + 1 < len(shots_list) and shots_list[si + 1].get("transition_in"):
                    tail = float(shots_list[si + 1]["transition_in"].get("duration", 0.36))
                split_windows.append((cur_t, cur_t + d + tail))
            cur_t += d

        sample_idx = np.linspace(0, max(0, nf - 1), min(18, max(2, nf)), dtype=int)
        max_corner_diff = 0.0
        dead_black_frames = 0
        hi_ratios = []
        diffs = []
        edge_crop_bad = 0
        prev_small = None
        pw, ph = max(14, w // 36), max(14, h // 36)
        portrait = h > w * 1.08

        for idx in sample_idx:
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(idx))
            ok, bgr = cap.read()
            if not ok:
                continue
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32)
            gray = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
            if float(gray.mean()) < 3.0 and float(gray.std()) < 1.5:
                dead_black_frames += 1

            ts = idx / max(1.0, fps)
            in_split = any(a - 0.05 <= ts <= b + 0.05 for a, b in split_windows)
            tl = float(np.median(gray[4:4 + ph, 4:4 + pw]))
            tr = float(np.median(gray[4:4 + ph, w - 4 - pw:w - 4]))
            bl = float(np.median(gray[h - 4 - ph:h - 4, 4:4 + pw]))
            br = float(np.median(gray[h - 4 - ph:h - 4, w - 4 - pw:w - 4]))
            if in_split:
                if portrait:
                    cdiff = max(abs(tl - tr), abs(bl - br))
                else:
                    cdiff = max(abs(tl - bl), abs(tr - br))
            else:
                # Use 3 darkest corners if a 3D foreground/gantry crosses one bottom corner
                vals = sorted([tl, tr, bl, br])
                cdiff = max(vals[2] - vals[0], abs(tl - tr))
            max_corner_diff = max(max_corner_diff, cdiff)

            hi_ratios.append(float(np.mean(gray > 165.0)) * 100.0)
            # Outer 1.2% rim shouldn't clip bright solid text blocks
            rim = max(2, min(w, h) // 100)
            border_hi = float(np.mean(np.concatenate([
                gray[:rim, :].ravel(), gray[-rim:, :].ravel(),
                gray[:, :rim].ravel(), gray[:, -rim:].ravel()
            ]) > 225.0))
            if border_hi > 0.06:
                edge_crop_bad += 1

            sm = cv2.resize(gray, (160, 90))
            if prev_small is not None:
                diffs.append(float(np.mean(np.abs(sm - prev_small))))
            prev_small = sm

        cap.release()
        checks["solid_non_gradient_corners"] = {
            "passed": max_corner_diff <= 4.0,
            "max_corner_luma_diff": round(max_corner_diff, 3),
            "limit": 4.0,
        }
        checks["zero_dead_black_frames"] = {"passed": dead_black_frames == 0, "count": dead_black_frames}
        avg_hi = float(np.mean(hi_ratios)) if hi_ratios else 0.0
        max_hi = float(np.max(hi_ratios)) if hi_ratios else 0.0
        checks["highlight_tier_balance"] = {
            "passed": (max_hi >= 0.20 and avg_hi <= 26.0),
            "avg_hi_pct": round(avg_hi, 3),
            "max_hi_pct": round(max_hi, 3),
        }
        avg_diff = float(np.mean(diffs)) if diffs else 0.0
        checks["temporal_motion_activity"] = {"passed": avg_diff > 0.08, "avg_frame_diff": round(avg_diff, 3)}
        checks["safe_margin_no_text_clip"] = {"passed": edge_crop_bad == 0, "bad_frames": edge_crop_bad}

    all_ok = all(v["passed"] for v in checks.values())
    return {
        "skill": "线框画细节拆解",
        "rule_ref": "原子化技能规则库/原子化技能正式成片硬规则.md",
        "spec": os.path.basename(spec_path),
        "video": os.path.basename(mp4_path) if mp4_path else None,
        "passed": all_ok,
        "checks": checks,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("spec", help="scene_spec.json")
    ap.add_argument("video", nargs="?", default=None, help="optional rendered .mp4")
    ap.add_argument("--report", default=None, help="optional output qa_report.json")
    args = ap.parse_args()
    rep = run_qa(args.spec, args.video)
    txt = json.dumps(rep, ensure_ascii=False, indent=2)
    print(txt)
    if args.report:
        os.makedirs(os.path.dirname(os.path.abspath(args.report)), exist_ok=True)
        with open(args.report, "w", encoding="utf-8") as f:
            f.write(txt + "\n")
    sys.exit(0 if rep["passed"] else 1)


if __name__ == "__main__":
    main()
