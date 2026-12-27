---
workflow: general-video
flow: automation
storyboard: no
message: "把口播快速列举的多个名词按当前话题具象化，旧组退出、核心跨段保留，并只用有证据、持续流动的蚂蚁线关系收束。"
destination: local-video-skill
aspect: 1920x1080
language: zh-CN
audience: "需要把短口播里的多个名词快速可视化的视频制作人员"
length: 10.8s
angle: mechanism-demo
---

## Intent

复刻“当前话题名词逐个出现，换话题时旧组退出，跨段核心保留，最后建立必要关系”的表达机制。参考片中的人物头像、字幕、水印、音轨和具体素材组合都不进入新技能。

## Assets

- `用户输入.json`：名词、话题组、图片、进入/退出时间、并排行、核心换位和关系。
- `assets/chroma-source/`：AI 生图得到的纯色绿幕源。
- `assets/nouns/`：正式渲染使用的 AI 绿幕抠图透明 PNG；本技能不以 SVG 替代名词图。
