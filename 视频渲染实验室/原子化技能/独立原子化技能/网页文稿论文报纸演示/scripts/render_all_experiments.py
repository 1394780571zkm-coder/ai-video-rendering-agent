"""
render_all_experiments.py — v3 一键渲染全部 3 组跨领域原创实验（挂载真实 AI 摄影配图）+ 9:16 竖屏验证 + 15帧拼图 + QA
"""
import json
import os
import shutil
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw

SKILL_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CODE_DIR = os.path.join(SKILL_ROOT, "复现代码")
EXP_ROOT = os.path.join(SKILL_ROOT, "实验文件夹")
REF_FRAMES = os.path.join(SKILL_ROOT, "参考帧")
REF_VID = os.path.join(SKILL_ROOT, "参考视频")

sys.path.insert(0, CODE_DIR)
from scene_runner import render_scene


def build_experiments():
    # =========================================================================
    # 实验 01：固态电池国标发布与参数解读（U01-U04 再生斑点牛皮书签 + 皇家钴蓝夹页 + 真实摄影）
    # =========================================================================
    exp1_spec = {
        "title": "固态电池国标发布与参数解读",
        "fps": 30,
        "segments": [
            {
                "id": "u01_official_doc",
                "kind": "folder_doc",
                "duration": 5.8,
                "stage_bg": "#e7e5e0",
                "desk_watermark": "ARCHIVE",
                "liner_color": "forest",
                "tab_style": "chamfer_ledger",
                "tabs": ["D1", "D2"],
                "tab_labels": ["国标正文", "校准附页"],
                "hole_style": "double",
                "binder_hole": True,
                "active_tab": 0,
                "slide_in_duration": 0.90,
                "doc": {
                    "doc_type": "official_doc",
                    "nav_items": ["标准首页", "技术规范", "动力电池", "安全测试", "循环校准", "下载中心", "公开征询", "支持"],
                    "title": "关于全固态动力电池安全与\n循环校准技术规范",
                    "subtitle": "2026年8月1日起实施 · 适用于乘用车高能量密度固态电芯系统。",
                    "section_heading": "第 4 章：循环容量衰减的重新校准",
                    "paragraphs": [
                        "本规范首次对硫化物与氧化物全固态电解质热失控触发温度提出强制底线，要求电芯在针刺与极端热箱测试中保持无明火、无爆炸，并将单体热蔓延间隔提升至全新等级。",
                        "针对量产初期固固界面阻抗波动导致的续航读数偏差，系统须内置健康度动态重新校准机制，自动修正剩余容量估计误差。",
                        "完成车端固件升级后，电池管理控制器将按周期重新估算电芯实际可用容量，并在仪表终端同步更新健康度显示结果。"
                    ]
                },
                "highlights": [
                    {"target": "title", "mode": "wipe", "t0": 1.05, "t1": 1.85, "color": "mint"},
                    {"target": "para:1", "mode": "wipe", "t0": 2.95, "t1": 4.05, "color": "mint"},
                    {"target": "para:2", "mode": "wipe", "t0": 4.35, "t1": 5.30, "color": "mint"}
                ],
                "camera": [
                    {"t": 0.0, "zoom": 1.00, "cx": 0.50, "cy": 0.50, "pitch": 0.0, "yaw": 0.0, "roll": 0.0, "dof": 0.0},
                    {"t": 2.0, "zoom": 1.00, "cx": 0.50, "cy": 0.50, "pitch": 0.0, "yaw": 0.0, "roll": 0.0, "dof": 0.0},
                    {"t": 3.0, "zoom": 1.44, "cx": 0.52, "cy": 0.49, "pitch": 20.5, "yaw": -13.5, "roll": -4.2, "dof": 3.6, "ease": "in_out_cubic"},
                    {"t": 4.5, "zoom": 1.48, "cx": 0.53, "cy": 0.61, "pitch": 17.5, "yaw": 6.5, "roll": 1.8, "dof": 3.4, "ease": "in_out_cubic"},
                    {"t": 5.8, "zoom": 1.42, "cx": 0.53, "cy": 0.62, "pitch": 15.0, "yaw": 9.0, "roll": 2.2, "dof": 3.0}
                ]
            },
            {
                "id": "u02_spec_sheet",
                "kind": "folder_doc",
                "duration": 4.4,
                "stage_bg": "#e7e5e0",
                "desk_watermark": "DOSSIER",
                "liner_color": "terracotta",
                "tab_style": "ribbon_top",
                "tabs": ["S1", "S2", "S3"],
                "tab_labels": ["电芯规格", "热防护", "测试"],
                "hole_style": "double",
                "binder_hole": True,
                "active_tab": 0,
                "slide_in_duration": 0.70,
                "doc": {
                    "doc_type": "spec_sheet",
                    "brand": "SOLIDCELL",
                    "brand_sub": "EV Power",
                    "brand_color": [26, 98, 128],
                    "image_path": "素材/ev_battery_spec.jpg",
                    "slogan": "更可靠、更专业、更高密度的\n车规级固态电芯解决方案。",
                    "model_name": "SolidCore Pro Prismatic Module · 420 Series",
                    "spec_heading": "电芯出厂核心参数",
                    "specs": [
                        "单体质量能量密度：420 Wh/kg · 体积能量密度：960 Wh/L",
                        {"prefix": "快充与热防护等级：", "token": "4C-TR", "suffix": "（车规级严苛认证）"},
                        "常温 1C 满充满放循环寿命：>= 2,000 次（容量保持率 >= 85%）",
                        "宽温域放电效率：-30℃ 环境下可用电量保持 88% 以上"
                    ],
                    "applications": ["长续航纯电乘用车", "电动垂直起降飞行器 (eVTOL)", "高安全电网储能舱"]
                },
                "highlights": [
                    {
                        "target": "param:1",
                        "mode": "param_callout",
                        "t0": 1.75,
                        "t1": 3.35,
                        "text": "15分钟充至80%且热失控不扩散"
                    }
                ],
                "camera": [
                    {"t": 0.0, "zoom": 1.00, "cx": 0.50, "cy": 0.50, "pitch": 0.0, "yaw": 0.0, "roll": 0.0, "dof": 0.0},
                    {"t": 1.0, "zoom": 1.00, "cx": 0.50, "cy": 0.50, "pitch": 0.0, "yaw": 0.0, "roll": 0.0, "dof": 0.0},
                    {"t": 1.8, "zoom": 1.62, "cx": 0.53, "cy": 0.56, "pitch": 19.0, "yaw": 12.5, "roll": 3.4, "dof": 3.6, "ease": "in_out_cubic"},
                    {"t": 4.4, "zoom": 1.68, "cx": 0.55, "cy": 0.57, "pitch": 16.0, "yaw": -4.0, "roll": -1.2, "dof": 3.2, "ease": "in_out_cubic"}
                ]
            },
            {
                "id": "u03_multi_news_curl",
                "kind": "folder_page_curl",
                "duration": 4.2,
                "stage_bg": "#e4e2dd",
                "desk_watermark": "REPORT",
                "tab_style": "chamfer_ledger",
                "tabs": ["R1", "R2"],
                "tab_labels": ["媒体快讯", "产业深度"],
                "hole_style": "double",
                "active_tab": 0,
                "page_turns": [
                    {"t0": 1.15, "t1": 1.65},
                    {"t0": 2.65, "t1": 3.15}
                ],
                "docs": [
                    {
                        "doc_type": "news_report",
                        "masthead_style": "wechat",
                        "masthead": "所在位置：产业科技网首页 > 滚动 > 正文",
                        "title": "头部电芯厂宣布全固态产线良率突破 92%",
                        "meta": "2026年6月18日  09:42   来源：新能源产业研究组",
                        "image_path": "素材/ev_lab_test.jpg",
                        "caption": "图：固态软包电芯在精密夹具中完成多通道循环耐久测试。",
                        "paragraphs": [
                            "过去十二个月，多家主流电池企业陆续完成百兆瓦级固态中试线贯通，干法电极涂布成本较去年同期下降近四成。"
                        ]
                    },
                    {
                        "doc_type": "news_report",
                        "masthead_style": "bbc_red",
                        "brand_letters": ["G", "N", "N"],
                        "masthead": "NEWS 中文",
                        "title": "新一代车规固态电芯或将改写全球电动车续航版图",
                        "meta": "2026年7月12日 · 国际能源记者",
                        "image_path": "素材/ev_battery_factory.jpg",
                        "caption": "洁净车间内的全自动机械臂正在对固态电芯进行光学质检。",
                        "paragraphs": [
                            "多家海外整车厂同步启动冬季极寒路测，单次补能突破一千公里正从实验室加速走向规模量产。"
                        ]
                    },
                    {
                        "doc_type": "news_report",
                        "masthead_style": "tech_media",
                        "masthead": "DEEPTECH WIRE · 产业头条",
                        "title": "行业大洗牌：首份全固态国标正式落地生效",
                        "meta": "2026年8月1日 · 硬件编辑部",
                        "dark_quote_author": "@PowerLab · 动力电池评审委员会",
                        "dark_quote": "新国标把“热失控零扩散”写进准入门槛，半固态营销擦边球时代正式画上句号。",
                        "paragraphs": [
                            "业内分析师指出，统一测试口径后，真正掌握核心电解质制备工艺的头部厂商将迎来加速放量窗口。"
                        ]
                    }
                ],
                "camera": [
                    {"t": 0.0, "zoom": 1.02, "cx": 0.50, "cy": 0.50, "pitch": 8.0, "yaw": -7.5, "roll": -1.4, "dof": 1.0},
                    {"t": 2.1, "zoom": 1.12, "cx": 0.51, "cy": 0.49, "pitch": 17.0, "yaw": 2.5, "roll": 0.8, "dof": 2.5, "ease": "in_out_cubic"},
                    {"t": 4.2, "zoom": 1.14, "cx": 0.52, "cy": 0.48, "pitch": 14.0, "yaw": 9.5, "roll": 2.0, "dof": 2.2, "ease": "in_out_cubic"}
                ]
            },
            {
                "id": "u04_journal_bilingual",
                "kind": "folder_doc",
                "duration": 3.6,
                "stage_bg": "#e7e5e0",
                "desk_watermark": "VOL.26",
                "liner_color": "indigo",
                "tab_style": "notch_minimal",
                "tabs": ["P1", "P2"],
                "hole_style": "double",
                "binder_hole": True,
                "active_tab": 0,
                "slide_in_duration": 0.0,
                "doc": {
                    "doc_type": "journal_article",
                    "journal_name": "frontier",
                    "breadcrumb": "frontier  >  news  >  article",
                    "kicker": "NEWS",
                    "date_en": "01 August 2026",
                    "date_extra": "Update 02 August 2026",
                    "title_en": "Engineers confirm room-temperature solid-state cell crosses 2,000-cycle barrier",
                    "title_zh": "工程团队证实常温全固态电芯突破两千次循环大关",
                    "abstract": "Independent verification across three national testing centers validates interfacial stability without external stack pressure.",
                    "byline": "By Dr. Elena Vance & Energy Research Desk",
                    "formula": "σ_Li+ = (A / T) · exp(-Ea / kB·T) >= 12.4 mS/cm"
                },
                "highlights": [
                    {"target": "date", "mode": "inline_replace", "t0": 0.25, "t1": 0.90, "text": "2026年8月1日"},
                    {"target": "title", "mode": "wipe", "t0": 1.65, "t1": 2.35, "color": "mint"},
                    {"target": "bilingual_zh", "mode": "bilingual_bar", "t0": 1.90, "t1": 2.75, "fg": "mint", "bg": "black"}
                ],
                "camera": [
                    {"t": 0.0, "zoom": 1.78, "cx": 0.37, "cy": 0.22, "pitch": 17.0, "yaw": -11.5, "roll": -2.4, "dof": 2.8},
                    {"t": 1.25, "zoom": 1.78, "cx": 0.37, "cy": 0.22, "pitch": 15.0, "yaw": -9.0, "roll": -1.8, "dof": 2.6},
                    {"t": 1.62, "zoom": 1.02, "cx": 0.50, "cy": 0.50, "pitch": 2.0, "yaw": 0.0, "roll": 0.0, "dof": 0.0, "ease": "in_out_quint"},
                    {"t": 3.60, "zoom": 1.14, "cx": 0.51, "cy": 0.45, "pitch": 16.0, "yaw": 8.5, "roll": 1.8, "dof": 2.4, "ease": "in_out_cubic"}
                ]
            }
        ]
    }

    # =========================================================================
    # 实验 02：独立开发者逆向改造智能家居长文实录（去假口播窗 + 工程方格纸 + 真实硬件摄影 + 全屏聚焦 README）
    # =========================================================================
    exp2_spec = {
        "title": "独立开发者逆向改造智能家居长文实录",
        "fps": 30,
        "segments": [
            {
                "id": "u06_tilted_blog",
                "kind": "tilted_scroll_dof",
                "duration": 8.5,
                "stage_bg": "#c2c1be",
                "desk_watermark": "FIELDLOG",
                "tilt_deg": 11.5,
                "pitch_deg": 8.2,
                "fast_intro_duration": 1.0,
                "scroll_start_px": 180,
                "scroll_intro_target_px": 420,
                "scroll_end_px": 1140,
                "doc": {
                    "doc_type": "tilted_blog",
                    "canvas_height": 1820,
                    "banner_image_path": "素材/dev_desk_banner.jpg",
                    "banner_kicker": "DEV STORY // OPEN PROTOCOL AUDIT",
                    "banner_title": "为了快递一键开门，我把老小区门禁协议拆解了",
                    "blocks": [
                        {"type": "para", "text": "我住在一个十年前建成的老小区，单元门禁很早就升级成了支持手机远程开锁的智能终端。"},
                        {"type": "para", "text": "但每次外卖或快递送到楼下，我都得放下手头正在写的代码，解锁手机翻出那个平时根本用不到的物业 App。"},
                        {"type": "para", "text": "我原本只想把开锁按钮做成桌面小组件放到顺手的位置，结果连续折腾两个晚上，全卡在了私有接口签名分析上。"},
                        {"type": "diagram", "title": "LOCAL GATEWAY // PROTOCOL REVERSE PIPELINE", "nodes": ["物业门禁App", "协议抓包解析", "鉴权签名还原", "桌面快捷开关"]},
                        {"type": "para", "text": "后来改用自动化分析工具协助梳理客户端通信模块，不到半小时就精准定位出了登录鉴权与蓝牙握手的核心调用链。"},
                        {"type": "para", "text": "理清协议数据结构后，我只花了二十行脚本就把它接入了本地智能家居中枢，现在敲一下快捷键就能秒开楼下单元门。"},
                        {"type": "para", "text": "整套方案完全在局域网内闭环运行，既不经过任何第三方云服务器，也保留了原厂动态令牌校验机制，稳定运行了三个月零故障。"}
                    ]
                },
                "highlights": [
                    {"target": "para:0", "mode": "wipe", "t0": 0.9, "t1": 1.8, "color": "soft_mint"},
                    {"target": "para:1", "mode": "wipe", "t0": 2.2, "t1": 3.4, "color": "soft_mint"},
                    {"target": "para:2", "mode": "wipe", "t0": 3.8, "t1": 4.9, "color": "soft_mint"},
                    {"target": "para:3", "mode": "wipe", "t0": 5.6, "t1": 6.8, "color": "soft_mint"},
                    {"target": "para:4", "mode": "wipe", "t0": 7.1, "t1": 8.1, "color": "soft_mint"}
                ]
            },
            {
                "id": "u07a_warm_photo",
                "kind": "tilted_scroll_dof",
                "duration": 3.5,
                "stage_bg": "#b6b1a8",
                "desk_watermark": "NOTES",
                "tilt_deg": -3.8,
                "pitch_deg": 4.8,
                "fast_intro_duration": 0.45,
                "scroll_start_px": 250,
                "scroll_intro_target_px": 360,
                "scroll_end_px": 600,
                "doc": {
                    "doc_type": "warm_photo_doc",
                    "canvas_height": 1220,
                    "title": "给改造笔记配上硬件实拍与接线图",
                    "blocks": [
                        {"type": "para", "text": "在整理社区开源文档时，直接把门禁蓝牙网关模块的外观与指示灯状态实拍图贴进对应段落之间。"},
                        {"type": "photo", "image_path": "素材/smart_door_gateway.jpg", "height": 340},
                        {"type": "para", "text": "既不用耗费作者反复写冗长的文字描述，也能让其他开发者一眼看懂硬件接口和配网步骤。"}
                    ]
                },
                "highlights": [
                    {"target": "para:0", "mode": "wipe", "t0": 0.35, "t1": 1.25, "color": "amber"},
                    {"target": "para:1", "mode": "wipe", "t0": 1.85, "t1": 2.95, "color": "amber"}
                ]
            },
            {
                "id": "u10d_github_readme",
                "kind": "spotlight_webpage",
                "duration": 4.2,
                "stage_bg": "#e4e4e2",
                "doc": {
                    "doc_type": "github_readme",
                    "title": "OpenGate: 智能门禁协议桥接",
                    "subtitles": [
                        "通过一个 MCP 服务，逆向分析老旧硬件协议、通信帧与运行时行为。",
                        "看到喜欢的功能，弄清它的工作原理，一键接入自建本地自动化中枢。"
                    ],
                    "badges": [
                        ["npm", "v2.6.0", "#dc2626"],
                        ["MCP", "tool catalog", "#6366f1"],
                        ["Node.js", "requirements", "#22c55e"],
                        ["Stars", "19.4K", "#1f2937"],
                        ["license", "MIT", "#eab308"],
                        ["Discord", "3.8k online", "#4f46e5"]
                    ],
                    "trophy": "#1 Repository Of The Day",
                    "features": [
                        "零云端中转，全部局域网本地毫秒级响应",
                        "支持 HomeKit、HomeAssistant 与命令行快捷键直连"
                    ]
                },
                "highlights": [
                    {"target": "title", "mode": "wipe", "t0": 0.45, "t1": 1.15, "color": "mint"},
                    {"target": "para:0", "mode": "wipe", "t0": 1.45, "t1": 2.35, "color": "mint"},
                    {"target": "para:1", "mode": "wipe", "t0": 2.60, "t1": 3.45, "color": "mint"}
                ]
            }
        ]
    }

    # =========================================================================
    # 实验 03：芯片巨头财报震荡与社区风波全追踪（真实微距芯片摄影 + 磨砂玻璃 K 线 + 暗场绘图网格）
    # =========================================================================
    exp3_spec = {
        "title": "芯片巨头财报震荡与社区风波全追踪",
        "fps": 30,
        "segments": [
            {
                "id": "u07b_dark_portal_counter",
                "kind": "dark_portal_counter",
                "duration": 4.4,
                "stage_bg": "#0b111a",
                "desk_watermark": "SILICON",
                "switch_t": 1.8,
                "org_name": "OPEN SILICON BENCHMARK FOUNDATION",
                "banner_en": "The Frontier Compute Prize",
                "banner_zh": "前沿芯片算力开源悬赏计划",
                "banner_desc": "Rewarding reproducible open-source verification of next-generation accelerator kernels.",
                "left_card_title": "Memory Wall Opt",
                "right_card_en": "FP4 Precision Audit",
                "right_card_zh": "低精度算子核心验证",
                "card_image_path": "素材/ai_chip_wafer.jpg",
                "counter_start": 84500,
                "counter_target": 1000000,
                "counter_prefix": "$",
                "counter_caption": "单赛道最高验证奖金"
            },
            {
                "id": "u09_doubt_to_verdict",
                "kind": "doubt_to_verdict",
                "duration": 5.0,
                "stage_bg": "#0e1014",
                "desk_watermark": "AUDIT",
                "reversal_t": 2.4,
                "doubt_doc": {
                    "doc_type": "dark_forum_doubt",
                    "forum_meta": "r/SiliconAudit · Posted by Prof. K. Lin · 4h ago",
                    "title_en": "Report: Suspicious Benchmark Shortcuts in Automated Kernel Suite",
                    "title_zh": "质疑帖：自动化算子基准测试存在可疑定义漏洞",
                    "paragraphs": [
                        "多位芯片架构师在审查开源验证代码时发现，部分边界精度条件被静默放宽，引发社区对“跑分水分”的强烈担忧。",
                        "如果底层测试框架本身存在定义漏洞，即便全部机器校验显示通过，真实推理场景仍可能出现精度崩塌。"
                    ]
                },
                "doubt_highlights": [
                    {"target": "title", "mode": "wipe", "t0": 0.30, "t1": 1.05, "color": "violet"},
                    {"target": "bilingual_zh", "mode": "bilingual_bar", "t0": 0.65, "t1": 1.55, "fg": "white", "bg": "violet"}
                ],
                "verdict_spec": {
                    "post_author": "Audit Council Official",
                    "post_handle": "@audit_council · Verified Joint Release",
                    "dark_bg_lines": [
                        "Over the past 48 hours, three independent hardware labs audited every kernel invariant.",
                        "Joint verification confirms zero precision shortcuts across all 1,280 benchmark workloads.",
                        "Full reproducible audit logs have been published to the public registry."
                    ],
                    "org_left": "SILICON-V",
                    "org_right": "Audit Council",
                    "verdict_zh": "在过去两天里，三家独立实验室协同完成了多轮复核，联合声明确认全部核心算子均满足严格验证标准。"
                }
            },
            {
                "id": "u10e_finance_bokeh_kline",
                "kind": "finance_bokeh_kline",
                "duration": 4.4,
                "stage_bg": "#dfddd8",
                "desk_watermark": "MARKETS",
                "kline_pop_t": 1.85,
                "doc": {
                    "doc_type": "finance_report",
                    "masthead": "EQUITY RESEARCH · 2026 Q1 EARNINGS BRIEF",
                    "title": "星核半导体公布 2026 财年第一季度财报",
                    "paragraphs": [
                        "今年 3 月 12 日，星核半导体正式发布 2026 财年第一季度业绩报告。受数据中心算力订单拉动，本季度总营收同比增长 18%，调整后每股收益同步超出华尔街一致预期。",
                        "然而管理层在电话会上对下一季度毛利率给出的保守指引，叠加开源替代方案引发的估值重估情绪，迅速改变了二级市场交易风向。",
                        "财报发布仅二十分钟后，机构卖盘集中涌出，公司股价在盘后交易时段出现剧烈跳水。"
                    ]
                },
                "highlights": [
                    {"target": "para:0", "mode": "wipe", "t0": 0.35, "t1": 1.45, "color": "mint"}
                ],
                "kline_spec": {
                    "ticker": "StarCore Semi",
                    "price": "507.62",
                    "unit": "USD",
                    "delta_txt": "-65.34 (-11.4%)",
                    "change_label": "大跌 11.4%",
                    "y_labels": ["580", "560", "540", "520", "500"],
                    "points_green": [0.80, 0.72, 0.76, 0.75, 0.79, 0.77, 0.79, 0.76, 0.81, 0.78, 0.82, 0.80, 0.83],
                    "points_red": [0.83, 0.62, 0.40, 0.22, 0.14]
                }
            },
            {
                "id": "u11_evidence_wall",
                "kind": "evidence_wall",
                "duration": 3.4,
                "stage_bg": "#212327",
                "desk_watermark": "THREADS",
                "cards": [
                    {
                        "doc_type": "social_post_card",
                        "t_in": 0.15,
                        "initials": "AX",
                        "avatar_color": [38, 108, 202],
                        "author": "Alex Kernel",
                        "handle": "@alex_kernel · 1h",
                        "text": "Open compilers just opened custom GPU tuning to everyone overnight. No moat lasts forever.",
                        "image_path": "素材/server_alert_photo.jpg",
                        "metrics": "Reply 412    Repost 3.4K    Like 19.2K",
                        "quote_bar": "“开源工具正在重塑算力护城河”",
                        "quote_dx": 0,
                        "quote_dy": -24
                    },
                    {
                        "doc_type": "social_post_card",
                        "t_in": 1.05,
                        "initials": "AX",
                        "avatar_color": [38, 108, 202],
                        "author": "Alex Kernel",
                        "handle": "@alex_kernel · 42m",
                        "text": "Got hit with a takedown notice 3 hours after publishing my benchmark patch. Classic.",
                        "metrics": "Reply 829    Repost 5.1K    Like 28.6K",
                        "quote_bar": "“我是第一个被巨头律师函点名的开发者吗？”",
                        "quote_dx": -18,
                        "quote_dy": -40
                    },
                    {
                        "doc_type": "social_post_card",
                        "t_in": 1.90,
                        "initials": "CS",
                        "avatar_color": [22, 156, 112],
                        "author": "Community Watch",
                        "handle": "@dev_watch · 18m",
                        "text": "Thread crossed 2.4M views as developers rally around open hardware benchmarks.",
                        "metrics": "Reply 195    Repost 1.8K    Like 11.4K",
                        "quote_bar": "社区热议帖子迅速发酵破百万浏览",
                        "quote_style": "green_tag",
                        "quote_dx": 0,
                        "quote_dy": 42
                    }
                ]
            },
            {
                "id": "u12_fan_cards_alert",
                "kind": "fan_cards_alert",
                "duration": 2.8,
                "stage_bg": "#24262a",
                "desk_watermark": "NOTICE",
                "alert_focus_t": 1.35,
                "cards": [
                    {
                        "doc_type": "social_post_card",
                        "initials": "U1",
                        "avatar_color": [82, 98, 126],
                        "author": "开发者甲",
                        "handle": "@dev_01 · 30m",
                        "text": "刚在主流 Agent 平台上跑了一遍脚本，结果连号带 API 密钥直接被风控冻结了！",
                        "highlights": [{"target": "text", "mode": "wipe", "t0": 0.45, "t1": 0.95, "color": "mint"}]
                    },
                    {
                        "doc_type": "social_post_card",
                        "initials": "U2",
                        "avatar_color": [122, 82, 146],
                        "author": "开发者乙",
                        "handle": "@dev_02 · 22m",
                        "text": "实测提醒：千万别用主力账号直接运行未授权批量脚本，已经有好几位中招封号。",
                        "highlights": [{"target": "text", "mode": "wipe", "t0": 0.65, "t1": 1.15, "color": "mint"}]
                    },
                    {
                        "doc_type": "social_post_card",
                        "initials": "U3",
                        "avatar_color": [48, 128, 148],
                        "author": "开发者丙",
                        "handle": "@dev_03 · 12m",
                        "text": "养了两年的老号突然收到平台安全封禁邮件，触发高频逆向自动化规则。",
                        "highlights": [{"target": "text", "mode": "wipe", "t0": 0.85, "t1": 1.25, "color": "mint"}]
                    },
                    {
                        "doc_type": "social_post_card",
                        "initials": "U4",
                        "avatar_color": [178, 88, 58],
                        "author": "开发者丁",
                        "handle": "@dev_04 · 5m",
                        "text": "申诉通道显示需人工复核，建议大家先在隔离沙箱环境测试。",
                        "highlights": []
                    }
                ],
                "alert_card": {
                    "doc_type": "alert_suspension_card",
                    "header": "Sign in · Platform Security",
                    "alert_text": "Access to your account has been suspended due to automated policy compliance checks.",
                    "footer": "Please contact support for manual review · Error #403"
                }
            }
        ]
    }

    return [
        ("实验01_固态电池国标发布与参数解读", "固态电池国标发布与参数解读", exp1_spec),
        ("实验02_独立开发者逆向改造智能家居长文实录", "独立开发者逆向改造智能家居长文实录", exp2_spec),
        ("实验03_芯片巨头财报震荡与社区风波全追踪", "芯片巨头财报震荡与社区风波全追踪", exp3_spec),
    ]


def make_contact_sheet(mp4_path, out_jpg, n_frames=15, cols=5, tile_w=384, tile_h=216):
    cap = cv2.VideoCapture(mp4_path)
    fc = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    idxs = np.linspace(int(fc * 0.03), max(1, int(fc * 0.97)), n_frames).astype(int)
    rows = (n_frames + cols - 1) // cols
    canvas = Image.new("RGB", (cols * tile_w, rows * tile_h), (14, 16, 18))
    draw = ImageDraw.Draw(canvas)
    sampled_rgb = []
    for k, fi in enumerate(idxs):
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(fi))
        ret, fr = cap.read()
        if not ret:
            continue
        rgb = cv2.cvtColor(cv2.resize(fr, (tile_w, tile_h), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB)
        sampled_rgb.append(rgb)
        r, c = divmod(k, cols)
        canvas.paste(Image.fromarray(rgb), (c * tile_w, r * tile_h))
        draw.rectangle([c * tile_w + 4, r * tile_h + 4, c * tile_w + 92, r * tile_h + 26], fill=(0, 0, 0))
        draw.text((c * tile_w + 10, r * tile_h + 7), f"{fi / fps:05.2f}s", fill=(80, 245, 165))
    cap.release()
    canvas.save(out_jpg, quality=92)
    return sampled_rgb


def main():
    os.makedirs(EXP_ROOT, exist_ok=True)
    os.makedirs(REF_FRAMES, exist_ok=True)
    os.makedirs(REF_VID, exist_ok=True)

    exps = build_experiments()
    triptych_rows = []

    for folder_name, base_name, spec in exps:
        edir = os.path.join(EXP_ROOT, folder_name)
        os.makedirs(edir, exist_ok=True)
        spec_path = os.path.join(edir, "scene_spec.json")
        mp4_path = os.path.join(edir, f"{base_name}.mp4")
        sheet_path = os.path.join(edir, f"{base_name}_15帧拼图.jpg")
        qa_path = os.path.join(edir, "qa_report.json")

        with open(spec_path, "w", encoding="utf-8") as f:
            json.dump(spec, f, ensure_ascii=False, indent=2)

        print(f"\n=== Rendering v3 {folder_name} (16:9 1280x720@30fps) ===")
        render_scene(spec_path, mp4_path, width=1280, height=720, fps=30)

        res = subprocess.run(
            [sys.executable, os.path.join(CODE_DIR, "qa_check.py"), spec_path, mp4_path, qa_path],
            capture_output=True, text=True, encoding="utf-8", errors="replace"
        )
        print(res.stdout)
        if res.returncode != 0:
            raise RuntimeError(f"QA FAILED for {folder_name}:\n{res.stdout}\n{res.stderr}")

        frames15 = make_contact_sheet(mp4_path, sheet_path, n_frames=15, cols=5, tile_w=384, tile_h=216)
        triptych_rows.append([frames15[i] for i in [1, 3, 5, 9, 10, 14] if i < len(frames15)])

    # 9:16 vertical portrait verification on Experiment 03
    exp3_dir = os.path.join(EXP_ROOT, exps[2][0])
    exp3_spec_p = os.path.join(exp3_dir, "scene_spec.json")
    exp3_port_mp4 = os.path.join(exp3_dir, f"{exps[2][1]}_竖屏9x16.mp4")
    exp3_port_qa = os.path.join(exp3_dir, "qa_report_9x16.json")
    print("\n=== Rendering v3 Experiment 03 Portrait Verification (9:16 720x1280@30fps) ===")
    render_scene(exp3_spec_p, exp3_port_mp4, width=720, height=1280, fps=30)
    res_p = subprocess.run(
        [sys.executable, os.path.join(CODE_DIR, "qa_check.py"), exp3_spec_p, exp3_port_mp4, exp3_port_qa],
        capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    print(res_p.stdout)
    if res_p.returncode != 0:
        raise RuntimeError(f"9:16 Portrait QA FAILED:\n{res_p.stdout}\n{res_p.stderr}")
    make_contact_sheet(exp3_port_mp4, os.path.join(exp3_dir, "竖屏9x16_双画幅适配验证.jpg"), n_frames=6, cols=6, tile_w=216, tile_h=384)

    # Build 3-subject 18-frame showcase collage
    tw, th = 384, 216
    tri = Image.new("RGB", (6 * tw, 3 * th), (12, 14, 16))
    for r, row_frames in enumerate(triptych_rows):
        for c, rgb in enumerate(row_frames[:6]):
            tri.paste(Image.fromarray(rgb), (c * tw, r * th))
    tri_path = os.path.join(REF_FRAMES, "三题材关键帧拼图.jpg")
    tri.save(tri_path, quality=93)

    # Update copyright-clean representative video
    rep_src = os.path.join(EXP_ROOT, exps[0][0], f"{exps[0][1]}.mp4")
    rep_dst = os.path.join(REF_VID, "固态电池国标发布与参数解读_代表成片.mp4")
    shutil.copy2(rep_src, rep_dst)

    # Also dump 6 full-resolution 1280x720 proof frames for 1:1 pixel inspection
    proof_dir = "v3_proof"
    os.makedirs(proof_dir, exist_ok=True)
    picks = [
        (os.path.join(EXP_ROOT, exps[0][0], f"{exps[0][1]}.mp4"), 1.95, "01_folder_flat_original_tab.png"),
        (os.path.join(EXP_ROOT, exps[0][0], f"{exps[0][1]}.mp4"), 3.65, "02_folder_3d_oblique_dive.png"),
        (os.path.join(EXP_ROOT, exps[0][0], f"{exps[0][1]}.mp4"), 6.65, "03_spec_top_tabs_swiss.png"),
        (os.path.join(EXP_ROOT, exps[0][0], f"{exps[0][1]}.mp4"), 8.95, "04_spec_3d_side_param.png"),
        (os.path.join(EXP_ROOT, exps[0][0], f"{exps[0][1]}.mp4"), 12.20, "05_bbc_news_3d_orbit.png"),
        (os.path.join(EXP_ROOT, exps[0][0], f"{exps[0][1]}.mp4"), 17.50, "06_journal_notch_3d.png"),
        (os.path.join(EXP_ROOT, exps[1][0], f"{exps[1][1]}.mp4"), 14.80, "07_github_3d_sweep.png"),
        (os.path.join(EXP_ROOT, exps[2][0], f"{exps[2][1]}.mp4"), 6.20, "08_doubt_3d_oblique.png"),
    ]
    for mp, ts, fn in picks:
        cap = cv2.VideoCapture(mp)
        cap.set(cv2.CAP_PROP_POS_FRAMES, int(round(ts * 30)))
        ok, fr = cap.read()
        if ok:
            cv2.imwrite(os.path.join(proof_dir, fn), fr)
        cap.release()
    print(f"\nALL v3 RENDERS, QA & 8 FULL-RES PROOF FRAMES COMPLETE -> {proof_dir}")


if __name__ == "__main__":
    main()
