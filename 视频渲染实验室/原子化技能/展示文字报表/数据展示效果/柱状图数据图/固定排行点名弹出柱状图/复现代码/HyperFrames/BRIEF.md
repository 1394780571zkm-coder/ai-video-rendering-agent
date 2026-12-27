---
workflow: motion-graphics
flow: automation
storyboard: no
message: "固定数据不换行位，口播点名哪一项，哪一项就在斜向柱状图中向前弹出。"
destination: desktop-video
aspect: 1920x1080
language: zh-CN
audience: 中文视频观众
length: 10
angle: fixed-rank-mentioned-popout
narration: no
---

## 用户明确要求

- 复刻参考视频中的深蓝科技背景、白色数据面板、青蓝框线、斜向透视和横向彩色柱状图。
- 数据行位置固定，不因数值高低换位。
- 用户或口播提到某项时，仅该项从数据表中向前弹出并高亮。
- 行间距始终一致，动画必须丝滑、确定性、无随机数。
- 使用“高考各省考分数据”作为独立示例。

## 执行决定

- 参考视频中的人物、字幕、平台水印和账号包装全部排除。
- 使用 1920×1080、30fps、约 10 秒、无口播的单镜头动态图表。
- 点名弹出采用稳定 DOM 身份、父行 z 方向感、横向位移、轻微放大和亮度聚焦，不改动基础行位。

