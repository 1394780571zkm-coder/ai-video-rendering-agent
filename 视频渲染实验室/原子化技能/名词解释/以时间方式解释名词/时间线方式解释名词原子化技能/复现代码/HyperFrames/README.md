# HyperFrames 复现工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


- 合成：1920×1080，14.8 秒，30fps。
- 运行时：本地 GSAP，一条 paused timeline。
- 节点：四个主节点，可通过变量替换名称、年份、说明、颜色和主体图。
- 音效：两段根级 audio.clip，只绑定 node2/node3 的局部闪词。
- 素材：assets/media 下四张透明 PNG。
- 参数：variables.example.json。
- 背景：使用当前工程参数中的米白基准色。
- 遮挡约束：解释弹窗固定在 node3 与 node4 的留白区，节点主体层级高于辅助弹窗。

正式流程：lint → validate → inspect --samples 15 → snapshot --frames 8 → render --quality high。实验文件夹保存来源绿幕图、抠图成品、分析、参数、验收帧和成片。
