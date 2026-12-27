"""
easing_and_motion.py — 动画 12 原则数学缓动与相机/轨迹插值库
用于「网页文稿论文报纸演示」独立原子化技能母工程。
"""
import math


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else (hi if v > hi else v)


def lerp(a, b, t):
    return a + (b - a) * t


def apply_ease(t, mode="in_out_cubic", overshoot=0.14):
    t = clamp(t, 0.0, 1.0)
    if mode == "linear":
        return t
    if mode == "out_cubic":
        return 1.0 - (1.0 - t) ** 3
    if mode == "in_cubic":
        return t ** 3
    if mode == "in_out_cubic":
        return 4 * t * t * t if t < 0.5 else 1.0 - ((-2 * t + 2) ** 3) / 2.0
    if mode == "out_quint":
        return 1.0 - (1.0 - t) ** 5
    if mode == "in_out_quint":
        return 16 * (t ** 5) if t < 0.5 else 1.0 - ((-2 * t + 2) ** 5) / 2.0
    if mode == "out_expo":
        return 1.0 if t >= 1.0 else 1.0 - 2.0 ** (-10.0 * t)
    if mode == "overshoot" or mode == "out_back":
        c1 = 1.70158 * (overshoot / 0.14) if overshoot > 0 else 1.70158
        c3 = c1 + 1.0
        return 1.0 + c3 * ((t - 1.0) ** 3) + c1 * ((t - 1.0) ** 2)
    if mode == "spring_pop":
        if t <= 0.0:
            return 0.0
        if t >= 1.0:
            return 1.0
        return 1.0 - math.exp(-7.5 * t) * math.cos(10.5 * t)
    return t


def progress(t, t0, t1, ease="out_cubic", overshoot=0.14):
    if t <= t0:
        return 0.0
    if t >= t1 or t1 <= t0:
        return 1.0
    u = (t - t0) / (t1 - t0)
    return apply_ease(u, ease, overshoot=overshoot)


def eval_camera_track(keyframes, t, default_cam=None):
    """Evaluate 6-DOF virtual camera dict {zoom, cx, cy, pitch, yaw, roll, dof, focus_y, blur} at time t."""
    base = {
        "zoom": 1.0, "cx": 0.5, "cy": 0.5,
        "pitch": 0.0, "yaw": 0.0, "roll": 0.0,
        "dof": 0.0, "focus_y": 0.5, "blur": 0.0,
    }
    if default_cam:
        base.update(default_cam)
    if not keyframes:
        return base
    kfs = sorted(keyframes, key=lambda k: k["t"])
    if t <= kfs[0]["t"]:
        out = dict(base)
        out.update({k: v for k, v in kfs[0].items() if k not in ("t", "ease")})
        return out
    if t >= kfs[-1]["t"]:
        out = dict(base)
        out.update({k: v for k, v in kfs[-1].items() if k not in ("t", "ease")})
        return out
    keys = ("zoom", "cx", "cy", "pitch", "yaw", "roll", "dof", "focus_y", "blur")
    for i in range(len(kfs) - 1):
        a, b = kfs[i], kfs[i + 1]
        if a["t"] <= t <= b["t"]:
            dt = max(1e-6, b["t"] - a["t"])
            u = apply_ease((t - a["t"]) / dt, b.get("ease", "in_out_cubic"))
            out = dict(base)
            for key in keys:
                va = a.get(key, base[key])
                vb = b.get(key, va)
                out[key] = lerp(va, vb, u)
            return out
    return base


def damp_swing(t, t0, duration=0.9, amp=2.2):
    """Subtle physical paper settle oscillation (degrees) after slide-in."""
    if t < t0 or t > t0 + duration:
        return 0.0
    u = (t - t0) / max(1e-6, duration)
    return -amp * math.exp(-4.5 * u) * math.cos(math.pi * 2.2 * u) * (1.0 - u)
