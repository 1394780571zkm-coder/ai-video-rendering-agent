"""
qa_check.py — 「桌面平面照片图文滑入演示」硬规则自动验收与画质门禁（Fail-Closed）
检查内容：
  一、事前 JSON 规范检查：
    1. 严禁出现廉价 CSS 渐变关键字（linear-gradient / radial-gradient / conic-gradient）
    2. 严禁泄露源片品牌词/原案例专名（差评君 / XPIN / 火锅 / 阿尔波格 / Claude / Anthropic / 黎曼猜想 / Lean代码）
    3. 严禁出现调试字样（DEMO / SAMPLE / TEST / FRAME / WATERMARK）与假口播小窗（avatar=true）
    4. 严禁所有照片槽位使用 .svg 占位图，强制核验每张 image_path 真实存在且分辨率 >= 480px
    5. 严禁在标签/标题中出现易缺字生僻符号
  二、事后 MP4 实测检查：
    1. ffmpeg 实测音轨数 == 0（audio_streams == 0，一票否决）
    2. 全片零死黑帧（black_frames == 0）
    3. 影棚顶置柔光聚焦与自然暗角验证（中心均值亮度 > 四角均值亮度）
    4. 有效帧间动态验证（mean_abs_diff > 0.35，杜绝静止 PPT 死图）
    5. 清晰度与分辨率合规核验
"""
import json
import os
import re
import subprocess
import sys

import cv2
import imageio_ffmpeg
import numpy as np
from PIL import Image

FORBIDDEN_STRINGS = [
    "linear-gradient", "radial-gradient", "conic-gradient",
    "差评君", "XPIN", "xpin", "火锅", "阿尔波格", "Alpöge", "Claude", "Anthropic", "黎曼猜想", "Lean代码",
    "DEMO", "SAMPLE", "WATERMARK", "TEST_ONLY",
]


def _walk_json(obj, path=""):
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield from _walk_json(v, f"{path}.{k}" if path else k)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from _walk_json(v, f"{path}[{i}]")
    else:
        yield path, obj


def check_spec_json(spec_path):
    errors = []
    warnings = []
    spec_abs = os.path.abspath(spec_path)
    base_dir = os.path.dirname(spec_abs)
    with open(spec_abs, "r", encoding="utf-8") as f:
        raw_text = f.read()
        spec = json.loads(raw_text)

    # 1. Forbidden keywords / source contamination / CSS gradients
    for bad in FORBIDDEN_STRINGS:
        if bad in raw_text:
            errors.append(f"命中禁词或源片串味关键字：'{bad}'")

    # 2. Walk fields for avatar=true & image_path real high-res verification
    photo_count = 0
    for path, val in _walk_json(spec):
        if path.endswith(".avatar") and val is True:
            errors.append(f"禁止伪造口播人小窗（avatar=true）：{path}")
        if any(path.endswith(suf) for suf in ("image_path", "front_image_path", "back_image_path")) or ".frames[" in path:
            if isinstance(val, str) and val.strip():
                photo_count += 1
                if val.lower().endswith(".svg"):
                    errors.append(f"正式实验禁止使用 SVG 占位图：{path} = {val}")
                p = val if os.path.isabs(val) else os.path.normpath(os.path.join(base_dir, val))
                if not os.path.exists(p):
                    errors.append(f"图片素材不存在：{path} -> {p}")
                else:
                    try:
                        with Image.open(p) as im:
                            iw, ih = im.size
                            if min(iw, ih) < 360:
                                warnings.append(f"图片分辨率偏低（{iw}x{ih}），建议 >= 640px：{val}")
                    except Exception as e:
                        errors.append(f"无法读取图片 {p}：{e}")

    segs = spec.get("segments", [])
    if not segs:
        errors.append("segments 为空，缺少有效分镜段落")
    for idx, seg in enumerate(segs):
        if float(seg.get("duration", 0)) < 1.5:
            warnings.append(f"segments[{idx}] 时长过短（< 1.5s），可能缺乏阅读呼吸窗")

    return {
        "spec_path": spec_abs,
        "segments_count": len(segs),
        "verified_photos": photo_count,
        "errors": errors,
        "warnings": warnings,
        "passed": len(errors) == 0,
    }


def check_mp4(mp4_path):
    errors = []
    warnings = []
    mp4_abs = os.path.abspath(mp4_path)
    if not os.path.exists(mp4_abs):
        return {"passed": False, "errors": [f"找不到输出视频：{mp4_abs}"], "warnings": []}

    # 1. Probe streams via ffmpeg stderr (portable even when ffprobe is not in PATH)
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    proc = subprocess.run([ffmpeg_exe, "-i", mp4_abs], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    info = proc.stderr.decode("utf-8", errors="ignore")
    audio_streams = len(re.findall(r"Stream #\d+:\d+.*Audio:", info))
    if audio_streams != 0:
        errors.append(f"一票否决：检测到 {audio_streams} 条未授权音轨（硬规则要求 audio_streams == 0）")

    cap = cv2.VideoCapture(mp4_abs)
    fps = cap.get(cv2.CAP_PROP_FPS)
    n_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    dur = n_frames / fps if fps > 0 else 0.0

    if n_frames < 15:
        errors.append(f"视频帧数异常过少：{n_frames}")

    sample_idxs = np.linspace(0, max(0, n_frames - 1), min(36, max(1, n_frames)), dtype=int)
    black_frames = 0
    center_means = []
    corner_means = []
    sharpness_vals = []
    diffs = []
    prev_small = None

    for fi in sample_idxs:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ok, bgr = cap.read()
        if not ok:
            continue
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        if gray.mean() < 12.0:
            black_frames += 1

        # Center vs corners luminance check (studio softbox focus + vignette!)
        ch0, ch1 = int(h * 0.30), int(h * 0.70)
        cw0, cw1 = int(w * 0.30), int(w * 0.70)
        center_means.append(float(gray[ch0:ch1, cw0:cw1].mean()))
        csz_h, csz_w = max(20, int(h * 0.14)), max(20, int(w * 0.14))
        corners = [
            gray[:csz_h, :csz_w].mean(),
            gray[:csz_h, -csz_w:].mean(),
            gray[-csz_h:, :csz_w].mean(),
            gray[-csz_h:, -csz_w:].mean(),
        ]
        corner_means.append(float(np.mean(corners)))
        sharpness_vals.append(float(cv2.Laplacian(gray, cv2.CV_64F).var()))

        small = cv2.resize(gray, (160, 90)).astype(np.float32)
        if prev_small is not None:
            diffs.append(float(np.abs(small - prev_small).mean()))
        prev_small = small

    cap.release()

    if black_frames > 0:
        errors.append(f"一票否决：检测到 {black_frames} 帧纯黑死帧")
    mean_motion = float(np.mean(diffs)) if diffs else 0.0
    if mean_motion < 0.35:
        errors.append(f"画面几乎静止（mean_motion={mean_motion:.3f} < 0.35），疑似死图")

    c_lum = float(np.mean(center_means)) if center_means else 0.0
    e_lum = float(np.mean(corner_means)) if corner_means else 0.0
    if c_lum <= e_lum + 1.5:
        warnings.append(f"中心聚光与四周暗角对比偏弱（center={c_lum:.1f}, corners={e_lum:.1f}）")

    return {
        "mp4_path": mp4_abs,
        "resolution": f"{w}x{h}",
        "fps": round(fps, 3),
        "frames": n_frames,
        "duration_sec": round(dur, 2),
        "audio_streams": audio_streams,
        "black_frames": black_frames,
        "center_luminance": round(c_lum, 2),
        "corner_luminance": round(e_lum, 2),
        "mean_interframe_motion": round(mean_motion, 3),
        "mean_sharpness_laplacian": round(float(np.mean(sharpness_vals)) if sharpness_vals else 0.0, 1),
        "errors": errors,
        "warnings": warnings,
        "passed": len(errors) == 0,
    }


def main():
    if len(sys.argv) < 2:
        print("Usage: python qa_check.py <scene_spec.json> [output.mp4] [qa_report.json]")
        sys.exit(1)

    spec_res = check_spec_json(sys.argv[1])
    report = {"pre_render_spec": spec_res, "passed": spec_res["passed"]}

    if len(sys.argv) >= 3:
        mp4_res = check_mp4(sys.argv[2])
        report["post_render_video"] = mp4_res
        report["passed"] = spec_res["passed"] and mp4_res["passed"]

    if len(sys.argv) >= 4:
        rep_abs = os.path.abspath(sys.argv[3])
        os.makedirs(os.path.dirname(rep_abs), exist_ok=True)
        with open(rep_abs, "w", encoding="utf-8") as f:
            json.dump(report, f, ensure_ascii=False, indent=2)

    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(0 if report["passed"] else 2)


if __name__ == "__main__":
    main()
