"""
scene_runner.py — v3 「网页文稿论文报纸演示」声明式 JSON 驱动视频渲染引擎
v3 质感升级：
  - 建筑绘图桌构成背景（细方格 + '+' 十字准星 + 竖排巨型低透明装饰大字）
  - 左侧再生斑点灰牛皮 S 型书签（01/02/03）+ 旋转 90° 复古编号印章表
  - 高饱和度皇家钴蓝夹页衬纸（可配色）+ 真实 Alpha 镂空装订圆孔透色与孔壁内影
  - 影棚顶置柔光箱聚焦打光 + 自然光学镜头暗角（Spotlight + Vignette）
  - 严格垂直居中荧光笔高亮 & 彻底去除假口播人圆形头像动画
  - 第一优先级真实照片/AI生成图 `image_path` 嵌入（支持相对 scene_spec.json 路径）
  - 磨砂玻璃半透明 3D 浮空 K 线绿转红急跌卡（`u10e_kline` 同款！）
  - 独立全屏聚焦 `spotlight_webpage` 演法（用于 `github_readme` 等无档案夹网页！）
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

from doc_effects import (
    HIGHLIGHT_COLORS,
    apply_camera_3d,
    apply_highlights_on_doc,
    apply_studio_spotlight,
    apply_tilt_shift_dof,
    composite_card_3d,
    composite_glass_kline_card,
    draw_folder_spine,
    make_drafting_desk_stage,
    render_page_curl,
    render_split_verdict_card,
)
from doc_layouts import get_font, paste_editorial_photo, render_document, text_width
from easing_and_motion import clamp, damp_swing, eval_camera_track, lerp, progress


def apply_camera_view(img_rgb, cam_or_zoom=1.0, cx=0.5, cy=0.5, out_w=1280, out_h=720, motion_blur=0.0):
    if isinstance(cam_or_zoom, dict):
        c = cam_or_zoom
        return apply_camera_3d(
            img_rgb, out_w, out_h,
            zoom=c.get("zoom", 1.0), cx=c.get("cx", 0.5), cy=c.get("cy", 0.5),
            pitch_deg=c.get("pitch", 0.0), yaw_deg=c.get("yaw", 0.0), roll_deg=c.get("roll", 0.0),
            dof_sigma=c.get("dof", 0.0), focus_y=c.get("focus_y", 0.50),
            motion_blur=c.get("blur", 0.0),
        )
    return apply_camera_3d(img_rgb, out_w, out_h, zoom=cam_or_zoom, cx=cx, cy=cy, motion_blur=motion_blur)


def _resolve_punch_holes(seg):
    """Return original punch hole pattern: 'double' (default original 2-hole), 'triple', 'single', or 'none'."""
    if not seg.get("binder_hole", True):
        return None
    style = seg.get("hole_style", "double")
    if style == "none":
        return None
    if style == "single":
        return [(0.044, 0.232, 16)]
    if style == "triple":
        return [(0.042, 0.145, 13), (0.042, 0.345, 13), (0.042, 0.545, 13)]
    # Default original crisp 2-hole archival ledger punch (distinct from source single hole!)
    return [(0.042, 0.185, 14), (0.042, 0.430, 14)]


class SegmentContext:
    def __init__(self, seg, W, H, base_dir=None):
        self.seg = seg
        self.W = W
        self.H = H
        self.base_dir = base_dir
        self.is_portrait = (H > W)
        self.kind = seg.get("kind", "folder_doc")
        self.docs = []
        wm = seg.get("desk_watermark", "ARCHIVE")

        if self.kind in ("folder_doc", "folder_page_curl"):
            self.stage_base = make_drafting_desk_stage(
                W, H, color_hex=seg.get("stage_bg", "#e6e5e2"), watermark_text=wm, dark_mode=False, seed=17
            )
        elif self.kind == "spotlight_webpage":
            self.stage_base = make_drafting_desk_stage(
                W, H, color_hex=seg.get("stage_bg", "#e8e8e6"), watermark_text="", dark_mode=False, seed=19
            )
        elif self.kind == "tilted_scroll_dof":
            self.stage_base = make_drafting_desk_stage(
                W, H, color_hex=seg.get("stage_bg", "#c6c5c2"), watermark_text=wm, dark_mode=False, seed=25
            )
        elif self.kind == "finance_bokeh_kline":
            self.stage_base = make_drafting_desk_stage(
                W, H, color_hex=seg.get("stage_bg", "#dfddd8"), watermark_text=wm, dark_mode=False, seed=31
            )
        else:
            self.stage_base = make_drafting_desk_stage(
                W, H, color_hex=seg.get("stage_bg", "#14161a"), watermark_text=wm, dark_mode=True, seed=37
            )

        if self.kind == "folder_doc":
            dw = 960 if self.is_portrait else 1080
            dh = 1480 if self.is_portrait else 1360
            self.docs.append(render_document(seg["doc"], width=dw, height=dh, base_dir=base_dir))

        elif self.kind == "spotlight_webpage":
            dw = 960 if self.is_portrait else 1220
            dh = 1360 if self.is_portrait else 760
            self.docs.append(render_document(seg["doc"], width=dw, height=dh, base_dir=base_dir))

        elif self.kind == "folder_page_curl":
            dw = 960 if self.is_portrait else 1080
            dh = 1400 if self.is_portrait else 1280
            for d in seg.get("docs", []):
                self.docs.append(render_document(d, width=dw, height=dh, base_dir=base_dir))

        elif self.kind == "tilted_scroll_dof":
            dw = 920 if self.is_portrait else 1060
            dh = seg["doc"].get("canvas_height", 1900)
            self.docs.append(render_document(seg["doc"], width=dw, height=dh, base_dir=base_dir))

        elif self.kind == "doubt_to_verdict":
            self.docs.append(render_document(seg["doubt_doc"], width=1040, height=1180, base_dir=base_dir))

        elif self.kind == "finance_bokeh_kline":
            self.docs.append(render_document(seg["doc"], width=1080, height=1320, base_dir=base_dir))

        elif self.kind == "evidence_wall":
            for c in seg.get("cards", []):
                self.docs.append(render_document(c, width=c.get("w", 460), height=c.get("h", 440), base_dir=base_dir))

        elif self.kind == "fan_cards_alert":
            for c in seg.get("cards", []):
                self.docs.append(render_document(c, width=480, height=430, base_dir=base_dir))
            self.alert_doc = render_document(seg["alert_card"], width=620, height=430, base_dir=base_dir)

    def render(self, lt):
        W, H = self.W, self.H
        seg = self.seg
        dur = seg["duration"]

        # ------------------------------------------------------------------
        # 1. FOLDER_DOC (U01 / U02 / U04 — Speckled Kraft Tabs + Royal Cobalt Liner + Real Cutout Hole!)
        # ------------------------------------------------------------------
        if self.kind == "folder_doc":
            base_doc, anchors = self.docs[0]
            doc_hl = apply_highlights_on_doc(base_doc, anchors, seg.get("highlights", []), lt)
            doc_arr = np.array(doc_hl)

            stage = self.stage_base.copy()
            slide_dur = seg.get("slide_in_duration", 0.90)
            p_slide = progress(lt, 0.0, slide_dur, "out_cubic") if slide_dur > 0 else 1.0
            swing = damp_swing(lt, 0.15, duration=1.05, amp=1.6) if slide_dur > 0 else 0.0

            folder_left = int(W * (0.14 if self.is_portrait else 0.165))
            avail_w = int(W * (0.78 if self.is_portrait else 0.715))
            slide_dx = int(lerp(-W * 0.72, 0.0, p_slide))
            fx = folder_left + slide_dx
            right_edge = fx + avail_w

            # Draw ORIGINAL recycled speckled warm-stone kraft tabs + angled specialty accent liner!
            liner_col = seg.get("liner_color", "forest")
            stage = draw_folder_spine(
                stage, fx, int(H * (0.075 if seg.get("tab_style") == "ribbon_top" else 0.03)), int(H * 0.99),
                tabs=tuple(seg.get("tabs", ["D1", "D2"])),
                active_tab=seg.get("active_tab", 0),
                liner_color=liner_col,
                right_edge_x=right_edge,
                tab_style=seg.get("tab_style", "chamfer_ledger"),
                tab_labels=seg.get("tab_labels"),
            )

            doc_scale = avail_w / float(doc_arr.shape[1])
            cx = fx + int(doc_arr.shape[1] * doc_scale * 0.50)
            top_frac = 0.078 if seg.get("tab_style") == "ribbon_top" else 0.036
            cy = int(H * top_frac + doc_arr.shape[0] * doc_scale * 0.50)
            scroll_y = 0.0
            for sk in seg.get("scroll", []):
                scroll_y += sk.get("dy", 0.0) * progress(lt, sk["t0"], sk["t1"], sk.get("ease", "in_out_cubic"))
            cy -= int(scroll_y * H)

            # REAL alpha-cutout archival binder holes showing the high-saturation liner right through!
            holes = _resolve_punch_holes(seg)
            stage = composite_card_3d(
                stage, doc_arr, (cx, cy), scale=doc_scale, angle_deg=swing,
                shadow_alpha=0.26, shadow_offset=(8, 12), shadow_blur=20,
                punch_hole_frac=holes,
            )
            cam = eval_camera_track(seg.get("camera", []), lt)
            # Soften horizontal yaw slightly on portrait to avoid tight left/right crop
            if self.is_portrait:
                cam["yaw"] *= 0.55
                cam["pitch"] *= 0.72
            framed = apply_camera_view(stage, cam, out_w=W, out_h=H)
            return apply_studio_spotlight(framed, cx_frac=0.48, cy_frac=0.42, strength=0.23, center_boost=1.03, dir_shade=0.05)

        # ------------------------------------------------------------------
        # 2. SPOTLIGHT_WEBPAGE (U10d GitHub README — Flat Establish -> 3D Oblique Orbital Sweep!)
        # ------------------------------------------------------------------
        if self.kind == "spotlight_webpage":
            base_doc, anchors = self.docs[0]
            doc_hl = apply_highlights_on_doc(base_doc, anchors, seg.get("highlights", []), lt)
            doc_arr = np.array(doc_hl)
            stage = self.stage_base.copy()
            p_in = progress(lt, 0.0, 0.50, "out_cubic")
            sc = (W * (0.98 if self.is_portrait else 0.94)) / float(doc_arr.shape[1])
            cy = int(H * 0.52 + (1.0 - p_in) * 36)
            stage = composite_card_3d(
                stage, doc_arr, (W * 0.50, cy), scale=sc,
                angle_deg=0.0, pitch_deg=0.0, shadow_alpha=0.16,
            )
            # Default cinematic 2D -> 3D oblique reading camera if caller didn't override!
            default_kfs = [
                {"t": 0.0, "zoom": 0.97, "cx": 0.50, "cy": 0.50, "pitch": 0.0, "yaw": -2.0, "roll": -0.8, "dof": 0.8},
                {"t": dur * 0.30, "zoom": 1.00, "cx": 0.50, "cy": 0.48, "pitch": 3.0, "yaw": 0.0, "roll": 0.0, "dof": 1.0},
                {"t": dur * 0.68, "zoom": 1.18, "cx": 0.50, "cy": 0.44, "pitch": 17.0, "yaw": -10.5, "roll": -2.8, "dof": 3.4, "ease": "in_out_cubic"},
                {"t": dur, "zoom": 1.12, "cx": 0.50, "cy": 0.48, "pitch": 14.0, "yaw": 7.5, "roll": 1.6, "dof": 3.0, "ease": "in_out_cubic"},
            ]
            cam = eval_camera_track(seg.get("camera") or default_kfs, lt)
            if self.is_portrait:
                cam["yaw"] *= 0.45
                cam["pitch"] *= 0.65
            framed = apply_camera_view(stage, cam, out_w=W, out_h=H)
            return apply_studio_spotlight(framed, cx_frac=0.50, cy_frac=0.46, strength=0.27, center_boost=1.03, dir_shade=0.04)

        # ------------------------------------------------------------------
        # 3. FOLDER_PAGE_CURL (U03 — Multi-Article 3D Diagonal Peel + Oblique 3D Desk Orbit!)
        # ------------------------------------------------------------------
        if self.kind == "folder_page_curl":
            stage = self.stage_base.copy()
            folder_left = int(W * (0.12 if self.is_portrait else 0.155))
            avail_w = int(W * (0.80 if self.is_portrait else 0.715))
            stage = draw_folder_spine(
                stage, folder_left, int(H * 0.03), int(H * 0.99),
                tabs=tuple(seg.get("tabs", ["R1", "R2"])),
                active_tab=seg.get("active_tab", 0),
                liner_color=seg.get("liner_color", None),
                right_edge_x=folder_left + avail_w + 36,
                tab_style=seg.get("tab_style", "chamfer_ledger"),
                tab_labels=seg.get("tab_labels", ["快讯", "深度"]),
            )
            turns = seg.get("page_turns", [])
            n_docs = len(self.docs)
            active_idx, next_idx, curl_p = 0, 0, 0.0
            for ti, turn in enumerate(turns):
                if lt >= turn["t0"]:
                    if lt < turn["t1"]:
                        active_idx = ti
                        next_idx = min(n_docs - 1, ti + 1)
                        curl_p = progress(lt, turn["t0"], turn["t1"], "in_out_cubic")
                        break
                    else:
                        active_idx = min(n_docs - 1, ti + 1)
                        next_idx = active_idx

            def render_doc_layer(idx):
                im, anc = self.docs[idx]
                hls = seg.get("doc_highlights", {}).get(str(idx), [])
                return np.array(apply_highlights_on_doc(im, anc, hls, lt))

            tilts = [1.8, -2.4, 2.0, -1.7]
            holes = _resolve_punch_holes(seg)

            if curl_p > 0.001 and next_idx != active_idx:
                prev_arr = render_doc_layer(active_idx)
                next_arr = render_doc_layer(next_idx)
                if next_arr.shape != prev_arr.shape:
                    next_arr = cv2.resize(next_arr, (prev_arr.shape[1], prev_arr.shape[0]))
                curled = render_page_curl(prev_arr, next_arr, curl_p)
                ang = lerp(tilts[active_idx % len(tilts)], tilts[next_idx % len(tilts)], curl_p)
                sc = avail_w / float(curled.shape[1])
                cx = folder_left + int(curled.shape[1] * sc * 0.50)
                cy = int(H * 0.09 + curled.shape[0] * sc * 0.50)
                stage = composite_card_3d(stage, prev_arr, (cx + 18, cy - 22), scale=sc * 0.98, angle_deg=tilts[active_idx % len(tilts)], shadow_alpha=0.22)
                stage = composite_card_3d(stage, curled, (cx, cy), scale=sc, angle_deg=ang, shadow_alpha=0.30, shadow_offset=(12, 14), punch_hole_frac=holes)
            else:
                cur_arr = render_doc_layer(active_idx)
                sc = avail_w / float(cur_arr.shape[1])
                cx = folder_left + int(cur_arr.shape[1] * sc * 0.50)
                cy = int(H * (0.06 if active_idx == 0 else 0.11) + cur_arr.shape[0] * sc * 0.50)
                if active_idx > 0:
                    prev_arr = render_doc_layer(active_idx - 1)
                    stage = composite_card_3d(stage, prev_arr, (cx + 28, cy - 36), scale=sc * 0.99, angle_deg=tilts[(active_idx - 1) % len(tilts)], shadow_alpha=0.22)
                stage = composite_card_3d(stage, cur_arr, (cx, cy), scale=sc, angle_deg=tilts[active_idx % len(tilts)], shadow_alpha=0.30, shadow_offset=(12, 14), punch_hole_frac=holes)

            cam = eval_camera_track(seg.get("camera", []), lt)
            if self.is_portrait:
                cam["yaw"] *= 0.50
                cam["pitch"] *= 0.65
            framed = apply_camera_view(stage, cam, out_w=W, out_h=H)
            return apply_studio_spotlight(framed, cx_frac=0.47, cy_frac=0.44, strength=0.23, center_boost=1.02, dir_shade=0.05)

        # ------------------------------------------------------------------
        # 4. TILTED_SCROLL_DOF (U06 Grid Paper & U07a Warm Cotton — ZERO fake talking-head avatar!)
        # ------------------------------------------------------------------
        if self.kind == "tilted_scroll_dof":
            base_doc, anchors = self.docs[0]
            doc_hl = apply_highlights_on_doc(base_doc, anchors, seg.get("highlights", []), lt)
            doc_arr = np.array(doc_hl)

            stage = self.stage_base.copy()
            y_start = seg.get("scroll_start_px", 150)
            y_end = seg.get("scroll_end_px", max(600, doc_arr.shape[0] - 580))
            intro_t = seg.get("fast_intro_duration", 0.95)
            y_mid = seg.get("scroll_intro_target_px", 360)
            if lt < intro_t:
                doc_focus_y = lerp(y_start, y_mid, progress(lt, 0.0, intro_t, "out_cubic"))
            else:
                doc_focus_y = lerp(y_mid, y_end, progress(lt, intro_t, dur, "linear"))

            tilt = seg.get("tilt_deg", 7.0 if self.is_portrait else 11.5)
            pitch = seg.get("pitch_deg", 5.5 if self.is_portrait else 8.5)
            doc_scale = (W * (0.98 if self.is_portrait else 0.92)) / float(doc_arr.shape[1])

            dy_local = (doc_arr.shape[0] * 0.5 - doc_focus_y) * doc_scale
            rad = math.radians(tilt)
            cx = W * 0.50 - math.sin(rad) * dy_local
            cy = H * 0.50 + math.cos(rad) * dy_local

            stage = composite_card_3d(
                stage, doc_arr, (cx, cy), scale=doc_scale,
                angle_deg=tilt, pitch_deg=pitch, yaw_deg=-3.5,
                shadow_alpha=0.30, shadow_offset=(14, 18), shadow_blur=28
            )
            stage = apply_tilt_shift_dof(stage, focus_y_frac=0.50, sharp_band=0.34, max_sigma=4.4)
            # Dramatic focused studio desk spotlight (bright center band, soft shadowed corners like u06_tilt / u07a_warm!)
            return apply_studio_spotlight(stage, cx_frac=0.50, cy_frac=0.47, strength=0.30, center_boost=1.04, dir_shade=0.06)

        # ------------------------------------------------------------------
        # 5. DARK_PORTAL_COUNTER (U07b — Real macro chip photography inside dual cards + $1M rolling counter!)
        # ------------------------------------------------------------------
        if self.kind == "dark_portal_counter":
            stage = self.stage_base.copy()
            img = Image.fromarray(stage)
            draw = ImageDraw.Draw(img)
            t_switch = seg.get("switch_t", dur * 0.38)
            if lt < t_switch:
                nav_h = int(H * 0.13)
                draw.rectangle([0, 0, W, nav_h], fill=(8, 22, 38))
                draw.text((int(W * 0.07), int(nav_h * 0.34)), seg.get("org_name", "GLOBAL RESEARCH INSTITUTE"), font=get_font("serif_bold", 23), fill=(216, 226, 238))
                ban_y0, ban_y1 = nav_h, int(H * 0.54)
                draw.rectangle([0, ban_y0, W, ban_y1], fill=(222, 134, 34))
                draw.rectangle([0, ban_y1, W, H], fill=(244, 243, 238))
                f_en = get_font("serif_bold", 44 if not self.is_portrait else 34)
                f_zh = get_font("sans_bold", 34 if not self.is_portrait else 28)
                draw.text((int(W * 0.08), int(ban_y0 + (ban_y1 - ban_y0) * 0.32)), seg.get("banner_en", ""), font=f_en, fill=(18, 22, 28))
                p_zh = progress(lt, 0.42, 1.22, "out_cubic")
                zh_txt = seg.get("banner_zh", "")
                if p_zh > 0.01 and zh_txt:
                    zw = text_width(draw, zh_txt, f_zh) + 18
                    strip = Image.new("RGB", (zw, 48), (222, 134, 34))
                    sd = ImageDraw.Draw(strip)
                    bb = sd.textbbox((0, 0), zh_txt, font=f_zh)
                    sd.text((2 - bb[0], (48 - (bb[3] - bb[1])) // 2 - bb[1]), zh_txt, font=f_zh, fill=(18, 22, 28))
                    img.paste(strip.crop((0, 0, max(1, int(zw * p_zh)), 48)), (int(W * 0.08), int(ban_y0 + (ban_y1 - ban_y0) * 0.56)))
                draw.text((int(W * 0.08), ban_y1 + 36), seg.get("banner_desc", ""), font=get_font("serif_reg", 21), fill=(74, 80, 90))
                p_ban = progress(lt, 0.0, t_switch, "in_out_cubic")
                out = apply_camera_3d(
                    np.array(img), W, H,
                    zoom=lerp(1.02, 1.16, p_ban), cx=0.46, cy=0.42,
                    pitch_deg=lerp(4.0, 15.0, p_ban) * (0.65 if self.is_portrait else 1.0),
                    yaw_deg=lerp(-8.0, 4.0, p_ban) * (0.45 if self.is_portrait else 1.0),
                    roll_deg=lerp(-1.5, 0.8, p_ban),
                    dof_sigma=lerp(0.5, 2.2, p_ban),
                )
                return apply_studio_spotlight(out, cx_frac=0.45, cy_frac=0.42, strength=0.21, center_boost=1.02)
            else:
                lt2 = lt - t_switch
                p_cnt = progress(lt2, 0.30, max(0.8, dur - t_switch - 0.50), "out_cubic")
                if not self.is_portrait:
                    cw, ch = int(W * 0.235), int(H * 0.64)
                    c1x, c2x = int(W * 0.065), int(W * 0.325)
                    cy0 = int(H * 0.18)
                else:
                    cw, ch = int(W * 0.42), int(H * 0.44)
                    c1x, c2x = int(W * 0.06), int(W * 0.52)
                    cy0 = int(H * 0.10)

                # Left dimmed peer card
                draw.rounded_rectangle([c1x, cy0, c1x + cw, cy0 + ch], radius=8, fill=(142, 146, 154))
                draw.text((c1x + 18, cy0 + 22), seg.get("left_card_title", "Memory Wall Opt"), font=get_font("serif_bold", 19), fill=(42, 46, 52))
                draw.text((c1x + 18, cy0 + 54), "Active benchmark · Open", font=get_font("sans_reg", 14), fill=(68, 72, 78))
                if seg.get("card_image_path"):
                    paste_editorial_photo(img, (c1x + 18, cy0 + int(ch * 0.42), c1x + cw - 18, cy0 + ch - 20), seg["card_image_path"], self.base_dir, radius=4, shadow=False)
                    # Dim left photo slightly so right card pops!
                    ov = Image.new("RGBA", img.size, (0, 0, 0, 0))
                    ImageDraw.Draw(ov).rectangle([c1x + 18, cy0 + int(ch * 0.42), c1x + cw - 18, cy0 + ch - 20], fill=(120, 124, 130, 118))
                    img = Image.alpha_composite(img.convert("RGBA"), ov).convert("RGB")
                    draw = ImageDraw.Draw(img)

                # Right spotlight card (Crisp White + Centered Mint Header + Centered Black/Green Chinese Tag + Real Macro Photo!)
                draw.rounded_rectangle([c2x, cy0, c2x + cw, cy0 + ch], radius=8, fill=(250, 250, 248), outline=(22, 238, 148), width=3)
                rh_title = seg.get("right_card_en", "FP4 Precision Audit")
                draw.rectangle([c2x + 14, cy0 + 16, c2x + cw - 14, cy0 + 54], fill=HIGHLIGHT_COLORS["mint"])
                frh = get_font("serif_bold", 19)
                rb = draw.textbbox((0, 0), rh_title, font=frh)
                draw.text((c2x + 22 - rb[0], cy0 + 16 + (38 - (rb[3] - rb[1])) // 2 - rb[1]), rh_title, font=frh, fill=(14, 18, 22))
                zh_card = seg.get("right_card_zh", "低精度算子核心验证")
                draw.rectangle([c2x + 14, cy0 + 58, c2x + cw - 14, cy0 + 96], fill=(16, 18, 22))
                fzc = get_font("sans_bold", 20)
                zb = draw.textbbox((0, 0), zh_card, font=fzc)
                draw.text((c2x + 22 - zb[0], cy0 + 58 + (38 - (zb[3] - zb[1])) // 2 - zb[1]), zh_card, font=fzc, fill=(24, 242, 154))
                draw.text((c2x + 18, cy0 + 114), "Reproducible kernel suite · v4.2", font=get_font("mono", 12), fill=(92, 98, 108))
                if seg.get("card_image_path"):
                    paste_editorial_photo(img, (c2x + 18, cy0 + int(ch * 0.42), c2x + cw - 18, cy0 + ch - 20), seg["card_image_path"], self.base_dir, radius=4, border_col=(40, 48, 56), shadow=False)
                    draw = ImageDraw.Draw(img)

                cur_val = int(round(lerp(seg.get("counter_start", 84500), seg.get("counter_target", 1000000), p_cnt)))
                cnt_str = f"{seg.get('counter_prefix', '$')}{cur_val:,}{seg.get('counter_suffix', '')}"
                f_cnt = get_font("sans_bold", 68 if not self.is_portrait else 74)
                if not self.is_portrait:
                    nx, ny = int(W * 0.61), int(H * 0.40)
                else:
                    nx, ny = (W - text_width(draw, cnt_str, f_cnt)) // 2, int(H * 0.68)
                draw.text((nx, ny), cnt_str, font=f_cnt, fill=(248, 250, 252))
                if seg.get("counter_caption"):
                    draw.text((nx, ny + 86), seg["counter_caption"], font=get_font("sans_reg", 21), fill=(142, 154, 168))
                p_orb = progress(lt2, 0.0, max(0.5, dur - t_switch), "in_out_cubic")
                out_c = apply_camera_3d(
                    np.array(img), W, H,
                    zoom=lerp(0.98, 1.07, p_orb), cx=0.50, cy=0.50,
                    pitch_deg=lerp(11.0, 5.0, p_orb) * (0.60 if self.is_portrait else 1.0),
                    yaw_deg=lerp(-9.0, 5.0, p_orb) * (0.40 if self.is_portrait else 1.0),
                    roll_deg=lerp(-1.4, 0.6, p_orb),
                )
                return apply_studio_spotlight(out_c, cx_frac=0.52, cy_frac=0.48, strength=0.22, center_boost=1.03)

        # ------------------------------------------------------------------
        # 6. DOUBT_TO_VERDICT (U09 — Flat -> 3D Oblique Doubt Dive -> 3D Low-Angle Verdict Push!)
        # ------------------------------------------------------------------
        if self.kind == "doubt_to_verdict":
            t_rev = seg.get("reversal_t", dur * 0.48)
            if lt < t_rev:
                base_d, anc_d = self.docs[0]
                d_hl = apply_highlights_on_doc(base_d, anc_d, seg.get("doubt_highlights", []), lt)
                d_arr = np.array(d_hl)
                stage = self.stage_base.copy()
                sc = (W * (0.94 if self.is_portrait else 0.86)) / float(d_arr.shape[1])
                p_d = progress(lt, 0.0, t_rev, "in_out_cubic")
                cy_top = int(H * 0.07 + d_arr.shape[0] * sc * 0.50)
                stage = composite_card_3d(
                    stage, d_arr, (W * 0.5, cy_top), scale=sc * lerp(1.0, 1.15, p_d),
                    angle_deg=lerp(-0.5, -4.2, p_d),
                    pitch_deg=lerp(4.0, 19.0, p_d) * (0.65 if self.is_portrait else 1.0),
                    yaw_deg=lerp(2.0, -12.0, p_d) * (0.45 if self.is_portrait else 1.0),
                    shadow_alpha=0.42,
                )
                stage = apply_tilt_shift_dof(stage, focus_y_frac=0.38, sharp_band=0.36, max_sigma=lerp(0.0, 3.4, p_d))
                return apply_studio_spotlight(stage, cx_frac=0.48, cy_frac=0.38, strength=0.26, center_boost=1.04)
            else:
                lt2 = lt - t_rev
                v_arr = render_split_verdict_card(seg.get("verdict_spec", {}), progress(lt2, 0.14, 1.02, "out_cubic"))
                stage = self.stage_base.copy()
                p_v = progress(lt2, 0.0, max(0.5, dur - t_rev), "out_cubic")
                z_push = lerp(0.86, 1.16, p_v)
                base_sc = (W * (0.92 if self.is_portrait else 0.72)) / float(v_arr.shape[1])
                stage = composite_card_3d(
                    stage, v_arr, (W * 0.50, H * 0.52), scale=base_sc * z_push,
                    angle_deg=lerp(-5.2, -2.0, p_v),
                    pitch_deg=lerp(15.0, 7.5, p_v) * (0.70 if self.is_portrait else 1.0),
                    yaw_deg=lerp(11.0, -3.5, p_v) * (0.45 if self.is_portrait else 1.0),
                    shadow_alpha=0.50, shadow_offset=(16, 22), shadow_blur=34, radius=14
                )
                return apply_studio_spotlight(stage, cx_frac=0.50, cy_frac=0.50, strength=0.25, center_boost=1.03)

        # ------------------------------------------------------------------
        # 7. FINANCE_BOKEH_KLINE (U10e — 3D Oblique Earnings Read -> Bokeh + Floating 3D Glass K-Line!)
        # ------------------------------------------------------------------
        if self.kind == "finance_bokeh_kline":
            base_f, anc_f = self.docs[0]
            f_hl = apply_highlights_on_doc(base_f, anc_f, seg.get("highlights", []), lt)
            f_arr = np.array(f_hl)

            stage = self.stage_base.copy()
            sc = (W * (0.96 if self.is_portrait else 0.90)) / float(f_arr.shape[1])
            pop_t = seg.get("kline_pop_t", dur * 0.45)
            scroll_p = progress(lt, 0.0, pop_t, "in_out_cubic")
            base_top_cy = H * 0.06 + f_arr.shape[0] * sc * 0.50
            cy = lerp(base_top_cy, base_top_cy - H * 0.09, scroll_p)
            stage = composite_card_3d(
                stage, f_arr, (W * 0.50, cy), scale=sc * lerp(1.00, 1.08, scroll_p),
                angle_deg=lerp(-1.5, -5.2, scroll_p) if not self.is_portrait else -2.0,
                pitch_deg=lerp(4.0, 16.5, scroll_p) * (0.65 if self.is_portrait else 1.0),
                yaw_deg=lerp(-3.0, -10.5, scroll_p) * (0.45 if self.is_portrait else 1.0),
                shadow_alpha=0.24
            )
            if lt < pop_t:
                stage = apply_tilt_shift_dof(stage, focus_y_frac=0.38, sharp_band=0.40, max_sigma=lerp(0.4, 2.8, scroll_p))
            if lt >= pop_t:
                sigma = lerp(0.0, 6.2, progress(lt, pop_t, pop_t + 0.42, "out_cubic"))
                if sigma > 0.5:
                    k = max(3, int(sigma * 3.5) | 1)
                    stage = cv2.GaussianBlur(stage, (k, k), sigma)
                p_pop = progress(lt, pop_t, pop_t + 0.56, "overshoot", overshoot=0.11)
                p_orbit = progress(lt, pop_t, dur, "in_out_cubic")
                p_draw = progress(lt, pop_t + 0.22, dur - 0.95, "in_out_cubic")
                p_tag = progress(lt, dur - 1.05, dur - 0.50, "out_cubic")
                k_base_sc = (W * (0.90 if self.is_portrait else 0.65)) / 780.0
                stage = composite_glass_kline_card(
                    stage, seg.get("kline_spec", {}), p_pop, p_draw, p_tag,
                    center_xy=(W * 0.50, H * 0.50), base_scale=k_base_sc * lerp(0.98, 1.04, p_orbit),
                    angle_deg=lerp(-4.8, -1.8, p_orbit),
                    pitch_deg=lerp(13.0, 6.5, p_orbit),
                    yaw_deg=lerp(-10.0, 4.5, p_orbit),
                )
            return apply_studio_spotlight(stage, cx_frac=0.50, cy_frac=0.48, strength=0.23, center_boost=1.02)

        # ------------------------------------------------------------------
        # 8. EVIDENCE_WALL (U11 — Staggered Social Cards + Real Photo + Centered Quote Bars!)
        # ------------------------------------------------------------------
        if self.kind == "evidence_wall":
            stage = self.stage_base.copy()
            cards_cfg = seg.get("cards", [])
            slots = (
                [(0.27, 0.52, -1.2), (0.68, 0.33, 1.4), (0.68, 0.74, -0.8)]
                if not self.is_portrait
                else [(0.50, 0.24, -1.0), (0.50, 0.54, 1.2), (0.50, 0.82, -0.8)]
            )
            for idx, (c_img, _) in enumerate(self.docs):
                cfg = cards_cfg[idx]
                t_in = cfg.get("t_in", idx * 1.0)
                p_in = progress(lt, t_in, t_in + 0.60, "overshoot", overshoot=0.09)
                if p_in <= 0.001:
                    continue
                sx, sy, ang = slots[idx % len(slots)]
                tx, ty = W * sx, H * sy
                cur_y = lerp(H + 260, ty, p_in)
                card_sc = (W * (0.54 if self.is_portrait else 0.34)) / float(c_img.size[0])
                stage = composite_card_3d(
                    stage, np.array(c_img), (tx, cur_y), scale=card_sc,
                    angle_deg=ang, shadow_alpha=0.44, shadow_offset=(10, 14), shadow_blur=26, radius=16
                )
                q_txt = cfg.get("quote_bar")
                if q_txt:
                    p_q = progress(lt, t_in + 0.30, t_in + 0.78, "out_cubic")
                    if p_q > 0.01:
                        img_s = Image.fromarray(stage)
                        d_s = ImageDraw.Draw(img_s)
                        f_q = get_font("sans_bold", 24 if not self.is_portrait else 22)
                        is_green = cfg.get("quote_style") == "green_tag"
                        bg_c = (14, 28, 20) if is_green else (12, 14, 16)
                        fg_c = (28, 242, 154) if is_green else (255, 255, 255)
                        qw = text_width(d_s, q_txt, f_q) + 30
                        qh = 46
                        qx = int(clamp(tx - qw * 0.5 + cfg.get("quote_dx", 0), 22, W - qw - 22))
                        qy = int(clamp(ty + cfg.get("quote_dy", -26), 22, H - qh - 22))
                        strip = Image.new("RGB", (qw, qh), bg_c)
                        sd = ImageDraw.Draw(strip)
                        bb = sd.textbbox((0, 0), q_txt, font=f_q)
                        sd.text((15 - bb[0], int(round((qh - (bb[3] - bb[1])) * 0.5 - bb[1]))), q_txt, font=f_q, fill=fg_c)
                        img_s.paste(strip.crop((0, 0, max(1, int(round(qw * p_q))), qh)), (qx, qy))
                        stage = np.array(img_s)
            p_w = progress(lt, 0.0, dur, "in_out_cubic")
            stage = apply_camera_3d(
                stage, W, H,
                zoom=lerp(0.98, 1.07, p_w), cx=0.50, cy=0.50,
                pitch_deg=lerp(9.0, 3.5, p_w) * (0.55 if self.is_portrait else 1.0),
                yaw_deg=lerp(-7.0, 5.0, p_w) * (0.40 if self.is_portrait else 1.0),
                roll_deg=lerp(-1.2, 0.7, p_w),
            )
            return apply_studio_spotlight(stage, cx_frac=0.50, cy_frac=0.48, strength=0.22, center_boost=1.03)

        # ------------------------------------------------------------------
        # 9. FAN_CARDS_ALERT (U12)
        # ------------------------------------------------------------------
        if self.kind == "fan_cards_alert":
            stage = self.stage_base.copy()
            t_focus = seg.get("alert_focus_t", dur * 0.52)
            n = len(self.docs)
            for i, (c_img, c_anc) in enumerate(self.docs):
                p_in = progress(lt, i * 0.15, i * 0.15 + 0.52, "out_cubic")
                if p_in <= 0.001:
                    continue
                hls = seg.get("cards", [])[i].get("highlights", [])
                c_hl = apply_highlights_on_doc(c_img, c_anc, hls, lt)
                frac = (i / max(1, n - 1)) - 0.5 if n > 1 else 0.0
                if not self.is_portrait:
                    tx, ty = W * (0.50 + frac * 0.56), H * (0.52 + abs(frac) * 0.08)
                else:
                    tx, ty = W * (0.50 + frac * 0.28), H * (0.48 + frac * 0.34)
                sc = (W * (0.58 if self.is_portrait else 0.34)) / float(c_img.size[0])
                stage = composite_card_3d(
                    stage, np.array(c_hl), (tx, lerp(-240, ty, p_in)), scale=sc,
                    angle_deg=lerp(frac * 28.0 + 18.0, frac * 14.0, p_in),
                    shadow_alpha=0.42, shadow_offset=(10, 14), shadow_blur=24, radius=16
                )
            if lt >= t_focus:
                p_al = progress(lt, t_focus, t_focus + 0.50, "overshoot", overshoot=0.09)
                sigma = lerp(0.0, 6.5, clamp(p_al, 0.0, 1.0))
                if sigma > 0.5:
                    k = max(3, int(sigma * 3.5) | 1)
                    stage = cv2.GaussianBlur(stage, (k, k), sigma)
                al_img, _ = self.alert_doc
                al_sc = (W * (0.86 if self.is_portrait else 0.56)) / float(al_img.size[0])
                stage = composite_card_3d(
                    stage, np.array(al_img), (W * 0.50, H * 0.50),
                    scale=max(0.05, al_sc * p_al), angle_deg=-1.8,
                    shadow_alpha=0.50, shadow_offset=(14, 22), shadow_blur=36, radius=18
                )
            return apply_studio_spotlight(stage, cx_frac=0.50, cy_frac=0.50, strength=0.22, center_boost=1.03)

        return self.stage_base.copy()


_WORKER_CTX = None


def _init_worker(spec, W, H, base_dir):
    global _WORKER_CTX
    _WORKER_CTX = [SegmentContext(seg, W, H, base_dir=base_dir) for seg in spec["segments"]]


def _render_frame_task(args):
    frame_idx, seg_idx, local_t = args
    return frame_idx, _WORKER_CTX[seg_idx].render(local_t).tobytes()


def render_scene(spec_path, out_mp4, width=1280, height=720, fps=30):
    t_start = time.time()
    abs_spec = os.path.abspath(spec_path)
    base_dir = os.path.dirname(abs_spec)
    with open(abs_spec, "r", encoding="utf-8") as f:
        spec = json.load(f)

    width = int(width) & ~1
    height = int(height) & ~1
    fps = int(fps or spec.get("fps", 30))

    tasks = []
    cur_frame = 0
    for seg_idx, seg in enumerate(spec["segments"]):
        n_frames = max(1, int(round(seg["duration"] * fps)))
        for k in range(n_frames):
            tasks.append((cur_frame, seg_idx, k / float(fps)))
            cur_frame += 1

    total_frames = len(tasks)
    os.makedirs(os.path.dirname(os.path.abspath(out_mp4)), exist_ok=True)
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()

    cmd = [
        ffmpeg_exe, "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{width}x{height}", "-pix_fmt", "rgb24",
        "-r", str(fps), "-i", "-",
        "-an",
        "-c:v", "libx264", "-preset", "medium", "-crf", "16",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        out_mp4,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    n_workers = min(max(2, (os.cpu_count() or 4) - 1), 8)
    print(f"[scene_runner v3] Rendering {total_frames} frames ({total_frames/fps:.2f}s) @ {width}x{height}@{fps}fps ({n_workers} workers)...")

    chunk_size = max(n_workers * 4, 24)
    with ProcessPoolExecutor(max_workers=n_workers, initializer=_init_worker, initargs=(spec, width, height, base_dir)) as ex:
        for start in range(0, total_frames, chunk_size):
            batch = tasks[start:start + chunk_size]
            results = list(ex.map(_render_frame_task, batch))
            results.sort(key=lambda r: r[0])
            for _, raw_bytes in results:
                proc.stdin.write(raw_bytes)

    proc.stdin.close()
    stderr_out = proc.stderr.read().decode("utf-8", errors="replace")
    ret = proc.wait()
    if ret != 0:
        raise RuntimeError(f"ffmpeg failed (code {ret}):\n{stderr_out}")
    print(f"[scene_runner v3] Done! {out_mp4} ({os.path.getsize(out_mp4)/1024/1024:.2f} MB) in {time.time()-t_start:.1f}s")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: python scene_runner.py <scene_spec.json> <output.mp4> [width] [height] [fps]")
        sys.exit(1)
    render_scene(
        sys.argv[1], sys.argv[2],
        int(sys.argv[3]) if len(sys.argv) > 3 else 1280,
        int(sys.argv[4]) if len(sys.argv) > 4 else 720,
        int(sys.argv[5]) if len(sys.argv) > 5 else 30,
    )
