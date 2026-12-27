---
workflow: general-video
flow: automation
storyboard: no
message: "把多个并列线索逐项展开，再收拢成一个可推理的整体结论"
destination: internal-skill-library
aspect: 1920x1080
language: zh-CN
audience: 视频渲染实验室的技能调用者
length: 15s
angle: atomic-skill-experiment
---

## Intent

把用户提供的参考视频与文字理解原子化为一套可复用的“并列线索深拆”视觉能力，并用一个全新题材验证：卡片先并列出现，需要展开的卡片进入焦点并显示短解释，随后全部线索收拢成统一结论，最后由思考者与问题气泡完成推理落点。

## Assets

- `assets/media/思考者_透明.png` — Codex 原创绿幕生图经本地抠图得到的实验主体。

## Customizations

- 采用原创的纸片磁贴信息墙，不复刻原片的 UI 比例、配色、边框、字体或具体排版。
- 正式实验使用一个全新题材“城市韧性”，不重做原片案例。
- 除思考者位图外，卡片、连接线、集合框和问题气泡均由代码生成。

## Notes

- 默认静音；本实验只验证视觉语法与节奏，不吸收原片音频和讲解人物包装。
- 背景与正式输出分别执行原子化技能规则库中的长期视觉硬规则和成片禁项。
- 参考片只提供动作机制证据，不作为 UI 复刻目标。
