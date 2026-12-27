---
workflow: general-video
flow: automation
storyboard: no
message: "当口播概括一个对象众多的集合时，用反向滚动的两列图片／Logo 卡让观众立即看见规模。"
destination: local-video-skill
aspect: 1920x1080
language: zh-CN
audience: "需要把口播抽象集合可视化的视频制作人员"
length: 8.4s
angle: mechanism-demo
---

## Intent

建立一个可复用原子化技能，只复刻参考片周边的双列反向素材流。真人版把中央区域留给用户自己的自拍视频；无人版让两列扩展覆盖整幅横版画面。

## Assets

- `用户输入.json` — 当前案例的对象列表与是否真人出镜。
- `assets/cards/` — 正式使用时放入每个对象对应的已授权图片或 Logo。

## Notes

- 不复刻参考视频中的人物、场景、字幕、商标组合、水印或比例。
- 测试默认使用原创文字标记卡，只验证布局和动效机制。
