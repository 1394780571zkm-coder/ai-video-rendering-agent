"""
scene_runner.py — 「桌面平面照片图文滑入演示」声明式 JSON 驱动视频渲染引擎（v1.0）
核心特性：
  1. 完整覆盖 6 大高泛化桌面演法原型（photo_fan_showcase / desktop_callout_and_sort /
     radial_props_interrupt / infinite_desk_pan / dual_polaroid_timeline / entity_matrix_equation）
  2. 全面贯彻 迪士尼 12 类动画原理（弧线运动 / 挤压拉伸 / 预备蓄力 / 跟随重叠 / 钟摆 / 运动模糊）
  3. 真实物理桌台肌理（亚麻织布 / 工程方格 / 暖灰棉纸 / 极简米白）+ 顶置柔光聚焦 + 自然暗角
  4. 6-DOF 虚拟摄影机运镜（推拉摇移 + 3D 俯仰偏航滚转 + Tilt-Shift 光学浅景深 + 自动甩镜模糊）
  5. 原生自适应 16:9 横屏与 9:16 竖屏双画幅空间重排
  6. 多进程并发无状态确定性渲染 + 强制 `-an` 导出纯净 0 音轨 H.264 视频
"""
import json
import math
import os
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import cv2
import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw

from motion_physics import (
    apply_ease,
    arc_move,
    arc_velocity,
    clamp,
    damp_swing,
    elevation_arc,
    eval_camera_with_velocity,
    eval_milestone_value,
    lerp,
    pendulum_angle,
    progress,
    raw_u,
    secondary_breathe,
    squash_stretch_pop,
)
from tabletop_components import (
    draw_callout_pin,
    draw_curved_arrow,
    draw_engineering_timeline,
    draw_sparkle_stars,
    make_cutout_frame_card,
    make_dashed_tool_card,
    make_desk_prop,
    make_filmstrip_frame,
    make_lanyard_badge,
    make_minimal_prompt_box,
    make_nameplate_tag,
    make_polaroid_card,
    make_prompt_slip,
    make_role_tile,
    make_social_photo_card,
    make_solid_document_icon,
    make_sticky_tag,
    make_thought_bubble,
    make_video_preview_card,
)
from tabletop_materials import (
    apply_camera_6dof,
    apply_studio_lighting,
    composite_rgba_on_canvas,
    draw_centered_text,
    get_font,
    hex_to_rgb,
    make_desk_surface,
    render_flip_unfold_sticker,
    warp_rgba_3d,
)


def _place_flip_sticker(canvas, sticker_rgba, cx, cy, t, t0, dur=0.28, angle_deg=0.0):
    if t < t0:
        return
    u = progress(t, t0, t0 + dur, "out_cubic")
    warped, sy, elev = render_flip_unfold_sticker(sticker_rgba, u)
    if warped is None:
        return
    composite_rgba_on_canvas(canvas, warped, cx, cy + sy, angle_deg=angle_deg,
                             elevation=elev, shadow_strength=0.82)


class SegmentRenderer:
    """Stateless per-segment asset builder and deterministic frame(t) renderer."""

    def __init__(self, seg, out_w, out_h, base_dir=None):
        self.seg = seg
        self.W = out_w
        self.H = out_h
        self.rs = min(out_w, out_h) / 720.0  # Resolution-independent native DPI scale (1.50x at 1080p!)
        self.base_dir = base_dir
        self.is_portrait = (out_h > out_w)
        self.kind = seg.get("kind", "photo_fan_showcase")
        self.dur = float(seg.get("duration", 5.0))
        self.accent = seg.get("accent_hex", "#8de844")
        self.accent_text = seg.get("accent_text_hex", "#14200c")
        self.badge_hex = seg.get("badge_hex", "#eb6a34")

        # Virtual world canvas dimensions scaled at native DPI (ZERO upscaling at 1080p/2K/4K!)
        if self.kind == "infinite_desk_pan":
            self.world_w = self._px(2400 if self.is_portrait else 3000)
            self.world_h = self._px(2600 if self.is_portrait else 1900)
            self.view_w = self._px(900 if self.is_portrait else 1360)
            self.view_h = self._px(1600 if self.is_portrait else 765)
        else:
            self.world_w = int(round(out_w * 1.45))
            self.world_h = int(round(out_h * 1.45))
            self.view_w = out_w
            self.view_h = out_h

        default_surf = {
            "photo_fan_showcase": "warm_gallery",
            "desktop_callout_and_sort": "linen_drafting",
            "radial_props_interrupt": "linen_drafting",
            "infinite_desk_pan": "linen_drafting",
            "dual_polaroid_timeline": "editorial_grid",
            "entity_matrix_equation": "minimal_ivory",
        }.get(self.kind, "linen_drafting")

        self.surface_kind = seg.get("surface", default_surf)
        base_grid = {"linen_drafting": 34, "editorial_grid": 40, "warm_gallery": 68, "minimal_ivory": 0}.get(self.surface_kind, 34)
        self.desk_bg = make_desk_surface(
            self.world_w,
            self.world_h,
            surface_kind=self.surface_kind,
            base_hex=seg.get("stage_bg"),
            watermark_text=seg.get("watermark_text", ""),
            grid_step=self._px(base_grid) if base_grid > 0 else 0,
            seed=int(seg.get("seed", 17)),
        )
        self.center_gain = float(seg.get("spotlight_gain", 1.04 if self.surface_kind == "minimal_ivory" else 1.072))
        self.vignette = float(seg.get("vignette", 0.12 if self.surface_kind == "minimal_ivory" else 0.23))

        self.assets = {}
        self._build_assets()

    def _px(self, v):
        return max(1, int(round(v * self.rs)))

    def _pf(self, v):
        return float(v * self.rs)

    def _build_assets(self):
        s = self.seg
        bd = self.base_dir
        rs = self.rs
        sc = (0.78 if self.is_portrait else 1.0) * rs

        if self.kind == "photo_fan_showcase":
            cards = s.get("cards", [])
            built = []
            for idx, c in enumerate(cards):
                style = c.get("card_style", "polaroid")
                cw = int(round(c.get("w", 275) * sc))
                ch = int(round(c.get("h", 330) * sc))
                if style == "social":
                    spr = make_social_photo_card(
                        c["image_path"], w=cw, h=ch, base_dir=bd,
                        handle=c.get("handle", "现场纪实"),
                        accent_hex=c.get("accent_hex", self.accent), seed=19 + idx * 7
                    )
                else:
                    spr = make_polaroid_card(
                        c["image_path"], w=cw, h=ch, base_dir=bd,
                        caption=c.get("caption", ""),
                        code_header=c.get("code_header", ""),
                        accent_hex=self.accent, seed=11 + idx * 5
                    )
                built.append((c, spr))
            self.assets["cards"] = built
            if s.get("correction_tag"):
                self.assets["corr_tag"] = make_sticky_tag(
                    s["correction_tag"], bg_hex=self.accent, text_hex=self.accent_text,
                    font_size=self._px(22), pad_x=self._px(18), pad_y=self._px(9)
                )
            if s.get("evidence_card"):
                ec = s["evidence_card"]
                ew = int(round((470 if not self.is_portrait else 520) * (0.95 if self.is_portrait else 1.0) * rs))
                eh = int(round((520 if not self.is_portrait else 460) * (0.95 if self.is_portrait else 1.0) * rs))
                self.assets["evidence"] = make_polaroid_card(
                    ec["image_path"], w=ew, h=eh, base_dir=bd,
                    caption=ec.get("caption", ""), code_header=ec.get("code_header", "EVIDENCE"),
                    border_ratio=0.04, bottom_ratio=0.11, seed=77
                )
            self.assets["props"] = [
                ("kraft", make_desk_prop("kraft_scrap", int(130 * sc), seed=3)),
                ("clip", make_desk_prop("paperclip", int(78 * sc), seed=4)),
                ("tape", make_desk_prop("tape_roll", int(112 * sc), seed=5)),
            ]

        elif self.kind == "desktop_callout_and_sort":
            hero = s["hero_card"]
            hw = self._px(500 if not self.is_portrait else 470)
            hh = self._px(365 if not self.is_portrait else 355)
            self.assets["hero"] = make_cutout_frame_card(
                hero["image_path"], w=hw, h=hh, base_dir=bd,
                inner_bg_hex=hero.get("inner_bg_hex", "#181a1e"),
                sticker_outline=hero.get("sticker_outline", True), seed=23
            )
            self.assets["role_tag"] = make_sticky_tag(
                s.get("role_tag", "视觉拆解"), bg_hex=self.accent, text_hex=self.accent_text,
                font_size=self._px(26), pad_x=self._px(22), pad_y=self._px(12)
            )
            self.assets["sort_tag"] = make_sticky_tag(
                s.get("sort_tag", "时序校准"), bg_hex=self.accent, text_hex=self.accent_text,
                font_size=self._px(26), pad_x=self._px(22), pad_y=self._px(12)
            )
            self.assets["kraft1"] = make_desk_prop("kraft_scrap", int(160 * sc), seed=13)
            self.assets["kraft2"] = make_desk_prop("kraft_scrap", int(130 * sc), seed=29)
            self.assets["tape"] = make_desk_prop("tape_roll", int(118 * sc), seed=14)
            self.assets["pen"] = make_desk_prop("fountain_pen", int(170 * sc), seed=15)
            self.assets["mag"] = make_desk_prop("magnifier", int(125 * sc), seed=16)

            sort_cards = s.get("sort_cards", [])
            built_s = []
            sw = self._px(218 if not self.is_portrait else 166)
            sh = self._px(164 if not self.is_portrait else 148)
            for idx, scard in enumerate(sort_cards):
                spr = make_polaroid_card(
                    scard["image_path"], w=sw, h=sh, base_dir=bd,
                    index_num=scard.get("num", idx + 1),
                    accent_hex=self.accent, border_ratio=0.045, bottom_ratio=0.075, seed=31 + idx
                )
                built_s.append((scard, spr))
            self.assets["sort_cards"] = built_s

        elif self.kind == "radial_props_interrupt":
            hw = self._px(430 if not self.is_portrait else 420)
            hh = self._px(340 if not self.is_portrait else 330)
            self.assets["hero"] = make_cutout_frame_card(
                s["hero_card"]["image_path"], w=hw, h=hh, base_dir=bd,
                inner_bg_hex=s["hero_card"].get("inner_bg_hex", self.accent),
                sticker_outline=True, seed=27
            )
            self.assets["challenger"] = make_video_preview_card(
                s["challenger_card"]["image_path"], w=int(hw * 1.04), h=int(hh * 0.94),
                base_dir=bd, expand_u=0.0
            )
            self.assets["challenger_path"] = s["challenger_card"]["image_path"]
            self.assets["challenger_size"] = (int(hw * 1.04), int(hh * 0.94))
            self.assets["stop_tag"] = make_sticky_tag(
                s.get("stop_text", "且慢！"), bg_hex=self.accent, text_hex=self.accent_text,
                font_size=self._px(24), pad_x=self._px(20), pad_y=self._px(10)
            )
            self.assets["challenger_tag"] = make_sticky_tag(
                s.get("challenger_tag", "新方案"), bg_hex=self.accent, text_hex=self.accent_text,
                font_size=self._px(24), pad_x=self._px(18), pad_y=self._px(9)
            )
            self.assets["q_bubble"] = make_thought_bubble(
                "question", radius=self._px(32), bg_hex=self.accent, accent_hex=self.accent_text, tail_side="left"
            )
            self.assets["cursor"] = make_desk_prop("cursor", self._px(54))

            prop_kinds = s.get("ring_props", [
                "megaphone", "camera_lens", "headphones", "clapperboard",
                "clipboard", "magnifier", "tape_roll", "fountain_pen",
                "compass_ruler", "swatch_fan", "kraft_scrap", "paperclip",
            ])
            self.assets["ring_props"] = [
                (pk, make_desk_prop(pk, int(112 * sc), accent_hex=self.badge_hex, seed=50 + i))
                for i, pk in enumerate(prop_kinds)
            ]

        elif self.kind == "infinite_desk_pan":
            st1 = s.get("station_storyboard", {})
            self.assets["st1_clip"] = make_desk_prop("clipboard", self._px(168), seed=101)
            self.assets["st1_pen"] = make_desk_prop("fountain_pen", self._px(210), seed=102)
            self.assets["st1_lens"] = make_desk_prop("camera_lens", self._px(112), seed=103)
            self.assets["st1_mag"] = make_desk_prop("magnifier", self._px(118), seed=104)
            self.assets["st1_tape"] = make_desk_prop("tape_roll", self._px(104), seed=105)
            self.assets["st1_tags"] = [
                make_sticky_tag(t, bg_hex=self.accent, text_hex=self.accent_text,
                                font_size=self._px(25), pad_x=self._px(22), pad_y=self._px(12))
                for t in st1.get("tags", ["拆解规划", "参数控制"])
            ]
            self.assets["st1_cards"] = [
                (
                    make_polaroid_card(c["image_path"], w=self._px(196), h=self._px(154), base_dir=bd,
                                       index_num=i + 1, accent_hex=self.accent,
                                       border_ratio=0.045, bottom_ratio=0.075, seed=110 + i),
                    make_prompt_slip(w=self._px(138), h=self._px(188), lines_count=15, seed=120 + i),
                )
                for i, c in enumerate(st1.get("cards", []))
            ]

            st2 = s.get("station_compare", {})
            self.assets["st2_tag"] = make_sticky_tag(
                st2.get("tag", "标准对照"), bg_hex=self.accent, text_hex=self.accent_text,
                font_size=self._px(25), pad_x=self._px(22), pad_y=self._px(12)
            )
            self.assets["st2_kraft"] = make_desk_prop("kraft_scrap", self._px(125), seed=201)
            self.assets["st2_std_path"] = st2["standard_card"]["image_path"]
            self.assets["st2_std_cap"] = st2["standard_card"].get("caption", "基准设定")
            self.assets["st2_before"] = make_polaroid_card(
                st2["before_card"]["image_path"], w=self._px(265), h=self._px(305), base_dir=bd,
                caption=st2["before_card"].get("caption", "初始态"), seed=205
            )
            self.assets["st2_after"] = make_polaroid_card(
                st2["after_card"]["image_path"], w=self._px(265), h=self._px(305), base_dir=bd,
                caption=st2["after_card"].get("caption", "失控态"), seed=206
            )

            st3 = s.get("station_filmstrip", {})
            self.assets["st3_tags"] = [
                make_sticky_tag(t, bg_hex=self.accent, text_hex=self.accent_text,
                                font_size=self._px(24), pad_x=self._px(20), pad_y=self._px(11))
                for t in st3.get("tags", ["筛选", "校对", "拼装"])
            ]
            self.assets["st3_clap"] = make_desk_prop("clapperboard", self._px(126), clap_angle_deg=14.0, seed=301)
            self.assets["st3_hp"] = make_desk_prop("headphones", self._px(104), seed=302)
            self.assets["st3_strips"] = [
                make_filmstrip_frame(p, w=self._px(186), h=self._px(126), base_dir=bd, frame_code=f"35MM · {i+1:02d}A")
                for i, p in enumerate(st3.get("frames", []))
            ]

            st4 = s.get("station_badge", {})
            self.assets["st4_mega"] = make_desk_prop("megaphone", self._px(118), accent_hex=self.badge_hex, seed=401)
            self.assets["st4_tool"] = make_dashed_tool_card(
                w=self._px(215), h=self._px(182), icon_kind=st4.get("tool_icon", "camera"),
                accent_hex=self.accent, label=st4.get("tool_label", "")
            )
            self.assets["st4_cursor"] = make_desk_prop("cursor", self._px(46))
            self.assets["st4_front_path"] = st4["front_image_path"]
            self.assets["st4_back_path"] = st4.get("back_image_path")
            self.assets["st4_badge_tag"] = st4.get("badge_tag", "总负责")
            self.assets["st4_roles"] = [
                make_role_tile(r, w=self._px(136), h=self._px(38))
                for r in st4.get("role_tiles", ["规划", "设计", "校验", "调度", "执行", "验收"])
            ]

        elif self.kind == "dual_polaroid_timeline":
            cw = self._px(320 if not self.is_portrait else 270)
            ch = self._px(360 if not self.is_portrait else 305)
            p1 = s["primary_card"]
            p2 = s["secondary_card"]
            self.assets["p1"] = make_polaroid_card(
                p1["image_path"], w=cw, h=ch, base_dir=bd,
                code_header=p1.get("code_header", "FILE · 01"), border_ratio=0.055, bottom_ratio=0.10, seed=71
            )
            self.assets["p2"] = make_polaroid_card(
                p2["image_path"], w=int(cw * 0.96), h=int(ch * 0.96), base_dir=bd,
                code_header=p2.get("code_header", "FILE · 02"), border_ratio=0.055, bottom_ratio=0.10, seed=72
            )
            self.assets["nameplate"] = make_nameplate_tag(
                p1.get("name", "核心主角"), subtitle=p1.get("subtitle", ""), accent_hex=self.accent, scale=rs
            )
            self.assets["left_icon"] = s.get("left_bubble_icon", "bulb")
            self.assets["right_icon"] = s.get("right_bubble_icon", "network")

        elif self.kind == "entity_matrix_equation":
            self.assets["faded_doc"] = make_solid_document_icon(
                label="", badge_text="", w=self._px(104), h=self._px(120), faded=True
            )
            self.assets["faded_iso"] = warp_rgba_3d(
                self.assets["faded_doc"], pitch_deg=54.0, yaw_deg=18.0, roll_deg=-26.0
            )

    def render_frame(self, t):
        canvas = self.desk_bg.copy()
        if self.kind == "photo_fan_showcase":
            cam = self._render_photo_fan(canvas, t)
        elif self.kind == "desktop_callout_and_sort":
            cam = self._render_callout_and_sort(canvas, t)
        elif self.kind == "radial_props_interrupt":
            cam = self._render_radial_interrupt(canvas, t)
        elif self.kind == "infinite_desk_pan":
            cam = self._render_infinite_desk(canvas, t)
        elif self.kind == "dual_polaroid_timeline":
            cam = self._render_dual_polaroid(canvas, t)
        elif self.kind == "entity_matrix_equation":
            cam = self._render_entity_equation(canvas, t)
        else:
            cam = eval_camera_with_velocity(self.seg.get("camera_keyframes", []), t)

        # Apply 6-DOF virtual cinema camera + Tilt-Shift shallow DOF + automatic whip-pan blur
        view = apply_camera_6dof(
            canvas, self.W, self.H, cam,
            world_view_w=self.view_w, world_view_h=self.view_h
        )
        # Apply overhead studio softbox spotlight + natural lens vignette
        view = apply_studio_lighting(view, center_gain=self.center_gain, vignette=self.vignette)
        return view

    # -----------------------------------------------------------------------
    # Archetype 1: Photo Fan Showcase + Selection + Collapse-Left Evidence Split
    # -----------------------------------------------------------------------
    def _render_photo_fan(self, canvas, t):
        s = self.seg
        D = self.dur
        wx, wy = self.world_w * 0.5, self.world_h * 0.5
        vw, vh = float(self.view_w), float(self.view_h)

        # Ambient corner physical props framing the gallery desk
        for p_idx, (pk, spr) in enumerate(self.assets["props"]):
            if pk == "kraft":
                composite_rgba_on_canvas(canvas, spr, wx - vw * 0.42, wy + vh * 0.36, angle_deg=-18)
            elif pk == "clip":
                composite_rgba_on_canvas(canvas, spr, wx - vw * 0.37, wy + vh * 0.31, angle_deg=32)
            elif pk == "tape":
                composite_rgba_on_canvas(canvas, spr, wx + vw * 0.43, wy - vh * 0.36, angle_deg=12)

        cards = self.assets["cards"]
        n = len(cards)
        has_ev = ("evidence" in self.assets)
        split_t = float(s.get("split_time", D * 0.58)) if has_ev else (D + 5.0)
        corr_t = float(s.get("correction_time", D * 0.30)) if ("corr_tag" in self.assets) else (D + 5.0)
        hero_idx = int(s.get("hero_index", max(0, n - 1)))

        # Compute split collapse progress
        split_u = progress(t, split_t, split_t + 0.72, "in_out_cubic")

        # Fan arc geometry (first card pre-starts slightly before t=0 so frame #01 is never empty!)
        fan_span_x = vw * (0.64 if not self.is_portrait else 0.72)
        for i, (c, spr) in enumerate(cards):
            t_in = -0.14 + i * 0.22
            u_in = progress(t, t_in, t_in + 0.52, "out_quint")
            if u_in <= 0.002:
                continue

            frac = (i / max(1, n - 1)) - 0.5  # [-0.5 .. +0.5]
            # Target fan position (gentle smiling arc!)
            fx_fan = wx + frac * fan_span_x
            fy_fan = wy + abs(frac) * (vh * 0.08) + ((i % 2) * 14 - 7)
            ang_fan = frac * 22.0 + ((-1) ** i) * 3.5

            # Entry start off-screen alternating sides for lively choreography
            side_x = -1 if (i % 2 == 0) else 1
            start_pt = (wx + side_x * vw * 0.72, wy + vh * (0.48 if i % 3 != 0 else -0.46))

            # Collapse-left target (when evidence window slides in on right!)
            if self.is_portrait:
                fx_col = wx + frac * vw * 0.16
                fy_col = wy - vh * 0.25 + i * 6
            else:
                fx_col = wx - vw * 0.25 + frac * vw * 0.14
                fy_col = wy + abs(frac) * 14
            ang_col = frac * 11.0 - 4.0

            tgt_x = lerp(fx_fan, fx_col, split_u)
            tgt_y = lerp(fy_fan, fy_col, split_u)
            tgt_ang = lerp(ang_fan, ang_col, split_u)

            # Optional correction nudge: push distractor card #0 slightly away, lift hero_idx!
            elev = elevation_arc(t, t_in, t_in + 0.52, peak_h=0.95)
            extra_scale = 1.0
            if t >= corr_t and "corr_tag" in self.assets and not has_ev:
                cu = progress(t, corr_t + 0.35, corr_t + 0.90, "in_out_cubic")
                if i == 0:
                    tgt_x -= vw * 0.14 * cu
                    tgt_y -= vh * 0.06 * cu
                    tgt_ang -= 9.0 * cu
                elif i == hero_idx:
                    tgt_x = lerp(tgt_x, wx, cu)
                    tgt_y = lerp(tgt_y, wy - vh * 0.02, cu)
                    tgt_ang = lerp(tgt_ang, -2.5, cu)
                    extra_scale = lerp(1.0, 1.18, cu)
                    elev = max(elev, elevation_arc(t, corr_t + 0.35, corr_t + 0.90, peak_h=0.85))

            pos = arc_move(start_pt, (tgt_x, tgt_y), u_in, bulge=0.20, side=side_x)
            vel = arc_velocity(start_pt, (tgt_x, tgt_y), t, t_in, t_in + 0.52, "out_quint", bulge=0.20, side=side_x)
            settle_ang = damp_swing(t, t_in + 0.34, duration=0.75, amp=4.2 * side_x)
            breathe = secondary_breathe(t, phase=i * 1.1, amp=0.007)
            sx, sy = squash_stretch_pop(t, t_in + 0.40, dur=0.34, amp=0.07)

            composite_rgba_on_canvas(
                canvas, spr, pos[0], pos[1],
                scale_x=sx * extra_scale * breathe,
                scale_y=sy * extra_scale * breathe,
                angle_deg=lerp(ang_fan + 18 * side_x, tgt_ang, u_in) + settle_ang,
                elevation=elev,
                motion_blur_vec=vel,
            )

            # Correction sticky tag on card #0
            if i == 0 and "corr_tag" in self.assets and t >= corr_t:
                _place_flip_sticker(canvas, self.assets["corr_tag"], pos[0] - 12, pos[1] - spr.shape[0] * 0.46, t, corr_t, dur=0.24, angle_deg=-5.0)

        # Evidence card slides cleanly into freed right/bottom space!
        if has_ev and t >= split_t + 0.12:
            ev_t0 = split_t + 0.12
            ev_u = progress(t, ev_t0, ev_t0 + 0.62, "out_quint")
            if self.is_portrait:
                ev_start = (wx, wy + vh * 0.85)
                ev_end = (wx, wy + vh * 0.22)
            else:
                ev_start = (wx + vw * 0.78, wy + vh * 0.08)
                ev_end = (wx + vw * 0.22, wy)
            epos = arc_move(ev_start, ev_end, ev_u, bulge=0.12, side=-1.0)
            evel = arc_velocity(ev_start, ev_end, t, ev_t0, ev_t0 + 0.62, "out_quint", bulge=0.12, side=-1.0)
            esw = damp_swing(t, ev_t0 + 0.45, duration=0.72, amp=2.2)
            composite_rgba_on_canvas(
                canvas, self.assets["evidence"], epos[0], epos[1],
                angle_deg=lerp(6.0, 0.8, ev_u) + esw,
                elevation=elevation_arc(t, ev_t0, ev_t0 + 0.62, peak_h=0.75),
                motion_blur_vec=evel,
            )

        # Rich 6-DOF overhead camera choreography (flat establish -> 3D tilted shallow DOF -> gentle settle)
        default_kfs = [
            {"t": 0.0, "pan_x": 0.50, "pan_y": 0.50, "zoom": 0.96, "pitch": 2.5, "yaw": -1.5, "roll": -0.4, "dof": 0.6, "focus_y": 0.50},
            {"t": D * 0.45, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.05, "pitch": 9.5, "yaw": -4.5, "roll": -1.0, "dof": 1.7, "focus_y": 0.50, "ease": "in_out_cubic"},
            {"t": D, "pan_x": 0.51, "pan_y": 0.495, "zoom": 1.03, "pitch": 5.5, "yaw": 3.0, "roll": 0.6, "dof": 1.3, "focus_y": 0.50, "ease": "in_out_cubic"},
        ]
        return eval_camera_with_velocity(s.get("camera_keyframes", default_kfs), t)

    # -----------------------------------------------------------------------
    # Archetype 2: Desktop Callout Pins + Zero-Cut Pan + Clapperboard Re-Sort
    # -----------------------------------------------------------------------
    def _render_callout_and_sort(self, canvas, t):
        s = self.seg
        D = self.dur
        wx, wy = self.world_w * 0.5, self.world_h * 0.5
        vw, vh = float(self.view_w), float(self.view_h)
        switch_t = float(s.get("switch_time", D * 0.48))

        # Two continuous vertical desktop zones (Zone A: Callout at wy - 0, Zone B: Sort below at wy + vh * 0.88?
        # Even better: slide Zone A up and Zone B in seamlessly on same desk surface!)
        pan_u = progress(t, switch_t, switch_t + 0.65, "in_out_quint")
        zone_a_y = wy - pan_u * vh * 1.08
        zone_b_y = wy + (1.0 - pan_u) * vh * 1.08

        # ---- ZONE A: Tactile Kraft Padding + Cutout Hero Whip-In + Callout Leader Pins ----
        if pan_u < 0.995:
            # Surrounding workshop props
            composite_rgba_on_canvas(canvas, self.assets["tape"], wx - vw * 0.44, zone_a_y + vh * 0.34, angle_deg=-15)
            composite_rgba_on_canvas(canvas, self.assets["pen"], wx - vw * 0.40, zone_a_y - vh * 0.34, angle_deg=-38)
            composite_rgba_on_canvas(canvas, self.assets["mag"], wx + vw * 0.41, zone_a_y - vh * 0.33, angle_deg=24)

            # Kraft paper scraps slip in first (Z1)
            k1_u = progress(t, 0.04, 0.40, "out_cubic")
            k1_pos = arc_move((wx - vw * 0.60, zone_a_y + 40), (wx - vw * 0.22, zone_a_y + 24), k1_u, bulge=0.14)
            composite_rgba_on_canvas(canvas, self.assets["kraft1"], k1_pos[0], k1_pos[1], angle_deg=-12)

            k2_u = progress(t, 0.12, 0.46, "out_cubic")
            k2_pos = arc_move((wx + vw * 0.60, zone_a_y + 70), (wx + vw * 0.21, zone_a_y + 52), k2_u, bulge=-0.12)
            composite_rgba_on_canvas(canvas, self.assets["kraft2"], k2_pos[0], k2_pos[1], angle_deg=8)

            # Hero cutout frame whips in from left with motion blur & damped settle (Z2)
            h_u = progress(t, 0.18, 0.72, "out_quint")
            h_start = (wx - vw * 0.76, zone_a_y + 28)
            h_end = (wx + vw * 0.02, zone_a_y)
            h_pos = arc_move(h_start, h_end, h_u, bulge=0.15, side=-1.0)
            h_vel = arc_velocity(h_start, h_end, t, 0.18, 0.72, "out_quint", bulge=0.15, side=-1.0)
            h_sw = damp_swing(t, 0.56, duration=0.80, amp=3.2)
            sx, sy = squash_stretch_pop(t, 0.60, dur=0.35, amp=0.06)
            hero_spr = self.assets["hero"]
            composite_rgba_on_canvas(
                canvas, hero_spr, h_pos[0], h_pos[1],
                scale_x=sx * secondary_breathe(t, 0.0, 0.005),
                scale_y=sy * secondary_breathe(t, 0.0, 0.005),
                angle_deg=lerp(-8.0, -0.8, h_u) + h_sw,
                elevation=elevation_arc(t, 0.18, 0.72, peak_h=1.0),
                motion_blur_vec=h_vel,
            )

            # 3D Flip-Unfold role sticker on upper-left of hero card (Z3)
            _place_flip_sticker(
                canvas, self.assets["role_tag"],
                h_pos[0] - hero_spr.shape[1] * 0.30,
                h_pos[1] - hero_spr.shape[0] * 0.50,
                t, 0.82, dur=0.28, angle_deg=-2.5
            )

            # Sequential leader-line callout pins (Z4)
            callouts = s.get("callouts", [])
            for ci, co in enumerate(callouts):
                ct0 = 1.25 + ci * 0.38
                cu = progress(t, ct0, ct0 + 0.52, "out_cubic")
                if cu > 0.01:
                    # Coordinates relative to hero card center
                    ax = h_pos[0] + hero_spr.shape[1] * float(co.get("ax", 0.06))
                    ay = h_pos[1] + hero_spr.shape[0] * float(co.get("ay", -0.22 + ci * 0.22))
                    lx = h_pos[0] + hero_spr.shape[1] * float(co.get("lx", -0.32))
                    ly = ay
                    draw_callout_pin(canvas, (ax, ay), (lx, ly), co["label"], cu, accent_hex=self.accent, scale=self.rs)

        # ---- ZONE B: Clapperboard Physical Snap -> 4 Cards Arc-Swap into Order ----
        if pan_u > 0.005 and self.assets["sort_cards"]:
            scards = self.assets["sort_cards"]
            n_s = len(scards)
            clap_in_t = switch_t + 0.45
            clap_snap_t = switch_t + 1.18
            swap_t0 = clap_snap_t + 0.08
            swap_t1 = swap_t0 + 0.78

            # Role sticker at upper-left
            _place_flip_sticker(canvas, self.assets["sort_tag"], wx - vw * 0.34, zone_b_y - vh * 0.36, t, switch_t + 0.35, dur=0.26, angle_deg=-3.0)

            # Jumbled positions vs aligned 1..N sorted positions
            span = vw * (0.76 if not self.is_portrait else 0.84)
            jumbled_order = s.get("jumbled_order", [0, 2, 3, 1][:n_s])
            if len(jumbled_order) < n_s:
                jumbled_order = list(range(n_s))

            # Render cards sorted by current elevation so airborne cards pass cleanly OVER grounded cards!
            render_list = []
            for idx, (sc_meta, spr) in enumerate(scards):
                j_slot = jumbled_order.index(idx) if idx in jumbled_order else idx
                j_frac = (j_slot / max(1, n_s - 1)) - 0.5
                s_frac = (idx / max(1, n_s - 1)) - 0.5

                p_jumbled = (wx + j_frac * span * 0.92, zone_b_y - vh * 0.08 + ((j_slot % 2) * 34 - 17))
                p_sorted = (wx + s_frac * span, zone_b_y - vh * 0.09)

                a_jumbled = (-7.5, 6.2, -5.0, 8.0)[j_slot % 4]
                a_sorted = (-1.2, 0.8, -0.6, 1.0)[idx % 4]

                su = progress(t, swap_t0 + idx * 0.04, swap_t1 + idx * 0.04, "in_out_quint")
                side = 1.0 if (idx % 2 == 0) else -1.0
                cur_pos = arc_move(p_jumbled, p_sorted, su, bulge=0.32 if j_slot != idx else 0.08, side=side)
                cur_ang = lerp(a_jumbled, a_sorted, su) + damp_swing(t, swap_t1 + idx * 0.04, 0.65, 2.5 * side)
                cur_elev = elevation_arc(t, swap_t0 + idx * 0.04, swap_t1 + idx * 0.04, peak_h=1.25 if j_slot != idx else 0.35)
                sx, sy = squash_stretch_pop(t, swap_t1 + idx * 0.04, dur=0.30, amp=0.07)
                render_list.append((cur_elev, spr, cur_pos, cur_ang, sx, sy))

            for cur_elev, spr, cur_pos, cur_ang, sx, sy in sorted(render_list, key=lambda x: x[0]):
                composite_rgba_on_canvas(canvas, spr, cur_pos[0], cur_pos[1], scale_x=sx, scale_y=sy,
                                         angle_deg=cur_ang, elevation=cur_elev)

            # Animated Physical Clapperboard (Anticipation Open -> Fast Snap Shut -> Impact Squash!)
            cl_u = progress(t, clap_in_t, clap_in_t + 0.45, "out_quint")
            if cl_u > 0.01:
                # Anticipation raises clap arm to 34 deg, then snaps to 0 deg at clap_snap_t!
                if t < clap_snap_t - 0.25:
                    clap_ang = lerp(18.0, 34.0, progress(t, clap_in_t + 0.25, clap_snap_t - 0.25, "out_cubic"))
                elif t < clap_snap_t:
                    clap_ang = lerp(34.0, 0.0, progress(t, clap_snap_t - 0.25, clap_snap_t, "in_cubic"))
                else:
                    # Slight elastic bounce upon impact!
                    clap_ang = max(0.0, 6.0 * math.exp(-14.0 * (t - clap_snap_t)) * abs(math.sin(18.0 * (t - clap_snap_t))))
                clap_spr = make_desk_prop("clapperboard", self._px(168 if not self.is_portrait else 142), clap_angle_deg=clap_ang)
                cl_pos = arc_move((wx + vw * 0.56, zone_b_y + vh * 0.55), (wx + vw * 0.22, zone_b_y + vh * 0.26), cl_u, bulge=-0.15)
                csx, csy = squash_stretch_pop(t, clap_snap_t, dur=0.28, amp=0.11)
                composite_rgba_on_canvas(canvas, clap_spr, cl_pos[0], cl_pos[1], scale_x=csx, scale_y=csy, angle_deg=-7.0)

        default_kfs = [
            {"t": 0.0, "pan_x": 0.50, "pan_y": 0.50, "zoom": 0.98, "pitch": 3.5, "yaw": -2.0, "roll": -0.5, "dof": 0.8},
            {"t": switch_t * 0.72, "pan_x": 0.495, "pan_y": 0.50, "zoom": 1.07, "pitch": 9.5, "yaw": -5.0, "roll": -1.0, "dof": 1.8, "ease": "in_out_cubic"},
            {"t": switch_t + 0.55, "pan_x": 0.50, "pan_y": 0.50, "zoom": 0.99, "pitch": 5.0, "yaw": 2.5, "roll": 0.5, "dof": 1.0, "ease": "in_out_cubic"},
            {"t": D, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.04, "pitch": 8.0, "yaw": 4.0, "roll": 0.7, "dof": 1.4, "ease": "in_out_cubic"},
        ]
        return eval_camera_with_velocity(s.get("camera_keyframes", default_kfs), t)

    # -----------------------------------------------------------------------
    # Archetype 3: Radial Props Perimeter Ring + Whip Push Stop + Challenger Slam
    # -----------------------------------------------------------------------
    def _render_radial_interrupt(self, canvas, t):
        s = self.seg
        D = self.dur
        wx, wy = self.world_w * 0.5, self.world_h * 0.5
        vw, vh = float(self.view_w), float(self.view_h)

        stop_t = float(s.get("stop_time", D * 0.40))
        slam_t = float(s.get("slam_time", D * 0.62))
        click_t = float(s.get("click_time", D * 0.83))

        # 1. Hero card whips in from left (pre-launched slightly so frame #01 immediately shows dynamic motion!)
        h_u = progress(t, -0.14, 0.48, "out_quint")
        h_start = (wx - vw * 0.75, wy + 18)
        h_end = (wx, wy - vh * 0.02)
        h_pos = arc_move(h_start, h_end, h_u, bulge=0.14, side=-1.0)
        h_vel = arc_velocity(h_start, h_end, t, -0.14, 0.48, "out_quint", bulge=0.14, side=-1.0)
        composite_rgba_on_canvas(
            canvas, self.assets["hero"], h_pos[0], h_pos[1],
            angle_deg=lerp(-8.0, -1.2, h_u) + damp_swing(t, 0.44, 0.72, 2.8),
            elevation=elevation_arc(t, 0.05, 0.58, 0.9),
            motion_blur_vec=h_vel,
        )

        # 2. Radial perimeter ring of 10-12 tactile overhead props!
        props = self.assets["ring_props"]
        n_p = len(props)
        rx_in = vw * (0.39 if not self.is_portrait else 0.40)
        ry_in = vh * (0.38 if not self.is_portrait else 0.39)
        for i, (pk, pspr) in enumerate(props):
            pt0 = 0.55 + i * 0.075
            pu = progress(t, pt0, pt0 + 0.44, "out_quint")
            if pu <= 0.005:
                continue
            ang = -math.pi * 0.75 + (2.0 * math.pi * i) / max(1, n_p)
            # Keep slight organic variance while staying outside center Protected Zone
            tx = wx + math.cos(ang) * rx_in
            ty = wy + math.sin(ang) * ry_in
            sx = wx + math.cos(ang) * (rx_in + vw * 0.34)
            sy = wy + math.sin(ang) * (ry_in + vh * 0.34)
            ppos = arc_move((sx, sy), (tx, ty), pu, bulge=0.09, side=1.0 if i % 2 == 0 else -1.0)
            rot = math.degrees(ang) * 0.35 + ((i % 3) - 1) * 14.0
            composite_rgba_on_canvas(canvas, pspr, ppos[0], ppos[1], angle_deg=rot + damp_swing(t, pt0 + 0.32, 0.5, 4.0))

        # 3. Stop Interrupt Banner (pops on right during motivated camera push!)
        if t >= stop_t:
            su = progress(t, stop_t, stop_t + 0.36, "out_back", overshoot=0.22)
            st_x = wx + vw * (0.28 if not self.is_portrait else 0.24)
            st_y = wy + vh * 0.20
            sx_s, sy_s = squash_stretch_pop(t, stop_t + 0.20, dur=0.30, amp=0.10)
            composite_rgba_on_canvas(
                canvas, self.assets["stop_tag"], st_x, lerp(wy + vh * 0.55, st_y, su),
                scale_x=sx_s, scale_y=sy_s, angle_deg=-3.5 + damp_swing(t, stop_t + 0.2, 0.6, 3.0)
            )
            if t >= slam_t + 0.45:
                qu = progress(t, slam_t + 0.45, slam_t + 0.72, "spring_pop")
                composite_rgba_on_canvas(
                    canvas, self.assets["q_bubble"], st_x - self._pf(28), st_y - self._pf(68),
                    scale_x=qu, scale_y=qu, angle_deg=-5.0
                )

        # 4. Challenger Photo Slams Down from Upper-Left covering old Hero + Sparkles + Cursor Click Expand!
        if t >= slam_t:
            cu = progress(t, slam_t, slam_t + 0.48, "out_quint")
            c_start = (wx - vw * 0.65, wy - vh * 0.55)
            c_end = (wx - vw * 0.03, wy + vh * 0.01)
            c_pos = arc_move(c_start, c_end, cu, bulge=0.14, side=1.0)
            c_vel = arc_velocity(c_start, c_end, t, slam_t, slam_t + 0.48, "out_quint", bulge=0.14, side=1.0)

            exp_u = progress(t, click_t, click_t + 0.55, "in_out_cubic") if s.get("enable_click_expand", True) else 0.0
            if exp_u > 0.01:
                cw, ch = self.assets["challenger_size"]
                ch_spr = make_video_preview_card(self.assets["challenger_path"], w=cw, h=ch, base_dir=self.base_dir, expand_u=exp_u)
                c_pos = (lerp(c_pos[0], wx, exp_u), lerp(c_pos[1], wy, exp_u))
                c_scale = lerp(1.0, 1.38 if not self.is_portrait else 1.18, exp_u)
                c_ang = lerp(-3.2, 0.0, exp_u)
            else:
                ch_spr = self.assets["challenger"]
                c_scale = 1.0
                c_ang = lerp(-12.0, -3.2, cu) + damp_swing(t, slam_t + 0.36, 0.72, 3.2)

            sx, sy = squash_stretch_pop(t, slam_t + 0.38, dur=0.32, amp=0.09)
            composite_rgba_on_canvas(
                canvas, ch_spr, c_pos[0], c_pos[1],
                scale_x=sx * c_scale, scale_y=sy * c_scale,
                angle_deg=c_ang,
                elevation=elevation_arc(t, slam_t, slam_t + 0.48, peak_h=1.15),
                motion_blur_vec=c_vel,
            )

            # 3D Flip tag on challenger top-left corner
            _place_flip_sticker(
                canvas, self.assets["challenger_tag"],
                c_pos[0] - ch_spr.shape[1] * 0.38 * c_scale,
                c_pos[1] - ch_spr.shape[0] * 0.45 * c_scale,
                t, slam_t + 0.32, dur=0.26, angle_deg=-6.0
            )

            # Secondary twinkling 4-point sparkles
            if t >= slam_t + 0.45:
                draw_sparkle_stars(canvas, [
                    (c_pos[0] + ch_spr.shape[1] * 0.48 * c_scale, c_pos[1] - ch_spr.shape[0] * 0.42 * c_scale, self._pf(18)),
                    (c_pos[0] + ch_spr.shape[1] * 0.38 * c_scale, c_pos[1] - ch_spr.shape[0] * 0.30 * c_scale, self._pf(11)),
                ], t, color_hex=self.accent)

            # Bezier Mouse Cursor glides in to click
            if s.get("enable_click_expand", True) and t >= click_t - 0.65:
                cur_u = progress(t, click_t - 0.65, click_t - 0.04, "in_out_cubic")
                cur_p = arc_move((wx + vw * 0.46, wy + vh * 0.45), (c_pos[0] + self._pf(68), c_pos[1] + self._pf(52)), cur_u, bulge=0.16, side=-1.0)
                click_sq = 0.84 if (click_t - 0.04 <= t <= click_t + 0.10) else 1.0
                composite_rgba_on_canvas(canvas, self.assets["cursor"], cur_p[0], cur_p[1], scale_x=click_sq, scale_y=click_sq, elevation=0.3)

        # Motivated Camera: Establish -> Push-In Right on Stop! -> Pull-Back on Challenger Slam!
        default_kfs = [
            {"t": 0.0, "pan_x": 0.50, "pan_y": 0.50, "zoom": 0.96, "pitch": 3.0, "yaw": -1.5, "roll": -0.4, "dof": 0.7},
            {"t": stop_t - 0.08, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.00, "pitch": 6.0, "yaw": -2.0, "roll": -0.5, "dof": 1.0, "ease": "in_out_cubic"},
            {"t": stop_t + 0.35, "pan_x": 0.59, "pan_y": 0.56, "zoom": 1.34, "pitch": 10.5, "yaw": 5.5, "roll": 1.2, "dof": 2.2, "ease": "out_quint"},
            {"t": slam_t - 0.10, "pan_x": 0.59, "pan_y": 0.56, "zoom": 1.32, "pitch": 10.0, "yaw": 5.0, "roll": 1.0, "dof": 2.1, "ease": "in_out_cubic"},
            {"t": slam_t + 0.45, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.02, "pitch": 5.5, "yaw": -3.0, "roll": -0.7, "dof": 1.2, "ease": "in_out_quint"},
            {"t": D, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.08, "pitch": 4.0, "yaw": 0.0, "roll": 0.0, "dof": 0.8, "ease": "in_out_cubic"},
        ]
        return eval_camera_with_velocity(s.get("camera_keyframes", default_kfs), t)

    # -----------------------------------------------------------------------
    # Archetype 4: Infinite Giant Desk 4-Way One-Take Cruise (U03 Crown Jewel!)
    # -----------------------------------------------------------------------
    def _render_infinite_desk(self, canvas, t):
        s = self.seg
        D = self.dur
        WW, WH = float(self.world_w), float(self.world_h)
        rs = self.rs

        q1 = (WW * 0.28, WH * 0.27)
        q2 = (WW * 0.73, WH * 0.27)
        q3 = (WW * 0.73, WH * 0.73)
        q4 = (WW * 0.28, WH * 0.73)

        t_q2 = D * 0.26
        t_q3 = D * 0.52
        t_q4 = D * 0.74

        # ---- Q1: Clipboard + 3D Flip Tags + 4 Storyboard Cards + Unfurling Long Slips ----
        c1_u = progress(t, -0.10, 0.48, "out_quint")
        composite_rgba_on_canvas(canvas, self.assets["st1_clip"], lerp(q1[0] - 660 * rs, q1[0] - 430 * rs, c1_u), q1[1] - 180 * rs, angle_deg=-5.0)
        composite_rgba_on_canvas(canvas, self.assets["st1_lens"], q1[0] + 350 * rs, q1[1] - 210 * rs, angle_deg=12)
        composite_rgba_on_canvas(canvas, self.assets["st1_mag"], q1[0] + 490 * rs, q1[1] - 160 * rs, angle_deg=26)
        composite_rgba_on_canvas(canvas, self.assets["st1_tape"], q1[0] + 540 * rs, q1[1] + 95 * rs, angle_deg=-10)

        for ti, tag in enumerate(self.assets["st1_tags"]):
            _place_flip_sticker(canvas, tag, q1[0] - 130 * rs + ti * 195 * rs, q1[1] - 220 * rs, t, 0.35 + ti * 0.32, dur=0.28, angle_deg=-1.5 + ti * 2.0)

        st1_cards = self.assets["st1_cards"]
        for i, (card_spr, slip_spr) in enumerate(st1_cards):
            ct0 = 0.85 + i * 0.22
            cu = progress(t, ct0, ct0 + 0.48, "out_quint")
            if cu <= 0.01:
                continue
            cx_t = q1[0] - 320 * rs + i * 218 * rs
            cy_t = q1[1] - 28 * rs + ((i % 2) * 14 - 7) * rs
            cpos = arc_move((q1[0] - 580 * rs, q1[1] + 360 * rs), (cx_t, cy_t), cu, bulge=0.18, side=-1.0)
            cvel = arc_velocity((q1[0] - 580 * rs, q1[1] + 360 * rs), (cx_t, cy_t), t, ct0, ct0 + 0.48, "out_quint", bulge=0.18, side=-1.0)

            sl_u = progress(t, 1.85 + i * 0.16, 2.55 + i * 0.16, "out_cubic")
            if sl_u > 0.01:
                sy_off = lerp(0.0, 148.0 * rs, sl_u)
                composite_rgba_on_canvas(canvas, slip_spr, cx_t, cy_t + sy_off, angle_deg=((i % 2) * 2 - 1) * 1.4, shadow_strength=0.75)

            composite_rgba_on_canvas(
                canvas, card_spr, cpos[0], cpos[1],
                angle_deg=lerp(-14, ((i % 2) * 2 - 1) * 2.2, cu) + damp_swing(t, ct0 + 0.35, 0.6, 2.2),
                elevation=elevation_arc(t, ct0, ct0 + 0.48, 0.85),
                motion_blur_vec=cvel,
            )

        pen_u = progress(t, 2.35, 2.85, "out_quint")
        if pen_u > 0.01:
            composite_rgba_on_canvas(canvas, self.assets["st1_pen"], q1[0] - 110 * rs, lerp(q1[1] + 420 * rs, q1[1] + 245 * rs, pen_u), angle_deg=-7.0)

        # ---- Q2: Consistency Reference Polaroid + 3 Checkmarks + Curved Arrow + Drift Comparison ----
        if t >= t_q2 - 0.6:
            composite_rgba_on_canvas(canvas, self.assets["st2_kraft"], q2[0] - 470 * rs, q2[1] + 195 * rs, angle_deg=11)
            _place_flip_sticker(canvas, self.assets["st2_tag"], q2[0] - 355 * rs, q2[1] - 245 * rs, t, t_q2 + 0.22, dur=0.28, angle_deg=-3.0)

            std_u = progress(t, t_q2 + 0.38, t_q2 + 0.92, "out_quint")
            if std_u > 0.01:
                chk_cnt = sum(1 for k in range(3) if t >= t_q2 + 1.05 + k * 0.18)
                std_spr = make_polaroid_card(
                    self.assets["st2_std_path"], w=self._px(275), h=self._px(335), base_dir=self.base_dir,
                    check_count=3, check_active=chk_cnt,
                    accent_hex=self.accent, bottom_ratio=0.17, seed=204
                )
                cmp_shift = progress(t, t_q2 + 1.65, t_q2 + 2.25, "in_out_cubic")
                sx_t = lerp(q2[0] - 10 * rs, q2[0] - 340 * rs, cmp_shift)
                spos = arc_move((q2[0] + 540 * rs, q2[1] + 40 * rs), (sx_t, q2[1] + 12 * rs), std_u, bulge=0.14)
                composite_rgba_on_canvas(canvas, std_spr, spos[0], spos[1], angle_deg=-1.8 + damp_swing(t, t_q2 + 0.78, 0.65, 2.4))

            bf_u = progress(t, t_q2 + 1.72, t_q2 + 2.25, "out_quint")
            if bf_u > 0.01:
                bpos = arc_move((q2[0] + 520 * rs, q2[1] - 40 * rs), (q2[0] + 18 * rs, q2[1] + 10 * rs), bf_u, bulge=-0.12)
                composite_rgba_on_canvas(canvas, self.assets["st2_before"], bpos[0], bpos[1], angle_deg=-2.5)

            arr_u = progress(t, t_q2 + 2.22, t_q2 + 2.68, "out_cubic")
            if arr_u > 0.01:
                draw_curved_arrow(canvas, (q2[0] + 168 * rs, q2[1] - 6 * rs), (q2[0] + 225 * rs, q2[1] - 48 * rs), (q2[0] + 275 * rs, q2[1] - 4 * rs),
                                  arr_u, color_hex=self.accent, width=self._px(5))

            af_u = progress(t, t_q2 + 2.45, t_q2 + 2.98, "out_quint")
            if af_u > 0.01:
                apos = arc_move((q2[0] + 640 * rs, q2[1] + 65 * rs), (q2[0] + 412 * rs, q2[1] + 18 * rs), af_u, bulge=0.14)
                composite_rgba_on_canvas(canvas, self.assets["st2_after"], apos[0], apos[1], angle_deg=4.2 + damp_swing(t, t_q2 + 2.85, 0.65, 3.0))

        # ---- Q3: 35mm Filmstrip Messy Pile -> 3 Flip Tags -> Pick & Splice Arcs ----
        if t >= t_q3 - 0.6:
            composite_rgba_on_canvas(canvas, self.assets["st3_clap"], q3[0] - 420 * rs, q3[1] + 225 * rs, angle_deg=-10)
            composite_rgba_on_canvas(canvas, self.assets["st3_hp"], q3[0] - 180 * rs, q3[1] + 235 * rs, angle_deg=6)
            for ti, tag in enumerate(self.assets["st3_tags"]):
                _place_flip_sticker(canvas, tag, q3[0] - 420 * rs + ti * 138 * rs, q3[1] - 235 * rs, t, t_q3 + 0.30 + ti * 0.28, dur=0.25, angle_deg=-2 + ti * 1.5)

            strips = self.assets["st3_strips"]
            pile_offsets = [
                (290, -105, 11), (185, -75, -14), (355, -20, 7),
                (225, 20, -6), (315, 70, 14), (195, 90, -9),
            ]
            splice_start = t_q3 + 1.35
            for i, fspr in enumerate(strips):
                ox, oy, pang = pile_offsets[i % len(pile_offsets)]
                in_u = progress(t, t_q3 + 0.08 + i * 0.08, t_q3 + 0.56 + i * 0.08, "out_quint")
                if in_u <= 0.01:
                    continue
                pile_pt = (q3[0] + ox * rs, q3[1] + oy * rs)
                cur_pt = arc_move((q3[0] + 620 * rs, q3[1] - 260 * rs + i * 60 * rs), pile_pt, in_u, bulge=0.14)
                cur_ang = pang
                elev = elevation_arc(t, t_q3 + 0.08 + i * 0.08, t_q3 + 0.56 + i * 0.08, 0.6)

                if i < 3 and t >= splice_start + i * 0.28:
                    sp_t0 = splice_start + i * 0.28
                    sp_u = progress(t, sp_t0, sp_t0 + 0.62, "in_out_quint")
                    dest_pt = (q3[0] - 425 * rs + i * 184 * rs, q3[1] + 22 * rs)
                    cur_pt = arc_move(pile_pt, dest_pt, sp_u, bulge=-0.34, side=1.0)
                    cur_ang = lerp(pang, 0.0, sp_u) + damp_swing(t, sp_t0 + 0.54, 0.5, 2.0)
                    elev = max(elev, elevation_arc(t, sp_t0, sp_t0 + 0.62, peak_h=1.45))

                composite_rgba_on_canvas(canvas, fspr, cur_pt[0], cur_pt[1], angle_deg=cur_ang, elevation=elev)

        # ---- Q4: Dashed Tool Card + Hanging Lanyard Badge (Pendulum!) + Role Waterfall + Diagonal Peel! ----
        if t >= t_q4 - 0.6:
            m_u = progress(t, t_q4 + 0.05, t_q4 + 0.55, "out_quint")
            composite_rgba_on_canvas(canvas, self.assets["st4_mega"], q4[0] - 110 * rs, lerp(q4[1] + 420 * rs, q4[1] + 225 * rs, m_u), angle_deg=-8)

            tc_u = progress(t, t_q4 + 0.25, t_q4 + 0.78, "out_quint")
            if tc_u > 0.01:
                tc_pos = arc_move((q4[0] - 580 * rs, q4[1] - 260 * rs), (q4[0] - 255 * rs, q4[1] - 42 * rs), tc_u, bulge=0.14)
                composite_rgba_on_canvas(canvas, self.assets["st4_tool"], tc_pos[0], tc_pos[1], angle_deg=-5.5 + damp_swing(t, t_q4 + 0.65, 0.6, 2.5))
                if t >= t_q4 + 0.55:
                    cu = progress(t, t_q4 + 0.55, t_q4 + 1.0, "in_out_cubic")
                    cp = arc_move((q4[0] - 400 * rs, q4[1] + 150 * rs), (tc_pos[0] + 62 * rs, tc_pos[1] + 52 * rs), cu, bulge=0.14)
                    composite_rgba_on_canvas(canvas, self.assets["st4_cursor"], cp[0], cp[1], elevation=0.3)

            bd_t0 = t_q4 + 0.95
            bd_u = progress(t, bd_t0, bd_t0 + 0.62, "out_quint")
            if bd_u > 0.01:
                tag_u = progress(t, bd_t0 + 0.55, bd_t0 + 0.88, "out_back")
                peel_t0 = t_q4 + 2.35
                peel_u = progress(t, peel_t0, peel_t0 + 0.52, "in_out_cubic")
                badge_spr = make_lanyard_badge(
                    self.assets["st4_front_path"], self.assets["st4_back_path"],
                    w=self._px(240), h=self._px(390), base_dir=self.base_dir, peel_u=peel_u,
                    lanyard_hex=self.accent, tag_text=self.assets["st4_badge_tag"],
                    tag_bg_hex=self.accent, tag_text_hex=self.accent_text, tag_u=tag_u
                )
                pend = pendulum_angle(t, bd_t0 + 0.12, amp=10.5, freq=1.45, decay=1.9, residual_amp=0.8)
                by = lerp(q4[1] - 520 * rs, q4[1] - 46 * rs, bd_u)
                composite_rgba_on_canvas(canvas, badge_spr, q4[0] + 55 * rs, by, angle_deg=pend, elevation=0.28)

            wf_t0 = t_q4 + 1.65
            for ri, rtile in enumerate(self.assets["st4_roles"]):
                rt = wf_t0 + ri * 0.11
                ru = progress(t, rt, rt + 0.24, "out_back", overshoot=0.18)
                if ru <= 0.01:
                    continue
                composite_rgba_on_canvas(
                    canvas, rtile,
                    q4[0] + 315 * rs, q4[1] - 115 * rs + ri * 46 * rs,
                    scale_x=ru, scale_y=ru, angle_deg=-0.8 + (ri % 2) * 1.4
                )

        # Continuous 4-Way One-Take Camera Choreography across ALL 4 Quadrants!
        default_kfs = [
            {"t": 0.0, "pan_x": 0.28, "pan_y": 0.27, "zoom": 0.96, "pitch": 3.5, "yaw": -2.0, "roll": -0.4, "dof": 0.0},
            {"t": t_q2 - 0.55, "pan_x": 0.29, "pan_y": 0.28, "zoom": 1.02, "pitch": 6.5, "yaw": -3.0, "roll": -0.7, "dof": 0.65, "ease": "in_out_cubic"},
            {"t": t_q2 + 0.45, "pan_x": 0.72, "pan_y": 0.27, "zoom": 0.98, "pitch": 4.5, "yaw": 3.0, "roll": 0.5, "dof": 0.0, "ease": "in_out_quint"},
            {"t": t_q3 - 0.55, "pan_x": 0.74, "pan_y": 0.27, "zoom": 1.02, "pitch": 6.0, "yaw": 3.5, "roll": 0.6, "dof": 0.6, "ease": "in_out_cubic"},
            {"t": t_q3 + 0.45, "pan_x": 0.73, "pan_y": 0.73, "zoom": 0.99, "pitch": 5.5, "yaw": -2.5, "roll": -0.4, "dof": 0.5, "ease": "in_out_quint"},
            {"t": t_q4 - 0.55, "pan_x": 0.72, "pan_y": 0.73, "zoom": 1.03, "pitch": 7.0, "yaw": -3.0, "roll": -0.5, "dof": 0.7, "ease": "in_out_cubic"},
            {"t": t_q4 + 0.45, "pan_x": 0.28, "pan_y": 0.73, "zoom": 1.00, "pitch": 3.5, "yaw": 1.8, "roll": 0.3, "dof": 0.0, "ease": "in_out_quint"},
            {"t": D, "pan_x": 0.29, "pan_y": 0.72, "zoom": 1.14, "pitch": 6.0, "yaw": -2.2, "roll": -0.5, "dof": 0.6, "ease": "in_out_cubic"},
        ]
        return eval_camera_with_velocity(s.get("camera_keyframes", default_kfs), t)

    # -----------------------------------------------------------------------
    # Archetype 5: Dual Polaroid Layered Reveal + Engineering Timeline + Dual Bubbles + Prompt Box
    # -----------------------------------------------------------------------
    def _render_dual_polaroid(self, canvas, t):
        s = self.seg
        D = self.dur
        wx, wy = self.world_w * 0.5, self.world_h * 0.5
        vw, vh = float(self.view_w), float(self.view_h)

        has_prompt = bool(s.get("prompt_box"))
        reveal2_t = float(s.get("reveal_second_time", D * 0.20))
        tl_t = float(s.get("timeline_time", D * 0.36))
        bub_t = float(s.get("bubbles_time", D * 0.56))
        push_t = float(s.get("prompt_push_time", D * 0.74)) if has_prompt else (D + 5.0)

        # Vertical zero-hard-cut desk push into minimal prompt box!
        push_u = progress(t, push_t, push_t + 0.68, "in_out_quint") if has_prompt else 0.0
        cluster_y_off = push_u * vh * 1.12
        yield_up = progress(t, tl_t - 0.15, tl_t + 0.35, "in_out_cubic") * (vh * 0.085)

        if push_u < 0.995:
            # Card 1 drops from top along subtle arc
            p1_u = progress(t, 0.06, 0.62, "out_quint")
            p2_u = progress(t, reveal2_t, reveal2_t + 0.58, "out_quint")

            dx_sep = vw * (0.145 if not self.is_portrait else 0.175)
            c1_x = lerp(wx, wx - dx_sep, p2_u)
            c2_x = lerp(wx + 24, wx + dx_sep, p2_u)
            cy_base = wy - yield_up + cluster_y_off

            # Card 2 renders behind Card 1 (true physical overlap!)
            p2_pos = arc_move((wx + 24, wy - vh * 0.72), (c2_x, cy_base + 10), p1_u, bulge=-0.08)
            composite_rgba_on_canvas(
                canvas, self.assets["p2"], p2_pos[0], p2_pos[1],
                angle_deg=lerp(3.0, 5.2, p2_u) + damp_swing(t, reveal2_t + 0.42, 0.65, 2.0),
                elevation=elevation_arc(t, 0.06, 0.62, 0.7),
            )

            p1_pos = arc_move((wx, wy - vh * 0.76), (c1_x, cy_base), p1_u, bulge=0.10)
            p1_vel = arc_velocity((wx, wy - vh * 0.76), (c1_x, cy_base), t, 0.06, 0.62, "out_quint", bulge=0.10)
            composite_rgba_on_canvas(
                canvas, self.assets["p1"], p1_pos[0], p1_pos[1],
                scale_x=secondary_breathe(t, 0.0, 0.005),
                scale_y=secondary_breathe(t, 0.0, 0.005),
                angle_deg=lerp(-8.0, -3.5, p1_u) + damp_swing(t, 0.46, 0.75, 2.8),
                elevation=elevation_arc(t, 0.06, 0.62, 0.95),
                motion_blur_vec=p1_vel,
            )

            # Editorial Nameplate pops at lower-left of Card 1
            np_u = progress(t, 0.58, 0.96, "out_back", overshoot=0.15)
            if np_u > 0.01:
                composite_rgba_on_canvas(
                    canvas, self.assets["nameplate"],
                    p1_pos[0] - self.assets["p1"].shape[1] * 0.44,
                    p1_pos[1] + self.assets["p1"].shape[0] * 0.30,
                    scale_x=np_u, scale_y=np_u, angle_deg=0.0, shadow_strength=0.75
                )

            # Minimalist Engineering Timeline beneath dual Polaroids!
            tl = s.get("timeline")
            if tl and t >= tl_t:
                line_u = progress(t, tl_t, tl_t + 0.72, "out_cubic")
                span_u = progress(t, tl_t + 0.62, tl_t + 0.98, "spring_pop")
                tx_half = vw * (0.31 if not self.is_portrait else 0.36)
                draw_engineering_timeline(
                    canvas, wx - tx_half, wx + tx_half,
                    wy + vh * 0.28 + cluster_y_off,
                    tl.get("start_label", "起点"),
                    tl.get("end_label", "终点"),
                    tl.get("span_label", "周期"),
                    line_u, span_u, accent_hex="#181a1e", scale=self.rs
                )

            # Left & Right Dark Circular Thought Bubbles (Alternating Pop + Gentle Micro-Pulse!)
            if t >= bub_t:
                lb_u = progress(t, bub_t, bub_t + 0.36, "spring_pop")
                lb_spr = make_thought_bubble(self.assets["left_icon"], radius=self._px(44 if not self.is_portrait else 36),
                                             bg_hex="#181a1e", accent_hex="#f4c842", tail_side="right", pulse=t)
                composite_rgba_on_canvas(
                    canvas, lb_spr,
                    p1_pos[0] - self.assets["p1"].shape[1] * (0.64 if not self.is_portrait else 0.42),
                    p1_pos[1] - self.assets["p1"].shape[0] * (0.28 if not self.is_portrait else 0.56),
                    scale_x=lb_u * secondary_breathe(t, 0.4, 0.02, 0.7),
                    scale_y=lb_u * secondary_breathe(t, 0.4, 0.02, 0.7),
                )
            if t >= bub_t + 0.55:
                rb_u = progress(t, bub_t + 0.55, bub_t + 0.92, "spring_pop")
                rb_spr = make_thought_bubble(self.assets["right_icon"], radius=self._px(44 if not self.is_portrait else 36),
                                             bg_hex="#181a1e", accent_hex=self.accent, tail_side="left", pulse=t)
                composite_rgba_on_canvas(
                    canvas, rb_spr,
                    p2_pos[0] + self.assets["p2"].shape[1] * (0.64 if not self.is_portrait else 0.42),
                    p2_pos[1] - self.assets["p2"].shape[0] * (0.28 if not self.is_portrait else 0.56),
                    scale_x=rb_u * secondary_breathe(t, 1.8, 0.02, 0.7),
                    scale_y=rb_u * secondary_breathe(t, 1.8, 0.02, 0.7),
                )

        # Clean Brand-Free Minimal Prompt Input Box descends from top on push_t!
        if has_prompt and push_u > 0.01:
            pb = s["prompt_box"]
            full_txt = pb.get("query_text", "")
            type_t0 = push_t + 0.62
            type_dur = max(0.6, len(full_txt) * 0.095)
            n_chars = int(round(clamp((t - type_t0) / type_dur, 0.0, 1.0) * len(full_txt)))
            blink = (int(t * 2.4) % 2 == 0)
            pb_spr = make_minimal_prompt_box(
                w=self._px(560 if not self.is_portrait else 540), h=self._px(148),
                header_text=pb.get("header", "指令验证"),
                typed_text=full_txt[:n_chars], show_cursor=blink,
                accent_hex=self.accent,
                footer_left=pb.get("footer_left", "标准模式"),
                footer_right=pb.get("footer_right", "等待响应"),
                scale=self.rs,
            )
            pb_y = wy - (1.0 - push_u) * vh * 1.05
            composite_rgba_on_canvas(canvas, pb_spr, wx, pb_y, shadow_strength=0.65)

        default_kfs = [
            {"t": 0.0, "pan_x": 0.50, "pan_y": 0.50, "zoom": 0.96, "pitch": 3.5, "yaw": -2.0, "roll": -0.5, "dof": 0.8},
            {"t": bub_t, "pan_x": 0.50, "pan_y": 0.49, "zoom": 1.04, "pitch": 7.5, "yaw": -3.5, "roll": -0.7, "dof": 1.4, "ease": "in_out_cubic"},
            {"t": min(D, bub_t + 0.9), "pan_x": 0.50, "pan_y": 0.48, "zoom": 1.13, "pitch": 9.5, "yaw": 3.0, "roll": 0.5, "dof": 1.8, "ease": "in_out_cubic"},
            {"t": D, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.03, "pitch": 3.5, "yaw": 0.0, "roll": 0.0, "dof": 0.6, "ease": "in_out_cubic"},
        ]
        return eval_camera_with_velocity(s.get("camera_keyframes", default_kfs), t)

    # -----------------------------------------------------------------------
    # Archetype 6: Solid Entity Counter -> 3D Isometric Matrix Sea -> Mitosis Equation
    # -----------------------------------------------------------------------
    def _render_entity_equation(self, canvas, t):
        s = self.seg
        D = self.dur
        wx, wy = self.world_w * 0.5, self.world_h * 0.5
        vw, vh = float(self.view_w), float(self.view_h)

        tilt_t = float(s.get("tilt_time", D * 0.28))
        clear_t = float(s.get("clear_time", D * 0.60))
        split_t = float(s.get("split_time", D * 0.72))

        target_num = float(s.get("counter_target", 25))
        unit_suffix = s.get("counter_suffix", "万")
        milestones = s.get("milestones", [10, 20, target_num])
        val = eval_milestone_value(t, 0.12, min(tilt_t - 0.35, 1.35), target_num, milestones=milestones)
        badge_str = f"{int(round(val))}{unit_suffix}"

        # Phase B: Radial Wave Isometric Matrix Sea behind the tilted main entity!
        matrix_in = progress(t, tilt_t + 0.28, tilt_t + 1.35, "out_cubic")
        iris_close = progress(t, clear_t, clear_t + 0.48, "in_out_quint")
        if matrix_in > 0.01 and iris_close < 0.995:
            iso_spr = self.assets["faded_iso"]
            max_rad = math.hypot(vw * 0.68, vh * 0.68)
            vis_rad = max_rad * matrix_in * (1.0 - iris_close)
            drift_x = (t - tilt_t) * 18.0
            drift_y = -(t - tilt_t) * 9.0
            cols = 9 if not self.is_portrait else 7
            rows = 7 if not self.is_portrait else 9
            sp_x = vw * 0.165
            sp_y = vh * 0.185
            for r in range(-rows // 2, rows // 2 + 1):
                for c in range(-cols // 2, cols // 2 + 1):
                    if r == 0 and c == 0:
                        continue
                    gx = wx + c * sp_x + (r % 2) * (sp_x * 0.5) + (drift_x % sp_x) - sp_x * 0.5
                    gy = wy + r * sp_y + (drift_y % sp_y) - sp_y * 0.5
                    dist = math.hypot(gx - wx, gy - wy)
                    if dist <= vis_rad:
                        fade = clamp((vis_rad - dist) / 110.0, 0.0, 1.0)
                        composite_rgba_on_canvas(canvas, iso_spr, gx, gy, opacity=0.72 * fade, cast_shadow=False)

        # Compute main icon 3D isometric tilt angle (0 -> isometric -> back to 0!)
        tilt_u = progress(t, tilt_t, tilt_t + 0.52, "in_out_cubic") * (1.0 - progress(t, clear_t + 0.18, clear_t + 0.62, "in_out_cubic"))
        pop_u = progress(t, 0.06, 0.46, "spring_pop")

        # Anticipation tilt-shake just before mitosis split!
        shake_ang = 0.0
        if split_t - 0.34 <= t < split_t:
            su = (t - (split_t - 0.34)) / 0.34
            shake_ang = 11.0 * math.sin(su * math.pi * 3.0) * (1.0 - 0.25 * su)

        split_u = progress(t, split_t, split_t + 0.58, "out_back", overshoot=0.14)
        total_lbl = s.get("total_label", "总规模")
        core_lbl = s.get("core_label", "核心")
        core_badge = s.get("core_badge", "4")
        rem_lbl = s.get("remainder_label", "其余构成")

        doc_main = make_solid_document_icon(
            label=total_lbl, badge_text=badge_str,
            w=self._px(142), h=self._px(164), body_hex="#15171b", badge_hex=self.badge_hex,
            badge_scale=clamp(pop_u, 0.1, 1.15)
        )
        if tilt_u > 0.01:
            doc_show = warp_rgba_3d(doc_main, pitch_deg=54.0 * tilt_u, yaw_deg=18.0 * tilt_u, roll_deg=-26.0 * tilt_u)
        else:
            doc_show = doc_main

        gap = vw * (0.21 if not self.is_portrait else 0.26)
        main_x = lerp(wx, wx - gap, split_u)
        main_scale = lerp(1.0, 0.86 if self.is_portrait else 0.92, split_u) * secondary_breathe(t, 0.0, 0.008)
        sx, sy = squash_stretch_pop(t, 0.28, dur=0.35, amp=0.10)

        # Render split equation siblings + '=' and '+' symbols!
        if split_u > 0.02:
            doc_core = make_solid_document_icon(
                label=core_lbl, badge_text=core_badge, w=self._px(142), h=self._px(164),
                body_hex="#15171b", badge_hex=self.badge_hex
            )
            doc_rem = make_solid_document_icon(
                label=rem_lbl, badge_text="", w=self._px(142), h=self._px(164), body_hex="#15171b"
            )
            composite_rgba_on_canvas(canvas, doc_core, lerp(wx, wx, split_u), wy,
                                     scale_x=main_scale * clamp(split_u, 0.1, 1.0),
                                     scale_y=main_scale * clamp(split_u, 0.1, 1.0),
                                     angle_deg=damp_swing(t, split_t + 0.42, 0.55, 3.0), shadow_strength=0.65)
            composite_rgba_on_canvas(canvas, doc_rem, lerp(wx, wx + gap, split_u), wy,
                                     scale_x=main_scale * clamp(split_u, 0.1, 1.0),
                                     scale_y=main_scale * clamp(split_u, 0.1, 1.0),
                                     angle_deg=damp_swing(t, split_t + 0.46, 0.55, -3.0), shadow_strength=0.65)

            # Crisp '=' and '+' operator glyphs
            op_u = progress(t, split_t + 0.22, split_t + 0.52, "out_cubic")
            if op_u > 0.05:
                pil = Image.fromarray(canvas)
                d = ImageDraw.Draw(pil)
                opf = get_font(int(round(48 * self.rs * op_u)), "bold")
                oh = self._pf(34)
                draw_centered_text(d, (wx - gap * 0.5 - oh, wy - oh, wx - gap * 0.5 + oh, wy + oh), "=", opf, (28, 30, 34))
                draw_centered_text(d, (wx + gap * 0.5 - oh, wy - oh, wx + gap * 0.5 + oh, wy + oh), "+", opf, (28, 30, 34))
                canvas[:, :, :] = np.array(pil, dtype=np.uint8)

        composite_rgba_on_canvas(
            canvas, doc_show, main_x, wy,
            scale_x=pop_u * sx * main_scale, scale_y=pop_u * sy * main_scale,
            angle_deg=shake_ang, elevation=0.25 + tilt_u * 0.4, shadow_strength=0.72
        )

        default_kfs = [
            {"t": 0.0, "pan_x": 0.50, "pan_y": 0.50, "zoom": 0.96, "pitch": 2.0, "yaw": -1.0, "roll": 0.0, "dof": 0.3},
            {"t": tilt_t + 0.65, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.05, "pitch": 7.5, "yaw": -3.0, "roll": -0.6, "dof": 1.3, "ease": "in_out_cubic"},
            {"t": split_t, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.02, "pitch": 4.0, "yaw": 2.0, "roll": 0.4, "dof": 0.6, "ease": "in_out_cubic"},
            {"t": D, "pan_x": 0.50, "pan_y": 0.50, "zoom": 1.04, "pitch": 3.0, "yaw": 0.0, "roll": 0.0, "dof": 0.4, "ease": "in_out_cubic"},
        ]
        return eval_camera_with_velocity(s.get("camera_keyframes", default_kfs), t)


# ---------------------------------------------------------------------------
# Multi-Process Worker & Main Video Encoder (-an strictly 0 audio streams!)
# ---------------------------------------------------------------------------
_WORKER_RENDERERS = None
_WORKER_SEG_RANGES = None


def _init_worker(spec, out_w, out_h, base_dir):
    global _WORKER_RENDERERS, _WORKER_SEG_RANGES
    _WORKER_RENDERERS = []
    _WORKER_SEG_RANGES = []
    cur = 0.0
    for seg in spec["segments"]:
        d = float(seg["duration"])
        _WORKER_RENDERERS.append(SegmentRenderer(seg, out_w, out_h, base_dir=base_dir))
        _WORKER_SEG_RANGES.append((cur, cur + d))
        cur += d


def _render_frame_idx(args):
    f_idx, fps = args
    t = f_idx / float(fps)
    trans_dur = 0.34
    for i, (t0, t1) in enumerate(_WORKER_SEG_RANGES):
        if t < t1 or i == len(_WORKER_SEG_RANGES) - 1:
            local_t = max(0.0, min(t1 - t0, t - t0))
            frame = _WORKER_RENDERERS[i].render_frame(local_t)
            # Seamless zero-hard-cut desk slide-wipe transition into next segment!
            if i + 1 < len(_WORKER_SEG_RANGES) and (t1 - t) < trans_dur:
                u = apply_ease(1.0 - (t1 - t) / trans_dur, "in_out_quint")
                next_frame = _WORKER_RENDERERS[i + 1].render_frame(0.0)
                H, W = frame.shape[:2]
                shift = int(round(W * u))
                merged = np.empty_like(frame)
                if shift == 0:
                    return frame.tobytes()
                if shift >= W:
                    return next_frame.tobytes()
                merged[:, :W - shift] = frame[:, shift:]
                merged[:, W - shift:] = next_frame[:, :shift]
                # Soft drop-shadow seam between sliding desk boards
                seam = W - shift
                sw = min(18, seam)
                if sw > 2:
                    ramp = np.linspace(0.0, 0.24, sw, dtype=np.float32)[None, :, None]
                    merged[:, seam - sw:seam] = np.clip(
                        merged[:, seam - sw:seam].astype(np.float32) * (1.0 - ramp), 0, 255
                    ).astype(np.uint8)
                return merged.tobytes()
            return frame.tobytes()
    return _WORKER_RENDERERS[-1].render_frame(_WORKER_SEG_RANGES[-1][1] - _WORKER_SEG_RANGES[-1][0]).tobytes()


def render_video(spec_path, output_mp4, width=1920, height=1080, fps=30, workers=None):
    t_start = time.time()
    spec_abs = os.path.abspath(spec_path)
    base_dir = os.path.dirname(spec_abs)
    with open(spec_abs, "r", encoding="utf-8") as f:
        spec = json.load(f)

    total_dur = sum(float(s["duration"]) for s in spec["segments"])
    total_frames = max(1, int(round(total_dur * fps)))
    out_abs = os.path.abspath(output_mp4)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe, "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{width}x{height}", "-pix_fmt", "rgb24", "-r", str(fps),
        "-i", "-",
        "-an",  # Hard Rule: ZERO audio streams!
        "-c:v", "libx264", "-preset", "medium", "-crf", "15",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        out_abs,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)

    n_workers = workers or max(2, min(8, (os.cpu_count() or 4) - 1))
    print(f"[scene_runner] Rendering {total_frames} frames ({total_dur:.2f}s @ {fps}fps, {width}x{height}) with {n_workers} workers...")
    tasks = [(i, fps) for i in range(total_frames)]

    with ProcessPoolExecutor(max_workers=n_workers, initializer=_init_worker, initargs=(spec, width, height, base_dir)) as ex:
        for idx, raw_bytes in enumerate(ex.map(_render_frame_idx, tasks, chunksize=6)):
            proc.stdin.write(raw_bytes)
            if (idx + 1) % max(30, total_frames // 6) == 0 or idx + 1 == total_frames:
                print(f"  progress: {idx + 1}/{total_frames} ({(idx + 1) * 100.0 / total_frames:.1f}%)")

    proc.stdin.close()
    stderr_out = proc.stderr.read().decode("utf-8", errors="ignore")
    ret = proc.wait()
    if ret != 0:
        raise RuntimeError(f"FFmpeg failed (code {ret}):\n{stderr_out}")

    elapsed = time.time() - t_start
    print(f"[scene_runner] Done! Output: {out_abs} ({elapsed:.1f}s)")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: python scene_runner.py <scene_spec.json> <output.mp4> [width=1920] [height=1080] [fps=30]")
        sys.exit(1)
    sp = sys.argv[1]
    op = sys.argv[2]
    w = int(sys.argv[3]) if len(sys.argv) > 3 else 1920
    h = int(sys.argv[4]) if len(sys.argv) > 4 else 1080
    fps_arg = int(sys.argv[5]) if len(sys.argv) > 5 else 30
    render_video(sp, op, width=w, height=h, fps=fps_arg)
