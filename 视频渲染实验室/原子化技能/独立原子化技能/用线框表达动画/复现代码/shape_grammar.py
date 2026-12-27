"""
shape_grammar.py
----------------
「用线框表达动画」万物矢量造型与 SVG Path 解析引擎。

核心设计哲学：
  不再把技能锁死在“电池卡片 + 棋子小人”！
  任何事物——苹果、葡萄、水滴、地球、卫星、火箭、雷达、GPU芯片、服务器、云朵、
  心脏、肺叶、沙漏、齿轮、金币、火焰、咖啡豆、房子、电池、人物，乃至未来模型现场写的
  任意标准 SVG `<path d="M...C...Q...Z">` 或多部件图元组合——
  都统一输出为标准化 `ShapeSpec`（局部坐标 x∈[-1,1], y∈[-1,1], Y向上），
  无缝喂给 Material A（2.5D 发光玻璃线框体）或 Material B（建筑钢笔排线线框体）！
"""

import math
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import numpy as np


@dataclass
class StrokePath:
    pts: np.ndarray            # shape (N, 2), float32, normalized Y-up
    closed: bool = False
    weight: float = 1.0        # 相对描边粗细倍率
    alpha: float = 0.94
    accent: bool = False       # Material A 中是否随发光色淡染（默认纯白线框）


@dataclass
class PartOverlay:
    pts: np.ndarray            # 闭合多边形 (N, 2), Y-up
    hatch_shadow: bool = True  # Material B 是否自动生成右侧月牙钢笔排线阴影
    fill_tone: int = 38        # 炭灰遮挡填充亮度 (0..255)
    stroke_weight: float = 1.0
    shadow_shift_x: float = -0.38  # 相对自身半宽的光源偏移（负=光来自左上）
    shadow_shift_y: float = 0.14


@dataclass
class ShapeSpec:
    """万物通用线框几何描述（Y-up，大致落在 [-1, 1] × [-1, 1]）。"""
    name: str
    # 主体闭合外轮廓（用于 Material A 液面裁切/3D挤出/发光边；以及 Material B 单体默认部件）
    body_loops: List[np.ndarray] = field(default_factory=list)
    # 深度有序的实体子部件（用于 Material B 如葡萄串10颗果粒、火箭机身+尾翼、棋子躯干+头）
    part_overlays: List[PartOverlay] = field(default_factory=list)
    # 装饰与结构细节线框（果梗/叶脉/经纬线/芯片引脚/太阳帆板格网/卷须/高光弧等）
    detail_strokes: List[StrokePath] = field(default_factory=list)
    # 若作为 Material A 配件（如苹果顶上的叶子、果梗），可独立画在液面之外不参与液面填充
    accessory_loops: List[np.ndarray] = field(default_factory=list)
    # 推荐默认宽高比 (width / height)
    aspect: float = 1.0
    # 若启用拟人微表情时的双眼锚点 (x, y, eye_radius_scale)
    face_anchor: Tuple[float, float, float] = (-0.08, 0.08, 0.35)
    # 地面投影宽度比例
    shadow_rx_ratio: float = 0.78
    # Material A 主读数推荐水平中心偏移 (默认 0.0)
    readout_cx: float = 0.0
    # 推荐液面垂直有效区间 (y_min, y_max)
    fill_yrange: Tuple[float, float] = (-0.96, 0.96)


# =============================================================================
# 1. 基础曲线与几何采样工具
# =============================================================================
def sample_cubic(p0, p1, p2, p3, steps: int = 18) -> np.ndarray:
    t = np.linspace(0.0, 1.0, steps + 1, dtype=np.float32)[:, None]
    p0, p1, p2, p3 = [np.asarray(p, dtype=np.float32) for p in (p0, p1, p2, p3)]
    return ((1 - t) ** 3) * p0 + 3 * ((1 - t) ** 2) * t * p1 + 3 * (1 - t) * (t ** 2) * p2 + (t ** 3) * p3


def sample_quad(p0, p1, p2, steps: int = 14) -> np.ndarray:
    t = np.linspace(0.0, 1.0, steps + 1, dtype=np.float32)[:, None]
    p0, p1, p2 = [np.asarray(p, dtype=np.float32) for p in (p0, p1, p2)]
    return ((1 - t) ** 2) * p0 + 2 * (1 - t) * t * p1 + (t ** 2) * p2


def sample_ellipse(cx: float, cy: float, rx: float, ry: float, steps: int = 56, a0_deg: float = 90.0, a1_deg: float = -270.0, rot_deg: float = 0.0) -> np.ndarray:
    ang = np.radians(np.linspace(a0_deg, a1_deg, steps, endpoint=False, dtype=np.float32))
    lx = np.cos(ang) * rx
    ly = np.sin(ang) * ry
    if abs(rot_deg) > 1e-4:
        r = math.radians(rot_deg)
        c, s = math.cos(r), math.sin(r)
        gx = cx + lx * c - ly * s
        gy = cy + lx * s + ly * c
        return np.stack([gx, gy], axis=-1).astype(np.float32)
    return np.stack([cx + lx, cy + ly], axis=-1).astype(np.float32)


def sample_arc(cx: float, cy: float, rx: float, ry: float, a0_deg: float, a1_deg: float, steps: int = 24, rot_deg: float = 0.0) -> np.ndarray:
    ang = np.radians(np.linspace(a0_deg, a1_deg, steps, endpoint=True, dtype=np.float32))
    lx = np.cos(ang) * rx
    ly = np.sin(ang) * ry
    if abs(rot_deg) > 1e-4:
        r = math.radians(rot_deg)
        c, s = math.cos(r), math.sin(r)
        return np.stack([cx + lx * c - ly * s, cy + lx * s + ly * c], axis=-1).astype(np.float32)
    return np.stack([cx + lx, cy + ly], axis=-1).astype(np.float32)


def sample_rounded_poly(pts: Sequence[Tuple[float, float]], radii: Union[float, Sequence[float]] = 0.08, arc_steps: int = 7) -> np.ndarray:
    n = len(pts)
    rad_list = [float(radii)] * n if isinstance(radii, (int, float)) else [float(r) for r in radii]
    out: List[Tuple[float, float]] = []
    for i in range(n):
        p_prev = np.asarray(pts[(i - 1) % n], dtype=np.float64)
        p_cur = np.asarray(pts[i], dtype=np.float64)
        p_next = np.asarray(pts[(i + 1) % n], dtype=np.float64)
        r = rad_list[i]
        v1, v2 = p_prev - p_cur, p_next - p_cur
        l1, l2 = float(np.linalg.norm(v1)), float(np.linalg.norm(v2))
        if r <= 1e-5 or l1 < 1e-5 or l2 < 1e-5:
            out.append((float(p_cur[0]), float(p_cur[1])))
            continue
        u1, u2 = v1 / l1, v2 / l2
        ang = math.acos(max(-0.999, min(0.999, float(np.dot(u1, u2)))))
        if abs(math.pi - ang) < 0.03 or ang < 0.03:
            out.append((float(p_cur[0]), float(p_cur[1])))
            continue
        dist = min(r / math.tan(ang / 2.0), l1 * 0.45, l2 * 0.45)
        q1 = p_cur + u1 * dist
        q2 = p_cur + u2 * dist
        for k in range(arc_steps + 1):
            t = k / arc_steps
            pt = ((1 - t) ** 2) * q1 + 2 * (1 - t) * t * p_cur + (t ** 2) * q2
            out.append((float(pt[0]), float(pt[1])))
    return np.array(out, dtype=np.float32)


def sample_roundrect(cx: float, cy: float, w: float, h: float, r: float = 0.12) -> np.ndarray:
    hw, hh = w * 0.5, h * 0.5
    pts = [
        (cx, cy + hh),
        (cx + hw, cy + hh),
        (cx + hw, cy - hh),
        (cx - hw, cy - hh),
        (cx - hw, cy + hh),
    ]
    return sample_rounded_poly(pts, [0.0, r, r, r, r], arc_steps=7)


def rotate_pts(pts: np.ndarray, deg: float, cx: float = 0.0, cy: float = 0.0) -> np.ndarray:
    r = math.radians(deg)
    c, s = math.cos(r), math.sin(r)
    dx = pts[:, 0] - cx
    dy = pts[:, 1] - cy
    return np.stack([cx + dx * c - dy * s, cy + dx * s + dy * c], axis=-1).astype(np.float32)


# =============================================================================
# 2. 完整 SVG `<path d="...">` 解析器（支持 M/L/H/V/C/S/Q/T/Z，绝对与相对指令）
# =============================================================================
_SVG_TOKEN_RE = re.compile(r"[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?")


def parse_svg_path(d: str, curve_steps: int = 18, flip_y: bool = False) -> List[Tuple[np.ndarray, bool]]:
    """
    将任意标准 SVG path `d` 字符串解析为 [(pts (N,2), is_closed), ...]。
    - 若外部来自标准 SVG（Y 轴向下），传 `flip_y=True` 自动转为本引擎 Y-up 坐标！
    """
    tokens = _SVG_TOKEN_RE.findall(d or "")
    idx = 0
    n = len(tokens)
    cmd = ""
    cx = cy = 0.0
    sx = sy = 0.0
    last_cp: Optional[Tuple[float, float]] = None
    last_qcp: Optional[Tuple[float, float]] = None

    subpaths: List[Tuple[np.ndarray, bool]] = []
    cur_pts: List[Tuple[float, float]] = []

    def is_cmd(tok: str) -> bool:
        return len(tok) == 1 and tok.isalpha()

    def next_f() -> float:
        nonlocal idx
        v = float(tokens[idx])
        idx += 1
        return v

    def flush(closed: bool) -> None:
        nonlocal cur_pts
        if len(cur_pts) >= 2:
            arr = np.array(cur_pts, dtype=np.float32)
            if flip_y:
                arr[:, 1] = -arr[:, 1]
            subpaths.append((arr, closed))
        cur_pts = []

    while idx < n:
        if is_cmd(tokens[idx]):
            cmd = tokens[idx]
            idx += 1
        elif not cmd:
            break

        if cmd in ("M", "m"):
            flush(False)
            x, y = next_f(), next_f()
            if cmd == "m":
                x += cx; y += cy
            cx, cy = x, y
            sx, sy = x, y
            cur_pts = [(cx, cy)]
            last_cp = last_qcp = None
            cmd = "L" if cmd == "M" else "l"
        elif cmd in ("L", "l"):
            x, y = next_f(), next_f()
            if cmd == "l":
                x += cx; y += cy
            cx, cy = x, y
            cur_pts.append((cx, cy))
            last_cp = last_qcp = None
        elif cmd in ("H", "h"):
            x = next_f()
            cx = cx + x if cmd == "h" else x
            cur_pts.append((cx, cy))
            last_cp = last_qcp = None
        elif cmd in ("V", "v"):
            y = next_f()
            cy = cy + y if cmd == "v" else y
            cur_pts.append((cx, cy))
            last_cp = last_qcp = None
        elif cmd in ("C", "c"):
            x1, y1, x2, y2, x, y = next_f(), next_f(), next_f(), next_f(), next_f(), next_f()
            if cmd == "c":
                x1 += cx; y1 += cy; x2 += cx; y2 += cy; x += cx; y += cy
            seg = sample_cubic((cx, cy), (x1, y1), (x2, y2), (x, y), steps=curve_steps)
            cur_pts.extend(map(tuple, seg[1:]))
            last_cp = (x2, y2)
            last_qcp = None
            cx, cy = x, y
        elif cmd in ("S", "s"):
            x2, y2, x, y = next_f(), next_f(), next_f(), next_f()
            if cmd == "s":
                x2 += cx; y2 += cy; x += cx; y += cy
            if last_cp is not None:
                x1, y1 = 2 * cx - last_cp[0], 2 * cy - last_cp[1]
            else:
                x1, y1 = cx, cy
            seg = sample_cubic((cx, cy), (x1, y1), (x2, y2), (x, y), steps=curve_steps)
            cur_pts.extend(map(tuple, seg[1:]))
            last_cp = (x2, y2)
            last_qcp = None
            cx, cy = x, y
        elif cmd in ("Q", "q"):
            x1, y1, x, y = next_f(), next_f(), next_f(), next_f()
            if cmd == "q":
                x1 += cx; y1 += cy; x += cx; y += cy
            seg = sample_quad((cx, cy), (x1, y1), (x, y), steps=curve_steps)
            cur_pts.extend(map(tuple, seg[1:]))
            last_qcp = (x1, y1)
            last_cp = None
            cx, cy = x, y
        elif cmd in ("T", "t"):
            x, y = next_f(), next_f()
            if cmd == "t":
                x += cx; y += cy
            if last_qcp is not None:
                x1, y1 = 2 * cx - last_qcp[0], 2 * cy - last_qcp[1]
            else:
                x1, y1 = cx, cy
            seg = sample_quad((cx, cy), (x1, y1), (x, y), steps=curve_steps)
            cur_pts.extend(map(tuple, seg[1:]))
            last_qcp = (x1, y1)
            last_cp = None
            cx, cy = x, y
        elif cmd in ("Z", "z"):
            cx, cy = sx, sy
            flush(True)
            last_cp = last_qcp = None
            cmd = ""
        else:
            break

    flush(False)
    return subpaths


def _normalize_shape_arrays(spec: ShapeSpec, target_half: float = 0.94) -> ShapeSpec:
    """将自定义 SVG / 多部件自动等比例居中归一化到 [-target_half, +target_half]。"""
    all_a = []
    for a in spec.body_loops:
        all_a.append(a)
    for p in spec.part_overlays:
        all_a.append(p.pts)
    for a in spec.accessory_loops:
        all_a.append(a)
    for st in spec.detail_strokes:
        all_a.append(st.pts)
    if not all_a:
        return spec
    cat = np.vstack(all_a)
    xmin, ymin = float(cat[:, 0].min()), float(cat[:, 1].min())
    xmax, ymax = float(cat[:, 0].max()), float(cat[:, 1].max())
    cx, cy = (xmin + xmax) * 0.5, (ymin + ymax) * 0.5
    span = max(xmax - xmin, ymax - ymin, 1e-5)
    sc = (target_half * 2.0) / span

    def tr(a: np.ndarray) -> np.ndarray:
        out = np.empty_like(a, dtype=np.float32)
        out[:, 0] = (a[:, 0] - cx) * sc
        out[:, 1] = (a[:, 1] - cy) * sc
        return out

    spec.body_loops = [tr(a) for a in spec.body_loops]
    spec.accessory_loops = [tr(a) for a in spec.accessory_loops]
    for p in spec.part_overlays:
        p.pts = tr(p.pts)
    for st in spec.detail_strokes:
        st.pts = tr(st.pts)
    if spec.body_loops:
        bc = np.vstack(spec.body_loops)
        spec.fill_yrange = (float(bc[:, 1].min()), float(bc[:, 1].max()))
    return spec


# =============================================================================
# 3. 25 种跨领域高工艺内置原型对象库（零模板化，覆盖植物/航天/硬件/医疗/财经/人物）
# =============================================================================
def _shape_apple() -> ShapeSpec:
    """有机双瓣苹果（含顶部果梗 + 舒展叶脉小叶片 + 果蒂微凹弧）。"""
    d_body = (
        "M 0,0.52 "
        "C 0.24,0.68 0.56,0.68 0.78,0.46 "
        "C 0.98,0.24 0.99,-0.22 0.80,-0.60 "
        "C 0.64,-0.92 0.34,-0.99 0.14,-0.92 "
        "C 0.05,-0.89 0.02,-0.85 0,-0.85 "
        "C -0.02,-0.85 -0.05,-0.89 -0.14,-0.92 "
        "C -0.34,-0.99 -0.64,-0.92 -0.80,-0.60 "
        "C -0.99,-0.22 -0.98,0.24 -0.78,0.46 "
        "C -0.56,0.68 -0.24,0.68 0,0.52 Z"
    )
    body = parse_svg_path(d_body, curve_steps=22)[0][0]

    # 顶左弯果梗
    stem_l = sample_cubic((-0.02, 0.50), (-0.03, 0.74), (-0.11, 0.90), (-0.19, 1.00), 12)
    stem_r = sample_cubic((-0.11, 1.03), (-0.03, 0.91), (0.04, 0.74), (0.04, 0.50), 12)
    stem = np.vstack([stem_l, stem_r])

    # 右上舒展小叶片
    leaf_d = "M 0.04,0.68 C 0.16,0.96 0.52,1.06 0.66,0.94 C 0.56,0.68 0.28,0.58 0.04,0.68 Z"
    leaf = parse_svg_path(leaf_d, curve_steps=16)[0][0]
    leaf_vein = sample_quad((0.08, 0.70), (0.34, 0.82), (0.58, 0.91), 12)
    dimple = sample_quad((-0.24, 0.52), (0.0, 0.41), (0.24, 0.52), 14)
    # 左侧极细反光弧
    shine = sample_cubic((-0.68, 0.28), (-0.75, 0.10), (-0.74, -0.10), (-0.66, -0.26), 12)

    return ShapeSpec(
        name="apple",
        body_loops=[body],
        accessory_loops=[leaf],
        part_overlays=[
            PartOverlay(body, hatch_shadow=True, fill_tone=38),
            PartOverlay(leaf, hatch_shadow=True, fill_tone=44, stroke_weight=0.85),
        ],
        detail_strokes=[
            StrokePath(stem, closed=True, weight=0.95, alpha=0.95),
            StrokePath(leaf_vein, closed=False, weight=0.55, alpha=0.72),
            StrokePath(dimple, closed=False, weight=0.62, alpha=0.68),
            StrokePath(shine, closed=False, weight=0.52, alpha=0.42),
        ],
        aspect=1.02,
        face_anchor=(-0.06, -0.10, 0.32),
        shadow_rx_ratio=0.72,
        fill_yrange=(-0.96, 0.64),
    )


def _shape_grape_cluster() -> ShapeSpec:
    """丰满手绘排线葡萄串（10 颗深度重叠圆果粒 + 木质果梗 + 小藤叶 + 螺旋卷须）。"""
    # 按从后到前、从上到下排序，每颗果粒拥有独立白描边与月牙排线暗部！
    berries = [
        # 顶排（后）
        (-0.52, 0.26, 0.25), (0.52, 0.26, 0.25),
        (-0.18, 0.30, 0.26), (0.18, 0.30, 0.26),
        # 中上排
        (-0.37, -0.06, 0.26), (0.37, -0.06, 0.26),
        (0.00, -0.02, 0.27),
        # 中下排
        (-0.20, -0.39, 0.26), (0.20, -0.39, 0.26),
        # 底部尖端果粒（最前）
        (0.00, -0.71, 0.26),
    ]
    overlays = [
        PartOverlay(sample_ellipse(bx, by, br, br * 1.03, steps=36), hatch_shadow=True, fill_tone=37, stroke_weight=0.90, shadow_shift_x=-0.42)
        for bx, by, br in berries
    ]
    # 小藤叶
    leaf = parse_svg_path("M 0.04,0.62 C 0.24,0.88 0.56,0.92 0.66,0.72 C 0.48,0.52 0.24,0.50 0.04,0.62 Z", 14)[0][0]
    overlays.insert(0, PartOverlay(leaf, hatch_shadow=True, fill_tone=42, stroke_weight=0.80))

    stem = sample_cubic((0.0, 0.48), (0.0, 0.72), (-0.06, 0.88), (-0.14, 0.99), 12)
    tendril = parse_svg_path("M -0.05,0.76 C -0.32,0.88 -0.58,0.76 -0.56,0.58 C -0.54,0.44 -0.36,0.46 -0.38,0.58", 16)[0][0]
    vein = sample_quad((0.09, 0.63), (0.34, 0.72), (0.56, 0.74), 10)

    # 若被当成 Material A 主角，用全部果粒合并作为 body_loops
    return ShapeSpec(
        name="grape_cluster",
        body_loops=[sample_ellipse(bx, by, br, br * 1.03, steps=36) for bx, by, br in berries],
        accessory_loops=[leaf],
        part_overlays=overlays,
        detail_strokes=[
            StrokePath(stem, closed=False, weight=1.15, alpha=0.96),
            StrokePath(tendril, closed=False, weight=0.68, alpha=0.82),
            StrokePath(vein, closed=False, weight=0.48, alpha=0.65),
        ],
        aspect=0.90,
        face_anchor=(0.0, -0.02, 0.24),
        shadow_rx_ratio=0.58,
        fill_yrange=(-0.97, 0.56),
    )


def _shape_water_drop() -> ShapeSpec:
    d = "M 0,0.96 C 0.18,0.56 0.72,-0.02 0.72,-0.34 C 0.72,-0.74 0.40,-0.98 0,-0.98 C -0.40,-0.98 -0.72,-0.74 -0.72,-0.34 C -0.72,-0.02 -0.18,0.56 0,0.96 Z"
    body = parse_svg_path(d, 20)[0][0]
    shine = sample_cubic((-0.44, -0.18), (-0.48, -0.40), (-0.38, -0.58), (-0.22, -0.68), 12)
    return ShapeSpec(
        name="water_drop",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=38)],
        detail_strokes=[StrokePath(shine, closed=False, weight=0.72, alpha=0.72)],
        aspect=0.78,
        face_anchor=(-0.05, -0.32, 0.28),
        shadow_rx_ratio=0.64,
        fill_yrange=(-0.98, 0.94),
    )


def _shape_leaf() -> ShapeSpec:
    d = "M 0.0,0.92 C 0.58,0.56 0.78,-0.08 0.52,-0.56 C 0.34,-0.82 0.14,-0.88 0.0,-0.86 C -0.14,-0.88 -0.34,-0.82 -0.52,-0.56 C -0.78,-0.08 -0.58,0.56 0.0,0.92 Z"
    body = rotate_pts(parse_svg_path(d, 18)[0][0], -16.0)
    mid = rotate_pts(np.array([(0.0, -1.04), (0.0, 0.72)], dtype=np.float32), -16.0)
    v1 = rotate_pts(np.array([(-0.36, -0.10), (0.0, -0.34), (0.36, -0.10)], dtype=np.float32), -16.0)
    v2 = rotate_pts(np.array([(-0.34, 0.28), (0.0, 0.02), (0.34, 0.28)], dtype=np.float32), -16.0)
    return ShapeSpec(
        name="leaf",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=38)],
        detail_strokes=[
            StrokePath(mid, False, 0.78, 0.88),
            StrokePath(v1, False, 0.55, 0.68),
            StrokePath(v2, False, 0.55, 0.68),
        ],
        aspect=0.84,
        shadow_rx_ratio=0.58,
    )


def _shape_citrus() -> ShapeSpec:
    """柑橘/柠檬横切或整果。"""
    body = sample_ellipse(0.0, 0.0, 0.90, 0.90, 64)
    inner = sample_ellipse(0.0, 0.0, 0.76, 0.76, 48)
    strokes = [StrokePath(inner, True, 0.60, 0.65)]
    for k in range(8):
        rad = math.radians(k * 45.0)
        strokes.append(StrokePath(np.array([(0.12 * math.cos(rad), 0.12 * math.sin(rad)), (0.72 * math.cos(rad), 0.72 * math.sin(rad))], dtype=np.float32), False, 0.52, 0.58))
    return ShapeSpec(
        name="citrus",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=38)],
        detail_strokes=strokes,
        aspect=1.0,
        shadow_rx_ratio=0.72,
    )


def _shape_planet_earth() -> ShapeSpec:
    """2.5D 经纬线框地球（柔和经纬弧 + 写意贝塞尔大洲海岸线）。"""
    sphere = sample_ellipse(0.0, 0.0, 0.94, 0.94, 76)
    # 写意美洲 / 欧亚非 / 澳洲极简海岸线轮廓
    americas_n = parse_svg_path(
        "M -0.66,0.52 C -0.52,0.68 -0.26,0.70 -0.18,0.54 C -0.14,0.42 -0.26,0.34 -0.32,0.22 "
        "C -0.36,0.14 -0.44,0.12 -0.48,0.06 C -0.58,0.16 -0.74,0.34 -0.66,0.52 Z", 10
    )[0][0]
    americas_s = parse_svg_path(
        "M -0.42,-0.02 C -0.26,-0.04 -0.12,-0.16 -0.14,-0.34 C -0.16,-0.52 -0.28,-0.72 -0.36,-0.70 "
        "C -0.44,-0.66 -0.44,-0.44 -0.48,-0.28 C -0.52,-0.16 -0.50,-0.02 -0.42,-0.02 Z", 10
    )[0][0]
    eurasia = parse_svg_path(
        "M 0.08,0.62 C 0.30,0.72 0.64,0.60 0.74,0.36 C 0.80,0.22 0.68,0.08 0.54,0.12 "
        "C 0.44,0.14 0.38,0.06 0.28,0.12 C 0.14,0.20 0.02,0.38 0.08,0.62 Z", 10
    )[0][0]
    africa = parse_svg_path(
        "M 0.10,0.08 C 0.28,0.10 0.44,-0.02 0.42,-0.20 C 0.40,-0.38 0.28,-0.58 0.18,-0.56 "
        "C 0.08,-0.52 0.06,-0.32 0.02,-0.16 C -0.01,-0.04 0.02,0.08 0.10,0.08 Z", 10
    )[0][0]
    australia = parse_svg_path(
        "M 0.52,-0.28 C 0.66,-0.26 0.72,-0.38 0.64,-0.50 C 0.54,-0.56 0.44,-0.44 0.52,-0.28 Z", 8
    )[0][0]
    strokes = [
        # 赤道与南北纬弧
        StrokePath(sample_arc(0.0, 0.0, 0.94, 0.22, 180, 360, 36), False, 0.42, 0.36),
        StrokePath(sample_arc(0.0, 0.45, 0.82, 0.17, 180, 360, 30), False, 0.36, 0.28),
        StrokePath(sample_arc(0.0, -0.45, 0.82, 0.17, 180, 360, 30), False, 0.36, 0.28),
        # 经线
        StrokePath(sample_ellipse(0.0, 0.0, 0.44, 0.94, 48), True, 0.36, 0.28),
        StrokePath(np.array([(0.0, -0.94), (0.0, 0.94)], dtype=np.float32), False, 0.34, 0.24),
        # 柔和写意大洲轮廓
        StrokePath(americas_n, True, 0.62, 0.70),
        StrokePath(americas_s, True, 0.62, 0.70),
        StrokePath(eurasia, True, 0.62, 0.70),
        StrokePath(africa, True, 0.62, 0.70),
        StrokePath(australia, True, 0.58, 0.66),
    ]
    return ShapeSpec(
        name="planet_earth",
        body_loops=[sphere],
        part_overlays=[PartOverlay(sphere, hatch_shadow=True, fill_tone=36)],
        detail_strokes=strokes,
        aspect=1.0,
        shadow_rx_ratio=0.76,
        fill_yrange=(-0.94, 0.94),
    )


def _shape_satellite() -> ShapeSpec:
    """人造卫星（双翼格网太阳帆板 + 中央棱柱星体 + 底部抛物天线）。"""
    wing_l = rotate_pts(sample_roundrect(-0.66, 0.08, 0.66, 0.34, 0.03), 18.0)
    wing_r = rotate_pts(sample_roundrect(0.66, 0.08, 0.66, 0.34, 0.03), 18.0)
    bus = rotate_pts(sample_roundrect(0.0, 0.08, 0.42, 0.48, 0.05), 18.0)
    dish = rotate_pts(sample_arc(0.0, -0.34, 0.24, 0.18, 190, 350, 18), 18.0)

    strokes = [
        StrokePath(rotate_pts(np.array([(-0.99, 0.08), (-0.33, 0.08)], dtype=np.float32), 18.0), False, 0.48, 0.68),
        StrokePath(rotate_pts(np.array([(0.33, 0.08), (0.99, 0.08)], dtype=np.float32), 18.0), False, 0.48, 0.68),
        StrokePath(dish, False, 0.85, 0.94),
        StrokePath(rotate_pts(np.array([(0.0, -0.16), (0.0, -0.58)], dtype=np.float32), 18.0), False, 0.68, 0.90),
    ]
    for sx in (-0.77, -0.55, 0.55, 0.77):
        strokes.append(StrokePath(rotate_pts(np.array([(sx, -0.09), (sx, 0.25)], dtype=np.float32), 18.0), False, 0.45, 0.62))
    # 星体传感器小框
    strokes.append(StrokePath(rotate_pts(sample_ellipse(0.0, 0.12, 0.09, 0.09, 20), 18.0), True, 0.62, 0.82))

    return ShapeSpec(
        name="satellite",
        body_loops=[bus, wing_l, wing_r],
        part_overlays=[
            PartOverlay(wing_l, hatch_shadow=True, fill_tone=34, stroke_weight=0.82),
            PartOverlay(wing_r, hatch_shadow=True, fill_tone=34, stroke_weight=0.82),
            PartOverlay(bus, hatch_shadow=True, fill_tone=42, stroke_weight=1.0),
        ],
        detail_strokes=strokes,
        aspect=1.35,
        shadow_rx_ratio=0.72,
    )


def _shape_rocket() -> ShapeSpec:
    """运载火箭（流线整流罩 + 双侧后掠尾翼 + 舷窗 + 尾喷口）。"""
    d_body = "M 0,0.98 C 0.30,0.62 0.38,0.18 0.36,-0.54 L -0.36,-0.54 C -0.38,0.18 -0.30,0.62 0,0.98 Z"
    body = parse_svg_path(d_body, 16)[0][0]
    fin_l = sample_rounded_poly([(-0.34, -0.10), (-0.74, -0.56), (-0.64, -0.78), (-0.32, -0.48)], 0.04, 4)
    fin_r = sample_rounded_poly([(0.34, -0.10), (0.74, -0.56), (0.64, -0.78), (0.32, -0.48)], 0.04, 4)
    nozzle = sample_rounded_poly([(-0.20, -0.54), (0.20, -0.54), (0.26, -0.72), (-0.26, -0.72)], 0.02, 3)
    win = sample_ellipse(0.0, 0.16, 0.16, 0.16, 28)
    nose_band = np.array([(-0.27, 0.50), (0.27, 0.50)], dtype=np.float32)
    flame = sample_rounded_poly([(-0.14, -0.76), (0.0, -1.02), (0.14, -0.76)], 0.02, 3)

    return ShapeSpec(
        name="rocket",
        body_loops=[body],
        accessory_loops=[fin_l, fin_r],
        part_overlays=[
            PartOverlay(fin_l, hatch_shadow=True, fill_tone=34, stroke_weight=0.88),
            PartOverlay(fin_r, hatch_shadow=True, fill_tone=34, stroke_weight=0.88),
            PartOverlay(nozzle, hatch_shadow=False, fill_tone=30, stroke_weight=0.82),
            PartOverlay(body, hatch_shadow=True, fill_tone=40, stroke_weight=1.0),
        ],
        detail_strokes=[
            StrokePath(win, True, 0.78, 0.92),
            StrokePath(nose_band, False, 0.55, 0.70),
            StrokePath(flame, False, 0.62, 0.65),
        ],
        aspect=0.82,
        shadow_rx_ratio=0.58,
        fill_yrange=(-0.54, 0.96),
    )


def _shape_radar_dish() -> ShapeSpec:
    """地面雷达接收站（斜倾抛物碟面 + 支架底座 + 信号弧）。"""
    bowl_pts = np.vstack([
        sample_arc(-0.08, 0.18, 0.66, 0.44, 185, 355, 24, rot_deg=32.0),
    ])
    bowl_closed = bowl_pts.copy()
    base = sample_rounded_poly([(-0.46, -0.82), (0.46, -0.82), (0.34, -0.62), (-0.34, -0.62)], 0.03, 4)
    leg1 = np.array([(-0.20, -0.62), (-0.04, -0.14)], dtype=np.float32)
    leg2 = np.array([(0.20, -0.62), (0.02, -0.14)], dtype=np.float32)
    horn = np.array([(-0.06, 0.14), (-0.42, 0.62)], dtype=np.float32)
    tip = sample_ellipse(-0.44, 0.64, 0.06, 0.06, 16)
    w1 = sample_arc(-0.46, 0.66, 0.22, 0.22, 100, 175, 14)
    w2 = sample_arc(-0.46, 0.66, 0.38, 0.38, 102, 173, 16)

    return ShapeSpec(
        name="radar_dish",
        body_loops=[bowl_closed, base],
        part_overlays=[
            PartOverlay(base, hatch_shadow=True, fill_tone=34, stroke_weight=0.92),
            PartOverlay(bowl_closed, hatch_shadow=True, fill_tone=40, stroke_weight=1.0),
        ],
        detail_strokes=[
            StrokePath(leg1, False, 0.92, 0.92),
            StrokePath(leg2, False, 0.92, 0.92),
            StrokePath(horn, False, 0.72, 0.92),
            StrokePath(tip, True, 0.72, 0.95),
            StrokePath(w1, False, 0.58, 0.72),
            StrokePath(w2, False, 0.50, 0.52),
        ],
        aspect=0.96,
        shadow_rx_ratio=0.72,
    )


def _shape_gpu_chip() -> ShapeSpec:
    """GPU / 处理器芯片（倒角方形封装 + 四周 20 根金属引脚 + 内部硅 Die 框）。"""
    pkg = sample_roundrect(0.0, 0.0, 1.46, 1.46, 0.14)
    die = sample_roundrect(0.0, 0.0, 0.98, 0.98, 0.07)
    strokes = [StrokePath(die, True, 0.52, 0.45)]
    pin_pos = [-0.48, -0.24, 0.0, 0.24, 0.48]
    for p in pin_pos:
        strokes.append(StrokePath(np.array([(p, 0.73), (p, 0.96)], dtype=np.float32), False, 0.85, 0.92))
        strokes.append(StrokePath(np.array([(p, -0.73), (p, -0.96)], dtype=np.float32), False, 0.85, 0.92))
        strokes.append(StrokePath(np.array([(-0.73, p), (-0.96, p)], dtype=np.float32), False, 0.85, 0.92))
        strokes.append(StrokePath(np.array([(0.73, p), (0.96, p)], dtype=np.float32), False, 0.85, 0.92))
    # 右上角倒角方向标记
    strokes.append(StrokePath(np.array([(-0.62, 0.52), (-0.52, 0.62)], dtype=np.float32), False, 0.65, 0.75))
    return ShapeSpec(
        name="gpu_chip",
        body_loops=[pkg],
        part_overlays=[PartOverlay(pkg, hatch_shadow=True, fill_tone=38)],
        detail_strokes=strokes,
        aspect=1.0,
        shadow_rx_ratio=0.82,
        fill_yrange=(-0.73, 0.73),
    )


def _shape_cooling_unit() -> ShapeSpec:
    """液冷散热模块 / 换热器（主体水箱 + 顶部双进出水管接口 + 内部鳍片横线）。"""
    tank = sample_roundrect(0.0, -0.10, 1.40, 1.54, 0.12)
    pipe_l = sample_roundrect(-0.34, 0.80, 0.24, 0.30, 0.04)
    pipe_r = sample_roundrect(0.34, 0.80, 0.24, 0.30, 0.04)
    strokes = []
    for fy in (-0.64, -0.44, -0.24, 0.34, 0.52):
        strokes.append(StrokePath(np.array([(-0.56, fy), (-0.40, fy)], dtype=np.float32), False, 0.55, 0.55))
        strokes.append(StrokePath(np.array([(0.40, fy), (0.56, fy)], dtype=np.float32), False, 0.55, 0.55))
    return ShapeSpec(
        name="cooling_unit",
        body_loops=[tank],
        accessory_loops=[pipe_l, pipe_r],
        part_overlays=[
            PartOverlay(pipe_l, hatch_shadow=True, fill_tone=34, stroke_weight=0.88),
            PartOverlay(pipe_r, hatch_shadow=True, fill_tone=34, stroke_weight=0.88),
            PartOverlay(tank, hatch_shadow=True, fill_tone=38, stroke_weight=1.0),
        ],
        detail_strokes=strokes,
        aspect=0.86,
        shadow_rx_ratio=0.76,
        fill_yrange=(-0.87, 0.67),
    )


def _shape_server_rack() -> ShapeSpec:
    body = sample_roundrect(0.0, 0.0, 1.18, 1.68, 0.10)
    strokes = []
    for y in (-0.42, 0.0, 0.42):
        strokes.append(StrokePath(np.array([(-0.56, y), (0.56, y)], dtype=np.float32), False, 0.65, 0.78))
    for y in (-0.62, -0.21, 0.21, 0.62):
        strokes.append(StrokePath(sample_ellipse(-0.36, y, 0.055, 0.055, 14), True, 0.65, 0.90))
        strokes.append(StrokePath(np.array([(0.05, y), (0.38, y)], dtype=np.float32), False, 0.60, 0.72))
    return ShapeSpec(
        name="server_rack",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=37)],
        detail_strokes=strokes,
        aspect=0.76,
        shadow_rx_ratio=0.70,
        fill_yrange=(-0.84, 0.84),
    )


def _shape_cloud_node() -> ShapeSpec:
    d = (
        "M -0.58,-0.52 L 0.58,-0.52 "
        "C 0.84,-0.52 0.98,-0.32 0.96,-0.08 "
        "C 0.94,0.14 0.76,0.28 0.54,0.28 "
        "C 0.52,0.58 0.26,0.78 -0.04,0.76 "
        "C -0.32,0.74 -0.52,0.54 -0.56,0.28 "
        "C -0.82,0.26 -0.98,0.06 -0.96,-0.18 "
        "C -0.94,-0.38 -0.78,-0.52 -0.58,-0.52 Z"
    )
    body = parse_svg_path(d, 18)[0][0]
    inner_arc = sample_arc(-0.04, 0.22, 0.34, 0.34, 110, 175, 12)
    return ShapeSpec(
        name="cloud_node",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=38)],
        detail_strokes=[StrokePath(inner_arc, False, 0.55, 0.55)],
        aspect=1.35,
        shadow_rx_ratio=0.88,
        fill_yrange=(-0.52, 0.76),
    )


def _shape_lightning() -> ShapeSpec:
    pts = [(0.16, 0.96), (-0.58, 0.04), (-0.06, 0.04), (-0.22, -0.96), (0.60, -0.04), (0.06, -0.04)]
    body = sample_rounded_poly(pts, 0.04, 4)
    return ShapeSpec(
        name="lightning",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=40)],
        aspect=0.72,
        shadow_rx_ratio=0.58,
    )


def _shape_flame() -> ShapeSpec:
    d = (
        "M 0.04,0.96 "
        "C 0.42,0.52 0.74,0.16 0.70,-0.32 "
        "C 0.66,-0.74 0.36,-0.96 0.0,-0.96 "
        "C -0.40,-0.96 -0.72,-0.70 -0.72,-0.28 "
        "C -0.72,0.04 -0.52,0.28 -0.34,0.46 "
        "C -0.36,0.22 -0.22,0.14 -0.14,0.22 "
        "C -0.22,0.50 -0.12,0.78 0.04,0.96 Z"
    )
    body = parse_svg_path(d, 16)[0][0]
    core = parse_svg_path("M 0.0,-0.12 C 0.24,-0.32 0.32,-0.62 0.16,-0.78 C 0.04,-0.88 -0.18,-0.82 -0.26,-0.62 C -0.32,-0.44 -0.16,-0.26 0.0,-0.12 Z", 12)[0][0]
    return ShapeSpec(
        name="flame",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=38)],
        detail_strokes=[StrokePath(core, True, 0.62, 0.72)],
        aspect=0.78,
        shadow_rx_ratio=0.60,
    )


def _shape_gear() -> ShapeSpec:
    teeth = 8
    r_in, r_out = 0.66, 0.94
    pts = []
    for k in range(teeth):
        a0 = 2 * math.pi * k / teeth
        step = 2 * math.pi / teeth
        for frac, rad in [(0.0, r_in), (0.18, r_in), (0.28, r_out), (0.56, r_out), (0.66, r_in)]:
            a = a0 + step * frac
            pts.append((math.cos(a) * rad, math.sin(a) * rad))
    body = sample_rounded_poly(pts, 0.03, 3)
    hole = sample_ellipse(0.0, 0.0, 0.30, 0.30, 32)
    return ShapeSpec(
        name="gear",
        body_loops=[body],
        part_overlays=[PartOverlay(body, hatch_shadow=True, fill_tone=37)],
        detail_strokes=[StrokePath(hole, True, 0.85, 0.90)],
        aspect=1.0,
        shadow_rx_ratio=0.76,
    )


def _shape_heart() -> ShapeSpec:
    d = (
        "M 0,0.48 "
        "C 0.22,0.88 0.82,0.86 0.94,0.34 "
        "C 1.04,-0.12 0.56,-0.56 0,-0.96 "
        "C -0.56,-0.56 -1.04,-0.12 -0.94,0.34 "
        "C -0.82,0.86 -0.22,0.88 0,0.48 Z"
    )
    body = parse_svg_path(d, 20)[0][0]
    return ShapeSpec(name="heart", body_loops=[body], part_overlays=[PartOverlay(body)], aspect=1.06, fill_yrange=(-0.94, 0.78))


def _shape_hourglass() -> ShapeSpec:
    pts = [
        (-0.68, 0.92), (0.68, 0.92), (0.68, 0.74), (0.14, 0.06), (0.14, -0.06),
        (0.68, -0.74), (0.68, -0.92), (-0.68, -0.92), (-0.68, -0.74),
        (-0.14, -0.06), (-0.14, 0.06), (-0.68, 0.74),
    ]
    body = sample_rounded_poly(pts, 0.06, 5)
    return ShapeSpec(name="hourglass", body_loops=[body], part_overlays=[PartOverlay(body)], aspect=0.76, fill_yrange=(-0.92, 0.92))


def _shape_shield() -> ShapeSpec:
    d = "M 0,0.96 L 0.82,0.68 C 0.86,0.02 0.58,-0.62 0,-0.96 C -0.58,-0.62 -0.86,0.02 -0.82,0.68 Z"
    body = parse_svg_path(d, 18)[0][0]
    return ShapeSpec(name="shield", body_loops=[body], part_overlays=[PartOverlay(body)], aspect=0.88, fill_yrange=(-0.96, 0.96))


def _shape_coin_stack() -> ShapeSpec:
    overlays = []
    for k, cy in enumerate([-0.54, -0.18, 0.18, 0.54]):
        rim = sample_roundrect(0.0, cy - 0.10, 1.32, 0.24, 0.06)
        top = sample_ellipse(0.0, cy + 0.04, 0.66, 0.22, 36)
        overlays.append(PartOverlay(rim, True, 34, 0.88))
        overlays.append(PartOverlay(top, False, 44, 0.92))
    outer = sample_roundrect(0.0, 0.0, 1.32, 1.48, 0.16)
    return ShapeSpec(name="coin_stack", body_loops=[outer], part_overlays=overlays, aspect=0.88, shadow_rx_ratio=0.78)


def _shape_coffee_bean() -> ShapeSpec:
    body = rotate_pts(sample_ellipse(0.0, 0.0, 0.68, 0.92, 56), -18.0)
    seam = rotate_pts(sample_cubic((0.0, 0.88), (-0.22, 0.34), (0.22, -0.34), (0.0, -0.88), 20), -18.0)
    return ShapeSpec(name="coffee_bean", body_loops=[body], part_overlays=[PartOverlay(body)], detail_strokes=[StrokePath(seam, False, 0.85, 0.88)], aspect=0.82)


def _shape_beaker_drip() -> ShapeSpec:
    pts = [(-0.56, 0.96), (0.72, 0.96), (0.94, 0.78), (0.78, 0.58), (0.72, -0.96), (-0.72, -0.96), (-0.78, 0.58), (-0.64, 0.74)]
    body = sample_rounded_poly(pts, [0.06, 0.06, 0.04, 0.05, 0.12, 0.12, 0.06, 0.05], 6)
    return ShapeSpec(name="beaker_drip", body_loops=[body], part_overlays=[PartOverlay(body)], aspect=0.78, fill_yrange=(-0.96, 0.96))


def _shape_house() -> ShapeSpec:
    pts = [(0.0, 0.94), (0.92, 0.18), (0.72, 0.18), (0.72, -0.88), (-0.72, -0.88), (-0.72, 0.18), (-0.92, 0.18)]
    body = sample_rounded_poly(pts, 0.05, 4)
    door = sample_roundrect(0.0, -0.52, 0.36, 0.68, 0.04)
    return ShapeSpec(name="house", body_loops=[body], part_overlays=[PartOverlay(body)], detail_strokes=[StrokePath(door, True, 0.65, 0.75)], aspect=1.0, fill_yrange=(-0.88, 0.92))


def _shape_document() -> ShapeSpec:
    pts = [(-0.68, 0.94), (0.30, 0.94), (0.68, 0.56), (0.68, -0.94), (-0.68, -0.94)]
    body = sample_rounded_poly(pts, 0.06, 5)
    fold = np.array([(0.30, 0.94), (0.30, 0.56), (0.68, 0.56)], dtype=np.float32)
    lines = [StrokePath(np.array([(-0.42, y), (0.42 if y < 0.3 else 0.12, y)], dtype=np.float32), False, 0.58, 0.72) for y in (0.36, 0.08, -0.20, -0.48)]
    return ShapeSpec(name="document", body_loops=[body], part_overlays=[PartOverlay(body)], detail_strokes=[StrokePath(fold, False, 0.75, 0.88)] + lines, aspect=0.78)


def _shape_battery_notch() -> ShapeSpec:
    pts = [(-0.08, 0.96), (0.86, 0.96), (0.86, -0.96), (-0.86, -0.96), (-0.86, 0.52), (-0.08, 0.52)]
    body = sample_rounded_poly(pts, [0.09, 0.09, 0.09, 0.09, 0.09, 0.05], 7)
    return ShapeSpec(name="battery_notch", body_loops=[body], part_overlays=[PartOverlay(body)], aspect=0.72, fill_yrange=(-0.96, 0.96))


def _shape_peg_person() -> ShapeSpec:
    """仅当用户文案明确提到“人物/角色/群体”时调用！切勿滥用于非人物题材。"""
    # 圆底梯形躯干
    t_pts = [(-0.34, 0.08), (0.34, 0.08), (0.66, -0.74)]
    for i in range(15):
        a = math.pi * (i / 14.0)
        t_pts.append((math.cos(a) * 0.66, -0.74 - math.sin(a) * 0.22))
    torso = np.array(t_pts, dtype=np.float32)
    head = sample_ellipse(0.0, 0.52, 0.54, 0.54, 48)
    return ShapeSpec(
        name="peg_person",
        body_loops=[torso, head],
        part_overlays=[
            PartOverlay(torso, hatch_shadow=True, fill_tone=36, stroke_weight=1.0),
            PartOverlay(head, hatch_shadow=True, fill_tone=38, stroke_weight=1.0),
        ],
        aspect=0.68,
        face_anchor=(-0.12, 0.52, 0.42),
        shadow_rx_ratio=0.72,
    )


def _shape_clean_card() -> ShapeSpec:
    body = sample_roundrect(0.0, 0.0, 1.56, 1.88, 0.14)
    return ShapeSpec(name="clean_card", body_loops=[body], part_overlays=[PartOverlay(body)], aspect=0.78, fill_yrange=(-0.94, 0.94))


BUILTIN_SHAPES = {
    "apple": _shape_apple,
    "grape_cluster": _shape_grape_cluster,
    "water_drop": _shape_water_drop,
    "leaf": _shape_leaf,
    "citrus": _shape_citrus,
    "planet_earth": _shape_planet_earth,
    "satellite": _shape_satellite,
    "rocket": _shape_rocket,
    "radar_dish": _shape_radar_dish,
    "gpu_chip": _shape_gpu_chip,
    "cooling_unit": _shape_cooling_unit,
    "server_rack": _shape_server_rack,
    "cloud_node": _shape_cloud_node,
    "lightning": _shape_lightning,
    "flame": _shape_flame,
    "gear": _shape_gear,
    "heart": _shape_heart,
    "hourglass": _shape_hourglass,
    "shield": _shape_shield,
    "coin_stack": _shape_coin_stack,
    "coffee_bean": _shape_coffee_bean,
    "beaker_drip": _shape_beaker_drip,
    "house": _shape_house,
    "document": _shape_document,
    "battery_notch": _shape_battery_notch,
    "peg_person": _shape_peg_person,
    "clean_card": _shape_clean_card,
}


def _primitive_to_pts(p: Dict[str, Any]) -> Tuple[np.ndarray, bool]:
    kind = str(p.get("type", "polygon")).lower()
    if kind == "circle":
        return sample_ellipse(float(p.get("cx", 0)), float(p.get("cy", 0)), float(p.get("r", 0.5)), float(p.get("r", 0.5)), int(p.get("steps", 44))), True
    if kind == "ellipse":
        return sample_ellipse(float(p.get("cx", 0)), float(p.get("cy", 0)), float(p.get("rx", 0.5)), float(p.get("ry", 0.4)), int(p.get("steps", 44)), rot_deg=float(p.get("rot", 0))), True
    if kind == "arc":
        return sample_arc(float(p.get("cx", 0)), float(p.get("cy", 0)), float(p.get("rx", 0.5)), float(p.get("ry", 0.5)), float(p.get("a0", 0)), float(p.get("a1", 180)), int(p.get("steps", 24)), rot_deg=float(p.get("rot", 0))), False
    if kind in ("rect", "roundrect"):
        arr = sample_roundrect(float(p.get("cx", 0)), float(p.get("cy", 0)), float(p.get("w", 1.0)), float(p.get("h", 1.0)), float(p.get("r", 0.08)))
        if abs(float(p.get("rot", 0))) > 1e-4:
            arr = rotate_pts(arr, float(p["rot"]), float(p.get("cx", 0)), float(p.get("cy", 0)))
        return arr, True
    if kind == "polyline":
        return np.array([(float(q[0]), float(q[1])) for q in p["pts"]], dtype=np.float32), False
    # polygon
    pts = [(float(q[0]), float(q[1])) for q in p["pts"]]
    rad = float(p.get("radius", 0.0))
    return (sample_rounded_poly(pts, rad) if rad > 1e-4 else np.array(pts, dtype=np.float32)), True


def resolve_shape(shape_cfg: Union[str, Dict[str, Any]]) -> ShapeSpec:
    """
    万能造型解析入口：
      1. 传字符串 -> 从 27 种内置跨领域原型中取（如 "apple", "grape_cluster", "satellite", "gpu_chip"）
      2. 传字典 -> 支持标准 SVG path (`svg_path`, `detail_svg_paths`, `accessory_svg_paths`, `svg_y_down`)
         或任意图元列表 (`parts`, `details`)，甚至基于内置原型追加 `extra_details`！
    """
    if isinstance(shape_cfg, str):
        fn = BUILTIN_SHAPES.get(shape_cfg, _shape_clean_card)
        return fn()

    if "base" in shape_cfg and shape_cfg["base"] in BUILTIN_SHAPES:
        spec = BUILTIN_SHAPES[shape_cfg["base"]]()
    else:
        spec = ShapeSpec(
            name=str(shape_cfg.get("name", "custom")),
            aspect=float(shape_cfg.get("aspect", 1.0)),
            shadow_rx_ratio=float(shape_cfg.get("shadow_rx_ratio", 0.72)),
        )

    flip_y = bool(shape_cfg.get("svg_y_down", False))

    if "svg_path" in shape_cfg and shape_cfg["svg_path"]:
        paths = shape_cfg["svg_path"]
        if isinstance(paths, str):
            paths = [paths]
        for d in paths:
            for arr, closed in parse_svg_path(d, curve_steps=20, flip_y=flip_y):
                if closed or len(arr) >= 3:
                    spec.body_loops.append(arr)
                    spec.part_overlays.append(PartOverlay(arr, hatch_shadow=True, fill_tone=38))

    for d in shape_cfg.get("accessory_svg_paths", []):
        for arr, _ in parse_svg_path(d, curve_steps=16, flip_y=flip_y):
            spec.accessory_loops.append(arr)
            spec.part_overlays.append(PartOverlay(arr, hatch_shadow=True, fill_tone=42, stroke_weight=0.86))

    for item in shape_cfg.get("detail_svg_paths", []):
        if isinstance(item, str):
            d, w, a = item, 0.70, 0.84
        else:
            d, w, a = item["d"], float(item.get("weight", 0.70)), float(item.get("alpha", 0.84))
        for arr, closed in parse_svg_path(d, curve_steps=16, flip_y=flip_y):
            spec.detail_strokes.append(StrokePath(arr, closed=closed, weight=w, alpha=a))

    for p in shape_cfg.get("parts", []):
        arr, closed = _primitive_to_pts(p)
        if closed:
            spec.body_loops.append(arr)
            spec.part_overlays.append(PartOverlay(
                arr,
                hatch_shadow=bool(p.get("hatch_shadow", True)),
                fill_tone=int(p.get("fill_tone", 38)),
                stroke_weight=float(p.get("weight", 1.0)),
            ))
        else:
            spec.detail_strokes.append(StrokePath(arr, False, float(p.get("weight", 0.8)), float(p.get("alpha", 0.9))))

    for d_item in shape_cfg.get("details", []):
        arr, closed = _primitive_to_pts(d_item)
        spec.detail_strokes.append(StrokePath(arr, closed, float(d_item.get("weight", 0.65)), float(d_item.get("alpha", 0.82))))

    if shape_cfg.get("auto_normalize", "base" not in shape_cfg):
        spec = _normalize_shape_arrays(spec)

    if "aspect" in shape_cfg:
        spec.aspect = float(shape_cfg["aspect"])
    if "rot_deg" in shape_cfg and abs(float(shape_cfg["rot_deg"])) > 1e-4:
        rd = float(shape_cfg["rot_deg"])
        spec.body_loops = [rotate_pts(a, rd) for a in spec.body_loops]
        spec.accessory_loops = [rotate_pts(a, rd) for a in spec.accessory_loops]
        for po in spec.part_overlays:
            po.pts = rotate_pts(po.pts, rd)
        for st in spec.detail_strokes:
            st.pts = rotate_pts(st.pts, rd)

    return spec


def list_builtin_shapes() -> List[str]:
    return sorted(BUILTIN_SHAPES.keys())
