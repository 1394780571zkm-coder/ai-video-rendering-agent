# 外卖平台与 AI 配送：名词深度拆解二真实 3D 母项目

当前 Three.js 均分无声终版已经通过真实 3D 门禁。当前母案例的复刻依据是 `../../技能说明/视频生成规范/01_视频动画复刻规则.md`，稳定的视觉空间和验收依据是 `../../技能说明/视频生成规范/02_视频动画泛化模板.md`，输入字段与可变边界见 `../../技能说明/视频生成规范/03_动画变量生成规则.md`，声音行为的唯一依据是 `../../技能说明/音效规则.md`；正式成片为 `outputs/名词深度拆解二-外卖平台-AI配送-3D均分无声终版.mp4`，最终 MP4 抽帧接触表为 `validation/final-mp4-3d-balanced/contact-sheet.png`。

本目录只证明当前“外卖平台—AI 配送”母案例已经完成并通过验收；尚未以另一套主题、名词、关系和 AI 图标完成独立渲染实验，因此不得声称跨主题整技能直跑已经验证。

## 常用命令

```powershell
npm.cmd run build
npm.cmd run check
npm.cmd run snapshot
npm.cmd run render:user
```

此前精修版、重做版和旧二维成片均只作迭代对照；它们不能作为新实验的视觉合格证据。

## 可变内容

编辑 `params/current.json` 后运行 `npm.cmd run build`。该文件只接受已经完成语义判断的名词、关系、整体前提、外部变量和最终变化。

五张正式图标必须提前放入 `assets/icons/transparent/`。它们必须是 AI 生图、绿幕抠像后的透明 PNG；构建器会检查 PNG 文件签名和必需文件，缺图时失败，不生成 SVG、emoji 或代码占位图。完整图标规则引用 `../../技能说明/图片生成规范/03_变量生成规则.md`。

## 固定实现

- `index.template.html`：固定运动与视觉骨架；
- `scripts/build-composition.mjs`：参数校验和 HTML 生成；
- `index.motion.json`：可寻址运动断言；
- 三维场景层：项目本地 Three.js/WebGL、实体网格、真实灯罩和相机；
- `validation/check-template.mjs`：模板、资源、无音频、无渐变和本地依赖门禁；
- `validation/verify-silent-output.mjs`：正式 MP4 的单视频流、零音频流和零隐藏流门禁；
- 最终 MP4 抽帧：按真实 3D 权威文件逐项对照参考阶段。

绿幕来源和透明成品同时保存在 `assets/icons/`，不得只留下最终 PNG。
