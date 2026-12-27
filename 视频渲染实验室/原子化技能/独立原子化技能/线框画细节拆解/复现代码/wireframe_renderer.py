# -*- coding: utf-8 -*-
"""High-precision dark CAD wireframe & translucent slice renderer.

Features:
  - Strictly solid non-gradient matte background + subtle deterministic film grain
  - Dual-projection 4x4 Camera3D (isometric orthographic & true perspective)
  - Supersampled anti-aliasing (SSAA 1.5x / 2.0x) via INTER_AREA downsample
  - Same-frame dual-sigma separable HDR selective Gaussian bloom (0 px offset)
  - World-phase-locked +-45 deg pen-hatch fills (Mat-D)
  - Unified HUD library (Mat-E): top-left notch tags, left-bar bilingual badges,
    rounded pointer callout cards, CAD calipers, 8-handle selection boxes,
    and Elastic-Comet trailing highlighter tables with real-time inverted bold text
"""
import math
import os
from typing import Dict, List, Optional, Sequence, Tuple
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from easing_and_motion import clamp, lerp, lerp_color
from mesh_core import PartMesh, clip_edge_array_by_plane, extract_silhouette_segments, slice_segments_by_plane

_FONT_CACHE: Dict[Tuple[str, int], ImageFont.FreeTypeFont] = {}
_GRAIN_CACHE: Dict[Tuple[int, int], np.ndarray] = {}


def get_font(size: int, bold: bool = False, mono: bool = False) -> ImageFont.FreeTypeFont:
    size = max(8, int(round(size)))
    key = (f"{'b' if bold else 'r'}_{'m' if mono else 's'}", size)
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    if mono:
        cands = [
            r"C:\Windows\Fonts\consolab.ttf" if bold else r"C:\Windows\Fonts\consola.ttf",
            r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\msyhbd.ttc",
        ]
    else:
        cands = [
            r"C:\Windows\Fonts\msyhbd.ttc" if bold else r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\Dengb.ttf" if bold else r"C:\Windows\Fonts\Deng.ttf",
            r"C:\Windows\Fonts\simhei.ttf",
        ]
    font = None
    for p in cands:
        if os.path.exists(p):
            try:
                font = ImageFont.truetype(p, size)
                break
            except Exception:
                pass
    if font is None:
        font = ImageFont.load_default()
    _FONT_CACHE[key] = font
    return font


def _get_grain(h: int, w: int, amp: float = 1.25) -> np.ndarray:
    key = (h, w)
    g = _GRAIN_CACHE.get(key)
    if g is None:
        rng = np.random.default_rng(20261207)
        g = rng.uniform(-amp, amp, size=(h, w, 1)).astype(np.float32)
        _GRAIN_CACHE[key] = g
    return g


class Camera3D:
    """Right-handed Z-up 3D camera supporting orthographic isometric & perspective modes."""

    def __init__(self, width: int, height: int, mode: str = "ortho",
                 yaw_deg: float = -38.0, pitch_deg: float = 32.0,
                 target: Tuple[float, float, float] = (0.0, 0.0, 0.0),
                 zoom: float = 1.0, ortho_span: float = 8.0,
                 dist: float = 11.0, fov_deg: float = 36.0,
                 screen_offset: Tuple[float, float] = (0.0, 0.0)):
        self.w = float(width)
        self.h = float(height)
        self.mode = mode
        self.target = np.array(target, dtype=np.float32)
        self.zoom = max(0.05, float(zoom))
        self.ortho_span = float(ortho_span)
        self.dist = max(0.5, float(dist))
        self.fov_deg = float(fov_deg)
        self.cx = self.w * 0.5 + screen_offset[0] * self.w
        self.cy = self.h * 0.5 + screen_offset[1] * self.h

        yaw = math.radians(yaw_deg)
        pitch = math.radians(pitch_deg)
        # Camera offset direction FROM target TO eye (Z-up)
        cp, sp = math.cos(pitch), math.sin(pitch)
        cy, sy = math.cos(yaw), math.sin(yaw)
        # When yaw=0, eye is on -Y looking toward +Y
        self.eye_dir = np.array([sy * cp, -cy * cp, sp], dtype=np.float32)
        self.eye_dir /= max(1e-8, float(np.linalg.norm(self.eye_dir)))
        self.forward = -self.eye_dir
        world_up = np.array([0.0, 0.0, 1.0], dtype=np.float32)
        if abs(float(np.dot(self.forward, world_up))) > 0.995:
            world_up = np.array([0.0, 1.0, 0.0], dtype=np.float32)
        self.right = np.cross(self.forward, world_up)
        self.right /= max(1e-8, float(np.linalg.norm(self.right)))
        self.up = np.cross(self.right, self.forward)
        self.eye = self.target + self.eye_dir * self.dist
        self.base_px = min(self.w, self.h)
        self.focal = (self.h * 0.5) / math.tan(math.radians(self.fov_deg * 0.5)) * self.zoom

    def project_points(self, pts: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """Project (N,3) world points -> ((N,2) pixel XY, (N,) camera depth along forward)."""
        pts = np.asarray(pts, dtype=np.float32)
        rel = pts - (self.eye if self.mode == "persp" else self.target)
        x_cam = rel @ self.right
        y_cam = rel @ self.up
        z_cam = rel @ self.forward
        if self.mode == "ortho":
            s = (self.base_px / self.ortho_span) * self.zoom
            sx = self.cx + x_cam * s
            sy = self.cy - y_cam * s
            return np.stack([sx, sy], axis=-1), z_cam
        else:
            zc = np.maximum(z_cam, 0.15)
            sx = self.cx + (x_cam / zc) * self.focal
            sy = self.cy - (y_cam / zc) * self.focal
            return np.stack([sx, sy], axis=-1), z_cam

    def project_one(self, p: Sequence[float]) -> Tuple[float, float, float]:
        xy, z = self.project_points(np.array([p], dtype=np.float32))
        return float(xy[0, 0]), float(xy[0, 1]), float(z[0])

    def clip_segments_near(self, segs: np.ndarray, z_near: float = 0.25) -> np.ndarray:
        if self.mode == "ortho" or len(segs) == 0:
            return segs
        p0, p1 = segs[:, 0, :], segs[:, 1, :]
        z0 = (p0 - self.eye) @ self.forward - z_near
        z1 = (p1 - self.eye) @ self.forward - z_near
        both = (z0 >= 0) & (z1 >= 0)
        c01 = (z0 >= 0) & (z1 < 0)
        c10 = (z0 < 0) & (z1 >= 0)
        out = []
        if np.any(both):
            out.append(segs[both])
        if np.any(c01):
            u = (z0[c01] / (z0[c01] - z1[c01]))[:, None]
            out.append(np.stack([p0[c01], p0[c01] + u * (p1[c01] - p0[c01])], axis=1))
        if np.any(c10):
            u = (z0[c10] / (z0[c10] - z1[c10]))[:, None]
            out.append(np.stack([p0[c10] + u * (p1[c10] - p0[c10]), p1[c10]], axis=1))
        return np.concatenate(out, axis=0) if out else np.zeros((0, 2, 3), dtype=np.float32)


class FrameCanvas:
    """Supersampled RGB + HDR selective glow buffer canvas (strictly solid non-gradient bg)."""

    def __init__(self, out_w: int, out_h: int, ssaa: float, palette: dict, bg_rgb: Optional[Sequence[int]] = None):
        self.out_w = int(out_w)
        self.out_h = int(out_h)
        self.ssaa = float(ssaa)
        self.w = int(round(out_w * ssaa))
        self.h = int(round(out_h * ssaa))
        self.pal = palette
        bg = np.array(bg_rgb if bg_rgb is not None else palette["bg_solid"], dtype=np.float32)
        self.img = np.empty((self.h, self.w, 3), dtype=np.float32)
        self.img[:, :] = bg
        self.glow = np.zeros((self.h, self.w, 3), dtype=np.float32)
        self._u8_tmp = None

    def s(self, v: float) -> float:
        return v * self.ssaa

    def _blend_poly(self, pts_xy: np.ndarray, color: Sequence[int], alpha: float, glow_k: float = 0.0,
                    clip_rect: Optional[Tuple[int, int, int, int]] = None):
        if alpha <= 0.004 or len(pts_xy) < 3:
            return
        ipts = np.round(pts_xy).astype(np.int32)
        x0 = max(0, int(ipts[:, 0].min()) - 1)
        y0 = max(0, int(ipts[:, 1].min()) - 1)
        x1 = min(self.w, int(ipts[:, 0].max()) + 2)
        y1 = min(self.h, int(ipts[:, 1].max()) + 2)
        if clip_rect is not None:
            x0 = max(x0, clip_rect[0])
            y0 = max(y0, clip_rect[1])
            x1 = min(x1, clip_rect[2])
            y1 = min(y1, clip_rect[3])
        if x1 <= x0 or y1 <= y0:
            return
        loc = ipts - np.array([[x0, y0]], dtype=np.int32)
        mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
        cv2.fillPoly(mask, [loc], 255, lineType=cv2.LINE_AA)
        mf = (mask.astype(np.float32) * (alpha / 255.0))[:, :, None]
        col = np.array(color, dtype=np.float32)[None, None, :]
        roi = self.img[y0:y1, x0:x1]
        roi[:] = roi * (1.0 - mf) + col * mf
        if glow_k > 0.005:
            self.glow[y0:y1, x0:x1] += col * (mf * glow_k)

    def fill_rect(self, x0: float, y0: float, x1: float, y1: float, color: Sequence[int],
                  alpha: float = 1.0, glow_k: float = 0.0, radius: float = 0.0):
        ix0, iy0, ix1, iy1 = int(round(x0)), int(round(y0)), int(round(x1)), int(round(y1))
        if radius <= 1.0:
            cx0, cy0 = max(0, ix0), max(0, iy0)
            cx1, cy1 = min(self.w, ix1), min(self.h, iy1)
            if cx1 <= cx0 or cy1 <= cy0:
                return
            col = np.array(color, dtype=np.float32)
            if alpha >= 0.995:
                self.img[cy0:cy1, cx0:cx1] = col
            else:
                roi = self.img[cy0:cy1, cx0:cx1]
                roi[:] = roi * (1.0 - alpha) + col * alpha
            if glow_k > 0.005:
                self.glow[cy0:cy1, cx0:cx1] += col * (alpha * glow_k)
        else:
            poly = _rounded_rect_pts(x0, y0, x1, y1, radius)
            self._blend_poly(poly, color, alpha, glow_k)

    def stroke_rect(self, x0: float, y0: float, x1: float, y1: float, color: Sequence[int],
                    width: float = 1.0, alpha: float = 1.0, glow_k: float = 0.0, radius: float = 0.0):
        if radius <= 1.0:
            pts = np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dtype=np.float32)
        else:
            pts = _rounded_rect_pts(x0, y0, x1, y1, radius)
        self.draw_polyline_2d(pts, color, width, alpha, glow_k, closed=True)

    def draw_line_2d(self, p0, p1, color: Sequence[int], width: float = 1.0,
                     alpha: float = 1.0, glow_k: float = 0.0, dashed: bool = False,
                     dash_len: float = 6.0, gap_len: float = 5.0,
                     clip_rect: Optional[Tuple[int, int, int, int]] = None):
        if alpha <= 0.004:
            return
        x0, y0 = float(p0[0]), float(p0[1])
        x1, y1 = float(p1[0]), float(p1[1])
        if dashed:
            dx, dy = x1 - x0, y1 - y0
            L = math.hypot(dx, dy)
            if L < 0.5:
                return
            ux, uy = dx / L, dy / L
            pos = 0.0
            step = max(2.0, (dash_len + gap_len) * self.ssaa)
            dl = max(1.0, dash_len * self.ssaa)
            while pos < L:
                e = min(L, pos + dl)
                self.draw_line_2d((x0 + ux * pos, y0 + uy * pos), (x0 + ux * e, y0 + uy * e),
                                  color, width, alpha, glow_k, dashed=False, clip_rect=clip_rect)
                pos += step
            return

        pad = int(math.ceil(width * self.ssaa)) + 3
        bx0 = max(0, int(math.floor(min(x0, x1))) - pad)
        by0 = max(0, int(math.floor(min(y0, y1))) - pad)
        bx1 = min(self.w, int(math.ceil(max(x0, x1))) + pad)
        by1 = min(self.h, int(math.ceil(max(y0, y1))) + pad)
        if clip_rect is not None:
            bx0, by0 = max(bx0, clip_rect[0]), max(by0, clip_rect[1])
            bx1, by1 = min(bx1, clip_rect[2]), min(by1, clip_rect[3])
        if bx1 <= bx0 or by1 <= by0:
            return
        shift = 4
        mult = 1 << shift
        q0 = (int(round((x0 - bx0) * mult)), int(round((y0 - by0) * mult)))
        q1 = (int(round((x1 - bx0) * mult)), int(round((y1 - by0) * mult)))
        th = max(1, int(round(width * self.ssaa)))
        mask = np.zeros((by1 - by0, bx1 - bx0), dtype=np.uint8)
        cv2.line(mask, q0, q1, 255, thickness=th, lineType=cv2.LINE_AA, shift=shift)
        # Scale sub-pixel opacity if width * ssaa < 1.0
        sub_a = clamp(width * self.ssaa, 0.25, 1.0) if (width * self.ssaa) < 1.0 else 1.0
        mf = (mask.astype(np.float32) * (alpha * sub_a / 255.0))[:, :, None]
        col = np.array(color, dtype=np.float32)[None, None, :]
        roi = self.img[by0:by1, bx0:bx1]
        roi[:] = roi * (1.0 - mf) + col * mf
        if glow_k > 0.005:
            self.glow[by0:by1, bx0:bx1] += col * (mf * glow_k)

    def draw_segments_batch_2d(self, p0s: np.ndarray, p1s: np.ndarray, color: Sequence[int],
                               width: float = 1.0, alpha: float = 1.0, glow_k: float = 0.0,
                               clip_rect: Optional[Tuple[int, int, int, int]] = None):
        """Fast batched AA rasterization for hundreds/thousands of equal-style line segments."""
        if alpha <= 0.004 or len(p0s) == 0:
            return
        mask = np.zeros((self.h, self.w), dtype=np.uint8)
        th = max(1, int(round(width * self.ssaa)))
        shift = 3
        mult = 1 << shift
        a0 = np.round(p0s * mult).astype(np.int32)
        a1 = np.round(p1s * mult).astype(np.int32)
        lim_w = (self.w + 200) * mult
        lim_h = (self.h + 200) * mult
        for i in range(len(a0)):
            x0, y0 = int(a0[i, 0]), int(a0[i, 1])
            x1, y1 = int(a1[i, 0]), int(a1[i, 1])
            if (x0 < -200 * mult and x1 < -200 * mult) or (x0 > lim_w and x1 > lim_w):
                continue
            if (y0 < -200 * mult and y1 < -200 * mult) or (y0 > lim_h and y1 > lim_h):
                continue
            cv2.line(mask, (x0, y0), (x1, y1), 255, thickness=th, lineType=cv2.LINE_AA, shift=shift)
        if clip_rect is not None:
            cx0, cy0, cx1, cy1 = clip_rect
            sub = mask[cy0:cy1, cx0:cx1]
            sub_a = clamp(width * self.ssaa, 0.28, 1.0) if (width * self.ssaa) < 1.0 else 1.0
            mf = (sub.astype(np.float32) * (alpha * sub_a / 255.0))[:, :, None]
            col = np.array(color, dtype=np.float32)[None, None, :]
            roi = self.img[cy0:cy1, cx0:cx1]
            roi[:] = roi * (1.0 - mf) + col * mf
            if glow_k > 0.005:
                self.glow[cy0:cy1, cx0:cx1] += col * (mf * glow_k)
        else:
            nz = np.nonzero(mask)
            if len(nz[0]) == 0:
                return
            y0, y1 = int(nz[0].min()), int(nz[0].max()) + 1
            x0, x1 = int(nz[1].min()), int(nz[1].max()) + 1
            sub_a = clamp(width * self.ssaa, 0.28, 1.0) if (width * self.ssaa) < 1.0 else 1.0
            mf = (mask[y0:y1, x0:x1].astype(np.float32) * (alpha * sub_a / 255.0))[:, :, None]
            col = np.array(color, dtype=np.float32)[None, None, :]
            roi = self.img[y0:y1, x0:x1]
            roi[:] = roi * (1.0 - mf) + col * mf
            if glow_k > 0.005:
                self.glow[y0:y1, x0:x1] += col * (mf * glow_k)

    def draw_polyline_2d(self, pts: np.ndarray, color: Sequence[int], width: float = 1.0,
                         alpha: float = 1.0, glow_k: float = 0.0, closed: bool = False,
                         dashed: bool = False, dash_len: float = 6.0, gap_len: float = 5.0,
                         clip_rect: Optional[Tuple[int, int, int, int]] = None):
        if len(pts) < 2 or alpha <= 0.004:
            return
        n = len(pts)
        cnt = n if closed else n - 1
        for i in range(cnt):
            self.draw_line_2d(pts[i], pts[(i + 1) % n], color, width, alpha, glow_k,
                              dashed=dashed, dash_len=dash_len, gap_len=gap_len, clip_rect=clip_rect)

    def draw_circle_2d(self, cx: float, cy: float, r: float, color: Sequence[int],
                       alpha: float = 1.0, glow_k: float = 0.0, filled: bool = True, width: float = 1.0):
        if alpha <= 0.004 or r <= 0.1:
            return
        rr = r * self.ssaa
        pad = int(math.ceil(rr + width * self.ssaa)) + 3
        x0, y0 = max(0, int(cx) - pad), max(0, int(cy) - pad)
        x1, y1 = min(self.w, int(cx) + pad), min(self.h, int(cy) + pad)
        if x1 <= x0 or y1 <= y0:
            return
        mask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
        shift = 3
        mult = 1 << shift
        th = -1 if filled else max(1, int(round(width * self.ssaa)))
        cv2.circle(mask, (int(round((cx - x0) * mult)), int(round((cy - y0) * mult))),
                   max(1, int(round(rr * mult))), 255, thickness=th, lineType=cv2.LINE_AA, shift=shift)
        mf = (mask.astype(np.float32) * (alpha / 255.0))[:, :, None]
        col = np.array(color, dtype=np.float32)[None, None, :]
        roi = self.img[y0:y1, x0:x1]
        roi[:] = roi * (1.0 - mf) + col * mf
        if glow_k > 0.005:
            self.glow[y0:y1, x0:x1] += col * (mf * glow_k)

    def fill_hatched_poly(self, pts_xy: np.ndarray, bg_color: Sequence[int], hatch_color: Sequence[int],
                          spacing: float = 5.5, angle_deg: float = -45.0, alpha: float = 1.0,
                          line_w: float = 0.85, bg_alpha: float = 0.92):
        """Mat-D: world-phase-locked diagonal architectural pen-hatch polygon fill."""
        if len(pts_xy) < 3 or alpha <= 0.004:
            return
        ipts = np.round(pts_xy).astype(np.int32)
        x0 = max(0, int(ipts[:, 0].min()) - 1)
        y0 = max(0, int(ipts[:, 1].min()) - 1)
        x1 = min(self.w, int(ipts[:, 0].max()) + 2)
        y1 = min(self.h, int(ipts[:, 1].max()) + 2)
        if x1 <= x0 or y1 <= y0:
            return
        loc = ipts - np.array([[x0, y0]], dtype=np.int32)
        pmask = np.zeros((y1 - y0, x1 - x0), dtype=np.uint8)
        cv2.fillPoly(pmask, [loc], 255, lineType=cv2.LINE_AA)
        pmf = (pmask.astype(np.float32) / 255.0) * alpha
        roi = self.img[y0:y1, x0:x1]
        bc = np.array(bg_color, dtype=np.float32)[None, None, :]
        roi[:] = roi * (1.0 - pmf[:, :, None] * bg_alpha) + bc * (pmf[:, :, None] * bg_alpha)

        # World-phase-locked hatch stripes via analytic distance field (ultra-clean, zero jitter!)
        yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
        rad = math.radians(angle_deg)
        proj = xx * math.cos(rad) + yy * math.sin(rad)
        sp = max(2.0, spacing * self.ssaa)
        lw = max(0.5, line_w * self.ssaa * 0.5)
        dist = np.abs(((proj + sp * 0.5) % sp) - sp * 0.5)
        h_alpha = np.clip((lw + 0.65 - dist) / 1.1, 0.0, 1.0) * pmf
        hc = np.array(hatch_color, dtype=np.float32)[None, None, :]
        roi[:] = roi * (1.0 - h_alpha[:, :, None]) + hc * h_alpha[:, :, None]

    # ---------- 3D World Grids (lines fade smoothly, background stays pure flat solid!) ----------
    def draw_iso_grid(self, cam: Camera3D, span: float = 16.0, step: float = 1.0, z: float = 0.0,
                      major_every: int = 4, alpha_scale: float = 1.0,
                      clip_rect: Optional[Tuple[int, int, int, int]] = None):
        minor_segs, major_segs = [], []
        n = int(span / step)
        for k in range(-n, n + 1):
            c = k * step
            target = major_segs if (k % major_every == 0) else minor_segs
            target.append(([c, -span, z], [c, span, z]))
            target.append(([-span, c, z], [span, c, z]))
        for segs, col, lw, al in (
            (minor_segs, self.pal["grid_minor"], 0.75, 0.72 * alpha_scale),
            (major_segs, self.pal["grid_major"], 0.95, 0.85 * alpha_scale),
        ):
            if not segs:
                continue
            arr = cam.clip_segments_near(np.array(segs, dtype=np.float32))
            if len(arr) == 0:
                continue
            p0, _ = cam.project_points(arr[:, 0, :])
            p1, _ = cam.project_points(arr[:, 1, :])
            self.draw_segments_batch_2d(p0, p1, col, lw, al, clip_rect=clip_rect)

    def draw_ortho_micro_grid(self, spacing_px: float = 18.0, major_every: int = 4,
                              clip_rect: Optional[Tuple[int, int, int, int]] = None, alpha: float = 0.75):
        sp = spacing_px * self.ssaa
        x0, y0, x1, y1 = clip_rect if clip_rect else (0, 0, self.w, self.h)
        min_p0, min_p1, maj_p0, maj_p1 = [], [], [], []
        kx = 0
        x = float(x0)
        while x <= x1:
            (maj_p0 if kx % major_every == 0 else min_p0).append([x, y0])
            (maj_p1 if kx % major_every == 0 else min_p1).append([x, y1])
            x += sp
            kx += 1
        ky = 0
        y = float(y0)
        while y <= y1:
            (maj_p0 if ky % major_every == 0 else min_p0).append([x0, y])
            (maj_p1 if ky % major_every == 0 else min_p1).append([x1, y])
            y += sp
            ky += 1
        if min_p0:
            self.draw_segments_batch_2d(np.array(min_p0), np.array(min_p1), self.pal["grid_minor"], 0.65, 0.60 * alpha, clip_rect=clip_rect)
        if maj_p0:
            self.draw_segments_batch_2d(np.array(maj_p0), np.array(maj_p1), self.pal["grid_major"], 0.85, 0.75 * alpha, clip_rect=clip_rect)

    def draw_persp_floor_grid(self, cam: Camera3D, x_span: float = 18.0, y_min: float = -4.0,
                              y_max: float = 34.0, step: float = 1.2, z: float = 0.0, alpha: float = 0.88):
        # Depth-banded horizontal & longitudinal lines for clean distance fade (zero bg gradient!)
        bands = 5
        ys = np.linspace(y_min, y_max, bands + 1)
        for bi in range(bands):
            ya, yb = float(ys[bi]), float(ys[bi + 1])
            fade = (1.0 - (bi / bands) ** 1.15) * alpha
            if fade < 0.05:
                continue
            segs = []
            x = -x_span
            while x <= x_span + 1e-4:
                segs.append(([x, ya, z], [x, yb, z]))
                x += step
            y = math.ceil(ya / step) * step
            while y < yb - 1e-4:
                segs.append(([-x_span, y, z], [x_span, y, z]))
                y += step
            arr = cam.clip_segments_near(np.array(segs, dtype=np.float32))
            if len(arr) > 0:
                p0, _ = cam.project_points(arr[:, 0, :])
                p1, _ = cam.project_points(arr[:, 1, :])
                self.draw_segments_batch_2d(p0, p1, self.pal["grid_major"], 0.82, fade)

    # ---------- 3D PartMesh Rendering ----------
    def draw_part_mesh(self, cam: Camera3D, part: PartMesh, offset=(0.0, 0.0, 0.0),
                       opacity: float = 1.0, show_silhouette: bool = True,
                       slice_plane: Optional[Tuple[np.ndarray, float, bool]] = None,
                       clip_rect: Optional[Tuple[int, int, int, int]] = None,
                       override_edge_color: Optional[Sequence[int]] = None,
                       override_fill_color: Optional[Sequence[int]] = None,
                       override_glow: Optional[float] = None,
                       wire_only: bool = False):
        if opacity <= 0.005:
            return
        off = np.array(offset, dtype=np.float32)
        pal = self.pal
        v_world = part.verts + off if len(part.verts) > 0 else part.verts

        # Resolve material colors
        mat = part.mat
        if mat == "matte_solid":
            ecol = pal["edge_dim"]
            fcol = pal["solid_left"]
            glow_k = 0.0
        elif mat == "wire_dim":
            ecol = pal["edge_dim"]
            fcol = pal["solid_right"]
            glow_k = 0.0
        elif mat == "wire_mid":
            ecol = pal["edge_mid"]
            fcol = pal["solid_right"]
            glow_k = 0.0
        elif mat == "wire_bright":
            ecol = pal["edge_bright"]
            fcol = pal["solid_left"]
            glow_k = 0.12
        elif mat in ("glow_primary", "glass_primary"):
            ecol = pal["primary_glow"] if mat == "glow_primary" else pal["primary"]
            fcol = pal["primary"]
            glow_k = part.glow if part.glow > 0 else (0.72 if mat == "glow_primary" else 0.42)
        elif mat in ("glow_secondary", "glass_secondary"):
            ecol = pal["secondary"]
            fcol = pal["secondary"]
            glow_k = part.glow if part.glow > 0 else 0.78
        elif mat == "glow_stress":
            ecol = pal["stress_glow"]
            fcol = pal["stress"]
            glow_k = part.glow if part.glow > 0 else 0.58
        else:
            ecol = pal["edge_bright"]
            fcol = pal["solid_left"]
            glow_k = part.glow

        if override_edge_color is not None:
            ecol = override_edge_color
        if override_fill_color is not None:
            fcol = override_fill_color
        if override_glow is not None:
            glow_k = override_glow

        # 1. Faces (painter sorted back-to-front)
        if not wire_only and len(part.faces) > 0 and part.fill_alpha > 0.005:
            proj_v, depths = cam.project_points(v_world)
            fn = part.face_normals
            f = part.faces
            # Backface culling for opaque matte_solid
            if mat == "matte_solid":
                # Keep front-facing triangles (normal facing eye_dir)
                view_dot = fn @ cam.eye_dir
                vis_mask = view_dot > -0.05
            else:
                vis_mask = np.ones(len(f), dtype=bool)
            if slice_plane is not None:
                sn, sd, keep_neg = slice_plane
                fc = (v_world[f[:, 0]] + v_world[f[:, 1]] + v_world[f[:, 2]]) / 3.0
                fs = fc @ sn - sd
                vis_mask &= (fs <= 0.0) if keep_neg else (fs >= 0.0)
            vis_idx = np.nonzero(vis_mask)[0]
            if len(vis_idx) > 0:
                f_depths = (depths[f[vis_idx, 0]] + depths[f[vis_idx, 1]] + depths[f[vis_idx, 2]]) / 3.0
                order = vis_idx[np.argsort(-f_depths)]  # far to near
                light_top = np.array(pal["solid_top"], dtype=np.float32)
                light_left = np.array(pal["solid_left"], dtype=np.float32)
                light_right = np.array(pal["solid_right"], dtype=np.float32)
                fa = part.fill_alpha * opacity
                for fi in order:
                    a, b, c = int(f[fi, 0]), int(f[fi, 1]), int(f[fi, 2])
                    if cam.mode == "persp" and (depths[a] < 0.2 or depths[b] < 0.2 or depths[c] < 0.2):
                        continue
                    tri_xy = proj_v[[a, b, c]]
                    if mat == "matte_solid" and override_fill_color is None:
                        n = fn[fi]
                        if n[2] > 0.55:
                            col = light_top
                        elif n[0] - n[1] < 0:
                            col = light_left
                        else:
                            col = light_right
                        # gentle smooth shading for curved cylinders/towers
                        if abs(n[2]) <= 0.55:
                            l_dir = np.array([-0.55, -0.65, 0.52], dtype=np.float32)
                            l_dir /= np.linalg.norm(l_dir)
                            k = clamp(float(np.dot(n, l_dir)) * 0.5 + 0.5, 0.0, 1.0)
                            col = light_right * (1.0 - k) + light_top * k
                        self._blend_poly(tri_xy, col, fa, 0.0, clip_rect)
                    else:
                        n = fn[fi]
                        k = 0.65 + 0.35 * clamp(abs(float(n[2])) * 0.8 + float(n[0] * -0.3 + 0.2), 0.0, 1.0)
                        col = (fcol[0] * k, fcol[1] * k, fcol[2] * k)
                        self._blend_poly(tri_xy, col, fa, glow_k * 0.28, clip_rect)

        # 2. Accent quads (Mat-A rooftop emerald stripe & doorway)
        if not wire_only and part.accent_quads:
            ac = pal["primary"]
            for q in part.accent_quads:
                qw = q + off
                # simple backface check
                qn = np.cross(qw[1] - qw[0], qw[2] - qw[0])
                if float(np.dot(qn, cam.eye_dir)) >= -0.02:
                    qxy, qz = cam.project_points(qw)
                    if cam.mode == "ortho" or np.all(qz > 0.2):
                        self._blend_poly(qxy, ac, 0.92 * opacity, 0.42 * opacity, clip_rect)

        # 3. Extra architectural wireframe detail lines (windows, ribs, fence, stent struts)
        if len(part.extra_lines) > 0:
            ex = part.extra_lines + off
            if slice_plane is not None:
                ex = clip_edge_array_by_plane(ex, slice_plane[0], slice_plane[1], slice_plane[2])
            ex = cam.clip_segments_near(ex)
            if len(ex) > 0:
                p0, _ = cam.project_points(ex[:, 0, :])
                p1, _ = cam.project_points(ex[:, 1, :])
                ec = ecol if mat != "matte_solid" else pal["edge_dim"]
                ea = (part.edge_alpha * 0.82 if mat == "matte_solid" else part.edge_alpha) * opacity
                eg = glow_k * opacity if mat != "matte_solid" else 0.0
                self.draw_segments_batch_2d(p0, p1, ec, part.line_w * (0.78 if mat == "matte_solid" else 1.0), ea, eg, clip_rect)

        # 4. Feature crease/boundary edges + dynamic silhouette edges
        seg_list = []
        if len(part.edges) > 0:
            e = part.edges
            seg_list.append(np.stack([v_world[e[:, 0]], v_world[e[:, 1]]], axis=1))
        if show_silhouette and len(part.sil_edges) > 0:
            ss = extract_silhouette_segments(part, cam.eye_dir, off)
            if len(ss) > 0:
                seg_list.append(ss)
        if seg_list:
            all_segs = np.concatenate(seg_list, axis=0)
            if slice_plane is not None:
                all_segs = clip_edge_array_by_plane(all_segs, slice_plane[0], slice_plane[1], slice_plane[2])
            all_segs = cam.clip_segments_near(all_segs)
            if len(all_segs) > 0:
                p0, _ = cam.project_points(all_segs[:, 0, :])
                p1, _ = cam.project_points(all_segs[:, 1, :])
                if part.dashed:
                    for i in range(len(p0)):
                        self.draw_line_2d(p0[i], p1[i], ecol, part.line_w, part.edge_alpha * opacity, glow_k * opacity,
                                          dashed=True, dash_len=5.5, gap_len=4.5, clip_rect=clip_rect)
                else:
                    self.draw_segments_batch_2d(p0, p1, ecol, part.line_w, part.edge_alpha * opacity, glow_k * opacity, clip_rect)

        # 5. Accent glowing lines (cooling tower lip / dome waist ring — front-half culled for solid cylinders!)
        if len(part.accent_lines) > 0:
            al_raw = part.accent_lines + off
            if mat == "matte_solid" and len(part.verts) > 0:
                cxy = (part.verts[:, :2] + off[:2]).mean(axis=0)
                mids = 0.5 * (al_raw[:, 0, :2] + al_raw[:, 1, :2]) - cxy
                ed2 = cam.eye_dir[:2]
                # Keep top rim (near max Z) completely, cull rear half of lower waist rings
                z_max = float((part.verts[:, 2] + off[2]).max())
                is_top_lip = (0.5 * (al_raw[:, 0, 2] + al_raw[:, 1, 2])) >= (z_max - 0.08)
                front_mask = is_top_lip | ((mids @ ed2) >= -0.05)
                al_raw = al_raw[front_mask]
            al = cam.clip_segments_near(al_raw)
            if len(al) > 0:
                p0, _ = cam.project_points(al[:, 0, :])
                p1, _ = cam.project_points(al[:, 1, :])
                self.draw_segments_batch_2d(p0, p1, pal["primary_glow"], 2.0, 0.94 * opacity, 0.52 * opacity, clip_rect)

        # 6. Cross-section exact intersection glowing loop
        if slice_plane is not None:
            inter = slice_segments_by_plane(part, slice_plane[0], slice_plane[1], off)
            inter = cam.clip_segments_near(inter)
            if len(inter) > 0:
                p0, _ = cam.project_points(inter[:, 0, :])
                p1, _ = cam.project_points(inter[:, 1, :])
                self.draw_segments_batch_2d(p0, p1, pal["secondary"], 2.2, 0.98 * opacity, 0.95 * opacity, clip_rect)

    # ---------- Crisp PIL/FreeType Text Rendering ----------
    def draw_text(self, x: float, y: float, text: str, size: float, color: Sequence[int],
                  bold: bool = False, mono: bool = False, anchor: str = "lt",
                  alpha: float = 1.0, glow_k: float = 0.0, tracking: float = 0.0,
                  clip_rect: Optional[Tuple[int, int, int, int]] = None) -> Tuple[float, float]:
        if not text or alpha <= 0.004:
            return (0.0, 0.0)
        font = get_font(max(8, int(round(size * self.ssaa))), bold=bold, mono=mono)
        tr = tracking * self.ssaa
        if tr > 0.1 and len(text) > 1:
            widths = [font.getlength(ch) for ch in text]
            tw = sum(widths) + tr * (len(text) - 1)
            bb = font.getbbox("Ag中")
            th = max(1, bb[3] - bb[1])
            oy = bb[1]
        else:
            bb = font.getbbox(text)
            tw = max(1.0, float(bb[2] - bb[0]))
            th = max(1.0, float(bb[3] - bb[1]))
            ox, oy = bb[0], bb[1]

        pad = 6
        bw, bh = int(math.ceil(tw)) + pad * 2, int(math.ceil(th)) + pad * 2
        if anchor[0] == "c" or anchor[0] == "m":
            px = x - tw * 0.5
        elif anchor[0] == "r":
            px = x - tw
        else:
            px = x
        if len(anchor) > 1 and anchor[1] in ("c", "m"):
            py = y - th * 0.5
        elif len(anchor) > 1 and anchor[1] == "b":
            py = y - th
        else:
            py = y

        ix = int(round(px)) - pad
        iy = int(round(py)) - pad
        cx0 = max(0, ix)
        cy0 = max(0, iy)
        cx1 = min(self.w, ix + bw)
        cy1 = min(self.h, iy + bh)
        if clip_rect is not None:
            cx0, cy0 = max(cx0, clip_rect[0]), max(cy0, clip_rect[1])
            cx1, cy1 = min(cx1, clip_rect[2]), min(cy1, clip_rect[3])
        if cx1 <= cx0 or cy1 <= cy0:
            return (tw, th)

        tmp = Image.new("L", (bw, bh), 0)
        dr = ImageDraw.Draw(tmp)
        if tr > 0.1 and len(text) > 1:
            cur_x = float(pad)
            for ch, cw in zip(text, widths):
                dr.text((cur_x, pad - oy), ch, fill=255, font=font)
                cur_x += cw + tr
        else:
            dr.text((pad - ox, pad - oy), text, fill=255, font=font)
        arr = np.asarray(tmp, dtype=np.float32)[(cy0 - iy):(cy1 - iy), (cx0 - ix):(cx1 - ix)]
        mf = (arr * (alpha / 255.0))[:, :, None]
        col = np.array(color, dtype=np.float32)[None, None, :]
        roi = self.img[cy0:cy1, cx0:cx1]
        roi[:] = roi * (1.0 - mf) + col * mf
        if glow_k > 0.005:
            self.glow[cy0:cy1, cx0:cx1] += col * (mf * glow_k)
        return (tw, th)

    def draw_skewed_text(self, origin_xy: Tuple[float, float], u_vec: Tuple[float, float],
                         v_vec: Tuple[float, float], text: str, size: float,
                         color: Sequence[int], alpha: float = 0.85, bold: bool = False):
        """Render ground-plane isometric skewed bilingual caption (like U06 bottom label)."""
        if not text or alpha <= 0.01:
            return
        font = get_font(max(10, int(round(size * self.ssaa * 1.4))), bold=bold)
        bb = font.getbbox(text)
        tw = max(4, int(math.ceil(bb[2] - bb[0])) + 16)
        th = max(4, int(math.ceil(bb[3] - bb[1])) + 12)
        im = Image.new("L", (tw, th), 0)
        ImageDraw.Draw(im).text((8 - bb[0], 6 - bb[1]), text, fill=255, font=font)
        src = np.array([[0, 0], [tw, 0], [0, th]], dtype=np.float32)
        ox, oy = origin_xy
        ux, uy = u_vec
        vx, vy = v_vec
        dst = np.array([
            [ox, oy],
            [ox + ux * (tw / 1.4), oy + uy * (tw / 1.4)],
            [ox + vx * (th / 1.4), oy + vy * (th / 1.4)],
        ], dtype=np.float32)
        M = cv2.getAffineTransform(src, dst)
        warped = cv2.warpAffine(np.asarray(im, dtype=np.float32), M, (self.w, self.h),
                                flags=cv2.INTER_LINEAR, borderValue=0.0)
        nz = np.nonzero(warped > 1.0)
        if len(nz[0]) == 0:
            return
        y0, y1 = int(nz[0].min()), int(nz[0].max()) + 1
        x0, x1 = int(nz[1].min()), int(nz[1].max()) + 1
        mf = (warped[y0:y1, x0:x1] * (alpha / 255.0))[:, :, None]
        col = np.array(color, dtype=np.float32)[None, None, :]
        roi = self.img[y0:y1, x0:x1]
        roi[:] = roi * (1.0 - mf) + col * mf

    # ---------- Unified Mat-E HUD Components ----------
    def draw_notch_tag(self, cx: float, cy: float, text: str, font_size: float = 15.0,
                       anchor_xy: Optional[Tuple[float, float]] = None,
                       border_color: Optional[Sequence[int]] = None,
                       notch_color: Optional[Sequence[int]] = None,
                       text_color: Optional[Sequence[int]] = None,
                       min_w: float = 0.0, pad_x: float = 18.0, pad_y: float = 9.0,
                       alpha: float = 1.0, glow_k: float = 0.35,
                       elbow_mode: str = "vertical",
                       clip_rect: Optional[Tuple[int, int, int, int]] = None):
        """Signature dark callout card with top-left triangle notch ◤ + crisp stem + anchor dot."""
        if alpha <= 0.01:
            return
        pal = self.pal
        bc = border_color if border_color is not None else pal["primary"]
        nc = notch_color if notch_color is not None else bc
        tc = text_color if text_color is not None else pal["white_hi"]
        font = get_font(max(9, int(round(font_size * self.ssaa))), bold=False)
        bb = font.getbbox(text)
        tw = bb[2] - bb[0]
        th = bb[3] - bb[1]
        bw = max(min_w * self.ssaa, tw + pad_x * 2 * self.ssaa)
        bh = th + pad_y * 2 * self.ssaa
        x0, y0 = cx - bw * 0.5, cy - bh * 0.5
        x1, y1 = cx + bw * 0.5, cy + bh * 0.5

        if anchor_xy is not None:
            ax, ay = anchor_xy
            if elbow_mode == "vertical":
                sx = clamp(ax, x0 + 6 * self.ssaa, x1 - 6 * self.ssaa)
                sy = y1 if ay >= y1 else y0
                self.draw_line_2d((sx, sy), (ax, ay), bc, 1.15, 0.88 * alpha, glow_k * 0.4, clip_rect=clip_rect)
            else:
                sx = x1 if ax > cx else x0
                mid_x = sx + (18 * self.ssaa if ax > cx else -18 * self.ssaa)
                self.draw_line_2d((sx, cy), (mid_x, cy), bc, 1.05, 0.82 * alpha, 0.0, clip_rect=clip_rect)
                self.draw_line_2d((mid_x, cy), (ax, ay), bc, 1.05, 0.82 * alpha, 0.0, clip_rect=clip_rect)
            self.draw_circle_2d(ax, ay, 3.6, nc, 0.96 * alpha, glow_k * 0.9)

        # Clipped rect box
        box_poly = np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dtype=np.float32)
        self._blend_poly(box_poly, (7, 9, 9), 0.92 * alpha, 0.0, clip_rect)
        self.draw_polyline_2d(box_poly, bc, 1.15, 0.92 * alpha, glow_k * 0.35, closed=True, clip_rect=clip_rect)
        # Signature top-left triangle notch ◤
        ns = min(bh * 0.34, 11.0 * self.ssaa)
        tri = np.array([[x0, y0], [x0 + ns, y0], [x0, y0 + ns]], dtype=np.float32)
        self._blend_poly(tri, nc, 0.98 * alpha, glow_k * 0.85, clip_rect)
        self.draw_text(cx, cy, text, font_size, tc, anchor="mm", alpha=alpha, glow_k=0.06, clip_rect=clip_rect)

    def draw_bar_badge(self, cx: float, cy: float, zh: str, en: str = "",
                       scale: float = 1.0, alpha: float = 1.0, glow_k: float = 0.65,
                       reveal_u: float = 1.0):
        """Signature glowing left vertical bar | 「Title」 + wide-tracked English subtitle (U05)."""
        if alpha <= 0.01 or reveal_u <= 0.01:
            return
        pal = self.pal
        zh_sz = 26.0 * scale
        en_sz = 10.5 * scale
        fz = get_font(int(round(zh_sz * self.ssaa)), bold=True)
        zbb = fz.getbbox(zh)
        zw = zbb[2] - zbb[0]
        zh_h = zbb[3] - zbb[1]
        bar_w = 4.2 * scale * self.ssaa
        gap = 10.0 * scale * self.ssaa
        total_w = bar_w + gap + zw
        bx = cx - total_w * 0.5
        bar_h = zh_h + (16.0 * scale * self.ssaa if en else 4.0 * scale * self.ssaa)
        clip_r = (int(bx - 4), int(cy - bar_h), int(bx + total_w * reveal_u + 16), int(cy + bar_h))
        self.fill_rect(bx, cy - bar_h * 0.5, bx + bar_w, cy + bar_h * 0.5,
                       pal["primary_glow"], alpha=0.98 * alpha, glow_k=glow_k * 1.15)
        tx = bx + bar_w + gap
        ty_zh = cy - (6.0 * scale * self.ssaa if en else 0.0)
        self.draw_text(tx, ty_zh, zh, zh_sz, pal["primary_glow"], bold=True, anchor="lm",
                       alpha=alpha, glow_k=glow_k * 0.42, clip_rect=clip_r)
        if en:
            self.draw_text(tx + 2 * self.ssaa, cy + 14.0 * scale * self.ssaa, en, en_sz,
                           pal["text_muted"], bold=False, anchor="lm", alpha=0.88 * alpha,
                           tracking=2.6 * scale, clip_rect=clip_r)

    def draw_pointer_card(self, x0: float, y0: float, x1: float, y1: float,
                          pointer_y: Optional[float] = None, pointer_side: str = "left",
                          pointer_size: float = 16.0, radius: float = 12.0,
                          border_color: Optional[Sequence[int]] = None,
                          alpha: float = 1.0, fill_alpha: float = 0.94):
        """Rounded dark matte floating card with triangular side speech pointer (U01 / U04)."""
        if alpha <= 0.01:
            return
        bc = border_color if border_color is not None else self.pal["edge_bright"]
        poly = _rounded_rect_pts(x0, y0, x1, y1, radius * self.ssaa)
        if pointer_y is not None:
            ps = pointer_size * self.ssaa
            py = clamp(pointer_y, y0 + radius * self.ssaa + ps, y1 - radius * self.ssaa - ps)
            out_pts = []
            inserted = False
            for i in range(len(poly)):
                p = poly[i]
                q = poly[(i + 1) % len(poly)]
                out_pts.append(p)
                if not inserted and pointer_side == "left" and abs(p[0] - x0) < 1.0 and abs(q[0] - x0) < 1.0:
                    if p[1] >= py >= q[1]:
                        out_pts.append([x0, py + ps * 0.72])
                        out_pts.append([x0 - ps, py])
                        out_pts.append([x0, py - ps * 0.72])
                        inserted = True
                elif not inserted and pointer_side == "top" and abs(p[1] - y0) < 1.0 and abs(q[1] - y0) < 1.0:
                    px = clamp(pointer_y, x0 + radius * self.ssaa + ps, x1 - radius * self.ssaa - ps)
                    if p[0] <= px <= q[0]:
                        out_pts.append([px - ps * 0.72, y0])
                        out_pts.append([px, y0 - ps])
                        out_pts.append([px + ps * 0.72, y0])
                        inserted = True
            poly = np.array(out_pts, dtype=np.float32)
        self._blend_poly(poly, (6, 8, 8), fill_alpha * alpha, 0.0)
        self.draw_polyline_2d(poly, bc, 1.25, 0.88 * alpha, 0.12 * alpha, closed=True)

    def draw_selection_box_8handles(self, x0: float, y0: float, x1: float, y1: float,
                                    color: Sequence[int], alpha: float = 1.0, handle_r: float = 3.5):
        """CAD selection frame with 8 square corner/midpoint drag handles (U04)."""
        self.stroke_rect(x0, y0, x1, y1, color, width=1.6, alpha=0.95 * alpha, glow_k=0.55 * alpha)
        mx, my = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
        hs = handle_r * self.ssaa
        for hx, hy in ((x0, y0), (mx, y0), (x1, y0), (x1, my), (x1, y1), (mx, y1), (x0, y1), (x0, my)):
            self.fill_rect(hx - hs, hy - hs, hx + hs, hy + hs, (6, 10, 8), alpha=alpha)
            self.stroke_rect(hx - hs, hy - hs, hx + hs, hy + hs, color, width=1.4, alpha=alpha, glow_k=0.5)

    def draw_cad_caliper(self, p0: Tuple[float, float], p1: Tuple[float, float],
                         text: str, text_side: str = "left", font_size: float = 17.0,
                         alpha: float = 1.0, color: Optional[Sequence[int]] = None):
        """Architectural dimension caliper bracket with angled tick marks (U03)."""
        if alpha <= 0.01:
            return
        col = color if color is not None else self.pal["edge_bright"]
        self.draw_line_2d(p0, p1, col, 1.15, 0.85 * alpha)
        tk = 9.0 * self.ssaa
        for px, py in (p0, p1):
            self.draw_line_2d((px - tk * 0.9, py - tk * 0.45), (px + tk * 0.6, py + tk * 0.35), col, 1.1, 0.82 * alpha)
        mx, my = 0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1])
        if text_side == "left":
            self.draw_text(mx - 14 * self.ssaa, my, text, font_size, self.pal["white_hi"],
                           bold=False, mono=False, anchor="rm", alpha=alpha, glow_k=0.14)
        else:
            self.draw_text(mx + 14 * self.ssaa, my, text, font_size, self.pal["white_hi"],
                           bold=False, mono=False, anchor="lm", alpha=alpha, glow_k=0.14)

    def draw_elastic_table(self, x0: float, y0: float, x1: float, y1: float,
                           headers: Sequence[str], rows: Sequence[Sequence[str]],
                           visible_rows: float,
                           hl_head: Optional[float], hl_tail: Optional[float],
                           title: str = "", subtitle: str = "", footer: str = "",
                           show_border: bool = True, radius: float = 12.0,
                           alpha: float = 1.0, row_font_scale: float = 1.0,
                           col_split: float = 0.36, hl_strength: float = 1.0,
                           stress_flash: float = 0.0):
        """Spreadsheet table with Elastic-Comet trailing highlight ribbon & real-time inverted dark text."""
        if alpha <= 0.01:
            return
        pal = self.pal
        w = x1 - x0
        h = y1 - y0
        if show_border:
            self.fill_rect(x0, y0, x1, y1, (5, 7, 7), alpha=0.95 * alpha, radius=radius * self.ssaa)
            self.stroke_rect(x0, y0, x1, y1, pal["edge_dim"], width=1.15, alpha=0.88 * alpha, radius=radius * self.ssaa)

        pad_top = 10.0 * self.ssaa
        cur_y = y0 + pad_top
        if title:
            self.draw_text(x0 + w * 0.5, cur_y + 11 * self.ssaa, title, 18.0 * row_font_scale,
                           pal["primary_glow"], bold=True, anchor="mm", alpha=alpha, glow_k=0.35)
            cur_y += 24 * self.ssaa
        if subtitle:
            self.draw_text(x0 + w * 0.5, cur_y + 6 * self.ssaa, subtitle, 10.5 * row_font_scale,
                           pal["text_muted"], anchor="mm", alpha=0.85 * alpha)
            cur_y += 17 * self.ssaa

        foot_h = 22 * self.ssaa if footer else 6 * self.ssaa
        hdr_h = max(20 * self.ssaa, 26 * self.ssaa * row_font_scale)
        body_y0 = cur_y + hdr_h
        body_h = max(20.0, (y1 - foot_h) - body_y0)
        nrows = max(1, len(rows))
        row_h = body_h / nrows

        c1_x = x0 + w * (col_split * 0.5)
        c2_x = x0 + w * (col_split + (1.0 - col_split) * 0.5)
        div_x = x0 + w * col_split

        # Headers
        hdr_sz = clamp(row_h / self.ssaa * 0.72, 10.0, 14.5)
        self.draw_text(c1_x, cur_y + hdr_h * 0.5, headers[0], hdr_sz, pal["text_main"],
                       bold=True, anchor="mm", alpha=0.92 * alpha)
        if len(headers) > 1:
            self.draw_text(c2_x, cur_y + hdr_h * 0.5, headers[1], hdr_sz, pal["text_main"],
                           bold=True, anchor="mm", alpha=0.92 * alpha)
        self.draw_line_2d((x0 + 2, body_y0), (x1 - 2, body_y0), pal["edge_dim"], 1.0, 0.82 * alpha)
        self.draw_line_2d((div_x, cur_y + 2), (div_x, y1 - foot_h), pal["grid_minor"], 0.75, 0.55 * alpha)

        # Bar highlight color (optional subtle stress amber pulse on concluding odd-decimal moment)
        bar_col = lerp_color(pal["table_bar"], pal["stress"], stress_flash)
        rf_sz = clamp(row_h / self.ssaa * 0.76, 8.8, 13.8)
        n_vis = int(math.ceil(clamp(visible_rows, 0.0, float(nrows))))

        for ri in range(n_vis):
            ry0 = body_y0 + ri * row_h
            ry1 = ry0 + row_h
            ryc = 0.5 * (ry0 + ry1)
            row_a = clamp(visible_rows - ri, 0.0, 1.0) * alpha

            # Compute elastic-comet highlight weight in [0, 1]
            hw = 0.0
            if hl_head is not None and hl_tail is not None and hl_strength > 0.01:
                lo = min(hl_head, hl_tail)
                hi = max(hl_head, hl_tail)
                span = max(0.01, hi - lo)
                if span < 0.35:
                    dist = abs(ri - hl_head)
                    if dist < 0.55:
                        hw = 1.0
                    elif dist < 1.35:
                        hw = clamp(1.0 - (dist - 0.55) / 0.80, 0.0, 1.0) * 0.35
                else:
                    if lo - 0.6 <= ri <= hi + 0.6:
                        # Brightest near hl_head, smooth exponential wake toward hl_tail
                        d_from_head = abs(ri - hl_head)
                        norm_d = clamp(d_from_head / max(0.8, span + 0.6), 0.0, 1.0)
                        hw = (1.0 - norm_d ** 1.35) * 0.96
                        if abs(ri - hl_head) < 0.65:
                            hw = 1.0
                hw *= hl_strength

            if hw > 0.02:
                self.fill_rect(x0 + 1, ry0, x1 - 1, ry1, bar_col, alpha=hw * row_a,
                               glow_k=(0.58 if hw > 0.85 else 0.25 * hw) * row_a)
            elif ri > 0:
                self.draw_line_2d((x0 + 2, ry0), (x1 - 2, ry0), pal["grid_minor"], 0.65, 0.52 * row_a)

            # High-contrast real-time inverted black bold text when highlighted!
            is_inv = hw > 0.52
            tcol = pal["text_invert"] if is_inv else pal["text_main"]
            tbold = is_inv
            ta = (1.0 if is_inv else 0.86) * row_a
            row_vals = rows[ri]
            self.draw_text(c1_x, ryc, str(row_vals[0]), rf_sz, tcol, bold=tbold, mono=True, anchor="mm", alpha=ta)
            if len(row_vals) > 1:
                self.draw_text(c2_x, ryc, str(row_vals[1]), rf_sz, tcol, bold=tbold, mono=True, anchor="mm", alpha=ta)

        if footer:
            self.draw_text(x0 + w * 0.5, y1 - foot_h * 0.48, footer, 9.8 * row_font_scale,
                           pal["text_muted"], anchor="mm", alpha=0.78 * alpha)

    # ---------- Finalize with Dual-Sigma Selective HDR Bloom + SSAA Downsample ----------
    def finalize(self, bloom_cfg: Optional[dict] = None, defocus_sigma: float = 0.0) -> np.ndarray:
        bc = bloom_cfg or {"tight_sigma": 2.4, "tight_gain": 0.56, "wide_sigma": 9.5, "wide_gain": 0.30, "grain_amp": 1.2}
        out = self.img.copy()

        # Fast separable 2-scale selective bloom from same-frame glow buffer (0 px offset!)
        if float(self.glow.max()) > 1.0:
            w2, h2 = max(4, self.w // 2), max(4, self.h // 2)
            w4, h4 = max(4, self.w // 4), max(4, self.h // 4)
            g2 = cv2.resize(self.glow, (w2, h2), interpolation=cv2.INTER_AREA)
            ts = max(0.5, bc["tight_sigma"] * self.ssaa * 0.5)
            b_tight = cv2.GaussianBlur(g2, (0, 0), sigmaX=ts, sigmaY=ts)
            b_tight = cv2.resize(b_tight, (self.w, self.h), interpolation=cv2.INTER_LINEAR)

            g4 = cv2.resize(g2, (w4, h4), interpolation=cv2.INTER_AREA)
            ws = max(1.0, bc["wide_sigma"] * self.ssaa * 0.25)
            b_wide = cv2.GaussianBlur(g4, (0, 0), sigmaX=ws, sigmaY=ws)
            b_wide = cv2.resize(b_wide, (self.w, self.h), interpolation=cv2.INTER_LINEAR)

            out += b_tight * bc["tight_gain"] + b_wide * bc["wide_gain"]

        # Soft filmic highlight roll-off above 238 so neon cores keep hue instead of hard clipping
        over = np.maximum(0.0, out - 236.0)
        out = np.where(out > 236.0, 236.0 + 19.0 * (over / (over + 26.0)), out)

        if defocus_sigma > 0.25:
            ds = defocus_sigma * self.ssaa
            out = cv2.GaussianBlur(out, (0, 0), sigmaX=ds, sigmaY=ds, borderType=cv2.BORDER_REPLICATE)

        if self.w != self.out_w or self.h != self.out_h:
            out = cv2.resize(out, (self.out_w, self.out_h), interpolation=cv2.INTER_AREA)

        # Subtle deterministic non-gradient film micro-grain
        amp = float(bc.get("grain_amp", 1.2))
        if amp > 0.05:
            out += _get_grain(self.out_h, self.out_w, amp)

        return np.clip(out, 0.0, 255.0).astype(np.uint8)


def _rounded_rect_pts(x0: float, y0: float, x1: float, y1: float, r: float, segs: int = 6) -> np.ndarray:
    r = min(max(0.0, r), (x1 - x0) * 0.45, (y1 - y0) * 0.45)
    corners = [
        (x1 - r, y0 + r, -math.pi * 0.5, 0.0),
        (x1 - r, y1 - r, 0.0, math.pi * 0.5),
        (x0 + r, y1 - r, math.pi * 0.5, math.pi),
        (x0 + r, y0 + r, math.pi, math.pi * 1.5),
    ]
    pts = []
    for cx, cy, a0, a1 in corners:
        for k in range(segs):
            a = a0 + (a1 - a0) * (k / max(1, segs - 1))
            pts.append([cx + r * math.cos(a), cy + r * math.sin(a)])
    return np.array(pts, dtype=np.float32)
