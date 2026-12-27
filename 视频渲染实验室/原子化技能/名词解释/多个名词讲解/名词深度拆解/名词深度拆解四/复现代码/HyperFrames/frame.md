---
colors:
  background: "#D7D1C6"
  surface: "#E2DDD4"
  ink: "#211A18"
  paper: "#F5F0E8"
  accent: "#B74745"
  accent_soft: "#E3AAA1"
  stable: "#5D796C"
  muted: "#5F5954"
  quiet: "#A69D94"
typography:
  display_family: "Noto Sans JP"
  display_weight: 700
  body_family: "Noto Sans JP"
  body_weight: 400
  data_family: "Space Mono"
  data_weight: 700
spacing:
  canvas_padding: "64px"
  scale: ["12px", "20px", "32px", "48px", "64px"]
  density: "medium"
components:
  corners: "0px for structural cards; 999px only for the final conclusion capsule"
  border: "2px solid ink at full video contrast"
  depth: "directional lower-left trail shadows with a contact core on raster objects only; no generic card shadows"
---

# 斜面种苗经济图谱

## Concept

把整张画面当成一块略带网格的农业研究桌面。主体像有重量的样品一样落到桌面，关系线像分析员的笔迹继续向下，最终镜头靠近经济比较板完成论证。

## Frame rules

- 保持暖灰背景与更亮一阶的斜面，不使用全屏渐变。
- 黑色索引条承担名词识别，砖红只强调商业/风险语义，灰绿色只强调稳定方案。
- 使用 Noto Sans JP 承载中文，Space Mono 只承载索引、英文注释与数字。
- 结构卡保持直角和细边；只有最终结论使用胶囊圆角。
- 位图本身不带投影；HTML 用一个接触暗核和一条左下斜向柔长拖尾组成阴影，并随落地同步压深、缩短和复位。

## Avoid

- 不使用霓虹、玻璃拟态、渐变文字、网页式等宽卡片网格。
- 不复制参考视频水印、玉米模型、原字幕字体或原音轨。
- 不添加未经文稿支持的新指标、真实数值或农业结论。
