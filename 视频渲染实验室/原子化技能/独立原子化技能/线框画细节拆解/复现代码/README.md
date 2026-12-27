# 复现代码｜纯 Python 3D 线框化细节拆解引擎

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


> 零 Node.js / 零浏览器 / 零联网依赖；依赖 `numpy`、`opencv-python`、`pillow`、`imageio-ffmpeg`（均已在当前工程 Python 环境就绪）。

## 模块职责

| 文件 | 职责 |
|---|---|
| `easing_and_motion.py` | 14 种缓动曲线、关键帧插值 `eval_track`、错峰 `stagger_progress`、呼吸 `breathe`、包络 `window_envelope` |
| `mesh_core.py` | 真 3D 网格核心：Wavefront **`.obj`（按 `o/g` 自动拆部件）**、**ASCII/Binary `.stl`**、JSON 内联网格导入；自动归一化贴地；**二面角特征边提取（`crease_angle_deg`）**；**动态轮廓剪影边**；**任意平面实时剖切交线**；内置多部件参数化 3D CAD 原型（园区/建筑/冷却塔/球顶/变压器/门型架/冠脉血管与菱形支架/圆角硬件/涡轮转子 `.obj` 生成器） |
| `wireframe_renderer.py` | 双投影 4×4 `Camera3D`（正交等轴测 + 真实透视）、`FrameCanvas`（纯色非渐变哑光底 + `1.5×/2.0×` SSAA + 同帧 `glow_buf` 双半径 HDR 泛光）、世界坐标 `±45°` 钢笔排线填充、`◤` 缺角标注卡、`\|` 左竖杠双语徽标、指向浮窗、8 控点 CAD 选中框、CAD 卡尺、弹性尾迹扫光数据表 |
| `scene_runner.py` | 声明式 JSON 驱动器，支持 **`M1–M7` 全部 7 种模式**自由串联、多核 `ProcessPoolExecutor` 并行渲染、自动 `16:9 / 9:16 / 1:1` 布局重排，直推 `ffmpeg` 输出 H.264 `yuv420p` **纯无声（`-an`）** MP4 |
| `qa_check.py` | 12 项硬规则自动验收门禁（`ffmpeg` 实测 `audio_streams==0`、四角非渐变亮度差 `≤4.0`、零黑帧、零水印调试字、短标签、源码禁渐变、高光梯队、动态活跃度、安全边距） |
| `presets/style_presets.json` | 6 套固化色板（`emerald_cad / amber_cyan / ice_cyan / amber_gold / bio_teal / violet_lab`）、6 组相机预设与泛光参数 |
| `presets/sample_turbine_rotor.obj` | 原创 4 部件 Wavefront `.obj` 样例（外机匣 / 16 片扭转单晶叶片 / 空心主轴 / 12 珠陶瓷轴承） |

## 命令行快速使用

```powershell
# 1. 事前配置预检
python qa_check.py scene_spec.json

# 2. 渲染 16:9 标准成片（无音轨）
python scene_runner.py scene_spec.json out.mp4 --width 1280 --height 720 --fps 30 --ssaa 1.5 --workers 6

# 3. 渲染 9:16 竖屏（自动上下堆叠重排，非裁切！）
python scene_runner.py scene_spec.json out_9x16.mp4 --width 720 --height 1280 --fps 30 --ssaa 1.5 --workers 6

# 4. 事后硬规则验收
python qa_check.py scene_spec.json out.mp4 --report qa_report.json
```
