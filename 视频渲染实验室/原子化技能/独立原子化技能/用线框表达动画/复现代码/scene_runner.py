"""
scene_runner.py
---------------
「用线框表达动画」v2 万物通用声明式 JSON 分镜渲染引擎。

特性：
  - 支持任意多个 Material A 主角 (`heroes`: 苹果/地球/GPU芯片/任意SVG `<path>` 发光玻璃体)
  - 支持任意多个 Material B 关联物 (`objects`: 葡萄串/水滴/卫星/火箭/雷达/服务器/云朵/齿轮/火焰/人物/任意SVG)
  - 支持轨道公转 (`orbit_speed_deg`)、任意位移轨迹 (`pos_track`)、实时自转 (`spin_speed_deg`)
  - 支持关系连线 (`connections`: 实线/虚线/弧线/trim-path/箭头/流动发光脉冲光点)
  - 原生支持 16:9 横屏（1280x720 / 1920x1080）与 9:16 竖屏（720x1280 / 1080x1920）
  - 严格遵守《原子化技能正式成片硬规则》：纯色非渐变暗底、零水印、零角标、零字幕、强制 `-an` 无音轨！
  - 8 核并行渲染直通 ffmpeg H.264 编码
"""

from concurrent.futures import ProcessPoolExecutor
import json
import math
import os
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

import cv2
import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw

from easing_and_motion import (
    apply_easing,
    clamp01,
    ease_out_cubic,
    ease_pop_in,
    ease_squash_landing,
    eval_camera_track,
    eval_scalar_track,
    eval_state_track,
    eval_window_envelope,
    is_natural_blink,
    lerp,
)
from shape_grammar import resolve_shape
from wireframe_shaders import (
    ELLIPSE_RATIO,
    Camera25D,
    apply_dual_bloom,
    build_background,
    draw_callout_box,
    draw_connection,
    draw_material_a_hero,
    draw_material_b_object,
    draw_stage_field,
    get_font,
    resolve_palette,
)


def _eval_pos_track(t: float, track: List[Dict[str, Any]]) -> Tuple[float, float]:
    if t <= float(track[0]["t"]):
        return (float(track[0]["wx"]), float(track[0]["wy"]))
    for i in range(len(track) - 1):
        k0, k1 = track[i], track[i + 1]
        t0, t1 = float(k0["t"]), float(k1["t"])
        if t <= t1:
            if t1 <= t0:
                return (float(k1["wx"]), float(k1["wy"]))
            u = (t - t0) / (t1 - t0)
            e = apply_easing(u, k1.get("ease", "in_out_cubic"))
            wx = lerp(float(k0["wx"]), float(k1["wx"]), e)
            wy = lerp(float(k0["wy"]), float(k1["wy"]), e)
            # 可选弧线飞行抬升（动画 12 原则：Arcs！）
            arc = float(k1.get("arc_lift", 0.0))
            if abs(arc) > 1e-3:
                wy -= math.sin(e * math.pi) * arc
            return (wx, wy)
    return (float(track[-1]["wx"]), float(track[-1]["wy"]))


def _eval_object_state(obj: Dict[str, Any], t: float, rx_default: float, cy_default: float, ratio: float) -> Tuple[float, float, float, Tuple[float, float], float, float]:
    """返回 (wx, wy, y_lift, (sx, sy), alpha, spin_deg)。"""
    t_in = float(obj.get("t_in", 0.0))
    t_out = obj.get("t_out", None)
    alpha, _, _ = eval_window_envelope(
        t, t_in, t_out,
        fade_in=float(obj.get("fade_in", 0.24)),
        fade_out=float(obj.get("fade_out", 0.24)),
    )
    if alpha <= 0.002:
        return (0.0, 0.0, 0.0, (1.0, 1.0), 0.0, 0.0)

    # 位置：支持 pos_track（任意飞行/滑动路径） | 固定 (wx, wy) | 椭圆轨道公转 (angle_deg + orbit_speed_deg)
    if "pos_track" in obj and obj["pos_track"]:
        tx, ty = _eval_pos_track(t, obj["pos_track"])
    elif "wx" in obj and "wy" in obj:
        tx, ty = float(obj["wx"]), float(obj["wy"])
    else:
        rx = float(obj.get("orbit_rx", rx_default))
        rf = float(obj.get("radius_frac", 1.0))
        ang_deg = float(obj.get("angle_deg", 0.0)) + float(obj.get("orbit_speed_deg", 0.0)) * max(0.0, t - t_in)
        rad = math.radians(ang_deg)
        tx = math.cos(rad) * rx * rf
        ty = cy_default + math.sin(rad) * (rx * ratio) * rf

    mode = str(obj.get("enter_mode", "drop_in"))
    md = float(obj.get("move_dur", 0.48))
    wx, wy = tx, ty
    y_lift = 0.0
    squash = (1.0, 1.0)

    if mode == "slide_out":
        u = clamp01((t - t_in) / max(md, 1e-4))
        e = ease_out_cubic(u)
        wx = lerp(float(obj.get("start_wx", tx * 0.25)), tx, e)
        wy = lerp(float(obj.get("start_wy", ty * 0.30)), ty, e)
    elif mode == "drop_in":
        dh = float(obj.get("drop_height", 68.0))
        u = clamp01((t - t_in) / max(md, 1e-4))
        if u < 1.0:
            e = 1.0 - (1.0 - u) ** 2.4
            y_lift = dh * (1.0 - e)
            st = 0.045 * (1.0 - u)
            squash = (1.0 - st * 0.6, 1.0 + st)
        else:
            squash = ease_squash_landing(clamp01((t - (t_in + md)) / 0.26), mag=0.07)
    elif mode == "pop_fade":
        u = clamp01((t - t_in) / max(md, 1e-4))
        y_lift = 14.0 * (1.0 - ease_out_cubic(u))
        sc = 0.80 + 0.20 * apply_easing(u, "out_back_soft")
        squash = (sc, sc)
    elif mode == "float_in":
        u = clamp01((t - t_in) / max(md, 1e-4))
        sc = 0.88 + 0.12 * ease_out_cubic(u)
        squash = (sc, sc)

    # 极微弱次级漂浮/呼吸
    seed = int(obj.get("seed", 1))
    float_amp = float(obj.get("float_amp", 0.0))
    if float_amp > 0:
        y_lift += math.sin(t * 2.1 + seed * 1.9) * float_amp
    breath = math.sin(t * 1.8 + seed * 1.4) * float(obj.get("breath_amp", 0.008))
    squash = (squash[0] * (1.0 - breath * 0.5), squash[1] * (1.0 + breath))

    # 自转（支持定速旋转如齿轮，或 spin_track 变速加速散热！）
    if "spin_track" in obj and obj["spin_track"]:
        spin = eval_scalar_track(t, obj["spin_track"], default=0.0)
    else:
        spin = float(obj.get("spin_deg", 0.0)) + float(obj.get("spin_speed_deg", 0.0)) * t

    return (wx, wy, y_lift, squash, alpha, spin)


def validate_scene_spec(spec: Dict[str, Any]) -> List[str]:
    issues: List[str] = []
    if float(spec.get("duration", 0)) <= 0:
        issues.append("[ERROR] duration 必须 > 0")
    bg_mode = str(spec.get("bg_mode", "solid_matte"))
    if bg_mode != "solid_matte" and spec.get("formal_clean", True):
        issues.append(f"[ERROR 硬规则] 正式成片禁止渐变背景 bg_mode={bg_mode}，必须使用 solid_matte")
    if spec.get("corner_tag") and spec.get("formal_clean", True):
        issues.append("[ERROR 硬规则] 正式成片禁止出现角标/水印/样片名 (corner_tag)")
    if spec.get("subtitles") and spec.get("formal_clean", True):
        issues.append("[ERROR 硬规则] 正式成片禁止烧录口播字幕或PPT式文字条 (subtitles)")
    if not spec.get("heroes"):
        issues.append("[ERROR] 至少需要定义 1 个 heroes 对象")
    for ob in spec.get("objects", []):
        for b in ob.get("bubbles", []):
            txt = str(b.get("text", ""))
            if len(txt) > 12:
                issues.append(f"[WARN] 物体 {ob.get('id')} 气泡 '{txt}' 超过12字，建议精简为 ≤10 字短语")
    return issues


def render_frame(
    spec: Dict[str, Any],
    t: float,
    out_w: int = 1280,
    out_h: int = 720,
    ssaa: float = 1.5,
    return_meta: bool = False,
) -> Any:
    """纯函数：渲染第 t 秒的抗锯齿 uint8 RGB 图像。"""
    iw, ih = int(round(out_w * ssaa)), int(round(out_h * ssaa))
    bg_mode = str(spec.get("bg_mode", "solid_matte"))
    bg_rgb = tuple(int(v) for v in spec.get("bg_rgb", [28, 30, 32]))
    dot_grid = bool(spec.get("bg_dot_grid", True))
    canvas = build_background(iw, ih, bg_mode=bg_mode, base_rgb=bg_rgb, show_dot_grid=dot_grid).copy()
    glow_buf = np.zeros((ih // 2, iw // 2, 3), dtype=np.float32)

    is_portrait = out_h > out_w
    cam_track = spec.get("camera_portrait", spec.get("camera", [])) if is_portrait else spec.get("camera", [])
    cam_x, cam_y, zoom = eval_camera_track(t, cam_track)
    if is_portrait and "camera_portrait" not in spec:
        zoom *= 0.66
    cam = Camera25D(iw, ih, cam_x=cam_x, cam_y=cam_y, zoom=zoom)

    stage = spec.get("stage", {"type": "ellipse", "rx": 435, "cy": 20})
    rx_def = float(stage.get("rx", 435.0))
    cy_def = float(stage.get("cy", 20.0))
    ratio_def = float(stage.get("ratio", ELLIPSE_RATIO))

    # --- L1: 多形态地面线框舞台 ---
    draw_stage_field(canvas, cam, stage)

    # 预计算 heroes 与 objects 世界位置（供连线与深度排序使用）
    heroes_cfg = spec.get("heroes", [])
    objects_cfg = spec.get("objects", [])

    hero_world_centers: Dict[str, Tuple[float, float]] = {}
    for hi, hc in enumerate(heroes_cfg):
        hid = str(hc.get("id", f"hero_{hi}"))
        if "pos_track" in hc and hc["pos_track"]:
            hx, hy = _eval_pos_track(t, hc["pos_track"])
        else:
            hx, hy = float(hc.get("wx", 0.0)), float(hc.get("wy", -45.0))
        hero_world_centers[hid] = (hx, hy)

    obj_states: List[Tuple[float, Dict[str, Any], Tuple[float, float, float, Tuple[float, float], float, float]]] = []
    obj_world_centers: Dict[str, Tuple[float, float]] = {}
    for oi, oc in enumerate(objects_cfg):
        oc_c = dict(oc)
        oc_c.setdefault("seed", oi + 1)
        st = _eval_object_state(oc_c, t, rx_def, cy_def, ratio_def)
        if st[4] > 0.002:
            obj_states.append((st[1], oc_c, st))
            if "id" in oc_c:
                obj_world_centers[str(oc_c["id"])] = (st[0], st[1] - float(oc_c.get("size_w", 80.0)) * 0.42 - st[2])

    # --- L1.5: 关系连线与发光脉冲光点（绘于地面之上、主体之下，绝不遮挡文字与主体！） ---
    def _lookup_pt(ref: Any) -> Optional[Tuple[float, float]]:
        if isinstance(ref, (list, tuple)) and len(ref) == 2:
            return (float(ref[0]), float(ref[1]))
        k = str(ref)
        if k in hero_world_centers:
            return hero_world_centers[k]
        if k in obj_world_centers:
            return obj_world_centers[k]
        return None

    default_pal = resolve_palette(spec.get("palette", "emerald"))
    for conn in spec.get("connections", []):
        ca, in_p, _ = eval_window_envelope(
            t, float(conn.get("t_in", 0.0)), conn.get("t_out"),
            fade_in=float(conn.get("fade_in", 0.18)),
            fade_out=float(conn.get("fade_out", 0.22)),
        )
        if ca <= 0.004:
            continue
        p0 = _lookup_pt(conn["from"])
        p1 = _lookup_pt(conn["to"])
        if p0 is None or p1 is None:
            continue
        pal_c = resolve_palette(conn["palette"]) if "palette" in conn else default_pal
        trim_d = float(conn.get("draw_dur", 0.45))
        tp = ease_out_cubic(clamp01((t - float(conn.get("t_in", 0.0))) / max(trim_d, 1e-4)))
        pspeed = float(conn.get("pulse_speed", 0.0))
        pphase = (t * pspeed + float(conn.get("pulse_offset", 0.0))) % 1.0 if pspeed > 0 else None
        draw_connection(
            canvas, glow_buf, cam, p0, p1,
            color_rgb=tuple(conn["color"]) if "color" in conn else pal_c["edge"],
            opacity=ca * float(conn.get("opacity", 0.72)),
            trim_progress=tp,
            arc_lift=float(conn.get("arc_lift", 0.0)),
            dashed=bool(conn.get("dashed", True)),
            pulse_phase=pphase,
            pulse_count=int(conn.get("pulse_count", 1)),
            arrow=bool(conn.get("arrow", False)),
        )

    # 深度切分：后景物体 < 主角底线 < 主角 < 前景物体
    split_wy = float(spec.get("depth_split_wy", 25.0))
    back_objs = sorted([o for o in obj_states if o[0] < split_wy], key=lambda x: x[0])
    front_objs = sorted([o for o in obj_states if o[0] >= split_wy], key=lambda x: x[0])

    anchors: Dict[str, Dict[str, float]] = {}

    def _paint_obj(oc: Dict[str, Any], st: Tuple[float, float, float, Tuple[float, float], float, float]) -> None:
        wx, wy, y_lift, squash, alpha, spin = st
        sh = resolve_shape(oc.get("shape", "clean_card"))
        expr = eval_state_track(t, oc.get("expressions", []), default=str(oc.get("expression", "none")))
        blink = is_natural_blink(t, seed=int(oc.get("seed", 1))) if expr == "neutral" else False
        lbl = str(oc.get("label", ""))
        lbl_t = float(oc.get("t_in", 0.0)) + float(oc.get("move_dur", 0.48)) + float(oc.get("label_delay", 0.18))
        lbl_a = ease_out_cubic(clamp01((t - lbl_t) / 0.24)) if lbl else 0.0
        anc = draw_material_b_object(
            canvas, cam, sh, wx, wy,
            size_w=float(oc.get("size_w", 80.0)),
            opacity=alpha,
            squash=squash,
            y_lift_world=y_lift,
            spin_deg=spin,
            expression=expr,
            blink=blink,
            label=lbl,
            label_side=str(oc.get("label_side", "auto")),
            label_opacity=lbl_a,
            show_ground_shadow=bool(oc.get("show_shadow", True)),
        )
        if "id" in oc:
            anchors[str(oc["id"])] = anc

    # --- L2: 后景关联物 ---
    for _, oc, st in back_objs:
        _paint_obj(oc, st)

    # --- L3..L7: Material A 主角们（支持单主角 / 双主角并列 / 多主角） ---
    readout_bboxes: List[Tuple[float, float, float, float]] = []
    hero_meta: Dict[str, Tuple[Dict[str, Any], float, float, float, float]] = {}

    for hi, hc in enumerate(heroes_cfg):
        hid = str(hc.get("id", f"hero_{hi}"))
        ha, _, _ = eval_window_envelope(
            t, float(hc.get("t_in", 0.0)), hc.get("t_out"),
            fade_in=float(hc.get("fade_in", 0.01)),
            fade_out=float(hc.get("fade_out", 0.25)),
        )
        if ha <= 0.002:
            continue
        sh = resolve_shape(hc.get("shape", "apple"))
        pal = resolve_palette(hc.get("palette", spec.get("palette", "emerald")))
        hx, hy = hero_world_centers[hid]
        sc_mul = eval_scalar_track(t, hc.get("scale_track", []), default=1.0)
        sw = float(hc.get("size_w", 240.0)) * sc_mul
        sh_h = float(hc["size_h"]) * sc_mul if "size_h" in hc else (sw / max(sh.aspect, 0.25))

        fmode = eval_state_track(t, hc.get("fill_mode_track", []), default=str(hc.get("fill_mode", "vertical")))
        vmin, vmax = float(hc.get("value_min", 0.0)), float(hc.get("value_max", 100.0))
        val = eval_scalar_track(t, hc.get("value_track", []), default=float(hc.get("value_default", 80.0)))
        if "level_track" in hc:
            lvl = eval_scalar_track(t, hc["level_track"], default=0.8)
        else:
            lvl = (val - vmin) / max(vmax - vmin, 1e-6)
        lvl = max(0.06, min(0.985, lvl))

        trim_p = eval_scalar_track(t, hc.get("trim_track", [{"t": 0.0, "v": 1.0}]), default=1.0)
        fill_op = eval_scalar_track(t, hc.get("fill_opacity_track", [{"t": 0.0, "v": 1.0}]), default=1.0) * ha
        hatch_op = eval_scalar_track(t, hc.get("hatch_track", [{"t": 0.0, "v": 0.24}]), default=0.24)
        cal_op = eval_scalar_track(t, hc.get("caliper_track", [{"t": 0.0, "v": 0.0}]), default=0.0) * ha
        ro_op = eval_scalar_track(t, hc.get("readout_opacity_track", [{"t": 0.0, "v": 1.0}]), default=1.0) * ha

        jx = jy = 0.0
        for jw in hc.get("jitter_windows", []):
            if float(jw["t0"]) <= t <= float(jw["t1"]):
                env = math.sin(clamp01((t - jw["t0"]) / max(jw["t1"] - jw["t0"], 1e-4)) * math.pi)
                amp = float(jw.get("amp", 2.4)) * min(1.0, env * 2.5)
                jx += math.sin(t * 49.0 + hi) * amp
                jy += math.cos(t * 63.0 + hi) * amp * 0.45

        if hc.get("hide_readout", False):
            r_text = ""
        elif hc.get("readout_text") is not None:
            r_text = str(hc["readout_text"])
        else:
            r_text = str(hc.get("value_format", "{v:.0f}%")).format(v=val)

        lbl = str(hc.get("label", ""))
        lbl_a = ease_out_cubic(clamp01((t - float(hc.get("label_t_in", 0.85))) / 0.28)) * ha if lbl else 0.0

        info = draw_material_a_hero(
            canvas, glow_buf, cam, sh, pal,
            center_wx=hx, center_wy=hy,
            size_w=sw, size_h=sh_h,
            fill_mode=fmode,
            level=lvl,
            trim_progress=trim_p,
            fill_opacity=fill_op,
            hatch_opacity=hatch_op,
            caliper_opacity=cal_op,
            readout_text=r_text,
            readout_opacity=ro_op,
            sub_label=str(hc.get("sub_label", "")),
            font_scale=float(hc.get("font_scale", 1.0)),
            slanted_25d=bool(hc.get("slanted_25d", True)),
            jitter_xy=(jx, jy),
            show_shadow=bool(hc.get("show_shadow", True)),
            label=lbl,
            label_opacity=lbl_a,
        )
        anchors[hid] = info
        hero_meta[hid] = (hc, hx, hy, sw * 0.5, sh_h * 0.5)
        if info["readout_bbox"]:
            readout_bboxes.append(info["readout_bbox"])

    # 双层加法高斯泛光
    apply_dual_bloom(canvas, glow_buf)

    # --- L8: 前景关联物 ---
    for _, oc, st in front_objs:
        _paint_obj(oc, st)

    # --- L9a: 主角微标签 (badges) ---
    callout_bboxes: List[Tuple[str, Tuple[float, float, float, float]]] = []
    for hid, (hc, hx, hy, hw, hh) in hero_meta.items():
        slanted = bool(hc.get("slanted_25d", True))
        for bg in hc.get("badges", []):
            a, in_p, out_p = eval_window_envelope(
                t, float(bg["t_in"]), bg.get("t_out"),
                fade_in=float(bg.get("fade_in", 0.20)),
                fade_out=float(bg.get("fade_out", 0.20)),
            )
            if a <= 0.005:
                continue
            pt_n = np.array([[float(bg["nx"]), float(bg["ny"])]], dtype=np.float32)
            pw = cam.hero_norm_to_world(pt_n, hx, hy, hw, hh, 0.0, slanted)[0]
            sx, sy = cam.to_screen(float(pw[0]), float(pw[1]))
            border_a = max(0.0, 1.0 - out_p * 1.45) if out_p > 0 else 1.0
            cb = draw_callout_box(
                canvas, sx, sy, str(bg["text"]),
                scale_global=cam.scale * (0.74 + 0.26 * cam.zoom),
                font_size_base=float(bg.get("font_size", 15.0)),
                opacity=a, pop_scale=ease_pop_in(in_p),
                pad_x_base=13.0, pad_y_base=7.0, tail_h_base=8.0,
                border_alpha=border_a,
            )
            callout_bboxes.append((f"badge:{bg['text']}", cb))

    # --- L9b: 物体/主角头顶尖尾属性或对话气泡 (bubbles) ---
    for item in list(objects_cfg) + list(heroes_cfg):
        iid = str(item.get("id", ""))
        if not iid or iid not in anchors:
            continue
        anc = anchors[iid]
        for bub in item.get("bubbles", []):
            a, in_p, _ = eval_window_envelope(
                t, float(bub["t_in"]), bub.get("t_out"),
                fade_in=float(bub.get("fade_in", 0.18)),
                fade_out=float(bub.get("fade_out", 0.16)),
            )
            if a <= 0.005:
                continue
            dim_a = float(bub.get("opacity", 1.0))
            if "dim_after" in bub and t >= float(bub["dim_after"]):
                dim_a = lerp(1.0, float(bub.get("dim_opacity", 0.72)), clamp01((t - float(bub["dim_after"])) / 0.25))
            gap = float(bub.get("head_gap", 14.0)) * cam.px_per_unit
            ax = anc["head_top_x"] + float(bub.get("offset_x", 0.0)) * cam.px_per_unit
            ay = anc["head_top_y"] - gap
            cb = draw_callout_box(
                canvas, ax, ay, str(bub["text"]),
                scale_global=cam.scale * (0.78 + 0.22 * min(cam.zoom, 1.45)),
                font_size_base=float(bub.get("font_size", 19.5)),
                opacity=a * dim_a, pop_scale=ease_pop_in(in_p),
                pad_x_base=16.0, pad_y_base=9.0, tail_h_base=9.5,
                clamp_margin_px=24.0,
            )
            callout_bboxes.append((f"bubble:{bub['text']}", cb))

    u8 = np.clip(canvas + 0.5, 0, 255).astype(np.uint8)
    out_img = cv2.resize(u8, (out_w, out_h), interpolation=cv2.INTER_AREA) if (iw != out_w or ih != out_h) else u8

    if return_meta:
        inv = 1.0 / ssaa
        return out_img, {
            "readout_bboxes": [[(p[0] * inv, p[1] * inv) for p in poly] for poly in readout_bboxes],
            "callout_bboxes": [(k, tuple(v * inv for v in b)) for k, b in callout_bboxes],
        }
    return out_img


_WCTX: Dict[str, Any] = {}


def _init_worker(spec: Dict[str, Any], w: int, h: int, fps: int, ssaa: float) -> None:
    _WCTX.update({"spec": spec, "w": w, "h": h, "fps": float(fps), "ssaa": ssaa})


def _worker_frame(fidx: int) -> bytes:
    return render_frame(_WCTX["spec"], fidx / _WCTX["fps"], _WCTX["w"], _WCTX["h"], _WCTX["ssaa"]).tobytes()


def render_video(
    spec: Dict[str, Any],
    output_mp4: str,
    width: int = 1280,
    height: int = 720,
    fps: int = 30,
    ssaa: float = 1.5,
    crf: int = 17,
    workers: Optional[int] = None,
) -> Dict[str, Any]:
    issues = validate_scene_spec(spec)
    errs = [x for x in issues if x.startswith("[ERROR")]
    for it in issues:
        print(it)
    if errs:
        raise ValueError("分镜未通过正式成片硬规则预检:\n" + "\n".join(errs))

    os.makedirs(os.path.dirname(os.path.abspath(output_mp4)), exist_ok=True)
    dur = float(spec["duration"])
    total_frames = int(round(dur * fps))
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    if workers is None:
        workers = min(8, max(1, (os.cpu_count() or 2) // 2))

    # 强制 -an：绝不写入任何未授权音轨（严格遵守《原子化技能正式成片硬规则》）
    cmd = [
        ffmpeg_exe, "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-s", f"{width}x{height}", "-pix_fmt", "rgb24", "-r", str(fps),
        "-i", "-",
        "-an",
        "-c:v", "libx264", "-preset", "medium", "-crf", str(crf),
        "-pix_fmt", "yuv420p", "-movflags", "+faststart",
        output_mp4,
    ]
    t0 = time.time()
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    if workers <= 1 or total_frames < 24:
        for fi in range(total_frames):
            proc.stdin.write(render_frame(spec, fi / float(fps), width, height, ssaa).tobytes())
    else:
        batch = workers * 4
        with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker, initargs=(spec, width, height, fps, ssaa)) as ex:
            for start in range(0, total_frames, batch):
                for raw in ex.map(_worker_frame, range(start, min(total_frames, start + batch))):
                    proc.stdin.write(raw)
    proc.stdin.close()
    err_txt = proc.stderr.read().decode("utf-8", errors="ignore") if proc.stderr else ""
    ret = proc.wait()
    dt = time.time() - t0
    if ret != 0:
        raise RuntimeError(f"ffmpeg 失败 (code={ret}):\n{err_txt[-600:]}")
    kb = os.path.getsize(output_mp4) / 1024.0
    print(f"[OK] {os.path.basename(output_mp4)} | {width}x{height}@{fps}fps | {total_frames}f ({dur:.1f}s) | {kb:.0f} KB | {dt:.1f}s (无音轨/无水印/非渐变)")
    return {"file": output_mp4, "width": width, "height": height, "fps": fps, "frames": total_frames, "duration": dur, "size_kb": round(kb, 1), "elapsed_s": round(dt, 2)}


def make_contact_sheet(
    video_path: str,
    out_jpg: str,
    title: str,
    subtitle: str,
    times: List[float],
    cols: int = 5,
    tile_w: int = 384,
    tile_h: int = 216,
    accent_rgb: Tuple[int, int, int] = (82, 238, 170),
    tags: Optional[List[str]] = None,
) -> str:
    cap = cv2.VideoCapture(video_path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    times = times[:30]
    rows = (len(times) + cols - 1) // cols
    pad, lh, hh = 6, 25, 68
    W = pad + cols * (tile_w + pad)
    H = hh + rows * (tile_h + lh + pad) + pad
    sheet = Image.new("RGB", (W, H), (14, 16, 18))
    dr = ImageDraw.Draw(sheet)
    ft, fs, fl = get_font(23, "bold"), get_font(15, "reg"), get_font(13, "reg")
    dr.text((14, 10), title, fill=accent_rgb, font=ft)
    dr.text((14, 41), subtitle, fill=(212, 218, 224), font=fs)
    for i, ts in enumerate(times):
        r, c = divmod(i, cols)
        x, y = pad + c * (tile_w + pad), hh + r * (tile_h + lh + pad)
        fi = max(0, min(total - 1, int(round(ts * fps))))
        cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
        ok, bgr = cap.read()
        if ok:
            im = Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)).resize((tile_w, tile_h), Image.Resampling.LANCZOS)
            sheet.paste(im, (x, y))
        dr.rectangle([x, y + tile_h, x + tile_w, y + tile_h + lh], fill=(24, 27, 30))
        extra = f" | {tags[i]}" if (tags and i < len(tags)) else ""
        dr.text((x + 6, y + tile_h + 4), f"#{i+1:02d} t={ts:05.2f}s{extra}", fill=(198, 206, 214), font=fl)
    cap.release()
    sheet.save(out_jpg, quality=92)
    return out_jpg


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("用法: python scene_runner.py <spec.json> <output.mp4> [width] [height] [fps] [ssaa]")
        sys.exit(1)
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        sp = json.load(f)
    w = int(sys.argv[3]) if len(sys.argv) > 3 else 1280
    h = int(sys.argv[4]) if len(sys.argv) > 4 else 720
    fps = int(sys.argv[5]) if len(sys.argv) > 5 else 30
    ssaa = float(sys.argv[6]) if len(sys.argv) > 6 else 1.5
    render_video(sp, sys.argv[2], w, h, fps, ssaa)
