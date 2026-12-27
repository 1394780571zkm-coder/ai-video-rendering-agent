---
canvas: "1920x1080"
background: "#F2EBDC"
foreground: "#171A1D"
accent: "#FF5A36"
surface: "#FFF9EF"
display_font: "Archivo Black"
metadata_font: "IBM Plex Mono"
cjk_font: "Microsoft YaHei"
corner_radius: "10px"
border_weight: "3px"
mood: "editorial evidence desk, precise but human"
constraints:
  - "No blue-purple neon gradients"
  - "No copied platform chrome, logos, subtitles or reference-video wording"
  - "Keep a 150px lower caption-safe band"
  - "Every media item keeps its native aspect ratio through cover or contain"
  - "The media is the first visual focus; the default visible explanatory text count is zero"
  - "No method names, titles, body copy, statuses, IDs, phases, progress UI or bottom notes"
  - "Every added text rectangle has zero intersection with every media viewport at every frame"
---

# FRAME — 编辑台证据卡

真实视频和图片被当作一组正在编辑台上被夹持、比较和聚焦的纯净证据卡。暖米白纸面承担环境，墨黑承担结构，橙色只用于视觉聚焦；媒体关系而不是界面文字承担讲解。

## 字体

- `Archivo Black`：仅用于低透明度巨型幽灵词等纯装饰。
- `IBM Plex Mono`：只在必要来源短名需要拉丁字符时备用。
- `Microsoft YaHei`：仅用于获准的核心词、来源短名或关系词；正式云端渲染时应嵌入等价 CJK 字体。

## 密度

每个画面只需要包含：

1. 背景纸面。
2. 低对比度点阵或刻度。
3. 一个越界幽灵词。
4. 主要媒体窗。
5. 至少一个纯图形登记角标。

不以文字数量和 UI 密度作为完成度。方法名、标题、正文、状态、编号、阶段、时间码和进度 UI 都不进入画面。幽灵词是低透明度装饰，不承担信息。

## 动作语汇

- 窗口：夹入、锁定、扶正、编组、聚焦、重排。
- 必要短词：从媒体外框向外短促显现，始终不进入媒体像素；默认不创建。
- 连接线：绘出。
- 背景：极慢漂移，不抢媒体。
