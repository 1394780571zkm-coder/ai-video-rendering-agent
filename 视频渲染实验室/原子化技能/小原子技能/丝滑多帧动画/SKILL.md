---
name: smooth-multi-frame-animation
description: Turn 8-24 ordered transparent PNG stages of one subject into a smooth, deterministic, shared-anchor frame animation. Use for biological growth, assembly, unfolding, construction, aging, or other staged transformations that must stay planted on one contact point; supports foreground occlusion such as soil covering a root neck. Do not use for two-to-three abrupt character emotion swaps with a paper-crumple transition, continuous skeletal motion, or unrelated subjects changing identity.
---

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


# 丝滑多帧动画

## 表达任务

把同一主体的多个离散形态按时间顺序连接成连续变化，让观众看见“从一个状态逐步长成另一个状态”，同时用一个共享锚点消除漂移、悬空和陷入承载面的错误。

## 最少输入

- 8 至 24 张按顺序命名的透明 PNG；每张尺寸相同、主体身份连续。
- 主体在图片内的共享锚点，以及该锚点在视频画布中的目标坐标。
- 目标时长、画布尺寸、纯色背景和是否需要前景遮挡层。
- 如果使用承载面，提供承载面基线与允许覆盖锚点的像素范围。

## 不要在这些情况下调用

- 只有 2 至 3 个离散人物情绪，并需要纸团中空辐射切换，或需要同源拆层的定格纸片舞台：交给相邻的 `paper-stop-motion-stage`。
- 需要走路、转身、口型或关节连续运动：使用骨骼、路径或关键帧动作技能。
- 相邻帧不是同一主体，或不能确定共同接触点：先修素材，不用淡化漂移掩盖问题。

## 选中后的读取顺序

1. 读 `技能说明/视频生成规范/02_视频动画泛化模板.md`，确认锁定的帧替换骨架。
2. 读 `技能说明/视频生成规范/03_动画变量生成规则.md`，生成受限变量。
3. 需要新建或重做位图帧时，再读 `技能说明/图片生成规范/` 三件套。
4. 读 `复现代码/HyperFrames/README.md`，准备素材并执行母工程。

## 执行入口

```powershell
node scripts/produce-smooth-multi-frame-animation.mjs --validate-only
node scripts/produce-smooth-multi-frame-animation.mjs --output "outputs/成片.mp4"
```

## 当前水稻母工程基线

- 输出严格为 12 fps、2 秒、24 个编码帧。
- 输出帧 0–11 让 `frame-01` 稻种用一秒沿重力式弧线从左上方落到中心土面；水平匀速、垂直加速。
- 输出帧 12–23 用独立的一秒、12 帧依次显示 `frame-02` 至 `frame-10`；较复杂的后期生长阶段允许保持两帧，成熟状态固定落在第 24 帧。
- 从发芽帧开始恢复共享根颈锚点 `(960,806)`，并由前景土层覆盖 6 px；落种阶段只移动种子，不移动土壤或镜头。

默认入口只验证并渲染当前唯一母工程。新题材先在独立实验包中替换帧序列与参数；除非证明是母工程的共同错误，不回写母工程。

## 输出边界

本技能负责帧序列、共享锚点、短交叉溶解、承载面前后层级和正式 MP4；不负责字幕、口播、配乐、长篇解释、人物包装或多镜头叙事。
