"""
wireframe_shaders.py
--------------------
「用线框表达动画」v2 双材质万物通用着色器引擎。

将原片（clip 44）蒸馏为两套可施加于**宇宙中任意矢量/SVG形状**的材质着色器 + 关系舞台语法：
  1. Material A (`draw_material_a_hero`):
     2.5D -16.6° 发光半透明玻璃线框体
     - 通过高分辨率掩膜沿 W_back=(-0.508,-0.862) 扫描挤出，对任意凹形/曲线/多孔/SVG路径 100% 精确无漏洞！
     - 支持 4 种填充模式：vertical(液面百分比) / horizontal(横向占比) / solid(纯发光概念体,无滑块) / wire_only(纯白透视线框)
     - 精确提取液面切线 3D 高亮顶盖 (Meniscus Cap) + 严格裁切的 +25° 内部玻璃斜纹 + 双层加法高斯泛光
     - 顺时针 trim-path 描边生长 + 配件轮廓（苹果叶/水管/尾翼）+ 细节结构线（果梗/经纬线/芯片引脚）
  2. Material B (`draw_material_b_object`):
     建筑钢笔排线暗灰线框体
     - 对任意物体自动生成：地面右下椭圆排线投影 + 不透明炭灰遮挡底 + 自动左上光源右侧月牙排线暗部 (-66°) + 锐利纯白描边
     - 支持深度分层子部件（如 10 颗重叠葡萄各自带月牙排线阴影！）、实时自转（齿轮/飞船）、可选 2 笔画微表情
  3. Stage & Relation Primitives:
     - 舞台：ellipse(单环) / concentric(同心轨道环) / venn(双交叉维恩环) / flow_grid(水平流转基线) / none
     - 连线：直线或贝塞尔弧线，支持实线/虚线、trim-path 生长、箭头与流动发光脉冲光点！
  4. 背景严格遵守《原子化技能正式成片硬规则》：
     - 默认 `solid_matte`：单一纯色哑光炭灰 #1c1e20 + 真实非渐变微噪点纹理（零 linear/radial/conic 渐变！）
"""

import math
import os
from functools import lru_cache
from typing import Any, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from shape_grammar import PartOverlay, ShapeSpec, StrokePath, rotate_pts

# =============================================================================
# 1. 原片实测几何基向量
# =============================================================================
THETA_U_DEG = -16.6
THETA_U_RAD = math.radians(THETA_U_DEG)
UX, UY = math.cos(THETA_U_RAD), math.sin(THETA_U_RAD)  # (+0.9583, -0.2857)

THETA_W_DEG = 59.5
THETA_W_RAD = math.radians(THETA_W_DEG)
WX_FRONT, WY_FRONT = math.cos(THETA_W_RAD), math.sin(THETA_W_RAD)
WX_BACK, WY_BACK = -WX_FRONT, -WY_FRONT                # (-0.5075, -0.8616)

ELLIPSE_RATIO = 0.615
GLASS_HATCH_DEG = 25.0

# 字体自动探测（优先使用实验室字体包与系统无衬线粗体）
_FONT_BOLD = [
    str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '工具包/字体/NotoSansSC-Bold.ttf'),
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\NotoSansSC-VF.ttf",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\arialbd.ttf",
]
_FONT_REG = [
    str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '工具包/字体/NotoSansSC-Regular.ttf'),
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\NotoSansSC-VF.ttf",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\arial.ttf",
]
_FONT_NUM = [
    r"C:\Windows\Fonts\arialbd.ttf",
    r"C:\Windows\Fonts\segoeuib.ttf",
    r"C:\Windows\Fonts\msyhbd.ttc",
]


def _pick_font(cands: Sequence[str]) -> str:
    for p in cands:
        if os.path.exists(p):
            return p
    return ""


FONT_BOLD_PATH = _pick_font(_FONT_BOLD)
FONT_REG_PATH = _pick_font(_FONT_REG)
FONT_NUM_PATH = _pick_font(_FONT_NUM)


@lru_cache(maxsize=128)
def get_font(size: int, kind: str = "bold") -> ImageFont.FreeTypeFont:
    size = max(8, int(round(size)))
    path = {"bold": FONT_BOLD_PATH, "reg": FONT_REG_PATH, "num": FONT_NUM_PATH}.get(kind, FONT_BOLD_PATH)
    return ImageFont.truetype(path, size) if path else ImageFont.load_default()


# =============================================================================
# 2. 单色焦点色板库（RGB 0..255）
# =============================================================================
PALETTES: Dict[str, Dict[str, Tuple[int, int, int]]] = {
    "emerald": {
        "fill_bot": (26, 134, 88),
        "fill_top": (40, 166, 112),
        "edge": (76, 240, 170),
        "edge_back": (50, 178, 126),
        "meniscus": (124, 248, 198),
        "meniscus_hi": (184, 255, 226),
        "hatch": (205, 255, 232),
        "glow": (48, 212, 146),
    },
    "ice_blue": {
        "fill_bot": (22, 96, 144),
        "fill_top": (36, 132, 188),
        "edge": (86, 218, 255),
        "edge_back": (50, 158, 202),
        "meniscus": (146, 234, 255),
        "meniscus_hi": (206, 247, 255),
        "hatch": (214, 246, 255),
        "glow": (48, 188, 240),
    },
    "amber_gold": {
        "fill_bot": (146, 94, 22),
        "fill_top": (188, 126, 34),
        "edge": (255, 200, 82),
        "edge_back": (204, 148, 52),
        "meniscus": (255, 224, 138),
        "meniscus_hi": (255, 242, 196),
        "hatch": (255, 240, 196),
        "glow": (236, 166, 50),
    },
    # 次主角低饱和银灰蓝（双主角并列时保持“主强调色唯一焦点”克制感）
    "steel_slate": {
        "fill_bot": (58, 74, 88),
        "fill_top": (78, 98, 116),
        "edge": (176, 206, 228),
        "edge_back": (118, 142, 162),
        "meniscus": (208, 228, 242),
        "meniscus_hi": (236, 246, 252),
        "hatch": (226, 238, 248),
        "glow": (128, 168, 198),
    },
    "coral_red": {
        "fill_bot": (146, 40, 50),
        "fill_top": (186, 56, 68),
        "edge": (255, 108, 122),
        "edge_back": (198, 76, 88),
        "meniscus": (255, 162, 172),
        "meniscus_hi": (210, 210, 216),
        "hatch": (255, 216, 220),
        "glow": (230, 72, 90),
    },
    "nebula_purple": {
        "fill_bot": (80, 56, 152),
        "fill_top": (110, 80, 192),
        "edge": (172, 142, 255),
        "edge_back": (126, 100, 204),
        "meniscus": (206, 188, 255),
        "meniscus_hi": (232, 222, 255),
        "hatch": (232, 224, 255),
        "glow": (136, 102, 236),
    },
}


def resolve_palette(spec: Any) -> Dict[str, Tuple[int, int, int]]:
    if isinstance(spec, str):
        return PALETTES.get(spec, PALETTES["emerald"])
    if isinstance(spec, dict):
        base = dict(PALETTES.get(spec.get("base", "emerald"), PALETTES["emerald"]))
        for k, v in spec.items():
            if k != "base" and isinstance(v, (list, tuple)) and len(v) == 3:
                base[k] = (int(v[0]), int(v[1]), int(v[2]))
        return base
    return PALETTES["emerald"]


# =============================================================================
# 3. 2.5D 相机（原生支持 16:9 横屏 & 9:16 竖屏）
# =============================================================================
class Camera25D:
    def __init__(self, width: int, height: int, cam_x: float = 0.0, cam_y: float = 0.0, zoom: float = 1.0):
        self.w = width
        self.h = height
        self.is_portrait = height > width
        # 横屏以 1280 宽为基准；竖屏以 720 宽为基准自动适配
        self.scale = (width / 720.0) if self.is_portrait else (width / 1280.0)
        self.cam_x = cam_x
        self.cam_y = cam_y
        self.zoom = zoom
        self.px_per_unit = zoom * self.scale
        self.ox = width * 0.5
        self.oy = height * 0.5

    def to_screen(self, wx: float, wy: float) -> Tuple[float, float]:
        return (
            self.ox + (wx - self.cam_x) * self.px_per_unit,
            self.oy + (wy - self.cam_y) * self.px_per_unit,
        )

    def to_screen_arr(self, w_pts: np.ndarray) -> np.ndarray:
        out = np.empty_like(w_pts, dtype=np.float32)
        out[:, 0] = self.ox + (w_pts[:, 0] - self.cam_x) * self.px_per_unit
        out[:, 1] = self.oy + (w_pts[:, 1] - self.cam_y) * self.px_per_unit
        return out

    def hero_norm_to_world(
        self,
        pts_norm: np.ndarray,
        center_wx: float,
        center_wy: float,
        half_w: float,
        half_h: float,
        depth_offset: float = 0.0,
        slanted_25d: bool = True,
    ) -> np.ndarray:
        """
        将归一化 ShapeSpec 点 (x∈[-1,1], y∈[-1,1] Y向上) 投影到世界坐标。
        slanted_25d=True 时沿原片实测 U=-16.6° 倾斜、V=严格竖直、W_back=(-0.508,-0.862) 挤出。
        """
        u = pts_norm[:, 0] * half_w
        v = -pts_norm[:, 1] * half_h
        if slanted_25d:
            wx = center_wx + u * UX + depth_offset * WX_BACK
            wy = center_wy + u * UY + v + depth_offset * WY_BACK
        else:
            wx = center_wx + u + depth_offset * WX_BACK
            wy = center_wy + v + depth_offset * WY_BACK
        return np.stack([wx, wy], axis=-1).astype(np.float32)


# =============================================================================
# 4. 非渐变哑光纯色背景（严格符合《原子化技能正式成片硬规则》！）
# =============================================================================
@lru_cache(maxsize=8)
def build_background(
    w: int,
    h: int,
    bg_mode: str = "solid_matte",
    base_rgb: Tuple[int, int, int] = (28, 30, 32),
    show_dot_grid: bool = True,
) -> np.ndarray:
    """
    - `solid_matte`（正式成片唯一默认）：
      单一纯色哑光炭灰（默认 #1c1e20）+ 真实非渐变细微胶片纸纹噪点 + 可选极淡等距微点阵。
      绝对不含 linear/radial/conic 渐变与大面积模糊色团！
    - `studio_falloff`（仅限原片逐帧对照研究，禁止用于正式成片）
    """
    rng = np.random.default_rng(442026)
    grain = rng.normal(0.0, 1.35, size=(h, w)).astype(np.float32)

    if bg_mode == "solid_matte":
        r = np.clip(float(base_rgb[0]) + grain, 0.0, 255.0)
        g = np.clip(float(base_rgb[1]) + grain, 0.0, 255.0)
        b = np.clip(float(base_rgb[2]) + grain, 0.0, 255.0)
        out = np.stack([r, g, b], axis=-1).astype(np.float32)
        if show_dot_grid:
            # 极低透明离散技术点阵（非渐变，赋予建筑图纸真实肌理）
            step = max(28, int(round(w / 40.0)))
            dot_r = max(1, int(round(w / 1440.0)))
            ys = np.arange(step // 2, h, step)
            xs = np.arange(step // 2, w, step)
            for y in ys:
                y1, y2 = max(0, y - dot_r + 1), min(h, y + dot_r)
                for x in xs:
                    x1, x2 = max(0, x - dot_r + 1), min(w, x + dot_r)
                    out[y1:y2, x1:x2] += 7.5
            np.clip(out, 0.0, 255.0, out=out)
        return out

    # 仅供原片对照研究使用
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    nx, ny = xx / max(w, 1), yy / max(h, 1)
    dx, dy = (nx - 0.57) / 0.62, (ny - 0.58) / 0.76
    lum = 19.0 + 27.5 * np.exp(-0.85 * (dx * dx + dy * dy))
    sh = np.exp(-((((nx - 0.02) * 0.90 + (ny - 0.48) * (-0.43)) + 0.03) / 0.115) ** 2)
    lum = lum * (1.0 - 0.65 * sh) + 9.0 * (0.65 * sh)
    return np.stack([np.clip(lum + grain * 0.7, 6, 72)] * 3, axis=-1).astype(np.float32)


# =============================================================================
# 5. 高性能局部混合 & 排线工具
# =============================================================================
def alpha_blend_patch(dst: np.ndarray, src_rgba: np.ndarray, x0: int, y0: int, opacity: float = 1.0) -> None:
    if opacity <= 0.002:
        return
    H, W = dst.shape[:2]
    ph, pw = src_rgba.shape[:2]
    dx1, dy1 = max(0, x0), max(0, y0)
    dx2, dy2 = min(W, x0 + pw), min(H, y0 + ph)
    if dx2 <= dx1 or dy2 <= dy1:
        return
    sx1, sy1 = dx1 - x0, dy1 - y0
    patch = src_rgba[sy1:sy1 + (dy2 - dy1), sx1:sx1 + (dx2 - dx1)]
    a = (patch[:, :, 3:4].astype(np.float32) / 255.0) * float(opacity)
    roi = dst[dy1:dy2, dx1:dx2]
    dst[dy1:dy2, dx1:dx2] = roi * (1.0 - a) + patch[:, :, :3].astype(np.float32) * a


def blend_mask(dst_roi: np.ndarray, mask_u8: np.ndarray, color_rgb: Tuple[int, int, int], alpha: float) -> None:
    if alpha <= 0.002 or dst_roi.size == 0:
        return
    m = (mask_u8.astype(np.float32) / 255.0) * float(alpha)
    m3 = m[:, :, None]
    col = np.array(color_rgb, dtype=np.float32)[None, None, :]
    dst_roi[:] = dst_roi * (1.0 - m3) + col * m3


def draw_hatched_mask(h: int, w: int, clip_mask: np.ndarray, angle_deg: float, spacing: float, thickness: int = 1, phase_ox: float = 0.0, phase_oy: float = 0.0) -> np.ndarray:
    """在局部 bbox 内生成世界相位锁定的平行斜线（相机移动不闪烁！）并与 clip_mask 严格相交。"""
    buf = np.zeros((h, w), dtype=np.uint8)
    rad = math.radians(angle_deg)
    dx, dy = math.cos(rad), math.sin(rad)
    nx, ny = -dy, dx
    corners = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float64)
    projs = corners @ np.array([nx, ny])
    spacing = max(2.2, float(spacing))
    phase = (phase_ox * nx + phase_oy * ny) % spacing
    p_min, p_max = float(projs.min()) - spacing, float(projs.max()) + spacing
    diag = math.hypot(w, h) + 20.0
    p = math.floor((p_min + phase) / spacing) * spacing - phase
    while p <= p_max:
        cx, cy = p * nx, p * ny
        cv2.line(
            buf,
            (int(round(cx - dx * diag)), int(round(cy - dy * diag))),
            (int(round(cx + dx * diag)), int(round(cy + dy * diag))),
            255, thickness, cv2.LINE_AA,
        )
        p += spacing
    return ((buf.astype(np.uint16) * clip_mask.astype(np.uint16)) // 255).astype(np.uint8)


def trim_polyline(pts: np.ndarray, progress: float, closed: bool = False) -> np.ndarray:
    if progress <= 0.001 or len(pts) < 2:
        return np.zeros((0, 2), dtype=np.float32)
    seq = np.vstack([pts, pts[0:1]]) if closed else pts
    if progress >= 0.999:
        return seq
    diffs = np.diff(seq, axis=0)
    lens = np.hypot(diffs[:, 0], diffs[:, 1])
    total = float(lens.sum())
    if total < 1e-5:
        return seq[:1]
    target = total * progress
    acc = 0.0
    res = [seq[0]]
    for i, sl in enumerate(lens):
        if acc + sl >= target:
            frac = (target - acc) / max(sl, 1e-6)
            res.append(seq[i] + frac * diffs[i])
            break
        res.append(seq[i + 1])
        acc += sl
    return np.array(res, dtype=np.float32)


def draw_polyline_aa(canvas: np.ndarray, pts: np.ndarray, color: Tuple[int, int, int], alpha: float, thickness: int, closed: bool = False) -> None:
    if len(pts) < 2 or alpha <= 0.004:
        return
    H, W = canvas.shape[:2]
    pad = thickness + 4
    x1 = max(0, int(np.floor(pts[:, 0].min())) - pad)
    y1 = max(0, int(np.floor(pts[:, 1].min())) - pad)
    x2 = min(W, int(np.ceil(pts[:, 0].max())) + pad)
    y2 = min(H, int(np.ceil(pts[:, 1].max())) + pad)
    if x2 <= x1 or y2 <= y1:
        return
    m = np.zeros((y2 - y1, x2 - x1), dtype=np.uint8)
    pi = np.round(pts - np.array([x1, y1], dtype=np.float32)).astype(np.int32)
    cv2.polylines(m, [pi], closed, 255, max(1, thickness), cv2.LINE_AA)
    blend_mask(canvas[y1:y2, x1:x2], m, color, alpha)


# =============================================================================
# 6. 多形态地面线框舞台（彻底摆脱单一圆桌！）
# =============================================================================
def _draw_one_ellipse(canvas: np.ndarray, cam: Camera25D, cx_w: float, cy_w: float, rx_w: float, ratio: float, fill_alpha: float, ring_alpha: float, dashed: bool = False, ticks: bool = False) -> None:
    cx, cy = cam.to_screen(cx_w, cy_w)
    rx = rx_w * cam.px_per_unit
    ry = rx * ratio
    H, W = canvas.shape[:2]
    x1, y1 = max(0, int(cx - rx - 8)), max(0, int(cy - ry - 8))
    x2, y2 = min(W, int(cx + rx + 8)), min(H, int(cy + ry + 8))
    if x2 <= x1 or y2 <= y1:
        return
    bw, bh = x2 - x1, y2 - y1
    lcx, lcy = int(round(cx - x1)), int(round(cy - y1))
    irx, iry = max(1, int(round(rx))), max(1, int(round(ry)))

    if fill_alpha > 0.004:
        mf = np.zeros((bh, bw), dtype=np.uint8)
        cv2.ellipse(mf, (lcx, lcy), (irx, iry), 0.0, 0.0, 360.0, 255, -1, cv2.LINE_AA)
        blend_mask(canvas[y1:y2, x1:x2], mf, (40, 43, 46), fill_alpha)

    st = max(1, int(round(1.35 * cam.scale)))
    me = np.zeros((bh, bw), dtype=np.uint8)
    if dashed:
        for deg in range(0, 360, 12):
            cv2.ellipse(me, (lcx, lcy), (irx, iry), 0.0, deg, deg + 6.5, 255, st, cv2.LINE_AA)
    else:
        cv2.ellipse(me, (lcx, lcy), (irx, iry), 0.0, 0.0, 360.0, 255, st, cv2.LINE_AA)
    blend_mask(canvas[y1:y2, x1:x2], me, (236, 240, 244), ring_alpha)

    if ticks:
        mt = np.zeros((bh, bw), dtype=np.uint8)
        for deg in range(0, 360, 30):
            rad = math.radians(deg)
            p1 = (int(round(lcx + math.cos(rad) * irx * 0.962)), int(round(lcy + math.sin(rad) * iry * 0.962)))
            p2 = (int(round(lcx + math.cos(rad) * irx)), int(round(lcy + math.sin(rad) * iry)))
            cv2.line(mt, p1, p2, 255, max(1, int(round(cam.scale))), cv2.LINE_AA)
        blend_mask(canvas[y1:y2, x1:x2], mt, (218, 224, 228), ring_alpha * 0.55)


def draw_stage_field(canvas: np.ndarray, cam: Camera25D, stage: Dict[str, Any]) -> None:
    """
    支持 5 种空间舞台：
      - `ellipse`    : 单椭圆舞台（环绕关系/对比盘）
      - `concentric` : 多层同心轨道环（生态层级/航天轨道/核心-外围）
      - `venn`       : 双交叉椭圆环（双主角交集/对比关系）
      - `flow_grid`  : 极简双层水平工程基座框（因果流转/双主角硬件对比，无圆环！）
      - `none`       : 纯粹哑光暗底影棚
    """
    kind = str(stage.get("type", "ellipse")).lower()
    if kind == "none":
        return
    rx = float(stage.get("rx", 435.0))
    cy = float(stage.get("cy", 18.0))
    ratio = float(stage.get("ratio", ELLIPSE_RATIO))
    ra = float(stage.get("ring_alpha", 0.22))
    fa = float(stage.get("fill_alpha", 0.26))
    ticks = bool(stage.get("show_ticks", False))

    if kind == "ellipse":
        _draw_one_ellipse(canvas, cam, 0.0, cy, rx, ratio, fa, ra, dashed=False, ticks=ticks)
    elif kind == "concentric":
        rings = stage.get("rings", [
            {"rx": rx * 0.64, "fill_alpha": 0.22, "ring_alpha": ra * 1.15, "dashed": False, "ticks": False},
            {"rx": rx * 1.00, "fill_alpha": 0.14, "ring_alpha": ra * 0.90, "dashed": True, "ticks": True},
        ])
        for rg in sorted(rings, key=lambda x: -float(x["rx"])):
            _draw_one_ellipse(
                canvas, cam, 0.0, cy, float(rg["rx"]), ratio,
                float(rg.get("fill_alpha", 0.14)),
                float(rg.get("ring_alpha", ra)),
                dashed=bool(rg.get("dashed", False)),
                ticks=bool(rg.get("ticks", False)),
            )
    elif kind == "venn":
        sep = float(stage.get("sep", rx * 0.48))
        r_each = float(stage.get("r_each", rx * 0.64))
        _draw_one_ellipse(canvas, cam, -sep, cy, r_each, ratio, fa * 0.72, ra, ticks=ticks)
        _draw_one_ellipse(canvas, cam, +sep, cy, r_each, ratio, fa * 0.72, ra, ticks=ticks)
    elif kind == "flow_grid":
        # 2.5D 倾斜建筑工程底座线框板（沿 -16.6° 轻斜，非圆桌！）
        hw = float(stage.get("hw", 470.0))
        hd = float(stage.get("hd", 165.0))
        quad_w = np.array([
            (-hw * UX - hd * WX_BACK, cy - hw * UY - hd * WY_BACK),
            (+hw * UX - hd * WX_BACK, cy + hw * UY - hd * WY_BACK),
            (+hw * UX + hd * WX_BACK, cy + hw * UY + hd * WY_BACK),
            (-hw * UX + hd * WX_BACK, cy - hw * UY + hd * WY_BACK),
        ], dtype=np.float32)
        qs = cam.to_screen_arr(quad_w)
        H, W = canvas.shape[:2]
        x1, y1 = max(0, int(qs[:, 0].min()) - 6), max(0, int(qs[:, 1].min()) - 6)
        x2, y2 = min(W, int(qs[:, 0].max()) + 6), min(H, int(qs[:, 1].max()) + 6)
        if x2 > x1 and y2 > y1:
            lq = np.round(qs - np.array([x1, y1], dtype=np.float32)).astype(np.int32)
            mf = np.zeros((y2 - y1, x2 - x1), dtype=np.uint8)
            cv2.fillPoly(mf, [lq], 255, cv2.LINE_AA)
            blend_mask(canvas[y1:y2, x1:x2], mf, (38, 41, 44), fa)
            me = np.zeros((y2 - y1, x2 - x1), dtype=np.uint8)
            cv2.polylines(me, [lq], True, 255, max(1, int(round(1.3 * cam.scale))), cv2.LINE_AA)
            # 极淡中轴参考线
            mid_l = ((lq[0] + lq[3]) * 0.5).astype(int)
            mid_r = ((lq[1] + lq[2]) * 0.5).astype(int)
            cv2.line(me, tuple(mid_l), tuple(mid_r), 140, max(1, int(round(1.0 * cam.scale))), cv2.LINE_AA)
            blend_mask(canvas[y1:y2, x1:x2], me, (232, 236, 240), ra)


# =============================================================================
# 7. 关系连线与流动发光脉冲光点（因果 / 成分 / 对比 / 通信）
# =============================================================================
def draw_connection(
    canvas: np.ndarray,
    glow_buf: np.ndarray,
    cam: Camera25D,
    p0_w: Tuple[float, float],
    p1_w: Tuple[float, float],
    color_rgb: Tuple[int, int, int],
    opacity: float = 0.72,
    trim_progress: float = 1.0,
    arc_lift: float = 0.0,
    dashed: bool = True,
    pulse_phase: Optional[float] = None,
    pulse_count: int = 1,
    arrow: bool = False,
) -> None:
    if opacity <= 0.005 or trim_progress <= 0.01:
        return
    p0 = np.array(p0_w, dtype=np.float32)
    p1 = np.array(p1_w, dtype=np.float32)
    mid = (p0 + p1) * 0.5 + np.array([0.0, -arc_lift], dtype=np.float32)
    ts = np.linspace(0.0, 1.0, 48, dtype=np.float32)[:, None]
    curve_w = ((1 - ts) ** 2) * p0 + 2 * (1 - ts) * ts * mid + (ts ** 2) * p1
    curve_s = cam.to_screen_arr(curve_w)
    trimmed = trim_polyline(curve_s, trim_progress, closed=False)
    if len(trimmed) < 2:
        return

    st = max(1, int(round(1.55 * cam.scale)))
    if dashed:
        # 均匀虚线段
        diffs = np.diff(trimmed, axis=0)
        cum = np.concatenate([[0.0], np.cumsum(np.hypot(diffs[:, 0], diffs[:, 1]))])
        dash_len = 10.0 * cam.scale
        gap_len = 7.0 * cam.scale
        period = dash_len + gap_len
        cur = 0.0
        total = float(cum[-1])
        while cur < total:
            a, b = cur, min(total, cur + dash_len)
            pa = np.array([np.interp(a, cum, trimmed[:, 0]), np.interp(a, cum, trimmed[:, 1])], dtype=np.float32)
            pb = np.array([np.interp(b, cum, trimmed[:, 0]), np.interp(b, cum, trimmed[:, 1])], dtype=np.float32)
            draw_polyline_aa(canvas, np.vstack([pa, pb]), color_rgb, opacity * 0.72, st, False)
            cur += period
    else:
        draw_polyline_aa(canvas, trimmed, color_rgb, opacity * 0.76, st, False)

    # 末端极简小箭头
    if arrow and trim_progress > 0.85 and len(trimmed) >= 3:
        tip = trimmed[-1]
        d = tip - trimmed[-3]
        ln = float(np.linalg.norm(d))
        if ln > 1e-4:
            u = d / ln
            n = np.array([-u[1], u[0]], dtype=np.float32)
            al = 8.5 * cam.scale
            aw = 4.6 * cam.scale
            head = np.vstack([tip - u * al + n * aw, tip, tip - u * al - n * aw])
            draw_polyline_aa(canvas, head, color_rgb, opacity * 0.90, max(1, int(round(1.7 * cam.scale))), False)

    # 流动发光脉冲光点
    if pulse_phase is not None and trim_progress > 0.4:
        H, W = canvas.shape[:2]
        gh, gw = glow_buf.shape[:2]
        gx_s, gy_s = gw / float(W), gh / float(H)
        for k in range(max(1, pulse_count)):
            u = (pulse_phase + k / float(max(1, pulse_count))) % 1.0
            if u > trim_progress:
                continue
            pt = ((1 - u) ** 2) * p0 + 2 * (1 - u) * u * mid + (u ** 2) * p1
            sx, sy = cam.to_screen(float(pt[0]), float(pt[1]))
            pr = max(2, int(round(3.8 * cam.scale)))
            ix, iy = int(round(sx)), int(round(sy))
            x1, y1 = max(0, ix - pr - 2), max(0, iy - pr - 2)
            x2, y2 = min(W, ix + pr + 3), min(H, iy + pr + 3)
            if x2 > x1 and y2 > y1:
                md = np.zeros((y2 - y1, x2 - x1), dtype=np.uint8)
                cv2.circle(md, (ix - x1, iy - y1), pr, 255, -1, cv2.LINE_AA)
                blend_mask(canvas[y1:y2, x1:x2], md, (245, 252, 250), opacity * 0.95)
            gix, giy = int(round(sx * gx_s)), int(round(sy * gy_s))
            gpr = max(2, int(round(5.0 * cam.scale * gx_s)))
            if gpr < gix < gw - gpr and gpr < giy < gh - gpr:
                mg = np.zeros((gpr * 2 + 1, gpr * 2 + 1), dtype=np.uint8)
                cv2.circle(mg, (gpr, gpr), gpr, 255, -1, cv2.LINE_AA)
                gc = np.array(color_rgb, dtype=np.float32) * (1.25 * opacity)
                glow_buf[giy - gpr:giy + gpr + 1, gix - gpr:gix + gpr + 1] += (mg[:, :, None].astype(np.float32) / 255.0) * gc[None, None, :]


# =============================================================================
# 8. 水平斜纹滑动切面（仅在有比例/含水量/阈值对比时出现！）
# =============================================================================
def draw_caliper_plane(
    canvas: np.ndarray,
    cam: Camera25D,
    center_wx: float,
    center_wy: float,
    half_w: float,
    cut_y_world_offset: float,
    depth_slab: float,
    opacity: float = 1.0,
    half: str = "back",
    wing_ext: float = 0.42,
    depth_back: float = 52.0,
    depth_front: float = 24.0,
) -> None:
    if opacity <= 0.005:
        return
    u_l = -(1.0 + wing_ext) * half_w
    u_r = +(1.0 + wing_ext) * half_w
    d_a, d_b = (0.0, depth_slab + depth_back) if half == "back" else (-depth_front, 0.0)
    cy = center_wy + cut_y_world_offset

    w_quad = np.array([
        (center_wx + u_l * UX + d_a * WX_BACK, cy + u_l * UY + d_a * WY_BACK),
        (center_wx + u_r * UX + d_a * WX_BACK, cy + u_r * UY + d_a * WY_BACK),
        (center_wx + u_r * UX + d_b * WX_BACK, cy + u_r * UY + d_b * WY_BACK),
        (center_wx + u_l * UX + d_b * WX_BACK, cy + u_l * UY + d_b * WY_BACK),
    ], dtype=np.float32)
    sq = cam.to_screen_arr(w_quad)
    H, W = canvas.shape[:2]
    x1, y1 = max(0, int(np.floor(sq[:, 0].min())) - 4), max(0, int(np.floor(sq[:, 1].min())) - 4)
    x2, y2 = min(W, int(np.ceil(sq[:, 0].max())) + 4), min(H, int(np.ceil(sq[:, 1].max())) + 4)
    if x2 <= x1 or y2 <= y1:
        return
    bw, bh = x2 - x1, y2 - y1
    lq = np.round(sq - np.array([x1, y1], dtype=np.float32)).astype(np.int32)
    mp = np.zeros((bh, bw), dtype=np.uint8)
    cv2.fillPoly(mp, [lq], 255, cv2.LINE_AA)
    blend_mask(canvas[y1:y2, x1:x2], mp, (170, 176, 182), 0.055 * opacity)

    spacing = max(3.0, 5.2 * cam.px_per_unit)
    hm = draw_hatched_mask(bh, bw, mp, THETA_U_DEG + 0.8, spacing, max(1, int(round(0.9 * cam.scale))), x1, y1)
    blend_mask(canvas[y1:y2, x1:x2], hm, (226, 232, 236), 0.14 * opacity)

    me = np.zeros((bh, bw), dtype=np.uint8)
    st = max(1, int(round(1.15 * cam.scale)))
    if half == "back":
        cv2.line(me, tuple(lq[1]), tuple(lq[2]), 255, st, cv2.LINE_AA)
        cv2.line(me, tuple(lq[2]), tuple(lq[3]), 255, st, cv2.LINE_AA)
        cv2.line(me, tuple(lq[3]), tuple(lq[0]), 255, st, cv2.LINE_AA)
    else:
        cv2.line(me, tuple(lq[0]), tuple(lq[1]), 255, st, cv2.LINE_AA)
        cv2.line(me, tuple(lq[1]), tuple(lq[2]), 255, st, cv2.LINE_AA)
        cv2.line(me, tuple(lq[3]), tuple(lq[0]), 255, st, cv2.LINE_AA)
    blend_mask(canvas[y1:y2, x1:x2], me, (232, 236, 240), 0.34 * opacity)


# =============================================================================
# 9. 斜轴错切主读数文字（支持数字 / 百分比 / 概念短词 / 隐藏）
# =============================================================================
def draw_warped_readout(
    canvas: np.ndarray,
    cam: Camera25D,
    text: str,
    scx: float,
    scy: float,
    ref_px_w: float,
    max_px_h: float,
    opacity: float = 1.0,
    sub_label: str = "",
    font_scale: float = 1.0,
    slanted_25d: bool = True,
) -> Tuple[float, float, float, float]:
    if opacity <= 0.005 or not text:
        return []
    base_fs = ref_px_w * 0.24 * font_scale
    if len(text) >= 4:
        base_fs *= 0.86
    if len(text) >= 5:
        base_fs *= 0.78
    base_fs = min(base_fs, max(16.0, max_px_h * 0.56))
    fs = max(12, int(round(base_fs)))

    has_cjk = any("\u4e00" <= ch <= "\u9fff" for ch in text)
    f_main = get_font(fs, "bold" if has_cjk else "num")
    dummy = Image.new("RGBA", (8, 8), (0, 0, 0, 0))
    dd = ImageDraw.Draw(dummy)
    bb = dd.textbbox((0, 0), text, font=f_main)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]

    sub_w = sub_h = 0
    f_sub = None
    if sub_label:
        sfs = max(9, int(round(fs * 0.29)))
        f_sub = get_font(sfs, "bold" if any("\u4e00" <= c <= "\u9fff" for c in sub_label) else "num")
        sbb = dd.textbbox((0, 0), sub_label, font=f_sub)
        sub_w, sub_h = sbb[2] - sbb[0], sbb[3] - sbb[1]

    pad = int(fs * 0.50)
    bw = max(tw, sub_w) + pad * 2
    bh = th + (sub_h + int(fs * 0.20) if sub_label else 0) + pad * 2
    im = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)

    yc = pad
    if sub_label and f_sub is not None:
        sbb = dr.textbbox((0, 0), sub_label, font=f_sub)
        dr.text(((bw - (sbb[2] - sbb[0])) * 0.5 - sbb[0], yc - sbb[1]), sub_label, font=f_sub, fill=(232, 248, 244, 210))
        yc += (sbb[3] - sbb[1]) + int(fs * 0.16)

    tx = (bw - tw) * 0.5 - bb[0]
    ty = yc - bb[1]
    dr.text((tx, ty + max(1, int(fs * 0.04))), text, font=f_main, fill=(8, 18, 16, 105))
    dr.text((tx, ty), text, font=f_main, fill=(248, 251, 250, 255))

    src = np.array(im, dtype=np.uint8)
    if slanted_25d:
        shear_y = UY / UX
        extra_y = int(math.ceil(abs(shear_y) * bw * 0.55)) + 6
        out_w = int(math.ceil(bw * UX)) + 8
        out_h = bh + extra_y * 2
        M = np.array([
            [UX, 0.0, out_w * 0.5 - UX * (bw * 0.5)],
            [UY, 1.0, out_h * 0.5 - UY * (bw * 0.5) - bh * 0.5],
        ], dtype=np.float32)
        warped = cv2.warpAffine(src, M, (out_w, out_h), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    else:
        warped = src
        out_w, out_h = bw, bh

    alpha_blend_patch(canvas, warped, int(round(scx - out_w * 0.5)), int(round(scy - out_h * 0.5)), opacity=opacity)
    # 精确斜轴保护区（支持 -16.6° 倾斜平行四边形与回退 AABB）
    hw_r, hh_r = tw * 0.50, th * 0.56
    if slanted_25d:
        poly = [
            (scx - hw_r * UX, scy - hw_r * UY - hh_r),
            (scx + hw_r * UX, scy + hw_r * UY - hh_r),
            (scx + hw_r * UX, scy + hw_r * UY + hh_r),
            (scx - hw_r * UX, scy - hw_r * UY + hh_r),
        ]
    else:
        poly = [(scx - hw_r, scy - hh_r), (scx + hw_r, scy - hh_r), (scx + hw_r, scy + hh_r), (scx - hw_r, scy + hh_r)]
    return poly


# =============================================================================
# 10. Material A：任意形状 2.5D 发光半透明玻璃线框体着色器！
# =============================================================================
def draw_material_a_hero(
    canvas: np.ndarray,
    glow_buf: np.ndarray,
    cam: Camera25D,
    shape: ShapeSpec,
    palette: Dict[str, Tuple[int, int, int]],
    center_wx: float,
    center_wy: float,
    size_w: float,
    size_h: Optional[float] = None,
    fill_mode: str = "vertical",       # vertical | horizontal | solid | wire_only
    level: float = 0.80,
    trim_progress: float = 1.0,
    fill_opacity: float = 1.0,
    hatch_opacity: float = 0.24,
    caliper_opacity: float = 0.0,
    readout_text: str = "",
    readout_opacity: float = 1.0,
    sub_label: str = "",
    font_scale: float = 1.0,
    depth_ratio: float = 0.058,
    slanted_25d: bool = True,
    jitter_xy: Tuple[float, float] = (0.0, 0.0),
    show_shadow: bool = True,
    label: str = "",
    label_opacity: float = 0.0,
) -> Dict[str, Any]:
    """
    核心突破：基于掩膜扫描挤出 (Mask-Sweep Extrusion)，
    把**苹果 / 地球 / GPU芯片 / 心脏 / 火箭 / 任意 SVG `<path>`**
    全部渲染成与原片电池同源的 2.5D 发光半透明玻璃线框体！
    """
    cwx = center_wx + jitter_xy[0]
    cwy = center_wy + jitter_xy[1]
    hw = size_w * 0.5
    hh = (size_h * 0.5) if size_h is not None else (hw / max(shape.aspect, 0.25))
    depth = size_w * depth_ratio
    lvl = max(0.0, min(1.0, float(level)))
    if fill_mode == "solid":
        lvl = 1.0
    elif fill_mode == "wire_only":
        lvl = 0.0

    y_lo, y_hi = shape.fill_yrange
    cut_y_norm = y_lo + (y_hi - y_lo) * lvl
    cut_y_world_off = -cut_y_norm * hh

    H, W = canvas.shape[:2]
    gh, gw = glow_buf.shape[:2]
    gx_s, gy_s = gw / float(W), gh / float(H)

    # 极柔和地面排线投影（锚定物体不悬浮）
    if show_shadow and trim_progress > 0.25:
        sh_a = min(1.0, (trim_progress - 0.25) / 0.5) * 0.22
        sh_cx, sh_cy = cam.to_screen(cwx + hw * 0.08, cwy + hh * 1.04)
        sh_rx = max(4, int(round(hw * shape.shadow_rx_ratio * cam.px_per_unit)))
        sh_ry = max(2, int(round(sh_rx * 0.24)))
        sx1, sy1 = max(0, int(sh_cx - sh_rx - 4)), max(0, int(sh_cy - sh_ry - 4))
        sx2, sy2 = min(W, int(sh_cx + sh_rx + 4)), min(H, int(sh_cy + sh_ry + 4))
        if sx2 > sx1 and sy2 > sy1:
            ms = np.zeros((sy2 - sy1, sx2 - sx1), dtype=np.uint8)
            cv2.ellipse(ms, (int(sh_cx - sx1), int(sh_cy - sy1)), (sh_rx, sh_ry), THETA_U_DEG * 0.4, 0, 360, 255, -1, cv2.LINE_AA)
            blend_mask(canvas[sy1:sy2, sx1:sx2], ms, (12, 13, 14), sh_a * 1.3)

    # --- L3: 水平切面后翼 ---
    if caliper_opacity > 0.005 and fill_mode == "vertical":
        draw_caliper_plane(canvas, cam, cwx, cwy, hw, cut_y_world_off, depth, opacity=caliper_opacity, half="back")

    # 投影所有主体轮廓（前层 + 后层）
    body_front_s = [cam.to_screen_arr(cam.hero_norm_to_world(lp, cwx, cwy, hw, hh, 0.0, slanted_25d)) for lp in shape.body_loops]
    body_back_s = [cam.to_screen_arr(cam.hero_norm_to_world(lp, cwx, cwy, hw, hh, depth, slanted_25d)) for lp in shape.body_loops]
    acc_front_s = [cam.to_screen_arr(cam.hero_norm_to_world(lp, cwx, cwy, hw, hh, 0.0, slanted_25d)) for lp in shape.accessory_loops]
    acc_back_s = [cam.to_screen_arr(cam.hero_norm_to_world(lp, cwx, cwy, hw, hh, depth, slanted_25d)) for lp in shape.accessory_loops]

    # --- L4: 后层白色外壳线框（trim-path） ---
    if trim_progress > 0.01:
        st_b = max(1, int(round(1.15 * cam.scale)))
        for bp in body_back_s:
            tb = trim_polyline(bp, trim_progress, closed=True)
            draw_polyline_aa(canvas, tb, (205, 212, 218), 0.34 * min(1.0, trim_progress * 1.4), st_b, False)
        if trim_progress > 0.55:
            ap = min(1.0, (trim_progress - 0.55) / 0.45)
            for bp in acc_back_s:
                draw_polyline_aa(canvas, trim_polyline(bp, ap, True), (205, 212, 218), 0.28 * ap, st_b, False)

    # --- L5: 任意凹/曲线形状 2.5D 发光半透明玻璃体 ---
    readout_bbox: Any = []
    fill_center_sx, fill_center_sy = cam.to_screen(cwx, cwy)
    liquid_px_h = hh * 1.4 * cam.px_per_unit

    if body_front_s and fill_opacity > 0.005 and fill_mode != "wire_only" and lvl > 0.01:
        all_p = np.vstack(body_front_s + body_back_s)
        pad = 12
        x1 = max(0, int(np.floor(all_p[:, 0].min())) - pad)
        y1 = max(0, int(np.floor(all_p[:, 1].min())) - pad)
        x2 = min(W, int(np.ceil(all_p[:, 0].max())) + pad)
        y2 = min(H, int(np.ceil(all_p[:, 1].max())) + pad)
        if x2 > x1 and y2 > y1:
            bw, bh = x2 - x1, y2 - y1
            off = np.array([x1, y1], dtype=np.float32)

            m_shell_f = np.zeros((bh, bw), dtype=np.uint8)
            for fp in body_front_s:
                cv2.fillPoly(m_shell_f, [np.round(fp - off).astype(np.int32)], 255, cv2.LINE_AA)

            # 构建精确裁切掩膜（沿 -16.6° 平行倾斜半平面！）
            if fill_mode == "vertical" and lvl < 0.995:
                yy, xx = np.mgrid[0:bh, 0:bw].astype(np.float32)
                gx = xx + x1
                gy = yy + y1
                cut_scx, cut_scy = cam.to_screen(cwx, cwy + cut_y_world_off)
                slope = (UY / UX) if slanted_25d else 0.0
                line_y = cut_scy + (gx - cut_scx) * slope
                # 1px 抗锯齿平滑边界
                clip_f = np.clip((gy - line_y + 0.6) / 1.2, 0.0, 1.0)
                m_fill_f = np.round((m_shell_f.astype(np.float32) * clip_f)).astype(np.uint8)
                # 仅提取位于液面切线处的 2px 细带，用于扫描生成 3D 高亮液面顶盖！
                cut_band = (np.abs(gy - line_y) <= max(1.1, 1.25 * cam.scale)) & (m_shell_f > 110)
                m_cut_line = (cut_band.astype(np.uint8) * 255)
            elif fill_mode == "horizontal" and lvl < 0.995:
                yy, xx = np.mgrid[0:bh, 0:bw].astype(np.float32)
                gx = xx + x1
                cut_x_norm = -1.0 + 2.0 * lvl
                cut_scx, _ = cam.to_screen(cwx + cut_x_norm * hw * (UX if slanted_25d else 1.0), cwy)
                clip_f = np.clip((cut_scx - gx + 0.6) / 1.2, 0.0, 1.0)
                m_fill_f = np.round((m_shell_f.astype(np.float32) * clip_f)).astype(np.uint8)
                m_cut_line = ((np.abs(gx - cut_scx) <= max(1.1, 1.25 * cam.scale)) & (m_shell_f > 110)).astype(np.uint8) * 255
            else:
                m_fill_f = m_shell_f.copy()
                m_cut_line = np.zeros((bh, bw), dtype=np.uint8)

            if m_fill_f.max() > 20:
                # 计算 3D 挤出偏移向量 (dx_px, dy_px)
                p_ref0 = cam.to_screen(cwx, cwy)
                p_ref1 = cam.to_screen(cwx + depth * WX_BACK, cwy + depth * WY_BACK)
                ex_dx = p_ref1[0] - p_ref0[0]
                ex_dy = p_ref1[1] - p_ref0[1]
                steps = max(2, int(math.ceil(math.hypot(ex_dx, ex_dy) * 0.75)))

                # 后层与侧面扫描挤出（对任意凹形如苹果/火焰/齿轮 100% 严丝合缝！）
                m_side = np.zeros((bh, bw), dtype=np.uint8)
                m_men = np.zeros((bh, bw), dtype=np.uint8)
                has_cut = bool(m_cut_line.max() > 0)
                for k in range(1, steps + 1):
                    frac = k / float(steps)
                    M_sh = np.array([[1.0, 0.0, ex_dx * frac], [0.0, 1.0, ex_dy * frac]], dtype=np.float32)
                    shifted = cv2.warpAffine(m_fill_f, M_sh, (bw, bh), flags=cv2.INTER_LINEAR, borderValue=0)
                    np.maximum(m_side, shifted, out=m_side)
                    if has_cut:
                        sc = cv2.warpAffine(m_cut_line, M_sh, (bw, bh), flags=cv2.INTER_LINEAR, borderValue=0)
                        np.maximum(m_men, sc, out=m_men)

                M_back = np.array([[1.0, 0.0, ex_dx], [0.0, 1.0, ex_dy]], dtype=np.float32)
                m_fill_b = cv2.warpAffine(m_fill_f, M_back, (bw, bh), flags=cv2.INTER_LINEAR, borderValue=0)

                # 5a. 后层 + 侧壁薄玻璃厚度
                blend_mask(canvas[y1:y2, x1:x2], m_fill_b, palette["fill_bot"], 0.42 * fill_opacity)
                m_side_rim = np.clip(m_side.astype(np.int16) - m_fill_f.astype(np.int16), 0, 255).astype(np.uint8)
                blend_mask(canvas[y1:y2, x1:x2], m_side_rim, palette["edge_back"], 0.42 * fill_opacity)

                # 5b. 后层发光细边
                b_cnts, _ = cv2.findContours((m_fill_b > 120).astype(np.uint8) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
                m_be = np.zeros((bh, bw), dtype=np.uint8)
                cv2.drawContours(m_be, b_cnts, -1, 255, max(1, int(round(1.25 * cam.scale))), cv2.LINE_AA)
                blend_mask(canvas[y1:y2, x1:x2], m_be, palette["edge_back"], 0.56 * fill_opacity)

                # 5c. 前面玻璃主体（极轻微竖向玻璃明度差：顶透底稳）
                gy_g = np.linspace(0.0, 1.0, bh, dtype=np.float32)[:, None, None]
                c_top = np.array(palette["fill_top"], dtype=np.float32)[None, None, :]
                c_bot = np.array(palette["fill_bot"], dtype=np.float32)[None, None, :]
                af = (m_fill_f[:, :, None].astype(np.float32) / 255.0) * (0.78 * fill_opacity)
                roi = canvas[y1:y2, x1:x2]
                canvas[y1:y2, x1:x2] = roi * (1.0 - af) + (c_top * (1.0 - gy_g) + c_bot * gy_g) * af

                # 5d. 内部 +25° 平行斜纹（严格裁剪在 m_fill_f 内，0px 溢出！）
                if hatch_opacity > 0.005:
                    h_space = max(6.0, size_w * 0.072 * cam.px_per_unit)
                    hm = draw_hatched_mask(bh, bw, m_fill_f, GLASS_HATCH_DEG, h_space, max(1, int(round(1.15 * cam.scale))), x1, y1)
                    blend_mask(canvas[y1:y2, x1:x2], hm, palette["hatch"], hatch_opacity * fill_opacity)

                # 5e. 精确 3D 高亮液面顶盖 (Meniscus Cap)
                if has_cut and m_men.max() > 0:
                    blend_mask(canvas[y1:y2, x1:x2], m_men, palette["meniscus"], 0.90 * fill_opacity)
                    blend_mask(canvas[y1:y2, x1:x2], m_cut_line, palette["meniscus_hi"], 0.96 * fill_opacity)

                # 5f. 前层锐利霓虹描边 + 离屏 Glow Buffer（完全同源坐标，0错位！）
                f_cnts, _ = cv2.findContours((m_fill_f > 115).astype(np.uint8) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
                m_fe = np.zeros((bh, bw), dtype=np.uint8)
                fe_t = max(2, int(round(2.3 * cam.scale)))
                cv2.drawContours(m_fe, f_cnts, -1, 255, fe_t, cv2.LINE_AA)
                blend_mask(canvas[y1:y2, x1:x2], m_fe, palette["edge"], 0.96 * fill_opacity)

                # 写入低分辨率 Glow Buffer
                gx1, gy1 = max(0, int(x1 * gx_s)), max(0, int(y1 * gy_s))
                gx2, gy2 = min(gw, int(math.ceil(x2 * gx_s))), min(gh, int(math.ceil(y2 * gy_s)))
                if gx2 > gx1 and gy2 > gy1:
                    glow_src = np.maximum(m_fe, m_men) if has_cut else m_fe
                    small = cv2.resize(glow_src, (gx2 - gx1, gy2 - gy1), interpolation=cv2.INTER_AREA)
                    gc = np.array(palette["glow"], dtype=np.float32) * (0.95 * fill_opacity)
                    glow_buf[gy1:gy2, gx1:gx2] += (small[:, :, None].astype(np.float32) / 255.0) * gc[None, None, :]

                # 计算液面质心供主读数自动安全居中（杜绝低液面压字！）
                fys, fxs = np.where(m_fill_f > 128)
                if len(fys) > 10:
                    fill_center_sx = float(fxs.mean()) + x1
                    y_min_f, y_max_f = float(fys.min()), float(fys.max())
                    liquid_px_h = max(24.0, y_max_f - y_min_f)
                    # 垂直微偏中下防贴液面线
                    fill_center_sy = x1 * 0.0 + y1 + y_min_f + liquid_px_h * (0.54 if fill_mode == "vertical" and lvl < 0.72 else 0.50)

    # --- L5.5: 配件轮廓（如苹果叶片 / 液冷双水管）半透明淡白玻璃 + 细描边 ---
    if trim_progress > 0.55 and acc_front_s:
        ap = min(1.0, (trim_progress - 0.55) / 0.45)
        for afp in acc_front_s:
            ax1, ay1 = max(0, int(afp[:, 0].min()) - 4), max(0, int(afp[:, 1].min()) - 4)
            ax2, ay2 = min(W, int(afp[:, 0].max()) + 4), min(H, int(afp[:, 1].max()) + 4)
            if ax2 > ax1 and ay2 > ay1:
                ma = np.zeros((ay2 - ay1, ax2 - ax1), dtype=np.uint8)
                cv2.fillPoly(ma, [np.round(afp - np.array([ax1, ay1], dtype=np.float32)).astype(np.int32)], 255, cv2.LINE_AA)
                blend_mask(canvas[ay1:ay2, ax1:ax2], ma, palette["fill_top"], 0.35 * ap * fill_opacity)
                draw_polyline_aa(canvas, trim_polyline(afp, ap, True), (242, 246, 248), 0.90 * ap, max(1, int(round(1.85 * cam.scale))), False)

    # --- L5.8: 内部结构细节线框（如地球经纬线/大陆、苹果果梗/叶脉、GPU 20根金属引脚） ---
    if trim_progress > 0.45 and shape.detail_strokes:
        dp = min(1.0, (trim_progress - 0.45) / 0.55)
        for ds in shape.detail_strokes:
            pts_s = cam.to_screen_arr(cam.hero_norm_to_world(ds.pts, cwx, cwy, hw, hh, 0.0, slanted_25d))
            td = trim_polyline(pts_s, dp, closed=ds.closed)
            th_px = max(1, int(round(1.95 * ds.weight * cam.scale)))
            col = palette["meniscus_hi"] if ds.accent else (238, 244, 246)
            draw_polyline_aa(canvas, td, col, ds.alpha * dp, th_px, False)

    # --- L6: 斜切主读数大字（若为空字符串则纯净展示线框物象！） ---
    if readout_text and readout_opacity > 0.005:
        ro_sx = fill_center_sx + shape.readout_cx * hw * cam.px_per_unit
        readout_bbox = draw_warped_readout(
            canvas, cam, readout_text, ro_sx, fill_center_sy,
            ref_px_w=size_w * cam.px_per_unit,
            max_px_h=liquid_px_h,
            opacity=readout_opacity * (1.0 if fill_mode == "wire_only" else max(fill_opacity, 0.0)),
            sub_label=sub_label,
            font_scale=font_scale,
            slanted_25d=slanted_25d,
        )

    # --- L7a: 前层纯白外壳线框（空壳部分清晰锐利，trim-path 顺时针生长） ---
    if trim_progress > 0.005:
        st_f = max(2, int(round(2.05 * cam.scale)))
        for fp in body_front_s:
            tf = trim_polyline(fp, trim_progress, closed=True)
            if len(tf) < 2:
                continue
            if fill_mode == "vertical" and fill_opacity > 0.25 and lvl > 0.05 and lvl < 0.995:
                # 仅在液面上方保留纯白空壳线框，液面下方让位给霓虹发光边！
                cut_scx, cut_scy = cam.to_screen(cwx, cwy + cut_y_world_off)
                slope = (UY / UX) if slanted_25d else 0.0
                px1, py1 = max(0, int(tf[:, 0].min()) - 6), max(0, int(tf[:, 1].min()) - 6)
                px2, py2 = min(W, int(tf[:, 0].max()) + 6), min(H, int(tf[:, 1].max()) + 6)
                if px2 > px1 and py2 > py1:
                    bw_, bh_ = px2 - px1, py2 - py1
                    mf = np.zeros((bh_, bw_), dtype=np.uint8)
                    cv2.polylines(mf, [np.round(tf - np.array([px1, py1], dtype=np.float32)).astype(np.int32)], False, 255, st_f, cv2.LINE_AA)
                    yy, xx = np.mgrid[0:bh_, 0:bw_].astype(np.float32)
                    above = ((yy + py1) < (cut_scy + ((xx + px1) - cut_scx) * slope - 1.0)).astype(np.uint8)
                    blend_mask(canvas[py1:py2, px1:px2], mf * above, (244, 247, 250), 0.94)
            elif fill_mode == "wire_only" or fill_opacity < 0.35:
                draw_polyline_aa(canvas, tf, (245, 248, 250), 0.95, st_f, False)
            else:
                draw_polyline_aa(canvas, tf, palette["meniscus_hi"], 0.25 * (1.0 - fill_opacity) + 0.16, max(1, st_f - 1), False)

    # --- L7b: 水平切面前翼 ---
    if caliper_opacity > 0.005 and fill_mode == "vertical":
        draw_caliper_plane(canvas, cam, cwx, cwy, hw, cut_y_world_off, depth, opacity=caliper_opacity * 0.62, half="front")

    # 主角下方可选极简名牌
    if label and label_opacity > 0.01:
        fs = max(12, int(round(18.0 * cam.scale * (0.86 + 0.14 * min(cam.zoom, 1.4)))))
        font = get_font(fs, "reg")
        dummy = Image.new("RGBA", (4, 4), (0, 0, 0, 0))
        bb = ImageDraw.Draw(dummy).textbbox((0, 0), label, font=font)
        tw, th = bb[2] - bb[0], bb[3] - bb[1]
        im = Image.new("RGBA", (tw + 8, th + 8), (0, 0, 0, 0))
        ImageDraw.Draw(im).text((4 - bb[0], 4 - bb[1]), label, font=font, fill=(224, 230, 234, 242))
        lx, ly = cam.to_screen(cwx, cwy + hh * 1.18)
        alpha_blend_patch(canvas, np.array(im, dtype=np.uint8), int(round(lx - (tw + 8) * 0.5)), int(round(ly)), opacity=label_opacity)

    top_sx, top_sy = cam.to_screen(cwx, cwy - hh)
    cx_s, cy_s = cam.to_screen(cwx, cwy)
    return {
        "center_x": cx_s, "center_y": cy_s,
        "head_top_x": top_sx, "head_top_y": top_sy,
        "readout_bbox": readout_bbox,
        "wx": cwx, "wy": cwy,
    }


def apply_dual_bloom(canvas: np.ndarray, glow_buf: np.ndarray) -> None:
    if float(glow_buf.max()) < 0.5:
        return
    H, W = canvas.shape[:2]
    g1 = cv2.GaussianBlur(glow_buf, (0, 0), sigmaX=3.2, sigmaY=3.2)
    g2 = cv2.GaussianBlur(glow_buf, (0, 0), sigmaX=13.5, sigmaY=13.5)
    up = cv2.resize(g1 * 0.46 + g2 * 0.27, (W, H), interpolation=cv2.INTER_LINEAR)
    np.add(canvas, up, out=canvas)
    np.clip(canvas, 0.0, 255.0, out=canvas)


# =============================================================================
# 11. Material B：任意物体建筑钢笔排线暗灰线框体着色器！
#     （葡萄串 / 水滴 / 卫星 / 火箭 / 雷达 / 服务器 / 云朵 / 齿轮 / 火焰 / 人物 / 任意 SVG！）
# =============================================================================
def draw_material_b_object(
    canvas: np.ndarray,
    cam: Camera25D,
    shape: ShapeSpec,
    wx: float,
    wy: float,
    size_w: float = 82.0,
    opacity: float = 1.0,
    squash: Tuple[float, float] = (1.0, 1.0),
    y_lift_world: float = 0.0,
    spin_deg: float = 0.0,
    expression: str = "none",          # 默认 "none" 纯物象！可选 neutral/angry/squint/shock/happy
    blink: bool = False,
    label: str = "",
    label_side: str = "auto",          # left | right | bottom | top | auto
    label_opacity: float = 0.0,
    show_ground_shadow: bool = True,
    accent_tint: Optional[Tuple[int, int, int]] = None,
) -> Dict[str, float]:
    """
    将**任意 ShapeSpec** 渲染成与原片棋子完全同源的“建筑钢笔排线线框”风格：
      1. 地面右下椭圆排线投影（-68° 细白斜线，随悬空高度动态缩放淡化）
      2. 每个深度有序子部件：不透明炭灰遮挡底 + 自动左上光源右侧月牙排线暗部（-66°） + 锐利纯白描边
      3. 内部结构细节线框（卷须/叶脉/帆板格网/指示灯/雷达波/高光弧）
      4. 可选极简 2 笔画拟人微表情（非人物默认关闭，保持博物学/工程学克制感！）
    """
    hw = size_w * 0.5
    hh = hw / max(shape.aspect, 0.25)
    foot_sx, foot_sy = cam.to_screen(wx, wy)
    px_u = cam.px_per_unit
    sq_x, sq_y = squash
    lift_px = y_lift_world * px_u
    eff_cy = foot_sy - hh * px_u * sq_y - lift_px

    anchor = {
        "foot_x": foot_sx,
        "foot_y": foot_sy,
        "center_x": foot_sx,
        "center_y": eff_cy,
        "head_top_x": foot_sx,
        "head_top_y": eff_cy - hh * px_u * sq_y,
        "wx": wx,
        "wy": wy - hh * 0.75,
    }
    if opacity <= 0.005:
        return anchor

    H, W = canvas.shape[:2]
    rx_px = hw * px_u * sq_x
    ry_px = hh * px_u * sq_y
    margin = int(max(rx_px, ry_px) * 1.95) + 18
    x1 = max(0, int(foot_sx - margin))
    y1 = max(0, int(eff_cy - ry_px * 1.45 - 12))
    x2 = min(W, int(foot_sx + margin + rx_px * 0.85))
    y2 = min(H, int(foot_sy + ry_px * 0.65 + 16))
    if x2 <= x1 or y2 <= y1:
        return anchor
    bw, bh = x2 - x1, y2 - y1

    def to_local(pts_norm: np.ndarray) -> np.ndarray:
        p = rotate_pts(pts_norm, spin_deg) if abs(spin_deg) > 1e-3 else pts_norm
        lx = (foot_sx - x1) + p[:, 0] * rx_px
        ly = (eff_cy - y1) - p[:, 1] * ry_px
        return np.stack([lx, ly], axis=-1).astype(np.float32)

    h_space = max(2.6, 3.8 * (size_w / 72.0) * px_u)
    h_thick = max(1, int(round(0.95 * cam.scale)))
    stroke_base = max(1.6, 2.35 * (size_w / 78.0) * px_u)
    outline_col = accent_tint if accent_tint is not None else (244, 246, 248)

    # 1. 地面右下椭圆排线投影
    if show_ground_shadow:
        lf = max(0.32, 1.0 - abs(y_lift_world) / 110.0)
        sh_cx = int(round((foot_sx - x1) + rx_px * 0.52))
        sh_cy = int(round((foot_sy - y1) + ry_px * 0.02))
        sh_rx = max(3, int(round(rx_px * shape.shadow_rx_ratio * lf)))
        sh_ry = max(2, int(round(sh_rx * 0.36)))
        m_sh = np.zeros((bh, bw), dtype=np.uint8)
        cv2.ellipse(m_sh, (sh_cx, sh_cy), (sh_rx, sh_ry), -4.0, 0.0, 360.0, 255, -1, cv2.LINE_AA)
        sh_h = draw_hatched_mask(bh, bw, m_sh, -68.0, h_space, h_thick, x1, y1)
        blend_mask(canvas[y1:y2, x1:x2], m_sh, (14, 15, 16), 0.32 * opacity * lf)
        blend_mask(canvas[y1:y2, x1:x2], sh_h, (198, 204, 208), 0.34 * opacity * lf)

    # 2. 深度有序子部件（若无则退回 body_loops）
    overlays = shape.part_overlays if shape.part_overlays else [PartOverlay(lp) for lp in shape.body_loops]
    for po in overlays:
        lp = to_local(po.pts)
        lpi = np.round(lp).astype(np.int32)
        mp = np.zeros((bh, bw), dtype=np.uint8)
        cv2.fillPoly(mp, [lpi], 255, cv2.LINE_AA)
        # 不透明炭灰遮挡底（干净遮挡身后圆环/连线/后层果粒！）
        t_val = int(po.fill_tone)
        blend_mask(canvas[y1:y2, x1:x2], mp, (t_val - 1, t_val, t_val + 2), opacity)

        # 自动左上光源 → 右侧月牙钢笔排线阴影！
        if po.hatch_shadow:
            pw = max(6.0, float(lp[:, 0].max() - lp[:, 0].min()))
            ph = max(6.0, float(lp[:, 1].max() - lp[:, 1].min()))
            sx_shift = po.shadow_shift_x * pw * 0.50
            sy_shift = -po.shadow_shift_y * ph * 0.50
            M_lit = np.array([[1.0, 0.0, sx_shift], [0.0, 1.0, sy_shift]], dtype=np.float32)
            m_lit = cv2.warpAffine(mp, M_lit, (bw, bh), flags=cv2.INTER_LINEAR, borderValue=0)
            m_dark = np.clip(mp.astype(np.int16) - m_lit.astype(np.int16), 0, 255).astype(np.uint8)
            if m_dark.max() > 16:
                mh = draw_hatched_mask(bh, bw, m_dark, -66.0, h_space, h_thick, x1, y1)
                blend_mask(canvas[y1:y2, x1:x2], mh, (218, 223, 228), 0.40 * opacity)

        # 锐利纯白外轮廓描边
        me = np.zeros((bh, bw), dtype=np.uint8)
        cv2.polylines(me, [lpi], True, 255, max(1, int(round(stroke_base * po.stroke_weight))), cv2.LINE_AA)
        blend_mask(canvas[y1:y2, x1:x2], me, outline_col, opacity)

    # 3. 内部结构与装饰细节线框（果梗/卷须/叶脉/帆板格网/雷达波/高光弧等）
    for ds in shape.detail_strokes:
        lp = np.round(to_local(ds.pts)).astype(np.int32)
        if len(lp) < 2:
            continue
        md = np.zeros((bh, bw), dtype=np.uint8)
        cv2.polylines(md, [lp], ds.closed, 255, max(1, int(round(stroke_base * ds.weight))), cv2.LINE_AA)
        blend_mask(canvas[y1:y2, x1:x2], md, outline_col, opacity * ds.alpha)

    # 4. 可选 2 笔画微表情（仅当显式启用或人物角色时绘制）
    eff_expr = "blink" if (blink and expression == "neutral") else expression
    if eff_expr and eff_expr != "none":
        fx, fy, fr = shape.face_anchor
        fp = to_local(np.array([[fx, fy]], dtype=np.float32))[0]
        ecx, ecy = float(fp[0]), float(fp[1])
        edx = rx_px * fr * 0.44
        eh = max(2.0, ry_px * fr * 0.28)
        ew = max(2, int(round(stroke_base * 0.90)))
        me = np.zeros((bh, bw), dtype=np.uint8)
        lx, rx_e = ecx - edx, ecx + edx
        if eff_expr == "neutral":
            cv2.line(me, (int(lx), int(ecy - eh)), (int(lx), int(ecy + eh)), 255, ew, cv2.LINE_AA)
            cv2.line(me, (int(rx_e), int(ecy - eh)), (int(rx_e), int(ecy + eh)), 255, ew, cv2.LINE_AA)
        elif eff_expr == "angry":
            cv2.line(me, (int(lx - eh), int(ecy - eh * 0.8)), (int(lx + eh * 0.6), int(ecy + eh * 0.7)), 255, ew, cv2.LINE_AA)
            cv2.line(me, (int(rx_e + eh), int(ecy - eh * 0.8)), (int(rx_e - eh * 0.6), int(ecy + eh * 0.7)), 255, ew, cv2.LINE_AA)
        elif eff_expr in ("squint", "blink"):
            cv2.line(me, (int(lx - eh), int(ecy)), (int(lx + eh), int(ecy)), 255, ew, cv2.LINE_AA)
            cv2.line(me, (int(rx_e - eh), int(ecy)), (int(rx_e + eh), int(ecy)), 255, ew, cv2.LINE_AA)
        elif eff_expr == "shock":
            er = max(2, int(round(eh * 0.85)))
            cv2.circle(me, (int(lx), int(ecy)), er, 255, max(1, ew - 1), cv2.LINE_AA)
            cv2.circle(me, (int(rx_e), int(ecy)), er, 255, max(1, ew - 1), cv2.LINE_AA)
        elif eff_expr == "happy":
            er = max(2, int(round(eh * 0.95)))
            cv2.ellipse(me, (int(lx), int(ecy + er * 0.3)), (er, er), 0, 200, 340, 255, ew, cv2.LINE_AA)
            cv2.ellipse(me, (int(rx_e), int(ecy + er * 0.3)), (er, er), 0, 200, 340, 255, ew, cv2.LINE_AA)
        blend_mask(canvas[y1:y2, x1:x2], me, (248, 250, 252), opacity)

    # 5. 外置 0° 水平名牌（Billboard）
    eff_la = opacity * label_opacity
    if label and eff_la > 0.01:
        fs = max(11, int(round(17.0 * cam.scale * (0.86 + 0.14 * min(cam.zoom, 1.4)))))
        font = get_font(fs, "reg")
        dummy = Image.new("RGBA", (4, 4), (0, 0, 0, 0))
        bb = ImageDraw.Draw(dummy).textbbox((0, 0), label, font=font)
        tw, th = bb[2] - bb[0], bb[3] - bb[1]
        im = Image.new("RGBA", (tw + 8, th + 8), (0, 0, 0, 0))
        ImageDraw.Draw(im).text((4 - bb[0], 4 - bb[1]), label, font=font, fill=(216, 222, 226, 245))
        side = ("left" if wx < 0 else "right") if label_side == "auto" else label_side
        gap = rx_px + 12.0 * cam.scale
        if side == "right":
            lx_p, ly_p = int(round(foot_sx + gap)), int(round(eff_cy - (th + 8) * 0.5))
        elif side == "left":
            lx_p, ly_p = int(round(foot_sx - gap - (tw + 8))), int(round(eff_cy - (th + 8) * 0.5))
        elif side == "bottom":
            lx_p, ly_p = int(round(foot_sx - (tw + 8) * 0.5)), int(round(foot_sy + 10.0 * cam.scale))
        else:
            lx_p, ly_p = int(round(foot_sx - (tw + 8) * 0.5)), int(round(anchor["head_top_y"] - th - 14.0 * cam.scale))
        alpha_blend_patch(canvas, np.array(im, dtype=np.uint8), lx_p, ly_p, opacity=eff_la)

    return anchor


# =============================================================================
# 12. L9：0° 屏幕正交 Billboard 尖尾微标签 & 属性/对话气泡
# =============================================================================
def draw_callout_box(
    canvas: np.ndarray,
    anchor_x: float,
    anchor_y: float,
    text: str,
    scale_global: float,
    font_size_base: float = 18.0,
    opacity: float = 1.0,
    pop_scale: float = 1.0,
    pad_x_base: float = 15.0,
    pad_y_base: float = 8.0,
    tail_h_base: float = 9.0,
    border_alpha: float = 1.0,
    clamp_margin_px: float = 20.0,
    accent_border: Optional[Tuple[int, int, int]] = None,
) -> Tuple[float, float, float, float]:
    if opacity <= 0.005 or pop_scale <= 0.05 or not text:
        return (0.0, 0.0, 0.0, 0.0)
    s = scale_global * pop_scale
    fs = max(10, int(round(font_size_base * s)))
    font = get_font(fs, "reg")
    px = max(6, int(round(pad_x_base * s)))
    py = max(4, int(round(pad_y_base * s)))
    th_t = max(4, int(round(tail_h_base * s)))
    tw_t = max(4, int(round(tail_h_base * 0.68 * s)))
    rad = max(3, int(round(5.0 * s)))
    bw_s = max(1, int(round(1.65 * scale_global)))

    dummy = Image.new("RGBA", (4, 4), (0, 0, 0, 0))
    bb = ImageDraw.Draw(dummy).textbbox((0, 0), text, font=font)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    box_w, box_h = tw + px * 2, th + py * 2
    mg = bw_s + 3
    img_w, img_h = box_w + mg * 2, box_h + th_t + mg * 2

    H, W = canvas.shape[:2]
    cm = clamp_margin_px * scale_global
    box_left = max(cm, min(W - cm - box_w, anchor_x - box_w * 0.5))
    box_top = max(cm, anchor_y - th_t - box_h)
    tail_cx = float(np.clip(anchor_x - box_left, rad + tw_t + 3, box_w - rad - tw_t - 3))

    im = Image.new("RGBA", (img_w, img_h), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)
    x0, y0, x1, y1 = mg, mg, mg + box_w, mg + box_h
    fill_rgba = (24, 26, 28, int(round(236 * border_alpha)))
    bc = accent_border if accent_border is not None else (232, 236, 240)
    edge_rgba = (bc[0], bc[1], bc[2], int(round(240 * border_alpha)))

    if border_alpha > 0.15:
        dr.rounded_rectangle([x0, y0 + max(1, int(2 * s)), x1, y1 + max(1, int(2 * s))], radius=rad, fill=(6, 8, 10, int(90 * border_alpha)))
    dr.rounded_rectangle([x0, y0, x1, y1], radius=rad, fill=fill_rgba)
    tc = x0 + tail_cx
    dr.polygon([(tc - tw_t, y1 - 1), (tc + tw_t, y1 - 1), (tc, y1 + th_t)], fill=fill_rgba)

    if border_alpha > 0.05:
        dr.rounded_rectangle([x0, y0, x1, y1], radius=rad, outline=edge_rgba, width=bw_s)
        dr.line([(tc - tw_t + bw_s * 0.6, y1), (tc + tw_t - bw_s * 0.6, y1)], fill=fill_rgba, width=bw_s + 2)
        dr.line([(tc - tw_t, y1), (tc, y1 + th_t), (tc + tw_t, y1)], fill=edge_rgba, width=bw_s, joint="curve")

    dr.text((x0 + (box_w - tw) * 0.5 - bb[0], y0 + (box_h - th) * 0.5 - bb[1]), text, font=font, fill=(246, 249, 250, 255))
    alpha_blend_patch(canvas, np.array(im, dtype=np.uint8), int(round(box_left - mg)), int(round(box_top - mg)), opacity=opacity)
    return (box_left, box_top, box_left + box_w, box_top + box_h + th_t)
