"""
motion_physics.py — 迪士尼 12 类动画原理 × 基本移动理论 × 6-DOF 运镜数学核
用于「桌面平面照片图文滑入演示」独立原子化技能。
核心职责：
  1. 慢入慢出与弹性阻尼曲线（Slow In/Out, Overshoot, Critically Damped Spring）
  2. 贝塞尔弧线轨迹（Arcs）——杜绝机械直线平移
  3. 预备动作与挤压拉伸（Anticipation + Area-Preserving Squash & Stretch）
  4. 跟随重叠与物理钟摆（Follow-Through, Damped Paper Settle, Lanyard Pendulum）
  5. 海拔联动阴影动力学（Elevation-Coupled Shadow & Lift）
  6. 6-DOF 摄影机轨道与瞬时速度矢量（自动驱动甩镜动态模糊）
  7. 分段对数里程碑刹停滚数（Logarithmic Milestone Counter）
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
    if mode == "out_quad":
        return 1.0 - (1.0 - t) ** 2
    if mode == "in_quad":
        return t * t
    if mode == "in_out_quad":
        return 2.0 * t * t if t < 0.5 else 1.0 - ((-2.0 * t + 2.0) ** 2) / 2.0
    if mode == "out_cubic":
        return 1.0 - (1.0 - t) ** 3
    if mode == "in_cubic":
        return t ** 3
    if mode == "in_out_cubic":
        return 4.0 * (t ** 3) if t < 0.5 else 1.0 - ((-2.0 * t + 2.0) ** 3) / 2.0
    if mode == "out_quart":
        return 1.0 - (1.0 - t) ** 4
    if mode == "out_quint":
        return 1.0 - (1.0 - t) ** 5
    if mode == "in_out_quint":
        return 16.0 * (t ** 5) if t < 0.5 else 1.0 - ((-2.0 * t + 2.0) ** 5) / 2.0
    if mode == "out_expo":
        return 1.0 if t >= 1.0 else 1.0 - (2.0 ** (-10.0 * t))
    if mode == "whip_in":
        # Ultra-snappy editorial whip-slide (fast launch, silky settle)
        return 1.0 if t >= 1.0 else 1.0 - (2.0 ** (-11.5 * t)) * math.cos(0.45 * math.pi * t)
    if mode == "whip_out":
        return 0.0 if t <= 0.0 else (2.0 ** (10.0 * (t - 1.0)))
    if mode in ("overshoot", "out_back"):
        c1 = 1.70158 * (overshoot / 0.14) if overshoot > 0 else 1.70158
        c3 = c1 + 1.0
        return 1.0 + c3 * ((t - 1.0) ** 3) + c1 * ((t - 1.0) ** 2)
    if mode == "anticipate_out":
        # Slight pullback before snapping forward (Principle #2: Anticipation)
        if t < 0.18:
            u = t / 0.18
            return -0.065 * math.sin(u * math.pi)
        u = (t - 0.18) / 0.82
        return 1.0 - (1.0 - u) ** 4
    if mode == "spring_pop":
        if t <= 0.0:
            return 0.0
        if t >= 1.0:
            return 1.0
        return 1.0 - math.exp(-7.2 * t) * math.cos(10.8 * t)
    if mode == "heavy_settle":
        # Tactile cardstock friction slide-to-stop
        return 1.0 - (1.0 - t) ** 3.6
    return t


def progress(t, t0, t1, ease="out_cubic", overshoot=0.14):
    if t <= t0:
        return 0.0
    if t >= t1 or t1 <= t0:
        return 1.0
    return apply_ease((t - t0) / (t1 - t0), ease, overshoot=overshoot)


def raw_u(t, t0, t1):
    if t <= t0:
        return 0.0
    if t >= t1 or t1 <= t0:
        return 1.0
    return (t - t0) / (t1 - t0)


# ---------------------------------------------------------------------------
# Principle #7: Arcs — Quadratic & Cubic Bézier Curved Motion (No Straight Lines!)
# ---------------------------------------------------------------------------
def eval_quad_bezier(p0, p1, p2, u):
    om = 1.0 - u
    x = om * om * p0[0] + 2.0 * om * u * p1[0] + u * u * p2[0]
    y = om * om * p0[1] + 2.0 * om * u * p1[1] + u * u * p2[1]
    return (x, y)


def arc_move(p0, p2, u, bulge=0.18, side=1.0):
    """Move from p0 to p2 along a natural curved arc (bulge = fraction of chord length)."""
    dx = p2[0] - p0[0]
    dy = p2[1] - p0[1]
    dist = math.hypot(dx, dy)
    if dist < 1e-4:
        return p2
    # Perpendicular normal
    nx = -dy / dist * side
    ny = dx / dist * side
    mx = (p0[0] + p2[0]) * 0.5 + nx * dist * bulge
    my = (p0[1] + p2[1]) * 0.5 + ny * dist * bulge
    return eval_quad_bezier(p0, (mx, my), p2, u)


def arc_velocity(p0, p2, t, t0, t1, ease="out_quint", bulge=0.18, side=1.0, dt=0.016):
    """Estimate instantaneous 2D screen velocity (px/frame) for automatic directional motion blur."""
    if t <= t0 or t >= t1:
        return (0.0, 0.0)
    u0 = progress(max(t0, t - dt * 0.5), t0, t1, ease)
    u1 = progress(min(t1, t + dt * 0.5), t0, t1, ease)
    q0 = arc_move(p0, p2, u0, bulge=bulge, side=side)
    q1 = arc_move(p0, p2, u1, bulge=bulge, side=side)
    scale = (1.0 / 30.0) / max(1e-5, (min(t1, t + dt * 0.5) - max(t0, t - dt * 0.5)))
    return ((q1[0] - q0[0]) * scale, (q1[1] - q0[1]) * scale)


# ---------------------------------------------------------------------------
# Principle #1: Area-Preserving Squash & Stretch
# ---------------------------------------------------------------------------
def squash_stretch_pop(t, t0, dur=0.38, amp=0.14):
    """Returns (sx, sy) elastic squash-and-stretch factor upon landing/pop."""
    if t < t0 or t > t0 + dur:
        return (1.0, 1.0)
    u = (t - t0) / max(1e-6, dur)
    wave = math.sin(u * math.pi * 2.5) * math.exp(-4.8 * u) * (1.0 - u)
    sx = 1.0 + amp * wave
    sy = 1.0 / max(0.75, sx)
    return (sx, sy)


# ---------------------------------------------------------------------------
# Principle #5 & #8: Follow-Through, Paper Settle, Lanyard Pendulum, Breathing
# ---------------------------------------------------------------------------
def damp_swing(t, t0, duration=0.85, amp=2.8, freq=2.2):
    """Damped rotational settle (degrees) after a photo/card lands on desk."""
    if t < t0 or t > t0 + duration:
        return 0.0
    u = (t - t0) / max(1e-6, duration)
    return -amp * math.exp(-4.6 * u) * math.cos(math.pi * freq * u) * (1.0 - u)


def pendulum_angle(t, t0, amp=11.0, freq=1.65, decay=1.85, residual_amp=0.85):
    """Lanyard / hanging badge physical pendulum with gentle continuous micro-sway."""
    if t < t0:
        return amp
    dt = t - t0
    transient = amp * math.exp(-decay * dt) * math.cos(2.0 * math.pi * freq * dt)
    ambient = residual_amp * math.sin(2.0 * math.pi * 0.32 * dt)
    return transient + ambient


def secondary_breathe(t, phase=0.0, amp=0.008, freq=0.42):
    """Subtle alive micro-breathing to prevent dead frozen frames (>1.0s holds)."""
    return 1.0 + amp * math.sin(2.0 * math.pi * freq * t + phase)


def elevation_arc(t, t0, t1, peak_h=1.0):
    """Returns normalized card height above desk [0..peak_h]: lifts cleanly, settles gently."""
    u = raw_u(t, t0, t1)
    if u <= 0.0 or u >= 1.0:
        return 0.0
    return peak_h * math.sin(math.pi * (u ** 0.78))


# ---------------------------------------------------------------------------
# Dynamic Milestone Counter (Reading Pause on Key Numbers)
# ---------------------------------------------------------------------------
def eval_milestone_value(t, t0, t1, target, milestones=None):
    """
    Smoothly ramps from 0 to target with logarithmic feel and brief reading pauses
    at milestone checkpoints (e.g. [10, 20, 25]).
    """
    if t <= t0:
        return 0.0
    if t >= t1:
        return float(target)
    u = (t - t0) / max(1e-6, t1 - t0)
    if not milestones:
        return float(target) * apply_ease(u, "out_cubic")
    # Build piecewise segments with small plateau dwell on each milestone
    pts = [0.0] + [float(m) for m in milestones]
    if abs(pts[-1] - float(target)) > 1e-4:
        pts.append(float(target))
    n_seg = len(pts) - 1
    seg_u = u * n_seg
    idx = min(n_seg - 1, int(math.floor(seg_u)))
    local = seg_u - idx
    # 72% climb, 28% brief dwell pause so eyes catch milestone
    if local < 0.72:
        k = apply_ease(local / 0.72, "out_cubic")
        return lerp(pts[idx], pts[idx + 1], k)
    return pts[idx + 1]


# ---------------------------------------------------------------------------
# 6-DOF Virtual Camera Evaluator + Instantaneous Velocity (for Whip-Pan Blur)
# ---------------------------------------------------------------------------
def eval_camera_track(keyframes, t, default_cam=None):
    """
    Evaluate 6-DOF virtual camera dict at time t:
      pan_x, pan_y: normalized world offset (0.5, 0.5 = center of world canvas)
      zoom: magnification (>1 zooms in, <1 zooms out)
      pitch, yaw, roll: 3D camera angles in degrees
      dof: optical shallow depth-of-field blur sigma (0 = sharp)
      focus_y: focal plane Y in screen [0..1]
      blur: explicit extra directional motion blur override
    """
    base = {
        "pan_x": 0.5, "pan_y": 0.5,
        "zoom": 1.0,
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
    keys = ("pan_x", "pan_y", "zoom", "pitch", "yaw", "roll", "dof", "focus_y", "blur")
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


def eval_camera_with_velocity(keyframes, t, default_cam=None, dt=0.016):
    c = eval_camera_track(keyframes, t, default_cam=default_cam)
    c_prev = eval_camera_track(keyframes, max(0.0, t - dt), default_cam=default_cam)
    c_next = eval_camera_track(keyframes, t + dt, default_cam=default_cam)
    vx = (c_next["pan_x"] - c_prev["pan_x"]) / (2.0 * dt)
    vy = (c_next["pan_y"] - c_prev["pan_y"]) / (2.0 * dt)
    vz = (c_next["zoom"] - c_prev["zoom"]) / (2.0 * dt)
    c["vel_x"] = vx
    c["vel_y"] = vy
    c["vel_z"] = vz
    return c
