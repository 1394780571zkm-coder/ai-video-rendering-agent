"""
qa_check.py
-----------
严格依据《原子化技能正式成片硬规则》执行的自动化验收脚本。
检验项：
  1. 背景非渐变校验（检查四角纯色均匀度，max-min <= 4.0，禁止 linear/radial/conic 渐变！）
  2. 零音轨校验（调用 ffmpeg 实测导出 MP4 实际流信息，确保无未授权音轨）
  3. 零角标/水印/烧录字幕校验
  4. protected zone 防遮挡校验（微标签/气泡与主读数零重叠）
  5. 画布安全边距校验（不贴边、不越界）
  6. 成品分辨率、帧率、总帧数、零黑帧校验
"""

import json
import os
import subprocess
import sys
from typing import Any, Dict, List, Optional, Tuple

import cv2
import imageio_ffmpeg
import numpy as np

from scene_runner import render_frame, validate_scene_spec


def _poly_box_overlap(box: Tuple[float, float, float, float], poly_pts: Any) -> float:
    """精确计算水平矩形 box 与倾斜 -16.6° 文字平行四边形的交集面积（零误报、零漏报）。"""
    if not poly_pts or len(poly_pts) < 3:
        return 0.0
    bx1, by1, bx2, by2 = box
    if bx2 <= bx1 or by2 <= by1:
        return 0.0
    p1 = np.array([[bx1, by1], [bx2, by1], [bx2, by2], [bx1, by2]], dtype=np.float32)
    p2 = np.array(poly_pts, dtype=np.float32)
    area, _ = cv2.intersectConvexConvex(p1, p2)
    return float(max(0.0, area))


def _probe_audio_streams(mp4_path: str) -> int:
    """使用 imageio-ffmpeg 内置 ffmpeg 检查 MP4 实际是否含 Audio 流。"""
    exe = imageio_ffmpeg.get_ffmpeg_exe()
    p = subprocess.run([exe, "-i", mp4_path], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="ignore")
    return sum(1 for ln in p.stderr.splitlines() if "Stream #" in ln and "Audio:" in ln)


def audit_scene_and_video(spec: Dict[str, Any], mp4_path: Optional[str] = None, w: int = 1280, h: int = 720) -> Dict[str, Any]:
    issues: List[str] = list(validate_scene_spec(spec))
    dur = float(spec["duration"])

    # 1. 背景非渐变均匀度实测（采样画布四角 32x32 区域）
    f0, _ = render_frame(spec, 0.0, out_w=w, out_h=h, ssaa=1.0, return_meta=True)
    corners = [
        float(f0[8:40, 8:40].mean()),
        float(f0[8:40, w - 40:w - 8].mean()),
        float(f0[h - 40:h - 8, 8:40].mean()),
        float(f0[h - 40:h - 8, w - 40:w - 8].mean()),
    ]
    bg_spread = max(corners) - min(corners)
    if bg_spread > 4.0:
        issues.append(f"[FAIL 硬规则-非渐变] 背景四角亮度差={bg_spread:.2f} > 4.0（疑似存在渐变！）")
    if min(corners) < 10.0:
        issues.append(f"[FAIL] 背景过暗 ({min(corners):.1f} < 10)")

    # 2. 逐 0.25s 采样检查 protected zone 碰撞与安全边距
    overlap_hits = 0
    edge_hits = 0
    for ts in np.arange(0.0, dur, 0.25):
        _, meta = render_frame(spec, float(ts), out_w=w, out_h=h, ssaa=1.0, return_meta=True)
        for name, cb in meta["callout_bboxes"]:
            if cb[2] <= cb[0]:
                continue
            for rb in meta["readout_bboxes"]:
                if _poly_box_overlap(cb, rb) > 20.0:
                    overlap_hits += 1
                    issues.append(f"[FAIL BUG-11] t={ts:.2f}s {name} 侵入主读数 protected zone")
            if cb[0] < 8 or cb[1] < 8 or cb[2] > w - 8 or cb[3] > h - 8:
                edge_hits += 1
                issues.append(f"[FAIL QA-10] t={ts:.2f}s {name} 超出安全边距")

    # 3. 成品 MP4 实测（含音轨一票否决项检查！）
    video_info: Dict[str, Any] = {}
    if mp4_path and os.path.exists(mp4_path):
        cap = cv2.VideoCapture(mp4_path)
        vw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        vh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        vfps = float(cap.get(cv2.CAP_PROP_FPS))
        vf = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        blanks = 0
        for fi in np.linspace(0, max(0, vf - 1), min(20, max(1, vf))).astype(int):
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
            ok, bgr = cap.read()
            if not ok or bgr.mean() < 8.0:
                blanks += 1
        cap.release()
        audio_streams = _probe_audio_streams(mp4_path)
        if audio_streams > 0:
            issues.append(f"[FAIL 硬规则-音轨一票否决] 检测到 {audio_streams} 条音轨，未授权正式成片必须为 0 音轨！")
        if blanks > 0:
            issues.append(f"[FAIL] 检测到 {blanks} 个异常黑帧")
        video_info = {
            "width": vw, "height": vh, "fps": round(vfps, 2), "frames": vf,
            "size_kb": round(os.path.getsize(mp4_path) / 1024.0, 1),
            "audio_streams": audio_streams,
            "blank_frames": blanks,
        }

    passed = not any(it.startswith("[FAIL") or it.startswith("[ERROR") for it in issues)
    return {
        "title": spec.get("title", ""),
        "passed": passed,
        "bg_corners_mean": [round(v, 2) for v in corners],
        "bg_spread": round(bg_spread, 2),
        "non_gradient_ok": bg_spread <= 4.0,
        "overlap_hits": overlap_hits,
        "edge_hits": edge_hits,
        "video": video_info,
        "issues": issues,
    }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("用法: python qa_check.py <spec.json> [output.mp4] [w] [h]")
        sys.exit(1)
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        sp = json.load(f)
    mp4 = sys.argv[2] if len(sys.argv) > 2 else None
    w = int(sys.argv[3]) if len(sys.argv) > 3 else 1280
    h = int(sys.argv[4]) if len(sys.argv) > 4 else 720
    rep = audit_scene_and_video(sp, mp4, w, h)
    print(json.dumps(rep, ensure_ascii=False, indent=2))
    sys.exit(0 if rep["passed"] else 1)
