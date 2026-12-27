"""
tabletop_materials.py — 物理桌台肌理 × 三大构成 × 影棚打光 × 海拔联动阴影 × 6-DOF 光学内核
用于「桌面平面照片图文滑入演示」独立原子化技能母工程。
严守上位硬规则：
  - 全部桌台基底为真实物理织布/棉纸/工程方格肌理，严禁廉价彩色 CSS 渐变！
  - 顶置柔光箱聚焦打光 + 自然光学暗角（中心显著亮于四角），绝无死白/死灰平涂感！
  - 海拔联动双层物理投影（接触影 + 环境浮空影）+ 速度矢量方向性运动模糊 + 3D 翻折贴纸 + 对角撕页卷曲 + 6-DOF 浅景深。
"""
import math
import os
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from motion_physics import clamp, lerp

_TEX_CACHE = {}
_FONT_CACHE = {}


def hex_to_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def get_font(size=28, style="bold"):
    """Load crisp Windows Chinese/Latin font with automatic fallback (zero □ tofu!)."""
    size = max(10, int(round(size)))
    key = (size, style)
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    candidates = {
        "bold": [
            r"C:\Windows\Fonts\msyhbd.ttc",
            r"C:\Windows\Fonts\Dengb.ttf",
            r"C:\Windows\Fonts\simhei.ttf",
            r"C:\Windows\Fonts\arialbd.ttf",
        ],
        "regular": [
            r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\Deng.ttf",
            r"C:\Windows\Fonts\arial.ttf",
        ],
        "serif": [
            r"C:\Windows\Fonts\NotoSerifSC-VF.ttf",
            r"C:\Windows\Fonts\simsun.ttc",
            r"C:\Windows\Fonts\msyh.ttc",
        ],
        "mono": [
            r"C:\Windows\Fonts\consolab.ttf",
            r"C:\Windows\Fonts\consola.ttf",
            r"C:\Windows\Fonts\msyhbd.ttc",
        ],
    }.get(style, [r"C:\Windows\Fonts\msyhbd.ttc"])
    for p in candidates:
        if os.path.exists(p):
            try:
                f = ImageFont.truetype(p, size)
                _FONT_CACHE[key] = f
                return f
            except Exception:
                continue
    f = ImageFont.load_default()
    _FONT_CACHE[key] = f
    return f


def draw_centered_text(draw, box, text, font, fill):
    """
    严格垂直绝对居中绘制文字（基于真实字形墨水 textbbox 中心对称包裹，杜绝贴底或切头！）。
    box = (x0, y0, x1, y1)
    """
    x0, y0, x1, y1 = box
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = x0 + (x1 - x0 - tw) * 0.5 - bbox[0]
    ty = y0 + (y1 - y0 - th) * 0.5 - bbox[1]
    draw.text((tx, ty), text, font=font, fill=fill)
    return (tx, ty, tw, th)


# ---------------------------------------------------------------------------
# 1. Multi-Frequency Tactile Paper & Desk Surface Synthesizers
# ---------------------------------------------------------------------------
def _smooth_noise(h, w, scale, rng):
    sh = max(2, int(round(h / scale)))
    sw = max(2, int(round(w / scale)))
    low = rng.normal(0.0, 1.0, (sh, sw)).astype(np.float32)
    return cv2.resize(low, (w, h), interpolation=cv2.INTER_CUBIC)


def generate_paper_stock(w, h, base_rgb=(247, 245, 239), kind="polaroid_matte", seed=11):
    """Generate authentic tactile paper texture for cards, polaroids, kraft scraps, slips."""
    key = ("paper", w, h, tuple(base_rgb), kind, seed)
    if key in _TEX_CACHE:
        return _TEX_CACHE[key].copy()

    rng = np.random.default_rng(seed)
    arr = np.empty((h, w, 3), dtype=np.float32)
    arr[:, :, 0] = base_rgb[0]
    arr[:, :, 1] = base_rgb[1]
    arr[:, :, 2] = base_rgb[2]

    c_large = _smooth_noise(h, w, 72.0, rng)
    c_med = _smooth_noise(h, w, 18.0, rng)
    c_fine = rng.normal(0.0, 1.0, (h, w)).astype(np.float32)

    if kind == "polaroid_matte":
        delta = c_large * 2.4 + c_med * 1.5 + c_fine * 1.7
        arr[:, :, 0] += delta * 1.02
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 0.96
    elif kind == "kraft_recycled":
        delta = c_large * 5.2 + c_med * 3.8 + c_fine * 3.5
        arr[:, :, 0] += delta * 1.04
        arr[:, :, 1] += delta * 0.98
        arr[:, :, 2] += delta * 0.88
        # Visible organic kraft pulp speckles
        n_specks = max(80, (w * h) // 550)
        fy = rng.integers(0, h, n_specks)
        fx = rng.integers(0, w, n_specks)
        d_val = rng.uniform(14, 36, (n_specks, 1)).astype(np.float32)
        arr[fy, fx, :] -= d_val
    elif kind == "sketch_paper":
        delta = c_large * 3.4 + c_med * 2.2 + c_fine * 2.4
        arr[:, :, 0] += delta * 1.02
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 0.94
        # Subtle warm cotton flecks
        n_specks = max(40, (w * h) // 2200)
        fy = rng.integers(0, h, n_specks)
        fx = rng.integers(0, w, n_specks)
        arr[fy, fx, :] -= rng.uniform(8, 20, (n_specks, 1)).astype(np.float32)
    elif kind == "neon_sticker":
        # Tactile matte post-it sticky paper tooth
        delta = c_large * 3.0 + c_med * 2.2 + c_fine * 2.8
        arr += delta[:, :, None]
    else:
        delta = c_large * 2.0 + c_med * 1.2 + c_fine * 1.5
        arr += delta[:, :, None]

    out = np.clip(arr, 0, 255).astype(np.uint8)
    if len(_TEX_CACHE) < 40:
        _TEX_CACHE[key] = out
    return out.copy()


def make_desk_surface(w, h, surface_kind="linen_drafting", base_hex=None,
                      watermark_text="", grid_step=None, seed=17):
    """
    Build large tactile physical desktop canvas (RGB uint8) obeying 3-Compositions aesthetics:
      - linen_drafting: woven linen warp/weft fabric + crisp fine drafting grid + '+' crosshairs
      - editorial_grid: cool studio slate-gray engineering grid paper + subtle architectural ticks
      - warm_gallery: warm cotton tabletop + subtle oversized low-opacity editorial Chinese typography
      - minimal_ivory: clean high-key ivory paper with delicate cellulose tooth
    """
    defaults = {
        "linen_drafting": ("#cbc9c2", 34),
        "editorial_grid": ("#c8cacd", 40),
        "warm_gallery": ("#d7d5cf", 68),
        "minimal_ivory": ("#f3f1eb", 0),
    }
    def_hex, def_step = defaults.get(surface_kind, ("#cbc9c2", 34))
    col_hex = base_hex or def_hex
    step = def_step if grid_step is None else grid_step

    key = ("desk", w, h, surface_kind, col_hex, watermark_text, step, seed)
    if key in _TEX_CACHE:
        return _TEX_CACHE[key].copy()

    base_rgb = hex_to_rgb(col_hex)
    rng = np.random.default_rng(seed)
    arr = np.empty((h, w, 3), dtype=np.float32)
    arr[:, :, 0] = base_rgb[0]
    arr[:, :, 1] = base_rgb[1]
    arr[:, :, 2] = base_rgb[2]

    c_large = _smooth_noise(h, w, 140.0, rng)
    c_med = _smooth_noise(h, w, 36.0, rng)
    c_fine = _smooth_noise(h, w, 8.0, rng)
    c_grain = rng.normal(0.0, 1.0, (h, w)).astype(np.float32)

    if surface_kind == "linen_drafting":
        # Authentic woven linen warp & weft micro-texture (matches U02/U03!)
        delta = c_large * 3.8 + c_med * 2.4 + c_fine * 1.8 + c_grain * 2.6
        arr[:, :, 0] += delta * 1.02
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 0.96

        # Horizontal & vertical woven thread undulations
        wy = (np.sin(np.arange(h, dtype=np.float32) * (math.pi / 2.2)) * 1.85)[:, None]
        wx = (np.sin(np.arange(w, dtype=np.float32) * (math.pi / 2.2)) * 1.85)[None, :]
        # Subtle fiber streak modulation
        h_streak = cv2.resize(rng.normal(0.0, 1.4, (h, max(8, w // 28))).astype(np.float32), (w, h))
        v_streak = cv2.resize(rng.normal(0.0, 1.2, (max(8, h // 28), w)).astype(np.float32), (w, h))
        weave = (wy + wx) * 0.65 + h_streak * 0.85 + v_streak * 0.75
        arr += weave[:, :, None]

        # Fine architectural grid lines
        if step and step > 0:
            arr[::step, :, :] -= 7.5
            arr[:, ::step, :] -= 7.5
            # Major grid every 4 steps
            arr[::step * 4, :, :] -= 5.0
            arr[:, ::step * 4, :] -= 5.0

    elif surface_kind == "editorial_grid":
        # Crisp studio engineering paper (matches U04!)
        delta = c_large * 3.2 + c_med * 2.0 + c_fine * 1.4 + c_grain * 2.2
        arr[:, :, 0] += delta * 0.98
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 1.03
        if step and step > 0:
            arr[::step, :, :] -= 9.0
            arr[:, ::step, :] -= 9.0
            arr[::step * 5, :, :] -= 5.5
            arr[:, ::step * 5, :] -= 5.5

    elif surface_kind == "warm_gallery":
        # Soft warm cotton board (matches U01!)
        delta = c_large * 3.6 + c_med * 2.2 + c_fine * 1.5 + c_grain * 2.0
        arr[:, :, 0] += delta * 1.03
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 0.96
        if step and step > 0:
            arr[::step, :, :] -= 4.0
            arr[:, ::step, :] -= 4.0

    elif surface_kind == "minimal_ivory":
        # High-key tactile matte ivory paper (matches U05!)
        delta = c_large * 2.2 + c_med * 1.4 + c_fine * 1.0 + c_grain * 1.6
        arr[:, :, 0] += delta * 1.01
        arr[:, :, 1] += delta * 1.00
        arr[:, :, 2] += delta * 0.97

    # Sparse organic cellulose flecks
    n_flecks = max(120, (w * h) // 9000)
    fy = rng.integers(0, h, n_flecks)
    fx = rng.integers(0, w, n_flecks)
    arr[fy, fx, :] -= rng.uniform(8, 22, (n_flecks, 1)).astype(np.float32)

    img_rgb = np.clip(arr, 0, 255).astype(np.uint8)
    pil = Image.fromarray(img_rgb)
    draw = ImageDraw.Draw(pil)

    # Subtle architectural '+' registration crosshairs on drafting/editorial surfaces
    if surface_kind in ("linen_drafting", "editorial_grid") and step and step > 0:
        cross_step = step * 4
        cross_col = tuple(max(0, c - 34) for c in base_rgb)
        for cy in range(cross_step, h - 10, cross_step):
            for cx in range(cross_step, w - 10, cross_step):
                draw.line([(cx - 4, cy), (cx + 4, cy)], fill=cross_col, width=1)
                draw.line([(cx, cy - 4), (cx, cy + 4)], fill=cross_col, width=1)

    # Oversized low-opacity editorial typography watermark (from current script theme ONLY!)
    if watermark_text:
        wm_layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        wd = ImageDraw.Draw(wm_layer)
        font_sz = int(min(w, h) * 0.42)
        wf = get_font(font_sz, "bold")
        # Tile gently or place bold centered/diagonal backdrop type
        wm_col = (max(0, base_rgb[0] - 28), max(0, base_rgb[1] - 28), max(0, base_rgb[2] - 28), 46)
        bbox = wd.textbbox((0, 0), watermark_text, font=wf)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        # Repeat subtly across large world canvases
        step_x = max(tw + 140, int(w * 0.72))
        step_y = max(th + 120, int(h * 0.72))
        for ry in range(int(h * 0.14), h, step_y):
            for rx in range(int(w * 0.08), w, step_x):
                wd.text((rx, ry), watermark_text, font=wf, fill=wm_col)
        pil = Image.alpha_composite(pil.convert("RGBA"), wm_layer).convert("RGB")

    out = np.array(pil, dtype=np.uint8)
    if len(_TEX_CACHE) < 16:
        _TEX_CACHE[key] = out
    return out.copy()


# ---------------------------------------------------------------------------
# 2. Studio Softbox Top Spotlight & Natural Lens Vignette (Non-Gradient Lighting)
# ---------------------------------------------------------------------------
_LIGHT_CACHE = {}


def apply_studio_lighting(img_rgb, center_gain=1.068, vignette=0.22,
                          focus_x=0.50, focus_y=0.47):
    """
    Simulate overhead photography studio softbox lighting + natural lens falloff.
    Physically multiplies tactile paper/objects so center is gently brighter than corners.
    """
    h, w = img_rgb.shape[:2]
    key = (w, h, round(center_gain, 3), round(vignette, 3), round(focus_x, 2), round(focus_y, 2))
    mask = _LIGHT_CACHE.get(key)
    if mask is None:
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        nx = (xx / max(1, w - 1) - focus_x) * 1.45
        ny = (yy / max(1, h - 1) - focus_y) * 1.65
        r2 = nx * nx + ny * ny
        # Softbox overhead focus + gentle directional studio light slope (top-left slightly warmer/brighter)
        spot = 1.0 + (center_gain - 1.0) * np.exp(-r2 * 1.55)
        slope = 1.0 + 0.028 * (0.5 - xx / max(1, w)) + 0.024 * (0.5 - yy / max(1, h))
        vig = 1.0 - vignette * np.clip(r2 * 0.58, 0.0, 1.0) ** 1.35
        mask = (spot * slope * vig)[:, :, None].astype(np.float32)
        if len(_LIGHT_CACHE) < 24:
            _LIGHT_CACHE[key] = mask

    out = img_rgb.astype(np.float32) * mask
    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 3. Directional Motion Blur & Elevation-Coupled Physical Shadow Compositor
# ---------------------------------------------------------------------------
def apply_directional_motion_blur_rgba(rgba, vx, vy, strength=0.65, max_len=28):
    """Apply crisp 1D oriented linear motion blur along flight vector (vx, vy) to RGBA sprite."""
    speed = math.hypot(vx, vy) * strength
    klen = int(round(speed))
    if klen < 3:
        return rgba
    klen = min(max_len, klen)
    if klen % 2 == 0:
        klen += 1
    angle = math.atan2(vy, vx)
    kernel = np.zeros((klen, klen), dtype=np.float32)
    half = klen // 2
    cos_a, sin_a = math.cos(angle), math.sin(angle)
    for i in range(klen):
        d = i - half
        x = int(round(half + d * cos_a))
        y = int(round(half + d * sin_a))
        if 0 <= x < klen and 0 <= y < klen:
            kernel[y, x] = 1.0
    s = kernel.sum()
    if s > 0:
        kernel /= s
    # Premultiply RGB by alpha so edges never bleed dark halos!
    arr = rgba.astype(np.float32)
    a = arr[:, :, 3:4] / 255.0
    pre = np.concatenate([arr[:, :, :3] * a, arr[:, :, 3:4]], axis=2)
    blurred = cv2.filter2D(pre, -1, kernel, borderType=cv2.BORDER_CONSTANT)
    ba = np.maximum(blurred[:, :, 3:4], 1e-4)
    rgb = np.where(blurred[:, :, 3:4] > 0.5, blurred[:, :, :3] / (ba / 255.0), 0.0)
    out = np.concatenate([np.clip(rgb, 0, 255), np.clip(blurred[:, :, 3:4], 0, 255)], axis=2)
    return out.astype(np.uint8)


def composite_rgba_on_canvas(canvas_rgb, sprite_rgba, cx, cy,
                             scale_x=1.0, scale_y=1.0, angle_deg=0.0,
                             elevation=0.0, opacity=1.0,
                             motion_blur_vec=(0.0, 0.0),
                             cast_shadow=True, shadow_strength=1.0):
    """
    High-craft tactile compositor:
      - Area-preserving squash/stretch (scale_x, scale_y) + rotation
      - Velocity-driven oriented directional motion blur
      - 2-Pass Elevation-Coupled Physical Drop Shadow:
          Pass A: Tight dark contact shadow when resting on desk (elevation -> 0)
          Pass B: Soft offset ambient lift shadow expanding SE as elevation rises (0 -> 1.5)
      - Premultiplied clean alpha compositing onto canvas_rgb (in-place modified).
    """
    if opacity <= 0.005 or scale_x <= 0.01 or scale_y <= 0.01:
        return canvas_rgb

    H, W = canvas_rgb.shape[:2]
    sh, sw = sprite_rgba.shape[:2]
    nw = max(2, int(round(sw * scale_x)))
    nh = max(2, int(round(sh * scale_y)))

    if nw != sw or nh != sh:
        interp = cv2.INTER_AREA if (nw < sw and nh < sh) else cv2.INTER_LANCZOS4
        spr = cv2.resize(sprite_rgba, (nw, nh), interpolation=interp)
    else:
        spr = sprite_rgba

    # Rotate with expanded bounds so corners never clip
    if abs(angle_deg) > 0.05:
        rad = math.radians(angle_deg)
        cos_a, sin_a = abs(math.cos(rad)), abs(math.sin(rad))
        rw = int(math.ceil(nw * cos_a + nh * sin_a)) + 2
        rh = int(math.ceil(nw * sin_a + nh * cos_a)) + 2
        M = cv2.getRotationMatrix2D((nw * 0.5, nh * 0.5), -angle_deg, 1.0)
        M[0, 2] += (rw - nw) * 0.5
        M[1, 2] += (rh - nh) * 0.5
        spr = cv2.warpAffine(spr, M, (rw, rh), flags=cv2.INTER_CUBIC,
                             borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    else:
        rw, rh = nw, nh

    # Directional motion blur if moving rapidly
    vx, vy = motion_blur_vec
    if math.hypot(vx, vy) > 4.5:
        pad = 24
        spr = cv2.copyMakeBorder(spr, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(0, 0, 0, 0))
        spr = apply_directional_motion_blur_rgba(spr, vx, vy, strength=0.62, max_len=26)
        rh, rw = spr.shape[:2]

    # Elevation-coupled 2-pass physical shadow
    if cast_shadow and shadow_strength > 0.01:
        elev = max(0.0, float(elevation))
        # Contact shadow (tight & dark when touching desk)
        c_off_x = int(round(3 + elev * 10))
        c_off_y = int(round(4 + elev * 13))
        c_blur = int(round(5 + elev * 14)) | 1
        c_alpha = clamp((0.26 - elev * 0.09) * shadow_strength * opacity, 0.04, 0.32)

        # Ambient lift shadow (wider & softer SE drift as card flies)
        a_off_x = int(round(7 + elev * 24))
        a_off_y = int(round(10 + elev * 30))
        a_blur = int(round(15 + elev * 28)) | 1
        a_alpha = clamp((0.16 + elev * 0.04) * shadow_strength * opacity, 0.05, 0.24)

        pad_s = a_blur + max(abs(a_off_x), abs(a_off_y)) + 8
        alpha_mask = spr[:, :, 3].astype(np.float32) / 255.0
        padded = cv2.copyMakeBorder(alpha_mask, pad_s, pad_s, pad_s, pad_s,
                                    cv2.BORDER_CONSTANT, value=0.0)
        # Ambient pass
        amb = cv2.GaussianBlur(padded, (a_blur, a_blur), 0)
        # Contact pass
        con = cv2.GaussianBlur(padded, (c_blur, c_blur), 0)

        # Blend both shadows onto ROI of canvas_rgb
        for sh_map, ox, oy, sa in ((amb, a_off_x, a_off_y, a_alpha), (con, c_off_x, c_off_y, c_alpha)):
            sh_h, sh_w = sh_map.shape
            x0 = int(round(cx - sh_w * 0.5 + ox))
            y0 = int(round(cy - sh_h * 0.5 + oy))
            x1, y1 = x0 + sh_w, y0 + sh_h
            cx0, cy0 = max(0, x0), max(0, y0)
            cx1, cy1 = min(W, x1), min(H, y1)
            if cx1 > cx0 and cy1 > cy0:
                sx0, sy0 = cx0 - x0, cy0 - y0
                sx1, sy1 = sx0 + (cx1 - cx0), sy0 + (cy1 - cy0)
                s_roi = (sh_map[sy0:sy1, sx0:sx1] * sa)[:, :, None]
                # Slightly cool warm-charcoal shadow tone (richer than dead pure black)
                roi = canvas_rgb[cy0:cy1, cx0:cx1].astype(np.float32)
                roi = roi * (1.0 - s_roi) + np.array([18.0, 20.0, 24.0], dtype=np.float32) * s_roi * 0.35
                canvas_rgb[cy0:cy1, cx0:cx1] = np.clip(roi, 0, 255).astype(np.uint8)

    # Composite foreground sprite
    x0 = int(round(cx - rw * 0.5))
    y0 = int(round(cy - rh * 0.5))
    x1, y1 = x0 + rw, y0 + rh
    cx0, cy0 = max(0, x0), max(0, y0)
    cx1, cy1 = min(W, x1), min(H, y1)
    if cx1 <= cx0 or cy1 <= cy0:
        return canvas_rgb

    sx0, sy0 = cx0 - x0, cy0 - y0
    sx1, sy1 = sx0 + (cx1 - cx0), sy0 + (cy1 - cy0)
    fg = spr[sy0:sy1, sx0:sx1].astype(np.float32)
    a = (fg[:, :, 3:4] / 255.0) * opacity
    bg = canvas_rgb[cy0:cy1, cx0:cx1].astype(np.float32)
    blended = fg[:, :, :3] * a + bg * (1.0 - a)
    canvas_rgb[cy0:cy1, cx0:cx1] = np.clip(blended, 0, 255).astype(np.uint8)
    return canvas_rgb


# ---------------------------------------------------------------------------
# 4. 3D Flip-Unfold Sticker & 2D-to-3D Isometric Sprite Warp
# ---------------------------------------------------------------------------
def warp_rgba_3d(rgba, pitch_deg=0.0, yaw_deg=0.0, roll_deg=0.0, fov_scale=2.2):
    """Project an RGBA sprite in real 3D space (pitch/yaw/roll) with expanded clean bounds."""
    h, w = rgba.shape[:2]
    pad = int(max(w, h) * 0.45)
    canvas = cv2.copyMakeBorder(rgba, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(0, 0, 0, 0))
    ch, cw = canvas.shape[:2]
    f = max(cw, ch) * fov_scale

    rx = math.radians(pitch_deg)
    ry = math.radians(yaw_deg)
    rz = math.radians(roll_deg)

    Rx = np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]], dtype=np.float64)
    Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]], dtype=np.float64)
    Rz = np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]], dtype=np.float64)
    R = Rz @ Ry @ Rx

    cx, cy = cw * 0.5, ch * 0.5
    src = np.array([[0, 0], [cw, 0], [cw, ch], [0, ch]], dtype=np.float32)
    dst = []
    for px, py in src:
        v = np.array([px - cx, py - cy, 0.0])
        vr = R @ v
        z = f + vr[2]
        sx = cx + vr[0] * (f / max(80.0, z))
        sy = cy + vr[1] * (f / max(80.0, z))
        dst.append([sx, sy])
    dst = np.array(dst, dtype=np.float32)
    H_mat = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(canvas, H_mat, (cw, ch), flags=cv2.INTER_CUBIC,
                                 borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    # Auto-crop tight non-zero alpha bounding box
    ys, xs = np.where(warped[:, :, 3] > 2)
    if len(xs) == 0:
        return np.zeros((4, 4, 4), dtype=np.uint8)
    x0, x1 = max(0, int(xs.min()) - 2), min(cw, int(xs.max()) + 3)
    y0, y1 = max(0, int(ys.min()) - 2), min(ch, int(ys.max()) + 3)
    return warped[y0:y1, x0:x1]


def render_flip_unfold_sticker(sticker_rgba, flip_u):
    """
    Simulate U03's iconic 3D top-hinge sticky-note unfold!
    flip_u in [0..1]: unfolds from 88 deg folded-flat-against-hinge -> slight overshoot -7 deg -> 0 deg flat.
    Returns (warped_rgba, vertical_anchor_shift_px, shadow_elevation).
    """
    if flip_u <= 0.005:
        return None, 0.0, 0.0
    h, w = sticker_rgba.shape[:2]
    # Perspective trapezoid around top edge hinge
    u = clamp(flip_u, 0.0, 1.0)
    if u < 0.78:
        t = u / 0.78
        ang = 86.0 * ((1.0 - t) ** 2.4)
    else:
        t = (u - 0.78) / 0.22
        ang = -7.5 * math.sin(t * math.pi) * (1.0 - 0.35 * t)

    rad = math.radians(ang)
    cos_a = max(0.06, math.cos(rad))
    sin_a = math.sin(rad)
    nh = max(4, int(round(h * cos_a)))
    spread = int(round(w * 0.075 * sin_a))

    pad_x = abs(spread) + 6
    out_w = w + pad_x * 2
    out_h = h + 16
    src = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float32)
    dst = np.array([
        [pad_x, 4],
        [pad_x + w, 4],
        [pad_x + w + spread, 4 + nh],
        [pad_x - spread, 4 + nh],
    ], dtype=np.float32)
    H_mat = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(sticker_rgba, H_mat, (out_w, out_h), flags=cv2.INTER_CUBIC,
                                 borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    # Subtle lighting shade while angled toward/away from overhead softbox
    shade = clamp(1.0 - 0.22 * abs(sin_a), 0.76, 1.04)
    warped[:, :, :3] = np.clip(warped[:, :, :3].astype(np.float32) * shade, 0, 255).astype(np.uint8)
    # Anchor offset so top edge stays fixed on desk while bottom unfolds downward
    shift_y = (out_h - h) * 0.5
    elev = abs(sin_a) * 0.65
    return warped, shift_y, elev


# ---------------------------------------------------------------------------
# 5. Diagonal Page-Peel Photo Reveal (U03 ID Badge Punchline!)
# ---------------------------------------------------------------------------
def apply_diagonal_peel(top_rgb, bottom_rgb, peel_u):
    """
    Peel top_rgb diagonally from upper-right corner toward bottom-left to reveal bottom_rgb.
    Includes realistic curled warm paper backflap + fold ridge highlight + cast shadow on bottom_rgb.
    """
    u = clamp(peel_u, 0.0, 1.0)
    if u <= 0.002:
        return top_rgb.copy()
    if u >= 0.998:
        return bottom_rgb.copy()

    h, w = top_rgb.shape[:2]
    out = bottom_rgb.astype(np.float32).copy()
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    # Diagonal fold line from upper-right corner moving toward lower-left:
    # d = (w - xx) + yy  (0 at top-right, w+h at bottom-left)
    diag_max = float(w + h)
    fold_pos = u * diag_max * 1.15
    d = (w - xx) + yy

    # Keep top_rgb where d > fold_pos
    keep_mask = (d > fold_pos)
    out[keep_mask] = top_rgb[keep_mask].astype(np.float32)

    # Cast shadow on revealed bottom_rgb just behind fold line
    dist_behind = fold_pos - d
    shadow_band = np.exp(-np.maximum(0.0, dist_behind) / max(12.0, min(w, h) * 0.09)) * (~keep_mask)
    out *= (1.0 - 0.42 * shadow_band[:, :, None])

    # Curled paper backflap region (mirror of peeled upper-right triangle across fold line!)
    # Reflection across (w - x) + y = fold_pos:
    # Normal n = (-1/sqrt2, 1/sqrt2), signed dist s = (d - fold_pos)/sqrt2
    # Points with 0 < d - fold_pos < flap_width belong to the turned-back paper corner
    flap_w = min(fold_pos * 0.85, diag_max * 0.42)
    in_flap = (d > fold_pos) & (d < fold_pos + flap_w)
    if np.any(in_flap):
        # Compute mirrored source coordinates to verify inside original image bounds
        diff = (d - fold_pos)
        mx = xx + diff
        my = yy - diff
        valid_flap = in_flap & (mx >= 0) & (mx < w) & (my >= 0) & (my < h)
        if np.any(valid_flap):
            t_fold = np.clip(diff / max(1.0, flap_w), 0.0, 1.0)
            # Warm paper underside with subtle cylindrical specular lighting gradient
            ridge = 1.0 - 0.24 * (1.0 - np.sin(t_fold * math.pi * 0.78))
            paper_col = np.array([232.0, 228.0, 216.0], dtype=np.float32)
            flap_rgb = paper_col[None, None, :] * ridge[:, :, None]
            out[valid_flap] = flap_rgb[valid_flap]

            # Subtle cast shadow of flap edge onto top_rgb
            edge_dist = d - (fold_pos + flap_w)
            flap_sh = (edge_dist > 0) & (mx < w + 20) & (my > -20)
            if np.any(flap_sh):
                sh_val = 0.22 * np.exp(-np.maximum(0.0, edge_dist[flap_sh]) / 9.0)
                out[flap_sh] *= (1.0 - sh_val)[:, None]

    return np.clip(out, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 6. 6-DOF Virtual Camera + Tilt-Shift Optical Shallow DOF + Whip-Pan Blur
# ---------------------------------------------------------------------------
def apply_tilt_shift_dof(img_rgb, dof_sigma=1.0, focus_y=0.50, focus_band=0.64):
    """
    Subtle, photography-accurate optical shallow depth-of-field:
    Keeps the central 64% subject/tag/caption zone 100% RAZOR SHARP,
    applying only gentle edge-margin bokeh when camera has real 3D tilt.
    """
    if dof_sigma <= 0.15:
        return img_rgb
    sigma = min(1.35, float(dof_sigma) * 0.55)
    h, w = img_rgb.shape[:2]
    k = max(3, int(round(sigma * 5.0)) | 1)
    k = min(k, 17)
    blurred = cv2.GaussianBlur(img_rgb, (k, k), sigma)
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    dist = np.abs(yy - focus_y)
    alpha = np.clip((dist - focus_band * 0.5) / 0.24, 0.0, 1.0) ** 1.75
    out = img_rgb.astype(np.float32) * (1.0 - alpha[:, :, None]) + blurred.astype(np.float32) * alpha[:, :, None]
    return np.clip(out, 0, 255).astype(np.uint8)


def apply_micro_sharpen(img_rgb, amount=0.30, sigma=0.85):
    """Restore razor crispness on photos, linen fibers, and Chinese text after perspective warp."""
    blur = cv2.GaussianBlur(img_rgb, (0, 0), sigma)
    sharp = cv2.addWeighted(img_rgb, 1.0 + amount, blur, -amount, 0)
    return sharp


def apply_camera_6dof(world_rgb, out_w, out_h, cam, world_view_w=None, world_view_h=None):
    """
    Project a world desktop canvas through a 6-DOF virtual cinema camera:
      - pan_x, pan_y: target point in world canvas [0..1]
      - zoom: magnification
      - pitch, yaw, roll: 3D perspective angles (degrees)
      - dof, focus_y: Tilt-Shift optical shallow depth of field
      - vel_x, vel_y, blur: automatic subtle whip-pan directional motion blur!
    Guarantees ZERO black corners via reflect/replicate margin padding!
    """
    wh, ww = world_rgb.shape[:2]
    vw = world_view_w or out_w
    vh = world_view_h or out_h

    zoom = max(0.35, float(cam.get("zoom", 1.0)))
    pan_x = float(cam.get("pan_x", 0.5)) * ww
    pan_y = float(cam.get("pan_y", 0.5)) * wh
    pitch = float(cam.get("pitch", 0.0))
    yaw = float(cam.get("yaw", 0.0))
    roll = float(cam.get("roll", 0.0))
    dof = float(cam.get("dof", 0.0))
    focus_y = float(cam.get("focus_y", 0.50))

    # Build TRUE target-locked 3D gimbal homography (world plane tilted around focus point (pan_x, pan_y)!)
    # Guarantees screen center (out_w/2, out_h/2) ALWAYS locks precisely on (pan_x, pan_y) for ANY pitch/yaw/roll!
    f = max(out_w, out_h) * 2.15
    rx = math.radians(pitch)
    ry = math.radians(yaw)
    rz = math.radians(roll)

    Rx = np.array([[1, 0, 0], [0, math.cos(rx), -math.sin(rx)], [0, math.sin(rx), math.cos(rx)]], dtype=np.float64)
    Ry = np.array([[math.cos(ry), 0, math.sin(ry)], [0, 1, 0], [-math.sin(ry), 0, math.cos(ry)]], dtype=np.float64)
    Rz = np.array([[math.cos(rz), -math.sin(rz), 0], [math.sin(rz), math.cos(rz), 0], [0, 0, 1]], dtype=np.float64)
    R = Rz @ Ry @ Rx

    # World rectangle half-extents matching output frame at zoom
    hw = (vw * 0.5) / zoom
    hh = (vh * 0.5) / zoom
    src_pts = np.array([
        [pan_x - hw, pan_y - hh],
        [pan_x + hw, pan_y - hh],
        [pan_x + hw, pan_y + hh],
        [pan_x - hw, pan_y + hh],
    ], dtype=np.float32)

    # Project the 4 world rectangle corners through the 3D gimbal onto output screen
    scale_x = out_w / max(1.0, vw / zoom)
    scale_y = out_h / max(1.0, vh / zoom)
    dst_pts = []
    for wx_p, wy_p in src_pts:
        # Local screen-scaled coordinates on z=0 plane centered at pivot (0, 0)
        lx = (wx_p - pan_x) * scale_x
        ly = (wy_p - pan_y) * scale_y
        v_cam = R @ np.array([lx, ly, 0.0], dtype=np.float64)
        z = f + v_cam[2]
        ox = out_w * 0.5 + v_cam[0] * (f / max(120.0, z))
        oy = out_h * 0.5 + v_cam[1] * (f / max(120.0, z))
        dst_pts.append([ox, oy])
    dst_pts = np.array(dst_pts, dtype=np.float32)

    H_mat = cv2.getPerspectiveTransform(src_pts, dst_pts)
    view = cv2.warpPerspective(
        world_rgb, H_mat, (out_w, out_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REFLECT_101,
    )

    # Automatic subtle velocity-coupled whip-pan directional motion blur
    vx_px = float(cam.get("vel_x", 0.0)) * ww / 30.0
    vy_px = float(cam.get("vel_y", 0.0)) * wh / 30.0
    speed = math.hypot(vx_px, vy_px)
    explicit_blur = float(cam.get("blur", 0.0))
    blur_len = int(round(max(explicit_blur, (speed - 14.0) * 0.28)))
    if blur_len >= 3:
        blur_len = min(19, blur_len | 1)
        ang = math.atan2(vy_px, vx_px) if speed > 1.0 else 0.0
        ker = np.zeros((blur_len, blur_len), dtype=np.float32)
        half = blur_len // 2
        for i in range(blur_len):
            d = i - half
            kx = int(round(half + d * math.cos(ang)))
            ky = int(round(half + d * math.sin(ang)))
            if 0 <= kx < blur_len and 0 <= ky < blur_len:
                ker[ky, kx] = 1.0
        if ker.sum() > 0:
            ker /= ker.sum()
            view = cv2.filter2D(view, -1, ker, borderType=cv2.BORDER_REFLECT_101)

    if dof > 0.15 and abs(pitch) >= 5.0:
        view = apply_tilt_shift_dof(view, dof_sigma=dof, focus_y=focus_y)

    # Restore micro-contrast crispness lost during homography perspective resampling
    if blur_len < 3:
        view = apply_micro_sharpen(view, amount=0.28, sigma=0.85)

    return view
