---
colors:
  background: "#EEEADF"
  paper: "#FFFDF7"
  ink: "#16222A"
  muted: "#67736C"
  coral: "#E45B3F"
  green: "#266B5D"
  blue: "#365E9D"
  mustard: "#D59B2B"
  mint: "#DCE7E1"
  peach: "#F0D9C6"
  powder: "#D9E1F2"
  mauve: "#E8D9E8"
typography:
  display_family: "Smiley Sans"
  display_weight: 700
spacing:
  canvas_padding: 72
  card_gap: 85
  card_padding: 30
  dense_gap: 18
components:
  card_radius: 18
  ribbon_radius: 12
  border_width: 3
  hard_shadow_offset: 8
---

## Overview

一块被镜头拍摄的纸片推理墙。颜色来自印刷油墨和分类便签，不模拟软件界面，不做玻璃拟态，也不复制参考片的灰黑小屏卡片。

## The Frame

- 米白色纯色纸张背景，使用真实 DOM 细线增加层次。
- 四张线索卡占据画面主区，每张有不同纸色、编号、名词和一个短解释区。
- 结尾用收拢框、逻辑标签、思考者位图和纸条问题构成第二视觉中心。

## Composition Rules

- 卡片先并列，再逐项放大，最后收拢；不能一开始就堆成结论。
- 屏幕文字只保留名词、极短解释、问题和结论。
- 思考者主体在右侧保护区；问题纸条位于其头顶留白，不覆盖脸部。
- 主体和卡片在任何时间都不得互相遮挡。

## Motion Character

稳、准、可推理。卡片入场使用平滑缩放落位；逐项讲解采用聚焦与退焦；收拢时有机械整理感；只有问题纸条允许一次轻微 Q 弹。

## Do Not Use

- 禁止玻璃卡、霓虹光晕、软件窗口顶栏、手机屏幕比例和原片灰黑 UI。
- 禁止模糊阴影；只允许硬偏移纸片阴影。
