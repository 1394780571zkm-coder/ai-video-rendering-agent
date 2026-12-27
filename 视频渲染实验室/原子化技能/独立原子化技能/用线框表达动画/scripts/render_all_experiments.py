"""
render_all_experiments.py
-------------------------
一键渲染 3 组彻底去模板化、跨物种/跨领域的「用线框表达动画」实验正式成片：
  - 实验 01（L1 标杆）：苹果与葡萄含水量（翡翠绿 · 有机发光苹果 + 排线葡萄串 + 水滴 + 叶片，零小人！）
  - 实验 02（L2 宏观）：近地轨道卫星与地球（电光冰蓝 · 同心轨道 + 发光地球 + 弧线升空火箭 + 公转卫星 + 雷达脉冲网！）
  - 实验 03（L2 宏观）：芯片算力与液冷散热（琥珀暖金+银灰蓝双主角 · 2.5D工程底座非圆桌 + 加速旋转齿轮 + 火焰 + 因果脉冲流 + 自定义SVG探头！）
  - 另输出实验 01 的 9:16 竖屏适配样帧与验证（满足双画幅规范）

全部正式成片严格遵守《原子化技能正式成片硬规则》：
  纯色非渐变哑光炭灰底 + 零水印/角标 + 零烧录字幕 + 零音轨 (-an) + protected zone 自动验收。

用法：
  python render_all_experiments.py --preview   # 快速渲染 6 张代表帧 + 1 张 9:16 竖屏预览帧
  python render_all_experiments.py             # 全量渲染 3 条 16:9 正式 MP4 + 拼图 + QA 报告 + 代表成片复制
"""

import json
import os
import shutil
import sys
import time
from typing import Any, Dict, List

import cv2
import numpy as np
from PIL import Image, ImageDraw

SKILL_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CODE_DIR = os.path.join(SKILL_ROOT, "复现代码")
sys.path.insert(0, CODE_DIR)

from qa_check import audit_scene_and_video
from scene_runner import make_contact_sheet, render_frame, render_video
from wireframe_shaders import get_font

EXP_ROOT = os.path.join(SKILL_ROOT, "实验文件夹")
REF_FRAMES = os.path.join(SKILL_ROOT, "参考帧")
REF_VIDEOS = os.path.join(SKILL_ROOT, "参考视频")


def build_exp01_apple_grape() -> Dict[str, Any]:
    """实验 01（L1 标杆）：苹果与葡萄的含水量与成分关系（零小人！纯植物线框！）"""
    return {
        "title": "实验01：苹果与葡萄含水量",
        "level": "L1 主体与关联物比例对比（真实物象线框）",
        "domain": "植物学 / 食品营养",
        "formal_clean": True,
        "bg_mode": "solid_matte",
        "bg_rgb": [28, 30, 32],
        "bg_dot_grid": True,
        "duration": 14.0,
        "palette": "emerald",
        "depth_split_wy": 15.0,
        "stage": {"type": "ellipse", "rx": 442, "cy": 26, "ring_alpha": 0.23, "fill_alpha": 0.28, "show_ticks": True},
        "camera": [
            {"t": 0.00, "cx": 0, "cy": -10, "zoom": 1.05},
            {"t": 1.15, "cx": 0, "cy": -6, "zoom": 1.00, "ease": "out_cubic"},
            {"t": 5.20, "cx": 0, "cy": -6, "zoom": 1.00},
            # 推镜特写苹果拆解成分
            {"t": 6.05, "cx": 0, "cy": -38, "zoom": 1.44, "ease": "in_out_cubic"},
            {"t": 7.75, "cx": 0, "cy": -38, "zoom": 1.44},
            # 拉远展开周围葡萄串与脉冲关系连线
            {"t": 8.45, "cx": 0, "cy": 4, "zoom": 0.94, "ease": "in_out_cubic"},
            {"t": 9.80, "cx": 0, "cy": 4, "zoom": 0.94},
            # 推摇左侧巨峰葡萄（留住发光苹果在右侧同框！）
            {"t": 10.45, "cx": -155, "cy": -14, "zoom": 1.24, "ease": "in_out_cubic"},
            {"t": 11.05, "cx": -155, "cy": -14, "zoom": 1.24},
            # 一镜横摇微拉带出右上青提（双气泡同框叠压！）
            {"t": 11.65, "cx": 18, "cy": -42, "zoom": 1.09, "ease": "in_out_cubic"},
            {"t": 12.40, "cx": 18, "cy": -42, "zoom": 1.09},
            # 微拉回中对称定格
            {"t": 13.15, "cx": 0, "cy": 0, "zoom": 0.89, "ease": "out_cubic"},
            {"t": 14.00, "cx": 0, "cy": 0, "zoom": 0.89},
        ],
        "camera_portrait": [
            {"t": 0.00, "cx": 0, "cy": -10, "zoom": 0.68},
            {"t": 6.05, "cx": 0, "cy": -36, "zoom": 1.04, "ease": "in_out_cubic"},
            {"t": 7.75, "cx": 0, "cy": -36, "zoom": 1.04},
            {"t": 8.45, "cx": -20, "cy": 4, "zoom": 0.58, "ease": "in_out_cubic"},
            {"t": 14.00, "cx": -20, "cy": 0, "zoom": 0.58, "ease": "out_cubic"},
        ],
        "heroes": [
            {
                "id": "apple_hero",
                "shape": "apple",
                "palette": "emerald",
                "wx": 0.0,
                "wy": -34.0,
                "size_w": 272.0,
                "fill_mode": "vertical",
                "value_min": 0.0,
                "value_max": 100.0,
                "value_format": "{v:.0f}%",
                "sub_label": "含水量",
                "font_scale": 0.88,
                "label": "苹果",
                "label_t_in": 0.85,
                "trim_track": [
                    {"t": 0.00, "v": 0.0},
                    {"t": 0.62, "v": 1.0, "ease": "out_cubic"},
                ],
                "fill_opacity_track": [
                    {"t": 0.50, "v": 0.0},
                    {"t": 0.90, "v": 1.0, "ease": "out_cubic"},
                ],
                "caliper_track": [
                    {"t": 1.12, "v": 0.0},
                    {"t": 1.38, "v": 1.0, "ease": "out_cubic"},
                ],
                "hatch_track": [
                    {"t": 0.00, "v": 0.14},
                    {"t": 9.40, "v": 0.16},
                    {"t": 10.20, "v": 0.28, "ease": "out_cubic"},
                ],
                "value_track": [
                    {"t": 0.00, "v": 86.0},
                    {"t": 1.35, "v": 86.0},
                    # 含水飙升至 92%（涌现排线水滴）
                    {"t": 2.05, "v": 92.0, "ease": "in_out_cubic"},
                    {"t": 3.25, "v": 92.0},
                    # 失水跌落至 68%（涌现排线叶片）
                    {"t": 3.92, "v": 68.0, "ease": "in_out_cubic"},
                    {"t": 5.20, "v": 68.0},
                    # 过冲回弹：68% -> ~89% -> 86%！
                    {"t": 6.15, "v": 86.0, "ease": "overshoot", "overshoot": 0.16},
                    {"t": 14.00, "v": 86.0},
                ],
                # 成分三角微标签（精准避开中央 86% protected zone）
                "badges": [
                    {"text": "水分", "nx": -0.58, "ny": 0.18, "font_size": 14.5, "t_in": 6.26, "t_out": 7.66},
                    {"text": "果糖", "nx": 0.58, "ny": 0.22, "font_size": 14.5, "t_in": 6.62, "t_out": 7.66},
                    {"text": "纤维", "nx": -0.44, "ny": -0.68, "font_size": 14.5, "t_in": 6.96, "t_out": 7.66},
                ],
            }
        ],
        "objects": [
            # 1) 高含水 (92%) 时涌现的 3 颗排线水滴（纯物象！）
            {"id": "drop1", "shape": "water_drop", "wx": -250, "wy": 108, "size_w": 52, "t_in": 2.08, "t_out": 3.55, "enter_mode": "pop_fade", "move_dur": 0.30, "float_amp": 5.0},
            {"id": "drop2", "shape": "water_drop", "wx": 226, "wy": 82, "size_w": 46, "t_in": 2.22, "t_out": 3.55, "enter_mode": "pop_fade", "move_dur": 0.30, "float_amp": 4.5},
            {"id": "drop3", "shape": "water_drop", "wx": 276, "wy": 146, "size_w": 56, "t_in": 2.36, "t_out": 3.55, "enter_mode": "pop_fade", "move_dur": 0.30, "float_amp": 5.5},
            # 2) 失水 (68%) 时涌现的 2 片排线叶片
            {"id": "leaf1", "shape": "leaf", "wx": -224, "wy": 146, "size_w": 62, "t_in": 3.98, "t_out": 5.42, "enter_mode": "drop_in", "drop_height": 42, "move_dur": 0.38},
            {"id": "leaf2", "shape": "leaf", "wx": 216, "wy": 136, "size_w": 56, "t_in": 4.14, "t_out": 5.42, "enter_mode": "drop_in", "drop_height": 42, "move_dur": 0.38, "spin_deg": 24},
            # 3) 围绕苹果的 3 串建筑排线葡萄 + 1 颗柑橘对照（100% 真实水果，无一个小人！）
            {
                "id": "grape_kyoho",
                "shape": "grape_cluster",
                "label": "巨峰葡萄",
                "label_side": "left",
                "angle_deg": 190,
                "radius_frac": 0.88,
                "size_w": 92,
                "t_in": 8.28,
                "enter_mode": "drop_in",
                "move_dur": 0.44,
                "label_delay": 0.16,
                "bubbles": [
                    {"text": "含水量 81%", "t_in": 10.05, "t_out": 12.52, "dim_after": 11.25, "dim_opacity": 0.78, "offset_x": 10, "head_gap": 14},
                ],
            },
            {
                "id": "grape_green",
                "shape": "grape_cluster",
                "label": "青提",
                "label_side": "right",
                "angle_deg": 328,
                "radius_frac": 0.86,
                "size_w": 86,
                "t_in": 8.68,
                "enter_mode": "drop_in",
                "move_dur": 0.44,
                "label_delay": 0.16,
                "bubbles": [
                    {"text": "糖度约 16%", "t_in": 11.22, "t_out": 12.52, "head_gap": 14},
                ],
            },
            {
                "id": "grape_small",
                "shape": "grape_cluster",
                "label": "红提",
                "label_side": "right",
                "angle_deg": 24,
                "radius_frac": 0.88,
                "size_w": 84,
                "t_in": 9.04,
                "enter_mode": "drop_in",
                "move_dur": 0.44,
                "label_delay": 0.16,
            },
            {
                "id": "citrus_ref",
                "shape": "citrus",
                "label": "柑橘对照",
                "label_side": "left",
                "angle_deg": 134,
                "radius_frac": 0.86,
                "size_w": 74,
                "t_in": 9.36,
                "enter_mode": "slide_out",
                "start_wx": -85,
                "start_wy": 120,
                "move_dur": 0.48,
                "label_delay": 0.14,
            },
        ],
        "connections": [
            {"from": "apple_hero", "to": "grape_kyoho", "t_in": 8.85, "draw_dur": 0.50, "dashed": True, "pulse_speed": 0.55, "arc_lift": 18, "opacity": 0.68},
            {"from": "apple_hero", "to": "grape_green", "t_in": 9.15, "draw_dur": 0.50, "dashed": True, "pulse_speed": 0.50, "pulse_offset": 0.3, "arc_lift": 22, "opacity": 0.65},
            {"from": "apple_hero", "to": "grape_small", "t_in": 9.40, "draw_dur": 0.50, "dashed": True, "pulse_speed": 0.48, "pulse_offset": 0.6, "arc_lift": -10, "opacity": 0.62},
            {"from": "apple_hero", "to": "citrus_ref", "t_in": 9.65, "draw_dur": 0.45, "dashed": True, "pulse_speed": 0.42, "opacity": 0.52},
        ],
    }


def build_exp02_orbit_satellites() -> Dict[str, Any]:
    """实验 02（L2 终极宏观泛化）：近地轨道卫星与地球 — 同心轨道 + 火箭弧线升空 + 卫星公转 + 雷达脉冲通信网！"""
    return {
        "title": "实验02：近地轨道卫星与地球",
        "level": "L2 宏观泛化（非滑块主线 · 轨道公转/火箭升空/信号脉冲）",
        "domain": "航天工程 / 物理通信",
        "formal_clean": True,
        "bg_mode": "solid_matte",
        "bg_rgb": [26, 29, 33],
        "bg_dot_grid": True,
        "duration": 14.0,
        "palette": "ice_blue",
        "depth_split_wy": 10.0,
        "stage": {
            "type": "concentric",
            "rx": 465,
            "cy": 16,
            "ring_alpha": 0.23,
            "rings": [
                {"rx": 295, "fill_alpha": 0.22, "ring_alpha": 0.27, "dashed": False, "ticks": False},
                {"rx": 465, "fill_alpha": 0.11, "ring_alpha": 0.20, "dashed": True, "ticks": True},
            ],
        },
        "camera": [
            {"t": 0.00, "cx": 0, "cy": -4, "zoom": 1.06},
            {"t": 1.30, "cx": 0, "cy": 0, "zoom": 0.94, "ease": "out_cubic"},
            {"t": 4.90, "cx": 0, "cy": 0, "zoom": 0.94},
            # 中段推镜：无缝演示从“纯概念球”切换为“71%海洋占比”
            {"t": 5.75, "cx": 0, "cy": -22, "zoom": 1.42, "ease": "in_out_cubic"},
            {"t": 7.65, "cx": 0, "cy": -22, "zoom": 1.42},
            # 拉远展示卫星星座与雷达脉冲网
            {"t": 8.40, "cx": 0, "cy": 4, "zoom": 0.91, "ease": "in_out_cubic"},
            {"t": 9.35, "cx": 0, "cy": 4, "zoom": 0.91},
            # 推摇左侧近地卫星
            {"t": 10.00, "cx": -125, "cy": -18, "zoom": 1.22, "ease": "in_out_cubic"},
            {"t": 10.85, "cx": -125, "cy": -18, "zoom": 1.22},
            # 横摇微拉带出右上同步卫星（双气泡同框）
            {"t": 11.55, "cx": 28, "cy": -44, "zoom": 1.06, "ease": "in_out_cubic"},
            {"t": 12.40, "cx": 28, "cy": -44, "zoom": 1.06},
            # 全局回中定格（卫星持续缓慢公转）
            {"t": 13.15, "cx": 0, "cy": 4, "zoom": 0.88, "ease": "out_cubic"},
            {"t": 14.00, "cx": 0, "cy": 4, "zoom": 0.88},
        ],
        "heroes": [
            {
                "id": "earth",
                "shape": "planet_earth",
                "palette": "ice_blue",
                "wx": 0.0,
                "wy": -22.0,
                "size_w": 244.0,
                "slanted_25d": True,
                # L2 跨模态无缝切换：先 solid 纯概念球 → 中段 71% 海洋切面 → 恢复 solid 纯概念球！
                "fill_mode_track": [
                    {"t": 0.00, "state": "solid"},
                    {"t": 5.05, "state": "vertical"},
                    {"t": 8.05, "state": "solid"},
                ],
                "value_min": 0.0,
                "value_max": 100.0,
                "value_format": "{v:.0f}%",
                "sub_label": "海洋占比",
                "font_scale": 0.86,
                "trim_track": [
                    {"t": 0.00, "v": 0.0},
                    {"t": 0.68, "v": 1.0, "ease": "out_cubic"},
                ],
                "fill_opacity_track": [
                    {"t": 0.55, "v": 0.0},
                    {"t": 1.00, "v": 0.92, "ease": "out_cubic"},
                ],
                "caliper_track": [
                    {"t": 0.00, "v": 0.0},
                    {"t": 5.10, "v": 0.0},
                    {"t": 5.45, "v": 0.95, "ease": "out_cubic"},
                    {"t": 7.65, "v": 0.95},
                    {"t": 8.00, "v": 0.0, "ease": "in_cubic"},
                ],
                "readout_opacity_track": [
                    {"t": 0.00, "v": 0.0},
                    {"t": 5.20, "v": 0.0},
                    {"t": 5.60, "v": 1.0, "ease": "out_cubic"},
                    {"t": 7.60, "v": 1.0},
                    {"t": 7.98, "v": 0.0, "ease": "in_cubic"},
                ],
                "hatch_track": [
                    {"t": 0.00, "v": 0.14},
                    {"t": 5.40, "v": 0.26, "ease": "out_cubic"},
                    {"t": 8.20, "v": 0.16, "ease": "out_cubic"},
                ],
                "value_track": [
                    {"t": 0.00, "v": 100.0},
                    {"t": 5.05, "v": 98.0},
                    {"t": 5.95, "v": 71.0, "ease": "overshoot", "overshoot": 0.13},
                    {"t": 7.65, "v": 71.0},
                    {"t": 8.05, "v": 100.0, "ease": "out_cubic"},
                ],
                "badges": [
                    {"text": "近地 LEO", "nx": -0.60, "ny": 0.42, "font_size": 13.5, "t_in": 6.10, "t_out": 7.58},
                    {"text": "同步 GEO", "nx": 0.62, "ny": 0.44, "font_size": 13.5, "t_in": 6.46, "t_out": 7.58},
                    {"text": "电离层", "nx": -0.48, "ny": -0.66, "font_size": 13.5, "t_in": 6.82, "t_out": 7.58},
                ],
            }
        ],
        "objects": [
            # 动词具象化：火箭沿弧线从左下发射升空入轨！（带实时姿态偏转 spin_track）
            {
                "id": "rocket",
                "shape": "rocket",
                "label": "运载火箭",
                "label_side": "bottom",
                "size_w": 68,
                "t_in": 1.25,
                "enter_mode": "float_in",
                "move_dur": 0.35,
                "show_shadow": False,
                "pos_track": [
                    {"t": 1.25, "wx": -430, "wy": 250},
                    {"t": 3.40, "wx": -248, "wy": 152, "ease": "out_cubic", "arc_lift": 72},
                    {"t": 14.00, "wx": -248, "wy": 152},
                ],
                "spin_track": [
                    {"t": 1.25, "v": -34.0},
                    {"t": 3.40, "v": -52.0, "ease": "out_cubic"},
                    {"t": 14.00, "v": -48.0},
                ],
                "float_amp": 6.0,
            },
            # 内轨 LEO 近地卫星（持续真实公转！）
            {
                "id": "sat_leo",
                "shape": "satellite",
                "label": "近地卫星",
                "label_side": "left",
                "orbit_rx": 295,
                "angle_deg": 182,
                "orbit_speed_deg": 4.2,
                "size_w": 84,
                "t_in": 2.45,
                "enter_mode": "pop_fade",
                "move_dur": 0.40,
                "show_shadow": False,
                "float_amp": 4.0,
                "bubbles": [
                    {"text": "延迟仅 25ms", "t_in": 9.68, "t_out": 12.50, "dim_after": 11.15, "dim_opacity": 0.78, "head_gap": 14},
                ],
            },
            # 外轨 GEO 同步卫星（慢速公转）
            {
                "id": "sat_geo",
                "shape": "satellite",
                "label": "同步卫星",
                "label_side": "right",
                "orbit_rx": 465,
                "angle_deg": 328,
                "orbit_speed_deg": 1.4,
                "size_w": 88,
                "t_in": 3.05,
                "enter_mode": "pop_fade",
                "move_dur": 0.42,
                "show_shadow": False,
                "float_amp": 3.5,
                "bubbles": [
                    {"text": "覆盖 1/3 地球", "t_in": 11.12, "t_out": 12.50, "head_gap": 14},
                ],
            },
            # 第三颗中继卫星（右下方轨道公转）
            {
                "id": "sat_relay",
                "shape": "satellite",
                "label": "中继星",
                "label_side": "right",
                "orbit_rx": 465,
                "angle_deg": 14,
                "orbit_speed_deg": 2.2,
                "size_w": 72,
                "t_in": 3.55,
                "enter_mode": "pop_fade",
                "move_dur": 0.40,
                "show_shadow": False,
                "float_amp": 3.5,
            },
            # 地面雷达接收站（锚定地面投影）
            {
                "id": "radar",
                "shape": "radar_dish",
                "label": "地面站",
                "label_side": "bottom",
                "wx": 236,
                "wy": 196,
                "size_w": 78,
                "t_in": 2.10,
                "enter_mode": "drop_in",
                "move_dur": 0.45,
                "show_shadow": True,
            },
        ],
        "connections": [
            {"from": "radar", "to": "sat_geo", "t_in": 3.55, "draw_dur": 0.55, "dashed": True, "pulse_speed": 0.65, "pulse_count": 2, "arc_lift": 24, "opacity": 0.78},
            {"from": "sat_geo", "to": "sat_leo", "t_in": 3.90, "draw_dur": 0.55, "dashed": True, "pulse_speed": 0.58, "pulse_count": 2, "arc_lift": 45, "opacity": 0.76},
            {"from": "sat_leo", "to": "earth", "t_in": 4.15, "draw_dur": 0.40, "dashed": False, "pulse_speed": 0.90, "pulse_count": 1, "opacity": 0.80, "arrow": True},
            {"from": "radar", "to": "sat_relay", "t_in": 4.30, "draw_dur": 0.45, "dashed": True, "pulse_speed": 0.52, "opacity": 0.62},
            {"from": "rocket", "to": "sat_leo", "t_in": 3.35, "t_out": 5.30, "draw_dur": 0.40, "dashed": True, "pulse_speed": 0.75, "opacity": 0.55, "arrow": True},
        ],
    }


def build_exp03_gpu_cooling() -> Dict[str, Any]:
    """实验 03（L2 终极宏观泛化）：双主角并列联动 + 工程底座非圆桌 + 加速旋转齿轮 + 火焰 + 因果脉冲流 + 自定义 SVG 路径探头！"""
    # 现场用标准 SVG `<path d="...">` 定义一个引擎原本没有的“温度传感器探头”！
    custom_thermometer_svg = {
        "name": "thermometer_svg",
        "svg_path": "M -0.18,0.88 C -0.18,0.98 0.18,0.98 0.18,0.88 L 0.18,-0.18 C 0.44,-0.30 0.52,-0.62 0.34,-0.84 C 0.16,-1.04 -0.16,-1.04 -0.34,-0.84 C -0.52,-0.62 -0.44,-0.30 -0.18,-0.18 Z",
        "detail_svg_paths": [
            {"d": "M 0,0.46 L 0,-0.56", "weight": 0.85, "alpha": 0.92},
            {"d": "M 0.28,0.62 L 0.50,0.62 M 0.28,0.34 L 0.46,0.34 M 0.28,0.06 L 0.50,0.06", "weight": 0.60, "alpha": 0.78},
        ],
        "aspect": 0.62,
        "auto_normalize": True,
    }
    return {
        "title": "实验03：GPU芯片算力与液冷散热",
        "level": "L2 宏观泛化（双主角并列 · 非圆桌工程底座 · 旋转齿轮 · 自定义SVG路径）",
        "domain": "人工智能硬件 / 算力基建",
        "formal_clean": True,
        "bg_mode": "solid_matte",
        "bg_rgb": [27, 28, 30],
        "bg_dot_grid": True,
        "duration": 14.0,
        "palette": "amber_gold",
        "depth_split_wy": 25.0,
        # 彻底不用椭圆圆桌！改用 2.5D 倾斜工程底座线框板
        "stage": {"type": "flow_grid", "hw": 495, "hd": 168, "cy": 42, "ring_alpha": 0.24, "fill_alpha": 0.25},
        "camera": [
            {"t": 0.00, "cx": 0, "cy": 0, "zoom": 0.98},
            {"t": 1.30, "cx": 0, "cy": 0, "zoom": 0.94, "ease": "out_cubic"},
            {"t": 5.30, "cx": 0, "cy": 0, "zoom": 0.94},
            # 推镜聚焦左侧过热 GPU 芯片（+ 三角微标签）
            {"t": 6.15, "cx": -162, "cy": -16, "zoom": 1.40, "ease": "in_out_cubic"},
            {"t": 7.80, "cx": -162, "cy": -16, "zoom": 1.40},
            # 一镜横摇至右侧液冷模块（双主角对话！）
            {"t": 8.60, "cx": 155, "cy": -42, "zoom": 1.34, "ease": "in_out_cubic"},
            {"t": 10.20, "cx": 155, "cy": -42, "zoom": 1.34},
            # 拉远回中：展示 电力 -> GPU -> 液冷 -> 云端/机柜 全链路稳态！
            {"t": 11.15, "cx": 0, "cy": -6, "zoom": 0.89, "ease": "in_out_cubic"},
            {"t": 14.00, "cx": 0, "cy": -6, "zoom": 0.89},
        ],
        "heroes": [
            # 主角 1（主强调色：琥珀暖金）：GPU 芯片
            {
                "id": "gpu",
                "shape": "gpu_chip",
                "palette": "amber_gold",
                "wx": -168.0,
                "wy": -10.0,
                "size_w": 224.0,
                "fill_mode": "vertical",
                "value_min": 0.0,
                "value_max": 100.0,
                "value_format": "{v:.0f}%",
                "sub_label": "GPU 负载",
                "font_scale": 0.84,
                "label": "GPU 核心",
                "label_t_in": 0.82,
                "trim_track": [{"t": 0.00, "v": 0.0}, {"t": 0.56, "v": 1.0, "ease": "out_cubic"}],
                "fill_opacity_track": [{"t": 0.45, "v": 0.0}, {"t": 0.85, "v": 1.0, "ease": "out_cubic"}],
                "caliper_track": [{"t": 1.65, "v": 0.0}, {"t": 1.95, "v": 0.88, "ease": "out_cubic"}],
                "hatch_track": [{"t": 0.00, "v": 0.22}, {"t": 14.00, "v": 0.25}],
                # 94% 过热触发微震！
                "jitter_windows": [{"t0": 3.25, "t1": 5.15, "amp": 2.6}],
                "value_track": [
                    {"t": 0.00, "v": 45.0},
                    {"t": 2.00, "v": 45.0},
                    {"t": 3.15, "v": 94.0, "ease": "in_out_cubic"},
                    {"t": 5.20, "v": 94.0},
                    # 液冷介入后过冲回稳：94% -> 69% -> 72%
                    {"t": 6.30, "v": 72.0, "ease": "overshoot", "overshoot": 0.14},
                    {"t": 14.00, "v": 72.0},
                ],
                "badges": [
                    {"text": "算力", "nx": -0.58, "ny": 0.42, "font_size": 12.8, "t_in": 6.32, "t_out": 7.72},
                    {"text": "功耗", "nx": 0.58, "ny": 0.44, "font_size": 12.8, "t_in": 6.66, "t_out": 7.72},
                    {"text": "热墙", "nx": 0.56, "ny": -0.66, "font_size": 12.8, "t_in": 7.00, "t_out": 7.72},
                ],
                "bubbles": [
                    {"text": "满载热流密度飙升", "t_in": 3.30, "t_out": 5.30, "head_gap": 16},
                ],
            },
            # 主角 2（次强调色：低饱和银灰蓝，保持视觉焦点唯一！）：液冷散热器
            {
                "id": "cooler",
                "shape": "cooling_unit",
                "palette": "steel_slate",
                "wx": 158.0,
                "wy": -46.0,
                "size_w": 196.0,
                "fill_mode": "vertical",
                "value_min": 0.0,
                "value_max": 100.0,
                "value_format": "{v:.0f}%",
                "sub_label": "散热余量",
                "font_scale": 0.84,
                "label": "液冷模块",
                "label_t_in": 1.12,
                "trim_track": [{"t": 0.28, "v": 0.0}, {"t": 0.84, "v": 1.0, "ease": "out_cubic"}],
                "fill_opacity_track": [{"t": 0.72, "v": 0.0}, {"t": 1.10, "v": 1.0, "ease": "out_cubic"}],
                "caliper_track": [{"t": 1.85, "v": 0.0}, {"t": 2.15, "v": 0.78, "ease": "out_cubic"}],
                "hatch_track": [{"t": 0.00, "v": 0.24}, {"t": 14.00, "v": 0.24}],
                "value_track": [
                    {"t": 0.00, "v": 38.0},
                    {"t": 2.25, "v": 38.0},
                    {"t": 3.45, "v": 88.0, "ease": "in_out_cubic"},
                    {"t": 8.40, "v": 88.0},
                    {"t": 9.35, "v": 64.0, "ease": "overshoot", "overshoot": 0.14},
                    {"t": 14.00, "v": 64.0},
                ],
                "bubbles": [
                    {"text": "液冷压住 64% 稳态", "t_in": 8.85, "t_out": 10.45, "head_gap": 18},
                ],
            },
        ],
        "objects": [
            # 输入端：高压电力（闪电）
            {"id": "power", "shape": "lightning", "label": "供电", "label_side": "bottom", "wx": -445, "wy": 108, "size_w": 66, "t_in": 1.05, "enter_mode": "drop_in", "move_dur": 0.40},
            # 现场自定义 SVG `<path>` 温度传感器探头！
            {"id": "sensor", "shape": custom_thermometer_svg, "label": "温感探头", "label_side": "left", "wx": -372, "wy": -128, "size_w": 52, "t_in": 1.45, "enter_mode": "drop_in", "move_dur": 0.42},
            # 过热 94% 时涌现的 3 朵排线火焰
            {"id": "fl1", "shape": "flame", "wx": -250, "wy": 192, "size_w": 46, "t_in": 3.22, "t_out": 5.55, "enter_mode": "pop_fade", "move_dur": 0.26, "float_amp": 4.0},
            {"id": "fl2", "shape": "flame", "wx": -175, "wy": 212, "size_w": 52, "t_in": 3.34, "t_out": 5.55, "enter_mode": "pop_fade", "move_dur": 0.26, "float_amp": 4.5},
            {"id": "fl3", "shape": "flame", "wx": -102, "wy": 186, "size_w": 44, "t_in": 3.46, "t_out": 5.55, "enter_mode": "pop_fade", "move_dur": 0.26, "float_amp": 4.0},
            # 动态旋转散热齿轮（过热段自动加速旋转！）
            {
                "id": "fan_gear",
                "shape": "gear",
                "label": "循环泵",
                "label_side": "bottom",
                "wx": 12,
                "wy": 196,
                "size_w": 68,
                "t_in": 1.35,
                "enter_mode": "pop_fade",
                "move_dur": 0.36,
                "spin_track": [
                    {"t": 0.0, "v": 0.0},
                    {"t": 2.5, "v": 75.0, "ease": "linear"},
                    {"t": 6.5, "v": 520.0, "ease": "in_out_cubic"},
                    {"t": 14.0, "v": 820.0, "ease": "linear"},
                ],
            },
            # 输出端：云端算力 + 服务器机柜
            {"id": "cloud", "shape": "cloud_node", "label": "云端集群", "label_side": "right", "wx": 405, "wy": -128, "size_w": 92, "t_in": 1.55, "enter_mode": "pop_fade", "move_dur": 0.42, "float_amp": 3.5},
            {"id": "rack", "shape": "server_rack", "label": "机柜节点", "label_side": "right", "wx": 424, "wy": 142, "size_w": 68, "t_in": 1.75, "enter_mode": "drop_in", "move_dur": 0.42},
        ],
        "connections": [
            {"from": "power", "to": "gpu", "palette": "amber_gold", "t_in": 1.50, "draw_dur": 0.45, "dashed": False, "pulse_speed": 0.95, "pulse_count": 2, "arrow": True, "opacity": 0.85},
            {"from": "sensor", "to": "gpu", "palette": "amber_gold", "t_in": 1.85, "draw_dur": 0.40, "dashed": True, "pulse_speed": 0.55, "opacity": 0.65},
            {"from": "gpu", "to": "cooler", "palette": "amber_gold", "t_in": 2.15, "draw_dur": 0.50, "dashed": False, "pulse_speed": 0.85, "pulse_count": 2, "arc_lift": 36, "arrow": True, "opacity": 0.86},
            {"from": "cooler", "to": "fan_gear", "palette": "steel_slate", "t_in": 2.40, "draw_dur": 0.45, "dashed": True, "pulse_speed": 0.72, "opacity": 0.70},
            {"from": "fan_gear", "to": "gpu", "palette": "steel_slate", "t_in": 2.60, "draw_dur": 0.45, "dashed": True, "pulse_speed": 0.72, "arrow": True, "opacity": 0.70},
            {"from": "cooler", "to": "cloud", "palette": "steel_slate", "t_in": 2.80, "draw_dur": 0.45, "dashed": True, "pulse_speed": 0.60, "arc_lift": 18, "arrow": True, "opacity": 0.72},
            {"from": "cooler", "to": "rack", "palette": "steel_slate", "t_in": 2.95, "draw_dur": 0.45, "dashed": True, "pulse_speed": 0.56, "arrow": True, "opacity": 0.68},
        ],
    }


def build_combined_sheet(entries: List[Dict[str, Any]], out_jpg: str) -> str:
    cols = 6
    tw, th = 384, 216
    pad, lh, rh, top_h = 6, 25, 34, 78
    W = pad + cols * (tw + pad)
    H = top_h + len(entries) * (rh + th + lh + pad) + pad
    sheet = Image.new("RGB", (W, H), (12, 14, 16))
    dr = ImageDraw.Draw(sheet)
    ft, fs, fr, fl = get_font(25, "bold"), get_font(15, "reg"), get_font(17, "bold"), get_font(13, "reg")
    dr.text((16, 12), "「用线框表达动画」v2 · 三题材万物泛化关键帧合集（18 帧 · 零小人/零电池模板替换）", fill=(240, 246, 250), font=ft)
    dr.text((16, 46), "统一双材质线框语法：Material A 任意凹/曲线/SVG 2.5D 发光玻璃体 × Material B 自动左上光钢笔排线物体 | 纯色非渐变暗底 · 零水印 · 零字幕 · 零音轨", fill=(182, 190, 198), font=fs)

    yc = top_h
    for ent in entries:
        dr.rectangle([pad, yc, W - pad, yc + rh - 2], fill=(22, 25, 29))
        dr.text((16, yc + 6), ent["row_label"], fill=ent["accent"], font=fr)
        yr = yc + rh
        cap = cv2.VideoCapture(ent["mp4"])
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        for ci, (ts, tag) in enumerate(ent["picks"]):
            x = pad + ci * (tw + pad)
            fi = max(0, min(total - 1, int(round(ts * fps))))
            cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
            ok, bgr = cap.read()
            if ok:
                im = Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)).resize((tw, th), Image.Resampling.LANCZOS)
                sheet.paste(im, (x, yr))
            dr.rectangle([x, yr + th, x + tw, yr + th + lh], fill=(24, 27, 30))
            dr.text((x + 6, yr + th + 4), f"t={ts:05.2f}s | {tag}", fill=(204, 212, 220), font=fl)
        cap.release()
        yc = yr + th + lh + pad
    sheet.save(out_jpg, quality=93)
    print(f"[OK] 合集拼图: {out_jpg} ({W}x{H})")
    return out_jpg


def run_preview() -> None:
    tmp = os.path.join(EXP_ROOT, "_preview_tmp")
    os.makedirs(tmp, exist_ok=True)
    picks = [
        ("p1_apple_drops.png", build_exp01_apple_grape(), 2.80, 1280, 720),
        ("p1_apple_badges.png", build_exp01_apple_grape(), 7.35, 1280, 720),
        ("p1_apple_grapes.png", build_exp01_apple_grape(), 12.10, 1280, 720),
        ("p2_earth_orbit.png", build_exp02_orbit_satellites(), 4.55, 1280, 720),
        ("p2_earth_71pct.png", build_exp02_orbit_satellites(), 7.20, 1280, 720),
        ("p2_earth_bubbles.png", build_exp02_orbit_satellites(), 12.00, 1280, 720),
        ("p3_gpu_overheat.png", build_exp03_gpu_cooling(), 4.40, 1280, 720),
        ("p3_gpu_steady.png", build_exp03_gpu_cooling(), 12.80, 1280, 720),
        ("p1_apple_portrait_9x16.png", build_exp01_apple_grape(), 13.40, 720, 1280),
    ]
    t0 = time.time()
    for fn, sp, ts, w, h in picks:
        im = render_frame(sp, ts, w, h, ssaa=1.5)
        Image.fromarray(im).save(os.path.join(tmp, fn))
        print(f"Saved {fn} ({w}x{h})")
    print(f"Preview {len(picks)} frames took {time.time()-t0:.2f}s")


def run_all() -> None:
    jobs = [
        {
            "dir": os.path.join(EXP_ROOT, "实验01_苹果与葡萄含水量"),
            "name": "苹果与葡萄含水量",
            "spec": build_exp01_apple_grape(),
            "accent": (82, 240, 170),
            "times": [0.36, 1.00, 2.80, 4.65, 5.82, 6.50, 7.35, 8.70, 9.55, 10.75, 11.45, 12.10, 12.85, 13.40, 13.90],
            "tags": ["苹果描边", "86%亮相", "92%+水滴", "68%+叶片", "过冲89%", "回稳86%+标", "三角成分标", "葡萄落位", "脉冲连线", "巨峰气泡", "横摇过渡", "双气泡同框", "收标微拉", "全景定格", "终帧"],
            "row_label": "实验 01 [L1]｜植物营养《苹果与葡萄含水量》 · 翡翠绿 · 有机发光苹果 + 排线葡萄串/水滴/叶片（零小人）",
            "picks": [(0.36, "苹果trim-path"), (2.80, "92%+排线水滴"), (4.65, "68%+排线叶片"), (7.35, "86%三角成分标"), (12.10, "葡萄双气泡同框"), (13.60, "全景脉冲连线")],
        },
        {
            "dir": os.path.join(EXP_ROOT, "实验02_近地轨道卫星与地球"),
            "name": "近地轨道卫星与地球",
            "spec": build_exp02_orbit_satellites(),
            "accent": (90, 218, 255),
            "times": [0.38, 1.10, 1.95, 2.80, 3.65, 4.55, 5.60, 6.55, 7.25, 8.55, 10.40, 11.30, 12.05, 13.00, 13.85],
            "tags": ["地球描边", "纯概念球", "火箭升空", "LEO入轨", "GEO+雷达", "脉冲通信网", "切71%过冲", "海洋切面", "轨道微标签", "回归纯球", "LEO延迟", "弧线横摇", "双星同框", "全局微拉", "公转定格"],
            "row_label": "实验 02 [L2]｜航天通信《近地轨道卫星与地球》 · 电光冰蓝 · 同心轨道 + 火箭弧线升空 + 卫星公转 + 信号脉冲",
            "picks": [(0.38, "地球trim-path"), (2.25, "火箭弧线升空"), (4.55, "卫星公转+脉冲网"), (7.25, "切换71%海洋标"), (12.05, "双星气泡同框"), (13.65, "回归纯概念球")],
        },
        {
            "dir": os.path.join(EXP_ROOT, "实验03_芯片算力与液冷散热"),
            "name": "芯片算力与液冷散热",
            "spec": build_exp03_gpu_cooling(),
            "accent": (255, 202, 86),
            "times": [0.35, 0.95, 1.85, 2.85, 3.85, 4.65, 5.95, 6.65, 7.35, 8.85, 9.65, 10.80, 11.80, 12.80, 13.85],
            "tags": ["双主角描边", "双体块亮相", "SVG探头+流", "负载爬升", "94%过热+火", "热墙微震", "过冲69%", "GPU特写", "三角微标", "横摇液冷", "64%稳态标", "拉远全景", "齿轮旋转", "全链路流", "终帧"],
            "row_label": "实验 03 [L2]｜算力硬件《GPU芯片与液冷散热》 · 琥珀金+银蓝双主角 · 工程底座(非圆桌) · 旋转齿轮 · SVG探头",
            "picks": [(0.38, "双主角描边"), (4.45, "94%过热+火焰"), (7.35, "GPU特写+标"), (9.65, "横摇液冷模块"), (12.00, "齿轮+SVG探头"), (13.65, "因果脉冲全景")],
        },
    ]

    all_qa = []
    for jb in jobs:
        os.makedirs(jb["dir"], exist_ok=True)
        sp_path = os.path.join(jb["dir"], "scene_spec.json")
        mp4_path = os.path.join(jb["dir"], f"{jb['name']}.mp4")
        sh_path = os.path.join(jb["dir"], f"{jb['name']}_15帧拼图.jpg")
        qa_path = os.path.join(jb["dir"], "qa_report.json")
        jb["mp4"] = mp4_path

        with open(sp_path, "w", encoding="utf-8") as f:
            json.dump(jb["spec"], f, ensure_ascii=False, indent=2)

        render_video(jb["spec"], mp4_path, width=1280, height=720, fps=30, ssaa=1.5, crf=17)
        make_contact_sheet(
            mp4_path, sh_path,
            title=f"{jb['spec']['title']} | 15关键帧拼图",
            subtitle=f"{jb['spec']['level']}  |  领域：{jb['spec']['domain']}  |  1280x720@30fps 无水印/无字幕/无音轨/纯色非渐变",
            times=jb["times"], cols=5, accent_rgb=jb["accent"], tags=jb["tags"],
        )
        rep = audit_scene_and_video(jb["spec"], mp4_path, w=1280, h=720)
        with open(qa_path, "w", encoding="utf-8") as f:
            json.dump(rep, f, ensure_ascii=False, indent=2)
        all_qa.append(rep)
        print(f"[QA {'PASS' if rep['passed'] else 'FAIL'}] {jb['name']}: spread={rep['bg_spread']}, audio={rep['video'].get('audio_streams')}, overlap={rep['overlap_hits']}, edge={rep['edge_hits']}, issues={len(rep['issues'])}")
        for it in rep["issues"]:
            print("   ", it)

    # 额外输出 9:16 竖屏适配样张（实验 01 1080x1920 关键帧校验）
    p_dir = os.path.join(EXP_ROOT, "实验01_苹果与葡萄含水量")
    sp1 = build_exp01_apple_grape()
    p_frames = []
    for ts, tag in [(2.80, "92%水滴"), (7.35, "86%成分标"), (13.40, "苹果+葡萄全景")]:
        im = render_frame(sp1, ts, 540, 960, ssaa=1.5)
        p_frames.append((im, ts, tag))
    pw, ph, pad, hh, lh = 360, 640, 10, 62, 26
    ps = Image.new("RGB", (pad + 3 * (pw + pad), hh + ph + lh + pad), (14, 16, 18))
    dr = ImageDraw.Draw(ps)
    dr.text((14, 12), "9:16 竖屏双画幅适配验证｜实验01《苹果与葡萄含水量》", fill=(82, 240, 170), font=get_font(22, "bold"))
    dr.text((14, 38), "camera_portrait 独立安全缩放，主体与周边水果完整居中无裁切", fill=(205, 212, 218), font=get_font(14, "reg"))
    for i, (im, ts, tag) in enumerate(p_frames):
        x = pad + i * (pw + pad)
        ps.paste(Image.fromarray(im).resize((pw, ph), Image.Resampling.LANCZOS), (x, hh))
        dr.rectangle([x, hh + ph, x + pw, hh + ph + lh], fill=(24, 27, 30))
        dr.text((x + 8, hh + ph + 5), f"9:16 | t={ts:05.2f}s | {tag}", fill=(202, 210, 218), font=get_font(13, "reg"))
    ps.save(os.path.join(p_dir, "竖屏9x16_双画幅适配验证.jpg"), quality=92)
    print("[OK] 已生成 9:16 竖屏适配验证拼图")

    # 生成三题材合集总拼图 -> 参考帧/三题材关键帧拼图.jpg
    os.makedirs(REF_FRAMES, exist_ok=True)
    build_combined_sheet(jobs, os.path.join(REF_FRAMES, "三题材关键帧拼图.jpg"))

    # 将原创代表成片复制到 参考视频/（严格遵守版权规则：不直接搬运原UP主视频！）
    os.makedirs(REF_VIDEOS, exist_ok=True)
    shutil.copy2(jobs[0]["mp4"], os.path.join(REF_VIDEOS, "苹果与葡萄含水量_代表成片.mp4"))

    # 清理临时预览目录
    tmp = os.path.join(EXP_ROOT, "_preview_tmp")
    if os.path.isdir(tmp):
        shutil.rmtree(tmp)


if __name__ == "__main__":
    if "--preview" in sys.argv:
        run_preview()
    else:
        run_all()
