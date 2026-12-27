# 唯一母工程（HyperFrames — 差评君科技科普全能风格）

## 引擎架构

本母工程为 **100% 离线确定性 HTML + CSS 3D + SVG 半色调蚀刻 + GSAP 混合引擎**，专为 HyperFrames 逐帧渲染设计：

- `index.html`：HyperFrames 主入口（`1920×1080`，`30fps`），注册 5 款本地精选中英字体与确定性主时钟 `window.__timelines["chaping-tech-explainer"]`。
- `assets/css/chaping-studio.css`：纯色双舞台石纸/深炭黑令牌、零渐变底图规则、3D手机、暗黑网格终端、3D等轴领地、实体灰牛皮档案夹、3D机械键帽与胶片刻度暗框样式系统。
- `assets/js/halftone.js`：确定性 Mulberry32 半色调圆点蚀刻图形生成器（侧脸人像、解剖大脑、复古话筒、离线黑云、吊臂麦克风、波形条、无限人群点阵与几何品牌徽章）。
- `assets/js/scenes.js`：8 大参数化场景模块 + 1080p 词性标准图例生成器 `posShowcasePlate`。
- `assets/js/engine.js`：跨段落丝滑转场导演调度器（`slide` / `zoom` / `fade`）。
- `scripts/check-integrity.mjs`：静态硬规则自动判对器（拦截渐变背景、外链 CDN、`Math.random()`、工程调试文案与缺失本地依赖）。

## 派生新实验命令（严禁直接覆写母工程做临时测试）

```powershell
node scripts/produce.mjs --input <剧本.json> --output-dir <实验目录/复现代码/HyperFrames> --render --snapshots
```
