---
workflow: motion-graphics
flow: automation
storyboard: no
message: "让一张名词具象化图片与上下黑色挡板同帧启动，在一秒内同步冲入、过冲并回弹制造前后纵深"
destination: atomic-skill-master
aspect: "16:9"
language: zh-CN
audience: Chinese video creators
length: "3.2s"
---

# Brief

## Intent

复刻名词具象图的挡板纵深结构，不复制外部参考的字幕、人物、账号包装或音频。

## Locked decisions

- 中心只使用无文字的名词具象化主体图。
- 背景使用米黄色双尺度构成网格。
- 上挡板在图片后方，下挡板在图片前方。
- 两块挡板高度都缩到画面高度的 38%，中心最终保留约 540px 展示带。
- 主体与上下挡板于 0.16 秒同帧启动，0.66 秒同时越过最终落点，再于 0.86 秒同步回弹落位。
- 输出为 1920×1080、30fps、无音轨 MP4。
