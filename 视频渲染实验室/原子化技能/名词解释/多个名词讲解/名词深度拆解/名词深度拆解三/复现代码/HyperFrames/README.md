---
title: 名词深度拆解三 HyperFrames 母工程
status: 主框几何绑定已提升并通过检查
updated: 2026-08-02
---

# HyperFrames 母工程

## 身份

本目录是“名词深度拆解三”的唯一可编辑母工程。普通换稿通过受控 JSON 和根目录生产脚本进入，不复制或重写第二套 HTML、CSS、镜头与时间线。

## 成功基线

- 正式输出：`outputs/美团_名词深度拆解三.mp4`
- 对外参考：`../../参考视频/名词深度拆解三_美团优秀案例.mp4`
- SHA256：`3A2BE6ED35C2ECDBFE0E7DC23330E3DEA4A28B7B04C2130AFEA536BA28ECA410`
- 规格：1920×1080、30fps、66 秒、H.264、音频流 0。

## 主要入口

| 文件 | 职责 |
|---|---|
| `index.html` | 唯一画面与 GSAP 时间线实现 |
| `params/内容输入.json` | 当前内容输入示例 |
| `params/固定时序.json` | 画布、卡片 ID、相机姿态和主框几何绑定机器权威 |
| `scripts/build-input.mjs` | 校验输入并生成 `runtime-data.js` |
| `runtime-data.js` | 由构建脚本生成的浏览器运行数据 |
| `index.motion.json` | 运动检查声明 |
| `assets/media/` | 绿幕来源、抠图中间件和最终透明艺术字 |
| `assets/fonts/` | 本地中文展示字体 |
| `assets/vendor/gsap/` | 项目内固定 GSAP 3.14.2 |
| `outputs/` | 首个成功复现的技术原件 |

## 推荐生产入口

从技能根目录先看计划：

```powershell
node scripts/produce.mjs --input "复现代码/HyperFrames/params/内容输入.json" --target "美团" --output "实验文件夹/新实验/渲染结果/美团_名词深度拆解三_新成片.mp4" --plan-only
```

确认后删除 `--plan-only`。根脚本固定执行：

```text
build:input
→ HyperFrames check
→ high quality render
→ ffprobe
```

## 母工程内调试命令

```powershell
npm.cmd run build:input
npm.cmd run check
npm.cmd run dev
npx.cmd --yes hyperframes@0.7.88 render --quality high --output "outputs/新输出.mp4"
```

正式生产优先使用根目录 `scripts/produce.mjs`，母工程内命令只用于维护与调试。

## 允许改变

- `params/内容输入.json` 中声明的名词、艺术字路径、英文身份行、规模四行、中心机制、四卡文字和最终结论。
- 新名词对应的本地透明艺术字资产。

## 禁止改变

- 1920×1080、30fps、66 秒。
- 主框、右板、四卡的数量和空间关系。
- 主框、顶部横栏和四卡共用 `layoutBindings`：顶部横栏贴合上边缘，四卡连同间距完整铺满下边缘。
- 相机姿态与固定时序。
- 主框正面与背景工作台的平行关系。
- 本地 GSAP 版本与引用路径。
- `audio: []` 和最终无音频流合同。
- 普通换稿不得修改 `index.html` 或创建第二条时间线。

## 本地依赖

- GSAP：`assets/vendor/gsap/gsap-3.14.2.min.js`
- SHA256：`C174BFCE53A729418D57A8AD8625E7247C793A22FEF8E2851E3CFA3DE9CD8280`
- 中文字体：`assets/fonts/SmileySans-Oblique.ttf.woff2`
- 运行时不使用 CDN，不向上跨目录引用共享依赖。

## 维护验收

修改锁定项时必须在独立实验副本中完成：

```text
build
→ check
→ 实际 high quality render
→ ffprobe
→ 最终 MP4 关键帧目视验收
```

通过前不得覆盖当前参考视频或把实验改动写成跨主题稳定结论。

## 当前几何绑定

- `params/固定时序.json` 同时拥有相机与 `layoutBindings` 的唯一机器权威。
- `scripts/build-input.mjs` 校验固定几何并自动注入运行数据，内容 JSON 不能覆盖。
- `index.html` 把顶部横栏和四卡直接绑定到 `hero-shell` 主框表面锚点，并在运行时复查父级、宽度、起点和四卡数量。
- 母工程已使用 HyperFrames 0.7.88 完成完整检查：运行时 0、布局 0、运动 0、对比度 79/79。
- 本次只提升母工程与规则，没有替换现有正式参考视频或旧的正式输出 MP4。
