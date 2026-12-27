---
colors:
  canvas: "#F3F1EC"
  paper: "#FBFAF6"
  paper_alt: "#ECE9E2"
  ink: "#171717"
  ink_muted: "#66635E"
  grid: "#C8C5BE"
  mint: "#20D9AE"
  mint_soft: "#BCEFE3"
  yellow: "#FFC431"
  coral: "#FF4B32"
  magenta: "#E42A91"
typography:
  chinese_display:
    family: "Smiley Sans"
    weight: 400
  ui:
    family: "Montserrat"
    weight: 700
  data:
    family: "Georgia"
    weight: 700
  mono:
    family: "JetBrains Mono"
    weight: 700
spacing:
  frame_safe: "64px"
  panel_gap: "32px"
  grid_cell: "44px"
components:
  border: "3px solid #171717"
  thin_rule: "2px solid #171717"
  card_radius: "26px"
  pill_radius: "999px"
  box_depth: "60px"
---

## Overview

概念角度：把美团画成一张可以真正飞入、翻阅和展开的“即时服务系统纸面模型”，让镜头代替鼠标完成深度拆解。

## The Frame

- 画布为淡白纸面，不使用纯白；叠加低对比网格、轻微径向暗角与少量套准标记。
- 主层是由前、后、左、右、顶、底六个面围合同一中心的黑线 3D 名词方块、右侧平面报表板和主方块底边附着的四个圆角信息块。
- 前景只保留编号、英文索引、细线和锚点，不添加与文稿无关的装饰文案。

## Composition Rules

- 第一稳定总览近似参考：主牌占左侧约 52%，右侧报表占约 43%；四个入口只占主牌自身宽度，不延伸到右侧报表下方。
- 主牌自身不使用局部 `rotateX`、`rotateY` 或 `rotateZ` 制造歪斜；正面与工作台背景保持同一世界朝向。独立锚点承载 60px 深度的闭合六面体，并用右下偏轴透视稳定露出后框、右侧与底侧。三个可见面的黑色接缝必须连续，右侧和底侧必须显示斜线排线，不能只留下平面描边。网格在世界相机的 3D 透视下形成轻微汇聚。
- 活跃信息卡被镜头送到画面中心，卡片自身不在屏幕上跳切。
- 每次阅读状态至少保持 1 秒；所有必读文字只在近乎正面的清晰落点出现。

## Type

- “美团”使用透明位图艺术字，不用普通字体或 CSS 渐变冒充。
- 中文短标题使用本地 `Smiley Sans`；英文索引和技术标签用 `Montserrat` / `JetBrains Mono`。
- 数字或量级使用 `Georgia` 粗斜体，启用等宽数字。

## Motion

- 唯一镜头写入者控制整个 `.world` 的 `x/y/z/rotateX/rotateY`。
- 镜头语法按 `3d-camera-flight`：建立 → 左牌落点 → 右报表落点 → 下方卡片巡游 → 最终拉回。
- 右侧报表只有两个可见窗口：规模/关系阶段进入，四卡阶段完整退场；技术变化阶段再次进入，最终结论前再次退场。
- 卡片展开按 `anchored-layout-expand`：布局先按展开态写好，遮罩内的 sheet 用位移露出，不补间高度。
- 图表按 `stat-bars-and-fills` 和 `svg-path-draw`：量级条从基线生长，连接线和技术路径从实测长度绘制。

## Do Not

- 不使用 CDN、网络图片、运行时请求、随机数、循环不止的动画。
- 不复制参考片的 TCS 数据、水印、字幕皮肤或第三方排行结论。
- 不虚构美团精确收入、员工数、市值或订单数；只使用文稿提供的量级。
- 不让多个时间线或多个函数同时改写世界镜头 transform。
- 不显示年份、版本号或“003 / 2026”一类与内容无关的模板尾标。
- 不生成或加入旁白/TTS、背景音乐、环境声、音效或任何其他声音；成片不得含音频流。
