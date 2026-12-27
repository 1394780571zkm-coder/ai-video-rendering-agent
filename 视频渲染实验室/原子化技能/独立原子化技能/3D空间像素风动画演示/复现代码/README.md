# 复现代码说明（HyperFrames + Three.js 暗色三维体素引擎）

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


本目录为本技能**唯一可编辑母工程**，基于 **HyperFrames + Three.js（本地离线打包）+ GSAP 3.14.2** 运行，支持 `128–4096` 任意偶数像素自由画幅（`16:9` / `9:16` / `1:1` / 超宽幅）、声明式镜头 JSON 直跑与 `--scene-module` 连续三维场景扩展。

## 模块结构（`HyperFrames/`）
- `world.mjs`（`45.8 KB`）：核心 WebGL 引擎——`makeGrid` 抗锯齿透视网格、`stackModel/voxel` 法向明暗体素、`buildBloom` 1/4 分辨率多级泛光、`ringTicks`、`impactPath`、`energyStage`、`dataField`、`paperColumns`、`cameraAt` 预设与 `mountAuthoredScene` 连续场景挂载器。
- `shapes.mjs`：20 种跨领域内置体素原型 + `semanticModels` 语义正则映射（支持自定义多层 `.123` ASCII 3D 体素）。
- `plan.mjs`：镜头 JSON 校验与计划编译器（支持 `reveal / impact / fly / field / stack / connect / grow / transform / compare / focus` 等 10 种动作与 `ion / amber / glacier` 3 套色板）。
- `motion.mjs`：动画数学曲线库（`ringProgress`、`paperFront`、`columnProgress`、`centeredCells` 四象限精确点数排布）。
- `layout.mjs`：多画幅自适应布局（`viewportProfile`、`pairPositions` 横屏左右/竖屏前低后高、`companionPosition`、`dropPose` 重力下落与压缩回弹）。
- `index.html` / `scene-data.js`：HyperFrames 入口与安全区 `.label` 排版层（默认内置维修台单镜头示例）。
- `assets/vendor/`：离线内置 `three.module.min.js`、`three.core.min.js`、`gsap-3.14.2.min.js`（零外网依赖）。
- `params/`：8 份已验证可运行的参数样例（含竖屏/方屏/宽幅/完整链/纯 TXT）。
- [组件与镜头实现记录.md](HyperFrames/组件与镜头实现记录.md)：逐组件代码位置、着色器原理、参数边界与核对帧详解。

## 常用命令（在技能根目录执行）

```powershell
# 1. JSON 镜头方案直跑（含版式检查 + 渲染 30fps 无音轨 MP4）
node "./scripts/produce.mjs" --input "本轮镜头.json" --output-dir "本轮新的渲染工程" --verify-layout --render

# 2. 覆盖输出画幅与总时长（128–4096 任意偶数像素）
node "./scripts/produce.mjs" --input "本轮镜头.json" --width 1080 --height 1920 --duration 12.0 --output-dir "竖屏工程" --verify-layout --render

# 3. 连续三维场景模块（多镜共享世界 / U02–U07 扩展组件）
node "./scripts/produce.mjs" --input "文案与镜头.json" --scene-module "场景模块.mjs" --output-dir "连续场景工程" --verify-layout --render

# 4. 同步交付成片到指定结果目录
node "./scripts/produce.mjs" --input "本轮镜头.json" --output-dir "本轮工程" --video-output "指定目录/成片.mp4" --verify-layout --render

# 5. 成片硬规则自动化验收（0 音轨 / 编码 / 分辨率 / 暗底四角非渐变 / 黑帧）
python "./scripts/qa_check.py" "本轮新的渲染工程/outputs/成片.mp4"
```

> **提示**：扩展 `U02–U07` 新组件（数轴跳弧、球塔拆解、Sacks 螺旋星云、平行波面、机械夹板、能量禁区墙、3D 验证阶梯、阴阳协作环、斜轴流程板）的详细 Three.js 配方，请查阅 [../技能说明/04_万物3D体素与几何组件构建指南.md](../技能说明/04_万物3D体素与几何组件构建指南.md)。
