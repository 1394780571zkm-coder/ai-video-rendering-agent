#!/usr/bin/env python3
"""
极简策展深红谢幕片尾动画 — 原子化技能一键渲染入口 (1920x1080 @ 30fps)

固定不变资产（内置于技能目录，禁止随意改动）：
  - 背景：博物馆深红纯色 #780C07（零渐变）
  - 右侧固定视频：assets/fixed_outro_video.mp4（自动锁定总时长与音轨）
  - 本片制作团队：视频制作 / 音频编辑 / 文稿写作 — 创作团队
  - 结尾大字定格：感谢观看 下期再见 + 创作手记 + AI VIDEO STUDIO

每期可变参数（通过 --input JSON 传入）：
  - topic_en: 顶栏英文主题标签（可选，默认 "AI CINEMA"）
  - article_title: 本期文章/视频标题
  - summary_points: 全篇核心内容概括列表（建议 2~4 条，每条 12~30 字）
  - sources: 本片用到的外部视频/图片素材来源列表 [{"work": "...", "author": "..."}]（无外部素材时传 [] 自动跳过该段）
"""

import argparse
import json
import pathlib
import shutil
import subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

SKILL_ROOT = pathlib.Path(__file__).resolve().parent.parent
FONT_DIR = SKILL_ROOT / "assets" / "fonts"
FIXED_VIDEO = SKILL_ROOT / "assets" / "fixed_outro_video.mp4"

SERIF_VF = str(FONT_DIR / "NotoSerifSC-VF.ttf")
SANS_VF = str(FONT_DIR / "NotoSansSC-VF.ttf")
GEORGIA = str(FONT_DIR / "Georgia.ttf")
GEORGIA_ITALIC = str(FONT_DIR / "Georgia-Italic.ttf")

W, H = 1920, 1080
FPS = 30

# ============================================================
# 固定不变的个人品牌、制作团队与收尾宣言（每期文章通用）
# ============================================================
FIXED_CONFIG = {
    "bg_color": "#780C07",
    "title_eyebrow": "END // CREDITS",
    "title_sub": "— SUMMARY & ACKNOWLEDGMENTS",
    "header_right_sub": "谢幕致谢",
    "video_eyebrow_left": "ORIGINAL // MOTION REEL",
    "video_eyebrow_right": "16:9 · 1080P",
    "video_caption": "本工程原创动画效果展示",
    "opening_eyebrow": "RECAP & CREDITS",
    "summary_section_title": "全篇核心概括",
    "summary_section_en": "ARTICLE SUMMARY",
    "sources_section_title": "本片视频素材来源",
    "sources_section_en": "VIDEO SOURCES",
    "crew_section_title": "本片制作团队",
    "crew_section_en": "PRODUCTION CREDITS",
    "crew": [
        {"role": "视频制作", "name": "创作团队"},
        {"role": "音频编辑", "name": "创作团队"},
        {"role": "文稿写作", "name": "创作团队"},
    ],
    "finale_lines": [
        "感谢观看",
        "下期再见",
    ],
    "website_label": "创作手记",
    "website_url": "AI VIDEO STUDIO",
}


def find_ffmpeg_bin(name: str) -> str:
    found = shutil.which(name)
    if found:
        return found
    fallback = pathlib.Path(str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin')) / f"{name}.exe"
    if fallback.exists():
        return str(fallback)
    raise FileNotFoundError(f"未找到 {name}，请确认已安装 ffmpeg 或配置 PATH。")


def hex_to_rgb(h: str):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def load_font(path: str, size: int, weight: int | None = None):
    font = ImageFont.truetype(path, size)
    if weight is not None:
        try:
            font.set_variation_by_axes([weight])
        except Exception:
            pass
    return font


def probe_video(ffprobe_bin: str, video_path: str):
    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,width,height,r_frame_rate",
        "-of",
        "json",
        video_path,
    ]
    out = subprocess.check_output(cmd, text=True)
    data = json.loads(out)
    dur = float(data["format"]["duration"])
    has_audio = any(s.get("codec_type") == "audio" for s in data.get("streams", []))
    return dur, has_audio


def draw_tracked_text(draw: ImageDraw.ImageDraw, xy, text: str, font, fill, tracking: float = 0.0):
    x, y = xy
    if tracking == 0.0:
        draw.text((x, y), text, font=font, fill=fill)
        return
    for ch in text:
        draw.text((x, y), ch, font=font, fill=fill)
        x += draw.textlength(ch, font=font) + tracking


def measure_tracked_text(draw: ImageDraw.ImageDraw, text: str, font, tracking: float = 0.0) -> float:
    if not text:
        return 0.0
    if tracking == 0.0:
        return draw.textlength(text, font=font)
    return sum(draw.textlength(ch, font=font) for ch in text) + tracking * (len(text) - 1)


def wrap_text_lines(draw: ImageDraw.ImageDraw, text: str, font, max_width: float) -> list[str]:
    """Wrap CJK/mixed text cleanly by pixel width."""
    lines = []
    cur = ""
    for ch in text:
        if ch == "\n":
            lines.append(cur)
            cur = ""
            continue
        test = cur + ch
        if draw.textlength(test, font=font) <= max_width or not cur:
            cur = test
        else:
            lines.append(cur)
            cur = ch
    if cur:
        lines.append(cur)
    return lines or [""]


def build_static_backdrop(cfg: dict, bg_rgb: tuple[int, int, int], vid_box: tuple[int, int, int, int]):
    img = Image.new("RGBA", (W, H), (*bg_rgb, 255))
    draw = ImageDraw.Draw(img)

    vx, vy, vw, vh = vid_box
    ivory = (245, 239, 230, 255)
    ivory_soft = (207, 167, 160, 255)
    hairline = (245, 239, 230, 38)
    hairline_strong = (245, 239, 230, 72)

    f_head_bold = load_font(SANS_VF, 20, weight=700)
    f_head_reg = load_font(SANS_VF, 19, weight=400)
    f_head_sub = load_font(SANS_VF, 15, weight=400)
    f_head_cn = load_font(SERIF_VF, 18, weight=600)

    x_left = 76
    draw_tracked_text(draw, (x_left, 28), cfg["title_eyebrow"], f_head_bold, ivory, tracking=1.6)
    w_eb = measure_tracked_text(draw, cfg["title_eyebrow"], f_head_bold, tracking=1.6)
    draw.line([(x_left + w_eb + 14, 30), (x_left + w_eb + 14, 48)], fill=hairline_strong, width=1)
    draw_tracked_text(draw, (x_left + w_eb + 28, 29), cfg["topic_en"], f_head_reg, ivory_soft, tracking=2.0)
    draw_tracked_text(draw, (x_left, 56), cfg["title_sub"], f_head_sub, (207, 167, 160, 190), tracking=1.4)

    r_sub = cfg["header_right_sub"]
    w_rsub = draw.textlength(r_sub, font=f_head_cn)
    draw.text((W - 76 - w_rsub, 60), r_sub, font=f_head_cn, fill=ivory_soft)

    draw.line([(76, 92), (W - 76, 92)], fill=hairline, width=1)
    draw.line([(850, 146), (850, 964)], fill=(245, 239, 230, 30), width=1)

    shadow_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow_layer)
    sdraw.rounded_rectangle(
        [vx - 4, vy + 18, vx + vw + 4, vy + vh + 22],
        radius=18,
        fill=(32, 2, 1, 150),
    )
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=28))
    img = Image.alpha_composite(img, shadow_layer)
    draw = ImageDraw.Draw(img)

    draw.rounded_rectangle([vx - 2, vy - 2, vx + vw + 2, vy + vh + 2], radius=16, fill=(24, 6, 5, 255))

    f_vid_tag = load_font(SANS_VF, 16, weight=500)
    f_vid_cap = load_font(SERIF_VF, 22, weight=500)
    draw_tracked_text(draw, (vx + 2, vy - 34), cfg["video_eyebrow_left"], f_vid_tag, ivory_soft, tracking=1.8)
    w_vr = measure_tracked_text(draw, cfg["video_eyebrow_right"], f_vid_tag, tracking=1.4)
    draw_tracked_text(
        draw,
        (vx + vw - w_vr - 2, vy - 34),
        cfg["video_eyebrow_right"],
        f_vid_tag,
        (207, 167, 160, 175),
        tracking=1.4,
    )

    cap_y = vy + vh + 26
    draw.line([(vx, cap_y), (vx + 44, cap_y)], fill=ivory_soft, width=2)
    draw.text((vx + 58, cap_y - 14), cfg["video_caption"], font=f_vid_cap, fill=(245, 239, 230, 220))

    return img


def build_credits_strip_2x(cfg: dict, col_w: int, viewport_h: int):
    """
    Build 2x oversampled RGBA strip for buttery-smooth sub-pixel scrolling.
    Order:
      1. 全篇核心概括 (可变：article_title + summary_points)
      2. 本片视频素材来源 (可变：sources，空数组时自动跳过)
      3. 本片制作团队 (固定不变)
      4. 大字收尾 + 创作手记 (固定不变，结尾平滑定格居中)
    """
    S = 2
    sw = col_w * S
    dummy = ImageDraw.Draw(Image.new("RGBA", (10, 10)))

    f_eyebrow = load_font(SANS_VF, 18 * S, weight=600)
    f_article_title = load_font(SERIF_VF, 46 * S, weight=700)
    f_sec_title = load_font(SERIF_VF, 34 * S, weight=700)
    f_sec_en = load_font(GEORGIA_ITALIC, 18 * S)
    f_sum_idx = load_font(SANS_VF, 22 * S, weight=700)
    f_sum_text = load_font(SERIF_VF, 29 * S, weight=600)
    f_work = load_font(SERIF_VF, 32 * S, weight=600)
    f_author = load_font(SANS_VF, 24 * S, weight=400)
    f_role = load_font(SANS_VF, 25 * S, weight=500)
    f_name = load_font(SERIF_VF, 35 * S, weight=700)
    f_finale = load_font(SERIF_VF, 48 * S, weight=700)
    f_web_label = load_font(SERIF_VF, 54 * S, weight=700)
    f_web_url = load_font(SANS_VF, 26 * S, weight=600)

    white = (255, 255, 255, 255)
    white_92 = (255, 255, 255, 235)
    ivory_soft = (232, 201, 195, 225)
    rule_col = (255, 255, 255, 85)

    # Start near upper-middle of viewport so summary is immediately legible at t=0
    y = 140
    ops = []

    # ========================================================
    # SECTION 1: 全篇核心概括 (可变，最先展示)
    # ========================================================
    ops.append(("tracked", 0, y, cfg["opening_eyebrow"], f_eyebrow, ivory_soft, 3.0))
    y += 34

    article_title = cfg.get("article_title", "").strip()
    if article_title:
        title_lines = wrap_text_lines(dummy, article_title, f_article_title, (col_w - 20) * S)
        for tl in title_lines:
            ops.append(("text", 0, y, tl, f_article_title, white))
            y += 62
        y += 10

    ops.append(("line", 0, y, 76, y, (255, 255, 255, 190), 2))
    y += 42

    summary_points = [str(p).strip() for p in cfg.get("summary_points", []) if str(p).strip()]
    if summary_points:
        ops.append(("text", 0, y, cfg["summary_section_title"], f_sec_title, white))
        y += 44
        ops.append(("text", 0, y, cfg["summary_section_en"], f_sec_en, ivory_soft))
        y += 46

        for idx, pt in enumerate(summary_points, start=1):
            idx_str = f"{idx:02d}"
            ops.append(("text", 0, y + 6, idx_str, f_sum_idx, ivory_soft))
            wrapped = wrap_text_lines(dummy, pt, f_sum_text, (col_w - 64) * S)
            for li, line in enumerate(wrapped):
                ops.append(("text", 48, y + li * 42, line, f_sum_text, white))
            y += len(wrapped) * 42 + 24

        y += 28
        ops.append(("line", 0, y, 640, y, rule_col, 1))
        y += 56

    # ========================================================
    # SECTION 2: 本片视频素材来源 (可变，有外部素材时展示)
    # ========================================================
    sources = cfg.get("sources") or []
    if sources:
        ops.append(("text", 0, y, cfg["sources_section_title"], f_sec_title, white))
        y += 44
        ops.append(("text", 0, y, cfg["sources_section_en"], f_sec_en, ivory_soft))
        y += 48

        for item in sources:
            work = str(item.get("work", "")).strip()
            author = str(item.get("author", "")).strip()
            if work:
                wlines = wrap_text_lines(dummy, work, f_work, (col_w - 16) * S)
                for wl in wlines:
                    ops.append(("text", 0, y, wl, f_work, white))
                    y += 44
            if author:
                ops.append(("text", 8, y, f"作者：{author}", f_author, white_92))
                y += 48
            else:
                y += 16

        y += 28
        ops.append(("line", 0, y, 640, y, rule_col, 1))
        y += 56

    # ========================================================
    # SECTION 3: 本片制作团队 (固定不变)
    # ========================================================
    ops.append(("text", 0, y, cfg["crew_section_title"], f_sec_title, white))
    y += 44
    ops.append(("text", 0, y, cfg["crew_section_en"], f_sec_en, ivory_soft))
    y += 52

    for member in cfg["crew"]:
        ops.append(("crew_row", 0, y, member["role"], member["name"], f_role, f_name, white_92, white))
        y += 66

    # Generous clearance before Finale so top edge is 100% spotless during hold
    y += 200
    ops.append(("line", 0, y, 640, y, rule_col, 1))
    y += 200

    # ========================================================
    # SECTION 4: 大字收尾与创作手记 (固定不变，居中定格)
    # ========================================================
    finale_top = y
    for line in cfg["finale_lines"]:
        ops.append(("text", 0, y, line, f_finale, white))
        y += 72

    y += 42
    ops.append(("line", 0, y, 96, y, (255, 255, 255, 200), 3))
    y += 44

    ops.append(("text", 0, y, cfg["website_label"], f_web_label, white))
    y += 84

    ops.append(("url_pill", 0, y, cfg["website_url"], f_web_url, white))
    y += 72
    finale_bottom = y

    finale_center_y = 0.5 * (finale_top + finale_bottom)
    total_h = int(finale_bottom + viewport_h)

    strip = Image.new("RGBA", (sw, total_h * S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(strip)

    for op in ops:
        kind = op[0]
        if kind == "tracked":
            _, x, yy, text, font, fill, tr = op
            draw_tracked_text(draw, (x * S, yy * S), text, font, fill, tracking=tr * S)
        elif kind == "text":
            _, x, yy, text, font, fill = op
            draw.text((x * S, yy * S), text, font=font, fill=fill)
        elif kind == "line":
            _, x1, y1, x2, y2, fill, w = op
            draw.line([(x1 * S, y1 * S), (x2 * S, y2 * S)], fill=fill, width=w * S)
        elif kind == "crew_row":
            _, x, yy, role, name, fr, fn, fill_r, fill_n = op
            draw.text((x * S, (yy + 7) * S), role, font=fr, fill=fill_r)
            draw.text(((x + 168) * S, yy * S), name, font=fn, fill=fill_n)
        elif kind == "url_pill":
            _, x, yy, url, font, fill = op
            tw = draw.textlength(url, font=font)
            px, py = 24 * S, 16 * S
            box = [x * S, yy * S, x * S + tw + px * 2, yy * S + 34 * S + py * 2]
            draw.rounded_rectangle(
                box,
                radius=12 * S,
                fill=(92, 9, 5, 220),
                outline=(255, 255, 255, 190),
                width=2 * S,
            )
            draw.text((x * S + px, yy * S + py - 2 * S), url, font=font, fill=fill)

    return strip, finale_center_y, total_h


def build_rounded_mask(w: int, h: int, radius: int) -> np.ndarray:
    mask = Image.new("L", (w * 2, h * 2), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([0, 0, w * 2 - 1, h * 2 - 1], radius=radius * 2, fill=255)
    mask = mask.resize((w, h), Image.Resampling.LANCZOS)
    return np.array(mask, dtype=np.float32) / 255.0


def build_vertical_fade_mask(h: int, fade_px: int = 74) -> np.ndarray:
    m = np.ones((h, 1), dtype=np.float32)
    ramp = np.linspace(0.0, 1.0, fade_px, dtype=np.float32)
    ramp = ramp * ramp * (3.0 - 2.0 * ramp)
    m[:fade_px, 0] = ramp
    m[-fade_px:, 0] = ramp[::-1]
    return m


def scroll_position(t: float, scroll_end_t: float, max_scroll: float) -> float:
    """
    C1-continuous cinema scroll:
    - Brief 0.6s opening beat so viewers read the article title & first summary line
    - Smooth steady scroll through summary -> sources -> crew
    - Smooth ease-out landing onto Finale + personal website
    - Clean ~1.8s hold until end of video
    """
    t_start = 0.45
    if t <= t_start:
        return 0.0
    if t >= scroll_end_t:
        return max_scroll
    eff_t = t - t_start
    eff_dur = scroll_end_t - t_start
    t_accel = eff_dur * 0.08
    t_decel_start = eff_dur * 0.80
    d_decel = eff_dur - t_decel_start
    # Trapezoidal velocity profile (smooth ramp-in + constant cruise + smooth ramp-out)
    v = max_scroll / (0.5 * t_accel + (t_decel_start - t_accel) + 0.5 * d_decel)
    if eff_t < t_accel:
        return 0.5 * (v / t_accel) * eff_t * eff_t
    if eff_t <= t_decel_start:
        return 0.5 * v * t_accel + v * (eff_t - t_accel)
    u = eff_t - t_decel_start
    return 0.5 * v * t_accel + v * (t_decel_start - t_accel) + v * u - 0.5 * (v / d_decel) * (u * u)


def render_outro(input_json: str, output_mp4: str, keep_audio: bool = True, preview_sheet: str | None = None):
    ffmpeg_bin = find_ffmpeg_bin("ffmpeg")
    ffprobe_bin = find_ffmpeg_bin("ffprobe")

    if not FIXED_VIDEO.exists():
        raise FileNotFoundError(f"右侧固定演示视频缺失：{FIXED_VIDEO}")

    user_data = json.loads(pathlib.Path(input_json).read_text(encoding="utf-8"))

    # Merge user's variable fields with immutable FIXED_CONFIG
    cfg = dict(FIXED_CONFIG)
    cfg["topic_en"] = str(user_data.get("topic_en", "AI CINEMA")).strip() or "AI CINEMA"
    cfg["article_title"] = str(user_data.get("article_title", "")).strip()
    cfg["summary_points"] = user_data.get("summary_points", [])
    cfg["sources"] = user_data.get("sources", [])

    source_video = str(FIXED_VIDEO)
    duration, has_audio = probe_video(ffprobe_bin, source_video)
    total_frames = int(round(duration * FPS))
    print(f"[片尾原子技能] 固定右侧视频时长: {duration:.3f}s | {total_frames} 帧 @ {FPS}fps | 保留音轨: {keep_audio and has_audio}")

    bg_rgb = hex_to_rgb(cfg["bg_color"])

    vid_w, vid_h = 928, 522
    vid_x, vid_y = 904, 256
    vid_box = (vid_x, vid_y, vid_w, vid_h)

    col_x, col_y = 76, 126
    col_w, col_h = 740, 864

    backdrop = build_static_backdrop(cfg, bg_rgb, vid_box)
    strip_2x, finale_center_y, _ = build_credits_strip_2x(cfg, col_w, col_h)
    max_scroll = max(0.0, finale_center_y - col_h * 0.50)
    scroll_end_t = max(duration - 1.85, duration * 0.78)
    print(f"[片尾原子技能] 滚动距离: {max_scroll:.1f}px | 定格时间: t={scroll_end_t:.2f}s | 结尾停顿: {duration - scroll_end_t:.2f}s")

    fade_mask = build_vertical_fade_mask(col_h, fade_px=74)
    vid_mask = build_rounded_mask(vid_w, vid_h, radius=14)[:, :, None]
    f_timer = load_font(SANS_VF, 17, weight=600)

    border_img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(border_img)
    bdraw.rounded_rectangle(
        [vid_x, vid_y, vid_x + vid_w - 1, vid_y + vid_h - 1],
        radius=14,
        outline=(245, 239, 230, 82),
        width=2,
    )
    border_arr = np.array(border_img, dtype=np.float32)
    border_alpha = border_arr[:, :, 3:4] / 255.0
    border_rgb = border_arr[:, :, :3]

    pathlib.Path(output_mp4).parent.mkdir(parents=True, exist_ok=True)

    decode_cmd = [
        ffmpeg_bin,
        "-v",
        "error",
        "-i",
        source_video,
        "-vf",
        f"fps={FPS},scale={vid_w}:{vid_h}:flags=lanczos",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]

    encode_cmd = [
        ffmpeg_bin,
        "-y",
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{W}x{H}",
        "-r",
        str(FPS),
        "-i",
        "-",
    ]
    if keep_audio and has_audio:
        encode_cmd += ["-i", source_video, "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "192k", "-shortest"]
    else:
        encode_cmd += ["-an"]

    encode_cmd += [
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "17",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        output_mp4,
    ]

    dec_proc = subprocess.Popen(decode_cmd, stdout=subprocess.PIPE)
    enc_proc = subprocess.Popen(encode_cmd, stdin=subprocess.PIPE)

    backdrop_rgb = np.array(backdrop.convert("RGB"), dtype=np.float32)
    frame_bytes = vid_w * vid_h * 3
    last_vid_frame = np.zeros((vid_h, vid_w, 3), dtype=np.float32)

    try:
        for i in range(total_frames):
            t = i / FPS
            raw = dec_proc.stdout.read(frame_bytes)
            if len(raw) == frame_bytes:
                last_vid_frame = np.frombuffer(raw, dtype=np.uint8).reshape((vid_h, vid_w, 3)).astype(np.float32)

            canvas = backdrop_rgb.copy()

            roi = canvas[vid_y : vid_y + vid_h, vid_x : vid_x + vid_w]
            canvas[vid_y : vid_y + vid_h, vid_x : vid_x + vid_w] = (
                last_vid_frame * vid_mask + roi * (1.0 - vid_mask)
            )
            canvas = border_rgb * border_alpha + canvas * (1.0 - border_alpha)

            sy = scroll_position(t, scroll_end_t, max_scroll)
            crop_box = (0.0, sy * 2.0, col_w * 2.0, (sy + col_h) * 2.0)
            sliced = strip_2x.resize((col_w, col_h), resample=Image.Resampling.BILINEAR, box=crop_box)
            s_arr = np.array(sliced, dtype=np.float32)
            s_alpha = (s_arr[:, :, 3:4] / 255.0) * fade_mask[:, :, None]
            s_rgb = s_arr[:, :, :3]

            if t < 0.35:
                s_alpha *= t / 0.35

            c_roi = canvas[col_y : col_y + col_h, col_x : col_x + col_w]
            canvas[col_y : col_y + col_h, col_x : col_x + col_w] = s_rgb * s_alpha + c_roi * (1.0 - s_alpha)

            out_img = Image.fromarray(np.clip(canvas, 0, 255).astype(np.uint8), mode="RGB")
            tdraw = ImageDraw.Draw(out_img)
            sec_i = min(int(t), int(duration))
            timer_str = f"00:{sec_i:02d}"
            pill_w, pill_h = 98, 30
            px2 = W - 76
            px1 = px2 - pill_w
            py1 = 22
            tdraw.rounded_rectangle([px1, py1, px2, py1 + pill_h], radius=15, fill=(91, 8, 5))
            tdraw.ellipse([px1 + 14, py1 + 11, px1 + 22, py1 + 19], fill=(235, 195, 185))
            tdraw.text((px1 + 32, py1 + 5), timer_str, font=f_timer, fill=(245, 239, 230))

            enc_proc.stdin.write(out_img.tobytes())

            if (i + 1) % 60 == 0 or i == total_frames - 1:
                print(f"  Rendered {i + 1}/{total_frames} frames ({t:.2f}s / {duration:.2f}s)")
    finally:
        if dec_proc.stdout:
            dec_proc.stdout.close()
        if enc_proc.stdin:
            enc_proc.stdin.close()
        dec_proc.wait()
        ret = enc_proc.wait()
        if ret != 0:
            raise RuntimeError(f"FFmpeg encode failed with code {ret}")

    print(f"[片尾原子技能] 渲染完成：{output_mp4}")

    if preview_sheet:
        pathlib.Path(preview_sheet).parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [
                ffmpeg_bin,
                "-y",
                "-v",
                "error",
                "-i",
                output_mp4,
                "-vf",
                "fps=0.6,scale=640:-1,tile=3x2",
                "-frames:v",
                "1",
                preview_sheet,
            ],
            check=True,
        )
        print(f"[片尾原子技能] 已生成 6 帧预览拼图：{preview_sheet}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="极简策展深红谢幕片尾动画一键渲染脚本")
    parser.add_argument("--input", required=True, help="本期可变内容 JSON（包含 article_title、summary_points、sources）")
    parser.add_argument("--output", required=True, help="输出 MP4 路径")
    parser.add_argument("--no-audio", action="store_true", help="输出无音轨版本（默认保留右侧演示视频原始音轨）")
    parser.add_argument("--preview-sheet", default=None, help="可选：输出 3x2 预览拼图 JPG 路径")
    args = parser.parse_args()
    render_outro(args.input, args.output, keep_audio=not args.no_audio, preview_sheet=args.preview_sheet)
