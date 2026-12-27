---
colors:
  background: "#E5E0D8"
  surface: "#F3EEE6"
  ink: "#171311"
  paper: "#FFFDF8"
  accent: "#D20718"
  accent_soft: "#FF8B84"
  stable: "#008C27"
  muted: "#5B534D"
  quiet: "#AAA29A"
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
  depth: "subject-shaped gray silhouette shadows projected to the lower right; soft before contact and crisp after landing"
---

# 斜面种苗经济图谱

## Concept

把整张画面当成一块略带网格的农业研究桌面。主体像有重量的样品一样落到桌面，关系线像分析员的笔迹继续向下，最终镜头靠近经济比较板完成论证。

## Frame rules

- 保持干净的浅暖灰背景与更亮一阶的斜面，不使用颗粒噪点或全屏渐变。
- 黑色索引条承担名词识别，高饱和红强调商业/风险语义，高饱和绿强调稳定方案。
- 使用 Noto Sans JP 承载中文，Space Mono 只承载索引、英文注释与数字。
- 结构卡保持直角和细边；只有最终结论使用胶囊圆角。
- 位图本身不带投影；HTML 必须复制同一主体透明图生成灰色剪影。底影与主体保持同向、同尺寸、同位置，禁止整体缩放。右下区域必须与主体 100% 重合；只用多级负方向偏移让左上边缘逐级超出：近层约 3px、中过渡层约 7px、远层约 12px，透明度递减、虚化从约 1.5px 增至 5px。落地前整体仍可稍软，撞击时压深，回弹时变淡。

## Avoid

- 不使用霓虹、玻璃拟态、渐变文字、网页式等宽卡片网格。
- 不使用独立红点、填充三角或颗粒纹理；关系箭头未开始绘制前必须完全隐藏。
- 不复制参考视频水印、玉米模型、原字幕字体或原音轨。
- 不添加未经文稿支持的新指标、真实数值或农业结论。
