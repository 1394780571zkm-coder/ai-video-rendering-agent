# 复现代码说明（v2 万物通用双材质线框引擎）

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


本目录为唯一可编辑母工程，纯 Python 运行（`numpy`、`opencv-python`、`pillow`、`imageio-ffmpeg`），无需 Node.js / After Effects / Blender，8 核并行渲染 `1280×720@30fps (1.5× SSAA)` 仅约 **35–45 秒/条**。

## 模块结构
- `shape_grammar.py`：27 种跨领域内置矢量原型 + 完整 SVG `<path d="M/L/H/V/C/S/Q/T/Z">` 解析器 + 图元拼装与自动归一化。
- `wireframe_shaders.py`：双材质着色器（Material A 任意凹/曲线 2.5D 发光玻璃挤出 × Material B 自动左上光钢笔排线阴影）+ 5 种空间舞台 + 脉冲传导连线 + Billboard 尖尾气泡/微标签。
- `easing_and_motion.py`：动画 12 原则数学库（`overshoot`、`ease_pop_in`、`ease_squash_landing`、轨道求值、自然眨眼）。
- `scene_runner.py`：声明式 JSON 驱动引擎（`16:9` / `9:16` 双画幅、8 核并行、强制 `-an` 无音轨、内置硬规则预检）。
- `qa_check.py`：硬规则自动化验收脚本（背景四角纯色非渐变检测、`ffmpeg` 0 音轨实测、`protected zone` 防遮挡、安全边距、0 黑帧）。

## 常用命令
```powershell
# 1. 事前预检 JSON
python qa_check.py ../实验文件夹/实验01_苹果与葡萄含水量/scene_spec.json

# 2. 渲染 16:9 正式纯净 MP4（1280x720@30fps, 1.5x SSAA）
python scene_runner.py ../实验文件夹/实验01_苹果与葡萄含水量/scene_spec.json out.mp4 1280 720 30 1.5

# 3. 渲染 1080p 母版（2.0x SSAA）
python scene_runner.py ../实验文件夹/实验01_苹果与葡萄含水量/scene_spec.json out_1080p.mp4 1920 1080 30 2.0

# 4. 渲染 9:16 竖屏
python scene_runner.py ../实验文件夹/实验01_苹果与葡萄含水量/scene_spec.json out_9x16.mp4 1080 1920 30 1.5

# 5. 事后完整 QA 验收（含音轨检查）
python qa_check.py ../实验文件夹/实验01_苹果与葡萄含水量/scene_spec.json out.mp4

# 6. 一键重渲染全部 3 组跨物种实验 + 拼图 + QA 报告
python ../scripts/render_all_experiments.py
```

## 向 Remotion / HyperFrames 迁移参考
`scene_spec.json` 完全引擎无关：斜轴可用 `skewY(-16.6deg)`；`trim-path` 用 SVG `strokeDashoffset`；`+25°` 斜纹用 `<pattern>` + `<clipPath>`；泛光用双半径 `<feGaussianBlur>` + `screen`。
