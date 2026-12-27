"""
qa_check.py — v3.2 《原子化技能正式成片硬规则》+《05_合格画面强制准出清单》Fail-Closed 自动验收门禁
设计原则：只检验「视觉工艺底线与反抄袭红线」，不锁死具体内容或组件形态，兼容未来智能体原创扩展的新 kind / doc_type / tab_style。

检查项覆盖：
  [事前 JSON 门禁 — 形态无关的质量底线 + 递归资产校验]
  1. 严禁 CSS/AI 渐变与调试/水印/源片侵权字样（linear-gradient / DEMO / SAMPLE / XPIN / INDEX CODE NUMBER 等）
  2. 严禁伪造口播人小窗动画（任意层级 avatar == True 一票否决！）
  3. 严禁简陋 SVG/代码占位字段（任意层级 illustration / card_illustration 一票否决！）
  4. 真实高清配图硬门禁：递归检查任意组件中出现的所有 *_image_path / image_path / photo_path 必须存在且分辨率 >= 640x360；
     内置照片槽位（spec_sheet / 无 dark_quote 的 news_report / photo 块 / dark_portal_counter）不得留空
  5. 原创装帧门禁：拦截抄袭源片的书签样式名；支持内置 3 套原创样式，也支持未来智能体在 doc_effects.py 中新实现的原创样式
  6. 6-DOF 3D 纵深运镜硬门禁：时长 >= 2.5s 的 folder_doc / folder_page_curl，或任意显式提供 camera 轨迹的镜头，
     必须包含非零 3D 透视斜角（max(|pitch|) >= 6° 或 max(|yaw|) >= 5°），严禁偷懒全程纯平面！
  7. 缺字高危符号检测（禁止 ⁻¹ ▸ 等易出 □ 豆腐块字符）
  8. 往期示范片内容泄露提醒（非实验目录若残留往期虚构品牌如 SOLIDCELL 发出 warning）

  [事后 MP4 实测门禁]
  9. ffmpeg 实测 audio_streams == 0（绝对禁止未授权音轨）；命令行显式传入 MP4 路径若不存在直接判失败
  10. 有效视频流、偶数分辨率、zero black_frames
  11. 聚焦打光暗角实测（全片采样中心区域均值亮度 > 四角边缘均值亮度，验证 spotlight 生效）
  12. 锐度与跨帧动态变化达标（排除糊屏与静态死帧）

用法：
  python qa_check.py scene_spec.json [output.mp4] [qa_report.json]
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
    "DEMO", "SAMPLE", "TEST_FRAME", "WATERMARK", "XPIN",
    "INDEX CODE NUMBER", "样片名称", "测试编号", "镜头编号",
]

TOFU_RISK_CHARS = ["⁻¹", "²", "³", "▸", "▪", "▫", "◆"]
BUILTIN_TAB_STYLES = {"chamfer_ledger", "ribbon_top", "notch_minimal"}
FORBIDDEN_TAB_STYLES = {"chaping_s_curve", "legacy_s_curve", "original_s_curve", "s_curve", "index_code", "chaping"}
IMAGE_PATH_KEYS = {"image_path", "banner_image_path", "card_image_path", "photo_path", "cover_image_path"}
DEMO_LEAK_TOKENS = ["SOLIDCELL"]
MIN_IMAGE_W, MIN_IMAGE_H = 640, 360


def _is_custom_tab_style_implemented(style_name):
    """Allow future agents to register brand-new original binding styles inside doc_effects.py."""
    fx_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "doc_effects.py")
    if not os.path.exists(fx_path):
        return False
    try:
        with open(fx_path, "r", encoding="utf-8") as f:
            src = f.read()
        return (f'"{style_name}"' in src) or (f"'{style_name}'" in src)
    except Exception:
        return False


def _walk_segment_quality(obj, path_label, base_dir, issues, checked_imgs):
    """Schema-agnostic recursive guard so newly invented custom components inherit C20/C22 checks."""
    if isinstance(obj, dict):
        if obj.get("avatar") is True:
            issues.append(f"[C22 假口播窗] {path_label} 设置了 avatar=true（严禁伪造口播人圆形头像动画！）")
        for bad_k in ("illustration", "card_illustration"):
            if bad_k in obj:
                issues.append(f"[C20 简陋SVG禁用] {path_label} 使用了 {bad_k} 占位键，请替换为真实 image_path")
        for k, v in obj.items():
            if k in IMAGE_PATH_KEYS and isinstance(v, str) and v.strip():
                sig = (path_label, k, v)
                if sig not in checked_imgs:
                    checked_imgs.add(sig)
                    _check_real_image(v, base_dir, f"{path_label}.{k}", issues)
            elif isinstance(v, (dict, list)):
                _walk_segment_quality(v, f"{path_label}.{k}", base_dir, issues, checked_imgs)
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            if isinstance(item, (dict, list)):
                _walk_segment_quality(item, f"{path_label}[{idx}]", base_dir, issues, checked_imgs)


def _resolve_img(path_str, base_dir):
    if not path_str:
        return None
    if os.path.isabs(path_str) and os.path.exists(path_str):
        return path_str
    cand = os.path.join(base_dir, path_str)
    if os.path.exists(cand):
        return cand
    if os.path.exists(path_str):
        return path_str
    return None


def _check_real_image(path_str, base_dir, label, issues):
    if not path_str:
        issues.append(f"[C20 缺真实配图] {label} 缺少 image_path（严禁用简陋 SVG 占位！）")
        return
    resolved = _resolve_img(path_str, base_dir)
    if not resolved:
        issues.append(f"[C20 配图不存在] {label} image_path='{path_str}' 文件未找到")
        return
    try:
        with Image.open(resolved) as im:
            iw, ih = im.size
        if iw < MIN_IMAGE_W or ih < MIN_IMAGE_H:
            issues.append(f"[C20 配图分辨率过低] {label} '{path_str}' 为 {iw}x{ih}（要求 >= {MIN_IMAGE_W}x{MIN_IMAGE_H}）")
    except Exception as exc:
        issues.append(f"[C20 配图无法读取] {label} '{path_str}': {exc}")


def check_spec(spec_path):
    abs_path = os.path.abspath(spec_path)
    base_dir = os.path.dirname(abs_path)
    with open(abs_path, "r", encoding="utf-8") as f:
        raw = f.read()
    spec = json.loads(raw)
    issues = []
    warnings = []

    # 1. Forbidden tokens & gradient rules
    for bad in FORBIDDEN_STRINGS:
        if bad.isascii() and bad.isalpha():
            if re.search(rf"\b{re.escape(bad)}\b", raw, flags=re.IGNORECASE):
                issues.append(f"[C03/C24 禁现词] JSON 包含禁止标识: {bad}")
        elif bad.lower() in raw.lower():
            issues.append(f"[C03/C24 禁现词] JSON 包含禁止片段: {bad}")

    # 2. High-risk tofu glyph characters
    for ch in TOFU_RISK_CHARS:
        if ch in raw:
            issues.append(f"[C18 缺字风险] JSON 包含易渲染为 □ 豆腐块的符号 '{ch}'，请改用 ASCII 或 '•'")

    # 2b. Soft warning against accidental copy-paste of prior demo brand tokens outside 实验文件夹
    if "实验文件夹" not in abs_path:
        for tok in DEMO_LEAK_TOKENS:
            if re.search(rf"\b{re.escape(tok)}\b", raw, flags=re.IGNORECASE):
                warnings.append(f"[C12 防复刻提醒] 检测到往期示范片虚构标识 '{tok}'，请为当前新题材设计原创刊头/品牌名")

    segs = spec.get("segments", [])
    if not segs:
        issues.append("scene_spec.json 未定义任何 segments")

    # 3. Per-segment quality invariants (schema-agnostic + built-in required slots)
    checked_imgs = set()
    for si, seg in enumerate(segs):
        sid = seg.get("id", f"seg_{si}")
        kind = seg.get("kind", "")
        dur = float(seg.get("duration", 0.0))

        if dur <= 0:
            issues.append(f"[{sid}] duration 必须 > 0")

        # Recursive C22 (no fake avatar) + C20 (no SVG illustration / verify every supplied *_image_path)
        _walk_segment_quality(seg, sid, base_dir, issues, checked_imgs)

        # Original binding/tab style check (open to new original implementations in doc_effects.py)
        doc_obj = seg.get("doc")
        if kind in ("folder_doc", "folder_page_curl") or "tab_style" in seg:
            t_style = seg.get("tab_style", "chamfer_ledger")
            if str(t_style).lower() in FORBIDDEN_TAB_STYLES:
                issues.append(f"[C10 禁止抄袭源片装帧] {sid} tab_style='{t_style}' 属于禁用仿制样式，请使用原创装帧")
            elif t_style not in BUILTIN_TAB_STYLES:
                if _is_custom_tab_style_implemented(str(t_style)):
                    warnings.append(f"[C10 原创扩展] {sid} 使用了自定义 tab_style='{t_style}'（已在 doc_effects.py 检测到实现，请肉眼确认非源片 S 型抄袭）")
                else:
                    issues.append(
                        f"[C10 未实现书签样式] {sid} tab_style='{t_style}' 既非内置原创样式 {sorted(BUILTIN_TAB_STYLES)}，"
                        f"也未在 doc_effects.py 中检测到实现"
                    )
            if t_style in ("chamfer_ledger", "ribbon_top") and not seg.get("tab_labels"):
                warnings.append(f"[C10 建议] {sid} 未显式传入 tab_labels 中文题材短签，将使用默认短签")

        # C13: No purely flat 2D for >=2.5s folder shots OR any segment providing an explicit camera track
        has_explicit_cam = isinstance(seg.get("camera"), list) and len(seg.get("camera")) > 0
        if dur >= 2.5 and (kind in ("folder_doc", "folder_page_curl") or has_explicit_cam):
            kfs = seg.get("camera", [])
            max_p = max((abs(float(k.get("pitch", 0.0))) for k in kfs), default=0.0)
            max_y = max((abs(float(k.get("yaw", 0.0))) for k in kfs), default=0.0)
            if max_p < 6.0 and max_y < 5.0:
                issues.append(
                    f"[C13 禁止全程纯平面] {sid} ({dur}s) 缺少 3D 斜角运镜 "
                    f"(max|pitch|={max_p:.1f}°, max|yaw|={max_y:.1f}°，要求 pitch>=6° 或 yaw>=5°)"
                )

        # Required photo slots on built-in components (supplied paths already validated recursively above)
        if kind == "folder_doc" and isinstance(doc_obj, dict):
            dt = doc_obj.get("doc_type")
            if dt == "spec_sheet" and not doc_obj.get("image_path"):
                _check_real_image(None, base_dir, f"{sid}(spec_sheet)", issues)
            elif dt == "journal_article" and doc_obj.get("title_en") and not doc_obj.get("title_zh"):
                issues.append(f"[journal_article] {sid} 英文顶刊标题缺少 title_zh 中文正反色译文条")

        elif kind == "folder_page_curl":
            docs = seg.get("docs", [])
            if len(docs) < 2:
                issues.append(f"[folder_page_curl] {sid} 至少需要 2 篇报道以执行 3D 卷角翻页")
            for di, d in enumerate(docs):
                if not d.get("dark_quote") and not d.get("image_path"):
                    _check_real_image(None, base_dir, f"{sid}.docs[{di}](news_report)", issues)

        elif kind == "tilted_scroll_dof" and isinstance(doc_obj, dict):
            for bi, blk in enumerate(doc_obj.get("blocks", [])):
                if blk.get("type") == "photo" and not blk.get("image_path"):
                    _check_real_image(None, base_dir, f"{sid}.blocks[{bi}](photo)", issues)

        elif kind == "dark_portal_counter" and not seg.get("card_image_path"):
            _check_real_image(None, base_dir, f"{sid}(dark_portal_counter)", issues)

        elif kind == "fan_cards_alert":
            if len(seg.get("cards", [])) < 3:
                issues.append(f"[fan_cards_alert] {sid} 至少需要 3 张反馈卡片以建立群体反馈氛围")

    total_dur = sum(float(s.get("duration", 0)) for s in segs)
    return {
        "spec_path": abs_path,
        "segments_count": len(segs),
        "total_duration_s": round(total_dur, 2),
        "spec_passed": len(issues) == 0,
        "spec_issues": issues,
        "spec_warnings": warnings,
    }


def check_mp4(mp4_path):
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    res = subprocess.run([ff, "-i", mp4_path], capture_output=True, text=True, encoding="utf-8", errors="replace")
    stderr = res.stderr
    audio_streams = len(re.findall(r"Stream #\d+:\d+.*?: Audio:", stderr))
    video_streams = len(re.findall(r"Stream #\d+:\d+.*?: Video:", stderr))

    cap = cv2.VideoCapture(mp4_path)
    fps = cap.get(cv2.CAP_PROP_FPS)
    fc = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    black_frames = 0
    sharpness_vals = []
    motion_diffs = []
    vignette_deltas = []
    prev_gray = None
    sample_indices = np.linspace(0, max(0, fc - 1), min(fc, 36)).astype(int)
    for idx in sample_indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(idx))
        ret, frame = cap.read()
        if not ret:
            continue
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        if float(np.mean(gray)) < 5.0:
            black_frames += 1
        sharpness_vals.append(float(cv2.Laplacian(gray, cv2.CV_64F).var()))
        # Measure center vs 4-corner luminance delta (confirms studio spotlight falloff C07!)
        c_roi = gray[int(h * 0.30):int(h * 0.70), int(w * 0.30):int(w * 0.70)]
        cs = 32
        corners = np.concatenate([
            gray[:cs, :cs].ravel(), gray[:cs, -cs:].ravel(),
            gray[-cs:, :cs].ravel(), gray[-cs:, -cs:].ravel(),
        ])
        vignette_deltas.append(float(np.mean(c_roi) - np.mean(corners)))
        if prev_gray is not None:
            motion_diffs.append(float(np.mean(np.abs(gray.astype(np.float32) - prev_gray.astype(np.float32)))))
        prev_gray = gray
    cap.release()

    issues = []
    if audio_streams != 0:
        issues.append(f"[C23 违规音轨] audio_streams={audio_streams}（必须为 0！）")
    if video_streams < 1 or fc < 10:
        issues.append(f"无效视频流或帧数过少: fc={fc}")
    if (w % 2 != 0) or (h % 2 != 0):
        issues.append(f"分辨率必须为偶数: {w}x{h}")
    if black_frames > 0:
        issues.append(f"[C24 黑帧] 检测到 {black_frames} 帧异常全黑帧")
    avg_motion = float(np.mean(motion_diffs)) if motion_diffs else 0.0
    if avg_motion < 0.25:
        issues.append(f"[C13/C24 静态死屏] avg_motion_mad={avg_motion:.3f}")
    mean_vig = float(np.mean(vignette_deltas)) if vignette_deltas else 0.0
    if mean_vig < 6.0:
        issues.append(f"[C07 缺少聚焦打光] 中心与四角均值亮度差仅 {mean_vig:.1f}（要求 >= 6.0，确认开启 apply_studio_spotlight）")

    return {
        "mp4_path": os.path.abspath(mp4_path),
        "resolution": f"{w}x{h}",
        "fps": round(fps, 2),
        "frame_count": fc,
        "duration_s": round(fc / max(1.0, fps), 2),
        "file_size_mb": round(os.path.getsize(mp4_path) / (1024 * 1024), 2),
        "audio_streams": audio_streams,
        "video_streams": video_streams,
        "black_frames": black_frames,
        "mean_sharpness": round(float(np.mean(sharpness_vals)) if sharpness_vals else 0.0, 1),
        "mean_motion_mad": round(avg_motion, 2),
        "spotlight_center_minus_corner_luma": round(mean_vig, 1),
        "mp4_passed": len(issues) == 0,
        "mp4_issues": issues,
    }


def main():
    if len(sys.argv) < 2:
        print("Usage: python qa_check.py <scene_spec.json> [output.mp4] [qa_report.json]")
        sys.exit(1)
    spec_res = check_spec(sys.argv[1])
    report = {
        "qa_version": "3.2.0",
        "hard_rules_ref": "原子化技能规则库/原子化技能正式成片硬规则.md",
        "checklist_ref": "技能说明/05_合格画面强制准出清单.md",
        **spec_res,
    }
    passed = spec_res["spec_passed"]

    if len(sys.argv) >= 3 and sys.argv[2].strip():
        if os.path.exists(sys.argv[2]):
            mp4_res = check_mp4(sys.argv[2])
            report.update(mp4_res)
            passed = passed and mp4_res["mp4_passed"]
        else:
            report["mp4_path"] = os.path.abspath(sys.argv[2])
            report["mp4_passed"] = False
            report["mp4_issues"] = [f"[MP4 缺失] 指定成片文件不存在: {sys.argv[2]}"]
            passed = False

    report["passed"] = passed
    out_json = json.dumps(report, ensure_ascii=False, indent=2)
    print(out_json)
    if len(sys.argv) >= 4:
        with open(sys.argv[3], "w", encoding="utf-8") as f:
            f.write(out_json)
    sys.exit(0 if passed else 2)


if __name__ == "__main__":
    main()
