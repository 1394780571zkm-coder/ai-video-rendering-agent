---
workflow: general-video
flow: automation
storyboard: no
message: "技术上能自留薯种，不等于整季经济上更划算"
destination: local-reference-video
aspect: 1920x1080
language: zh-CN
audience: 中文农业知识短视频观众
length: 14.4s
angle: commercial-planting-stock-economics
---

## Intent

把参考视频的“商业种子 → 自留种源 → 稳定性 → 经济账”斜面知识图谱改写成商业红薯种苗版本。保留持续斜面、主体落地轻弹和末段比较板推近，不复制玉米模型、水印或原片声音。

## Assets

- `assets/images/commercial-sweet-potato-stock.png` — 商业红薯种苗主主体。
- `assets/images/saved-seed-tubers.png` — 农户自留薯种主体。
- `assets/images/virus-free-slips.png` — 脱毒种苗与稳定性主体。
- `../../参考视频/深度推导五_斜面曲线关系链.mp4` — 构图与镜头时序依据，不进入成片。
- `../../references/reference-video/商业种子_原文稿.txt` — 论证顺序依据，不进入音轨。

## Customizations

- 三个主体都以 AI 绿幕位图抠像，不用 SVG 或程序图形冒充。
- 主体投影由母版复制同一透明位图生成灰色剪影；底影与主体同向、同尺寸、同位置，不整体放大。模拟右下角打光：右下侧保持 100% 重合，只用 3px、7px、12px 的多级左上偏移形成透明度递减、虚化逐增的边缘延伸；落地前稍软，接触时压深，回弹时略淡。
- 纸面不出现颗粒噪点、独立红色锚点或未连接的填充三角；红绿功能色使用高饱和版本。
- 整段保持完全静音且最终 MP4 不含音频流。

## Notes

- 比较板中的数值必须标明“示意指数”，不得冒充田间统计。
- 只做一个连续场景，不增加片头、片尾、BGM 或额外章节。
