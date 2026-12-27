"""
tabletop_components.py — 高定桌面载体、俯拍实物道具与极简信息图工坊
用于「桌面平面照片图文滑入演示」独立原子化技能母工程。
工艺承诺：
  - 所有照片槽位第一优先嵌入真实高清照片（PNG/JPG/WEBP），严禁简陋矢量假图占位！
  - 所有标签、角标、胶囊、铭牌文字均采用 draw_centered_text 严格垂直绝对居中！
  - 所有实物道具均具备真实分层明暗、材质纹理与立体结构细节，非廉价纯色块！
  - 100% 彻底去品牌化（零原片商标/吉祥物/品牌输入框）。
"""
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw

from motion_physics import clamp, lerp
from tabletop_materials import (
    apply_diagonal_peel,
    draw_centered_text,
    generate_paper_stock,
    get_font,
    hex_to_rgb,
)

_IMG_CACHE = {}


def load_photo_rgb(image_path, target_w, target_h, base_dir=None, fit="cover"):
    """Load real high-res photo from disk with smart center-crop and Lanczos scaling."""
    if not image_path:
        raise ValueError("照片槽位缺少 image_path，正式渲染严禁留空或使用简陋占位！")
    p = image_path
    if not os.path.isabs(p) and base_dir:
        cand = os.path.normpath(os.path.join(base_dir, p))
        if os.path.exists(cand):
            p = cand
    if not os.path.exists(p):
        raise FileNotFoundError(f"找不到真实图片素材：{p}")

    key = (os.path.abspath(p), int(target_w), int(target_h), fit)
    if key in _IMG_CACHE:
        return _IMG_CACHE[key].copy()

    pil = Image.open(p).convert("RGB")
    iw, ih = pil.size
    tw, th = max(4, int(target_w)), max(4, int(target_h))

    if fit == "cover":
        scale = max(tw / iw, th / ih)
        nw, nh = int(round(iw * scale)), int(round(ih * scale))
        resized = pil.resize((nw, nh), Image.Resampling.LANCZOS)
        x0 = max(0, (nw - tw) // 2)
        y0 = max(0, (nh - th) // 2)
        cropped = resized.crop((x0, y0, x0 + tw, y0 + th))
    else:
        scale = min(tw / iw, th / ih)
        nw, nh = int(round(iw * scale)), int(round(ih * scale))
        resized = pil.resize((nw, nh), Image.Resampling.LANCZOS)
        cropped = Image.new("RGB", (tw, th), (245, 243, 238))
        cropped.paste(resized, ((tw - nw) // 2, (th - nh) // 2))

    arr = np.array(cropped, dtype=np.uint8)
    if len(_IMG_CACHE) < 64:
        _IMG_CACHE[key] = arr
    return arr.copy()


def _rounded_mask(w, h, radius):
    mask = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([0, 0, w - 1, h - 1], radius=max(1, int(radius)), fill=255)
    return np.array(mask, dtype=np.uint8)


# ---------------------------------------------------------------------------
# 1. Physical Photo & Media Card Frames
# ---------------------------------------------------------------------------
def make_polaroid_card(image_path, w=320, h=380, base_dir=None, caption="",
                       index_num=None, accent_hex="#8de844",
                       check_count=0, check_active=0, code_header="",
                       border_ratio=0.065, bottom_ratio=0.19, seed=11):
    """
    Authentic tactile Polaroid / archival print card (RGBA):
      - Multi-frequency matte cream paper stock with subtle edge highlight
      - Recessed hairline inner photo border
      - Optional top-left green/accent circular index badge (1, 2, 3, 4)
      - Optional micro archival top code header (e.g. 'ARCHIVE · 04')
      - Optional bottom caption OR bottom verification checkmarks (U03 turnaround style!)
    """
    paper_rgb = generate_paper_stock(w, h, (247, 245, 239), kind="polaroid_matte", seed=seed)
    rgba = np.dstack([paper_rgb, np.full((h, w), 255, dtype=np.uint8)])

    pad_x = max(10, int(round(w * border_ratio)))
    pad_top = max(12, int(round(w * (border_ratio + (0.04 if code_header else 0.01)))))
    pad_bot = max(24, int(round(h * bottom_ratio)))
    pw = max(20, w - pad_x * 2)
    ph = max(20, h - pad_top - pad_bot)

    photo = load_photo_rgb(image_path, pw, ph, base_dir=base_dir, fit="cover")
    rgba[pad_top:pad_top + ph, pad_x:pad_x + pw, :3] = photo

    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)

    # Outer tactile bevel & subtle edge definition
    draw.rectangle([0, 0, w - 1, h - 1], outline=(212, 208, 198, 255), width=2)
    draw.line([(1, 1), (w - 2, 1)], fill=(255, 255, 255, 220), width=1)
    # Recessed inner photo slot shadow
    draw.rectangle([pad_x - 1, pad_top - 1, pad_x + pw, pad_top + ph], outline=(168, 164, 155, 220), width=1)

    if code_header:
        cf = get_font(max(10, int(w * 0.036)), "mono")
        draw.text((pad_x, max(4, pad_top - int(w * 0.056))), code_header, fill=(132, 130, 124, 230), font=cf)

    if caption:
        f_cap = get_font(max(13, int(w * 0.058)), "regular")
        draw_centered_text(draw, (pad_x, pad_top + ph + 4, w - pad_x, h - 6), caption, f_cap, (52, 54, 58, 255))

    if check_count > 0:
        acc_rgb = hex_to_rgb(accent_hex)
        cy = pad_top + ph + pad_bot // 2
        r = max(9, int(min(w, pad_bot) * 0.24))
        for i in range(check_count):
            cx = int(pad_x + pw * (i + 0.5) / check_count)
            active = (i < check_active)
            col = (*acc_rgb, 255) if active else (218, 216, 210, 255)
            draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col)
            if active:
                # Crisp checkmark stroke
                pts = [(cx - r * 0.44, cy + r * 0.02), (cx - r * 0.12, cy + r * 0.36), (cx + r * 0.46, cy - r * 0.34)]
                draw.line(pts, fill=(255, 255, 255, 255), width=max(2, r // 4))

    if index_num is not None:
        acc_rgb = hex_to_rgb(accent_hex)
        r = max(12, int(w * 0.055))
        ix, iy = pad_x + r // 2 + 2, pad_top + r // 2 + 2
        draw.ellipse([ix - r, iy - r, ix + r, iy + r], fill=(*acc_rgb, 255), outline=(255, 255, 255, 235), width=2)
        nf = get_font(max(12, int(r * 1.15)), "bold")
        draw_centered_text(draw, (ix - r, iy - r, ix + r, iy + r), str(index_num), nf, (20, 28, 16, 255))

    # Crisp subtle rounded paper corners
    mask = _rounded_mask(w, h, 4)
    out = np.array(pil, dtype=np.uint8)
    out[:, :, 3] = np.minimum(out[:, :, 3], mask)
    return out


def make_social_photo_card(image_path, w=300, h=345, base_dir=None,
                           handle="现场档案", accent_hex="#e56a38", seed=19):
    """Minimal watermark-free editorial feed photo card (inspired by U01's fan stack)."""
    paper_rgb = generate_paper_stock(w, h, (250, 249, 246), kind="polaroid_matte", seed=seed)
    rgba = np.dstack([paper_rgb, np.full((h, w), 255, dtype=np.uint8)])
    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)

    top_h = max(32, int(h * 0.115))
    bot_h = max(30, int(h * 0.105))
    pad_x = max(10, int(w * 0.045))
    pw = w - pad_x * 2
    ph = h - top_h - bot_h

    # Header avatar dot + clean short handle
    acc = hex_to_rgb(accent_hex)
    ar = max(8, int(top_h * 0.28))
    ax, ay = pad_x + ar, top_h // 2
    draw.ellipse([ax - ar, ay - ar, ax + ar, ay + ar], fill=(*acc, 255))
    hf = get_font(max(12, int(w * 0.048)), "bold")
    draw.text((ax + ar + 8, ay - int(w * 0.032)), handle, fill=(46, 48, 54, 245), font=hf)

    # Embed real photo
    photo = load_photo_rgb(image_path, pw, ph, base_dir=base_dir, fit="cover")
    arr = np.array(pil, dtype=np.uint8)
    arr[top_h:top_h + ph, pad_x:pad_x + pw, :3] = photo
    pil = Image.fromarray(arr, mode="RGBA")
    draw = ImageDraw.Draw(pil)

    # Subtle bottom minimalist UI indicators (clean geometric strokes, no spam text)
    by = top_h + ph + bot_h // 2
    ic_col = (145, 146, 150, 220)
    # Tiny circle/bookmark/line indicators
    draw.ellipse([pad_x + 4, by - 5, pad_x + 14, by + 5], outline=ic_col, width=2)
    draw.line([(pad_x + 24, by), (pad_x + 68, by)], fill=(196, 194, 188, 220), width=2)
    draw.rounded_rectangle([w - pad_x - 34, by - 5, w - pad_x - 4, by + 5], radius=3, fill=(226, 224, 218, 230))

    # Crisp rounded card border
    draw.rounded_rectangle([0, 0, w - 1, h - 1], radius=10, outline=(212, 210, 204, 255), width=2)
    out = np.array(pil, dtype=np.uint8)
    out[:, :, 3] = np.minimum(out[:, :, 3], _rounded_mask(w, h, 10))
    return out


def make_cutout_frame_card(image_path, w=460, h=340, base_dir=None,
                           inner_bg_hex="#18191c", frame_hex="#f3efe5",
                           sticker_outline=True, seed=23):
    """
    Studio matte frame card (U02 style): thick cream border + high-contrast dark/accent inner mat
    + crisp photo inset (with subtle white archival mount border).
    """
    paper = generate_paper_stock(w, h, hex_to_rgb(frame_hex), kind="polaroid_matte", seed=seed)
    rgba = np.dstack([paper, np.full((h, w), 255, dtype=np.uint8)])
    pad = max(14, int(min(w, h) * 0.055))
    iw, ih = w - pad * 2, h - pad * 2

    in_rgb = hex_to_rgb(inner_bg_hex)
    inner_mat = generate_paper_stock(iw, ih, in_rgb, kind="neon_sticker", seed=seed + 3)
    rgba[pad:pad + ih, pad:pad + iw, :3] = inner_mat

    if sticker_outline:
        # Place photo framed with clean die-cut white margin inside inner mat
        in_pad_x = max(14, int(iw * 0.08))
        in_pad_y = max(12, int(ih * 0.07))
        pw, ph = iw - in_pad_x * 2, ih - in_pad_y * 2
        photo = load_photo_rgb(image_path, pw, ph, base_dir=base_dir, fit="cover")
        px0, py0 = pad + in_pad_x, pad + in_pad_y
        # White die-cut mat border around photo
        bw = 5
        rgba[py0 - bw:py0 + ph + bw, px0 - bw:px0 + pw + bw, :3] = (248, 247, 243)
        rgba[py0:py0 + ph, px0:px0 + pw, :3] = photo
    else:
        photo = load_photo_rgb(image_path, iw, ih, base_dir=base_dir, fit="cover")
        rgba[pad:pad + ih, pad:pad + iw, :3] = photo

    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)
    draw.rectangle([0, 0, w - 1, h - 1], outline=(206, 200, 188, 255), width=2)
    draw.rectangle([pad - 1, pad - 1, pad + iw, pad + ih], outline=(110, 108, 102, 180), width=1)
    out = np.array(pil, dtype=np.uint8)
    out[:, :, 3] = np.minimum(out[:, :, 3], _rounded_mask(w, h, 3))
    return out


def make_filmstrip_frame(image_path, w=230, h=156, base_dir=None, frame_code="35MM · 01A"):
    """Authentic 35mm cinema filmstrip frame with rounded top/bottom sprocket holes (U03 style!)."""
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[:, :, :3] = (26, 27, 30)
    rgba[:, :, 3] = 255
    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)

    band_h = max(20, int(h * 0.155))
    pad_x = max(10, int(w * 0.045))
    pw = w - pad_x * 2
    ph = h - band_h * 2

    photo = load_photo_rgb(image_path, pw, ph, base_dir=base_dir, fit="cover")
    arr = np.array(pil, dtype=np.uint8)
    arr[band_h:band_h + ph, pad_x:pad_x + pw, :3] = photo

    # Punch authentic rounded sprocket holes (true Alpha cutout!)
    pil = Image.fromarray(arr, mode="RGBA")
    draw = ImageDraw.Draw(pil)
    n_holes = 7
    hole_w = max(8, int(w * 0.062))
    hole_h = max(8, int(band_h * 0.56))
    for i in range(n_holes):
        hx = int(lerp(pad_x + hole_w * 0.5, w - pad_x - hole_w * 0.5, i / max(1, n_holes - 1)))
        for by in (band_h // 2, h - band_h // 2):
            box = [hx - hole_w // 2, by - hole_h // 2, hx + hole_w // 2, by + hole_h // 2]
            draw.rounded_rectangle(box, radius=3, fill=(0, 0, 0, 0), outline=(72, 74, 78, 220), width=1)

    # Subtle edge code print
    ef = get_font(max(8, int(band_h * 0.34)), "mono")
    draw.text((pad_x + 2, 1), frame_code, fill=(198, 152, 72, 175), font=ef)
    draw.rectangle([0, 0, w - 1, h - 1], outline=(56, 58, 64, 255), width=1)
    return np.array(pil, dtype=np.uint8)


def make_prompt_slip(w=150, h=220, lines_count=16, seed=31):
    """Long textured fine-lined text slip that unfurls downward from behind storyboard cards (U03)."""
    paper = generate_paper_stock(w, h, (244, 241, 232), kind="sketch_paper", seed=seed)
    rgba = np.dstack([paper, np.full((h, w), 255, dtype=np.uint8)])
    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)

    rng = np.random.default_rng(seed)
    pad_x = max(12, int(w * 0.10))
    y = 18
    step = max(9, (h - 32) // max(4, lines_count))
    for i in range(lines_count):
        if y > h - 14:
            break
        # Natural varied-width handwritten/typed prose rhythm lines (tactile texture, not PPT clutter!)
        frac = rng.uniform(0.58, 0.96) if (i % 4 != 3) else rng.uniform(0.32, 0.62)
        lw = int((w - pad_x * 2) * frac)
        col = (128, 126, 120, 200) if i == 0 else (154, 151, 144, 175)
        draw.line([(pad_x, y), (pad_x + lw, y)], fill=col, width=2 if i == 0 else 1)
        y += step
    draw.rectangle([0, 0, w - 1, h - 1], outline=(204, 198, 186, 255), width=1)
    return np.array(pil, dtype=np.uint8)


def make_video_preview_card(image_path, w=420, h=280, base_dir=None, expand_u=0.0):
    """
    Polaroid video preview card with frosted circular play button (U02 climax).
    expand_u in [0..1] smoothly dissolves paper frame & play icon into a rounded full-bleed player!
    """
    eu = clamp(expand_u, 0.0, 1.0)
    pad = int(round(lerp(16.0, 0.0, eu)))
    pw = max(20, w - pad * 2)
    ph = max(20, h - pad * 2)

    paper = generate_paper_stock(w, h, (246, 243, 236), kind="polaroid_matte", seed=41)
    rgba = np.dstack([paper, np.full((h, w), 255, dtype=np.uint8)])
    photo = load_photo_rgb(image_path, pw, ph, base_dir=base_dir, fit="cover")
    rgba[pad:pad + ph, pad:pad + pw, :3] = photo

    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)

    # Frosted play button fades cleanly during click expansion
    play_alpha = int(round(235 * (1.0 - clamp(eu * 2.2, 0.0, 1.0))))
    if play_alpha > 8:
        cx, cy = w // 2, h // 2
        r = max(22, int(min(w, h) * 0.14))
        draw.ellipse([cx - r, cy - r, cx + r, cy + r],
                     fill=(255, 255, 255, int(play_alpha * 0.72)),
                     outline=(255, 255, 255, play_alpha), width=2)
        tri = [
            (cx - r * 0.28, cy - r * 0.42),
            (cx - r * 0.28, cy + r * 0.42),
            (cx + r * 0.46, cy),
        ]
        draw.polygon(tri, fill=(32, 36, 42, play_alpha))

    rad = int(round(lerp(4.0, 16.0, eu)))
    if pad > 1:
        draw.rounded_rectangle([0, 0, w - 1, h - 1], radius=rad, outline=(206, 202, 194, 255), width=2)
    out = np.array(pil, dtype=np.uint8)
    out[:, :, 3] = np.minimum(out[:, :, 3], _rounded_mask(w, h, max(2, rad)))
    return out


def make_lanyard_badge(front_image_path, back_image_path=None, w=230, h=350,
                       base_dir=None, peel_u=0.0, lanyard_hex="#68cc34",
                       tag_text="", tag_bg_hex="#8de844", tag_text_hex="#14200c",
                       tag_u=1.0):
    """
    Hanging PVC lanyard ID badge with chrome clip, woven strap, embedded photo supporting
    diagonal page-peel twist reveal (front_image -> back_image), and bottom role sticker (U03!).
    """
    strap_h = int(h * 0.22)
    card_y = strap_h
    card_h = h - strap_h
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)

    cx = w // 2
    l_rgb = hex_to_rgb(lanyard_hex)
    # Woven lanyard ribbon descending from top
    rw = max(14, int(w * 0.085))
    draw.rectangle([cx - rw // 2, 0, cx + rw // 2, strap_h - 14], fill=(*l_rgb, 255))
    # Subtle woven stripe highlight
    draw.line([(cx - rw // 4, 0), (cx - rw // 4, strap_h - 14)], fill=(255, 255, 255, 70), width=2)
    # Chrome metallic clasp ring & clip
    draw.rounded_rectangle([cx - 10, strap_h - 24, cx + 10, strap_h - 4], radius=5,
                           fill=(185, 190, 196, 255), outline=(105, 110, 118, 255), width=2)
    draw.ellipse([cx - 6, strap_h - 18, cx + 6, strap_h - 6], fill=(230, 234, 240, 255))

    # Matte white/frosted PVC card body
    paper = generate_paper_stock(w - 16, card_h - 6, (248, 247, 243), kind="polaroid_matte", seed=53)
    card_rgba = np.dstack([paper, np.full((card_h - 6, w - 16), 255, dtype=np.uint8)])
    card_rgba[:, :, 3] = np.minimum(card_rgba[:, :, 3], _rounded_mask(w - 16, card_h - 6, 10))
    pil.paste(Image.fromarray(card_rgba, mode="RGBA"), (8, card_y), Image.fromarray(card_rgba, mode="RGBA"))
    draw = ImageDraw.Draw(pil)

    # Top punched badge slot
    draw.rounded_rectangle([cx - 22, card_y + 12, cx + 22, card_y + 22], radius=5,
                           fill=(170, 174, 178, 190), outline=(130, 134, 140, 220), width=1)
    # Clasp tongue hooking into slot
    draw.rounded_rectangle([cx - 5, card_y - 10, cx + 5, card_y + 19], radius=3,
                           fill=(165, 170, 176, 255), outline=(92, 96, 104, 255), width=1)

    # Photo inset (with optional diagonal peel from front -> back!)
    px = 28
    py = card_y + 38
    pw = w - 56
    ph = int(card_h * 0.50)
    top_photo = load_photo_rgb(front_image_path, pw, ph, base_dir=base_dir, fit="cover")
    if back_image_path and peel_u > 0.002:
        bot_photo = load_photo_rgb(back_image_path, pw, ph, base_dir=base_dir, fit="cover")
        shown = apply_diagonal_peel(top_photo, bot_photo, peel_u)
    else:
        shown = top_photo

    arr = np.array(pil, dtype=np.uint8)
    arr[py:py + ph, px:px + pw, :3] = shown
    arr[py:py + ph, px:px + pw, 3] = 255
    pil = Image.fromarray(arr, mode="RGBA")
    draw = ImageDraw.Draw(pil)
    draw.rectangle([px - 1, py - 1, px + pw, py + ph], outline=(185, 182, 175, 230), width=1)
    draw.rounded_rectangle([8, card_y, w - 9, h - 7], radius=10, outline=(204, 202, 196, 255), width=2)

    # Optional bottom role sticker (centered strictly!)
    if tag_text and tag_u > 0.05:
        tw = int(pw * 0.86)
        th = max(28, int(card_h * 0.145 * clamp(tag_u, 0.05, 1.0)))
        tx0 = (w - tw) // 2
        ty0 = py + ph + max(18, int((card_h - (py - card_y + ph) - th) * 0.45))
        t_rgb = hex_to_rgb(tag_bg_hex)
        draw.rounded_rectangle([tx0, ty0, tx0 + tw, ty0 + th], radius=3, fill=(*t_rgb, 255))
        if tag_u > 0.35:
            tf = get_font(max(14, int(th * 0.56)), "bold")
            draw_centered_text(draw, (tx0, ty0, tx0 + tw, ty0 + th), tag_text, tf, (*hex_to_rgb(tag_text_hex), 255))

    return np.array(pil, dtype=np.uint8)


def make_dashed_tool_card(w=210, h=180, icon_kind="camera", accent_hex="#55c84a", label=""):
    """Translucent green/accent dashed blueprint tool card with corner '+' crop marks (U03)."""
    paper = generate_paper_stock(w, h, (246, 245, 240), kind="polaroid_matte", seed=61)
    rgba = np.dstack([paper, np.full((h, w), 255, dtype=np.uint8)])
    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)
    acc = hex_to_rgb(accent_hex)

    # Corner registration '+' marks
    for cx, cy in ((14, 14), (w - 14, 14), (14, h - 14), (w - 14, h - 14)):
        draw.line([(cx - 4, cy), (cx + 4, cy)], fill=(155, 156, 152, 220), width=1)
        draw.line([(cx, cy - 4), (cx, cy + 4)], fill=(155, 156, 152, 220), width=1)

    # Dashed bounding box
    bx0, by0, bx1, by1 = 26, 24, w - 26, h - (34 if label else 24)
    dash = 8
    for x in range(bx0, bx1, dash * 2):
        draw.line([(x, by0), (min(bx1, x + dash), by0)], fill=(*acc, 210), width=2)
        draw.line([(x, by1), (min(bx1, x + dash), by1)], fill=(*acc, 210), width=2)
    for y in range(by0, by1, dash * 2):
        draw.line([(bx0, y), (bx0, min(by1, y + dash))], fill=(*acc, 210), width=2)
        draw.line([(bx1, y), (bx1, min(by1, y + dash))], fill=(*acc, 210), width=2)

    # Crisp translucent geometric tool silhouette inside
    icx, icy = (bx0 + bx1) // 2, (by0 + by1) // 2
    fill_soft = (*acc, 105)
    stroke_col = (*acc, 240)
    if icon_kind == "camera":
        draw.rounded_rectangle([icx - 46, icy - 26, icx + 46, icy + 30], radius=10, fill=fill_soft, outline=stroke_col, width=3)
        draw.rounded_rectangle([icx - 20, icy - 38, icx + 16, icy - 24], radius=4, fill=fill_soft, outline=stroke_col, width=2)
        draw.ellipse([icx - 22, icy - 18, icx + 22, icy + 26], fill=(255, 255, 255, 110), outline=stroke_col, width=3)
        draw.ellipse([icx - 11, icy - 7, icx + 11, icy + 15], fill=(*acc, 165))
    elif icon_kind == "chip":
        draw.rounded_rectangle([icx - 32, icy - 32, icx + 32, icy + 32], radius=8, fill=fill_soft, outline=stroke_col, width=3)
        draw.rounded_rectangle([icx - 16, icy - 16, icx + 16, icy + 16], radius=4, fill=(*acc, 160))
        for off in (-20, 0, 20):
            draw.line([(icx + off, icy - 44), (icx + off, icy - 32)], fill=stroke_col, width=3)
            draw.line([(icx + off, icy + 32), (icx + off, icy + 44)], fill=stroke_col, width=3)
            draw.line([(icx - 44, icy + off), (icx - 32, icy + off)], fill=stroke_col, width=3)
            draw.line([(icx + 32, icy + off), (icx + 44, icy + off)], fill=stroke_col, width=3)
    else:
        # Clean gear / engine icon
        draw.ellipse([icx - 30, icy - 30, icx + 30, icy + 30], fill=fill_soft, outline=stroke_col, width=3)
        draw.ellipse([icx - 12, icy - 12, icx + 12, icy + 12], fill=(246, 245, 240, 255), outline=stroke_col, width=2)
        for k in range(8):
            a = k * math.pi / 4.0
            x1, y1 = icx + 28 * math.cos(a), icy + 28 * math.sin(a)
            x2, y2 = icx + 39 * math.cos(a), icy + 39 * math.sin(a)
            draw.line([(x1, y1), (x2, y2)], fill=stroke_col, width=6)

    if label:
        lf = get_font(14, "bold")
        draw_centered_text(draw, (12, h - 30, w - 12, h - 6), label, lf, (56, 60, 64, 240))

    draw.rectangle([0, 0, w - 1, h - 1], outline=(210, 208, 200, 255), width=2)
    return np.array(pil, dtype=np.uint8)


# ---------------------------------------------------------------------------
# 2. Tactile Overhead Physical Desktop Props (Realistic Multi-Layer Shading!)
# ---------------------------------------------------------------------------
def make_desk_prop(prop_kind, size=140, accent_hex="#e04838", clap_angle_deg=0.0, seed=7):
    """
    Generate realistic overhead flat-lay physical desktop props (RGBA uint8).
    Supported kinds:
      kraft_scrap, paperclip, tape_roll, clipboard, clapperboard, headphones,
      camera_lens, fountain_pen, magnifier, megaphone, compass_ruler, swatch_fan, cursor
    """
    s = max(48, int(size))
    rng = np.random.default_rng(seed)

    if prop_kind == "kraft_scrap":
        w, h = int(s * 1.15), int(s * 0.85)
        paper = generate_paper_stock(w, h, (194, 180, 154), kind="kraft_recycled", seed=seed)
        rgba = np.dstack([paper, np.zeros((h, w), dtype=np.uint8)])
        # Organic torn polygon silhouette
        pts = []
        for i in range(10):
            pts.append((int(lerp(8, w - 8, i / 9.0)), int(rng.integers(4, 16))))
        for i in range(8):
            pts.append((int(w - rng.integers(4, 16)), int(lerp(12, h - 12, i / 7.0))))
        for i in range(10):
            pts.append((int(lerp(w - 8, 8, i / 9.0)), int(h - rng.integers(4, 16))))
        for i in range(8):
            pts.append((int(rng.integers(4, 16)), int(lerp(h - 12, 12, i / 7.0))))
        mask = Image.new("L", (w, h), 0)
        ImageDraw.Draw(mask).polygon(pts, fill=255)
        rgba[:, :, 3] = np.array(mask, dtype=np.uint8)
        return rgba

    if prop_kind == "paperclip":
        w, h = int(s * 0.55), int(s * 1.1)
        pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        sw = max(3, s // 26)
        # Outer metallic loop + inner loop with bright specular highlight
        d.rounded_rectangle([w * 0.22, h * 0.08, w * 0.78, h * 0.90], radius=int(w * 0.28),
                            outline=(142, 148, 156, 255), width=sw)
        d.rounded_rectangle([w * 0.34, h * 0.22, w * 0.68, h * 0.78], radius=int(w * 0.17),
                            outline=(168, 174, 182, 255), width=max(2, sw - 1))
        d.line([(w * 0.25, h * 0.22), (w * 0.25, h * 0.75)], fill=(232, 236, 242, 220), width=max(1, sw // 2))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "tape_roll":
        pil = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        cx, cy = s // 2, s // 2
        r_out = int(s * 0.45)
        r_mid = int(s * 0.30)
        r_in = int(s * 0.24)
        # Warm masking tape outer roll
        d.ellipse([cx - r_out, cy - r_out, cx + r_out, cy + r_out], fill=(226, 214, 184, 255), outline=(188, 176, 148, 255), width=2)
        # Concentric subtle layers
        for rr in range(r_mid + 4, r_out - 2, max(4, s // 22)):
            d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=(212, 198, 168, 160), width=1)
        # Cardboard core ring
        d.ellipse([cx - r_mid, cy - r_mid, cx + r_mid, cy + r_mid], fill=(166, 146, 118, 255), outline=(132, 114, 90, 255), width=2)
        # Hollow alpha center
        d.ellipse([cx - r_in, cy - r_in, cx + r_in, cy + r_in], fill=(0, 0, 0, 0))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "clipboard":
        w, h = int(s * 0.82), int(s * 1.08)
        pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        # Board + paper sheet
        paper = generate_paper_stock(w - 14, h - 22, (238, 237, 232), kind="sketch_paper", seed=seed)
        d = ImageDraw.Draw(pil)
        d.rounded_rectangle([2, 10, w - 3, h - 3], radius=8, fill=(142, 134, 122, 255), outline=(108, 100, 90, 255), width=2)
        p_im = Image.fromarray(np.dstack([paper, np.full((h - 22, w - 14), 255, dtype=np.uint8)]), mode="RGBA")
        pil.paste(p_im, (7, 16), p_im)
        d = ImageDraw.Draw(pil)
        # Dense subtle text lines
        for y in range(36, h - 18, max(7, h // 18)):
            lw = int((w - 34) * rng.uniform(0.55, 0.96))
            d.line([(16, y), (16 + lw, y)], fill=(158, 158, 154, 195), width=2)
        # Dark metallic spring clip at top
        d.rounded_rectangle([w // 2 - 22, 4, w // 2 + 22, 22], radius=4, fill=(44, 46, 52, 255), outline=(120, 124, 132, 255), width=1)
        d.ellipse([w // 2 - 5, 7, w // 2 + 5, 17], fill=(180, 184, 190, 255))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "clapperboard":
        # Real 2-piece cinema clapperboard with animated hinge angle!
        w, h = int(s * 1.25), int(s * 1.15)
        pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        bx0, by0 = int(w * 0.08), int(h * 0.34)
        bw, bh = int(w * 0.84), int(h * 0.60)
        bar_h = max(14, int(bh * 0.21))

        # Main slate board
        d.rounded_rectangle([bx0, by0, bx0 + bw, by0 + bh], radius=5, fill=(30, 32, 36, 255), outline=(58, 60, 66, 255), width=2)
        # Lower fixed stripe bar
        for i in range(6):
            sx = bx0 + int(i * bw / 5.2)
            poly = [(sx, by0), (sx + int(bw * 0.10), by0), (sx + int(bw * 0.04), by0 + bar_h), (sx - int(bw * 0.06), by0 + bar_h)]
            poly = [(clamp(x, bx0, bx0 + bw), y) for x, y in poly]
            d.polygon(poly, fill=(238, 238, 236, 255))
        # Subtle white chalk grid lines on slate
        d.line([(bx0 + 10, by0 + bar_h + 14), (bx0 + bw - 10, by0 + bar_h + 14)], fill=(120, 122, 128, 160), width=1)
        d.line([(bx0 + 10, by0 + bar_h + 32), (bx0 + bw - 10, by0 + bar_h + 32)], fill=(120, 122, 128, 160), width=1)
        d.line([(bx0 + bw // 2, by0 + bar_h + 14), (bx0 + bw // 2, by0 + bh - 10)], fill=(120, 122, 128, 160), width=1)

        # Upper hinged clapper arm rotated by clap_angle_deg around (bx0, by0)
        arm = Image.new("RGBA", (bw + 4, bar_h + 4), (0, 0, 0, 0))
        ad = ImageDraw.Draw(arm)
        ad.rounded_rectangle([0, 0, bw, bar_h], radius=3, fill=(32, 34, 38, 255), outline=(66, 68, 74, 255), width=1)
        for i in range(6):
            sx = int(i * bw / 5.2)
            poly = [(sx, 0), (sx + int(bw * 0.10), 0), (sx + int(bw * 0.16), bar_h), (sx + int(bw * 0.06), bar_h)]
            poly = [(clamp(x, 0, bw), y) for x, y in poly]
            ad.polygon(poly, fill=(240, 240, 238, 255))

        # Place arm pivoted at left hinge (bx0, by0)
        ang = max(0.0, float(clap_angle_deg))
        arm_arr = np.array(arm, dtype=np.uint8)
        # Warp arm onto full canvas rotated CCW around hinge
        rad = math.radians(-ang)
        M = np.array([
            [math.cos(rad), -math.sin(rad), bx0],
            [math.sin(rad), math.cos(rad), by0 - bar_h],
        ], dtype=np.float32)
        # Adjust pivot to bottom-left corner of arm (0, bar_h) -> (bx0, by0)
        M[0, 2] = bx0 - (-math.sin(rad) * bar_h)
        M[1, 2] = by0 - (math.cos(rad) * bar_h)
        warped_arm = cv2.warpAffine(arm_arr, M, (w, h), flags=cv2.INTER_CUBIC,
                                    borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
        pil = Image.alpha_composite(pil, Image.fromarray(warped_arm, mode="RGBA"))
        # Metallic hinge rivets
        d = ImageDraw.Draw(pil)
        d.ellipse([bx0 + 4, by0 - 5, bx0 + 12, by0 + 3], fill=(195, 198, 204, 255))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "headphones":
        pil = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        cx, cy = s // 2, s // 2
        r = int(s * 0.36)
        # Headband arc
        d.arc([cx - r, cy - r, cx + r, cy + r], start=190, end=350, fill=(38, 40, 46, 255), width=max(7, s // 15))
        d.arc([cx - r + 2, cy - r + 2, cx + r - 2, cy + r - 2], start=205, end=335, fill=(92, 96, 104, 220), width=2)
        # Left & right plush earcups
        ew, eh = int(s * 0.18), int(s * 0.34)
        for sign in (-1, 1):
            ex = cx + sign * int(r * 0.86)
            ey = cy + int(r * 0.30)
            d.rounded_rectangle([ex - ew // 2, ey - eh // 2, ex + ew // 2, ey + eh // 2],
                                radius=ew // 2, fill=(32, 34, 38, 255), outline=(78, 82, 90, 255), width=2)
            # Inner cushion seam
            d.rounded_rectangle([ex - ew // 3, ey - eh // 2 + 5, ex + ew // 3, ey + eh // 2 - 5],
                                radius=ew // 3, fill=(56, 58, 64, 255))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "camera_lens":
        pil = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        cx, cy = s // 2, s // 2
        r0 = int(s * 0.44)
        d.ellipse([cx - r0, cy - r0, cx + r0, cy + r0], fill=(32, 34, 38, 255), outline=(82, 86, 94, 255), width=3)
        r1 = int(s * 0.35)
        d.ellipse([cx - r1, cy - r1, cx + r1, cy + r1], fill=(22, 24, 28, 255), outline=(64, 68, 76, 255), width=2)
        # Multicoated optical glass element
        r2 = int(s * 0.25)
        d.ellipse([cx - r2, cy - r2, cx + r2, cy + r2], fill=(24, 38, 52, 255), outline=(74, 118, 146, 200), width=2)
        r3 = int(s * 0.13)
        d.ellipse([cx - r3, cy - r3, cx + r3, cy + r3], fill=(14, 18, 26, 255))
        # Crisp dual optical specular reflections
        d.ellipse([cx - int(r2 * 0.55), cy - int(r2 * 0.55), cx - int(r2 * 0.15), cy - int(r2 * 0.15)], fill=(185, 224, 255, 165))
        d.ellipse([cx + int(r2 * 0.20), cy + int(r2 * 0.25), cx + int(r2 * 0.42), cy + int(r2 * 0.46)], fill=(120, 210, 175, 120))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "fountain_pen":
        w, h = int(s * 1.45), int(s * 0.26)
        pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        cy = h // 2
        # Matte dark barrel
        d.rounded_rectangle([int(w * 0.16), cy - 7, w - 8, cy + 7], radius=6, fill=(34, 36, 40, 255))
        # Specular barrel sheen
        d.line([(int(w * 0.20), cy - 3), (w - 14, cy - 3)], fill=(110, 114, 122, 210), width=2)
        # Brass accent collar
        d.rectangle([int(w * 0.34), cy - 7, int(w * 0.39), cy + 7], fill=(196, 162, 88, 255))
        # Tapered nib
        d.polygon([(6, cy), (int(w * 0.18), cy - 5), (int(w * 0.18), cy + 5)], fill=(192, 168, 108, 255))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "magnifier":
        w, h = int(s * 0.95), int(s * 1.15)
        pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        cx, cy = int(w * 0.44), int(h * 0.38)
        r = int(min(w, h) * 0.31)
        # Warm walnut handle
        d.line([(cx + int(r * 0.65), cy + int(r * 0.65)), (w - 14, h - 14)], fill=(154, 116, 78, 255), width=max(10, s // 11))
        d.line([(cx + int(r * 0.65), cy + int(r * 0.65)), (w - 14, h - 14)], fill=(192, 152, 112, 180), width=max(3, s // 30))
        # Translucent glass lens + brass rim
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(226, 238, 245, 95), outline=(176, 146, 98, 255), width=max(5, s // 22))
        d.arc([cx - r + 8, cy - r + 8, cx + r - 8, cy + r - 8], start=200, end=265, fill=(255, 255, 255, 195), width=3)
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "megaphone":
        w, h = int(s * 1.15), int(s * 0.85)
        pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        acc = hex_to_rgb(accent_hex)
        cy = int(h * 0.42)
        # Handle grip
        d.rounded_rectangle([int(w * 0.44), cy + 6, int(w * 0.56), h - 8], radius=5, fill=(44, 46, 52, 255))
        # White cone body
        d.polygon([(int(w * 0.18), cy - 28), (int(w * 0.78), cy - 12), (int(w * 0.78), cy + 12), (int(w * 0.18), cy + 28)],
                  fill=(244, 243, 239, 255), outline=(182, 180, 174, 255))
        # Accent red front rim & rear cap
        d.rounded_rectangle([int(w * 0.10), cy - 30, int(w * 0.21), cy + 30], radius=6, fill=(*acc, 255))
        d.rounded_rectangle([int(w * 0.74), cy - 14, int(w * 0.88), cy + 14], radius=5, fill=(38, 40, 44, 255))
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "compass_ruler":
        w, h = int(s * 1.45), int(s * 0.34)
        pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        d.rounded_rectangle([2, 2, w - 3, h - 3], radius=4, fill=(214, 194, 152, 245), outline=(162, 142, 102, 255), width=2)
        for x in range(12, w - 10, max(7, w // 22)):
            tick_h = int(h * 0.42) if ((x // max(7, w // 22)) % 5 == 0) else int(h * 0.24)
            d.line([(x, 3), (x, 3 + tick_h)], fill=(68, 60, 46, 220), width=1)
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "swatch_fan":
        pil = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        cols = [(52, 86, 168), (218, 96, 62), (228, 178, 68), (62, 164, 118)]
        cx, cy = int(s * 0.35), int(s * 0.72)
        for i, c in enumerate(cols):
            ang = math.radians(-68 + i * 24)
            dx, dy = math.cos(ang) * s * 0.56, math.sin(ang) * s * 0.56
            nx, ny = -math.sin(ang) * 14, math.cos(ang) * 14
            poly = [(cx - nx, cy - ny), (cx + nx, cy + ny), (cx + dx + nx, cy + dy + ny), (cx + dx - nx, cy + dy - ny)]
            d.polygon(poly, fill=(*c, 255), outline=(246, 244, 238, 255))
        d.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], fill=(224, 226, 230, 255), outline=(92, 94, 98, 255), width=2)
        return np.array(pil, dtype=np.uint8)

    if prop_kind == "cursor":
        pil = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        d = ImageDraw.Draw(pil)
        pts = [
            (s * 0.16, s * 0.10),
            (s * 0.16, s * 0.80),
            (s * 0.36, s * 0.63),
            (s * 0.52, s * 0.90),
            (s * 0.64, s * 0.84),
            (s * 0.48, s * 0.57),
            (s * 0.74, s * 0.56),
        ]
        # Crisp white halo border + jet black interior
        d.polygon(pts, fill=(18, 20, 24, 255), outline=(255, 255, 255, 255))
        for i in range(len(pts)):
            d.line([pts[i], pts[(i + 1) % len(pts)]], fill=(255, 255, 255, 255), width=3)
        d.polygon(pts, fill=(22, 24, 28, 255))
        return np.array(pil, dtype=np.uint8)

    # Fallback: crisp archival brass push-pin
    pil = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(pil)
    r = s // 3
    d.ellipse([s // 2 - r, s // 2 - r, s // 2 + r, s // 2 + r], fill=(198, 162, 84, 255), outline=(140, 110, 52, 255), width=2)
    d.ellipse([s // 2 - r // 2, s // 2 - r // 2, s // 2 + r // 5, s // 2 + r // 5], fill=(242, 224, 162, 220))
    return np.array(pil, dtype=np.uint8)


# ---------------------------------------------------------------------------
# 3. Typography Stickers, Nameplates, Callouts, Timelines, Bubbles, Entities
# ---------------------------------------------------------------------------
def make_sticky_tag(text, bg_hex="#8de844", text_hex="#14200c", font_size=26,
                    pad_x=22, pad_y=12, radius=3, seed=7):
    """Tactile fluorescent/accent sticky paper tag with 100% exact vertical centering!"""
    f = get_font(font_size, "bold")
    tmp = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    bb = tmp.textbbox((0, 0), text, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    w = max(48, int(tw + pad_x * 2))
    h = max(34, int(th + pad_y * 2))

    bg_rgb = hex_to_rgb(bg_hex)
    paper = generate_paper_stock(w, h, bg_rgb, kind="neon_sticker", seed=seed)
    rgba = np.dstack([paper, np.full((h, w), 255, dtype=np.uint8)])
    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)
    # Top subtle paper edge highlight
    draw.line([(2, 1), (w - 3, 1)], fill=(255, 255, 255, 95), width=1)
    draw_centered_text(draw, (0, 0, w, h), text, f, (*hex_to_rgb(text_hex), 255))
    out = np.array(pil, dtype=np.uint8)
    out[:, :, 3] = np.minimum(out[:, :, 3], _rounded_mask(w, h, radius))
    return out


def make_nameplate_tag(title, subtitle="", accent_hex="#26c47a", bg_hex="#16191d", scale=1.0):
    """Editorial dark nameplate with accent bottom underline (U04 style!)."""
    ft = get_font(int(round(24 * scale)), "bold")
    fs = get_font(int(round(12 * scale)), "mono")
    tmp = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    bt = tmp.textbbox((0, 0), title, font=ft)
    tw, th = bt[2] - bt[0], bt[3] - bt[1]
    sw = 0
    if subtitle:
        bs = tmp.textbbox((0, 0), subtitle, font=fs)
        sw = bs[2] - bs[0]
    w = max(int(round(110 * scale)), max(tw, sw) + int(round(32 * scale)))
    h = th + int(round((28 if subtitle else 20) * scale))
    bar_h = max(3, int(round(4 * scale)))

    pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(pil)
    draw.rounded_rectangle([0, 0, w - 1, h - 1], radius=max(2, int(round(3 * scale))), fill=(*hex_to_rgb(bg_hex), 248))
    draw.rectangle([0, h - bar_h, w - 1, h - 1], fill=(*hex_to_rgb(accent_hex), 255))
    if subtitle:
        sub_h = int(round(18 * scale))
        draw_centered_text(draw, (0, 2, w, h - sub_h), title, ft, (248, 248, 246, 255))
        draw_centered_text(draw, (0, h - sub_h - 2, w, h - bar_h), subtitle, fs, (186, 192, 200, 235))
    else:
        draw_centered_text(draw, (0, 0, w, h - bar_h), title, ft, (248, 248, 246, 255))
    return np.array(pil, dtype=np.uint8)


def make_role_tile(text, w=134, h=38, bg_hex="#e9e7e0", text_hex="#222428"):
    """Stacked matte gray role/task tile (U03 cascading workload waterfall!)."""
    paper = generate_paper_stock(w, h, hex_to_rgb(bg_hex), kind="polaroid_matte", seed=len(text) * 13 + 5)
    rgba = np.dstack([paper, np.full((h, w), 255, dtype=np.uint8)])
    pil = Image.fromarray(rgba, mode="RGBA")
    draw = ImageDraw.Draw(pil)
    draw.rounded_rectangle([0, 0, w - 1, h - 1], radius=max(3, int(h * 0.11)), outline=(194, 192, 184, 255), width=max(1, int(h // 30)))
    f = get_font(max(14, int(round(h * 0.45))), "bold")
    draw_centered_text(draw, (0, 0, w, h), text, f, (*hex_to_rgb(text_hex), 255))
    out = np.array(pil, dtype=np.uint8)
    out[:, :, 3] = np.minimum(out[:, :, 3], _rounded_mask(w, h, max(3, int(h * 0.11))))
    return out


def make_thought_bubble(icon_kind="bulb", radius=46, bg_hex="#181a1e",
                        accent_hex="#f4c842", tail_side="right", pulse=0.0):
    """High-contrast dark circular thought/capability bubble with crisp geometric icon (U04!)."""
    r = int(radius)
    w, h = r * 2 + 24, r * 2 + 24
    cx, cy = w // 2, h // 2
    pil = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(pil)
    bg = (*hex_to_rgb(bg_hex), 255)
    acc = (*hex_to_rgb(accent_hex), 255)

    # Subtle directional tail triangle
    if tail_side == "right":
        d.polygon([(cx + int(r * 0.65), cy + int(r * 0.45)), (cx + r + 10, cy + int(r * 0.80)), (cx + int(r * 0.35), cy + int(r * 0.85))], fill=bg)
    elif tail_side == "left":
        d.polygon([(cx - int(r * 0.65), cy + int(r * 0.45)), (cx - r - 10, cy + int(r * 0.80)), (cx - int(r * 0.35), cy + int(r * 0.85))], fill=bg)

    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=bg)

    # Crisp geometric icons inside bubble
    if icon_kind == "bulb":
        br = int(r * 0.34)
        # Warm subtle radial rays
        ray_len = int(r * (0.16 + 0.05 * math.sin(pulse * 4.0)))
        for k in range(8):
            a = k * math.pi / 4.0
            x1, y1 = cx + (br + 5) * math.cos(a), cy - 4 + (br + 5) * math.sin(a)
            x2, y2 = cx + (br + 5 + ray_len) * math.cos(a), cy - 4 + (br + 5 + ray_len) * math.sin(a)
            d.line([(x1, y1), (x2, y2)], fill=acc, width=2)
        d.ellipse([cx - br, cy - 4 - br, cx + br, cy - 4 + br], fill=acc)
        d.rounded_rectangle([cx - br // 2, cy + br - 6, cx + br // 2, cy + br + 5], radius=3, fill=(224, 226, 232, 255))
    elif icon_kind == "network":
        # Structured white topology node graph
        pts = [(cx, cy)]
        for k in range(6):
            a = k * math.pi / 3.0 + pulse * 0.15
            pts.append((cx + int(r * 0.52 * math.cos(a)), cy + int(r * 0.52 * math.sin(a))))
        for p in pts[1:]:
            d.line([pts[0], p], fill=(226, 232, 240, 210), width=2)
        for i in range(1, len(pts)):
            d.line([pts[i], pts[1 + (i % 6)]], fill=(168, 176, 190, 140), width=1)
        for i, (px, py) in enumerate(pts):
            nr = 6 if i == 0 else 4
            col = acc if i == 0 else (245, 247, 250, 255)
            d.ellipse([px - nr, py - nr, px + nr, py + nr], fill=col)
    elif icon_kind == "question":
        qf = get_font(int(r * 1.15), "bold")
        draw_centered_text(d, (cx - r, cy - r, cx + r, cy + r), "?", qf, (20, 26, 18, 255) if sum(hex_to_rgb(bg_hex)) > 360 else acc)
    elif icon_kind == "shield":
        poly = [(cx, cy - int(r * 0.48)), (cx + int(r * 0.42), cy - int(r * 0.28)),
                (cx + int(r * 0.34), cy + int(r * 0.24)), (cx, cy + int(r * 0.50)),
                (cx - int(r * 0.34), cy + int(r * 0.24)), (cx - int(r * 0.42), cy - int(r * 0.28))]
        d.polygon(poly, fill=acc)
        d.line([(cx - 10, cy + 2), (cx - 2, cy + 11), (cx + 12, cy - 8)], fill=bg, width=4)
    elif icon_kind == "chart":
        bw = int(r * 0.18)
        heights = [0.35, 0.58, 0.85]
        for i, hf in enumerate(heights):
            bx = cx - int(r * 0.38) + i * int(r * 0.30)
            bh = int(r * 0.72 * hf)
            d.rounded_rectangle([bx, cy + int(r * 0.36) - bh, bx + bw, cy + int(r * 0.36)], radius=3, fill=acc if i == 2 else (238, 240, 244, 245))
    else:
        # Clean star/spark
        pts = []
        for k in range(8):
            a = k * math.pi / 4.0
            rad_k = r * (0.48 if k % 2 == 0 else 0.18)
            pts.append((cx + rad_k * math.cos(a), cy + rad_k * math.sin(a)))
        d.polygon(pts, fill=acc)
    return np.array(pil, dtype=np.uint8)


def make_minimal_prompt_box(w=560, h=148, header_text="检索 / 指令验证",
                            typed_text="", show_cursor=True, accent_hex="#2f64e6",
                            footer_left="模式 · 标准查询", footer_right="等待响应", scale=1.0):
    """100% Brand-Free minimalist editorial input box (generalized from U04!)."""
    s = float(scale)
    hdr_h = int(round(56 * s))
    pil = Image.new("RGBA", (w, h + hdr_h), (0, 0, 0, 0))
    d = ImageDraw.Draw(pil)

    hf = get_font(int(round(24 * s)), "serif")
    draw_centered_text(d, (0, 0, w, int(round(46 * s))), header_text, hf, (42, 44, 48, 245))

    by0 = int(round(52 * s))
    bh = h - int(round(18 * s))
    rad = int(round(16 * s))
    d.rounded_rectangle([4, by0, w - 5, by0 + bh], radius=rad, fill=(247, 246, 242, 250),
                        outline=(188, 190, 194, 255), width=max(2, int(round(2 * s))))

    tf = get_font(int(round(21 * s)), "regular")
    tx, ty = int(round(24 * s)), by0 + int(round(22 * s))
    d.text((tx, ty), typed_text, fill=(28, 30, 36, 255), font=tf)
    if show_cursor:
        bb = d.textbbox((tx, ty), typed_text, font=tf) if typed_text else (tx, ty, tx, ty + int(round(26 * s)))
        cx = bb[2] + int(round(3 * s))
        d.line([(cx, ty + 2), (cx, ty + int(round(26 * s)))], fill=(*hex_to_rgb(accent_hex), 255), width=max(2, int(round(2 * s))))

    mf = get_font(int(round(13 * s)), "regular")
    d.text((int(round(24 * s)), by0 + bh - int(round(30 * s))), footer_left, fill=(130, 134, 140, 230), font=mf)
    bb_r = d.textbbox((0, 0), footer_right, font=mf)
    d.text((w - int(round(56 * s)) - (bb_r[2] - bb_r[0]), by0 + bh - int(round(30 * s))), footer_right, fill=(130, 134, 140, 230), font=mf)
    acc = hex_to_rgb(accent_hex)
    sx, sy = w - int(round(32 * s)), by0 + bh - int(round(22 * s))
    sr = int(round(13 * s))
    d.ellipse([sx - sr, sy - sr, sx + sr, sy + sr], fill=(*acc, 240))
    arr_w = max(2, int(round(2 * s)))
    d.line([(sx, sy + int(round(5 * s))), (sx, sy - int(round(5 * s)))], fill=(255, 255, 255, 255), width=arr_w)
    d.line([(sx - int(round(4 * s)), sy - int(round(1 * s))), (sx, sy - int(round(5 * s))), (sx + int(round(4 * s)), sy - int(round(1 * s)))], fill=(255, 255, 255, 255), width=arr_w)

    return np.array(pil, dtype=np.uint8)


def make_solid_document_icon(label="总档案", badge_text="", w=136, h=156,
                             body_hex="#15171b", badge_hex="#eb6a34",
                             faded=False, badge_scale=1.0):
    """
    Minimal high-contrast solid folded-corner document/module icon with circular counter badge (U05!).
    """
    pad_t = 22
    pad_l = 22
    cw, ch = w + pad_l, h + pad_t
    pil = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    d = ImageDraw.Draw(pil)

    x0, y0 = pad_l, pad_t
    x1, y1 = cw - 4, ch - 4
    fold = int(w * 0.28)
    col = (212, 210, 204, 145) if faded else (*hex_to_rgb(body_hex), 255)

    # Folded-corner document polygon
    poly = [(x0 + 10, y0), (x1 - fold, y0), (x1, y0 + fold), (x1, y1 - 10),
            (x1 - 10, y1), (x0 + 10, y1), (x0, y1 - 10), (x0, y0 + 10)]
    d.polygon(poly, fill=col)
    # Corner dog-ear accent crease
    crease_col = (228, 226, 220, 165) if faded else (243, 241, 235, 255)
    d.polygon([(x1 - fold, y0), (x1 - fold, y0 + fold), (x1, y0 + fold)], fill=crease_col)
    if not faded:
        d.line([(x1 - fold, y0 + fold), (x1, y0 + fold)], fill=(90, 92, 96, 200), width=1)
        # Centered crisp label inside dark icon
        lf = get_font(max(14, int(w * 0.165)), "bold")
        draw_centered_text(d, (x0 + 8, y0 + fold + 6, x1 - 8, y1 - 10), label, lf, (248, 248, 246, 255))
    else:
        # Subtle abstract content lines on faded matrix icons
        for row in range(3):
            ly = y0 + fold + 18 + row * 20
            if ly < y1 - 16:
                d.line([(x0 + 18, ly), (x1 - 18, ly)], fill=(238, 236, 230, 180), width=5)

    # High-saturation circular numeric counter badge at upper-left corner
    if badge_text and not faded and badge_scale > 0.05:
        r = max(16, int(w * 0.22 * badge_scale))
        bx, by = x0 + 8, y0 + 10
        d.ellipse([bx - r, by - r, bx + r, by + r], fill=(*hex_to_rgb(badge_hex), 255))
        bf = get_font(max(12, int(r * 0.86)), "bold")
        draw_centered_text(d, (bx - r, by - r, bx + r, by + r), badge_text, bf, (255, 255, 255, 255))

    return np.array(pil, dtype=np.uint8)


def draw_callout_pin(canvas_rgb, anchor_xy, label_xy, text, progress_u,
                     accent_hex="#8de844", capsule_bg="#f7f5ef", text_hex="#181a1e", scale=1.0):
    """
    Draw animated leader-line callout pin directly onto canvas_rgb (U02 style):
      1. Accent target dot pops at anchor_xy
      2. Crisp dual-contrast leader line grows smoothly from anchor_xy -> label_xy
      3. Centered micro-capsule pops cleanly at label_xy (strictly vertically centered!)
    """
    if progress_u <= 0.01:
        return canvas_rgb
    s = float(scale)
    pil = Image.fromarray(canvas_rgb)
    d = ImageDraw.Draw(pil)
    ax, ay = anchor_xy
    lx, ly = label_xy
    acc = hex_to_rgb(accent_hex)

    dot_u = clamp(progress_u / 0.28, 0.0, 1.0)
    r = max(3, int(round(6.5 * s * dot_u)))
    bw = max(2, int(round(2.5 * s)))
    d.ellipse([ax - r - bw, ay - r - bw, ax + r + bw, ay + r + bw], fill=(255, 255, 255))
    d.ellipse([ax - r, ay - r, ax + r, ay + r], fill=acc)

    line_u = clamp((progress_u - 0.18) / 0.50, 0.0, 1.0)
    if line_u > 0.01:
        ex = lerp(ax, lx, line_u)
        ey = lerp(ay, ly, line_u)
        d.line([(ax, ay), (ex, ey)], fill=(24, 26, 30), width=max(4, int(round(4.5 * s))))
        d.line([(ax, ay), (ex, ey)], fill=(250, 250, 246), width=max(2, int(round(2.2 * s))))

    cap_u = clamp((progress_u - 0.58) / 0.42, 0.0, 1.0)
    if cap_u > 0.05:
        f = get_font(int(round(17 * s)), "bold")
        bb = d.textbbox((0, 0), text, font=f)
        tw, th = bb[2] - bb[0], bb[3] - bb[1]
        cw = int((tw + 26 * s) * (0.85 + 0.15 * cap_u))
        ch = int((th + 14 * s) * (0.85 + 0.15 * cap_u))
        if lx < ax:
            x0, x1 = int(lx - cw), int(lx)
        else:
            x0, x1 = int(lx), int(lx + cw)
        y0, y1 = int(ly - ch // 2), int(ly + ch // 2)
        sh_o = max(2, int(round(3 * s)))
        rad = max(4, int(round(5 * s)))
        d.rounded_rectangle([x0 + sh_o, y0 + sh_o, x1 + sh_o, y1 + sh_o], radius=rad, fill=(24, 26, 30))
        d.rounded_rectangle([x0, y0, x1, y1], radius=rad, fill=hex_to_rgb(capsule_bg), outline=acc, width=max(2, int(round(2 * s))))
        draw_centered_text(d, (x0, y0, x1, y1), text, f, hex_to_rgb(text_hex))

    canvas_rgb[:, :, :] = np.array(pil, dtype=np.uint8)
    return canvas_rgb


def draw_curved_arrow(canvas_rgb, p0, p1, p2, draw_u, color_hex="#36a852", width=4):
    """Draw animated hand-drawn quadratic Bézier arrow directly onto canvas_rgb (U03 style!)."""
    u = clamp(draw_u, 0.0, 1.0)
    if u <= 0.02:
        return canvas_rgb
    pil = Image.fromarray(canvas_rgb)
    d = ImageDraw.Draw(pil)
    col = hex_to_rgb(color_hex)
    steps = max(12, int(round(32 * u)))
    pts = []
    for i in range(steps + 1):
        s = (i / steps) * u
        om = 1.0 - s
        x = om * om * p0[0] + 2 * om * s * p1[0] + s * s * p2[0]
        y = om * om * p0[1] + 2 * om * s * p1[1] + s * s * p2[1]
        pts.append((x, y))
    if len(pts) >= 2:
        d.line(pts, fill=col, width=width, joint="curve")
    if u > 0.72:
        head_u = clamp((u - 0.72) / 0.28, 0.0, 1.0)
        end = pts[-1]
        prev = pts[-2]
        ang = math.atan2(end[1] - prev[1], end[0] - prev[0])
        hl = 15.0 * head_u
        a1 = ang + math.radians(148)
        a2 = ang - math.radians(148)
        d.line([(end[0] + hl * math.cos(a1), end[1] + hl * math.sin(a1)), end,
                (end[0] + hl * math.cos(a2), end[1] + hl * math.sin(a2))], fill=col, width=width)
    canvas_rgb[:, :, :] = np.array(pil, dtype=np.uint8)
    return canvas_rgb


def draw_engineering_timeline(canvas_rgb, x0, x1, y, start_label, end_label, span_label,
                              line_u, span_u, accent_hex="#181a1e", scale=1.0):
    """Draw minimalist architectural timeline with square anchors & centered span pill (U04!)."""
    if line_u <= 0.01:
        return canvas_rgb
    s = float(scale)
    pil = Image.fromarray(canvas_rgb)
    d = ImageDraw.Draw(pil)
    ink = hex_to_rgb(accent_hex)
    lf = get_font(int(round(16 * s)), "bold")
    sq = max(4, int(round(4.5 * s)))

    d.rectangle([x0 - sq, y - sq, x0 + sq, y + sq], fill=ink)
    d.text((x0 - int(round(20 * s)), y + int(round(14 * s))), start_label, fill=(56, 58, 64), font=lf)

    cur_x = lerp(x0, x1, clamp(line_u, 0.0, 1.0))
    d.line([(x0, y), (cur_x, y)], fill=(86, 88, 94), width=max(2, int(round(2.2 * s))))

    if line_u >= 0.94:
        d.rectangle([x1 - sq, y - sq, x1 + sq, y + sq], fill=ink)
        bb = d.textbbox((0, 0), end_label, font=lf)
        d.text((x1 - (bb[2] - bb[0]) // 2, y + int(round(14 * s))), end_label, fill=(56, 58, 64), font=lf)

    if span_u > 0.04:
        sf = get_font(int(round(18 * s)), "bold")
        bb = d.textbbox((0, 0), span_label, font=sf)
        pw = int((bb[2] - bb[0] + 28 * s) * clamp(span_u, 0.2, 1.08))
        ph = int((bb[3] - bb[1] + 14 * s) * clamp(span_u, 0.2, 1.08))
        mx = int((x0 + x1) * 0.5)
        my = int(y - int(round(26 * s)))
        d.rounded_rectangle([mx - pw // 2, my - ph // 2, mx + pw // 2, my + ph // 2], radius=max(4, int(round(4 * s))), fill=ink)
        if span_u > 0.35:
            draw_centered_text(d, (mx - pw // 2, my - ph // 2, mx + pw // 2, my + ph // 2), span_label, sf, (250, 250, 248))

    canvas_rgb[:, :, :] = np.array(pil, dtype=np.uint8)
    return canvas_rgb


def draw_sparkle_stars(canvas_rgb, centers, t, color_hex="#8de844"):
    """Draw subtle twinkling 4-point editorial sparkles (U02 secondary micro-motion!)."""
    pil = Image.fromarray(canvas_rgb)
    d = ImageDraw.Draw(pil)
    col = hex_to_rgb(color_hex)
    for i, (cx, cy, base_r) in enumerate(centers):
        pulse = 0.65 + 0.45 * math.sin(t * 5.2 + i * 1.9)
        r = base_r * pulse
        ri = r * 0.26
        pts = [
            (cx, cy - r), (cx + ri, cy - ri),
            (cx + r, cy), (cx + ri, cy + ri),
            (cx, cy + r), (cx - ri, cy + ri),
            (cx - r, cy), (cx - ri, cy - ri),
        ]
        d.polygon(pts, fill=col)
    canvas_rgb[:, :, :] = np.array(pil, dtype=np.uint8)
    return canvas_rgb
