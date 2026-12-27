"""
easing_and_motion.py
--------------------
动画 12 原则数学缓动与关键帧轨道求值库（纯 Python / 零外部依赖）。
所有动画均为时间 t（秒）的纯函数，帧级确定、无状态漂移、支持多核并发与随机抽帧。
"""

import math
from typing import Any, Dict, List, Optional, Tuple


def clamp01(u: float) -> float:
    return 0.0 if u <= 0.0 else (1.0 if u >= 1.0 else u)


def lerp(a: float, b: float, u: float) -> float:
    return a + (b - a) * u


def ease_linear(u: float) -> float:
    return clamp01(u)


def ease_in_cubic(u: float) -> float:
    u = clamp01(u)
    return u * u * u


def ease_out_cubic(u: float) -> float:
    u = clamp01(u)
    return 1.0 - (1.0 - u) ** 3


def ease_in_out_cubic(u: float) -> float:
    u = clamp01(u)
    return 4.0 * (u ** 3) if u < 0.5 else 1.0 - ((-2.0 * u + 2.0) ** 3) / 2.0


def ease_out_quart(u: float) -> float:
    u = clamp01(u)
    return 1.0 - (1.0 - u) ** 4


def ease_out_quint(u: float) -> float:
    u = clamp01(u)
    return 1.0 - (1.0 - u) ** 5


def ease_in_out_quint(u: float) -> float:
    u = clamp01(u)
    return 16.0 * (u ** 5) if u < 0.5 else 1.0 - ((-2.0 * u + 2.0) ** 5) / 2.0


def ease_out_expo(u: float) -> float:
    u = clamp01(u)
    return 1.0 if u >= 1.0 else 1.0 - (2.0 ** (-10.0 * u))


def ease_out_back(u: float, overshoot_s: float = 1.45) -> float:
    u = clamp01(u)
    c3 = overshoot_s + 1.0
    return 1.0 + c3 * ((u - 1.0) ** 3) + overshoot_s * ((u - 1.0) ** 2)


def ease_overshoot_settle(u: float, overshoot: float = 0.13) -> float:
    """可控过冲回稳（还原原片 55% -> 83% -> 80% 的精密卡尺落槽手感）。"""
    u = clamp01(u)
    if u <= 0.0:
        return 0.0
    if u >= 1.0:
        return 1.0
    split = 0.64
    if u < split:
        return (1.0 + overshoot) * ease_in_out_cubic(u / split)
    p = (u - split) / (1.0 - split)
    return (1.0 + overshoot) - overshoot * ease_in_out_cubic(p)


def ease_pop_in(u: float) -> float:
    """气泡/微标签底尖尾弹入曲线（0.72 -> 1.06 -> 1.0）。"""
    return 0.72 + 0.28 * ease_out_back(clamp01(u), overshoot_s=1.80)


def ease_squash_landing(u: float, mag: float = 0.075) -> Tuple[float, float]:
    """物体/角色垂落着地时的轻微挤压拉伸（Squash & Stretch）。"""
    u = clamp01(u)
    if u <= 0.0 or u >= 1.0:
        return (1.0, 1.0)
    wave = math.sin(u * math.pi * 2.0) * ((1.0 - u) ** 2)
    return (1.0 + mag * wave, 1.0 - mag * wave * 0.94)


EASING_MAP = {
    "linear": ease_linear,
    "in_cubic": ease_in_cubic,
    "out_cubic": ease_out_cubic,
    "in_out_cubic": ease_in_out_cubic,
    "out_quart": ease_out_quart,
    "out_quint": ease_out_quint,
    "in_out_quint": ease_in_out_quint,
    "out_expo": ease_out_expo,
    "out_back": lambda u: ease_out_back(u, 1.45),
    "out_back_soft": lambda u: ease_out_back(u, 0.95),
    "overshoot": lambda u: ease_overshoot_settle(u, 0.13),
    "overshoot_strong": lambda u: ease_overshoot_settle(u, 0.19),
}


def apply_easing(u: float, name: str = "in_out_cubic", overshoot: Optional[float] = None) -> float:
    u = clamp01(u)
    if overshoot is not None and name in ("overshoot", "overshoot_strong"):
        return ease_overshoot_settle(u, float(overshoot))
    return EASING_MAP.get(name, ease_in_out_cubic)(u)


def eval_scalar_track(t: float, keyframes: List[Dict[str, Any]], default: float = 0.0) -> float:
    if not keyframes:
        return default
    if t <= float(keyframes[0]["t"]):
        return float(keyframes[0]["v"])
    for i in range(len(keyframes) - 1):
        k0, k1 = keyframes[i], keyframes[i + 1]
        t0, t1 = float(k0["t"]), float(k1["t"])
        if t <= t1:
            if t1 <= t0:
                return float(k1["v"])
            u = (t - t0) / (t1 - t0)
            e = apply_easing(u, k1.get("ease", "in_out_cubic"), k1.get("overshoot"))
            return lerp(float(k0["v"]), float(k1["v"]), e)
    return float(keyframes[-1]["v"])


def eval_camera_track(t: float, keyframes: List[Dict[str, Any]]) -> Tuple[float, float, float]:
    if not keyframes:
        return (0.0, 0.0, 1.0)
    if t <= float(keyframes[0]["t"]):
        k = keyframes[0]
        return (float(k.get("cx", 0.0)), float(k.get("cy", 0.0)), float(k.get("zoom", 1.0)))
    for i in range(len(keyframes) - 1):
        k0, k1 = keyframes[i], keyframes[i + 1]
        t0, t1 = float(k0["t"]), float(k1["t"])
        if t <= t1:
            if t1 <= t0:
                return (float(k1.get("cx", 0.0)), float(k1.get("cy", 0.0)), float(k1.get("zoom", 1.0)))
            u = (t - t0) / (t1 - t0)
            e = apply_easing(u, k1.get("ease", "in_out_cubic"))
            return (
                lerp(float(k0.get("cx", 0.0)), float(k1.get("cx", 0.0)), e),
                lerp(float(k0.get("cy", 0.0)), float(k1.get("cy", 0.0)), e),
                lerp(float(k0.get("zoom", 1.0)), float(k1.get("zoom", 1.0)), e),
            )
    k = keyframes[-1]
    return (float(k.get("cx", 0.0)), float(k.get("cy", 0.0)), float(k.get("zoom", 1.0)))


def eval_window_envelope(
    t: float,
    t_in: float,
    t_out: Optional[float] = None,
    fade_in: float = 0.22,
    fade_out: float = 0.20,
) -> Tuple[float, float, float]:
    if t < t_in:
        return (0.0, 0.0, 0.0)
    if t_out is not None and t > t_out:
        return (0.0, 1.0, 1.0)
    in_p = clamp01((t - t_in) / max(fade_in, 1e-4))
    a_in = ease_out_cubic(in_p)
    out_p = 0.0
    a_out = 1.0
    if t_out is not None and fade_out > 1e-4 and t > (t_out - fade_out):
        out_p = clamp01((t - (t_out - fade_out)) / fade_out)
        a_out = 1.0 - ease_in_cubic(out_p)
    return (min(a_in, a_out), in_p, out_p)


def eval_state_track(t: float, states: List[Dict[str, Any]], default: str = "none") -> str:
    cur = default
    for st in states:
        if t >= float(st["t"]):
            cur = str(st["state"])
        else:
            break
    return cur


def is_natural_blink(t: float, seed: int = 0, interval: float = 3.6, dur: float = 0.10) -> bool:
    phase = (t + (seed * 1.37) % interval) % interval
    return 0.0 <= phase <= dur
