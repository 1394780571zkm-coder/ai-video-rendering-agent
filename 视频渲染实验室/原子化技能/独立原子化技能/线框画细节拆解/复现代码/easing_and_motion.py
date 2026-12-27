# -*- coding: utf-8 -*-
"""Deterministic easing curves, timeline interpolation & micro-motion helpers."""
import math


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else (hi if v > hi else v)


def seg_progress(t: float, t0: float, t1: float, ease_name: str = "in_out_cubic") -> float:
    if t1 <= t0:
        return 1.0 if t >= t0 else 0.0
    u = clamp((t - t0) / (t1 - t0), 0.0, 1.0)
    return apply_ease(u, ease_name)


def apply_ease(u: float, name: str = "in_out_cubic") -> float:
    u = clamp(u, 0.0, 1.0)
    if name == "linear":
        return u
    if name == "out_quad":
        return 1.0 - (1.0 - u) ** 2
    if name == "in_quad":
        return u * u
    if name == "out_cubic":
        return 1.0 - (1.0 - u) ** 3
    if name == "in_cubic":
        return u ** 3
    if name == "in_out_cubic":
        return 4.0 * u ** 3 if u < 0.5 else 1.0 - ((-2.0 * u + 2.0) ** 3) / 2.0
    if name == "out_quart":
        return 1.0 - (1.0 - u) ** 4
    if name == "in_out_quart":
        return 8.0 * u ** 4 if u < 0.5 else 1.0 - ((-2.0 * u + 2.0) ** 4) / 2.0
    if name == "out_quint":
        return 1.0 - (1.0 - u) ** 5
    if name == "out_expo":
        return 1.0 if u >= 1.0 else 1.0 - 2.0 ** (-10.0 * u)
    if name == "in_out_expo":
        if u <= 0.0:
            return 0.0
        if u >= 1.0:
            return 1.0
        return (2.0 ** (20.0 * u - 10.0)) / 2.0 if u < 0.5 else (2.0 - 2.0 ** (-20.0 * u + 10.0)) / 2.0
    if name == "out_sine":
        return math.sin(u * math.pi * 0.5)
    if name == "in_out_sine":
        return -(math.cos(math.pi * u) - 1.0) * 0.5
    if name == "overshoot" or name == "out_back":
        c1 = 1.45
        c3 = c1 + 1.0
        return 1.0 + c3 * ((u - 1.0) ** 3) + c1 * ((u - 1.0) ** 2)
    if name == "soft_back":
        c1 = 0.85
        c3 = c1 + 1.0
        return 1.0 + c3 * ((u - 1.0) ** 3) + c1 * ((u - 1.0) ** 2)
    if name == "spring":
        if u <= 0.0:
            return 0.0
        if u >= 1.0:
            return 1.0
        return 1.0 - math.exp(-7.5 * u) * math.cos(u * math.pi * 2.5)
    if name == "smoothstep":
        return u * u * (3.0 - 2.0 * u)
    return u


def lerp(a: float, b: float, u: float) -> float:
    return a + (b - a) * u


def lerp_vec(a, b, u: float):
    return tuple(lerp(float(x), float(y), u) for x, y in zip(a, b))


def lerp_color(c0, c1, u: float):
    u = clamp(u, 0.0, 1.0)
    return (
        int(round(c0[0] + (c1[0] - c0[0]) * u)),
        int(round(c0[1] + (c1[1] - c0[1]) * u)),
        int(round(c0[2] + (c1[2] - c0[2]) * u)),
    )


def eval_track(t: float, keyframes: list, default=0.0):
    """Evaluate sorted keyframes: [{"t": 0.0, "v": ..., "ease": "in_out_cubic"}, ...]."""
    if not keyframes:
        return default
    if t <= keyframes[0]["t"]:
        return keyframes[0]["v"]
    if t >= keyframes[-1]["t"]:
        return keyframes[-1]["v"]
    for i in range(len(keyframes) - 1):
        k0, k1 = keyframes[i], keyframes[i + 1]
        if k0["t"] <= t <= k1["t"]:
            ease = k1.get("ease", k0.get("ease", "in_out_cubic"))
            u = seg_progress(t, k0["t"], k1["t"], ease)
            v0, v1 = k0["v"], k1["v"]
            if isinstance(v0, (list, tuple)):
                return [lerp(a, b, u) for a, b in zip(v0, v1)]
            return lerp(float(v0), float(v1), u)
    return keyframes[-1]["v"]


def breathe(t: float, period: float = 3.2, amp: float = 1.0, phase: float = 0.0) -> float:
    return amp * math.sin((t / max(0.05, period)) * math.tau + phase)


def stagger_progress(t: float, idx: int, start: float, step: float, dur: float, ease_name: str = "out_cubic") -> float:
    return seg_progress(t, start + idx * step, start + idx * step + dur, ease_name)


def window_envelope(t: float, t_in0: float, t_in1: float, t_out0: float, t_out1: float, ease_in="out_cubic", ease_out="in_cubic") -> float:
    if t < t_in0 or t > t_out1:
        return 0.0
    if t < t_in1:
        return seg_progress(t, t_in0, t_in1, ease_in)
    if t > t_out0:
        return 1.0 - seg_progress(t, t_out0, t_out1, ease_out)
    return 1.0
