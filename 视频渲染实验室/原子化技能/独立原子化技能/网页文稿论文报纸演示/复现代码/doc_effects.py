"""
doc_effects.py — v3 物理纸张材质 × 聚焦打光 × 精准居中高亮 × 3D 空间构成内核
彻底复刻高定纸媒翻拍质感：
  1. 多频物理纸张纹理合成器（纤维云斑 + 棉纸肌理 + 印刷颗粒 + 再生牛皮纸浆斑点 + 微细工程方格暗线）
  2. 绘图桌构成舞台（极淡建筑方格线 + 十字准星 '+' + 竖排巨型极低透明装饰大字）
  3. 左侧 S 型斜肩模切再生灰牛皮书签（01/02/03）+ 旋转 90° 复古竖排档案编号印章表
  4. 高饱和度特种夹页衬纸（默认皇家钴蓝 #2f4ec0，可切换）+ 真实 Alpha 镂空装订圆孔透色与孔壁内影
  5. 影棚顶置柔光箱聚焦打光 + 自然光学镜头暗角（Spotlight + Vignette）
  6. 垂直绝对居中乘性荧光笔擦扫（带 1.2px 柔边墨水羽化，字形墨水死锁色带正中央！）
  7. 真实 3D 透视单应性、Tilt-Shift 浅景深、3D 对角卷角翻页、磨砂玻璃半透明 K 线急跌卡
"""
import math
import cv2
import numpy as np
from PIL import Image, ImageDraw

from easing_and_motion import clamp, lerp, progress


HIGHLIGHT_COLORS = {
    "mint": (18, 240, 148),       # 经典差评翡翠荧光绿 #12f094
    "soft_mint": (34, 236, 154),  # 斜置长文柔和荧光绿 #22ec9a
    "amber": (244, 209, 160),     # 高级通透柔杏奶油琥珀 #f4d1a0 (精准复刻 U07a!)
    "violet": (72, 104, 224),     # 暗场质疑冷紫蓝 #4868e0
    "verdict": (78, 204, 122),    # 满幅定论翠绿 #4ecc7a
}

ACCENT_LINER_COLORS = {
    "terracotta": (198, 78, 48),  # 原创默认：复古陶土砖红（高定撞色，温暖高级）
    "forest": (26, 114, 86),      # 英伦深松绿特种纸
    "ochre": (204, 142, 34),      # 姜黄复古牛皮夹页
    "indigo": (52, 82, 146),      # 烟灰深靛蓝特种纸
    "vermilion": (192, 54, 42),   # 朱红档案夹页
    "cobalt": (46, 78, 194),      # 经典钴蓝（可选）
}

_TEX_CACHE = {}


def hex_to_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


# ---------------------------------------------------------------------------
# 1. Multi-Frequency Physical Paper Texture Synthesizer (Cached per size/kind)
# ---------------------------------------------------------------------------
def _smooth_noise(h, w, scale, rng):
    sh = max(2, int(round(h / scale)))
    sw = max(2, int(round(w / scale)))
    low = rng.normal(0.0, 1.0, (sh, sw)).astype(np.float32)
    return cv2.resize(low, (w, h), interpolation=cv2.INTER_CUBIC)


def generate_paper_texture(w, h, base_rgb=(245, 244, 240), kind="editorial_white", seed=42):
    """
    Generate tactile physical paper RGB array (uint8) with multi-scale cellulose clouds,
    cotton fiber streaks, micro print tooth, optional pulp speckles, and optional faint grid lines.
    """
    key = (w, h, tuple(base_rgb), kind, seed)
    if key in _TEX_CACHE:
        return _TEX_CACHE[key].copy()

    rng = np.random.default_rng(seed)
    arr = np.empty((h, w, 3), dtype=np.float32)
    arr[:, :, 0] = base_rgb[0]
    arr[:, :, 1] = base_rgb[1]
    arr[:, :, 2] = base_rgb[2]

    # Multi-scale organic cellulose cloud mottling
    c_large = _smooth_noise(h, w, 96.0, rng)
    c_med = _smooth_noise(h, w, 24.0, rng)
    c_fine = _smooth_noise(h, w, 5.0, rng)
    c_grain = rng.normal(0.0, 1.0, (h, w)).astype(np.float32)

    if kind == "editorial_white":
        # Tactile uncoated matte book/archive paper
        delta = c_large * 2.8 + c_med * 1.9 + c_fine * 1.4 + c_grain * 2.1
        # Slight warm/cool subtle chroma variation in pulp
        arr[:, :, 0] += delta * 1.02 + c_large * 0.6
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 0.96 - c_large * 0.5
        # Ultra-sparse microscopic paper pulp flecks
        n_flecks = max(80, (w * h) // 6500)
        fy = rng.integers(0, h, n_flecks)
        fx = rng.integers(0, w, n_flecks)
        dark = rng.uniform(10, 26, n_flecks).astype(np.float32)
        arr[fy, fx, :] -= dark[:, None]

    elif kind == "grid_manuscript":
        # Crisp manuscript cotton paper with delicate engineering grid lines (matches U06!)
        delta = c_large * 3.2 + c_med * 2.2 + c_fine * 1.6 + c_grain * 2.2
        arr += delta[:, :, None]
        # Subtle fine notebook grid lines every 44px
        step = 44
        grid_col = np.array([216.0, 218, 220.0], dtype=np.float32)
        alpha = 0.24
        arr[::step, :, :] = arr[::step, :, :] * (1 - alpha) + grid_col * alpha
        arr[:, ::step, :] = arr[:, ::step, :] * (1 - alpha) + grid_col * alpha
        # Faint horizontal paper fiber weave
        weave = rng.normal(0.0, 0.9, (h, max(4, w // 12))).astype(np.float32)
        weave = cv2.resize(weave, (w, h), interpolation=cv2.INTER_LINEAR)
        arr += weave[:, :, None]

    elif kind == "warm_cotton":
        # Rich warm fine-art cotton paper with noticeable organic grain & subtle fibers (matches U07a!)
        delta = c_large * 4.5 + c_med * 3.0 + c_fine * 2.2 + c_grain * 2.8
        arr[:, :, 0] += delta * 1.04 + c_med * 0.8
        arr[:, :, 1] += delta * 0.98
        arr[:, :, 2] += delta * 0.90 - c_med * 0.9
        # Subtle warm pulp flecks & short micro-fibers
        n_flecks = max(250, (w * h) // 2400)
        fy = rng.integers(0, h, n_flecks)
        fx = rng.integers(0, w, n_flecks)
        dark = rng.uniform(12, 34, n_flecks).astype(np.float32)
        arr[fy, fx, 0] -= dark * 0.85
        arr[fy, fx, 1] -= dark * 0.98
        arr[fy, fx, 2] -= dark * 1.15
        # Soft faint construction hairlines (subtle grid rhythm)
        step = 56
        arr[::step, :, :] -= 4.0
        arr[:, ::step, :] -= 3.5

    elif kind == "speckled_kraft":
        # Authentic recycled speckled gray cardboard stock (EXACT match to User Image 5!)
        delta = c_large * 6.0 + c_med * 4.2 + c_fine * 3.4 + c_grain * 4.2
        arr[:, :, 0] += delta * 1.01
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 0.98
        # Rich visible dark & pale recycled pulp speckles (1-3px organic dots!)
        pil_tmp = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
        d = ImageDraw.Draw(pil_tmp)
        n_dark = max(350, (w * h) // 420)
        for _ in range(n_dark):
            px = int(rng.integers(0, w))
            py = int(rng.integers(0, h))
            r = int(rng.choice([0, 0, 1, 1, 2], p=[0.42, 0.25, 0.20, 0.09, 0.04]))
            shade = int(rng.integers(max(20, int(base_rgb[0]) - 52), max(25, int(base_rgb[0]) - 16)))
            warm = int(rng.integers(-4, 6))
            col = (clamp(shade + warm, 0, 255), shade, clamp(shade - warm, 0, 255))
            if r == 0:
                d.point((px, py), fill=col)
            else:
                d.ellipse([px - r, py - r, px + r, py + r], fill=col)
        # Lighter cellulose flecks
        n_light = max(160, (w * h) // 950)
        for _ in range(n_light):
            px = int(rng.integers(0, w))
            py = int(rng.integers(0, h))
            shade = int(min(242, base_rgb[0] + rng.integers(14, 34)))
            d.point((px, py), fill=(shade, shade, shade - 2))
        arr = np.array(pil_tmp, dtype=np.float32)

    elif kind == "accent_liner":
        # High-saturation tactile dyed specialty cardstock (royal cobalt blue, etc.)
        delta = c_large * 4.2 + c_med * 2.8 + c_fine * 2.2 + c_grain * 3.0
        arr += delta[:, :, None]
        # Subtle diagonal paper tooth
        n_flecks = max(120, (w * h) // 3200)
        fy = rng.integers(0, h, n_flecks)
        fx = rng.integers(0, w, n_flecks)
        arr[fy, fx, :] -= rng.uniform(8, 22, (n_flecks, 1)).astype(np.float32)

    elif kind == "dark_matte":
        # Architectural matte dark slate paper with fine grain (zero plastic flatness!)
        delta = c_large * 2.6 + c_med * 1.6 + c_fine * 1.2 + c_grain * 2.0
        arr += delta[:, :, None]

    out = np.clip(arr, 0, 255).astype(np.uint8)
    if len(_TEX_CACHE) < 28:
        _TEX_CACHE[key] = out
    return out.copy()


# ---------------------------------------------------------------------------
# 2. Architectural Drafting Desk Stage (Grid + '+' Crosshairs + Vertical Big Type!)
# ---------------------------------------------------------------------------
def make_drafting_desk_stage(w, h, color_hex="#e6e5e2", watermark_text="ARCHIVE",
                             grid_step=92, dark_mode=False, seed=7):
    """
    Replicates the authentic original video background desk (User Image 4!):
    - Tactile matte paper/board grain
    - Subtle architectural hairline grid + crisp '+' registration crosshairs at intersections
    - Giant rotated 90° semi-transparent vertical typographic texture along the right margin
      (generic topic-appropriate editorial word, never copying any third-party brand mark!)
    """
    from doc_layouts import get_font
    base_rgb = hex_to_rgb(color_hex)
    kind = "dark_matte" if dark_mode else "editorial_white"
    tex = generate_paper_texture(w, h, base_rgb=base_rgb, kind=kind, seed=seed)
    img = Image.fromarray(tex).convert("RGBA")
    ov = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)

    # 1) Delicate architectural grid & '+' registration crosshairs
    if dark_mode:
        line_col = (255, 255, 255, 11)
        cross_col = (255, 255, 255, 28)
        wm_col = (255, 255, 255, 11)
    else:
        line_col = (70, 72, 76, 16)
        cross_col = (60, 62, 66, 46)
        wm_col = (40, 42, 46, 19)

    offset_x = (w % grid_step) // 2
    offset_y = (h % grid_step) // 2
    for gx in range(offset_x, w, grid_step):
        d.line([(gx, 0), (gx, h)], fill=line_col, width=1)
    for gy in range(offset_y, h, grid_step):
        d.line([(0, gy), (w, gy)], fill=line_col, width=1)

    cr = 5
    for gx in range(offset_x, w, grid_step):
        for gy in range(offset_y, h, grid_step):
            d.line([(gx - cr, gy), (gx + cr, gy)], fill=cross_col, width=1)
            d.line([(gx, gy - cr), (gx, gy + cr)], fill=cross_col, width=1)

    # 2) Giant rotated vertical semi-transparent editorial typography on right edge (User Image 4!)
    if watermark_text:
        wm_sz = max(72, int(min(w, h) * 0.165))
        f_wm = get_font("impact", wm_sz)
        txt_spaced = " ".join(list(watermark_text.upper()))
        bb = d.textbbox((0, 0), txt_spaced, font=f_wm)
        tw, th = bb[2] - bb[0] + 24, bb[3] - bb[1] + 24
        t_img = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        ImageDraw.Draw(t_img).text((12 - bb[0], 12 - bb[1]), txt_spaced, font=f_wm, fill=wm_col)
        # Rotate -90° so letters run cleanly top-to-bottom along the right margin!
        t_rot = t_img.rotate(-90, expand=True)
        rx = w - t_rot.width - int(w * 0.015)
        ry = max(-40, (h - t_rot.height) // 2 + int(h * 0.08))
        ov.alpha_composite(t_rot, (rx, ry))

        # Subtle mirror micro-code along far left desk edge
        f_micro = get_font("mono", max(12, int(min(w, h) * 0.017)))
        m_txt = f"INDEX // {watermark_text.upper()} · SEC-01"
        m_bb = d.textbbox((0, 0), m_txt, font=f_micro)
        m_img = Image.new("RGBA", (m_bb[2] - m_bb[0] + 10, m_bb[3] - m_bb[1] + 10), (0, 0, 0, 0))
        ImageDraw.Draw(m_img).text((4, 4), m_txt, font=f_micro, fill=cross_col)
        m_rot = m_img.rotate(90, expand=True)
        ov.alpha_composite(m_rot, (int(w * 0.014), int(h * 0.12)))

    out = Image.alpha_composite(img, ov).convert("RGB")
    return np.array(out)


# Alias for backward compatibility
def make_matte_stage(w, h, color_hex="#e6e5e2", noise_sigma=1.1, seed=7, watermark_text="ARCHIVE"):
    rgb = hex_to_rgb(color_hex)
    is_dark = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) < 75.0
    return make_drafting_desk_stage(w, h, color_hex=color_hex, watermark_text=watermark_text, dark_mode=is_dark, seed=seed)


# ---------------------------------------------------------------------------
# 3. Studio Overhead Softbox Spotlight + Natural Optical Vignette Lighting
# ---------------------------------------------------------------------------
_SPOT_CACHE = {}


def apply_studio_spotlight(frame_rgb, cx_frac=0.47, cy_frac=0.43, strength=0.25,
                           center_boost=1.035, dir_shade=0.055):
    """
    Physical overhead macro softbox lighting & gentle lens falloff:
    - Focused crisp bright center on the reading zone
    - Subtle top-left-to-bottom-right directional light slope (like real desk photography)
    - Soft dark vignette enclosing all four edges for dramatic editorial depth
    """
    H, W = frame_rgb.shape[:2]
    key = (H, W, round(cx_frac, 2), round(cy_frac, 2), round(strength, 3), round(center_boost, 3), round(dir_shade, 3))
    if key not in _SPOT_CACHE:
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        nx = (xx / max(1.0, W - 1.0) - cx_frac) * 1.48
        ny = (yy / max(1.0, H - 1.0) - cy_frac) * 1.72
        r2 = nx * nx + ny * ny
        # Smooth optical cosine^4-like lens vignette falloff
        vig = center_boost - strength * np.clip(r2 ** 0.92, 0.0, 1.45)
        # Gentle overhead top-left directional desk softbox roll-off
        ux = xx / max(1.0, W - 1.0) - 0.35
        uy = yy / max(1.0, H - 1.0) - 0.30
        slope = 1.0 - dir_shade * (0.58 * ux + 0.72 * uy)
        lmap = np.clip(vig * slope, 0.52, 1.08)[:, :, None].astype(np.float32)
        if len(_SPOT_CACHE) < 16:
            _SPOT_CACHE[key] = lmap
    else:
        lmap = _SPOT_CACHE[key]
    out = frame_rgb.astype(np.float32) * lmap
    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 4. Original Studio Die-Cut Recycled Paper Folder Tabs (ZERO source-video copy!)
#    Supports 3 original architectural styles:
#      - "chamfer_ledger" (default): crisp 45° chamfered ears + slim color edge strip
#        + rounded pill tag + dynamic vertical Chinese section label + micro barcode ticks
#      - "notch_minimal": flat architectural drawer card + semicircular thumb notch
#        + dot-matrix indicator + mono code
#      - "ribbon_top": top-edge staggered horizontal tabs (great for portrait / fresh look!)
# ---------------------------------------------------------------------------
def _build_chamfer_tab_polygon(spine_x, ear_left_x, top_y, bot_y, ear_y0, ear_y1, cut=24):
    """Crisp original 45° architectural chamfered index tab (replaces copied S-curve)."""
    rail_x = ear_left_x + int((spine_x - ear_left_x) * 0.56)
    c = max(10, min(cut, (rail_x - ear_left_x)))
    return [
        (spine_x, top_y),
        (rail_x + 8, top_y),
        (rail_x, top_y + 8),
        (rail_x, max(top_y + 12, ear_y0 - c)),
        (ear_left_x + 6, ear_y0),
        (ear_left_x, ear_y0 + 6),
        (ear_left_x, ear_y1 - 6),
        (ear_left_x + 6, ear_y1),
        (rail_x, min(bot_y - 4, ear_y1 + c)),
        (rail_x, bot_y),
        (spine_x, bot_y),
    ]


def _build_notch_tab_polygon(spine_x, ear_left_x, top_y, bot_y, ear_y0, ear_y1):
    """Flat minimalist rectangular index tab with crisp small semicircular thumb notch."""
    rail_x = ear_left_x + int((spine_x - ear_left_x) * 0.54)
    pts = [
        (spine_x, top_y),
        (rail_x, top_y),
        (rail_x, ear_y0),
        (ear_left_x, ear_y0),
    ]
    mid_y = (ear_y0 + ear_y1) * 0.5
    nr = 10
    pts.append((ear_left_x, int(mid_y - nr)))
    for a in np.linspace(-math.pi / 2, math.pi / 2, 10):
        pts.append((int(ear_left_x + math.cos(a) * nr * 0.85), int(mid_y + math.sin(a) * nr)))
    pts.extend([
        (ear_left_x, ear_y1),
        (rail_x, ear_y1),
        (rail_x, bot_y),
        (spine_x, bot_y),
    ])
    return pts


def _draw_micro_barcode(draw, x, y, w, h, seed=11, col=(56, 54, 50)):
    """Draw a sleek minimalist horizontal-bar micro barcode / registration ticks."""
    rng = np.random.default_rng(seed)
    cy = y
    while cy < y + h - 3:
        bh = int(rng.choice([1, 2, 3], p=[0.45, 0.35, 0.20]))
        bw = w if rng.random() > 0.25 else int(w * 0.68)
        draw.rectangle([x, cy, x + bw, min(y + h, cy + bh)], fill=col)
        cy += bh + int(rng.choice([2, 3, 4]))


def draw_folder_spine(canvas_rgb, folder_x, top_y, bot_y, tabs=("A1", "A2"),
                      active_tab=0, liner_color="terracotta", liner_peek_w=0, right_edge_x=0,
                      tab_style="chamfer_ledger", tab_labels=None):
    """
    Render ORIGINAL recycled speckled warm-stone kraft archive folder tabs
    (avoiding Chaping's signature S-curve '01/02 + INDEX CODE NUMBER' table),
    plus optional angled high-saturation specialty cardstock interleaving sheet!
    """
    from doc_layouts import get_font
    H, W = canvas_rgb.shape[:2]
    out = canvas_rgb.astype(np.float32)
    h = max(120, bot_y - top_y)
    n = min(len(tabs), 3)
    default_labels = ("主卷宗", "附页", "参考")
    labels = tuple(tab_labels) if tab_labels else default_labels

    # Determine matching slim edge strip color from liner_color
    strip_rgb = (
        ACCENT_LINER_COLORS.get(liner_color, ACCENT_LINER_COLORS["forest"])
        if isinstance(liner_color, str) and liner_color
        else (54, 126, 98)
    )

    # Full backing recycled kraft board (distinct warm-stone gray tone, not identical cool gray)
    if right_edge_x > folder_x:
        bx0 = max(0, int(folder_x - 32))
        bx1 = min(W, int(right_edge_x - 12))
        by0 = max(0, int(top_y + (2 if tab_style == "ribbon_top" else -16)))
        if bx1 > bx0 + 10 and H > by0 + 10:
            back_tex = generate_paper_texture(bx1 - bx0, H - by0, base_rgb=(146, 141, 132), kind="speckled_kraft", seed=88)
            out[by0:H, bx0:bx1] = back_tex.astype(np.float32)

    # Original warm-stone / oat-kraft tactile paper shades (back darker -> front lighter)
    shades = [(182, 176, 166), (156, 150, 141), (132, 127, 119)]

    if tab_style == "ribbon_top" and right_edge_x > folder_x:
        # Original TOP-EDGE horizontal staggered ledger tabs! (Draw tall & crisp above the white sheet & liner!)
        tab_w = int((right_edge_x - folder_x) * 0.25)
        tab_h = max(44, int(H * 0.068))
        for i in range(n - 1, -1, -1):
            tx0 = int(folder_x + 28 + i * (tab_w - 8))
            tx1 = tx0 + tab_w
            ty0 = max(4, int(top_y - tab_h + 6 + i * 2))
            ty1 = int(top_y + 24)
            poly = [(tx0, ty1), (tx0 + 14, ty0), (tx1 - 14, ty0), (tx1, ty1)]
            m_img = Image.new("L", (W, H), 0)
            ImageDraw.Draw(m_img).polygon(poly, fill=255)
            mask = np.array(m_img, dtype=np.uint8)
            sh = cv2.GaussianBlur(cv2.warpAffine(mask, np.float32([[1, 0, 2], [0, 1, 5]]), (W, H)), (15, 15), 0).astype(np.float32) / 255.0 * 0.24
            out *= (1.0 - sh[:, :, None])
            x0c, x1c, y0c, y1c = max(0, tx0), min(W, tx1), max(0, ty0), min(H, ty1)
            if x1c <= x0c or y1c <= y0c:
                continue
            kraft = generate_paper_texture(x1c - x0c, y1c - y0c, base_rgb=shades[i % len(shades)], kind="speckled_kraft", seed=410 + i * 17)
            kp = Image.fromarray(kraft)
            kd = ImageDraw.Draw(kp)
            sx0 = max(0, (tx0 + 12) - x0c)
            sx1 = min(x1c - x0c - 1, (tx1 - 12) - x0c)
            if sx1 >= sx0:
                kd.rectangle([sx0, 0, sx1, 5], fill=strip_rgb if i == active_tab else (98, 94, 88))
            lbl = f"{tabs[i]} · {labels[i % len(labels)]}"
            kd.text(((tx0 + 22) - x0c, 11), lbl, font=get_font("sans_bold", 16), fill=(36, 34, 31))
            a = (mask[y0c:y1c, x0c:x1c].astype(np.float32) / 255.0)[:, :, None]
            out[y0c:y1c, x0c:x1c] = out[y0c:y1c, x0c:x1c] * (1.0 - a) + np.array(kp, dtype=np.float32) * a
    else:
        # Left-edge ORIGINAL 45° chamfered or notched tabs with vertical Chinese category label & color strip!
        ear_h = int(h * 0.34)
        ear_w = max(86, int(W * 0.086))
        f_num = get_font("mono_bold", max(16, int(h * 0.026)))
        f_lbl = get_font("sans_bold", max(14, int(h * 0.024)))

        for i in range(n - 1, -1, -1):
            base_col = shades[min(i, len(shades) - 1)]
            if i == active_tab:
                base_col = tuple(min(198, c + 10) for c in base_col)
            step_x = int(ear_w * 0.44)
            ear_left = int(folder_x - ear_w - i * step_x)
            spine_r = int(folder_x + 18)
            # Distinct upper-staggered placement (higher spacing rhythm)
            ear_y0 = int(top_y + h * (0.14 + i * 0.25))
            ear_y1 = min(bot_y - 26, ear_y0 + ear_h)
            if tab_style == "notch_minimal":
                poly = _build_notch_tab_polygon(spine_r, ear_left, max(0, top_y - 12 + i * 14), H, ear_y0, ear_y1)
            else:
                poly = _build_chamfer_tab_polygon(spine_r, ear_left, max(0, top_y - 12 + i * 14), H, ear_y0, ear_y1, cut=int(h * 0.036))

            mask_img = Image.new("L", (W, H), 0)
            ImageDraw.Draw(mask_img).polygon(poly, fill=255)
            mask = np.array(mask_img, dtype=np.uint8)

            # Soft directional drop shadow to left/bottom
            sh = cv2.warpAffine(mask, np.float32([[1, 0, -5], [0, 1, 7]]), (W, H))
            sh = cv2.GaussianBlur(sh, (19, 19), 0).astype(np.float32) / 255.0 * 0.27
            out *= (1.0 - sh[:, :, None])

            x0c, x1c = max(0, ear_left - 2), min(W, spine_r + 2)
            y0c, y1c = max(0, top_y - 16), H
            if x1c <= x0c or y1c <= y0c:
                continue

            kraft = generate_paper_texture(x1c - x0c, y1c - y0c, base_rgb=base_col, kind="speckled_kraft", seed=350 + i * 23)
            kpil = Image.fromarray(kraft)
            kd = ImageDraw.Draw(kpil)

            lx_loc = (ear_left) - x0c
            ty_loc = (ear_y0) - y0c
            by_loc = (ear_y1) - y0c
            ear_inner_w = max(34, int(ear_w * 0.44))

            if tab_style == "notch_minimal":
                # Minimalist 3-dot status mark + clean monospace section code
                for di in range(3):
                    dc = strip_rgb if (di == 0 and i == active_tab) else (78, 75, 70)
                    kd.ellipse([lx_loc + 16 + di * 8, ty_loc + 18, lx_loc + 21 + di * 8, ty_loc + 23], fill=dc)
                kd.text((lx_loc + 14, ty_loc + 32), tabs[i], font=f_num, fill=(40, 38, 35))
                kd.line([(lx_loc + 14, ty_loc + 56), (lx_loc + 44, ty_loc + 56)], fill=(96, 92, 86), width=1)
            else:
                # 1) Slim high-saturation architectural accent band hugging the outer cut edge!
                edge_col = strip_rgb if i == active_tab else (98, 94, 88)
                kd.rectangle([lx_loc, ty_loc + 10, lx_loc + 6, by_loc - 10], fill=edge_col)

                # 2) Crisp pill badge for section tag (e.g. 'D-01', '01')
                px0, py0 = lx_loc + 11, ty_loc + 14
                pw, ph = max(30, ear_inner_w - 6), 24
                pill_bg = (42, 40, 38) if i == active_tab else (82, 78, 73)
                kd.rounded_rectangle([px0, py0, px0 + pw, py0 + ph], radius=4, fill=pill_bg)
                nb = kd.textbbox((0, 0), tabs[i], font=f_num)
                kd.text((px0 + (pw - (nb[2] - nb[0])) // 2 - nb[0], py0 + (ph - (nb[3] - nb[1])) // 2 - nb[1]),
                        tabs[i], font=f_num, fill=(244, 241, 234))

                # 3) Dynamic upright vertical Chinese category label (stacked characters — super clean & original!)
                lbl_str = labels[i % len(labels)][:4]
                cy_ch = py0 + ph + 14
                for ch in lbl_str:
                    cb = kd.textbbox((0, 0), ch, font=f_lbl)
                    cw_c = cb[2] - cb[0]
                    ch_c = cb[3] - cb[1]
                    kd.text((px0 + (pw - cw_c) // 2 - cb[0], cy_ch - cb[1]), ch, font=f_lbl, fill=(44, 42, 39))
                    cy_ch += ch_c + 7

                # 4) Subtle divider hairline + minimalist micro barcode ticks at bottom of tab
                bar_y = max(cy_ch + 8, by_loc - 52)
                if bar_y + 28 < by_loc - 6:
                    kd.line([(px0 + 2, bar_y - 6), (px0 + pw - 2, bar_y - 6)], fill=(112, 107, 99), width=1)
                    _draw_micro_barcode(kd, px0 + 4, bar_y, max(16, pw - 8), min(34, by_loc - bar_y - 10), seed=61 + i * 13, col=(72, 68, 63))

            # Subtle paper thickness highlight bevel along outer die-cut silhouette
            k_arr = np.array(kpil, dtype=np.float32)
            roi_m = mask[y0c:y1c, x0c:x1c]
            eroded = cv2.erode(roi_m, np.ones((3, 3), np.uint8), iterations=1)
            bevel = np.clip(roi_m.astype(np.float32) - eroded.astype(np.float32), 0, 255) / 255.0
            k_arr = np.clip(k_arr + bevel[:, :, None] * 24.0, 0, 255)

            a = (roi_m.astype(np.float32) / 255.0)[:, :, None]
            out[y0c:y1c, x0c:x1c] = out[y0c:y1c, x0c:x1c] * (1.0 - a) + k_arr * a

    # Optional angled high-saturation specialty cardstock interleaving sheet tucked behind the white doc!
    if liner_color and right_edge_x > folder_x:
        l_rgb = ACCENT_LINER_COLORS.get(liner_color, ACCENT_LINER_COLORS["terracotta"]) if isinstance(liner_color, str) else tuple(liner_color)
        lw = int((right_edge_x - folder_x) * 1.03)
        lh = int(h * 1.08)
        liner_tex = generate_paper_texture(lw, lh, base_rgb=l_rgb, kind="accent_liner", seed=512 + hash(str(liner_color)) % 97)
        lcx = (folder_x + right_edge_x) * 0.5 + int(W * 0.019)
        top_drop = int(H * 0.016) if tab_style == "ribbon_top" else -int(H * 0.020)
        lcy = top_y + lh * 0.5 + top_drop
        out = composite_card_3d(
            np.clip(out, 0, 255).astype(np.uint8),
            liner_tex,
            (lcx, lcy),
            scale=1.0,
            angle_deg=1.1 if tab_style == "ribbon_top" else 1.9,
            shadow_alpha=0.26,
            shadow_offset=(10, 12),
            shadow_blur=20,
        ).astype(np.float32)

    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 5. Strictly Vertically Centered Multi-Modal Semantic Highlights!
#    (FIXES the bottom-alignment bug spotted in User Images 1 & 2!)
# ---------------------------------------------------------------------------
def apply_highlights_on_doc(doc_img, anchors, highlights, t):
    """
    Composite crisp, VERTICALLY DEAD-CENTERED highlighter stripes (with soft 1.2px ink feathering!),
    inline date replacements, positive/negative bilingual translation bars, and inverse param callouts.
    """
    if not highlights:
        return doc_img
    from doc_layouts import get_font, text_width

    arr = np.array(doc_img, dtype=np.float32)
    h_img, w_img = arr.shape[:2]

    def sync_pil():
        img_p = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))
        return img_p, ImageDraw.Draw(img_p)

    def draw_centered_text(draw_obj, box_w, box_h, text, font, fill, pad_left=10):
        """Place text so its ACTUAL inked bounding box is strictly centered vertically inside box_h!"""
        bb = draw_obj.textbbox((0, 0), text, font=font)
        ink_h = bb[3] - bb[1]
        ty = int(round((box_h - ink_h) * 0.5 - bb[1]))
        draw_obj.text((pad_left - bb[0], ty), text, font=font, fill=fill)

    for hl in highlights:
        t0, t1 = hl.get("t0", 0.0), hl.get("t1", 1.0)
        p = progress(t, t0, t1, hl.get("ease", "out_cubic"))
        if p <= 0.001:
            continue
        mode = hl.get("mode", "wipe")
        target = hl.get("target", "title")
        boxes = anchors.get(target, [])
        if not boxes:
            continue

        if mode == "wipe":
            col = np.array(HIGHLIGHT_COLORS.get(hl.get("color", "mint"), HIGHLIGHT_COLORS["mint"]), dtype=np.float32)
            widths = [max(1, b[2] - b[0]) for b in boxes]
            total_w = sum(widths)
            filled_target = total_w * p
            acc = 0.0
            is_dark_doc = float(np.mean(arr[12:42, 12:42])) < 75.0
            # Build crisp soft-edged highlighter mask for authentic marker ink feel!
            m_canvas = np.zeros((h_img, w_img), dtype=np.float32)
            for (x0, y0, x1, y1, _), lw in zip(boxes, widths):
                if filled_target <= acc:
                    break
                frac = clamp((filled_target - acc) / lw, 0.0, 1.0)
                acc += lw
                ex = int(round(x0 + lw * frac))
                x0c, x1c = max(0, int(x0)), min(w_img, ex)
                y0c, y1c = max(0, int(y0)), min(h_img, int(y1))
                if x1c <= x0c or y1c <= y0c:
                    continue
                m_canvas[y0c:y1c, x0c:x1c] = 1.0

            # Soft 1.2px feathered marker edge (matches u06_tilt.png / u10d_gh.png subtle glow!)
            if np.any(m_canvas > 0):
                ys, xs = np.where(m_canvas > 0)
                ry0, ry1 = max(0, int(ys.min()) - 6), min(h_img, int(ys.max()) + 7)
                rx0, rx1 = max(0, int(xs.min()) - 6), min(w_img, int(xs.max()) + 7)
                sub_m = cv2.GaussianBlur(m_canvas[ry0:ry1, rx0:rx1], (5, 5), 1.15)[:, :, None]
                roi = arr[ry0:ry1, rx0:rx1]
                if is_dark_doc:
                    lum = 0.299 * roi[:, :, 0] + 0.587 * roi[:, :, 1] + 0.114 * roi[:, :, 2]
                    text_mask = np.clip((lum - 95.0) / 100.0, 0.0, 1.0)[:, :, None]
                    tinted = roi * 0.16 + col[None, None, :] * 0.84
                    lit = tinted * (1.0 - text_mask) + roi * text_mask
                    arr[ry0:ry1, rx0:rx1] = roi * (1.0 - sub_m) + lit * sub_m
                else:
                    # Pure multiply blend preserves paper fiber grain & keeps black text ultra-sharp!
                    mul_col = col[None, None, :] / 255.0
                    tinted = roi * mul_col
                    # Slight saturation lift so mint green feels vivid even over warm textured paper
                    arr[ry0:ry1, rx0:rx1] = roi * (1.0 - sub_m) + tinted * sub_m

        elif mode == "inline_replace":
            pil_overlay, draw_ov = sync_pil()
            x0, y0, x1, y1, _ = boxes[0]
            rep_text = hl.get("text", "")
            box_h = max(26, int(y1 - y0))
            f_rep = get_font("sans_bold", max(16, int(box_h * 0.64)))
            tw = text_width(draw_ov, rep_text, f_rep)
            full_x1 = max(x1, x0 + tw + 18)
            box_w = max(1, full_x1 - x0)
            strip = Image.new("RGB", (box_w, box_h), (16, 18, 22))
            sd = ImageDraw.Draw(strip)
            draw_centered_text(sd, box_w, box_h, rep_text, f_rep, (24, 242, 154), pad_left=9)
            vis_w = max(1, int(round(box_w * p)))
            pil_overlay.paste(strip.crop((0, 0, vis_w, box_h)), (x0, y0))
            arr = np.array(pil_overlay, dtype=np.float32)

        elif mode == "bilingual_bar":
            pil_overlay, draw_ov = sync_pil()
            fg_col = (24, 242, 154) if hl.get("fg", "mint") == "mint" else (255, 255, 255)
            bg_col = (16, 18, 22) if hl.get("bg", "black") == "black" else HIGHLIGHT_COLORS.get(hl.get("bg"), (16, 18, 22))
            widths = [max(1, b[2] - b[0]) for b in boxes]
            total_w = sum(widths)
            filled = total_w * p
            acc = 0.0
            for (x0, y0, x1, y1, txt), lw in zip(boxes, widths):
                if filled <= acc:
                    break
                frac = clamp((filled - acc) / lw, 0.0, 1.0)
                acc += lw
                bw = max(1, int(x1 - x0))
                bh = max(26, int(y1 - y0))
                f_sz = max(18, int(bh * 0.66))
                f_zh = get_font("sans_bold", f_sz)
                strip = Image.new("RGB", (bw, bh), bg_col)
                sd = ImageDraw.Draw(strip)
                draw_centered_text(sd, bw, bh, txt, f_zh, fg_col, pad_left=10)
                vis_w = max(1, int(round(bw * frac)))
                pil_overlay.paste(strip.crop((0, 0, vis_w, bh)), (int(x0), int(y0)))
            arr = np.array(pil_overlay, dtype=np.float32)

        elif mode == "param_callout":
            x0, y0, x1, y1, _ = boxes[0]
            p_pill = clamp(p / 0.25, 0.0, 1.0)
            if p_pill > 0:
                px1 = int(round(lerp(x0, x1, p_pill)))
                roi = arr[max(0, y0):min(h_img, y1), max(0, x0):min(w_img, px1)]
                col = np.array(HIGHLIGHT_COLORS["mint"], dtype=np.float32)
                arr[max(0, y0):min(h_img, y1), max(0, x0):min(w_img, px1)] = roi * (col[None, None, :] / 255.0)
            pil_overlay, draw_ov = sync_pil()
            p_box = clamp((p - 0.22) / 0.78, 0.0, 1.0)
            exp_text = hl.get("text", "")
            if p_box > 0.01 and exp_text:
                eh = max(36, int(y1 - y0 + 4))
                f_exp = get_font("sans_bold", max(19, int(eh * 0.58)))
                ew = text_width(draw_ov, exp_text, f_exp) + 26
                ex0 = int(x1 + 10)
                ey0 = int(round((y0 + y1) * 0.5 - eh * 0.5))
                strip = Image.new("RGB", (ew, eh), (16, 18, 22))
                sd = ImageDraw.Draw(strip)
                draw_centered_text(sd, ew, eh, exp_text, f_exp, (255, 255, 255), pad_left=13)
                vis_w = min(max(1, int(round(ew * p_box))), max(1, w_img - ex0 - 6))
                pil_overlay.paste(strip.crop((0, 0, vis_w, eh)), (ex0, ey0))
                arr = np.array(pil_overlay, dtype=np.float32)

    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


# ---------------------------------------------------------------------------
# 6. 3D Perspective Homography + True Binder Hole Alpha Cutout + Drop Shadow
# ---------------------------------------------------------------------------
def composite_card_3d(stage_rgb, card_rgb, center_xy, scale=1.0, angle_deg=0.0,
                      pitch_deg=0.0, yaw_deg=0.0, shadow_alpha=0.28, shadow_offset=(12, 16),
                      shadow_blur=24, radius=0, punch_hole_frac=None):
    """
    Project a flat RGB card/document into 3D space with optional TRUE alpha-cutout
    binder punch hole (punch_hole_frac=(fx, fy, r_px)) so the vivid royal blue backing sheet
    underneath physically shines RIGHT THROUGH the hole with a crisp paper-thickness inner shadow!
    """
    H, W = stage_rgb.shape[:2]
    ch, cw = card_rgb.shape[:2]
    card_work = card_rgb.copy()

    if radius > 0:
        mask_pil = Image.new("L", (cw, ch), 0)
        ImageDraw.Draw(mask_pil).rounded_rectangle([0, 0, cw - 1, ch - 1], radius=radius, fill=255)
    else:
        mask_pil = Image.new("L", (cw, ch), 255)

    # TRUE physical binder punch holes cutout (supports single tuple or list of holes!)
    holes_list = []
    if punch_hole_frac is not None:
        holes_list = punch_hole_frac if isinstance(punch_hole_frac, list) else [punch_hole_frac]
        cp = Image.fromarray(card_work)
        cd = ImageDraw.Draw(cp)
        md = ImageDraw.Draw(mask_pil)
        for hfx, hfy, hr in holes_list:
            hx, hy = int(round(cw * hfx)), int(round(ch * hfy))
            cd.ellipse([hx - hr - 1, hy - hr - 1, hx + hr + 1, hy + hr + 1], outline=(168, 170, 174), width=2)
            md.ellipse([hx - hr, hy - hr, hx + hr, hy + hr], fill=0)
        card_work = np.array(cp)

    card_alpha = np.array(mask_pil, dtype=np.uint8)

    hw, hh = cw * 0.5, ch * 0.5
    pts3d = np.array([[-hw, -hh, 0.0], [hw, -hh, 0.0], [hw, hh, 0.0], [-hw, hh, 0.0]], dtype=np.float64)
    rz, rx, ry = math.radians(angle_deg), math.radians(pitch_deg), math.radians(yaw_deg)
    Rz = np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]])
    Rx = np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]])
    Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]])
    R = Ry @ Rx @ Rz

    focal = max(W, H) * 2.05
    cx, cy = center_xy
    dst = []
    for p in pts3d:
        q = R @ (p * scale)
        z = focal + q[2]
        dst.append([cx + (q[0] * focal) / max(100.0, z), cy + (q[1] * focal) / max(100.0, z)])
    src_pts = np.array([[0, 0], [cw - 1, 0], [cw - 1, ch - 1], [0, ch - 1]], dtype=np.float32)
    dst_pts = np.array(dst, dtype=np.float32)
    M = cv2.getPerspectiveTransform(src_pts, dst_pts)

    interp = cv2.INTER_AREA if scale < 0.88 else cv2.INTER_LINEAR
    warped_rgb = cv2.warpPerspective(card_work, M, (W, H), flags=interp, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0))
    warped_a = cv2.warpPerspective(card_alpha, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    out = stage_rgb.astype(np.float32)
    if shadow_alpha > 0.01:
        dx, dy = shadow_offset
        M_sh = np.float32([[1, 0, dx], [0, 1, dy]])
        sh = cv2.warpAffine(warped_a, M_sh, (W, H))
        k = max(3, int(shadow_blur) | 1)
        sh = cv2.GaussianBlur(sh, (k, k), 0).astype(np.float32) / 255.0 * shadow_alpha
        out = out * (1.0 - sh[:, :, None])

    # Crisp inner shadow INSIDE each punched binder hole (recessed physical paper thickness!)
    for hfx, hfy, hr in holes_list:
        hx, hy = cw * hfx, ch * hfy
        pt_h = cv2.perspectiveTransform(np.array([[[hx, hy]]], dtype=np.float32), M)[0, 0]
        wr = max(4, int(round(hr * scale)))
        h_mask = np.zeros((H, W), dtype=np.uint8)
        cv2.circle(h_mask, (int(pt_h[0]), int(pt_h[1])), wr, 255, -1)
        h_lit = np.zeros((H, W), dtype=np.uint8)
        cv2.circle(h_lit, (int(pt_h[0] + 2.5), int(pt_h[1] + 2.5)), wr, 255, -1)
        crescent = np.clip(h_mask.astype(np.float32) - h_lit.astype(np.float32), 0, 255) / 255.0
        crescent = cv2.GaussianBlur(crescent, (5, 5), 1.2)
        out *= (1.0 - crescent[:, :, None] * 0.42)

    a = (warped_a.astype(np.float32) / 255.0)[:, :, None]
    out = out * (1.0 - a) + warped_rgb.astype(np.float32) * a
    return np.clip(out, 0, 255).astype(np.uint8)


def apply_tilt_shift_dof(frame_rgb, focus_y_frac=0.50, sharp_band=0.32, max_sigma=4.8):
    if max_sigma <= 0.35:
        return frame_rgb
    H, W = frame_rgb.shape[:2]
    k = max(3, int(max_sigma * 4) | 1)
    blurred = cv2.GaussianBlur(frame_rgb, (k, k), max_sigma)
    ys = np.linspace(0.0, 1.0, H, dtype=np.float32)
    dist = np.abs(ys - focus_y_frac)
    w_blur = np.clip((dist - sharp_band * 0.5) / 0.30, 0.0, 1.0)
    w_blur = (w_blur * w_blur)[:, None, None]
    out = frame_rgb.astype(np.float32) * (1.0 - w_blur) + blurred.astype(np.float32) * w_blur
    return np.clip(out, 0, 255).astype(np.uint8)


def apply_camera_3d(stage_rgb, out_w, out_h, zoom=1.0, cx=0.5, cy=0.5,
                    pitch_deg=0.0, yaw_deg=0.0, roll_deg=0.0,
                    dof_sigma=0.0, focus_y=0.50, motion_blur=0.0):
    """
    True 6-DOF Virtual 3D Camera projection over a composed 2D/2.5D editorial stage!
    Seamlessly transitions ANY flat straight-on shot (pitch=yaw=roll=0) into a dramatic
    oblique 3D macro perspective sweep across the paper surface with dynamic optical DOF.
    Automatically applies tiny safety overscan + smooth edge extension when tilted so
    ZERO black corners or ugly hard seams ever appear.
    """
    H, W = stage_rgb.shape[:2]
    is_flat = (abs(pitch_deg) < 0.08 and abs(yaw_deg) < 0.08 and abs(roll_deg) < 0.08)

    if is_flat:
        zoom_c = max(0.5, float(zoom))
        vw, vh = W / zoom_c, H / zoom_c
        x0 = clamp(cx * W - vw * 0.5, 0.0, max(0.0, W - vw))
        y0 = clamp(cy * H - vh * 0.5, 0.0, max(0.0, H - vh))
        M2 = np.float32([[out_w / vw, 0.0, -x0 * (out_w / vw)], [0.0, out_h / vh, -y0 * (out_h / vh)]])
        res = cv2.warpAffine(stage_rgb, M2, (out_w, out_h),
                             flags=cv2.INTER_AREA if (out_w / vw) < 0.95 else cv2.INTER_LINEAR,
                             borderMode=cv2.BORDER_REPLICATE)
    else:
        # Automatic subtle overscan compensation proportional to tilt magnitude to prevent empty corners
        tilt_mag = abs(pitch_deg) * 0.0085 + abs(yaw_deg) * 0.0095 + abs(roll_deg) * 0.011
        eff_zoom = max(float(zoom), 1.0) * (1.0 + min(0.32, tilt_mag * 0.52))
        focal = max(out_w, out_h) * 1.42

        # Compute 3D plane rotation in camera view space around pivot (cx*W, cy*H)
        rx = math.radians(pitch_deg)
        ry = math.radians(yaw_deg)
        rz = math.radians(roll_deg)
        Rx = np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]])
        Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]])
        Rz = np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]])
        R = Rz @ Rx @ Ry

        px, py = cx * W, cy * H
        base_s = (out_w / float(W)) * eff_zoom
        # Project the 4 stage corners through the 3D camera transform
        src_corners = np.array([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], dtype=np.float64)
        dst_corners = []
        for sx, sy in src_corners:
            v = np.array([(sx - px) * base_s, (sy - py) * base_s, 0.0], dtype=np.float64)
            q = R @ v
            z = max(160.0, focal + q[2])
            dst_corners.append([out_w * 0.5 + (q[0] * focal) / z, out_h * 0.5 + (q[1] * focal) / z])

        M3 = cv2.getPerspectiveTransform(src_corners.astype(np.float32), np.array(dst_corners, dtype=np.float32))
        # Pad softly with replicated/median border color before warp to avoid harsh specular seam lines
        res = cv2.warpPerspective(
            stage_rgb, M3, (out_w, out_h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )

    # Apply realistic tilted shallow depth-of-field when looking obliquely across the page!
    if dof_sigma > 0.35:
        res = apply_tilt_shift_dof(res, focus_y_frac=focus_y, sharp_band=0.34, max_sigma=dof_sigma)
    if motion_blur > 0.6:
        k = max(3, int(motion_blur * 2.5) | 1)
        res = cv2.GaussianBlur(res, (k, k), motion_blur)
    return res


# ---------------------------------------------------------------------------
# 7. True 3D Diagonal Page Curl (U03 / U05)
# ---------------------------------------------------------------------------
def render_page_curl(prev_rgb, next_rgb, p):
    p = clamp(p, 0.0, 1.0)
    if p <= 0.001:
        return prev_rgb.copy()
    if p >= 0.999:
        return next_rgb.copy()

    H, W = prev_rgb.shape[:2]
    ang = math.radians(36.0)
    nx, ny = math.cos(ang), math.sin(ang)
    max_d = W * nx + H * ny
    curl_d = lerp(-0.08 * max_d, 1.12 * max_d, p)
    fold_width = max_d * 0.19 * math.sin(math.pi * clamp(p, 0.05, 0.95)) + 30.0

    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    dist = (xx * nx + yy * ny) - curl_d
    out = prev_rgb.astype(np.float32).copy()

    sh_zone = (dist >= fold_width) & (dist < fold_width + 64.0)
    if np.any(sh_zone):
        sh_f = 1.0 - (dist[sh_zone] - fold_width) / 64.0
        out[sh_zone] *= (1.0 - 0.35 * (sh_f ** 1.6))[:, None]

    rev_mask = dist < 0.0
    out[rev_mask] = next_rgb[rev_mask].astype(np.float32)

    rev_sh = (dist < 0.0) & (dist > -46.0)
    if np.any(rev_sh):
        rf = 1.0 - np.abs(dist[rev_sh]) / 46.0
        out[rev_sh] *= (1.0 - 0.25 * (rf ** 1.5))[:, None]

    curl_mask = (dist >= 0.0) & (dist < fold_width)
    if np.any(curl_mask):
        u = dist[curl_mask] / max(1.0, fold_width)
        shade = 0.76 + 0.24 * np.sin(math.pi * (u ** 0.72))
        ref_x = np.clip((xx[curl_mask] - 2.0 * dist[curl_mask] * nx), 0, W - 1).astype(np.int32)
        ref_y = np.clip((yy[curl_mask] - 2.0 * dist[curl_mask] * ny), 0, H - 1).astype(np.int32)
        ghost = next_rgb[ref_y, ref_x].astype(np.float32)
        paper_back = np.array([242.0, 240.0, 236.0], dtype=np.float32)
        out[curl_mask] = (paper_back * 0.87 + ghost * 0.13) * shade[:, None]

    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 8. Frosted Glassmorphism Floating 3D Stock K-Line Card (EXACT U10e look!)
# ---------------------------------------------------------------------------
def composite_glass_kline_card(stage_rgb, spec, p_pop, p_draw, p_tag,
                               center_xy, base_scale, angle_deg=-3.2, pitch_deg=6.0, yaw_deg=-4.0):
    """
    Renders a semi-transparent frosted glass stock card (letting the bokeh-blurred
    green-highlighted earnings report softly bleed through underneath, matching u10e_kline.png!),
    with crisp silver-gray rim border, feathered green area fade, glowing green->red line,
    time axis ticks, and centered black-bg red-text drop tag!
    """
    from doc_layouts import get_font, text_width

    card_w, card_h = 780, 460
    # 1) Create translucent white frosted glass background + crisp 3D shadow
    H, W = stage_rgb.shape[:2]
    scale = max(0.05, base_scale * p_pop)
    hw, hh = card_w * 0.5, card_h * 0.5
    pts3d = np.array([[-hw, -hh, 0.0], [hw, -hh, 0.0], [hw, hh, 0.0], [-hw, hh, 0.0]], dtype=np.float64)
    rz, rx, ry = math.radians(angle_deg), math.radians(pitch_deg), math.radians(yaw_deg)
    R = (np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]]) @
         np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]]) @
         np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]]))
    focal = max(W, H) * 2.05
    cx, cy = center_xy
    dst = [[cx + (q[0] * focal) / max(100.0, focal + q[2]),
            cy + (q[1] * focal) / max(100.0, focal + q[2])] for q in (R @ (p * scale) for p in pts3d)]
    src_pts = np.array([[0, 0], [card_w - 1, 0], [card_w - 1, card_h - 1], [0, card_h - 1]], dtype=np.float32)
    dst_pts = np.array(dst, dtype=np.float32)
    M = cv2.getPerspectiveTransform(src_pts, dst_pts)

    mask_pil = Image.new("L", (card_w, card_h), 0)
    ImageDraw.Draw(mask_pil).rounded_rectangle([0, 0, card_w - 1, card_h - 1], radius=26, fill=255)
    c_mask = np.array(mask_pil, dtype=np.uint8)
    w_mask = cv2.warpPerspective(c_mask, M, (W, H), flags=cv2.INTER_LINEAR, borderValue=0)

    out = stage_rgb.astype(np.float32)
    # Soft drop shadow
    sh = cv2.warpAffine(w_mask, np.float32([[1, 0, 10], [0, 1, 18]]), (W, H))
    sh = cv2.GaussianBlur(sh, (39, 39), 0).astype(np.float32) / 255.0 * 0.28
    out *= (1.0 - sh[:, :, None])

    # Frosted glass composite: extra-blurred backdrop tinted with 82% crisp milky white!
    extra_blur = cv2.GaussianBlur(stage_rgb, (31, 31), 9.0).astype(np.float32)
    glass_bg = extra_blur * 0.22 + 247.0 * 0.78
    ga = (w_mask.astype(np.float32) / 255.0)[:, :, None]
    out = out * (1.0 - ga) + glass_bg * ga

    # 2) Render ultra-crisp RGBA chart content onto transparent canvas so glass stays translucent!
    ov = Image.new("RGBA", (card_w, card_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(ov)
    # Crisp double metallic bezel edge
    draw.rounded_rectangle([2, 2, card_w - 3, card_h - 3], radius=26, outline=(128, 134, 142, 210), width=3)
    draw.rounded_rectangle([5, 5, card_w - 6, card_h - 6], radius=23, outline=(255, 255, 255, 190), width=1)

    ticker = spec.get("ticker", "StarCore Semi")
    price = spec.get("price", "507.62")
    unit = spec.get("unit", "USD")
    delta_txt = spec.get("delta_txt", "-65.34 (-11.4%)")
    tag_txt = spec.get("change_label", "盘后大跌 11.4%")

    draw.text((48, 36), ticker, font=get_font("sans_bold", 21), fill=(48, 52, 58, 255))
    draw.text((48, 62), price, font=get_font("sans_bold", 42), fill=(18, 20, 24, 255))
    pw = text_width(draw, price, get_font("sans_bold", 42))
    draw.text((58 + pw, 80), unit, font=get_font("mono", 18), fill=(116, 122, 130, 255))
    if p_draw > 0.62:
        draw.text((48, 114), delta_txt, font=get_font("mono_bold", 19), fill=(224, 52, 52, 255))

    gx0, gy0, gx1, gy1 = 84, 158, card_w - 50, card_h - 68
    f_ax = get_font("mono", 15)
    y_labels = spec.get("y_labels", ["580", "560", "540", "520", "500"])
    for i, yl in enumerate(y_labels):
        ly = int(lerp(gy0, gy1, i / max(1, len(y_labels) - 1)))
        draw.line([(gx0, ly), (gx1, ly)], fill=(180, 186, 194, 85), width=1)
        draw.text((34, ly - 9), yl, font=f_ax, fill=(102, 108, 116, 235))

    # Crisp bottom time axis & ticks (matching u10e_kline.png!)
    draw.line([(gx0, gy1), (gx1, gy1)], fill=(120, 126, 134, 185), width=2)
    t_labels = ["10:00 AM", "12:00 PM", "2:00 PM", "4:00 PM", "6:00 PM"]
    for i, tl in enumerate(t_labels):
        tx = int(lerp(gx0 + 54, gx1 - 36, i / (len(t_labels) - 1)))
        draw.line([(tx, gy1 - 5), (tx, gy1 + 5)], fill=(110, 116, 124, 200), width=2)
        tw = text_width(draw, tl, get_font("mono", 13))
        draw.text((tx - tw // 2, gy1 + 12), tl, font=get_font("mono", 13), fill=(108, 114, 122, 230))

    green_vals = spec.get("points_green", [0.80, 0.72, 0.76, 0.75, 0.79, 0.77, 0.79, 0.76, 0.81, 0.78, 0.82, 0.80, 0.83])
    red_vals = spec.get("points_red", [0.83, 0.62, 0.40, 0.22, 0.14])
    split_x = gx0 + int((gx1 - gx0) * 0.72)
    # Dashed vertical pivot line at earnings release
    for dy in range(gy0 - 12, gy1, 8):
        draw.line([(split_x, dy), (split_x, min(gy1, dy + 4))], fill=(150, 156, 164, 130), width=1)

    g_pts = [(int(lerp(gx0, split_x, i / max(1, len(green_vals) - 1))), int(lerp(gy1, gy0, v))) for i, v in enumerate(green_vals)]
    r_pts = [(int(lerp(split_x, gx1 - 74, i / max(1, len(red_vals) - 1))), int(lerp(gy1, gy0, v))) for i, v in enumerate(red_vals)]

    ov_arr = np.array(ov, dtype=np.float32)

    # Green steady segment + smooth feathered downward green tint + subtle line glow!
    pg = clamp(p_draw / 0.62, 0.0, 1.0)
    if pg > 0.01:
        n_g = max(2, int(round(pg * len(g_pts))))
        sub_g = g_pts[:n_g]
        poly_mask = np.zeros((card_h, card_w), dtype=np.uint8)
        poly = np.array(sub_g + [(sub_g[-1][0], gy1), (sub_g[0][0], gy1)], dtype=np.int32)
        cv2.fillPoly(poly_mask, [poly], 255)
        ys_grid = np.linspace(1.0, 0.0, max(1, gy1 - gy0), dtype=np.float32)
        fade = np.zeros((card_h, card_w), dtype=np.float32)
        fade[gy0:gy1, :] = (ys_grid ** 1.15)[:, None] * 0.44
        fa = (poly_mask.astype(np.float32) / 255.0) * fade
        # Set RGB directly to vivid mint-emerald (weighted alpha avoids mixing with transparent black!)
        ov_arr[:, :, 0] = np.where(fa > 0.001, 24.0, ov_arr[:, :, 0])
        ov_arr[:, :, 1] = np.where(fa > 0.001, 238.0, ov_arr[:, :, 1])
        ov_arr[:, :, 2] = np.where(fa > 0.001, 154.0, ov_arr[:, :, 2])
        ov_arr[:, :, 3] = np.clip(ov_arr[:, :, 3] + fa * 255.0, 0, 255)

        line_l = Image.new("RGBA", (card_w, card_h), (0, 0, 0, 0))
        ImageDraw.Draw(line_l).line(sub_g, fill=(24, 226, 146, 255), width=4, joint="curve")
        la = np.array(line_l, dtype=np.float32)
        glow = cv2.GaussianBlur(la, (15, 15), 4.0) * 0.55
        for c_l in (glow, la):
            aa = c_l[:, :, 3:4] / 255.0
            ov_arr[:, :, :3] = ov_arr[:, :, :3] * (1 - aa) + c_l[:, :, :3] * aa
            ov_arr[:, :, 3:4] = np.clip(ov_arr[:, :, 3:4] + c_l[:, :, 3:4], 0, 255)

    # Sharp crimson red plunge with glowing trail!
    pr = clamp((p_draw - 0.62) / 0.38, 0.0, 1.0)
    if pr > 0.01:
        segs = len(r_pts) - 1
        f_idx = pr * segs
        k = int(f_idx)
        rem = f_idx - k
        sub_r = r_pts[:min(len(r_pts), k + 1)]
        if k < segs:
            sub_r.append((int(lerp(r_pts[k][0], r_pts[k + 1][0], rem)), int(lerp(r_pts[k][1], r_pts[k + 1][1], rem))))
        if len(sub_r) >= 2:
            r_l = Image.new("RGBA", (card_w, card_h), (0, 0, 0, 0))
            rd = ImageDraw.Draw(r_l)
            rd.line(sub_r, fill=(234, 48, 48, 255), width=4, joint="curve")
            ex, ey = sub_r[-1]
            rd.ellipse([ex - 5, ey - 5, ex + 5, ey + 5], fill=(234, 48, 48, 255))
            ra = np.array(r_l, dtype=np.float32)
            rglow = cv2.GaussianBlur(ra, (19, 19), 5.0) * 0.65
            for c_l in (rglow, ra):
                aa = c_l[:, :, 3:4] / 255.0
                ov_arr[:, :, :3] = ov_arr[:, :, :3] * (1 - aa) + c_l[:, :, :3] * aa
                ov_arr[:, :, 3:4] = np.clip(ov_arr[:, :, 3:4] + c_l[:, :, 3:4], 0, 255)

    ov_final = Image.fromarray(np.clip(ov_arr, 0, 255).astype(np.uint8))
    if p_tag > 0.01:
        df = ImageDraw.Draw(ov_final)
        f_tag = get_font("sans_bold", 22)
        tw = text_width(df, tag_txt, f_tag) + 26
        th = 40
        tx0 = max(gx0, min(card_w - tw - 18, r_pts[-1][0] - tw // 2 + 24))
        ty0 = min(card_h - th - 16, r_pts[-1][1] - th // 2 + 4)
        strip = Image.new("RGBA", (tw, th), (16, 18, 22, 255))
        sd = ImageDraw.Draw(strip)
        bb = sd.textbbox((0, 0), tag_txt, font=f_tag)
        sd.text((13 - bb[0], int(round((th - (bb[3] - bb[1])) * 0.5 - bb[1]))), tag_txt, font=f_tag, fill=(255, 78, 78, 255))
        vw = max(1, int(round(tw * p_tag)))
        ov_final.alpha_composite(strip.crop((0, 0, vw, th)), (tx0, ty0))

    # Warp RGBA chart overlay onto the frosted glass card
    ov_np = np.array(ov_final)
    w_ov_rgb = cv2.warpPerspective(ov_np[:, :, :3], M, (W, H), flags=cv2.INTER_LINEAR, borderValue=(0, 0, 0))
    w_ov_a = (cv2.warpPerspective(ov_np[:, :, 3], M, (W, H), flags=cv2.INTER_LINEAR, borderValue=0).astype(np.float32) / 255.0)[:, :, None]
    out = out * (1.0 - w_ov_a) + w_ov_rgb.astype(np.float32) * w_ov_a
    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 9. Split Polarity Authority Verdict Card (U09 Reversal Finale)
# ---------------------------------------------------------------------------
def render_split_verdict_card(spec, p_green, card_w=880, card_h=620):
    from doc_layouts import get_font, wrap_text

    dark_tex = generate_paper_texture(card_w, card_h, base_rgb=(16, 18, 22), kind="dark_matte", seed=701)
    img = Image.fromarray(dark_tex)
    draw = ImageDraw.Draw(img)
    split_y = int(card_h * 0.55)

    # Crisp dark X/Twitter post header metadata
    draw.ellipse([48, 28, 86, 66], fill=(38, 178, 118))
    draw.text((57, 37), "AC", font=get_font("mono_bold", 16), fill=(255, 255, 255))
    draw.text((100, 30), spec.get("post_author", "Audit Council Official"), font=get_font("sans_bold", 18), fill=(208, 214, 222))
    draw.text((100, 52), spec.get("post_handle", "@audit_council · Joint Statement"), font=get_font("mono", 14), fill=(116, 124, 136))

    f_dim = get_font("sans_reg", 19)
    bg_lines = spec.get("dark_bg_lines", [])
    cy = 88
    for ln in bg_lines:
        draw.text((48, cy), ln, font=f_dim, fill=(110, 118, 130))
        cy += 32

    # Textured warm-white lower institutional logo card
    lower_tex = generate_paper_texture(card_w, card_h - split_y, base_rgb=(248, 248, 245), kind="editorial_white", seed=702)
    img.paste(Image.fromarray(lower_tex), (0, split_y))
    draw = ImageDraw.Draw(img)
    org_left = spec.get("org_left", "SILICON-V")
    org_right = spec.get("org_right", "Audit Council")
    draw.text((86, split_y + 102), org_left, font=get_font("mono_bold", 42), fill=(24, 28, 34))
    draw.line([(card_w // 2, split_y + 78), (card_w // 2, card_h - 54)], fill=(202, 206, 214), width=2)
    draw.text((card_w // 2 + 46, split_y + 106), org_right, font=get_font("serif_bold", 34), fill=(68, 172, 92))

    # Full-bleed vertically centered emerald verdict block!
    verdict_text = spec.get("verdict_zh", "")
    f_v = get_font("sans_bold", 31)
    vlines = wrap_text(draw, verdict_text, f_v, card_w - 116)
    line_step = 50
    vh = len(vlines) * line_step + 32
    vy0 = split_y - int(vh * 0.68)
    if p_green > 0.01:
        bw = card_w - 64
        strip = Image.new("RGB", (bw, vh), HIGHLIGHT_COLORS["verdict"])
        sd = ImageDraw.Draw(strip)
        ty = 16
        for vl in vlines:
            bb = sd.textbbox((0, 0), vl, font=f_v)
            ink_h = bb[3] - bb[1]
            y_draw = ty + int(round((line_step - ink_h) * 0.5 - bb[1]))
            sd.text((22 - bb[0], y_draw), vl, font=f_v, fill=(255, 255, 255))
            ty += line_step
        vis_w = max(1, int(round(bw * clamp(p_green, 0, 1))))
        img.paste(strip.crop((0, 0, vis_w, vh)), (32, vy0))
    return np.array(img)
