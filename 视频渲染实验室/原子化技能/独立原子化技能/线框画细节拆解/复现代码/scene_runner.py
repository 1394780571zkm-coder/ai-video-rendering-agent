# -*- coding: utf-8 -*-
"""Declarative 3D Wireframe Detail Teardown Video Renderer (M1-M7).

Pure Python (numpy + opencv + pillow + imageio-ffmpeg). Zero Node.js/browser deps.
Strictly enforces:
  - Solid non-gradient matte background (bg_mode="solid_matte")
  - Zero unauthorized audio (-an)
  - Zero watermarks, test IDs, or burned-in long subtitles
  - Automatic responsive layout for 16:9, 9:16, 1:1, ultra-wide & any even resolution (128-4096)

Usage:
  python scene_runner.py scene_spec.json output.mp4 [--width 1280 --height 720 --fps 30 --ssaa 1.5 --workers 6]
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
import json
import math
import os
import subprocess
import sys
import time
from typing import Dict, List, Optional, Tuple
import cv2
import numpy as np

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if THIS_DIR not in sys.path:
    sys.path.insert(0, THIS_DIR)

from easing_and_motion import (
    apply_ease, breathe, clamp, eval_track, lerp, lerp_color, seg_progress, stagger_progress, window_envelope,
)
from mesh_core import (
    PartMesh, build_coronary_vessel_parts, build_facility_scene,
    load_inline_parts, load_obj, load_stl, make_extruded_poly_part,
    raw_box, raw_frustum, raw_tube, rounded_rect_2d, write_sample_turbine_rotor_obj,
)
from wireframe_renderer import Camera3D, FrameCanvas


def resolve_ffmpeg() -> str:
    # Prefer workspace local ffmpeg if present, fallback to imageio_ffmpeg
    cands = [
        str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe'),
    ]
    for c in cands:
        if os.path.exists(c):
            return c
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "ffmpeg"


def load_presets() -> dict:
    p = os.path.join(THIS_DIR, "presets", "style_presets.json")
    with open(p, "r", encoding="utf-8") as f:
        return json.load(f)


# Per-worker cached heavy geometry objects
_GEO_CACHE: Dict[str, object] = {}


def _get_cached(key: str, builder):
    val = _GEO_CACHE.get(key)
    if val is None:
        val = builder()
        _GEO_CACHE[key] = val
    return val


# ==============================================================================
# M1: macro_cutaway (04-U01)
# ==============================================================================
def render_macro_cutaway(shot: dict, t: float, w: int, h: int, ssaa: float, pal: dict, bloom: dict) -> np.ndarray:
    portrait = (h > w * 1.08)
    theme = shot.get("facility_theme", "hangar")
    fac = _get_cached(f"fac:{theme}", lambda: build_facility_scene(theme))
    tl = shot.get("timeline", {})
    dur = float(shot.get("duration", 10.0))

    reveal_t0 = float(tl.get("reveal_at", 2.0))
    reveal_t1 = reveal_t0 + float(tl.get("reveal_dur", 0.95))
    panel_w = tl.get("panel_window", [3.2, 6.2])
    stress_w = tl.get("stress_window", [6.4, 7.6])
    scan_w = tl.get("scan_window", [7.7, 8.7])
    expand_t = float(tl.get("expand_at", 8.75))
    end_blur_t = tl.get("end_blur_at", None)

    cap_track = tl.get("capacity_track", [
        {"t": 0.0, "v": 100.0}, {"t": 3.8, "v": 100.0},
        {"t": 4.45, "v": 80.0, "ease": "out_cubic"}, {"t": dur, "v": 80.0},
    ])
    cap_pct = float(eval_track(t, cap_track, 100.0))

    # Smooth C01 -> C02 -> C03 camera push & pan
    u_push = seg_progress(t, 0.2, reveal_t0, "in_out_sine")
    u_dive = seg_progress(t, reveal_t0 - 0.35, reveal_t1, "in_out_cubic")
    u_panel = window_envelope(t, panel_w[0], panel_w[0] + 0.38, panel_w[1] - 0.32, panel_w[1], "out_cubic", "in_cubic") if panel_w else 0.0
    hx, hy = fac["hero_center"]
    hsx, hsy, hsz = fac["hero_size"]

    if portrait:
        zoom = lerp(0.88, 1.00, u_push)
        zoom = lerp(zoom, 1.56, u_dive)
        scr_ox = lerp(0.0, -0.02, u_dive)
        scr_oy = lerp(-0.02, -0.14 if u_panel > 0.01 else -0.04, u_dive)
        scr_oy = lerp(scr_oy, -0.17, u_panel)
    else:
        zoom = lerp(0.95, 1.12, u_push)
        zoom = lerp(zoom, 1.92, u_dive)
        scr_ox = lerp(0.0, -0.14 * u_panel, 1.0)
        scr_oy = lerp(0.05, 0.06, u_dive)

    tx = lerp(-0.2, hx - 0.15, u_dive)
    ty = lerp(0.15, hy + 0.05, u_dive)
    tz = lerp(0.65, 0.72, u_dive)

    fc = FrameCanvas(w, h, ssaa, pal)
    cam = Camera3D(fc.w, fc.h, mode="ortho", yaw_deg=-38.0 + breathe(t, 12.0, 0.45),
                   pitch_deg=31.5, target=(tx, ty, tz), zoom=zoom, ortho_span=9.2,
                   screen_offset=(scr_ox, scr_oy))
    fc.draw_iso_grid(cam, span=15.0, step=0.75, z=0.0, major_every=4, alpha_scale=0.92)

    # Sort environment parts roughly back-to-front by center projection depth
    env_order = sorted(fac["env_parts"], key=lambda p: -cam.project_one(p.verts.mean(axis=0))[2] if p.name != "site_plinth_and_gantry" else -9999.0)
    # Draw plinth first
    plinth = [p for p in fac["env_parts"] if p.name == "site_plinth_and_gantry"]
    others = [p for p in env_order if p.name != "site_plinth_and_gantry"]
    for p in plinth:
        fc.draw_part_mesh(cam, p, opacity=1.0)

    # Split others behind vs in front of hero building
    hero_depth = cam.project_one((hx, hy, 0.4))[2]
    behind = [p for p in others if cam.project_one(p.verts.mean(axis=0))[2] >= hero_depth - 0.15]
    front = [p for p in others if cam.project_one(p.verts.mean(axis=0))[2] < hero_depth - 0.15]

    for p in behind:
        fc.draw_part_mesh(cam, p, opacity=1.0)

    # Dome illuminated base ring when cables are active (front-facing arc only so matte dome occludes rear!)
    u_cable = seg_progress(t, reveal_t1 + 0.25, reveal_t1 + 1.1, "out_cubic") if shot.get("cables", True) else 0.0
    if u_cable > 0.02:
        dx, dy, dz, dr = fac["dome_ring"]
        ed2 = cam.eye_dir[:2]
        pulse = 0.86 + 0.14 * math.sin(t * 3.8)
        rp0, rp1 = [], []
        for k in range(44):
            a0, a1 = k * math.tau / 44, (k + 1) * math.tau / 44
            am = 0.5 * (a0 + a1)
            if math.cos(am) * ed2[0] + math.sin(am) * ed2[1] >= -0.18:
                rp0.append(cam.project_one((dx + dr * math.cos(a0), dy + dr * math.sin(a0), dz))[:2])
                rp1.append(cam.project_one((dx + dr * math.cos(a1), dy + dr * math.sin(a1), dz))[:2])
        if rp0:
            fc.draw_segments_batch_2d(np.array(rp0), np.array(rp1), pal["primary_glow"], 2.3, u_cable * 0.94 * pulse, glow_k=0.82 * u_cable * pulse)

    # Hero building transition: solid matte shell -> translucent glowing hollow wireframe cage
    u_shell_open = seg_progress(t, reveal_t0, reveal_t1, "in_out_cubic")
    if u_shell_open < 0.96:
        fc.draw_part_mesh(cam, fac["hero_shell"], opacity=1.0 - u_shell_open)

    # Cutaway floor double rim + internal glowing R x C unit array
    arr_cfg = shot.get("array", {})
    rows = int(arr_cfg.get("rows", 10))
    cols = int(arr_cfg.get("cols", 10))
    extra_cols = int(arr_cfg.get("extra_cols", 1))
    if u_shell_open > 0.05:
        u_arr = seg_progress(t, reveal_t0 + 0.12, reveal_t1 + 0.15, "out_cubic")
        # Outer glowing floor skirt frame
        pad_f = 0.12
        for z_ring, lw, al in ((0.16, 1.35, 0.78), (0.16, 0.85, 0.42)):
            rx = hsx * 0.5 + (0.0 if lw > 1 else -0.22)
            ry = hsy * 0.5 + (0.0 if lw > 1 else -0.22)
            rpts = np.array([[hx - rx, hy - ry, z_ring], [hx + rx, hy - ry, z_ring],
                             [hx + rx, hy + ry, z_ring], [hx - rx, hy + ry, z_ring]], dtype=np.float32)
            rxy, _ = cam.project_points(rpts)
            fc.draw_polyline_2d(rxy, pal["primary"], lw, al * u_shell_open, glow_k=0.45 * u_shell_open, closed=True)

        # Stress color transition (inner fill -> warm stress amber; TOP WIREFRAME stays primary!)
        u_stress = window_envelope(t, stress_w[0], stress_w[0] + 0.45, stress_w[1] - 0.38, stress_w[1], "in_out_cubic", "in_out_cubic") if stress_w else 0.0
        # Diagonal wave scan progress across columns
        scan_active = scan_w and (scan_w[0] <= t <= scan_w[1])
        scan_pos = lerp(-0.28, 1.28, seg_progress(t, scan_w[0], scan_w[1], "in_out_sine")) if scan_active else -5.0

        # Grid dimensions inside hero building footprint (leave room on +X for extra_cols!)
        tot_cols_slot = cols + extra_cols
        area_w = hsx * 0.76
        area_d = hsy * 0.74
        cw = area_w / tot_cols_slot
        cd = area_d / rows
        gap_x, gap_y = cw * 0.16, cd * 0.16
        ox0 = hx - area_w * 0.5
        oy0 = hy - area_d * 0.5
        base_z = 0.19
        full_h = 0.62
        cur_h_ratio = clamp(cap_pct / 100.0, 0.25, 1.0)
        # Slightly recover to 0.94 when stress returns to green/new design state after stress_w[1]
        if stress_w and t > stress_w[1] - 0.35:
            u_rec = seg_progress(t, stress_w[1] - 0.35, stress_w[1] + 0.2, "out_cubic")
            cur_h_ratio = lerp(cur_h_ratio, 0.96, u_rec)

        # Back-to-front ordering in iso view (yaw=-38 means camera is at (-X, -Y, +Z), so far is (+X, +Y))
        # Wait: eye_dir = [sin(-38)*cp, -cos(-38)*cp, sp] = [-0.52, -0.67, +0.52], so FAR is high X, high Y!
        cells_to_draw = []
        for c in range(cols):
            for r in range(rows):
                cx_c = ox0 + (c + 0.5) * cw
                cy_c = oy0 + (r + 0.5) * cd
                d_cam = cam.project_one((cx_c, cy_c, base_z))[2]
                cells_to_draw.append((d_cam, False, r, c, cx_c, cy_c))

        # Extra redundancy columns on +X side (closest to right corner for dramatic domino rise!)
        u_ghost = seg_progress(t, (scan_w[0] if scan_w else expand_t - 0.8), expand_t, "out_cubic")
        for ec in range(extra_cols):
            c = cols + ec
            for r in range(rows):
                cx_c = ox0 + (c + 0.5) * cw
                cy_c = oy0 + (r + 0.5) * cd
                d_cam = cam.project_one((cx_c, cy_c, base_z))[2]
                cells_to_draw.append((d_cam, True, r, c, cx_c, cy_c))

        cells_to_draw.sort(key=lambda item: -item[0])
        hw_c = (cw - gap_x) * 0.5
        hd_c = (cd - gap_y) * 0.5
        prim = pal["primary"]
        pglow = pal["primary_glow"]
        sec = pal["secondary"]
        stcol = pal["stress"]
        top_wire_p0, top_wire_p1 = [], []
        extra_wire_p0, extra_wire_p1 = [], []

        for _, is_extra, r, c, cx_c, cy_c in cells_to_draw:
            if is_extra:
                u_rise = stagger_progress(t, r + (c - cols) * rows, expand_t, 0.048, 0.34, "soft_back")
                if u_rise <= 0.01:
                    continue
                ch = full_h * cur_h_ratio * u_rise
                fill_top = sec
                fill_l = lerp_color(prim, sec, 0.72)
                fill_r = lerp_color(pal["primary_deep"], sec, 0.55)
                gk = 0.44 * clamp(u_rise, 0.0, 1.0)
                fa = 0.72 * u_arr
            else:
                dist_center = math.hypot((c - (cols - 1) * 0.5) / cols, (r - (rows - 1) * 0.5) / rows)
                uc = clamp((u_arr * 1.45 - dist_center * 0.48), 0.0, 1.0)
                if uc <= 0.01:
                    continue
                ch = full_h * cur_h_ratio * apply_ease(uc, "out_cubic")
                u_col = c / max(1, cols - 1)
                sw_g = math.exp(-((u_col - scan_pos) / 0.13) ** 2) if scan_active else 0.0
                base_fill = lerp_color(prim, stcol, u_stress)
                fill_top = lerp_color(base_fill, (215, 255, 248), sw_g * 0.82)
                fill_l = lerp_color(lerp_color(pal["primary_deep"], stcol, u_stress * 0.85), sec, sw_g * 0.72)
                fill_r = lerp_color(lerp_color((10, 68, 44), (150, 64, 28), u_stress), prim, sw_g * 0.65)
                gk = (0.16 + 0.72 * sw_g) * u_arr * (1.0 - 0.35 * u_stress)
                fa = 0.74 * u_arr

            z0 = base_z
            z1 = base_z + ch
            pts8 = np.array([
                [cx_c - hw_c, cy_c - hd_c, z0], [cx_c + hw_c, cy_c - hd_c, z0],
                [cx_c + hw_c, cy_c + hd_c, z0], [cx_c - hw_c, cy_c + hd_c, z0],
                [cx_c - hw_c, cy_c - hd_c, z1], [cx_c + hw_c, cy_c - hd_c, z1],
                [cx_c + hw_c, cy_c + hd_c, z1], [cx_c - hw_c, cy_c + hd_c, z1],
            ], dtype=np.float32)
            p2, _ = cam.project_points(pts8)
            # Visible faces for eye_dir (-X, -Y, +Z): front (-Y: 0,1,5,4), left (-X: 3,0,4,7), top (+Z: 4,5,6,7)
            fc._blend_poly(p2[[0, 1, 5, 4]], fill_l, fa, gk * 0.35)
            fc._blend_poly(p2[[3, 0, 4, 7]], fill_r, fa, gk * 0.22)
            fc._blend_poly(p2[[4, 5, 6, 7]], fill_top, min(0.92, fa + 0.1), gk * 0.55)
            # Collect crisp top lattice edges (ALWAYS kept primary green even during amber stress!)
            tgt0, tgt1 = (extra_wire_p0, extra_wire_p1) if is_extra else (top_wire_p0, top_wire_p1)
            for a, b in ((4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (3, 7)):
                tgt0.append(p2[a])
                tgt1.append(p2[b])

        if top_wire_p0:
            fc.draw_segments_batch_2d(np.array(top_wire_p0), np.array(top_wire_p1), pglow, 0.85, 0.85 * u_arr, glow_k=0.22 * u_arr)
        if extra_wire_p0:
            fc.draw_segments_batch_2d(np.array(extra_wire_p0), np.array(extra_wire_p1), (225, 255, 252), 0.90, 0.94 * u_arr, glow_k=0.45 * u_arr)

        # White dashed 100% retention reference rim over base R x C block!
        bx1 = ox0 + cols * cw
        by1 = oy0 + rows * cd
        z_ref = base_z + full_h + 0.015
        ref_pts = np.array([[ox0, oy0, z_ref], [bx1, oy0, z_ref], [bx1, by1, z_ref], [ox0, by1, z_ref]], dtype=np.float32)
        ref_xy, _ = cam.project_points(ref_pts)
        fc.draw_polyline_2d(ref_xy, pal["white_hi"], 1.35, 0.88 * u_arr, glow_k=0.18 * u_arr, closed=True, dashed=True, dash_len=7.0, gap_len=4.5)

        # Ghost dashed wireframe extension slot for +extra_cols before rising
        if u_ghost > 0.02 and extra_cols > 0:
            gx0, gx1 = bx1, ox0 + tot_cols_slot * cw
            zg1 = base_z + full_h * cur_h_ratio
            g_top = np.array([[gx0, oy0, zg1], [gx1, oy0, zg1], [gx1, by1, zg1], [gx0, by1, zg1]], dtype=np.float32)
            g_bot = np.array([[gx0, oy0, base_z], [gx1, oy0, base_z], [gx1, by1, base_z], [gx0, by1, base_z]], dtype=np.float32)
            gt, _ = cam.project_points(g_top)
            gb, _ = cam.project_points(g_bot)
            fc.draw_polyline_2d(gt, sec, 1.05, 0.58 * u_ghost, dashed=True, dash_len=5, gap_len=4, closed=True)
            fc.draw_polyline_2d(gb, sec, 0.95, 0.45 * u_ghost, dashed=True, dash_len=5, gap_len=4, closed=True)
            for k in (1, 2):
                fc.draw_line_2d(gb[k], gt[k], sec, 0.95, 0.50 * u_ghost, dashed=True, dash_len=5, gap_len=4)

        # Floating ambient glowing dust motes inside cutaway chamber (anti-dead-frame micro-motion!)
        rng = np.random.default_rng(404)
        mx = rng.uniform(hx - hsx * 0.44, hx + hsx * 0.44, 34)
        my = rng.uniform(hy - hsy * 0.44, hy + hsy * 0.44, 34)
        mz0 = rng.uniform(base_z + 0.55, hsz * 0.95, 34)
        mph = rng.uniform(0, math.tau, 34)
        mpts = np.stack([mx + 0.06 * np.sin(t * 0.9 + mph), my + 0.05 * np.cos(t * 0.7 + mph),
                         base_z + 0.55 + ((mz0 - base_z - 0.55 + t * 0.14) % (hsz * 0.55))], axis=1).astype(np.float32)
        mxy, _ = cam.project_points(mpts)
        for i in range(len(mxy)):
            ma = (0.35 + 0.45 * abs(math.sin(t * 1.8 + mph[i]))) * u_shell_open
            fc.draw_circle_2d(mxy[i, 0], mxy[i, 1], 1.35, pal["primary_glow"], ma, glow_k=0.7)

        # Hero translucent glowing wireframe bounding box (front/top edges)
        c8 = np.array([
            [hx - hsx * 0.5, hy - hsy * 0.5, 0.14], [hx + hsx * 0.5, hy - hsy * 0.5, 0.14],
            [hx + hsx * 0.5, hy + hsy * 0.5, 0.14], [hx - hsx * 0.5, hy + hsy * 0.5, 0.14],
            [hx - hsx * 0.5, hy - hsy * 0.5, hsz], [hx + hsx * 0.5, hy - hsy * 0.5, hsz],
            [hx + hsx * 0.5, hy + hsy * 0.5, hsz], [hx - hsx * 0.5, hy + hsy * 0.5, hsz],
        ], dtype=np.float32)
        cxy, _ = cam.project_points(c8)
        for a, b in ((4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7), (0, 1), (1, 2), (2, 3), (3, 0)):
            fc.draw_line_2d(cxy[a], cxy[b], pal["primary"], 1.25, 0.78 * u_shell_open, glow_k=0.45 * u_shell_open)

        # Two curved parabolic overhead power-bus cables with flowing cyan energy beads
        if u_cable > 0.02:
            dx, dy, dz, dr = fac["dome_ring"]
            for ci, (s_off, e_ang) in enumerate(((-0.45, -0.45), (0.35, -0.95))):
                p_start = np.array([ox0 + 0.15, hy + s_off, base_z + full_h * 0.85], dtype=np.float32)
                p_end = np.array([dx + dr * math.cos(e_ang), dy + dr * math.sin(e_ang), dz + 0.05], dtype=np.float32)
                p_mid = 0.5 * (p_start + p_end) + np.array([0.0, 0.0, 1.18 + ci * 0.12], dtype=np.float32)
                us = np.linspace(0, 1, 26)[:, None]
                curve = (1 - us) ** 2 * p_start + 2 * (1 - us) * us * p_mid + us ** 2 * p_end
                cpx, _ = cam.project_points(curve)
                fc.draw_polyline_2d(cpx, pal["primary"], 1.1, 0.65 * u_cable, glow_k=0.45 * u_cable)
                for bi in range(5):
                    bu = (bi / 5.0 + t * 0.42 + ci * 0.11) % 1.0
                    bp = (1 - bu) ** 2 * p_start + 2 * (1 - bu) * bu * p_mid + bu ** 2 * p_end
                    bx, by, _ = cam.project_one(bp)
                    fc.draw_circle_2d(bx, by, 2.7, pal["secondary"], 0.95 * u_cable, glow_k=1.15 * u_cable)

    # Foreground transformers/parts in front of hero building
    for p in front:
        fc.draw_part_mesh(cam, p, opacity=1.0)

    # Exterior signature ◤ notch labels before push-in
    for lbl in shot.get("exterior_labels", []):
        s0, s1 = lbl.get("show", [0.3, reveal_t0])
        la = window_envelope(t, s0, s0 + 0.25, s1 - 0.25, s1)
        if la > 0.02:
            ax, ay, _ = cam.project_one(lbl["anchor_3d"])
            dy_px = float(lbl.get("lift_px", 72)) * fc.ssaa
            bc = pal["primary"] if lbl.get("accent") else pal["white_hi"]
            fc.draw_notch_tag(ax, max(44 * fc.ssaa, ay - dy_px), lbl["text"], font_size=13.5,
                              anchor_xy=(ax, ay), border_color=bc, alpha=la)

    # Cutaway core / base / extra ◤ notch labels
    if u_shell_open > 0.35:
        u_core_lbl = seg_progress(t, reveal_t0 + 0.45, reveal_t1 + 0.1, "out_cubic")
        is_count = scan_w and t >= scan_w[0] + 0.18
        main_txt = arr_cfg.get("base_label", f"需求 {rows*cols} 组") if is_count else arr_cfg.get("core_label", "核心模组阵")
        ax, ay, _ = cam.project_one((hx - 0.15, hy + 0.1, 1.05))
        tag_y = max(48 * fc.ssaa, ay - (118 if not portrait else 96) * fc.ssaa)
        fc.draw_notch_tag(ax, tag_y, main_txt, font_size=14.0, anchor_xy=(ax, ay),
                          border_color=pal["white_hi"] if is_count else pal["primary"],
                          notch_color=pal["white_hi"] if is_count else pal["primary_glow"], alpha=u_core_lbl)
        if t >= expand_t + 0.25 and extra_cols > 0:
            ue = seg_progress(t, expand_t + 0.25, expand_t + 0.55, "out_cubic")
            eax, eay, _ = cam.project_one((hx + hsx * 0.36, hy - 0.05, 0.72))
            fc.draw_notch_tag(eax + 36 * fc.ssaa, eay - 84 * fc.ssaa,
                              arr_cfg.get("extra_label", f"+{extra_cols*rows} 组备用"),
                              font_size=13.0, anchor_xy=(eax, eay),
                              border_color=pal["secondary"], notch_color=pal["secondary"], alpha=ue)

    # Floating rounded pointer comparison bar HUD card (right on landscape, bottom on 9:16 portrait!)
    if u_panel > 0.01:
        cp = shot.get("compare_panel", {})
        if portrait:
            pw, ph = fc.w * 0.84, fc.h * 0.30
            px0, py0 = (fc.w - pw) * 0.5, fc.h * 0.63 + (1.0 - u_panel) * 28 * fc.ssaa
            fc.draw_pointer_card(px0, py0, px0 + pw, py0 + ph, pointer_y=fc.w * 0.5, pointer_side="top",
                                 alpha=u_panel, border_color=pal["edge_bright"])
        else:
            pw, ph = fc.w * 0.285, fc.h * 0.54
            px0 = fc.w * 0.675 + (1.0 - u_panel) * 26 * fc.ssaa
            py0 = fc.h * 0.205
            fc.draw_pointer_card(px0, py0, px0 + pw, py0 + ph, pointer_y=py0 + ph * 0.50, pointer_side="left",
                                 alpha=u_panel, border_color=pal["edge_bright"])

        # Card header with vertical bar pill |
        hx_c = px0 + 22 * fc.ssaa
        hy_c = py0 + 26 * fc.ssaa
        fc.fill_rect(hx_c, hy_c - 8 * fc.ssaa, hx_c + 4 * fc.ssaa, hy_c + 9 * fc.ssaa,
                     pal["primary_glow"], alpha=u_panel, glow_k=0.7)
        fc.draw_text(hx_c + 12 * fc.ssaa, hy_c, cp.get("title", "相同工况下"), 15.0,
                     pal["text_main"], bold=True, anchor="lm", alpha=u_panel)

        # Bar chart area
        ch_top = py0 + ph * 0.34
        ch_bot = py0 + ph * 0.79
        ch_h = ch_bot - ch_top
        fc.draw_line_2d((px0 + 34 * fc.ssaa, ch_top), (px0 + pw - 22 * fc.ssaa, ch_top),
                        pal["edge_mid"], 0.9, 0.72 * u_panel, dashed=True, dash_len=4, gap_len=4)
        fc.draw_line_2d((px0 + 34 * fc.ssaa, ch_bot), (px0 + pw - 22 * fc.ssaa, ch_bot),
                        pal["edge_dim"], 1.0, 0.85 * u_panel)
        fc.draw_text(px0 + 29 * fc.ssaa, ch_top, "100%", 9.2, pal["text_muted"], mono=True, anchor="rm", alpha=u_panel)
        fc.draw_text(px0 + 29 * fc.ssaa, ch_bot, "0", 9.2, pal["text_muted"], mono=True, anchor="rm", alpha=u_panel)

        bw = pw * 0.21
        bx_l = px0 + pw * 0.30 - bw * 0.5
        bx_r = px0 + pw * 0.73 - bw * 0.5
        # Focus shifts to right bar in second half of panel window
        focus_r = seg_progress(t, 0.5 * (panel_w[0] + panel_w[1]) + 0.15, panel_w[1] - 0.55, "in_out_cubic")

        # Left bar ghost 100% cap
        if cap_pct < 99.0:
            fc.fill_rect(bx_l, ch_top, bx_l + bw, ch_bot, (28, 32, 31), alpha=0.52 * u_panel)
            fc.draw_text(bx_l + bw * 0.5, ch_top - 14 * fc.ssaa, cp.get("ghost_label", "初始基准 100%"),
                         8.8, pal["text_muted"], anchor="mm", alpha=0.80 * u_panel)
        lh = ch_h * clamp(cap_pct / 100.0, 0.05, 1.0)
        ly = ch_bot - lh
        la_bar = lerp(0.95, 0.45, focus_r) * u_panel
        fc.fill_rect(bx_l, ly, bx_l + bw, ch_bot, pal["primary_deep"], alpha=0.58 * la_bar)
        fc.stroke_rect(bx_l, ly, bx_l + bw, ch_bot, pal["primary"], width=1.1, alpha=0.82 * la_bar)
        fc.draw_line_2d((bx_l, ly), (bx_l + bw, ly), pal["primary_glow"], 2.8, la_bar, glow_k=0.72 * la_bar)
        fc.draw_text(bx_l + bw * 0.5, ly - 10 * fc.ssaa, f"{int(round(cap_pct))}%", 13.8,
                     pal["primary_glow"], bold=True, mono=True, anchor="mb", alpha=la_bar)
        fc.draw_text(bx_l + bw * 0.5, ch_bot + 18 * fc.ssaa, cp.get("left_label", "单体性能"),
                     12.0, pal["text_main"], anchor="mm", alpha=0.92 * u_panel)

        # Right bar locked 100%
        rval = float(cp.get("right_value", 100.0))
        rh = ch_h * clamp(rval / 100.0, 0.05, 1.0)
        ry = ch_bot - rh
        ra_bar = lerp(0.76, 1.0, focus_r) * u_panel
        fc.fill_rect(bx_r, ry, bx_r + bw, ch_bot, pal["primary_deep"], alpha=0.68 * ra_bar)
        fc.stroke_rect(bx_r, ry, bx_r + bw, ch_bot, pal["primary"], width=1.25, alpha=0.92 * ra_bar)
        fc.draw_line_2d((bx_r, ry), (bx_r + bw, ry), pal["primary_glow"], 3.0, ra_bar, glow_k=0.95 * ra_bar)
        fc.draw_text(bx_r + bw * 0.5, ry - 10 * fc.ssaa, f"{int(round(rval))}%", 14.0,
                     pal["primary_glow"], bold=True, mono=True, anchor="mb", alpha=ra_bar, glow_k=0.35 * focus_r)
        fc.draw_text(bx_r + bw * 0.5, ch_bot + 18 * fc.ssaa, cp.get("right_label", "系统稳定性要求"),
                     12.0, pal["text_main"], anchor="mm", alpha=0.95 * u_panel)

    defocus = 0.0
    if end_blur_t is not None and t >= float(end_blur_t):
        defocus = seg_progress(t, float(end_blur_t), dur, "in_quad") * 12.0
    return fc.finalize(bloom, defocus_sigma=defocus)


# ==============================================================================
# M2: tower_compare (04-U02)
# ==============================================================================
def render_tower_compare(shot: dict, t: float, w: int, h: int, ssaa: float, pal: dict, bloom: dict) -> np.ndarray:
    portrait = (h > w * 1.08)
    dur = float(shot.get("duration", 6.0))
    floors = int(shot.get("floors", 8))
    floor_h = 0.68
    total_h = floors * floor_h

    h_track = shot.get("height_track", [
        {"t": 0.0, "v": 0.0}, {"t": 0.7, "v": 0.25},
        {"t": dur * 0.68, "v": float(floors), "ease": "in_out_cubic"},
        {"t": dur, "v": float(floors)},
    ])
    cur_floors = float(eval_track(t, h_track, 0.0))
    cur_h = max(0.05, cur_floors * floor_h)

    # Low-angle synchronized pull-back camera (C06)
    u_pull = clamp(cur_floors / max(1.0, float(floors)), 0.0, 1.0)
    dist = lerp(6.8, 12.6 if not portrait else 16.5, apply_ease(u_pull, "out_quad")) + 0.45 * seg_progress(t, dur * 0.7, dur, "out_sine")
    tz = lerp(0.85, total_h * 0.48, u_pull)
    pitch = lerp(11.0, 5.5, u_pull)
    yaw = lerp(-10.0, -5.0, seg_progress(t, 0, dur, "in_out_sine"))

    fc = FrameCanvas(w, h, ssaa, pal)
    cam = Camera3D(fc.w, fc.h, mode="persp", yaw_deg=yaw, pitch_deg=pitch,
                   target=(0.15, 0.0, tz), dist=dist, fov_deg=37.0,
                   screen_offset=(0.0, 0.05))
    fc.draw_persp_floor_grid(cam, x_span=18.0, y_min=-5.0, y_max=32.0, step=1.15, z=0.0, alpha=0.85)

    # Subtle depth-scattered domain micro-glyphs (NOT copied math glyphs unless requested!)
    glyphs = shot.get("floating_glyphs", ["TB", "IO", "LOG", "Δ", "%"])
    rng = np.random.default_rng(202)
    for gi in range(14):
        gx = float(rng.uniform(-6.2, 6.2))
        if abs(gx) < 2.2:
            gx += 2.6 if gx >= 0 else -2.6
        gy = float(rng.uniform(2.5, 11.5))
        gz = float(rng.uniform(0.6, total_h * 1.08)) + 0.16 * math.sin(t * 1.1 + gi)
        px, py, pz = cam.project_one((gx, gy, gz))
        if pz > 1.0:
            gcol = pal["secondary"] if gi % 2 == 0 else pal["primary"]
            ga = clamp(0.32 - (gy - 2.5) * 0.02, 0.10, 0.30)
            fc.draw_text(px, py, glyphs[gi % len(glyphs)], 12.0 + (gi % 3) * 3.0, gcol,
                         bold=True, mono=True, anchor="mm", alpha=ga, glow_k=0.35)

    # Neutral de-branded 1.7m glowing scale humanoid on left (-2.35, 0)
    if shot.get("show_scale_human", True):
        u_hum = seg_progress(t, 0.15, 0.55, "out_cubic")
        hx0 = -1.95 if portrait else -2.35
        h_scale = floor_h * 0.56  # 1.7m vs ~3.0m floor height
        p_foot = cam.project_one((hx0, 0.0, 0.0))
        p_hip = cam.project_one((hx0, 0.0, h_scale * 0.44))
        p_sh = cam.project_one((hx0, 0.0, h_scale * 0.78))
        p_hd = cam.project_one((hx0, 0.0, h_scale * 0.92))
        fc.draw_line_2d((p_foot[0] - 2.2 * ssaa, p_foot[1]), (p_hip[0], p_hip[1]), pal["primary_glow"], 2.0, u_hum, glow_k=0.9)
        fc.draw_line_2d((p_foot[0] + 2.2 * ssaa, p_foot[1]), (p_hip[0], p_hip[1]), pal["primary_glow"], 2.0, u_hum, glow_k=0.9)
        fc.draw_line_2d((p_hip[0], p_hip[1]), (p_sh[0], p_sh[1]), pal["primary_glow"], 3.4, u_hum, glow_k=1.0)
        fc.draw_circle_2d(p_hd[0], p_hd[1], max(1.8, (p_sh[1] - p_hd[1]) * 0.55 / ssaa), pal["primary_glow"], u_hum, glow_k=1.0)
        fc.draw_text(p_foot[0], p_foot[1] + 13 * ssaa, "1.7m", 9.6, pal["text_muted"], mono=True, anchor="mm", alpha=0.78 * u_hum)

    # Falling wireframe sheets funneling into left stack during growth
    lx_c = -0.82
    lsx, lsy = 0.74, 0.56
    warm_col = pal["stress_glow"] if pal["secondary"] == pal["primary"] else pal["secondary"]
    if shot.get("falling_sheets", True) and u_pull < 0.94:
        u_rain = 1.0 - seg_progress(t, dur * 0.52, dur * 0.68, "in_quad")
        srng = np.random.default_rng(77)
        for si in range(18):
            phase = (si / 18.0 + t * 0.68) % 1.0
            sz = cur_h + (1.0 - phase) * 3.8 + 0.15
            spread = (1.0 - phase) ** 1.4 * 2.1
            ang = srng.uniform(0, math.tau) + t * (1.2 + (si % 3) * 0.5)
            sx = lx_c + math.cos(ang) * spread * srng.uniform(0.3, 1.0)
            sy = math.sin(ang) * spread * 0.55
            tilt = (1.0 - phase) * 0.8 * math.sin(t * 2.5 + si)
            sw, sd = 0.34, 0.24
            local = np.array([[-sw, -sd, 0], [sw, -sd, 0], [sw, sd, 0], [-sw, sd, 0]], dtype=np.float32)
            ct, st = math.cos(tilt), math.sin(tilt)
            ca, sa = math.cos(ang * 0.5), math.sin(ang * 0.5)
            rot = np.stack([
                local[:, 0] * ca - local[:, 1] * sa,
                local[:, 0] * sa + local[:, 1] * ca,
                local[:, 0] * st + local[:, 1] * ct * 0.3,
            ], axis=1) + np.array([sx, sy, sz], dtype=np.float32)
            pxy, pz = cam.project_points(rot)
            if np.all(pz > 0.3):
                sa_v = clamp(phase * 1.8, 0.15, 0.78) * u_rain
                fc._blend_poly(pxy, warm_col, sa_v * 0.14, 0.08)
                fc.draw_polyline_2d(pxy, warm_col, 1.05, sa_v, glow_k=0.55 * sa_v, closed=True)

    # Left stacked glowing wireframe column (with dense horizontal micro-slice striations!)
    if cur_h > 0.04:
        c8 = np.array([
            [lx_c - lsx * 0.5, -lsy * 0.5, 0.0], [lx_c + lsx * 0.5, -lsy * 0.5, 0.0],
            [lx_c + lsx * 0.5, lsy * 0.5, 0.0], [lx_c - lsx * 0.5, lsy * 0.5, 0.0],
            [lx_c - lsx * 0.5, -lsy * 0.5, cur_h], [lx_c + lsx * 0.5, -lsy * 0.5, cur_h],
            [lx_c + lsx * 0.5, lsy * 0.5, cur_h], [lx_c - lsx * 0.5, lsy * 0.5, cur_h],
        ], dtype=np.float32)
        p2, _ = cam.project_points(c8)
        fc._blend_poly(p2[[0, 1, 5, 4]], warm_col, 0.24, 0.22)
        fc._blend_poly(p2[[1, 2, 6, 5]], warm_col, 0.16, 0.14)
        fc._blend_poly(p2[[4, 5, 6, 7]], warm_col, 0.32, 0.38)
        # Dense horizontal slice lines
        n_stri = int(cur_h / 0.085)
        sp0, sp1 = [], []
        for ki in range(1, n_stri):
            zk = ki * 0.085
            a_xy = cam.project_one((lx_c - lsx * 0.5, -lsy * 0.5, zk))[:2]
            b_xy = cam.project_one((lx_c + lsx * 0.5, -lsy * 0.5, zk))[:2]
            sp0.append(a_xy)
            sp1.append(b_xy)
        if sp0:
            fc.draw_segments_batch_2d(np.array(sp0), np.array(sp1), warm_col, 0.65, 0.36)
        # 12 bright glowing wireframe edges
        for a, b in ((0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7)):
            fc.draw_line_2d(p2[a], p2[b], warm_col, 1.8, 0.96, glow_k=0.88)

    # Right EXACT N-floor hollow glowing reference tower!
    u_tower = seg_progress(t, dur * 0.16, dur * 0.30, "out_cubic")
    rx_c = 1.08
    rsx, rsy = 1.38, 0.96
    if u_tower > 0.01:
        prim = pal["primary_glow"]
        # Floor slabs (0..floors)
        for fi in range(floors + 1):
            zf = fi * floor_h
            reached = clamp((cur_floors - fi + 0.15) / 0.30, 0.0, 1.0) if fi > 0 else 1.0
            pts4 = np.array([
                [rx_c - rsx * 0.5, -rsy * 0.5, zf], [rx_c + rsx * 0.5, -rsy * 0.5, zf],
                [rx_c + rsx * 0.5, rsy * 0.5, zf], [rx_c - rsx * 0.5, rsy * 0.5, zf],
            ], dtype=np.float32)
            fxy, _ = cam.project_points(pts4)
            fa = lerp(0.05, 0.19, reached) * u_tower
            ea = lerp(0.32, 0.96, reached) * u_tower
            gk = lerp(0.18, 0.92, reached) * u_tower
            fc._blend_poly(fxy, pal["primary"], fa, gk * 0.25)
            fc.draw_polyline_2d(fxy, prim, 1.35 + 0.55 * reached, ea, glow_k=gk, closed=True)
            # Trigger horizontal dashed elevation guide line across when stack passes floor!
            if fi > 0 and reached > 0.25:
                gl_a = reached * u_tower * (0.85 if fi == floors or abs(cur_floors - fi) < 1.3 else 0.34)
                lp = cam.project_one((lx_c + lsx * 0.5, -lsy * 0.5, zf))[:2]
                rp = cam.project_one((rx_c - rsx * 0.5, -rsy * 0.5, zf))[:2]
                fc.draw_line_2d(lp, rp, warm_col, 1.1, gl_a, glow_k=0.35 * gl_a, dashed=True, dash_len=5.5, gap_len=4.5)
                # Subtle floor ring marker around left stack
                if abs(cur_floors - fi) < 1.5 or fi == floors:
                    lring = np.array([
                        [lx_c - lsx * 0.52, -lsy * 0.52, zf], [lx_c + lsx * 0.52, -lsy * 0.52, zf],
                        [lx_c + lsx * 0.52, lsy * 0.52, zf], [lx_c - lsx * 0.52, lsy * 0.52, zf],
                    ], dtype=np.float32)
                    lrxy, _ = cam.project_points(lring)
                    fc.draw_polyline_2d(lrxy, pal["white_hi"], 1.15, gl_a * 0.9, closed=True)

        # 4 outer corner columns + 2 subtle interior mullion columns
        for ux in (-0.5, 0.5):
            for uy in (-0.5, 0.5):
                pb = cam.project_one((rx_c + ux * rsx, uy * rsy, 0.0))[:2]
                pt = cam.project_one((rx_c + ux * rsx, uy * rsy, total_h))[:2]
                fc.draw_line_2d(pb, pt, prim, 1.65, 0.90 * u_tower, glow_k=0.72 * u_tower)
        for ux in (-0.17, 0.17):
            pb = cam.project_one((rx_c + ux * rsx, -0.5 * rsy, 0.0))[:2]
            pt = cam.project_one((rx_c + ux * rsx, -0.5 * rsy, total_h))[:2]
            fc.draw_line_2d(pb, pt, pal["primary"], 0.85, 0.36 * u_tower)

    # Clean minimal top ◤ notch tags once tall
    u_lbl = seg_progress(t, dur * 0.55, dur * 0.72, "out_cubic")
    if u_lbl > 0.02:
        lt_x, lt_y, _ = cam.project_one((lx_c, 0.0, cur_h))
        rt_x, rt_y, _ = cam.project_one((rx_c, 0.0, total_h))
        ll = shot.get("left_label", "")
        rl = shot.get("right_label", f"{floors} 层标准参照")
        if ll:
            fc.draw_notch_tag(lt_x - 35 * ssaa, max(46 * ssaa, lt_y - 46 * ssaa), ll, 13.5,
                              anchor_xy=(lt_x, lt_y), border_color=warm_col, notch_color=warm_col, alpha=u_lbl)
        if rl:
            fc.draw_notch_tag(rt_x + 35 * ssaa, max(46 * ssaa, rt_y - 46 * ssaa), rl, 13.5,
                              anchor_xy=(rt_x, rt_y), border_color=pal["primary_glow"], alpha=u_lbl)

    return fc.finalize(bloom)


# ==============================================================================
# M3: device_telemetry (05-U03) — supports hardware chassis & coronary_vessel!
# ==============================================================================
def render_device_telemetry(shot: dict, t: float, w: int, h: int, ssaa: float, pal: dict, bloom: dict) -> np.ndarray:
    portrait = (h > w * 1.08)
    dur = float(shot.get("duration", 10.5))
    theme = shot.get("device_theme", "turbofan_pod")
    fc = FrameCanvas(w, h, ssaa, pal)

    # Subtle pure non-gradient iso grid for spatial grounding
    scan_in = shot.get("scan_in_window", [0.25, 1.35])
    lift_w = shot.get("lift_window", [1.55, 5.45])
    fill_track = shot.get("fill_track", [
        {"t": 0.0, "v": 0.0}, {"t": 1.85, "v": 0.0},
        {"t": 2.75, "v": 1.0, "ease": "in_out_cubic"},
        {"t": 3.05, "v": 1.0},
        {"t": 4.75, "v": 0.0, "ease": "linear"},
        {"t": dur, "v": 0.0},
    ])
    slice_cfg = shot.get("slice_stack", {"max_slices": 10, "unit": "kN·s", "max_value": 4832, "unknown_label": "输出: ? kN·s"})
    scan_reset = shot.get("scan_reset_window", [5.55, 6.40])
    explode_at = float(shot.get("explode_at", 6.65))
    chip_lbl = shot.get("chip_label", {"text": "FADEC 飞控核", "en": "CONTROL CORE"})
    channels = shot.get("channels", [
        {"text": "转速", "en": "RPM"},
        {"text": "涡前温", "en": "EGT"},
        {"text": "振动", "en": "VIB"},
    ])

    u_exp = seg_progress(t, explode_at, explode_at + 0.90, "in_out_cubic")
    u_chip = seg_progress(t, explode_at + 0.35, explode_at + 0.72, "out_cubic")
    base_zoom = 0.78 if portrait else 1.05
    zoom = lerp(base_zoom, base_zoom * 1.72, u_exp)
    tgt_x = lerp(0.0, 0.82 if theme != "coronary_vessel" else 0.25, u_exp)
    tgt_y = lerp(0.0, 0.72 if theme != "coronary_vessel" else 0.0, u_exp)
    tgt_z = lerp(0.22, 0.38, u_exp)
    cam = Camera3D(fc.w, fc.h, mode="ortho",
                   yaw_deg=(-46.0 if theme != "coronary_vessel" else -34.0) + breathe(t, 10.0, 0.5),
                   pitch_deg=34.0 if theme != "coronary_vessel" else 24.0,
                   target=(tgt_x, tgt_y, tgt_z), zoom=zoom, ortho_span=6.6,
                   screen_offset=(0.04 * (1.0 - u_exp), 0.04))
    fc.draw_iso_grid(cam, span=14.0, step=0.9, z=-0.65, major_every=4, alpha_scale=0.38)

    if theme == "coronary_vessel":
        _draw_coronary_telemetry_scene(fc, cam, t, dur, ssaa, pal, scan_in, lift_w, fill_track,
                                       slice_cfg, scan_reset, explode_at, u_exp, u_chip, chip_lbl, channels)
        return fc.finalize(bloom)

    # Precision 3-layer hardware CAD chassis (generalized: avionics/turbofan module / server blade / device)
    W_dev, L_dev, H_dev = 2.15, 4.10, 0.24
    outer_xy = rounded_rect_2d(W_dev, L_dev, 0.34, arc_segs=6)
    inner_xy = rounded_rect_2d(W_dev - 0.16, L_dev - 0.16, 0.26, arc_segs=5)

    # Scan plane progress along Y (from top +2.15 to bottom -2.15, then mirror reverse on scan_reset!)
    scan_y = None
    reveal_frac = 0.0
    if scan_in[0] <= t <= scan_in[1]:
        us = seg_progress(t, scan_in[0], scan_in[1], "in_out_cubic")
        scan_y = lerp(L_dev * 0.54, -L_dev * 0.54, us)
        reveal_frac = us
    elif t > scan_in[1] and (not scan_reset or t < scan_reset[0]):
        reveal_frac = 1.0
    elif scan_reset and scan_reset[0] <= t <= scan_reset[1]:
        ur = seg_progress(t, scan_reset[0], scan_reset[1], "in_out_cubic")
        scan_y = lerp(-L_dev * 0.54, L_dev * 0.54, ur)
        reveal_frac = 1.0 - ur
    else:
        reveal_frac = seg_progress(t, explode_at, explode_at + 0.45, "out_cubic")

    u_lift = window_envelope(t, lift_w[0], lift_w[0] + 0.52, lift_w[1] - 0.45, lift_w[1], "out_cubic", "in_out_cubic")
    chassis_alpha = lerp(0.86, 0.24, u_lift)
    chassis_alpha = lerp(chassis_alpha, 0.72, u_exp)

    # 3 exploded sandwich layers (bottom shell, mid PCB/frame, top cover glass)
    z_bot = -0.68 * u_exp
    z_mid = 0.0
    z_top = 0.64 * u_exp

    # Bottom shell wireframe
    bot_p = _get_cached("dev_bot", lambda: make_extruded_poly_part("bot", outer_xy, -0.14, 0.0, mat="wire_dim", line_w=0.95))
    fc.draw_part_mesh(cam, bot_p, offset=(0, 0, z_bot), opacity=chassis_alpha * (0.45 + 0.55 * u_exp))

    # Mid main frame wireframe + side buttons + connector notches
    mid_p = _get_cached("dev_mid", lambda: make_extruded_poly_part("mid", outer_xy, 0.0, H_dev, mat="wire_bright", line_w=1.1))
    fc.draw_part_mesh(cam, mid_p, offset=(0, 0, z_mid), opacity=chassis_alpha)
    mid_in = _get_cached("dev_mid_in", lambda: make_extruded_poly_part("mid_in", inner_xy, 0.04, H_dev, mat="wire_dim", line_w=0.8))
    fc.draw_part_mesh(cam, mid_in, offset=(0, 0, z_mid), opacity=chassis_alpha * 0.75)

    # Side mechanical fastener / port details along left/right edges
    for side_x in (-W_dev * 0.5, W_dev * 0.5):
        for by0, by1 in ((0.45, 0.85), (-0.10, 0.25)):
            pts_b = np.array([[side_x, by0, 0.07 + z_mid], [side_x, by1, 0.07 + z_mid],
                              [side_x, by1, 0.16 + z_mid], [side_x, by0, 0.16 + z_mid]], dtype=np.float32)
            bxy, _ = cam.project_points(pts_b)
            fc.draw_polyline_2d(bxy, pal["edge_mid"], 0.9, chassis_alpha * 0.8, closed=True)

    # Internal logic-board / control PCB layout (upper + right bay)
    if reveal_frac > 0.02:
        pcb_a = chassis_alpha * clamp(reveal_frac * 1.4, 0.0, 1.0)
        clip_y = lerp(L_dev * 0.55, -L_dev * 0.55, reveal_frac)
        ic_boxes = [
            (0.42, 1.38, 0.62, 0.56),   # main module block
            (-0.46, 1.48, 0.52, 0.42),  # sensor bay 1
            (-0.46, 0.98, 0.44, 0.36),  # sensor bay 2
            (0.54, 0.82, 0.36, 0.34),   # regulator
            (0.08, 1.56, 0.26, 0.24),   # controller sub
            (0.46, -1.62, 0.56, 0.28),  # port interface
            (-0.35, -1.62, 0.66, 0.24), # thermal bar
        ]
        for ix, iy, iw, il in ic_boxes:
            if iy < clip_y and u_exp < 0.05:
                continue
            rpts = rounded_rect_2d(iw, il, 0.05, 3)
            r3 = np.column_stack([rpts[:, 0] + ix, rpts[:, 1] + iy, np.full(len(rpts), H_dev * 0.72 + z_mid)])
            rxy, _ = cam.project_points(r3.astype(np.float32))
            fc.draw_polyline_2d(rxy, pal["edge_mid"], 0.95, pcb_a * 0.85, closed=True)

        # Glowing L-shaped PCB routing trace perimeter
        l_board = np.array([
            [-0.86, 1.82, H_dev * 0.75 + z_mid], [0.86, 1.82, H_dev * 0.75 + z_mid],
            [0.86, 0.58, H_dev * 0.75 + z_mid], [0.24, 0.58, H_dev * 0.75 + z_mid],
            [0.24, 0.92, H_dev * 0.75 + z_mid], [-0.86, 0.92, H_dev * 0.75 + z_mid],
        ], dtype=np.float32)
        if np.max(l_board[:, 1]) >= clip_y or u_exp > 0.05:
            lxy, _ = cam.project_points(l_board)
            fc.draw_polyline_2d(lxy, pal["edge_bright"], 1.1, pcb_a * (0.65 + 0.35 * u_exp), closed=True)

    # Top cover glass wireframe (visible during explosion sandwich!)
    if u_exp > 0.02:
        top_p = _get_cached("dev_top", lambda: make_extruded_poly_part("top", outer_xy, H_dev, H_dev + 0.07, mat="wire_dim", line_w=0.9))
        fc.draw_part_mesh(cam, top_p, offset=(-0.10 * u_exp, 0.10 * u_exp, z_top), opacity=0.58 * u_exp)

    # L-shaped core energy/fuel/media module (lifts cleanly on u_lift!)
    if reveal_frac > 0.08 and u_exp < 0.92:
        core_vis = clamp((reveal_frac - 0.08) * 1.4, 0.0, 1.0) * (1.0 - u_exp * 0.75)
        lz = 0.06 + u_lift * 1.18
        lx0, lx1 = -0.84, 0.78
        ly0, ly1 = -1.42, 0.82
        step_x, step_y = 0.18, 0.42
        l_poly = np.array([
            [lx0, ly0], [lx1, ly0], [lx1, step_y], [step_x, step_y], [step_x, ly1], [lx0, ly1],
        ], dtype=np.float32)
        lh = 0.16
        # Fill level inside L-shaped cavity along Y (ly0 -> ly1)
        fill_v = clamp(float(eval_track(t, fill_track, 0.0)), 0.0, 1.0)
        if fill_v > 0.008:
            y_cut = lerp(ly0, ly1, fill_v)
            if y_cut <= step_y:
                fp = np.array([[lx0, ly0], [lx1, ly0], [lx1, y_cut], [lx0, y_cut]], dtype=np.float32)
                mx0, mx1 = lx0, lx1
            else:
                fp = np.array([[lx0, ly0], [lx1, ly0], [lx1, step_y], [step_x, step_y], [step_x, y_cut], [lx0, y_cut]], dtype=np.float32)
                mx0, mx1 = lx0, step_x
            f_bot = np.column_stack([fp, np.full(len(fp), lz)]).astype(np.float32)
            f_top = np.column_stack([fp, np.full(len(fp), lz + lh)]).astype(np.float32)
            fb_xy, _ = cam.project_points(f_bot)
            ft_xy, _ = cam.project_points(f_top)
            fc._blend_poly(fb_xy, pal["primary_deep"], 0.35 * core_vis, 0.15)
            fc._blend_poly(ft_xy, pal["primary"], 0.44 * core_vis, 0.32 * core_vis)
            fc.draw_polyline_2d(ft_xy, pal["primary_glow"], 1.35, 0.92 * core_vis, glow_k=0.65 * core_vis, closed=True)
            # Razor-bright front meniscus 3D face bar!
            men = np.array([[mx0, y_cut, lz], [mx1, y_cut, lz], [mx1, y_cut, lz + lh], [mx0, y_cut, lz + lh]], dtype=np.float32)
            men_xy, _ = cam.project_points(men)
            fc._blend_poly(men_xy, pal["primary_glow"], 0.88 * core_vis, 0.95 * core_vis)
            fc.draw_line_2d(men_xy[2], men_xy[3], (225, 255, 248), 2.4, core_vis, glow_k=1.1 * core_vis)

        # L-module crisp white-grey CAD wireframe box + connector lug
        lb = np.column_stack([l_poly, np.full(len(l_poly), lz)]).astype(np.float32)
        lt = np.column_stack([l_poly, np.full(len(l_poly), lz + lh)]).astype(np.float32)
        lb_xy, _ = cam.project_points(lb)
        lt_xy, _ = cam.project_points(lt)
        ew_col = pal["white_hi"] if u_lift > 0.25 else pal["edge_bright"]
        fc.draw_polyline_2d(lb_xy, ew_col, 0.95, 0.52 * core_vis, closed=True)
        fc.draw_polyline_2d(lt_xy, ew_col, 1.35, 0.94 * core_vis, glow_k=0.14 * core_vis, closed=True)
        for k in range(len(l_poly)):
            fc.draw_line_2d(lb_xy[k], lt_xy[k], ew_col, 0.95, 0.62 * core_vis)
        # Small connector lug
        lug = np.array([[step_x, 0.56, lz + lh], [step_x + 0.16, 0.56, lz + lh],
                        [step_x + 0.16, 0.72, lz + lh], [step_x, 0.72, lz + lh]], dtype=np.float32)
        lug_xy, _ = cam.project_points(lug)
        fc.draw_polyline_2d(lug_xy, ew_col, 1.0, 0.85 * core_vis, closed=True)

        # Side unknown caliper ? unit right after initial scan-in
        u_unk = window_envelope(t, scan_in[1] - 0.30, scan_in[1] + 0.05, lift_w[0] - 0.05, lift_w[0] + 0.22)
        if u_unk > 0.02:
            cp0 = cam.project_one((lx1 + 0.28, ly0, lz + lh))[:2]
            cp1 = cam.project_one((lx1 + 0.28, step_y, lz + lh))[:2]
            fc.draw_cad_caliper(cp0, cp1, slice_cfg.get("unknown_label", "总量: ?"), text_side="right", font_size=12.5, alpha=u_unk)

    # Energy/Volume conservation L-conduit + upper-left glowing rounded-rect slice stack!
    dis_t0 = float(slice_cfg.get("start_t", 2.95))
    dis_t1 = float(slice_cfg.get("end_t", 4.75))
    stack_out0 = lift_w[1] - 0.45
    stack_out1 = lift_w[1] - 0.10
    u_stack_vis = window_envelope(t, dis_t0 - 0.15, dis_t0 + 0.20, stack_out0, stack_out1)
    if u_stack_vis > 0.02:
        lz = 0.06 + u_lift * 1.18 + 0.16
        conduit = np.array([
            [0.34, 0.64, lz],
            [-0.42, 1.38, lz],
            [-1.35, 0.55, lz],
            [-1.58, 0.76, lz],
        ], dtype=np.float32)
        c_xy, _ = cam.project_points(conduit)
        fc.draw_polyline_2d(c_xy, pal["primary_glow"], 1.35, 0.90 * u_stack_vis, glow_k=0.65 * u_stack_vis)
        max_sl = int(slice_cfg.get("max_slices", 10))
        u_dis = seg_progress(t, dis_t0, dis_t1, "linear")
        f_sl = u_dis * max_sl
        n_full = int(math.floor(f_sl))
        frac = f_sl - n_full
        sx_c, sy_c = -1.92, 1.02
        sl_xy = rounded_rect_2d(0.76, 0.98, 0.11, 4)
        dz_sl = 0.072
        for si in range(min(max_sl, n_full + (1 if frac > 0.02 else 0))):
            is_new = (si == n_full and n_full < max_sl)
            sa = (apply_ease(frac, "out_cubic") if is_new else 1.0) * u_stack_vis
            drop = (1.0 - apply_ease(frac, "out_cubic")) * 0.28 if is_new else 0.0
            sz = lz - 0.06 + si * dz_sl + drop
            s3 = np.column_stack([sl_xy[:, 0] + sx_c, sl_xy[:, 1] + sy_c, np.full(len(sl_xy), sz)]).astype(np.float32)
            s2, _ = cam.project_points(s3)
            fc._blend_poly(s2, pal["primary"], 0.22 * sa, 0.26 * sa)
            fc.draw_polyline_2d(s2, pal["primary_glow"], 1.25, 0.92 * sa, glow_k=0.68 * sa, closed=True)
        # CAD height caliper + rolling readout!
        u_read = seg_progress(t, dis_t1 - 0.45, dis_t1 + 0.15, "out_cubic") * u_stack_vis
        if u_read > 0.02:
            val_cur = int(round(float(slice_cfg.get("max_value", 4832)) * clamp(u_dis, 0.0, 1.0)))
            p_b = cam.project_one((sx_c - 0.56, sy_c - 0.35, lz - 0.06))[:2]
            p_t = cam.project_one((sx_c - 0.56, sy_c - 0.35, lz - 0.06 + max(1, min(max_sl, f_sl)) * dz_sl))[:2]
            fc.draw_cad_caliper(p_b, p_t, f"{val_cur:,} {slice_cfg.get('unit', '')}".strip(),
                                text_side="left", font_size=16.0, alpha=u_read)

    # Translucent 3D scanning cross-section blade
    if scan_y is not None:
        sp = np.array([
            [-W_dev * 0.68, scan_y, -0.22], [W_dev * 0.68, scan_y, -0.22],
            [W_dev * 0.68, scan_y, H_dev + 0.36], [-W_dev * 0.68, scan_y, H_dev + 0.36],
        ], dtype=np.float32)
        spxy, _ = cam.project_points(sp)
        fc._blend_poly(spxy, pal["white_hi"], 0.10, 0.12)
        fc.draw_polyline_2d(spxy, pal["white_hi"], 1.6, 0.86, glow_k=0.58, closed=True)
        # Glowing body intersection rim
        rim = np.array([
            [-W_dev * 0.5, scan_y, 0.0], [W_dev * 0.5, scan_y, 0.0],
            [W_dev * 0.5, scan_y, H_dev], [-W_dev * 0.5, scan_y, H_dev],
        ], dtype=np.float32)
        rxy, _ = cam.project_points(rim)
        fc.draw_polyline_2d(rxy, pal["secondary"], 2.2, 0.96, glow_k=0.92, closed=True)

    # Macro exploded control chip (2% high-glow cyan!) + N vertical parallel telemetry pillar traces!
    if u_chip > 0.01:
        ch_x, ch_y, ch_z = 0.02, 0.96, H_dev * 0.78 + z_mid
        cw, cl, chh = 0.28, 0.30, 0.045
        pulse = 0.88 + 0.12 * math.sin(t * 4.2)
        c_pts = np.array([
            [ch_x - cw * 0.5, ch_y - cl * 0.5, ch_z], [ch_x + cw * 0.5, ch_y - cl * 0.5, ch_z],
            [ch_x + cw * 0.5, ch_y + cl * 0.5, ch_z], [ch_x - cw * 0.5, ch_y + cl * 0.5, ch_z],
            [ch_x - cw * 0.5, ch_y - cl * 0.5, ch_z + chh], [ch_x + cw * 0.5, ch_y - cl * 0.5, ch_z + chh],
            [ch_x + cw * 0.5, ch_y + cl * 0.5, ch_z + chh], [ch_x - cw * 0.5, ch_y + cl * 0.5, ch_z + chh],
        ], dtype=np.float32)
        cxy, _ = cam.project_points(c_pts)
        # Outer pad ring
        pad_pts = np.array([
            [ch_x - cw * 0.82, ch_y - cl * 0.82, ch_z], [ch_x + cw * 0.82, ch_y - cl * 0.82, ch_z],
            [ch_x + cw * 0.82, ch_y + cl * 0.82, ch_z], [ch_x - cw * 0.82, ch_y + cl * 0.82, ch_z],
        ], dtype=np.float32)
        fc.draw_polyline_2d(cam.project_points(pad_pts)[0], pal["secondary"], 1.0, 0.55 * u_chip, glow_k=0.4, closed=True)
        fc._blend_poly(cxy[[4, 5, 6, 7]], pal["secondary"], 0.96 * u_chip, 1.35 * u_chip * pulse)
        fc._blend_poly(cxy[[0, 1, 5, 4]], pal["primary_glow"], 0.85 * u_chip, 0.9 * u_chip)
        fc.draw_polyline_2d(cxy[[4, 5, 6, 7]], (235, 255, 255), 1.6, u_chip, glow_k=1.2 * u_chip, closed=True)

        # Left 45-deg elbow bilingual chip label
        chip_px, chip_py, _ = cam.project_one((ch_x, ch_y, ch_z + chh))
        u_cl = seg_progress(t, explode_at + 0.58, explode_at + 0.95, "out_cubic")
        if u_cl > 0.02:
            el1 = (chip_px - 34 * ssaa, chip_py - 36 * ssaa)
            el2 = (chip_px - 102 * ssaa, chip_py - 36 * ssaa)
            fc.draw_line_2d((chip_px, chip_py), el1, pal["edge_bright"], 1.1, 0.85 * u_cl)
            fc.draw_line_2d(el1, el2, pal["edge_bright"], 1.1, 0.85 * u_cl)
            fc.draw_text(el2[0] - 8 * ssaa, el2[1] - 4 * ssaa, chip_lbl["text"], 15.5,
                         pal["primary_glow"], bold=True, anchor="rm", alpha=u_cl, glow_k=0.35)
            fc.draw_text(el2[0] - 8 * ssaa, el2[1] + 15 * ssaa, chip_lbl.get("en", ""), 9.8,
                         pal["text_muted"], mono=True, anchor="rm", alpha=0.88 * u_cl, tracking=1.0)

        # Vertical parallel telemetry pillar traces + climbing white-cyan light beads!
        n_ch = len(channels)
        ch_start = explode_at + 0.56
        for ci, ch in enumerate(channels):
            uc = stagger_progress(t, ci, ch_start, 0.24, 0.34, "out_cubic")
            if uc <= 0.01:
                continue
            off_y = (ci - (n_ch - 1) * 0.5) * 0.11
            p_pin = (ch_x + cw * 0.5, ch_y + off_y, ch_z + 0.01)
            p_bend = (ch_x + cw * 0.5 + 0.24, ch_y + off_y, ch_z + 0.01)
            p_top_z = ch_z + (0.98 + (n_ch - 1 - ci) * 0.14) * uc
            p_top = (p_bend[0], p_bend[1], p_top_z)
            px_pin = cam.project_one(p_pin)[:2]
            px_bend = cam.project_one(p_bend)[:2]
            px_top = cam.project_one(p_top)[:2]
            fc.draw_line_2d(px_pin, px_bend, pal["secondary"], 1.4, 0.92 * uc, glow_k=0.75 * uc)
            fc.draw_line_2d(px_bend, px_top, pal["secondary"], 1.65, 0.95 * uc, glow_k=0.95 * uc)
            # Climbing light beads
            for bi in range(2):
                bu = (t * 0.85 + ci * 0.27 + bi * 0.5) % 1.0
                if bu <= uc:
                    bx, by = lerp(px_bend[0], px_top[0], bu), lerp(px_bend[1], px_top[1], bu)
                    fc.draw_circle_2d(bx, by, 2.5, (238, 255, 255), 0.96 * uc, glow_k=1.2)
            # Horizontal grey leader line to right bilingual label
            u_tx = stagger_progress(t, ci, ch_start + 0.14, 0.24, 0.28, "out_cubic")
            if u_tx > 0.02:
                tap_z = ch_z + (0.88 - ci * 0.25)
                tap_px = cam.project_one((p_bend[0], p_bend[1], tap_z))[:2]
                lbl_x = fc.w * (0.76 if not portrait else 0.72)
                lbl_y = fc.h * (0.24 + ci * 0.105 if not portrait else 0.21 + ci * 0.075)
                el_x = tap_px[0] + 32 * ssaa
                fc.draw_line_2d(tap_px, (el_x, lbl_y), pal["edge_mid"], 0.95, 0.78 * u_tx)
                fc.draw_line_2d((el_x, lbl_y), (lbl_x - 10 * ssaa, lbl_y), pal["edge_mid"], 0.95, 0.78 * u_tx)
                fc.draw_circle_2d(tap_px[0], tap_px[1], 2.2, pal["white_hi"], u_tx)
                fc.draw_text(lbl_x, lbl_y - 3 * ssaa, ch["text"], 14.5, pal["white_hi"], bold=False, anchor="lm", alpha=u_tx)
                fc.draw_text(lbl_x, lbl_y + 13 * ssaa, ch.get("en", ""), 9.0, pal["text_muted"], mono=True, anchor="lm", alpha=0.82 * u_tx, tracking=0.8)

    return fc.finalize(bloom)


def _draw_coronary_telemetry_scene(fc: FrameCanvas, cam: Camera3D, t: float, dur: float, ssaa: float, pal: dict,
                                   scan_in, lift_w, fill_track, slice_cfg, scan_reset, explode_at,
                                   u_exp, u_chip, chip_lbl, channels):
    """Bio-medical generalization of M3: 3D coronary artery vessel + diamond stent + blood-flow telemetry."""
    parts = _get_cached("coronary_parts", build_coronary_vessel_parts)
    portrait = (fc.h > fc.w * 1.08)
    n_x = np.array([1.0, 0.0, 0.0], dtype=np.float32)

    scan_x = None
    cut_d = 3.0
    if scan_in[0] <= t <= scan_in[1]:
        u = seg_progress(t, scan_in[0], scan_in[1], "in_out_cubic")
        cut_d = lerp(2.5, -2.5, u)
        scan_x = cut_d
    elif t > scan_in[1] and (not scan_reset or t < scan_reset[0]):
        cut_d = -2.5
    elif scan_reset and scan_reset[0] <= t <= scan_reset[1]:
        u = seg_progress(t, scan_reset[0], scan_reset[1], "in_out_cubic")
        cut_d = lerp(-2.5, 2.5, u)
        scan_x = cut_d
    else:
        cut_d = lerp(2.5, -0.35, u_exp)

    # Outer & middle arterial walls sliced cleanly along plane x = cut_d (exploded radially on Z during u_exp!)
    fc.draw_part_mesh(fc_cam := cam, parts["outer"], offset=(0, 0, 0.58 * u_exp), opacity=0.72,
                      slice_plane=(n_x, cut_d, True))
    # Ghost continuation of sliced outer wall for 3D shape continuity
    fc.draw_part_mesh(cam, parts["outer"], offset=(0, 0, 0.58 * u_exp), opacity=0.17, wire_only=True,
                      slice_plane=(n_x, cut_d, False))
    fc.draw_part_mesh(cam, parts["mid"], offset=(0, 0, -0.45 * u_exp), opacity=0.52,
                      slice_plane=(n_x, cut_d + 0.35, True))

    # Eccentric lipid plaque cushion (coral red stress color)
    u_in = clamp((2.3 - cut_d) / 3.8, 0.15, 1.0)
    fc.draw_part_mesh(cam, parts["plaque"], offset=(0, 0, -0.22 * u_exp), opacity=0.88 * u_in)

    # Diamond-lattice glowing coronary stent expanding slightly with heartbeat micro-motion!
    hb = 1.0 + 0.028 * math.sin(t * 5.2) ** 4
    stent_lift = window_envelope(t, lift_w[0], lift_w[0] + 0.45, lift_w[1] - 0.4, lift_w[1]) * 0.55
    st = parts["stent"]
    s_lines = st.extra_lines.copy()
    s_lines[:, :, 1:] *= hb
    s_lines[:, :, 2] += stent_lift
    p0, _ = cam.project_points(s_lines[:, 0, :])
    p1, _ = cam.project_points(s_lines[:, 1, :])
    fc.draw_segments_batch_2d(p0, p1, pal["primary_glow"], 1.45, 0.94 * u_in, glow_k=0.78 * u_in)

    # Animated blood flow streamline beads passing through the stent lumen!
    rng = np.random.default_rng(909)
    for bi in range(28):
        ang = rng.uniform(0, math.tau)
        rad = rng.uniform(0.08, 0.52)
        spd = 1.45 + (1.0 - rad / 0.55) * 0.9  # laminar parabolic Poiseuille flow profile!
        bx = ((rng.uniform(-2.4, 2.4) + t * spd + 2.4) % 4.8) - 2.4
        by = rad * math.cos(ang)
        bz = rad * math.sin(ang) + stent_lift * 0.4
        bpx, bpy, _ = cam.project_one((bx, by, bz))
        bcol = pal["secondary"] if bi % 3 == 0 else pal["primary_glow"]
        fc.draw_circle_2d(bpx, bpy, 2.1 if bi % 3 == 0 else 1.5, bcol, 0.85, glow_k=0.82)

    # Volume-conservation perfusion slice stack during discharge phase
    dis_t0 = float(slice_cfg.get("start_t", 2.0))
    dis_t1 = float(slice_cfg.get("end_t", 4.6))
    u_sv = window_envelope(t, dis_t0 - 0.2, dis_t0 + 0.25, lift_w[1] - 0.4, lift_w[1])
    if u_sv > 0.02:
        con = np.array([[1.38, 0.0, stent_lift + 0.3], [1.75, 0.85, stent_lift + 0.6], [-0.45, 1.55, stent_lift + 0.9]], dtype=np.float32)
        fc.draw_polyline_2d(cam.project_points(con)[0], pal["primary_glow"], 1.3, 0.85 * u_sv, glow_k=0.65 * u_sv)
        u_dis = seg_progress(t, dis_t0, dis_t1, "in_out_sine")
        max_sl = int(slice_cfg.get("max_slices", 10))
        f_sl = u_dis * max_sl
        ring_a = np.linspace(0, math.tau, 24)
        for si in range(min(max_sl, int(math.ceil(f_sl)))):
            sa = clamp(f_sl - si, 0.0, 1.0) * u_sv
            sz = stent_lift + 0.72 + si * 0.09
            r3 = np.column_stack([-0.75 + 0.46 * np.cos(ring_a), 1.65 + 0.46 * np.sin(ring_a), np.full(24, sz)]).astype(np.float32)
            r2, _ = cam.project_points(r3)
            fc._blend_poly(r2, pal["primary"], 0.22 * sa, 0.25 * sa)
            fc.draw_polyline_2d(r2, pal["primary_glow"], 1.25, 0.92 * sa, glow_k=0.65 * sa, closed=True)
        val = int(round(float(slice_cfg.get("max_value", 72)) * u_dis))
        pb = cam.project_one((-1.32, 1.65, stent_lift + 0.72))[:2]
        pt = cam.project_one((-1.32, 1.65, stent_lift + 0.72 + max(1.0, f_sl) * 0.09))[:2]
        fc.draw_cad_caliper(pb, pt, f"{val} {slice_cfg.get('unit', 'mL/beat')}", text_side="left", font_size=14.5, alpha=u_sv)

    # Dynamic scanning glass plane
    if scan_x is not None:
        sp = np.array([[scan_x, -1.55, -1.45], [scan_x, 1.55, -1.45], [scan_x, 1.55, 1.45], [scan_x, -1.55, 1.45]], dtype=np.float32)
        spxy, _ = cam.project_points(sp)
        fc._blend_poly(spxy, pal["white_hi"], 0.09, 0.10)
        fc.draw_polyline_2d(spxy, pal["white_hi"], 1.5, 0.85, glow_k=0.52, closed=True)

    # Stent pressure/flow sensor node + 3 vertical telemetry traces
    if u_chip > 0.01:
        nx, ny, nz = 0.05, -0.22, 0.68
        cpx, cpy, _ = cam.project_one((nx, ny, nz))
        fc.draw_circle_2d(cpx, cpy, 7.0, pal["primary_glow"], 0.95 * u_chip, glow_k=1.35 * u_chip)
        fc.draw_circle_2d(cpx, cpy, 12.0, pal["primary"], 0.55 * u_chip, filled=False, width=1.2)
        el1, el2 = (cpx - 32 * ssaa, cpy - 34 * ssaa), (cpx - 108 * ssaa, cpy - 34 * ssaa)
        fc.draw_line_2d((cpx, cpy), el1, pal["edge_bright"], 1.1, 0.85 * u_chip)
        fc.draw_line_2d(el1, el2, pal["edge_bright"], 1.1, 0.85 * u_chip)
        fc.draw_text(el2[0] - 8 * ssaa, el2[1] - 4 * ssaa, chip_lbl["text"], 15.0, pal["primary_glow"], bold=True, anchor="rm", alpha=u_chip)
        fc.draw_text(el2[0] - 8 * ssaa, el2[1] + 14 * ssaa, chip_lbl.get("en", ""), 9.5, pal["text_muted"], mono=True, anchor="rm", alpha=u_chip)
        for ci, ch in enumerate(channels):
            uc = stagger_progress(t, ci, explode_at + 0.72, 0.30, 0.40, "out_cubic")
            if uc <= 0.01:
                continue
            bx3 = (nx + 0.22 + ci * 0.14, ny, nz)
            tx3 = (bx3[0], bx3[1], nz + (0.96 + (len(channels) - 1 - ci) * 0.14) * uc)
            bp2, tp2 = cam.project_one(bx3)[:2], cam.project_one(tx3)[:2]
            tcol = pal["secondary"] if ci == 1 else pal["primary_glow"]
            fc.draw_line_2d(bp2, tp2, tcol, 1.6, 0.95 * uc, glow_k=0.92 * uc)
            bu = (t * 0.9 + ci * 0.31) % 1.0
            fc.draw_circle_2d(lerp(bp2[0], tp2[0], bu), lerp(bp2[1], tp2[1], bu), 2.4, (242, 255, 255), uc, glow_k=1.15)
            lbl_x = fc.w * (0.76 if not portrait else 0.70)
            lbl_y = fc.h * (0.20 + ci * 0.105 if not portrait else 0.18 + ci * 0.075)
            tap = cam.project_one((bx3[0], bx3[1], nz + 0.82 - ci * 0.22))[:2]
            fc.draw_line_2d(tap, (tap[0] + 28 * ssaa, lbl_y), pal["edge_mid"], 0.95, 0.78 * uc)
            fc.draw_line_2d((tap[0] + 28 * ssaa, lbl_y), (lbl_x - 10 * ssaa, lbl_y), pal["edge_mid"], 0.95, 0.78 * uc)
            fc.fill_rect(lbl_x - 6 * ssaa, lbl_y - 16 * ssaa, lbl_x + 92 * ssaa, lbl_y + 22 * ssaa, pal["bg_solid"], alpha=0.78 * uc, radius=4 * ssaa)
            fc.draw_text(lbl_x, lbl_y - 3 * ssaa, ch["text"], 14.5, pal["white_hi"], anchor="lm", alpha=uc)
            fc.draw_text(lbl_x, lbl_y + 13 * ssaa, ch.get("en", ""), 9.0, pal["text_muted"], mono=True, anchor="lm", alpha=0.86 * uc)


# ==============================================================================
# M4: ortho_micro (05-U04) — 2D hatched blueprint + double-blink 8-handle box
#     + 3D isometric exploded micro-layer defect stack + drawer notch tags!
# ==============================================================================
def render_ortho_micro(shot: dict, t: float, w: int, h: int, ssaa: float, pal: dict, bloom: dict) -> np.ndarray:
    portrait = (h > w * 1.08)
    btheme = shot.get("blueprint_theme", "turbine_blade")
    select_at = float(shot.get("select_at", 0.55))
    micro_at = float(shot.get("micro_at", 0.78))
    tags_at = float(shot.get("tags_at", 3.15))
    tags = shot.get("tags", ["表层氧化增厚", "热震微裂纹", "界面剥落", "高温蠕变", "微孔堵塞", "..."])

    fc = FrameCanvas(w, h, ssaa, pal)
    fc.draw_ortho_micro_grid(spacing_px=18.0, major_every=4, alpha=0.82)

    u_sel = 1.0 if t >= select_at else 0.0
    # Authentic 1-beat electronic scanner double-blink!
    if select_at + 0.13 <= t <= select_at + 0.25:
        u_sel = 0.0
    u_micro = seg_progress(t, micro_at, micro_at + 0.45, "out_quart")
    u_tags = seg_progress(t, tags_at, tags_at + 0.45, "in_out_cubic")

    if portrait:
        bp_w, bp_h = fc.w * 0.40, fc.h * 0.47
        bp_cx = lerp(fc.w * 0.50, fc.w * 0.25, u_micro)
        bp_cy = lerp(fc.h * 0.42, fc.h * 0.34, u_tags)
        mv_w, mv_h = fc.w * 0.45 * u_micro, fc.h * 0.42 * u_micro
        mv_cx = fc.w * 0.73
        mv_cy = bp_cy
    else:
        bp_w, bp_h = fc.w * 0.215, fc.h * 0.72
        bp_cx = lerp(fc.w * 0.48, fc.w * 0.35, u_micro)
        bp_cx = lerp(bp_cx, fc.w * 0.255, u_tags)
        bp_cy = fc.h * 0.49
        sc_t = lerp(1.0, 0.90, u_tags)
        bp_w *= sc_t
        bp_h *= sc_t
        mv_w = fc.w * 0.305 * sc_t * lerp(0.15, 1.0, u_micro)
        mv_h = fc.h * 0.66 * sc_t * lerp(0.15, 1.0, u_micro)
        mv_cx = lerp(fc.w * 0.65, fc.w * 0.525, u_tags)
        mv_cy = bp_cy

    # ---- Left Panel: 2D Orthographic Engineering Cutaway Blueprint ----
    bx0, by0 = bp_cx - bp_w * 0.5, bp_cy - bp_h * 0.5
    bx1, by1 = bp_cx + bp_w * 0.5, bp_cy + bp_h * 0.5
    outer_poly = _make_2d_rounded(bx0, by0, bx1, by1, bp_w * 0.14)
    inner_poly = _make_2d_rounded(bx0 + 6 * ssaa, by0 + 6 * ssaa, bx1 - 6 * ssaa, by1 - 6 * ssaa, bp_w * 0.11)

    if u_sel < 0.5:
        # Unselected bright orthographic CAD blueprint white plate
        fc._blend_poly(outer_poly, pal["card_light"], 0.96)
        fc.draw_polyline_2d(outer_poly, (248, 250, 249), 2.2, 0.95, closed=True)
        fc.draw_polyline_2d(inner_poly, (48, 54, 52), 1.3, 0.90, closed=True)
        sub_bg, sub_line = (212, 217, 215), (42, 48, 46)
    else:
        # Selected mode: dark outer frame + architectural +-45 deg pen-hatched non-selected zones!
        fc._blend_poly(outer_poly, (18, 22, 21), 0.98)
        fc.draw_polyline_2d(outer_poly, pal["edge_bright"], 2.2, 0.92, closed=True)
        fc.fill_hatched_poly(inner_poly, (14, 17, 17), (52, 62, 59), spacing=4.6, angle_deg=-45.0, line_w=0.8)
        fc.draw_polyline_2d(inner_poly, pal["edge_mid"], 1.1, 0.85, closed=True)
        sub_bg, sub_line = (16, 20, 19), (66, 78, 74)

    # Theme-specific detailed sub-component geometry inside blueprint
    sel_box = _draw_blueprint_internals(fc, btheme, bx0, by0, bp_w, bp_h, u_sel > 0.5, sub_bg, sub_line, ssaa, pal,
                                        shot.get("selected_part_title", "核心区"),
                                        shot.get("selected_part_sub", "SPEC · ZONE A"))

    if u_sel > 0.5:
        sx0, sy0, sx1, sy1 = sel_box
        fc.draw_selection_box_8handles(sx0, sy0, sx1, sy1, pal["primary_glow"], alpha=1.0, handle_r=3.6)

    # ---- Right Drawer Tags (drawn clipped from behind micro-viewport right edge!) ----
    mv_x0, mv_y0 = mv_cx - mv_w * 0.5, mv_cy - mv_h * 0.5
    mv_x1, mv_y1 = mv_cx + mv_w * 0.5, mv_cy + mv_h * 0.5
    if u_tags > 0.01 and tags:
        nt = len(tags)
        if portrait:
            cols_t = 2
            rows_t = math.ceil(nt / cols_t)
            tw_box = fc.w * 0.41
            gap_x = fc.w * 0.04
            gap_y = 14 * ssaa
            th_box = 42 * ssaa
            gx0 = fc.w * 0.5 - tw_box - gap_x * 0.5
            gy0 = fc.h * 0.64
            for ti, ttxt in enumerate(tags):
                ut = stagger_progress(t, ti, tags_at + 0.14, 0.11, 0.34, "out_quart")
                if ut <= 0.01:
                    continue
                rr, cc = divmod(ti, cols_t)
                tcx = gx0 + cc * (tw_box + gap_x) + tw_box * 0.5
                tcy = gy0 + rr * (th_box + gap_y) + th_box * 0.5 + (1.0 - ut) * 20 * ssaa
                fc.draw_notch_tag(tcx, tcy, ttxt, font_size=14.0, min_w=tw_box / ssaa,
                                  pad_y=10.0, border_color=pal["primary"], notch_color=pal["primary_glow"], alpha=ut)
        else:
            clip_tags = (int(mv_x1 + 2), 0, fc.w, fc.h)
            tag_w = fc.w * 0.195
            tag_cx_final = mv_x1 + fc.w * 0.042 + tag_w * 0.5
            total_th = mv_h * 0.88
            step_y = total_th / max(1, nt)
            ty_start = mv_y0 + (mv_h - total_th) * 0.5 + step_y * 0.5
            for ti, ttxt in enumerate(tags):
                ut = stagger_progress(t, ti, tags_at + 0.14, 0.125, 0.36, "out_quart")
                if ut <= 0.01:
                    continue
                tcx = lerp(mv_x1 - tag_w * 0.45, tag_cx_final, ut)
                tcy = ty_start + ti * step_y
                fc.draw_notch_tag(tcx, tcy, ttxt, font_size=15.0, min_w=tag_w / ssaa,
                                  pad_y=10.5, border_color=pal["primary"], notch_color=pal["primary_glow"],
                                  alpha=clamp(ut * 1.4, 0.0, 1.0), clip_rect=clip_tags)

    # ---- Center Panel: Rounded Pointer Callout Micro 3D Exploded Layer Stack ----
    if u_micro > 0.02:
        fc.draw_pointer_card(mv_x0, mv_y0, mv_x1, mv_y1, pointer_y=mv_cy, pointer_side="left",
                             pointer_size=14.0, radius=11.0, border_color=pal["edge_bright"], alpha=u_micro)
        m_clip = (int(mv_x0 + 3), int(mv_y0 + 3), int(mv_x1 - 3), int(mv_y1 - 3))
        m_zoom = (min(mv_w, mv_h) / max(1.0, min(fc.w, fc.h))) * (1.28 if portrait else 1.42)
        m_cam = Camera3D(fc.w, fc.h, mode="ortho", yaw_deg=-38.0 + breathe(t, 9.0, 2.2),
                         pitch_deg=31.0, target=(0.0, 0.0, 0.36),
                         zoom=m_zoom, ortho_span=4.35,
                         screen_offset=((mv_cx - fc.w * 0.5) / fc.w, (mv_cy - fc.h * 0.5) / fc.h - 0.015))

        u_grow = seg_progress(t, micro_at + 0.35, tags_at - 0.15, "in_out_cubic")
        u_sep = seg_progress(t, micro_at + 0.05, micro_at + 0.85, "out_cubic")
        layer_defs = [
            (-0.48, 1.42, 1.05, 0.06, pal["edge_mid"], 0.12, 0.62),  # bottom substrate tray
            (0.18 * u_sep, 1.18, 0.86, 0.08, pal["edge_bright"], 0.14, 0.78),  # lower layer
            (0.56 * u_sep, 1.18, 0.86, 0.11, pal["edge_bright"], 0.16, 0.86),  # active defect layer
            (0.96 * u_sep, 1.18, 0.86, 0.14, pal["edge_mid"], 0.10, 0.72),     # upper protective shell
        ]
        # Draw bottom mounting recess
        for lz, lw, ld, lth, lcol, lfa, lea in layer_defs:
            pts8 = np.array([
                [-lw, -ld, lz], [lw, -ld, lz], [lw, ld, lz], [-lw, ld, lz],
                [-lw, -ld, lz + lth], [lw, -ld, lz + lth], [lw, ld, lz + lth], [-lw, ld, lz + lth],
            ], dtype=np.float32)
            p2, _ = m_cam.project_points(pts8)
            fc._blend_poly(p2[[4, 5, 6, 7]], (32, 38, 36), lfa * u_micro, 0.0, m_clip)
            for a, b in ((0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (6, 7), (7, 4), (0, 4), (1, 5), (2, 6), (3, 7)):
                fc.draw_line_2d(p2[a], p2[b], lcol, 0.95, lea * u_micro, clip_rect=m_clip)
        # Inner cutout frame on bottom plate
        ib = np.array([[-1.08, -0.76, -0.42], [1.08, -0.76, -0.42], [1.08, 0.76, -0.42], [-1.08, 0.76, -0.42]], dtype=np.float32)
        fc.draw_polyline_2d(m_cam.project_points(ib)[0], pal["edge_dim"], 0.85, 0.65 * u_micro, closed=True, clip_rect=m_clip)
        # Subtle terminal lug tabs
        for ty_tab in (-0.28, 0.28):
            tb = np.array([[1.18, ty_tab - 0.12, 0.56 * u_sep], [1.46, ty_tab - 0.12, 0.56 * u_sep],
                           [1.46, ty_tab + 0.12, 0.56 * u_sep], [1.18, ty_tab + 0.12, 0.56 * u_sep]], dtype=np.float32)
            fc.draw_polyline_2d(m_cam.project_points(tb)[0], pal["edge_mid"], 0.9, 0.75 * u_micro, closed=True, clip_rect=m_clip)

        # Procedural dynamic branching micro-defect network on active layer!
        defect_type = shot.get("defect_type", "cracks")
        drng = np.random.default_rng(505)
        n_trees = 24
        z_act = 0.58 * u_sep
        p0_list, p1_list = [], []
        sparks = []
        for ti in range(n_trees):
            ut_g = clamp(u_grow * 1.35 - (ti / n_trees) * 0.45, 0.0, 1.0)
            if ut_g <= 0.02:
                continue
            rx = float(drng.uniform(-0.98, 0.98))
            ry = float(drng.uniform(-0.68, 0.68))
            base_p = np.array([rx, ry, z_act], dtype=np.float32)
            ang = float(drng.uniform(0, math.tau))
            ln = float(drng.uniform(0.14, 0.30)) * ut_g
            dz_b = float(drng.uniform(0.06, 0.26)) * ut_g if defect_type in ("dendrites", "cracks") else 0.04 * ut_g
            tip = base_p + np.array([ln * math.cos(ang), ln * math.sin(ang), dz_b], dtype=np.float32)
            p0_list.append(m_cam.project_one(base_p)[:2])
            p1_list.append(m_cam.project_one(tip)[:2])
            for br in (-0.65, 0.58):
                mid_p = 0.55 * base_p + 0.45 * tip
                b_tip = mid_p + np.array([ln * 0.58 * math.cos(ang + br), ln * 0.58 * math.sin(ang + br), dz_b * 0.55], dtype=np.float32)
                p0_list.append(m_cam.project_one(mid_p)[:2])
                p1_list.append(m_cam.project_one(b_tip)[:2])
            if ti % 4 == 0:
                sparks.append((tip, ti))
        if p0_list:
            dcol = pal["stress_glow"] if defect_type == "plaque" else pal["white_hi"]
            fc.draw_segments_batch_2d(np.array(p0_list), np.array(p1_list), dcol, 0.95, 0.84 * u_micro, glow_k=0.38 * u_micro, clip_rect=m_clip)
        for sp_pt, si in sparks:
            twk = max(0.0, math.sin(t * 4.5 + si * 1.7)) ** 3
            if twk > 0.1:
                sx, sy, _ = m_cam.project_one(sp_pt)
                scol = pal["secondary"] if defect_type != "plaque" else pal["stress_glow"]
                fc.draw_circle_2d(sx, sy, 2.0 + twk * 2.2, scol, twk * 0.9 * u_micro, glow_k=1.25 * twk)

        # Bottom bilingual caption inside micro-viewport
        cap_txt = shot.get("micro_caption", "内部微结构 · MICRO LAYER ▲")
        fc.draw_text(mv_cx, mv_y1 - 24 * ssaa, cap_txt, 11.2 if not portrait else 9.6,
                     pal["primary_glow"], bold=False, anchor="mm", alpha=0.92 * u_micro, clip_rect=m_clip)

    return fc.finalize(bloom)


def _make_2d_rounded(x0, y0, x1, y1, r):
    from wireframe_renderer import _rounded_rect_pts
    return _rounded_rect_pts(x0, y0, x1, y1, r, segs=6)


def _draw_blueprint_internals(fc: FrameCanvas, theme: str, bx0, by0, bw, bh, is_dark: bool,
                              sub_bg, sub_line, ssaa, pal, sel_title: str, sel_sub: str):
    """Draw high-detail orthographic CAD cutaway modules & return selected part bbox."""
    # Decorative perimeter bays (non-selected)
    bays = [
        (0.08, 0.04, 0.36, 0.14), (0.48, 0.04, 0.92, 0.16),
        (0.08, 0.18, 0.25, 0.42), (0.08, 0.45, 0.25, 0.72),
        (0.08, 0.76, 0.38, 0.94), (0.42, 0.79, 0.92, 0.94),
    ]
    for fx0, fy0, fx1, fy1 in bays:
        p = _make_2d_rounded(bx0 + fx0 * bw, by0 + fy0 * bh, bx0 + fx1 * bw, by0 + fy1 * bh, 4 * ssaa)
        if is_dark:
            fc.fill_hatched_poly(p, (10, 12, 12), (58, 70, 66), spacing=3.8, angle_deg=45.0, line_w=0.75)
        else:
            fc._blend_poly(p, sub_bg, 0.95)
        fc.draw_polyline_2d(p, sub_line, 0.95, 0.90, closed=True)

    # Extra mechanical micro-pins/holes/cooling ports
    for k in range(4):
        cx = bx0 + (0.12 + k * 0.065) * bw
        cy = by0 + 0.09 * bh
        fc.draw_circle_2d(cx, cy, 4.0, sub_line, 0.82, filled=False, width=0.9)

    if theme == "coronary_stent":
        # Stylized arterial wall channel bands top & bottom + highlighted stent core section
        for fy in (0.14, 0.84):
            fc.draw_line_2d((bx0 + 0.10 * bw, by0 + fy * bh), (bx0 + 0.90 * bw, by0 + fy * bh), sub_line, 1.3, 0.75)
        sx0, sy0 = bx0 + 0.22 * bw, by0 + 0.24 * bh
        sx1, sy1 = bx0 + 0.88 * bw, by0 + 0.74 * bh
        fc.fill_rect(sx0, sy0, sx1, sy1, pal["card_light"], alpha=0.97)
        fc.stroke_rect(sx0 + 5 * ssaa, sy0 + 5 * ssaa, sx1 - 5 * ssaa, sy1 - 5 * ssaa, (72, 82, 80), 0.9, 0.8)
        # Draw delicate diamond stent mesh inside bright selected region!
        nx, ny = 4, 6
        dx, dy = (sx1 - sx0 - 20 * ssaa) / nx, (sy1 - sy0 - 24 * ssaa) / ny
        ox, oy = sx0 + 10 * ssaa, sy0 + 12 * ssaa
        for ix in range(nx):
            for iy in range(ny):
                cx = ox + (ix + 0.5) * dx
                cy = oy + (iy + 0.5) * dy
                dm = np.array([[cx, cy - dy * 0.48], [cx + dx * 0.48, cy], [cx, cy + dy * 0.48], [cx - dx * 0.48, cy]], dtype=np.float32)
                fc.draw_polyline_2d(dm, (62, 86, 82), 1.0, 0.65, closed=True)
    elif theme == "turbine_blade":
        # Highlighted single-crystal turbine blade airfoil cartridge
        sx0, sy0 = bx0 + 0.29 * bw, by0 + 0.20 * bh
        sx1, sy1 = bx0 + 0.92 * bw, by0 + 0.74 * bh
        fc.fill_rect(sx0, sy0, sx1, sy1, pal["card_light"], alpha=0.97)
        fc.stroke_rect(sx0 + 6 * ssaa, sy0 + 6 * ssaa, sx1 - 6 * ssaa, sy1 - 6 * ssaa, (65, 68, 66), 1.0, 0.85)
        # Internal serpentine cooling channel outlines + trailing edge slots
        for ci in range(3):
            px = sx0 + (0.24 + ci * 0.26) * (sx1 - sx0)
            fc.draw_line_2d((px, sy0 + 22 * ssaa), (px, sy1 - 22 * ssaa), (120, 126, 122), 1.1, 0.55, dashed=True, dash_len=5, gap_len=4)
        for ri in range(6):
            py = sy0 + (0.14 + ri * 0.14) * (sy1 - sy0)
            fc.fill_rect(sx1 - 10 * ssaa, py - 3 * ssaa, sx1 - 5 * ssaa, py + 3 * ssaa, (55, 58, 56), alpha=0.75)
    else:
        sx0, sy0 = bx0 + 0.29 * bw, by0 + 0.20 * bh
        sx1, sy1 = bx0 + 0.92 * bw, by0 + 0.74 * bh
        fc.fill_rect(sx0, sy0, sx1, sy1, pal["card_light"], alpha=0.97)
        fc.stroke_rect(sx0 + 6 * ssaa, sy0 + 6 * ssaa, sx1 - 6 * ssaa, sy1 - 6 * ssaa, (65, 70, 68), 1.0, 0.85)

    # Crisp micro nameplate printed inside the light matte selected component
    mx, my = 0.5 * (sx0 + sx1), 0.5 * (sy0 + sy1)
    fc.fill_rect(mx - (sx1 - sx0) * 0.36, my - 22 * ssaa, mx + (sx1 - sx0) * 0.36, my + 24 * ssaa,
                 pal["card_light"], alpha=0.88)
    fc.draw_text(mx, my - 8 * ssaa, sel_title, 11.2, (20, 24, 23), bold=True, anchor="mm", alpha=0.92)
    fc.draw_text(mx, my + 10 * ssaa, sel_sub, 8.2, (58, 66, 64), mono=True, anchor="mm", alpha=0.85)
    return (sx0, sy0, sx1, sy1)


# ==============================================================================
# M5: formula_table (10-U05) — Badge -> Formula Card -> Magic Morph -> Elastic Comet
# ==============================================================================
def render_formula_table(shot: dict, t: float, w: int, h: int, ssaa: float, pal: dict, bloom: dict) -> np.ndarray:
    portrait = (h > w * 1.08)
    dur = float(shot.get("duration", 9.0))
    badge = shot.get("badge", {"text": "「容灾冗余系数」", "en": "Fault Margin Factor"})
    card_open = float(shot.get("card_open_at", 1.55))
    morph_at = float(shot.get("morph_at", 4.15))
    fill_end = float(shot.get("fill_end_at", 5.85))
    sweep_start = float(shot.get("sweep_start_at", 6.05))
    lock_at = float(shot.get("lock_at", 7.35))
    lock_idx = int(shot.get("lock_row_index", 10))
    rows = shot.get("table_rows", [])
    headers = shot.get("table_headers", ["可用节点 (%)", "冗余系数"])

    fc = FrameCanvas(w, h, ssaa, pal)
    fc.draw_ortho_micro_grid(spacing_px=26.0, major_every=4, alpha=0.26)

    # Stage 1->2: Bilingual left-bar badge centers then floats to top header (visible from frame 0!)
    u_brev = lerp(0.22, 1.0, seg_progress(t, 0.0, 0.56, "out_cubic"))
    u_bup = seg_progress(t, card_open - 0.15, card_open + 0.50, "in_out_cubic")
    u_morph = seg_progress(t, morph_at, morph_at + 0.55, "in_out_quart")
    by_mid = fc.h * 0.48
    by_top_f = fc.h * (0.21 if not portrait else 0.17)
    by_top_t = fc.h * (0.095 if not portrait else 0.085)
    badge_y = lerp(by_mid, by_top_f, u_bup)
    badge_y = lerp(badge_y, by_top_t, u_morph)
    badge_sc = lerp(1.18 if not portrait else 0.92, 0.90 if not portrait else 0.78, u_bup)
    badge_sc = lerp(badge_sc, 0.80 if not portrait else 0.72, u_morph)
    fc.draw_bar_badge(fc.w * 0.5, badge_y, badge["text"], badge.get("en", ""),
                      scale=badge_sc, alpha=1.0, glow_k=0.62 + 0.12 * math.sin(t * 2.8), reveal_u=u_brev)

    # Formula card geometry vs expanded table geometry (Magic Morph!)
    u_card = seg_progress(t, card_open, card_open + 0.48, "out_quart")
    if u_card > 0.008:
        fw = fc.w * (0.58 if not portrait else 0.88) * lerp(0.04, 1.0, u_card)
        fh = fc.h * (0.37 if not portrait else 0.24) * lerp(0.04, 1.0, u_card)
        tw = fc.w * (0.69 if not portrait else 0.90)
        th = fc.h * (0.76 if not portrait else 0.78)
        cw = lerp(fw, tw, u_morph)
        ch = lerp(fh, th, u_morph)
        cy = lerp(fc.h * 0.52, fc.h * (0.545 if not portrait else 0.54), u_morph)
        x0, y0 = fc.w * 0.5 - cw * 0.5, cy - ch * 0.5
        x1, y1 = fc.w * 0.5 + cw * 0.5, cy + ch * 0.5

        fc.fill_rect(x0, y0, x1, y1, (5, 7, 7), alpha=0.96, radius=13 * ssaa)
        fc.stroke_rect(x0, y0, x1, y1, pal["edge_dim"], width=1.2, alpha=0.90, radius=13 * ssaa)

        # Formula elements (fade & operands fly straight into table row 1!)
        if u_morph < 0.98 and u_card > 0.35:
            fa_in = seg_progress(t, card_open + 0.18, card_open + 0.55, "out_cubic")
            fa_out = 1.0 - seg_progress(t, morph_at, morph_at + 0.30, "in_quad")
            fa = fa_in * fa_out
            # Header `| 系数的计算`
            hx = x0 + 28 * ssaa
            hy = y0 + 30 * ssaa
            fc.fill_rect(hx, hy - 8 * ssaa, hx + 4 * ssaa, hy + 8 * ssaa, pal["primary_glow"], alpha=fa, glow_k=0.6)
            fc.draw_text(hx + 12 * ssaa, hy, shot.get("formula_title", "系数的计算"), 14.5,
                         pal["text_main"], bold=True, anchor="lm", alpha=fa)

            num_val = float(shot.get("numerator", 100))
            demos = shot.get("demo_denoms", [{"t": card_open + 0.3, "v": 95}, {"t": morph_at - 0.85, "v": 90}])
            cur_d = demos[0]["v"]
            roll_u = 0.0
            prev_d = cur_d
            for di in range(1, len(demos)):
                dt0 = demos[di]["t"]
                if t >= dt0:
                    prev_d = demos[di - 1]["v"]
                    cur_d = demos[di]["v"]
                    roll_u = seg_progress(t, dt0, dt0 + 0.34, "out_quart")
                else:
                    roll_u = 1.0
                    break
            disp_d = cur_d if (len(demos) == 1 or roll_u >= 0.5) else prev_d
            res_val = num_val / max(1e-6, float(disp_d))
            res_str = f"{res_val:.9f}".rstrip("0").rstrip(".") if abs(res_val * 4 - round(res_val * 4)) > 1e-6 else f"{res_val:.2f}"

            fsz_big = 38.0 if not portrait else 28.0
            eq_y = y0 + fh * 0.53
            # Static parts: numerator, operator, equals
            fc.draw_text(x0 + fw * 0.16, eq_y, f"{int(num_val) if num_val.is_integer() else num_val}",
                         fsz_big, pal["white_hi"], mono=True, anchor="mm", alpha=fa)
            fc.draw_text(x0 + fw * 0.16, eq_y + 42 * ssaa, shot.get("num_label", "目标基准"),
                         10.5, pal["text_muted"], anchor="mm", alpha=fa * 0.85)
            fc.draw_text(x0 + fw * 0.29, eq_y, shot.get("operator", "÷"), 28.0, pal["text_muted"], anchor="mm", alpha=fa)
            fc.draw_text(x0 + fw * 0.54, eq_y, "=", 28.0, pal["text_muted"], anchor="mm", alpha=fa)

            # Flying operand (denominator) & result -> smoothly travel into table row 1 columns!
            fly_a = fa_in * (1.0 - seg_progress(t, morph_at + 0.38, morph_at + 0.55, "in_quad"))
            roll_dy = math.sin(roll_u * math.pi) * (-14.0 * ssaa) if 0.0 < roll_u < 1.0 else 0.0
            dx_start, dy_start = x0 + fw * 0.415, eq_y + roll_dy
            dx_end, dy_end = x0 + cw * 0.18, y0 + 48 * ssaa
            rx_start, ry_start = x0 + fw * 0.77, eq_y + roll_dy
            rx_end, ry_end = x0 + cw * 0.68, y0 + 48 * ssaa

            fc.draw_text(lerp(dx_start, dx_end, u_morph), lerp(dy_start, dy_end, u_morph),
                         f"{disp_d}", lerp(fsz_big, 12.0, u_morph), pal["white_hi"], mono=True, anchor="mm", alpha=fly_a)
            fc.draw_text(dx_start, eq_y + 42 * ssaa, shot.get("denom_label", "可用比例 (%)"),
                         10.5, pal["text_muted"], anchor="mm", alpha=fa * 0.85)

            fc.draw_text(lerp(rx_start, rx_end, u_morph), lerp(ry_start, ry_end, u_morph),
                         res_str, lerp(fsz_big * 0.82, 12.0, u_morph), pal["primary_glow"], mono=True, anchor="mm",
                         alpha=fly_a, glow_k=0.35 * (1.0 - u_morph))
            fc.draw_line_2d((x0 + fw * 0.61, eq_y + 24 * ssaa), (x0 + fw * 0.93, eq_y + 24 * ssaa),
                            pal["primary"], 1.35, fa * 0.85)
            fc.draw_text(rx_start, eq_y + 42 * ssaa, shot.get("result_label", "系数"),
                         10.5, pal["primary"], anchor="mm", alpha=fa * 0.9)

        # Expanded Spreadsheet Table + Elastic Comet Highlighter!
        if u_morph > 0.35 and rows:
            ta = seg_progress(t, morph_at + 0.22, morph_at + 0.56, "out_cubic")
            u_fill = seg_progress(t, morph_at + 0.42, fill_end, "in_quad")
            vis_rows = lerp(1.0, float(len(rows)), u_fill)

            hl_head, hl_tail, hl_str = None, None, 0.0
            if t >= sweep_start:
                hl_str = seg_progress(t, sweep_start, sweep_start + 0.18, "out_cubic")
                uh = seg_progress(t, sweep_start, lock_at - 0.18, "out_quart")
                ut = seg_progress(t, sweep_start + 0.36, lock_at + 0.14, "in_out_cubic")
                hl_head = lerp(-0.5, float(lock_idx), uh)
                hl_tail = lerp(-1.2, float(lock_idx), ut)
            fc.draw_elastic_table(x0, y0, x1, y1, headers, rows, visible_rows=vis_rows,
                                  hl_head=hl_head, hl_tail=hl_tail, show_border=False,
                                  alpha=ta, col_split=0.36, hl_strength=hl_str,
                                  row_font_scale=1.0 if not portrait else 0.88)

    return fc.finalize(bloom)


# ==============================================================================
# M6: matrix_table_sync (10-U06) — Split-screen 3D multi-layer matrix cube
#     (hatched base + SxRxC module shelves + white dashed exact-decimal extra cage)
#     <--> Elastic-Comet Spreadsheet Table synced on EVERY SINGLE FRAME!
# ==============================================================================
def render_matrix_table_sync(shot: dict, t: float, w: int, h: int, ssaa: float, pal: dict, bloom: dict) -> np.ndarray:
    portrait = (h > w * 1.08)
    rows = shot.get("table_rows", [])
    headers = shot.get("table_headers", ["档位 (%)", "系数"])
    mcfg = shot.get("matrix", {})
    shelves = int(mcfg.get("shelves", 4))
    m_rows = int(mcfg.get("rows", 5))
    m_cols = int(mcfg.get("cols", 5))
    base_total = shelves * m_rows * m_cols  # 4 * 5 * 5 = 100 exact modules = 1.00 unit!
    row_track = shot.get("row_track", [{"t": 0.0, "v": 0.0}, {"t": 3.0, "v": 15.0}, {"t": 6.0, "v": 7.0}])

    fc = FrameCanvas(w, h, ssaa, pal)
    if portrait:
        split_y = int(round(fc.h * 0.48))
        left_clip = (0, 0, fc.w, split_y)
        right_rect = (0, split_y, fc.w, fc.h)
    else:
        split_x = int(round(fc.w * 0.58))
        left_clip = (0, 0, split_x, fc.h)
        right_rect = (split_x, 0, fc.w, fc.h)

    # Pure flat solid split panel background (ZERO gradient!)
    fc.fill_rect(*right_rect, pal["bg_split_panel"], alpha=1.0)
    if portrait:
        fc.draw_line_2d((0, split_y), (fc.w, split_y), pal["edge_dim"], 1.0, 0.65)
    else:
        fc.draw_line_2d((split_x, 0), (split_x, fc.h), pal["edge_dim"], 1.0, 0.65)

    # Evaluate elastic-comet table head & lagging tail from row_track!
    r_head = float(eval_track(t, row_track, 0.0))
    r_tail = float(eval_track(max(0.0, t - 0.36), row_track, 0.0))
    # Interpolate exact coefficient ratio from row index so 3D extra blocks move smoothly IN SYNC!
    def _row_ratio(rf: float) -> float:
        if not rows:
            return 1.05
        rf = clamp(rf, 0.0, float(len(rows) - 1))
        i0 = int(math.floor(rf))
        i1 = min(len(rows) - 1, i0 + 1)
        fr = rf - i0
        v0 = float(rows[i0][1])
        v1 = float(rows[i1][1])
        return lerp(v0, v1, fr)

    cur_ratio = _row_ratio(r_head)
    extra_frac = max(0.0, cur_ratio - 1.0)
    extra_exact = extra_frac * base_total  # e.g. 0.3333 -> 33.33 rings, 0.1765 -> 17.65 rings!

    # ---- Left (or Top) 3D Isometric Multi-Layer Wireframe Matrix Cube ----
    lcx = 0.5 * (left_clip[0] + left_clip[2])
    lcy = 0.5 * (left_clip[1] + left_clip[3])
    cam = Camera3D(fc.w, fc.h, mode="ortho", yaw_deg=-31.0 + breathe(t, 14.0, 0.55),
                   pitch_deg=29.0, target=(0.0, 0.0, 0.96),
                   zoom=(0.98 if not portrait else 0.84), ortho_span=5.25,
                   screen_offset=((lcx - fc.w * 0.5) / fc.w, (lcy - fc.h * 0.5) / fc.h - (0.035 if not portrait else 0.025)))
    fc.draw_iso_grid(cam, span=14.0, step=0.68, z=0.0, major_every=4, alpha_scale=0.68, clip_rect=left_clip)

    # 3-beat entrance animation (U06-S02)
    u_extr = seg_progress(t, 0.12, 0.78, "out_quart")
    u_cage = seg_progress(t, 0.62, 1.05, "out_cubic")
    u_pop = seg_progress(t, 0.80, 1.55, "out_cubic")

    S = 2.28  # cube footprint width/depth
    H = 1.66 * u_extr
    hs = S * 0.5

    # Hatched diagonal floor plate (Mat-D)
    floor4 = np.array([[-hs, -hs, 0.0], [hs, -hs, 0.0], [hs, hs, 0.0], [-hs, hs, 0.0]], dtype=np.float32)
    fxy, _ = cam.project_points(floor4)
    fc.fill_hatched_poly(fxy, (14, 18, 17), pal["edge_mid"], spacing=4.2, angle_deg=-38.0, line_w=0.8, alpha=0.92)
    fc.draw_polyline_2d(fxy, pal["primary"], 1.3, 0.85, glow_k=0.35, closed=True, clip_rect=left_clip)

    # Back vertical cube edges first
    for bx, by in ((hs, hs), (-hs, hs), (hs, -hs)):
        if (bx, by) == (hs, hs):
            fc.draw_line_2d(cam.project_one((bx, by, 0))[:2], cam.project_one((bx, by, H))[:2],
                            pal["primary"], 1.0, 0.42 * u_extr, clip_rect=left_clip)

    # S stacked horizontal matrix shelves (4 x 5 x 5 = 100 exact bevelled modules with glowing LED pill!)
    if u_pop > 0.01 and u_extr > 0.4:
        cw = (S * 0.88) / m_cols
        cd = (S * 0.88) / m_rows
        ox, oy = -S * 0.44, -S * 0.44
        for si in range(shelves):
            zs = (0.16 + si * ((H - 0.30) / max(1, shelves - 1))) if shelves > 1 else H * 0.5
            s_plate = np.array([[-hs * 0.94, -hs * 0.94, zs], [hs * 0.94, -hs * 0.94, zs],
                                [hs * 0.94, hs * 0.94, zs], [-hs * 0.94, hs * 0.94, zs]], dtype=np.float32)
            spx, _ = cam.project_points(s_plate)
            fc._blend_poly(spx, (16, 20, 19), 0.32 * u_pop, 0.0, left_clip)
            fc.draw_polyline_2d(spx, pal["edge_dim"], 0.75, 0.55 * u_pop, closed=True, clip_rect=left_clip)
            # Back-to-front tiles
            tile_e0, tile_e1 = [], []
            for r in range(m_rows - 1, -1, -1):
                for c in range(m_cols - 1, -1, -1):
                    d_ord = ((m_rows - 1 - r) + c) / max(1, m_rows + m_cols - 2)
                    um = clamp(u_pop * 1.55 - d_ord * 0.45 - si * 0.08, 0.0, 1.0)
                    if um <= 0.05:
                        continue
                    tx = ox + (c + 0.5) * cw
                    ty = oy + (r + 0.5) * cd
                    tw, td = cw * 0.40 * um, cd * 0.40 * um
                    t4 = np.array([[tx - tw, ty - td, zs], [tx + tw, ty - td, zs],
                                   [tx + tw, ty + td, zs], [tx - tw, ty + td, zs]], dtype=np.float32)
                    t2, _ = cam.project_points(t4)
                    fc._blend_poly(t2, (26, 32, 30), 0.85 * um, 0.0, left_clip)
                    for a, b in ((0, 1), (1, 2), (2, 3), (3, 0)):
                        tile_e0.append(t2[a])
                        tile_e1.append(t2[b])
                    # Tiny glowing emerald center LED core pill!
                    lw_i, ld_i = tw * 0.42, td * 0.24
                    c4 = np.array([[tx - lw_i, ty - ld_i, zs + 0.01], [tx + lw_i, ty - ld_i, zs + 0.01],
                                   [tx + lw_i, ty + ld_i, zs + 0.01], [tx - lw_i, ty + ld_i, zs + 0.01]], dtype=np.float32)
                    fc._blend_poly(cam.project_points(c4)[0], pal["primary_glow"], 0.92 * um, 0.45 * um, left_clip)
            if tile_e0:
                fc.draw_segments_batch_2d(np.array(tile_e0), np.array(tile_e1), pal["edge_mid"], 0.72, 0.76 * u_pop, clip_rect=left_clip)

    # Lower emerald solid wireframe cage (1.00 monolithic unit)
    top4 = np.array([[-hs, -hs, H], [hs, -hs, H], [hs, hs, H], [-hs, hs, H]], dtype=np.float32)
    txy, _ = cam.project_points(top4)
    fc.draw_polyline_2d(txy, pal["primary_glow"], 1.45, 0.92 * u_extr, glow_k=0.45 * u_extr, closed=True, clip_rect=left_clip)
    for k in (0, 1, 3):
        fc.draw_line_2d(fxy[k], txy[k], pal["primary_glow"], 1.45, 0.92 * u_extr, glow_k=0.42 * u_extr, clip_rect=left_clip)

    # Top WHITE DASHED redundancy extension cage + EXACT DECIMAL BRIGHT HOLLOW RINGS!
    if u_cage > 0.02:
        per_layer = m_rows * m_cols  # 25
        n_extra_layers = max(1, int(math.ceil(max(1.0, extra_exact) / per_layer)))
        cage_h = (0.44 + (n_extra_layers - 1) * 0.28) * u_cage
        z_ct = H + cage_h
        ct4 = np.array([[-hs, -hs, z_ct], [hs, -hs, z_ct], [hs, hs, z_ct], [-hs, hs, z_ct]], dtype=np.float32)
        ctxy, _ = cam.project_points(ct4)

        # Render exact glowing bright hollow rectangular rings (e.g. 0.05->5, 0.33->33, 0.18->18!)
        n_draw = int(math.ceil(extra_exact * u_pop))
        cw = (S * 0.88) / m_cols
        cd = (S * 0.88) / m_rows
        ox, oy = -S * 0.44, -S * 0.44
        for li in range(n_extra_layers):
            zl = H + 0.18 + li * 0.24
            for r in range(m_rows):
                for c in range(m_cols):
                    g_idx = li * per_layer + r * m_cols + c
                    if g_idx >= n_draw:
                        continue
                    wa = clamp(extra_exact * u_pop - g_idx, 0.0, 1.0)
                    sc_r = apply_ease(wa, "out_back") if wa < 1.0 else 1.0
                    sc_r = clamp(sc_r, 0.0, 1.06)
                    tx = ox + (c + 0.5) * cw
                    # Fill back-to-front (+Y -> -Y) just like original U06-S02/S04/S08!
                    ty = oy + (m_rows - 1 - r + 0.5) * cd
                    tw, td = cw * 0.41 * sc_r, cd * 0.40 * sc_r
                    o4 = np.array([[tx - tw, ty - td, zl], [tx + tw, ty - td, zl],
                                   [tx + tw, ty + td, zl], [tx - tw, ty + td, zl]], dtype=np.float32)
                    o2, _ = cam.project_points(o4)
                    fc._blend_poly(o2, pal["table_bar"], 0.88 * wa, 0.45 * wa, left_clip)
                    # Cut out inner hollow dark hole so it looks like crisp bright emerald hollow ring tile!
                    iw, id_ = tw * 0.46, td * 0.44
                    i4 = np.array([[tx - iw, ty - id_, zl + 0.005], [tx + iw, ty - id_, zl + 0.005],
                                   [tx + iw, ty + id_, zl + 0.005], [tx - iw, ty + id_, zl + 0.005]], dtype=np.float32)
                    fc._blend_poly(cam.project_points(i4)[0], pal["bg_solid"], 0.90 * wa, 0.0, left_clip)

        # Draw crisp white dashed extension cage on top
        fc.draw_polyline_2d(ctxy, pal["white_hi"], 1.35, 0.90 * u_cage, dashed=True, dash_len=7, gap_len=5, closed=True, clip_rect=left_clip)
        for k in range(4):
            fc.draw_line_2d(txy[k], ctxy[k], pal["white_hi"], 1.25, 0.85 * u_cage, dashed=True, dash_len=6, gap_len=5, clip_rect=left_clip)

        # Floating crisp inline pill labels attached cleanly to front edge (电池数量: 1 & 冗余数量: 0.XX)
        p_ext = cam.project_one((-hs + 0.12, -hs, H + 0.08))[:2]
        _draw_inline_pill(fc, p_ext[0] + 10 * ssaa, p_ext[1] - 4 * ssaa,
                          f"{mcfg.get('extra_prefix', '冗余数量: ')}{extra_frac:.2f}", pal["white_hi"], pal["primary_glow"], u_cage, ssaa)
    if u_extr > 0.4:
        p_base = cam.project_one((-hs + 0.12, -hs, 0.22))[:2]
        _draw_inline_pill(fc, p_base[0] + 10 * ssaa, p_base[1],
                          mcfg.get("base_label", "基准数量: 1"), pal["white_hi"], pal["edge_bright"], u_extr, ssaa)

    # Skewed isometric ground-plane caption along bottom-right edge (`标准集群 · BASE CLUSTER ▲`)
    gcap = mcfg.get("ground_caption", "")
    if gcap and u_extr > 0.3:
        go = cam.project_one((-hs + 0.08, -hs - 0.28, 0.0))[:2]
        gu = cam.project_one((hs, -hs - 0.28, 0.0))[:2]
        gv = cam.project_one((-hs + 0.08, -hs - 0.65, 0.0))[:2]
        ud = np.array([gu[0] - go[0], gu[1] - go[1]], dtype=np.float32)
        vd = np.array([gv[0] - go[0], gv[1] - go[1]], dtype=np.float32)
        ud /= max(1.0, float(np.linalg.norm(ud)))
        vd /= max(1.0, float(np.linalg.norm(vd)))
        fc.draw_skewed_text(go, (float(ud[0]), float(ud[1])), (float(vd[0]), float(vd[1])),
                            gcap, 10.8, pal["text_muted"], alpha=0.88 * u_extr)

    # Optional clean neutral ◤ conclusion note tags (NEVER anime stickers!)
    stress_pulse = 0.0
    for nt in shot.get("note_tags", []):
        na = window_envelope(t, nt["t0"], nt["t0"] + 0.28, nt["t1"] - 0.25, nt["t1"])
        if na > 0.02:
            stress_pulse = max(stress_pulse, 0.35 * na if nt.get("stress") else 0.0)
            fc.draw_notch_tag(lcx, left_clip[3] - (52 if not portrait else 34) * ssaa,
                              nt["text"], font_size=13.5,
                              border_color=pal["stress"] if nt.get("stress") else pal["primary"],
                              notch_color=pal["stress_glow"] if nt.get("stress") else pal["primary_glow"], alpha=na)

    # ---- Right (or Bottom) Synchronized Elastic-Comet Data Table ----
    rx0, ry0, rx1, ry1 = right_rect
    pad_x = (24 if not portrait else 28) * ssaa
    pad_y = (22 if not portrait else 12) * ssaa
    fc.draw_elastic_table(
        rx0 + pad_x, ry0 + pad_y, rx1 - pad_x, ry1 - pad_y,
        headers=headers, rows=rows, visible_rows=float(len(rows)),
        hl_head=r_head, hl_tail=r_tail,
        title=shot.get("table_title", ""),
        subtitle=shot.get("table_subtitle", ""),
        footer=shot.get("table_footer", ""),
        show_border=False, alpha=1.0,
        row_font_scale=0.94 if not portrait else 0.78,
        col_split=0.35, hl_strength=1.0, stress_flash=stress_pulse,
    )
    return fc.finalize(bloom)


def _draw_inline_pill(fc: FrameCanvas, x: float, y: float, text: str, text_col, bar_col, alpha: float, ssaa: float):
    from wireframe_renderer import get_font
    f = get_font(int(round(12.2 * ssaa)), bold=True)
    bb = f.getbbox(text)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    pad_x, pad_y = 9 * ssaa, 5 * ssaa
    fc.fill_rect(x, y - th * 0.5 - pad_y, x + tw + pad_x * 2 + 4 * ssaa, y + th * 0.5 + pad_y, (6, 9, 8), alpha=0.88 * alpha)
    fc.fill_rect(x, y - th * 0.5 - pad_y, x + 3 * ssaa, y + th * 0.5 + pad_y, bar_col, alpha=0.95 * alpha, glow_k=0.5)
    fc.draw_text(x + pad_x + 3 * ssaa, y, text, 12.2, text_col, bold=True, mono=True, anchor="lm", alpha=alpha)


# ==============================================================================
# M7: obj_teardown — Direct External .OBJ / .STL / JSON 3D Wireframe Teardown!
# ==============================================================================
def render_obj_teardown(shot: dict, t: float, w: int, h: int, ssaa: float, pal: dict, bloom: dict) -> np.ndarray:
    portrait = (h > w * 1.08)
    mcfg = shot.get("model", {})
    key = "obj:" + json.dumps(mcfg, sort_keys=True, ensure_ascii=False)

    def _load():
        ext = float(mcfg.get("target_extent", 4.1))
        ang = float(mcfg.get("crease_angle_deg", 22.0))
        if "obj_path" in mcfg:
            op = mcfg["obj_path"]
            if not os.path.isabs(op):
                op = os.path.join(THIS_DIR, op)
            if not os.path.exists(op) and op.endswith("sample_turbine_rotor.obj"):
                write_sample_turbine_rotor_obj(op)
            return load_obj(op, target_extent=ext, crease_angle_deg=ang,
                            part_styles=mcfg.get("part_styles"),
                            y_up_to_z_up=bool(mcfg.get("y_up_to_z_up", False)))
        if "stl_path" in mcfg:
            sp = mcfg["stl_path"]
            if not os.path.isabs(sp):
                sp = os.path.join(THIS_DIR, sp)
            return load_stl(sp, target_extent=ext, crease_angle_deg=ang)
        return load_inline_parts(mcfg.get("inline_parts", []), target_extent=ext, crease_angle_deg=ang)

    parts: List[PartMesh] = _get_cached(key, _load)
    ccfg = shot.get("camera", {})
    yaw = float(eval_track(t, ccfg.get("yaw_track", [{"t": 0, "v": -40}, {"t": shot["duration"], "v": 115}]), -38.0))
    pitch = float(eval_track(t, ccfg.get("pitch_track", [{"t": 0, "v": 25}, {"t": shot["duration"], "v": 28}]), 25.0))
    dist = float(eval_track(t, ccfg.get("dist_track", [{"t": 0, "v": 8.4}]), 8.4)) * (1.28 if portrait else 1.0)
    fov = float(ccfg.get("fov_deg", 34.0))

    fc = FrameCanvas(w, h, ssaa, pal)
    cam = Camera3D(fc.w, fc.h, mode=ccfg.get("mode", "persp"), yaw_deg=yaw, pitch_deg=pitch,
                   target=(0.0, 0.0, 0.08), dist=dist, fov_deg=fov,
                   screen_offset=(0.0, 0.04))
    fc.draw_iso_grid(cam, span=12.0, step=0.75, z=-1.85, major_every=4, alpha_scale=0.52)

    # Calibration degree ring beneath floating CAD model
    ring_a = np.linspace(0, math.tau, 73)
    r_pts = np.column_stack([2.45 * np.cos(ring_a), 2.45 * np.sin(ring_a), np.full(73, -1.84)]).astype(np.float32)
    fc.draw_polyline_2d(cam.project_points(r_pts)[0], pal["primary"], 1.0, 0.46, glow_k=0.22)
    t0s, t1s = [], []
    for deg in range(0, 360, 10):
        ar = math.radians(deg)
        r_in = 2.26 if deg % 30 == 0 else 2.36
        t0s.append(cam.project_one((r_in * math.cos(ar), r_in * math.sin(ar), -1.84))[:2])
        t1s.append(cam.project_one((2.45 * math.cos(ar), 2.45 * math.sin(ar), -1.84))[:2])
    fc.draw_segments_batch_2d(np.array(t0s), np.array(t1s), pal["edge_mid"], 0.85, 0.55)

    # Explode & dynamic plane slice tracks
    u_exp = float(eval_track(t, shot.get("explode_track", [{"t": 0, "v": 0.0}]), 0.0))
    sp_cfg = shot.get("slice_plane", None)
    slice_n, slice_d = None, None
    if sp_cfg and "pos_track" in sp_cfg:
        tw0, tw1 = sp_cfg["pos_track"][0]["t"], sp_cfg["pos_track"][-1]["t"]
        if tw0 <= t <= tw1:
            sn = np.array(sp_cfg.get("normal", [1.0, 0.0, 0.0]), dtype=np.float32)
            sn /= max(1e-6, float(np.linalg.norm(sn)))
            slice_n = sn
            slice_d = float(eval_track(t, sp_cfg["pos_track"], 0.0))

    # Dashed central axis & assembly guide rails during explode!
    if u_exp > 0.03:
        z_ax = np.array([[0.0, 0.0, -1.84], [0.0, 0.0, 2.15]], dtype=np.float32)
        fc.draw_line_2d(cam.project_one(z_ax[0])[:2], cam.project_one(z_ax[1])[:2],
                        pal["edge_mid"], 0.95, 0.58 * clamp(u_exp * 1.4, 0, 1), dashed=True, dash_len=5, gap_len=5)

    # Sort parts back-to-front by displaced center depth
    disp = []
    for p in parts:
        off = np.array(p.explode_vec, dtype=np.float32) * u_exp
        c = (np.array(p.center_anchor, dtype=np.float32) if p.center_anchor else np.zeros(3, np.float32)) + off
        d_cam = cam.project_one(c)[2]
        disp.append((d_cam, p, off, c))
    disp.sort(key=lambda it: -it[0])

    show_sil = bool(mcfg.get("show_silhouette", True))
    for _, p, off, _ in disp:
        if slice_n is not None and p.role == "shell":
            fc.draw_part_mesh(cam, p, offset=off, opacity=0.92, show_silhouette=show_sil,
                              slice_plane=(slice_n, slice_d, True))
            fc.draw_part_mesh(cam, p, offset=off, opacity=0.14, show_silhouette=False, wire_only=True,
                              slice_plane=(slice_n, slice_d, False))
        elif slice_n is not None:
            fc.draw_part_mesh(cam, p, offset=off, opacity=0.95, show_silhouette=show_sil,
                              slice_plane=(slice_n, slice_d, False) if p.role == "inner_after" else None)
        else:
            fc.draw_part_mesh(cam, p, offset=off, opacity=0.95, show_silhouette=show_sil)

    # Translucent glass cross-section blade
    if slice_n is not None:
        # Build orthonormal basis (u, v) on slice plane
        ref = np.array([0.0, 0.0, 1.0], dtype=np.float32) if abs(slice_n[2]) < 0.9 else np.array([1.0, 0.0, 0.0], dtype=np.float32)
        bu = np.cross(slice_n, ref)
        bu /= np.linalg.norm(bu)
        bv = np.cross(slice_n, bu)
        rad = 2.35
        ctr = slice_n * slice_d
        quad = np.array([ctr - bu * rad - bv * rad, ctr + bu * rad - bv * rad,
                         ctr + bu * rad + bv * rad, ctr - bu * rad + bv * rad], dtype=np.float32)
        qxy, qz = cam.project_points(quad)
        if np.all(qz > 0.25):
            fc._blend_poly(qxy, pal["secondary"], 0.075, 0.10)
            fc.draw_polyline_2d(qxy, pal["secondary"], 1.45, 0.78, glow_k=0.65, closed=True)

    # Staggered ◤ corner-notched callout labels during exploded view (non-overlapping left/right!)
    lbl_start = float(shot.get("labels_at", 3.1))
    if t >= lbl_start:
        ordered_lbls = [p for p in parts if p.label]
        # Sort top-to-bottom by screen Y so leader lines never cross!
        enriched = []
        for p in ordered_lbls:
            off = np.array(p.explode_vec, dtype=np.float32) * u_exp
            ca = (np.array(p.center_anchor, dtype=np.float32) if p.center_anchor else np.zeros(3, np.float32)) + off
            ax, ay, _ = cam.project_one(ca)
            enriched.append((ay, ax, p))
        enriched.sort(key=lambda x: x[0])
        for li, (ay, ax, p) in enumerate(enriched):
            ul = stagger_progress(t, li, lbl_start, 0.18, 0.35, "out_cubic")
            if ul <= 0.02:
                continue
            side_r = (li % 2 == 0)
            tx = fc.w * (0.81 if side_r else 0.19) if not portrait else fc.w * (0.76 if side_r else 0.24)
            ty = fc.h * (0.24 + (li // 2) * 0.24 + (0.10 if not side_r else 0.0))
            bc = pal["primary_glow"] if "primary" in p.mat else (pal["secondary"] if "secondary" in p.mat else pal["white_hi"])
            fc.draw_notch_tag(tx, ty, p.label, font_size=13.5, anchor_xy=(ax, ay),
                              border_color=bc, notch_color=bc, elbow_mode="elbow", alpha=ul)

    # Optional clean top-left bilingual bar badge
    tb = shot.get("title_badge")
    if tb:
        ba = seg_progress(t, 0.12, 0.55, "out_cubic")
        fc.draw_bar_badge(fc.w * (0.20 if not portrait else 0.42), fc.h * 0.09,
                          tb["text"], tb.get("en", ""), scale=0.72, alpha=ba, glow_k=0.52)

    # Ambient tiny floating CAD motes (anti-dead-frame)
    rng = np.random.default_rng(707)
    for mi in range(18):
        mx = rng.uniform(-3.6, 3.6) + 0.08 * math.sin(t + mi)
        my = rng.uniform(-3.6, 3.6) + 0.08 * math.cos(t * 0.8 + mi)
        mz = rng.uniform(-1.5, 2.1) + 0.06 * math.sin(t * 1.2 + mi * 2)
        px, py, pz = cam.project_one((mx, my, mz))
        if pz > 0.5:
            fc.draw_circle_2d(px, py, 1.3, pal["primary_glow"], 0.28 + 0.22 * abs(math.sin(t * 1.5 + mi)), glow_k=0.6)

    return fc.finalize(bloom)


# ==============================================================================
# Dispatcher & Multi-Process Streaming Video Encoder (-an ZERO AUDIO)
# ==============================================================================
RENDERERS = {
    "macro_cutaway": render_macro_cutaway,
    "tower_compare": render_tower_compare,
    "device_telemetry": render_device_telemetry,
    "ortho_micro": render_ortho_micro,
    "formula_table": render_formula_table,
    "matrix_table_sync": render_matrix_table_sync,
    "obj_teardown": render_obj_teardown,
}

_WORKER_CTX = {}


def _init_worker(spec: dict, presets: dict, w: int, h: int, fps: int, ssaa: float):
    _WORKER_CTX["spec"] = spec
    _WORKER_CTX["presets"] = presets
    _WORKER_CTX["w"] = w
    _WORKER_CTX["h"] = h
    _WORKER_CTX["fps"] = fps
    _WORKER_CTX["ssaa"] = ssaa
    # Build shot timeline
    timeline = []
    cur = 0.0
    for sh in spec["shots"]:
        d = float(sh["duration"])
        timeline.append((cur, cur + d, sh))
        cur += d
    _WORKER_CTX["timeline"] = timeline


def _render_single_frame(fi: int) -> bytes:
    spec = _WORKER_CTX["spec"]
    presets = _WORKER_CTX["presets"]
    w, h, fps, ssaa = _WORKER_CTX["w"], _WORKER_CTX["h"], _WORKER_CTX["fps"], _WORKER_CTX["ssaa"]
    tl = _WORKER_CTX["timeline"]
    t_global = fi / float(fps)
    bloom = presets["bloom"]
    def_pal_name = spec.get("palette", "emerald_cad")

    idx = len(tl) - 1
    for i, (s0, s1, _) in enumerate(tl):
        if s0 <= t_global < s1:
            idx = i
            break
    s0, s1, sh = tl[idx]
    lt = clamp(t_global - s0, 0.0, max(0.0, s1 - s0))
    pal = presets["palettes"][sh.get("palette", def_pal_name)]
    fn = RENDERERS[sh["mode"]]
    img = fn(sh, lt, w, h, ssaa, pal, bloom)

    # Optional smooth cross-shot transition at start of shot (idx > 0)
    tr = sh.get("transition_in")
    if idx > 0 and tr:
        tdur = float(tr.get("duration", 0.36))
        if lt < tdur:
            ps0, ps1, psh = tl[idx - 1]
            ppal = presets["palettes"][psh.get("palette", def_pal_name)]
            prev_img = RENDERERS[psh["mode"]](psh, max(0.0, ps1 - ps0 - 0.001), w, h, ssaa, ppal, bloom)
            u = apply_ease(lt / max(0.01, tdur), "in_out_cubic")
            ttype = tr.get("type", "cross_fade")
            if ttype == "defocus_dissolve":
                sig_p = u * 10.0
                sig_c = (1.0 - u) * 10.0
                if sig_p > 0.5:
                    prev_img = cv2.GaussianBlur(prev_img, (0, 0), sig_p)
                if sig_c > 0.5:
                    img = cv2.GaussianBlur(img, (0, 0), sig_c)
                img = np.clip(prev_img.astype(np.float32) * (1.0 - u) + img.astype(np.float32) * u, 0, 255).astype(np.uint8)
            elif ttype == "slide_down":
                cut_y = int(round(h * u))
                out = prev_img.copy()
                if cut_y > 0:
                    out[:cut_y] = img[h - cut_y:]
                img = out
            else:
                img = np.clip(prev_img.astype(np.float32) * (1.0 - u) + img.astype(np.float32) * u, 0, 255).astype(np.uint8)
    return img.tobytes()


def render_video(spec_path: str, out_mp4: str, width: Optional[int] = None, height: Optional[int] = None,
                 fps: Optional[int] = None, ssaa: Optional[float] = None, workers: int = 6, crf: int = 17):
    with open(spec_path, "r", encoding="utf-8") as f:
        spec = json.load(f)
    presets = load_presets()
    w = int(width if width is not None else spec.get("width", 1280))
    h = int(height if height is not None else spec.get("height", 720))
    if w % 2 != 0 or h % 2 != 0 or not (128 <= w <= 4096) or not (128 <= h <= 4096):
        raise ValueError(f"Resolution must be even in [128, 4096], got {w}x{h}")
    fr = int(fps if fps is not None else spec.get("fps", 30))
    ss = float(ssaa if ssaa is not None else spec.get("ssaa", 1.5))
    total_dur = sum(float(s["duration"]) for s in spec["shots"])
    total_frames = max(1, int(round(total_dur * fr)))

    os.makedirs(os.path.dirname(os.path.abspath(out_mp4)), exist_ok=True)
    ffmpeg_exe = resolve_ffmpeg()
    cmd = [
        ffmpeg_exe, "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{w}x{h}", "-pix_fmt", "rgb24", "-r", str(fr),
        "-i", "-",
        "-an",  # STRICT HARD RULE: ZERO UNAUTHORIZED AUDIO
        "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-crf", str(crf), "-preset", "medium",
        "-movflags", "+faststart",
        out_mp4,
    ]
    t0 = time.time()
    print(f"[render] {os.path.basename(out_mp4)} | {w}x{h} @ {fr}fps | {total_frames}f ({total_dur:.2f}s) | ssaa={ss} | workers={workers}")
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        if workers <= 1:
            _init_worker(spec, presets, w, h, fr, ss)
            for fi in range(total_frames):
                proc.stdin.write(_render_single_frame(fi))
        else:
            chunk = max(4, min(16, total_frames // (workers * 3) + 1))
            with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker,
                                     initargs=(spec, presets, w, h, fr, ss)) as ex:
                for fi, raw_bytes in enumerate(ex.map(_render_single_frame, range(total_frames), chunksize=chunk)):
                    proc.stdin.write(raw_bytes)
                    if (fi + 1) % max(30, total_frames // 5) == 0 or (fi + 1) == total_frames:
                        dt = time.time() - t0
                        print(f"  progress {fi+1}/{total_frames} ({100*(fi+1)/total_frames:.0f}%) - {dt:.1f}s ({(fi+1)/max(dt,0.01):.1f} fps)")
        proc.stdin.close()
        stderr = proc.stderr.read().decode("utf-8", errors="replace")
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"ffmpeg failed ({rc}):\n{stderr[-1200:]}")
    finally:
        if proc.poll() is None:
            proc.kill()
    sz_mb = os.path.getsize(out_mp4) / (1024 * 1024)
    print(f"[done] {out_mp4} ({sz_mb:.2f} MB) in {time.time()-t0:.1f}s")


def main():
    ap = argparse.ArgumentParser(description="Render 3D wireframe detail teardown video")
    ap.add_argument("spec", help="Path to scene_spec.json")
    ap.add_argument("output", help="Output .mp4 path")
    ap.add_argument("--width", type=int, default=None)
    ap.add_argument("--height", type=int, default=None)
    ap.add_argument("--fps", type=int, default=None)
    ap.add_argument("--ssaa", type=float, default=None)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--crf", type=int, default=17)
    args = ap.parse_args()
    render_video(args.spec, args.output, args.width, args.height, args.fps, args.ssaa, args.workers, args.crf)


if __name__ == "__main__":
    main()
