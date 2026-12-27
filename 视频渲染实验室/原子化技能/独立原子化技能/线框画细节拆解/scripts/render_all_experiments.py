# -*- coding: utf-8 -*-
"""Generate sample 4-part .obj + 4 cross-domain scene_spec.json files, render all
original formal MP4 videos (plus 9:16 portrait adaptation), run qa_check.py,
build 15-frame contact sheets, combined cross-domain montage, and sync representative video.
"""
import argparse
import json
import os
import shutil
import sys
from PIL import Image, ImageDraw

SKILL_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CODE_DIR = os.path.join(SKILL_ROOT, "复现代码")
EXP_ROOT = os.path.join(SKILL_ROOT, "实验文件夹")
REF_VID_DIR = os.path.join(SKILL_ROOT, "参考视频")
REF_FRM_DIR = os.path.join(SKILL_ROOT, "参考帧")
sys.path.insert(0, CODE_DIR)
sys.path.insert(0, os.path.dirname(__file__))

from mesh_core import write_sample_turbine_rotor_obj
from qa_check import run_qa
from scene_runner import RENDERERS, load_presets, render_video
from contact_sheets import build_sheet, sample_video_contact_sheet, _load_font
import cv2


def _margin_rows(hi: int = 95, lo: int = 75):
    out = []
    for p in range(hi, lo - 1, -1):
        val = 100.0 / float(p)
        if p == 80:
            s = "1.25"
        else:
            s = f"{val:.9f}"
        out.append([str(p), s])
    return out


def build_specs():
    rows_21 = _margin_rows(95, 75)
    rows_26 = _margin_rows(95, 70)

    exp1 = {
        "title": "航空涡扇发动机线框拆解与冗余分析",
        "palette": "emerald_cad",
        "width": 1280,
        "height": 720,
        "fps": 30,
        "ssaa": 1.5,
        "bg_mode": "solid_matte",
        "shots": [
            {
                "id": "s1_macro_hangar",
                "mode": "macro_cutaway",
                "palette": "emerald_cad",
                "duration": 7.2,
                "facility_theme": "hangar",
                "cables": True,
                "exterior_labels": [
                    {"text": "气压试验球", "anchor_3d": [-0.65, 1.35, 1.48], "lift_px": 78, "show": [0.25, 1.45]},
                    {"text": "消声排气塔", "anchor_3d": [1.85, 2.35, 2.75], "lift_px": 56, "show": [0.55, 1.45]},
                    {"text": "关键舱: 传感阵", "anchor_3d": [1.35, -0.45, 1.72], "lift_px": 74, "show": [1.15, 1.80], "accent": True},
                ],
                "array": {
                    "rows": 10, "cols": 10, "extra_cols": 1,
                    "core_label": "压气机传感模组",
                    "base_label": "需求 100 组",
                    "extra_label": "+10 组热备",
                },
                "timeline": {
                    "reveal_at": 1.55, "reveal_dur": 0.85,
                    "panel_window": [2.55, 4.65],
                    "capacity_track": [
                        {"t": 0.0, "v": 100.0}, {"t": 2.95, "v": 100.0},
                        {"t": 3.45, "v": 80.0, "ease": "out_cubic"}, {"t": 7.2, "v": 80.0},
                    ],
                    "stress_window": [4.70, 5.55],
                    "scan_window": [5.60, 6.28],
                    "expand_at": 6.22,
                    "end_blur_at": 6.90,
                },
                "compare_panel": {
                    "title": "相同推力工况",
                    "left_label": "单组余量",
                    "right_label": "系统稳定性",
                    "ghost_label": "初始基准 100%",
                    "right_value": 100,
                },
            },
            {
                "id": "s2_fadec_telemetry",
                "mode": "device_telemetry",
                "palette": "emerald_cad",
                "duration": 5.4,
                "device_theme": "turbofan_pod",
                "transition_in": {"type": "defocus_dissolve", "duration": 0.36},
                "scan_in_window": [0.15, 0.88],
                "lift_window": [1.00, 3.05],
                "fill_track": [
                    {"t": 0.0, "v": 0.0}, {"t": 1.15, "v": 0.0},
                    {"t": 1.72, "v": 1.0, "ease": "in_out_cubic"},
                    {"t": 1.88, "v": 1.0},
                    {"t": 2.75, "v": 0.0, "ease": "linear"},
                    {"t": 5.4, "v": 0.0},
                ],
                "slice_stack": {
                    "start_t": 1.85, "end_t": 2.75,
                    "max_slices": 10, "max_value": 3640, "unit": "kN·s",
                    "unknown_label": "冲量: ? kN·s",
                },
                "scan_reset_window": [3.08, 3.55],
                "explode_at": 3.60,
                "chip_label": {"text": "FADEC 飞控核", "en": "CONTROL CORE"},
                "channels": [
                    {"text": "转速", "en": "RPM"},
                    {"text": "涡前温", "en": "EGT"},
                    {"text": "振动", "en": "VIB"},
                ],
            },
            {
                "id": "s3_blade_ortho_micro",
                "mode": "ortho_micro",
                "palette": "emerald_cad",
                "duration": 4.4,
                "transition_in": {"type": "cross_fade", "duration": 0.30},
                "blueprint_theme": "turbine_blade",
                "selected_part_title": "高压单晶叶片",
                "selected_part_sub": "HPT · STAGE 1",
                "micro_caption": "热障涂层结构 · TBC LAYER ▲",
                "defect_type": "cracks",
                "select_at": 0.40,
                "micro_at": 0.65,
                "tags_at": 2.15,
                "tags": ["TGO 氧化增厚", "热震微裂纹", "陶瓷层剥落", "高温蠕变", "气膜孔堵塞", "..."],
            },
        ],
    }

    exp2 = {
        "title": "云原生分布式数据库架构与容灾矩阵",
        "palette": "ice_cyan",
        "width": 1280,
        "height": 720,
        "fps": 30,
        "ssaa": 1.5,
        "bg_mode": "solid_matte",
        "shots": [
            {
                "id": "s1_formula_table",
                "mode": "formula_table",
                "palette": "emerald_cad",
                "duration": 6.6,
                "badge": {"text": "「容灾冗余系数」", "en": "Fault Margin Factor"},
                "formula_title": "系数的计算",
                "numerator": 100,
                "num_label": "目标算力",
                "operator": "÷",
                "denom_label": "可用节点 (%)",
                "result_label": "冗余系数",
                "card_open_at": 0.95,
                "demo_denoms": [{"t": 1.15, "v": 95}, {"t": 2.15, "v": 92}],
                "morph_at": 2.95,
                "fill_end_at": 4.25,
                "sweep_start_at": 4.45,
                "lock_at": 5.55,
                "lock_row_index": 15,
                "table_headers": ["可用节点 (%)", "冗余系数"],
                "table_rows": rows_26,
            },
            {
                "id": "s2_matrix_sync",
                "mode": "matrix_table_sync",
                "palette": "ice_cyan",
                "duration": 6.4,
                "transition_in": {"type": "cross_fade", "duration": 0.32},
                "table_title": "容灾冗余系数",
                "table_subtitle": "可用节点比例与副本配置",
                "table_footer": "系数 = 100 ÷ 可用节点 (%)",
                "table_headers": ["可用节点 (%)", "系数"],
                "table_rows": rows_21,
                "matrix": {
                    "shelves": 4, "rows": 5, "cols": 5,
                    "base_label": "基准节点: 1",
                    "extra_prefix": "冗余副本: ",
                    "ground_caption": "标准集群 · BASE CLUSTER ▲",
                },
                "row_track": [
                    {"t": 0.0, "v": 0.0},
                    {"t": 1.55, "v": 0.0},
                    {"t": 2.65, "v": 20.0, "ease": "in_out_cubic"},
                    {"t": 3.85, "v": 20.0},
                    {"t": 4.85, "v": 10.0, "ease": "in_out_cubic"},
                    {"t": 6.4, "v": 10.0},
                ],
                "note_tags": [
                    {"t0": 2.75, "t1": 3.78, "text": "无限循环 1.333...", "stress": False},
                    {"t0": 5.05, "t1": 6.35, "text": "长小数难心算", "stress": True},
                ],
            },
            {
                "id": "s3_tower_scale",
                "mode": "tower_compare",
                "palette": "amber_cyan",
                "duration": 4.2,
                "transition_in": {"type": "cross_fade", "duration": 0.30},
                "floors": 8,
                "falling_sheets": True,
                "show_scale_human": True,
                "floating_glyphs": ["TB", "WAL", "IO", "99%", "Δ", "TX"],
                "left_label": "120 TB 日志堆",
                "right_label": "8 层机房等高",
                "height_track": [
                    {"t": 0.0, "v": 0.25},
                    {"t": 2.65, "v": 8.0, "ease": "in_out_cubic"},
                    {"t": 4.2, "v": 8.0},
                ],
            },
        ],
    }

    exp3 = {
        "title": "心肌微循环与冠状动脉支架三维解剖",
        "palette": "bio_teal",
        "width": 1280,
        "height": 720,
        "fps": 30,
        "ssaa": 1.5,
        "bg_mode": "solid_matte",
        "shots": [
            {
                "id": "s1_coronary_3d",
                "mode": "device_telemetry",
                "palette": "bio_teal",
                "duration": 6.4,
                "device_theme": "coronary_vessel",
                "scan_in_window": [0.20, 1.35],
                "lift_window": [1.55, 3.65],
                "slice_stack": {
                    "start_t": 1.65, "end_t": 3.25,
                    "max_slices": 9, "max_value": 72, "unit": "mL",
                },
                "scan_reset_window": [3.70, 4.25],
                "explode_at": 4.30,
                "chip_label": {"text": "FFR 微压探头", "en": "PRESSURE NODE"},
                "channels": [
                    {"text": "血流速", "en": "FLOW VEL"},
                    {"text": "跨斑压差", "en": "DELTA P"},
                    {"text": "微循环氧", "en": "SPO2"},
                ],
            },
            {
                "id": "s2_stent_micro",
                "mode": "ortho_micro",
                "palette": "bio_teal",
                "duration": 4.8,
                "transition_in": {"type": "cross_fade", "duration": 0.30},
                "blueprint_theme": "coronary_stent",
                "selected_part_title": "支架支撑段",
                "selected_part_sub": "LAD · 3.0 MM",
                "micro_caption": "血管内膜层叠 · INTIMA ▲",
                "defect_type": "plaque",
                "select_at": 0.42,
                "micro_at": 0.68,
                "tags_at": 2.35,
                "tags": ["内皮细胞损伤", "脂质核心沉积", "纤维帽变薄", "平滑肌增生", "管腔再狭窄", "..."],
            },
        ],
    }

    exp4 = {
        "title": "外部OBJ三维建模自动线框化剖切演示",
        "palette": "amber_gold",
        "width": 1280,
        "height": 720,
        "fps": 30,
        "ssaa": 1.5,
        "bg_mode": "solid_matte",
        "shots": [
            {
                "id": "s1_obj_rotor",
                "mode": "obj_teardown",
                "palette": "amber_gold",
                "duration": 7.0,
                "title_badge": {"text": "涡轮转子三维拆解", "en": "EXTERNAL OBJ CAD"},
                "model": {
                    "obj_path": "presets/sample_turbine_rotor.obj",
                    "target_extent": 4.15,
                    "crease_angle_deg": 23.0,
                    "show_silhouette": True,
                    "part_styles": {
                        "casing_outer": {"role": "shell", "mat": "wire_bright", "explode": [0.0, 0.0, 1.32], "label": "钛合金外机匣", "fill_alpha": 0.10, "glow": 0.06},
                        "rotor_blades": {"role": "core", "mat": "glow_primary", "explode": [0.0, 0.0, 0.22], "label": "16片单晶叶片", "fill_alpha": 0.16, "glow": 0.44, "line_w": 1.15},
                        "center_shaft": {"role": "inner", "mat": "glow_secondary", "explode": [0.0, 0.0, -0.45], "label": "空心驱动主轴", "fill_alpha": 0.14, "glow": 0.42, "line_w": 1.15},
                        "bearing_ring": {"role": "inner", "mat": "wire_mid", "explode": [0.0, 0.0, -1.18], "label": "陶瓷滚珠轴承", "fill_alpha": 0.14, "glow": 0.08},
                    },
                },
                "camera": {
                    "mode": "persp",
                    "fov_deg": 34.0,
                    "yaw_track": [{"t": 0.0, "v": -40.0}, {"t": 3.4, "v": 34.0, "ease": "in_out_sine"}, {"t": 7.0, "v": 112.0, "ease": "in_out_sine"}],
                    "pitch_track": [{"t": 0.0, "v": 26.0}, {"t": 3.2, "v": 19.0}, {"t": 7.0, "v": 25.0}],
                    "dist_track": [{"t": 0.0, "v": 7.9}, {"t": 2.4, "v": 7.2}, {"t": 4.4, "v": 8.9, "ease": "out_cubic"}, {"t": 7.0, "v": 8.6}],
                },
                "slice_plane": {
                    "normal": [1.0, 0.0, 0.0],
                    "pos_track": [
                        {"t": 0.45, "v": 2.25},
                        {"t": 1.85, "v": -0.15, "ease": "in_out_cubic"},
                        {"t": 2.85, "v": -2.35, "ease": "in_cubic"},
                    ],
                },
                "explode_track": [
                    {"t": 0.0, "v": 0.0},
                    {"t": 2.90, "v": 0.0},
                    {"t": 4.45, "v": 1.0, "ease": "out_quart"},
                    {"t": 7.0, "v": 0.94},
                ],
                "labels_at": 3.85,
            }
        ],
    }

    return [
        ("实验01_航空涡扇发动机线框拆解与冗余分析", "航空涡扇发动机线框拆解与冗余分析", exp1, True),
        ("实验02_云原生分布式数据库架构与容灾矩阵", "云原生分布式数据库架构与容灾矩阵", exp2, False),
        ("实验03_心肌微循环与冠状动脉支架三维解剖", "心肌微循环与冠状动脉支架三维解剖", exp3, False),
        ("实验04_外部OBJ三维建模自动线框化剖切演示", "外部OBJ三维建模自动线框化剖切演示", exp4, False),
    ]


def run_smoke_test(out_img: str):
    obj_path = os.path.join(CODE_DIR, "presets", "sample_turbine_rotor.obj")
    write_sample_turbine_rotor_obj(obj_path)
    specs = build_specs()
    presets = load_presets()
    bloom = presets["bloom"]
    picks = [
        ("M1 宏观剖切+浮窗", specs[0][2]["shots"][0], 3.70, 960, 540),
        ("M1 留绿栅换橙", specs[0][2]["shots"][0], 5.15, 960, 540),
        ("M1 扫光+扩容", specs[0][2]["shots"][0], 6.65, 960, 540),
        ("M3 悬浮充放切片", specs[0][2]["shots"][1], 2.55, 960, 540),
        ("M3 爆炸芯片遥测", specs[0][2]["shots"][1], 5.10, 960, 540),
        ("M4 正交显微签列", specs[0][2]["shots"][2], 3.80, 960, 540),
        ("M5 公式卡滚数", specs[1][2]["shots"][0], 2.35, 960, 540),
        ("M5 弹性尾迹扫光", specs[1][2]["shots"][0], 4.88, 960, 540),
        ("M5 锁死1.25行", specs[1][2]["shots"][0], 6.05, 960, 540),
        ("M6 分屏矩阵75%", specs[1][2]["shots"][1], 3.20, 960, 540),
        ("M6 分屏矩阵85%", specs[1][2]["shots"][1], 5.75, 960, 540),
        ("M2 等高楼层对照", specs[1][2]["shots"][2], 3.30, 960, 540),
        ("Bio M3 冠脉支架", specs[2][2]["shots"][0], 5.70, 960, 540),
        ("Bio M4 斑块显微", specs[2][2]["shots"][1], 4.10, 960, 540),
        ("OBJ M7 平面剖切", specs[3][2]["shots"][0], 1.75, 960, 540),
        ("OBJ M7 四件爆炸", specs[3][2]["shots"][0], 5.40, 960, 540),
    ]
    frames, labels = [], []
    for lbl, sh, lt, rw, rh in picks:
        pal = presets["palettes"][sh["palette"]]
        im = RENDERERS[sh["mode"]](sh, lt, rw, rh, 1.25, pal, bloom)
        frames.append(im)
        labels.append(f"{lbl} (t={lt:.2f}s)")
    # Also test 2 portrait frames (9:16)
    p_frames, p_labels = [], []
    for lbl, sh, lt in (
        ("9:16 M1 宏观+下浮窗", specs[0][2]["shots"][0], 3.70),
        ("9:16 M4 上双栏+下签网", specs[0][2]["shots"][2], 3.80),
        ("9:16 M6 上矩阵+下表", specs[1][2]["shots"][1], 3.20),
    ):
        pal = presets["palettes"][sh["palette"]]
        p_frames.append(RENDERERS[sh["mode"]](sh, lt, 540, 960, 1.25, pal, bloom))
        p_labels.append(lbl)
    build_sheet(frames, labels, "Smoke Test · 全 7 模式 16 关键帧首轮质检", out_img, cols=4, tw=384, th=216)
    p_out = out_img.replace(".jpg", "_portrait.jpg")
    build_sheet(p_frames, p_labels, "Smoke Test · 9:16 竖屏上下重排验证", p_out, cols=3, tw=240, th=426)
    print("Smoke saved:", out_img, p_out)


def render_all(workers: int = 6, ssaa: float = 1.5, only: str = None):
    obj_path = os.path.join(CODE_DIR, "presets", "sample_turbine_rotor.obj")
    write_sample_turbine_rotor_obj(obj_path)
    specs = build_specs()
    summary = []
    montage_rows = []

    for folder, base, spec, is_rep in specs:
        if only and only not in folder:
            continue
        edir = os.path.join(EXP_ROOT, folder)
        os.makedirs(edir, exist_ok=True)
        spec_path = os.path.join(edir, "scene_spec.json")
        with open(spec_path, "w", encoding="utf-8") as f:
            json.dump(spec, f, ensure_ascii=False, indent=2)

        # Pre-flight QA
        pre = run_qa(spec_path)
        if not pre["passed"]:
            print("PRE-FLIGHT QA FAILED:", folder, json.dumps(pre, ensure_ascii=False))
            sys.exit(1)

        mp4_path = os.path.join(edir, f"{base}.mp4")
        render_video(spec_path, mp4_path, width=1280, height=720, fps=30, ssaa=ssaa, workers=workers)

        qa_path = os.path.join(edir, "qa_report.json")
        rep = run_qa(spec_path, mp4_path)
        with open(qa_path, "w", encoding="utf-8") as f:
            json.dump(rep, f, ensure_ascii=False, indent=2)
        print(f"[QA] {folder}: passed={rep['passed']} corner_diff={rep['checks']['solid_non_gradient_corners']['max_corner_luma_diff']} audio={rep['checks']['audio_streams_zero']['audio_streams']}")

        sheet_path = os.path.join(edir, f"{base}_15帧拼图.jpg")
        sample_video_contact_sheet(mp4_path, sheet_path, num_frames=15, cols=5,
                                   title=f"{base}｜1280×720 @ 30fps · 15帧验收拼图")

        # Portrait 9:16 adaptation for Exp 01 (and copy rep video once QA passes!)
        p_rep = None
        if is_rep:
            p_mp4 = os.path.join(edir, f"{base}_竖屏9x16.mp4")
            render_video(spec_path, p_mp4, width=720, height=1280, fps=30, ssaa=ssaa, workers=workers)
            p_rep = run_qa(spec_path, p_mp4)
            with open(os.path.join(edir, "qa_report_9x16.json"), "w", encoding="utf-8") as f:
                json.dump(p_rep, f, ensure_ascii=False, indent=2)
            sample_video_contact_sheet(p_mp4, os.path.join(edir, "竖屏9x16_双画幅适配验证.jpg"),
                                       num_frames=6, cols=6, title=f"{base}｜9:16 竖屏上下重排验证 (720×1280)")
            print(f"[QA 9:16] {folder}: passed={p_rep['passed']} corner_diff={p_rep['checks']['solid_non_gradient_corners']['max_corner_luma_diff']}")
            if rep["passed"]:
                os.makedirs(REF_VID_DIR, exist_ok=True)
                shutil.copy2(mp4_path, os.path.join(REF_VID_DIR, f"{base}_代表成片.mp4"))

        # Collect 5 representative frames for master montage
        cap = cv2.VideoCapture(mp4_path)
        nf = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        row_imgs = []
        for frac in (0.14, 0.34, 0.52, 0.72, 0.90):
            fi = min(nf - 1, int(round(nf * frac)))
            cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
            ok, bgr = cap.read()
            if ok:
                row_imgs.append((cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB), f"t={fi/fps:05.2f}s"))
        cap.release()
        montage_rows.append((folder, row_imgs))
        summary.append({
            "folder": folder, "mp4": mp4_path, "size_mb": round(os.path.getsize(mp4_path) / (1024 * 1024), 2),
            "passed": rep["passed"], "corner_diff": rep["checks"]["solid_non_gradient_corners"]["max_corner_luma_diff"],
            "audio": rep["checks"]["audio_streams_zero"]["audio_streams"],
            "avg_hi_pct": rep["checks"]["highlight_tier_balance"]["avg_hi_pct"],
            "portrait_passed": p_rep["passed"] if p_rep else None,
        })

    # Build combined cross-domain montage (4 rows x 5 cols = 20 frames!)
    if len(montage_rows) == 4:
        tw, th, pad, cols = 320, 180, 6, 5
        hdr_h, rlbl_h, flbl_h = 46, 24, 18
        cw = cols * (tw + pad) + pad
        ch = hdr_h + 4 * (rlbl_h + th + flbl_h + pad) + pad
        can = Image.new("RGB", (cw, ch), (12, 14, 15))
        dr = ImageDraw.Draw(can)
        ft = _load_font(18)
        fr_f = _load_font(13)
        fl_f = _load_font(11)
        dr.rectangle([0, 0, cw, hdr_h - 2], fill=(18, 22, 23))
        dr.rectangle([0, 0, 5, hdr_h - 2], fill=(24, 212, 135))
        dr.text((14, 12), "「线框画细节拆解」v1.0 · 四领域跨物种原创成片关键帧合集（20 帧 · 纯色非渐变 · 零音轨 · 零水印）", fill=(232, 242, 238), font=ft)
        row_titles = [
            "实验 01 [航空机械 · 代表成片] 《航空涡扇发动机线框拆解与冗余分析》｜M1 宏观剖切 + M3 飞控遥测 + M4 叶片热障显微（翡翠CAD）",
            "实验 02 [云计算/软件 · 数据联动] 《云原生分布式数据库架构与容灾矩阵》｜M5 公式变表扫光 + M6 3D分片矩阵联动 + M2 8层机房对照",
            "实验 03 [生物医学 · 跨物种泛化] 《心肌微循环与冠状动脉支架三维解剖》｜M3 3D冠脉剖切+心跳支架+血流遥测 + M4 斑块显微（冷青×珊瑚）",
            "实验 04 [外部 OBJ 3D建模导入] 《外部OBJ三维建模自动线框化剖切演示》｜M7 4部件真实 .obj 自动特征边提取 + 动态平面剖切 + 爆炸分层",
        ]
        for ri, (_, r_imgs) in enumerate(montage_rows):
            ry = hdr_h + pad + ri * (rlbl_h + th + flbl_h + pad)
            dr.text((pad + 4, ry + 3), row_titles[ri], fill=(92, 244, 186), font=fr_f)
            for ci, (rgb, lbl) in enumerate(r_imgs):
                x = pad + ci * (tw + pad)
                y = ry + rlbl_h
                can.paste(Image.fromarray(rgb).resize((tw, th), Image.Resampling.LANCZOS), (x, y))
                dr.rectangle([x, y, x + tw - 1, y + th - 1], outline=(40, 48, 46), width=1)
                dr.text((x + 4, y + th + 2), lbl, fill=(140, 165, 155), font=fl_f)
        out_m = os.path.join(REF_FRM_DIR, "跨领域实验关键帧拼图.jpg")
        can.save(out_m, quality=90, optimize=True)
        print("Saved master montage:", out_m)

    print(json.dumps(summary, ensure_ascii=False, indent=2))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--smoke", default=None, help="Render quick 16-frame smoke test sheet to path")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--ssaa", type=float, default=1.5)
    ap.add_argument("--only", default=None)
    args = ap.parse_args()
    if args.smoke:
        run_smoke_test(args.smoke)
    else:
        render_all(workers=args.workers, ssaa=args.ssaa, only=args.only)


if __name__ == "__main__":
    main()
