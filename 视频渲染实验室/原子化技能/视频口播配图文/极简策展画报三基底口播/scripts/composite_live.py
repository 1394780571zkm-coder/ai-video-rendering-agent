# -*- coding: utf-8 -*-
"""GPU 12-Principles Continuous Speaker-Morphing & Optical Refraction Compositor (v3.0).

Core capabilities:
  1. ZERO-STRETCH 4-aspect cover-crop (16:9, 4:3, 3:4, 9:16) centered on speaker face/body!
  2. TRUE continuous silky morphing across all speaker states along curved quadratic Bezier Arcs
     with Anticipation, Slow-In/Slow-Out (quintInOut), Squash & Stretch, and Overlapping Radius Lag!
  3. 3-layer depth sandwich (live_bg -> behind_person_ui -> cast shadow -> RVM_person -> front_hud)
     + REAL GPU optical pixel/lens frosted-glass refraction (mask G > 0.84)!
  4. RVM transparent foreground cutout speaker with crisp anti-aliased bold Pure-White sticker outline!
  5. Real-time blurred+darkened ambient video showcase backdrop (embeddedMedia)!
  6. 100% original speaker color protection (ZERO LUT / desaturation / tinting on speaker!).
"""
import argparse
import json
import math
import os
import subprocess
import time
import cv2
import numpy as np
import torch
import torch.nn.functional as F


def find_ffmpeg():
    for cand in (
        str(__import__("pathlib").Path(__import__("os").environ.get("PORTABLE_EXECUTABLE_DIR",".")) / '自媒体口播神器/tools/ffmpeg/bin/ffmpeg.exe'),
        r"D:\ffmpeg\ffmpeg.exe",
    ):
        if os.path.exists(cand):
            return cand
    return "ffmpeg"


def hex_to_rgb01(hex_str, default=(0.32, 0.90, 0.41)):
    if not hex_str or not isinstance(hex_str, str):
        return default
    s = hex_str.strip().lstrip("#")
    if len(s) == 6:
        try:
            return (int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0)
        except ValueError:
            pass
    return default


def clamp01(x):
    return 0.0 if x <= 0.0 else (1.0 if x >= 1.0 else float(x))


def lerp(a, b, t):
    return a + (b - a) * t


def ease_in_out_quint(t):
    x = clamp01(t)
    return 16.0 * (x ** 5) if x < 0.5 else 1.0 - ((-2.0 * x + 2.0) ** 5) / 2.0


def ease_in_out_cubic(t):
    x = clamp01(t)
    return 4.0 * (x ** 3) if x < 0.5 else 1.0 - ((-2.0 * x + 2.0) ** 3) / 2.0


def anticipation_ease(t, ant_frac=0.11, dip_amp=0.032):
    x = clamp01(t)
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    if x < ant_frac:
        return -math.sin((x / ant_frac) * math.pi) * dip_amp
    return ease_in_out_quint((x - ant_frac) / (1.0 - ant_frac))


def lagged_ease(raw_p, lag=0.07):
    if raw_p <= 0.0:
        return 0.0
    if raw_p >= 1.0:
        return 1.0
    return ease_in_out_quint(clamp01((raw_p - lag) / (1.0 - lag)))


def bezier_arc(x0, y0, x1, y1, p, bend=0.16):
    t = clamp01(p)
    dx, dy = x1 - x0, y1 - y0
    dist = math.hypot(dx, dy)
    if dist < 1e-4:
        return lerp(x0, x1, p), lerp(y0, y1, p)
    nx, ny = -dy / dist, dx / dist
    if ny > 0:
        nx, ny = -nx, -ny
    lift = min(dist * bend, 160.0)
    cx = (x0 + x1) * 0.5 + nx * lift
    cy = (y0 + y1) * 0.5 + ny * lift
    omt = 1.0 - t
    return (
        omt * omt * x0 + 2.0 * omt * t * cx + t * t * x1,
        omt * omt * y0 + 2.0 * omt * t * cy + t * t * y1,
    )


def squash_stretch(vx, vy, max_amp=0.036):
    speed = math.hypot(vx, vy)
    if speed < 0.001:
        return 1.0, 1.0
    s = min(max_amp, speed * 0.032)
    hdom = (abs(vx) - abs(vy)) / (abs(vx) + abs(vy) + 1e-5)
    sx = 1.0 + hdom * s
    return sx, 1.0 / sx


# ---- Exact mirror of layout.mjs + speaker_morph.mjs ----
def classify_aspect(W, H):
    r = W / max(1.0, float(H))
    if r >= 1.52:
        return "wide", False
    if r >= 1.12:
        return "classic", False
    if r >= 0.68:
        return "editorial_portrait", True
    return "tall_vertical", True


def resolve_speaker_pose(seg, W, H):
    cls, is_port = classify_aspect(W, H)
    u = min(W, H) / 1080.0
    pad_x = round(W * (0.055 if is_port else 0.042))
    pad_y = round(H * (0.058 if cls == "tall_vertical" else 0.052))
    mode = (seg or {}).get("mode") or "fullscreen_live"
    dock = (seg or {}).get("dock") or (seg or {}).get("corner") or ("bc" if is_port else "br")

    base = {
        "mode": mode, "cx": W * 0.5, "cy": H * 0.5, "w": float(W), "h": float(H),
        "radius": 0.0, "cropZoom": 1.0, "panX": 0.0, "panY": 0.0,
        "bgBlend": 0.0, "cutoutMix": 0.0, "outlinePx": 0.0,
        "shadowAlpha": 0.0, "borderAlpha": 0.0, "opacity": 1.0, "behindMode": 0.0,
    }
    if mode == "fullscreen_live":
        return base
    if mode == "fullscreen_behind":
        return {**base, "behindMode": 1.0}
    if mode == "live_pan_shift":
        shift_to = seg.get("shiftTo") or ("bottom" if is_port else "right")
        amt = float(seg.get("shiftAmount") if seg.get("shiftAmount") is not None else (0.14 if is_port else 0.18))
        return {
            **base,
            "behindMode": 0.0 if seg.get("behind") is False else 1.0,
            "cropZoom": 1.12,
            "panX": amt if shift_to == "right" else (-amt if shift_to == "left" else 0.0),
            "panY": amt if shift_to == "bottom" else (-amt if shift_to == "top" else 0.0),
        }
    if mode in ("stage_takeover", "hidden"):
        r = 74.0 * u
        cx = (pad_x + r) if "l" in dock else (W * 0.5 if "c" in dock else (W - pad_x - r))
        return {**base, "cx": cx, "cy": H + r * 0.6, "w": r * 2, "h": r * 2, "radius": r, "bgBlend": 1.0, "opacity": 0.0}
    if mode == "hero_card":
        wf = 0.78 if cls == "tall_vertical" else (0.72 if cls == "editorial_portrait" else (0.48 if cls == "classic" else 0.40))
        hf = 0.54 if cls == "tall_vertical" else (0.58 if cls == "editorial_portrait" else 0.74)
        w = W * float(seg.get("widthRatio") or wf)
        h = H * float(seg.get("heightRatio") or hf)
        return {**base, "cx": W * 0.5, "cy": H * (0.48 if is_port else 0.50), "w": w, "h": h,
                "radius": 26.0 * u, "bgBlend": 1.0, "shadowAlpha": 0.42, "borderAlpha": 0.85}
    if mode in ("split_left", "split_right"):
        if is_port:
            w = W * float(seg.get("widthRatio") or 0.54)
            h = H * float(seg.get("heightRatio") or 0.30)
            return {**base, "cx": W * 0.5, "cy": H - pad_y - h * 0.5, "w": w, "h": h,
                    "radius": 24.0 * u, "bgBlend": 1.0, "shadowAlpha": 0.45, "borderAlpha": 0.9}
        w = W * float(seg.get("widthRatio") or (0.38 if cls == "classic" else 0.35))
        h = H * float(seg.get("heightRatio") or 0.82)
        cx = (pad_x + w * 0.5) if mode == "split_left" else (W - pad_x - w * 0.5)
        return {**base, "cx": cx, "cy": H * 0.5, "w": w, "h": h,
                "radius": 24.0 * u, "bgBlend": 1.0, "shadowAlpha": 0.46, "borderAlpha": 0.9}
    if mode == "bottom_dock":
        density = float(seg.get("contentDensity", 0.65))
        compact = clamp01((density - 0.30) / 0.55)
        if is_port:
            hf = (0.34 if cls == "tall_vertical" else 0.38) - compact * 0.14
            wf = (0.52 if cls == "tall_vertical" else 0.44) - compact * 0.18
            w = W * float(seg.get("widthRatio") or wf)
            h = H * float(seg.get("heightRatio") or hf)
            cx = (pad_x + w * 0.5) if dock == "bl" else ((W - pad_x - w * 0.5) if dock == "br" else W * 0.5)
            return {**base, "cx": cx, "cy": H - pad_y - h * 0.5, "w": w, "h": h,
                    "radius": 22.0 * u, "bgBlend": 1.0, "shadowAlpha": 0.42, "borderAlpha": 0.85}
        h = H * float(seg.get("heightRatio") or (0.34 - compact * 0.10))
        w = h * (1.05 if cls == "classic" else 1.15)
        cx = (pad_x + w * 0.5) if "l" in dock else (W * 0.5 if "c" in dock else (W - pad_x - w * 0.5))
        return {**base, "cx": cx, "cy": H - pad_y - h * 0.5, "w": w, "h": h,
                "radius": 20.0 * u, "bgBlend": 1.0, "shadowAlpha": 0.44, "borderAlpha": 0.88}
    if mode == "rect_pip":
        wf = 0.34 if is_port else (0.25 if cls == "classic" else 0.225)
        w = W * float(seg.get("widthRatio") or wf)
        h = w * (0.78 if is_port else 0.60)
        cx = (pad_x + w * 0.5) if "l" in dock else (W * 0.5 if "c" in dock else (W - pad_x - w * 0.5))
        cy = (pad_y + h * 0.5) if "t" in dock else (H - pad_y - h * 0.5)
        return {**base, "cx": cx, "cy": cy, "w": w, "h": h,
                "radius": 16.0 * u, "bgBlend": 1.0, "shadowAlpha": 0.48, "borderAlpha": 1.0}
    if mode == "cutout_outlined":
        hf = float(seg.get("scale") or (0.28 if cls == "tall_vertical" else (0.32 if cls == "editorial_portrait" else 0.46)))
        h = H * hf
        w = h * 0.86
        cx = (pad_x + w * 0.44) if "l" in dock else (W * 0.5 if "c" in dock else (W - pad_x - w * 0.44))
        return {**base, "cx": cx, "cy": H - h * 0.49, "w": w, "h": h, "radius": 0.0,
                "bgBlend": 1.0, "cutoutMix": 1.0, "outlinePx": float(seg.get("outlinePx") or 7.5) * u,
                "shadowAlpha": 0.50, "borderAlpha": 0.0}

    # circle_pip
    rf = float(seg.get("radiusRatio") or (0.115 if cls == "tall_vertical" else (0.112 if cls == "editorial_portrait" else 0.105)))
    r = min(W, H) * rf
    cx = (pad_x + r) if "l" in dock else (W * 0.5 if "c" in dock else (W - pad_x - r))
    cy = (pad_y + r) if "t" in dock else (H - pad_y - r)
    return {**base, "cx": cx, "cy": cy, "w": r * 2, "h": r * 2, "radius": r,
            "bgBlend": 1.0, "shadowAlpha": 0.48, "borderAlpha": 1.0}


def eval_speaker_state(track, t, W, H):
    if not track:
        return {**resolve_speaker_pose({"mode": "fullscreen_live"}, W, H), "sx": 1.0, "sy": 1.0, "activeSeg": {"mode": "fullscreen_live"}}
    idx = 0
    for i, seg in enumerate(track):
        if t >= float(seg.get("start", 0.0)):
            idx = i
    cur = track[idx]
    prev = track[idx - 1] if idx > 0 else None
    pose_b = resolve_speaker_pose(cur, W, H)
    morph_dur = float(cur.get("morphSec", 0.78))
    local_t = t - float(cur.get("start", 0.0))
    float_y = math.sin(t * 1.85 + idx * 0.9) * 2.4 * (min(W, H) / 1080.0)

    if not prev or local_t >= morph_dur or morph_dur <= 0.01:
        is_win = pose_b["bgBlend"] > 0.5 and pose_b["opacity"] > 0.05 and pose_b["cutoutMix"] < 0.5
        return {**pose_b, "cy": pose_b["cy"] + (float_y if is_win else 0.0), "sx": 1.0, "sy": 1.0, "activeSeg": cur}

    pose_a = resolve_speaker_pose(prev, W, H)
    raw_p = clamp01(local_t / morph_dur)
    p_pos = clamp01(anticipation_ease(raw_p, 0.11, 0.032))
    p_size = ease_in_out_quint(raw_p)
    p_bg = ease_in_out_cubic(raw_p)
    p_lag = lagged_ease(raw_p, 0.07)

    bend = 0.06 if (pose_a["mode"] == "fullscreen_live" or pose_b["mode"] == "fullscreen_live") else 0.18
    ax, ay = bezier_arc(pose_a["cx"], pose_a["cy"], pose_b["cx"], pose_b["cy"], p_pos, bend)

    dt = 0.02
    p_next = clamp01(anticipation_ease(clamp01((local_t + dt) / morph_dur), 0.11, 0.032))
    nx, ny = bezier_arc(pose_a["cx"], pose_a["cy"], pose_b["cx"], pose_b["cy"], p_next, bend)
    vx, vy = (nx - ax) / (W * dt), (ny - ay) / (H * dt)
    sx, sy = squash_stretch(vx, vy, 0.036) if (pose_a["bgBlend"] > 0.4 and pose_b["bgBlend"] > 0.4) else (1.0, 1.0)

    settle = (1.0 + math.sin(clamp01((raw_p - 0.72) / 0.28) * math.pi) * 0.025) if pose_b["mode"] in ("circle_pip", "rect_pip", "cutout_outlined") else 1.0

    return {
        "mode": pose_a["mode"] if raw_p < 0.5 else pose_b["mode"],
        "cx": ax, "cy": ay,
        "w": lerp(pose_a["w"], pose_b["w"], p_size) * settle,
        "h": lerp(pose_a["h"], pose_b["h"], p_size) * settle,
        "radius": lerp(pose_a["radius"], pose_b["radius"], p_lag),
        "cropZoom": lerp(pose_a["cropZoom"], pose_b["cropZoom"], p_size),
        "panX": lerp(pose_a["panX"], pose_b["panX"], p_pos),
        "panY": lerp(pose_a["panY"], pose_b["panY"], p_pos),
        "bgBlend": lerp(pose_a["bgBlend"], pose_b["bgBlend"], p_bg),
        "cutoutMix": lerp(pose_a["cutoutMix"], pose_b["cutoutMix"], p_size),
        "outlinePx": lerp(pose_a["outlinePx"], pose_b["outlinePx"], p_lag),
        "shadowAlpha": lerp(pose_a["shadowAlpha"], pose_b["shadowAlpha"], p_lag),
        "borderAlpha": lerp(pose_a["borderAlpha"], pose_b["borderAlpha"], p_lag),
        "opacity": lerp(pose_a["opacity"], pose_b["opacity"], p_size),
        "behindMode": lerp(pose_a["behindMode"], pose_b["behindMode"], p_size),
        "sx": sx, "sy": sy,
        "activeSeg": cur,
    }


# ---- GPU Image Processing Primitives ----
def make_gaussian_kernel1d(sigma, radius, device):
    x = torch.arange(-radius, radius + 1, dtype=torch.float32, device=device)
    k = torch.exp(-0.5 * (x / sigma) ** 2)
    return k / k.sum()


def separable_blur(tensor, k1d):
    c = tensor.shape[1]
    pad = k1d.shape[0] // 2
    kh = k1d.view(1, 1, 1, -1).repeat(c, 1, 1, 1)
    kv = k1d.view(1, 1, -1, 1).repeat(c, 1, 1, 1)
    out = F.conv2d(F.pad(tensor, (pad, pad, 0, 0), mode="replicate"), kh, groups=c)
    return F.conv2d(F.pad(out, (0, 0, pad, pad), mode="replicate"), kv, groups=c)


def build_rounded_rect_sdf(H, W, cx, cy, half_w, half_h, radius, device):
    yy = torch.arange(H, dtype=torch.float32, device=device).view(H, 1)
    xx = torch.arange(W, dtype=torch.float32, device=device).view(1, W)
    r = min(radius, max(1.0, half_w), max(1.0, half_h))
    dx = (xx - cx).abs() - max(0.5, half_w - r)
    dy = (yy - cy).abs() - max(0.5, half_h - r)
    outside = torch.sqrt(torch.clamp(dx, min=0.0) ** 2 + torch.clamp(dy, min=0.0) ** 2)
    inside = torch.clamp(torch.maximum(dx, dy), max=0.0)
    return outside + inside - r


def cover_crop_to_box(src_t, dst_w, dst_h, focus_x, focus_y, zoom=1.0, pan_x=0.0, pan_y=0.0):
    """ZERO-STRETCH cover-crop from native source [1,C,sH,sW] to exact [1,C,dst_h,dst_w] centered on speaker face."""
    _, C, sH, sW = src_t.shape
    src_asp = sW / float(sH)
    dst_asp = dst_w / max(1.0, float(dst_h))
    if dst_asp < src_asp:
        # Target is narrower/taller (e.g. 16:9 source -> 9:16 or square): match height, crop width around speaker
        crop_h = sH / max(1.0, zoom)
        crop_w = crop_h * dst_asp
    else:
        crop_w = sW / max(1.0, zoom)
        crop_h = crop_w / dst_asp
    crop_w = min(float(sW), max(8.0, crop_w))
    crop_h = min(float(sH), max(8.0, crop_h))

    # pan_x > 0 shifts speaker to the RIGHT -> camera looks slightly LEFT
    cx = focus_x * sW - pan_x * sW * 0.55
    cy = focus_y * sH - pan_y * sH * 0.45
    x0 = max(0.0, min(sW - crop_w, cx - crop_w * 0.5))
    y0 = max(0.0, min(sH - crop_h, cy - crop_h * 0.5))
    ix0, iy0 = int(round(x0)), int(round(y0))
    ix1, iy1 = max(ix0 + 2, min(sW, int(round(x0 + crop_w)))), max(iy0 + 2, min(sH, int(round(y0 + crop_h))))
    patch = src_t[:, :, iy0:iy1, ix0:ix1]
    return F.interpolate(patch, size=(max(4, int(round(dst_h))), max(4, int(round(dst_w)))), mode="bilinear", align_corners=False)


def place_tensor_in_canvas(patch, W, H, cx, cy):
    _, C, dh, dw = patch.shape
    canvas = torch.zeros((1, C, H, W), dtype=patch.dtype, device=patch.device)
    ox = int(round(cx - dw * 0.5))
    oy = int(round(cy - dh * 0.5))
    cx0, cy0 = max(0, ox), max(0, oy)
    cx1, cy1 = min(W, ox + dw), min(H, oy + dh)
    if cx1 > cx0 and cy1 > cy0:
        canvas[:, :, cy0:cy1, cx0:cx1] = patch[:, :, (cy0 - oy):(cy1 - oy), (cx0 - ox):(cx1 - ox)]
    return canvas


def apply_pixel_optical_refraction(bg_rgb, refract_mask, k_glass, u):
    """Real GPU optical lens distortion + subtle frosted pixel-cell refraction behind glass HUD (V1D [3])."""
    if float(refract_mask.max()) < 0.05:
        return bg_rgb
    _, C, H, W = bg_rgb.shape
    # Build pixel-stepped + gentle sinusoidal ripple UV distortion grid
    cell = max(6, int(round(10 * u)))
    yy = torch.linspace(-1.0, 1.0, H, device=bg_rgb.device).view(H, 1).expand(H, W)
    xx = torch.linspace(-1.0, 1.0, W, device=bg_rgb.device).view(1, W).expand(H, W)
    # Subtle glass lens refraction + micro ribbed-glass refraction offset
    dx = torch.sin(xx * (W / (cell * 1.8))) * (0.0055 * u) + (xx * 0.012)
    dy = torch.cos(yy * (H / (cell * 2.2))) * (0.0045 * u) + (yy * 0.010)
    grid = torch.stack([(xx + dx).clamp(-1.0, 1.0), (yy + dy).clamp(-1.0, 1.0)], dim=-1).unsqueeze(0)
    warped = F.grid_sample(bg_rgb, grid, mode="bilinear", padding_mode="border", align_corners=False)
    qH, qW = max(64, H // 3), max(64, W // 3)
    frosted = F.interpolate(separable_blur(F.interpolate(warped, size=(qH, qW), mode="bilinear", align_corners=False), k_glass),
                            size=(H, W), mode="bilinear", align_corners=False)
    # Subtle cool glass highlight tint without destroying natural colors
    glass_view = (frosted * 0.88 + 0.04).clamp(0.0, 1.0)
    m = refract_mask.clamp(0.0, 1.0)
    return bg_rgb * (1.0 - m) + glass_view * m


def composite_live(source_video, alpha_video, vfx_pack_video, plan_json, output_mp4, keep_source_audio=False, start_seconds=0.0):
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    with open(plan_json, "r", encoding="utf-8") as f:
        plan = json.load(f)

    sp_track = plan.get("speakerTrack", [])
    pb = plan.get("personBounds") or {}
    sp_cx, sp_cy = pb.get("speakerCentroid", [0.5, 0.52])
    face_box = pb.get("faceProtectedZone", [0.34, 0.08, 0.66, 0.50])
    sp_bbox = pb.get("speakerBBox", [0.20, 0.04, 0.80, 0.99])
    face_cx = (face_box[0] + face_box[2]) * 0.5
    face_cy = face_box[1] + (face_box[3] - face_box[1]) * 0.62

    pal_borders = {
        "obsidian_volt": "#52E568",
        "warm_paper_studio": "#FFFFFF",
        "clean_tech_light": "#1E222B",
        "midnight_cobalt_amber": "#38BDF8",
        "espresso_lime_coral": "#A3E635",
        "editorial_blueprint_light": "#235CE8",
        "obsidian_telemetry_red": "#D93829",
        "gallery_porcelain": "#FFFFFF",
        "obsidian_studio": "#FFFFFF",
        "museum_crimson": "#F5EFE6",
    }
    def_border_hex = pal_borders.get(plan.get("palette"), "#FFFFFF")

    cap_src = cv2.VideoCapture(source_video)
    cap_alp = cv2.VideoCapture(alpha_video)
    cap_ui = cv2.VideoCapture(vfx_pack_video)

    W = int(plan.get("width") or 1920)
    H = int(plan.get("height") or 1080)
    fps = float(plan.get("fps") or 30.0)
    src_fps = float(cap_src.get(cv2.CAP_PROP_FPS) or fps)
    alp_fps = float(cap_alp.get(cv2.CAP_PROP_FPS) or src_fps)

    # Optional embedded showcase video clips (with real-time blurred+darkened ambient video backdrop!)
    embed_caps = []
    for em in (plan.get("embeddedMedia") or []):
        vp = em.get("videoPath")
        if vp and os.path.exists(vp):
            ecap = cv2.VideoCapture(vp)
            clip_start = float(em.get("clipStartSec") or 0.0)
            if clip_start > 0.0:
                efps = float(ecap.get(cv2.CAP_PROP_FPS) or fps)
                ecap.set(cv2.CAP_PROP_POS_FRAMES, int(round(clip_start * efps)))
            embed_caps.append((em, ecap))

    n_ui = int(cap_ui.get(cv2.CAP_PROP_FRAME_COUNT))
    total_frames = max(1, n_ui)
    u = min(W, H) / 1080.0
    print(f"[composite_live v3] {W}x{H} @ {fps:.2f}fps, {total_frames}f, states={len(sp_track)} on {device}", flush=True)

    k_glass = make_gaussian_kernel1d(sigma=5.0, radius=11, device=device)
    k_ambient = make_gaussian_kernel1d(sigma=9.5, radius=19, device=device)
    k_bloom = make_gaussian_kernel1d(sigma=4.6, radius=10, device=device)
    k_shadow = make_gaussian_kernel1d(sigma=6.2, radius=13, device=device)

    os.makedirs(os.path.dirname(os.path.abspath(output_mp4)), exist_ok=True)
    ffmpeg = find_ffmpeg()
    raw_mp4 = output_mp4 if not keep_source_audio else (output_mp4 + ".silent_tmp.mp4")

    ff_cmd = [
        ffmpeg, "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", f"{fps:.6f}", "-i", "pipe:0",
        "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", raw_mp4,
    ]
    proc = subprocess.Popen(ff_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    qH, qW = max(64, H // 3), max(64, W // 3)
    src_n = max(1, int(cap_src.get(cv2.CAP_PROP_FRAME_COUNT)))
    alp_n = max(1, int(cap_alp.get(cv2.CAP_PROP_FRAME_COUNT)))
    # Frame-step ratio if source is 60fps and output is 30fps!
    src_step = src_fps / fps
    alp_step = alp_fps / fps
    start_src_idx = int(round(start_seconds * src_fps))
    if start_src_idx > 0:
        cap_src.set(cv2.CAP_PROP_POS_FRAMES, start_src_idx)
    cur_src_f = start_src_idx
    cur_alp_f = 0
    last_src_rgb, last_alp_g = None, None
    t0 = time.time()

    with torch.no_grad():
        for idx in range(total_frames):
            ok_u, bgr_u = cap_ui.read()
            if not ok_u:
                break

            # Advance source & alpha cleanly respecting fps ratio (e.g. 60fps source -> 30fps output)
            target_src = start_src_idx + int(round(idx * src_step))
            while cur_src_f <= target_src and cur_src_f < src_n:
                ok_s, bgr_s = cap_src.read()
                cur_src_f += 1
                if ok_s:
                    last_src_rgb = cv2.cvtColor(bgr_s, cv2.COLOR_BGR2RGB)
            target_alp = int(round(idx * alp_step))
            while cur_alp_f <= target_alp and cur_alp_f < alp_n:
                ok_a, bgr_a = cap_alp.read()
                cur_alp_f += 1
                if ok_a:
                    last_alp_g = bgr_a[:, :, 0]

            if last_src_rgb is None or last_alp_g is None:
                break

            # Ensure source & alpha tensors share exact native dimensions (zero distortion!)
            ah, aw = last_alp_g.shape[:2]
            if last_src_rgb.shape[0] != ah or last_src_rgb.shape[1] != aw:
                src_aligned = cv2.resize(last_src_rgb, (aw, ah), interpolation=cv2.INTER_AREA)
            else:
                src_aligned = last_src_rgb

            src_rgba = torch.cat([
                torch.from_numpy(src_aligned).to(device=device, dtype=torch.float32).permute(2, 0, 1).unsqueeze(0) / 255.0,
                torch.from_numpy(last_alp_g).to(device=device, dtype=torch.float32).unsqueeze(0).unsqueeze(0) / 255.0,
            ], dim=1)

            rgb_u = cv2.cvtColor(bgr_u, cv2.COLOR_BGR2RGB)
            ui_rgb_t = torch.from_numpy(rgb_u[:H, :W, :]).to(device=device, dtype=torch.float32).permute(2, 0, 1).unsqueeze(0) / 255.0
            pack_t = torch.from_numpy(rgb_u[H:H * 2, :W, :]).to(device=device, dtype=torch.float32).permute(2, 0, 1).unsqueeze(0) / 255.0

            ui_alpha = pack_t[:, 0:1, :, :]
            depth_g = pack_t[:, 1:2, :, :]
            glow_b = pack_t[:, 2:3, :, :]

            t_sec = idx / fps
            st = eval_speaker_state(sp_track, t_sec, W, H)

            # Optional selective bloom on glowing HUD badges/bars
            glow_src = F.interpolate(ui_rgb_t * glow_b, size=(qH, qW), mode="bilinear", align_corners=False)
            glow_blur = F.interpolate(separable_blur(glow_src, k_bloom), size=(H, W), mode="bilinear", align_corners=False)

            # Start with procedural stage (or ambient blurred embedded video if active!)
            stage_rgb = (ui_rgb_t + glow_blur * 0.34).clamp(0.0, 1.0)

            for em, ecap in embed_caps:
                if float(em.get("start", 0)) <= t_sec <= float(em.get("end", 0)):
                    ok_e, bgr_e = ecap.read()
                    if not ok_e:
                        clip_start = float(em.get("clipStartSec") or 0.0)
                        efps = float(ecap.get(cv2.CAP_PROP_FPS) or fps)
                        ecap.set(cv2.CAP_PROP_POS_FRAMES, int(round(clip_start * efps)))
                        ok_e, bgr_e = ecap.read()
                    if ok_e:
                        rgb_e = cv2.cvtColor(bgr_e, cv2.COLOR_BGR2RGB)
                        et = torch.from_numpy(rgb_e).to(device=device, dtype=torch.float32).permute(2, 0, 1).unsqueeze(0) / 255.0
                        if em.get("ambientBlur", True):
                            # Real-time blurred + darkened ambient video backdrop (V1C [4] HappyWan signature!)
                            bg_cov = cover_crop_to_box(et, qW, qH, 0.5, 0.5, 1.08)
                            bg_amb = F.interpolate(separable_blur(bg_cov, k_ambient), size=(H, W), mode="bilinear", align_corners=False)
                            stage_rgb = (bg_amb * float(em.get("ambientBrightness", 0.42))).clamp(0.0, 1.0)
                        rect = em.get("rect", [0.22, 0.08, 0.56, 0.84])
                        ew, eh = rect[2] * W, rect[3] * H
                        ecx, ecy = (rect[0] + rect[2] * 0.5) * W, (rect[1] + rect[3] * 0.5) * H
                        fg_cov = cover_crop_to_box(et, ew, eh, 0.5, 0.5, 1.0)
                        placed_e = place_tensor_in_canvas(fg_cov, W, H, ecx, ecy)
                        er = float(em.get("radius", 18)) * u
                        esdf = build_rounded_rect_sdf(H, W, ecx, ecy, ew * 0.5, eh * 0.5, er, device).unsqueeze(0).unsqueeze(0)
                        emask = torch.clamp(-esdf * 0.8 + 0.5, 0.0, 1.0)
                        stage_rgb = stage_rgb * (1.0 - emask) + placed_e * emask
                        # Re-apply foreground HUD overlays on top of embedded video!
                        front_m = ((depth_g > 0.50).float() * ui_alpha).clamp(0.0, 1.0)
                        stage_rgb = stage_rgb * (1.0 - front_m) + ui_rgb_t * front_m

            if st["bgBlend"] < 0.02:
                # ---- PURE FULLSCREEN LIVE / BEHIND-PERSON / PAN-SHIFT + OPTICAL PIXEL GLASS HUD ----
                live_full = cover_crop_to_box(src_rgba, W, H, sp_cx, face_cy * 0.88 + 0.06, st["cropZoom"], st["panX"], st["panY"])
                bg_rgb = live_full[:, 0:3, :, :]
                person_a = live_full[:, 3:4, :, :].clamp(0.0, 1.0)

                behind_m = ((depth_g < 0.50).float() * ui_alpha).clamp(0.0, 1.0)
                front_m = ((depth_g >= 0.50).float() * ui_alpha).clamp(0.0, 1.0)
                refract_m = ((depth_g > 0.84).float() * ui_alpha).clamp(0.0, 1.0)

                # Layer 1: Live room -> Behind-person UI -> Soft cast shadow -> RVM foreground speaker
                comp = bg_rgb * (1.0 - behind_m) + ui_rgb_t * behind_m
                if st["behindMode"] > 0.05 and float(behind_m.max()) > 0.02:
                    sh_x, sh_y = max(3, int(9 * u)), max(2, int(7 * u))
                    sh_a = torch.roll(person_a, shifts=(sh_y, sh_x), dims=(2, 3))
                    sh_a[:, :, :sh_y, :] = 0.0
                    sh_blur = F.interpolate(separable_blur(F.interpolate(sh_a, size=(qH, qW), mode="bilinear", align_corners=False), k_shadow),
                                            size=(H, W), mode="bilinear", align_corners=False)
                    comp = comp * (1.0 - sh_blur * behind_m * 0.42)
                    p_mix = person_a * clamp01(st["behindMode"])
                    comp = comp * (1.0 - p_mix) + bg_rgb * p_mix

                # Layer 2: Real GPU Optical Pixel/Lens Frosted Glass Refraction behind front HUDs!
                comp = apply_pixel_optical_refraction(comp, refract_m, k_glass, u)

                # Layer 3: Crisp Foreground HUD — blend translucent glass HUDs WITH refracted room underneath (zero dark opacity!)
                glass_blend = (comp * 0.58 + ui_rgb_t * 0.92).clamp(0.0, 1.0)
                solid_front = (front_m * (1.0 - refract_m)).clamp(0.0, 1.0)
                final = comp * (1.0 - refract_m) + glass_blend * refract_m
                final = (final * (1.0 - solid_front) + ui_rgb_t * solid_front + glow_blur * 0.42).clamp(0.0, 1.0)
            else:
                # ---- PROCEDURAL STAGE + CONTINUOUSLY MORPHING SPEAKER WINDOW / CUTOUT+WHITE-OUTLINE ----
                # Smoothly cross-blend live room underneath during bgBlend (0.02..0.9995) so procedural->live NEVER flashes black!
                if st["bgBlend"] < 0.9995:
                    live_under = cover_crop_to_box(src_rgba[:, 0:3, :, :], W, H, sp_cx, face_cy * 0.88 + 0.06, st["cropZoom"], st["panX"], st["panY"])
                    b_mix = clamp01(st["bgBlend"])
                    stage_rgb = live_under * (1.0 - b_mix) + stage_rgb * b_mix
                final = stage_rgb
                vis = clamp01(st["opacity"])
                if vis > 0.01 and st["w"] > 6 and st["h"] > 6:
                    dw = max(8.0, st["w"] * st["sx"])
                    dh = max(8.0, st["h"] * st["sy"])
                    cx, cy = st["cx"], st["cy"]

                    # Windowed (rounded-rect / portrait / circle) speaker pass
                    win_mix = vis * (1.0 - clamp01(st["cutoutMix"]))
                    if win_mix > 0.01:
                        # Tighter head-shoulder framing for compact circle/square docks, natural full framing for large cards
                        is_compact = (dw < min(W, H) * 0.36) and (dh < min(W, H) * 0.36)
                        f_zoom = 1.24 if is_compact else st["cropZoom"]
                        f_cy = (face_box[1] + (face_box[3] - face_box[1]) * 0.54) if is_compact else (face_cy * 0.85 + 0.08)
                        win_patch = cover_crop_to_box(src_rgba[:, 0:3, :, :], dw, dh, face_cx, f_cy, f_zoom, st["panX"], st["panY"])
                        placed = place_tensor_in_canvas(win_patch, W, H, cx, cy)
                        rad = st["radius"]
                        sdf = build_rounded_rect_sdf(H, W, cx, cy, dw * 0.5, dh * 0.5, rad, device).unsqueeze(0).unsqueeze(0)
                        inner_m = torch.clamp(-sdf * 0.85 + 0.5, 0.0, 1.0) * win_mix

                        # Multi-layered soft architectural drop shadow
                        if st["shadowAlpha"] > 0.01:
                            sh_sdf = build_rounded_rect_sdf(H, W, cx + 6 * u, cy + 12 * u, dw * 0.5 + 2 * u, dh * 0.5 + 2 * u, rad + 2 * u, device).unsqueeze(0).unsqueeze(0)
                            sh_m = torch.sigmoid(-sh_sdf / (16.0 * u)) * st["shadowAlpha"] * win_mix
                            final = final * (1.0 - sh_m)

                        final = final * (1.0 - inner_m) + placed * inner_m

                        # Crisp border ring (pure white inner + optional palette accent outer for circle_pip)
                        if st["borderAlpha"] > 0.02:
                            b_hex = (st.get("activeSeg") or {}).get("borderHex") or def_border_hex
                            b_col = torch.tensor(hex_to_rgb01(b_hex), dtype=torch.float32, device=device).view(1, 3, 1, 1)
                            w_col = torch.ones((1, 3, 1, 1), dtype=torch.float32, device=device)
                            bw_in = 3.0 * u
                            bw_out = (5.4 if st["mode"] == "circle_pip" else 3.6) * u
                            ring_in = (torch.clamp(-(sdf - bw_in) * 0.85 + 0.5, 0.0, 1.0) - torch.clamp(-sdf * 0.85 + 0.5, 0.0, 1.0)).clamp(0.0, 1.0) * win_mix * st["borderAlpha"]
                            ring_out = (torch.clamp(-(sdf - bw_out) * 0.85 + 0.5, 0.0, 1.0) - torch.clamp(-(sdf - bw_in) * 0.85 + 0.5, 0.0, 1.0)).clamp(0.0, 1.0) * win_mix * st["borderAlpha"]
                            final = final * (1.0 - ring_in) + w_col * ring_in
                            final = final * (1.0 - ring_out) + b_col * ring_out

                    # Cutout + Crisp Bold White Sticker Outline pass (SHARED Green Cluster requirement!)
                    cut_mix = vis * clamp01(st["cutoutMix"])
                    if cut_mix > 0.01:
                        # Crop tight around person bounding box preserving true aspect
                        bx0, by0, bx1, by1 = sp_bbox
                        sx0, sy0 = max(0.0, bx0 - 0.05), max(0.0, by0 - 0.03)
                        sx1, sy1 = min(1.0, bx1 + 0.05), min(1.0, by1 + 0.01)
                        sH, sW = src_rgba.shape[2], src_rgba.shape[3]
                        crop_p = src_rgba[:, :, int(sy0 * sH):max(int(sy0 * sH) + 4, int(sy1 * sH)),
                                          int(sx0 * sW):max(int(sx0 * sW) + 4, int(sx1 * sW))]
                        c_asp = crop_p.shape[3] / max(1.0, float(crop_p.shape[2]))
                        cdh = max(16, int(round(dh)))
                        cdw = max(16, int(round(cdh * c_asp)))
                        res_p = F.interpolate(crop_p, size=(cdh, cdw), mode="bilinear", align_corners=False)
                        placed_c = place_tensor_in_canvas(res_p, W, H, cx, cy)
                        fg_rgb = placed_c[:, 0:3, :, :]
                        raw_a = placed_c[:, 3:4, :, :].clamp(0.0, 1.0)

                        # De-spill warm halo cleanly via tight alpha ramp + 1px erosion
                        fg_a = ((raw_a - 0.14) / 0.78).clamp(0.0, 1.0)
                        fg_a = (-F.max_pool2d(-fg_a, kernel_size=3, stride=1, padding=1)) * cut_mix

                        # Grounded soft drop shadow
                        sh_x, sh_y = max(4, int(10 * u)), max(3, int(8 * u))
                        sh_a = torch.roll(fg_a, shifts=(sh_y, sh_x), dims=(2, 3))
                        sh_a[:, :, :sh_y, :] = 0.0
                        sh_blur = F.interpolate(separable_blur(F.interpolate(sh_a, size=(qH, qW), mode="bilinear", align_corners=False), k_shadow),
                                                size=(H, W), mode="bilinear", align_corners=False)
                        final = final * (1.0 - sh_blur * 0.48)

                        # Crisp Bold Pure-White Sticker Outline (smoothly dilated + gentle anti-aliasing!)
                        out_px = max(3, int(round(st["outlinePx"])))
                        k_sz = (out_px * 2 + 1) | 1
                        dil = F.max_pool2d(fg_a, kernel_size=k_sz, stride=1, padding=k_sz // 2)
                        # Smooth 3x3 average for buttery anti-aliased sticker edge
                        dil_aa = F.avg_pool2d(dil, kernel_size=3, stride=1, padding=1)
                        white_rim = (dil_aa - fg_a).clamp(0.0, 1.0)
                        w_col = torch.ones((1, 3, 1, 1), dtype=torch.float32, device=device)

                        final = final * (1.0 - white_rim) + w_col * white_rim
                        final = final * (1.0 - fg_a) + fg_rgb * fg_a

            out_u8 = (final[0].clamp(0.0, 1.0).permute(1, 2, 0) * 255.0).round().to(torch.uint8).cpu().numpy()
            proc.stdin.write(out_u8.tobytes())

            if (idx + 1) % 150 == 0 or (idx + 1) == total_frames:
                el = time.time() - t0
                print(f"[composite_live v3] {idx + 1}/{total_frames} frames ({(idx + 1)/max(el, 0.01):.1f} fps)", flush=True)

    cap_src.release()
    cap_alp.release()
    cap_ui.release()
    for _, ecap in embed_caps:
        ecap.release()
    proc.stdin.close()
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg encode failed ({rc})")

    if keep_source_audio:
        dur = total_frames / fps
        mux_cmd = [
            ffmpeg, "-y", "-i", raw_mp4, "-ss", f"{start_seconds:.3f}", "-t", f"{dur:.3f}", "-i", source_video,
            "-map", "0:v:0", "-map", "1:a:0?", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", output_mp4,
        ]
        subprocess.run(mux_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.remove(raw_mp4)

    print(f"[composite_live v3] Done in {time.time() - t0:.1f}s -> {output_mp4}", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source-video", required=True)
    ap.add_argument("--alpha-video", required=True)
    ap.add_argument("--vfx-pack", required=True)
    ap.add_argument("--plan", required=True)
    ap.add_argument("--output", required=True)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--keep-source-audio", action="store_true")
    args = ap.parse_args()
    composite_live(args.source_video, args.alpha_video, args.vfx_pack, args.plan, args.output, args.keep_source_audio, args.start)


if __name__ == "__main__":
    main()
