# 画面渲染方法库

供制作视频画面的智能体检索。资料摘自 `garden-skills-main/skills/motion-showreel`，保留原文中的技术路线、实现配方与风格规则；原项目采用 MIT 许可，见 [LICENSE](LICENSE)。这里是知识库，不是可直接运行的完整视频工程。

## 先读什么

1. 想实现具体效果：读 [recipes.md](recipes.md)。它包含 15 种可复用写法，包括点变线、SVG 描边、粒子组字、粒子发射器、遮罩转场、拖影、节拍驱动和伪 3D。
2. 想决定画面语言：读 [styles/INDEX.md](styles/INDEX.md)，再挑对应的风格文件。共 43 种风格；每份都有适用场景、技术路线、材质、运动、镜头和常见问题。
3. 想决定用 Canvas、SVG、DOM、WebGL 或 Three.js：读 [stack.md](stack.md)。
4. 想设计运动、转场、镜头、排版、配色和质感：读 [craft.md](craft.md)。
5. 配方里的 `spring`、`seg`、`ease`、`hash`、`noise2`、`setupCanvas` 等函数定义在 [helpers/motion.js](helpers/motion.js)。

## 按需求定位

| 想做的画面 | 查阅 |
| --- | --- |
| 画线、路径生长、线稿勾勒 | [一笔线描](styles/one-line.md)、[白板手绘](styles/whiteboard-explainer.md)、[工程蓝图](styles/blueprint.md)、[SVG 描边配方](recipes.md#10-svg-描边logo手写标注) |
| 点变线、进度条伸展 | [前后沿拉伸配方](recipes.md#2-前后沿拉伸指示条进度条点变线) |
| 粒子聚合成字、爆散、流场 | [粒子场](styles/particle-field.md)、[粒子组字配方](recipes.md#7-粒子组字无状态写法) |
| 火花、彩纸、尾迹粒子 | [无状态发射器配方](recipes.md#8-无状态发射器火花尾迹彩纸)、[拖影配方](recipes.md#13-拖影不开运动模糊时的快速运动) |
| 几何阵列、噪声波纹 | [生成几何](styles/generative-geometry.md)、[液态着色器](styles/liquid-shader.md) |
| 数据图表、数字增长 | [数据动效](styles/data-motion.md)、[等距信息图](styles/isometric-infographic.md)、[计数器配方](recipes.md#9-计数器) |
| 纸张、油墨、手绘、玻璃质感 | [纸艺分层](styles/paper-cut.md)、[水墨](styles/ink-wash.md)、[玻璃材质](styles/glass-material.md)、[材质与质感方法](craft.md#9-质感层) |
| 故障、CRT、色差与半调 | [数字故障](styles/glitch-digital.md)、[CRT/VHS](styles/crt-vhs.md)、[WebGL 后期配方](recipes.md#12-webgl-后期crt--色差--暗角--半调都在这一层) |
| 文字入场、遮罩与穿越转场 | [遮罩逐字配方](recipes.md#1-遮罩逐字字从基线下面弹上来)、[转场语法](craft.md#5-转场语法)、[穿越转场配方](recipes.md#5-穿越转场镜头冲进一个点里面是下一镜) |

## 给智能体的使用原则

- 先按叙事目标选画面方法，再选技术栈；同一镜头只用必要的两三种辨识信号。
- 需要随机感时使用固定种子，并让任意画面由时间 `t` 独立求值，保证跳帧、预览与正式渲染一致。
- `recipes.md` 的代码是实现骨架，其中 `ctx`、画布大小、字体、素材和时间安排由实际工程提供。可以引用 `helpers/motion.js` 的辅助函数，但要适配目标渲染器。
- 风格文件中的配色、字体、时长和参数是示例；结合项目品牌、画幅、口播和素材重新设定。
- 需要扩大知识库时，按 [styles/_template.md](styles/_template.md) 补充风格，避免把具体故事当成通用规则。

## 收录范围

本目录收录画面风格、视觉实现配方、画面技法、技术选型和配方所需的纯函数。未收录原仓库的网站、演示工程、音频生成、录制发布、项目管理和图像提示词等内容。风格原文中的少量声音建议保留为上下文，视觉实现可直接忽略。
