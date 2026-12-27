---
format: 1920x1080
message: "让真实素材按口播关系被正确组织，而不是被动贴图"
arc: "单一锚点 → 极短语义点明 → 多层编组 → 证据核验 → 双项关系 → 多项轮巡"
audience: "口播视频制作与后期系统"
---

## Frame 1 — 主体单卡

- status: animated
- duration: 5.4s
- poster: 2.2s
- transition_in: cut
- scene: 固定媒体窗承载一个重点或同主题硬切片段
- src: index.html
- styleId: single-hero

媒体框保持不变，媒体可在同一槽中按语义硬切；画面不显示标题、主题词、窗口名或说明句。

## Frame 2 — 语义点缀卡

- status: animated
- duration: 5.6s
- poster: 2.7s
- transition_in: push
- scene: 一个真实画面在确有必要时由 1-2 个口播核心词做极短点明
- src: index.html
- styleId: semantic-card

默认不创建重点词。确有必要时，词必须来自当前口播、紧贴外框且完全处于媒体像素之外；不创建风格标记或说明句。

## Frame 3 — 层叠窗口

- status: animated
- duration: 6.2s
- poster: 3.8s
- transition_in: zoom
- scene: 主窗口提供上下文，多个辅窗依次锁入
- src: index.html
- styleId: window-stack

整组缓慢拉远与扶正，最后保留可读停留。

## Frame 4 — 来源连线框

- status: animated
- duration: 5.4s
- poster: 2.6s
- transition_in: focus-pull
- scene: 主题适配媒体框与可选来源注释
- src: index.html
- styleId: source-callout

来源为空时不创建连线、端点和来源卡。

## Frame 5 — 双窗对照

- status: animated
- duration: 5.8s
- poster: 3.0s
- transition_in: push
- scene: 两项并列、前后或对照
- src: index.html
- styleId: split-compare

两个窗口从相反方向进入并扶正，中轴默认只有分隔线；关系词只有在缺失会误解时才显示，并完全位于两窗空隙。

## Frame 6 — 多窗走马灯

- status: animated
- duration: 8.2s
- poster: 4.0s
- transition_in: zoom-through
- scene: 多窗网格、聚焦单项、重排双项
- src: index.html
- styleId: multi-carousel

3-6 个素材分阶段展示；每个阶段都有可读停留，不显示阶段名、编号或窗口状态。
