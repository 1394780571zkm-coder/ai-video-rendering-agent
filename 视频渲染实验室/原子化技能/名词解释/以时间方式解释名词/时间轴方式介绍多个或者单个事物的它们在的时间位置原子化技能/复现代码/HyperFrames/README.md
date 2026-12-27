# HyperFrames 泛化工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


## 作用

此工程实现“中心主体 + 广角弧形刻度尺 + 年份滚动 + 主体沿弧尺曲线上移副本换代 + 结论闪入”的可变量化动画。

```text
画布：1920x1080
帧率：30fps
时长：12.8s
运行时：本地 GSAP
组合 ID：wide-ruler-time-positioning
```

## 文件

- `index.html`：正式组合入口。
- `index.motion.json`：动画、滚尺和音效的机器可读时序。
- `variables.example.json`：电池实验变量示例。
- `.hyperframes/expanded-prompt.md`：设计目标和实现约束。
- `assets/vendor/gsap.min.js`：本地 GSAP。
- 默认无音轨，旧外部参考音效已清理。
- `assets/media/`：待放入正式透明 PNG。

## 需要补齐的图片

```text
assets/media/伏打电堆主体.png
assets/media/锂离子电池主体.png
assets/media/储能电池主体.png
```

电池实验的三张正式透明 PNG 已补齐。未来换题时，仍应先按实验素材清单生成纯色幕布来源图，再使用项目通用抠幕工具得到透明 PNG。

## 变量

渲染时使用对象形变量文件：

```powershell
npx hyperframes render . --variables-file variables.example.json --strict-variables
```

电池实验已经完成正式渲染。上面的命令用于未来换题或变量化复用。

主要变量：

- 三张主体路径。
- 三个数值年份。
- 三组屏幕标签和节点说明。
- 结论短语。
- 每年像素密度。
- 主、次刻度步长。
- 纸张、墨色和强调色。

如果只需要一个主体，让三个主体变量指向同一张透明 PNG 即可。

## 年份计算

`index.html` 按以下公式生成刻度位置：

```text
screenX = 960 + (year - currentYear) * pixelsPerYear
screenY = arcY(screenX)
```

滚动到目标节点：

```text
currentYear = targetYear
```

时间线补间 `currentYear`，每根刻度、年份和锚点都在滚动时重新落到同一条屏幕弧线上，因此替换年份后不需要手改坐标，也不会在两侧悬空。

## 主体弧形换代

三个主体是独立运动层。需要换代时，主体横向位置被送入弧尺自己的 `arcPoseAtX()`，再减去弧尺中心高度，因此上方运动轨迹就是下方弧线的垂直上移副本，不再使用独立半径和角度端点。旧主体向左转出，新主体从右侧沿同一复制曲线转入中心；两者不做交叉淡化。主体换代与对应滚尺段共用同一开始时间和持续时间，因此滚尺启动的同一帧主体开始移动，目标锚点到达中心的同一帧新主体也到达中心。电池实验使用中心左右各 `1140px` 的画外端点和 16 个预计算横坐标姿势保持 seek-safe。

## 音效结构

两个音频片段都是 `#root` 的直接子 `audio.clip`，分别对应两次滚尺启动；每段滚动只播放一次，不顺排覆盖整个滚动区间。实际播放由以下标准属性控制：

```text
data-start
data-duration
data-media-start
data-volume
data-track-index
```

同时用 `data-audio-trigger="scroll-start"` 和 `data-audio-trigger-mode="once-per-scroll"` 保存单次触发语义。代码没有调用 `play()`、`pause()` 或 seek。

## 正式内容限制

工程必须通过原子化技能规则库中的正式成片禁项检查。画面中的年份、节点名和结论短语来自口播，属于正式内容。

## 验证顺序

补齐素材后依次执行：

```text
lint
check --snapshots
keyframes
关键时间点 snapshot
人工检查
render
```

人工重点检查 `3.25s`、`3.85s` 与 `7.70s` 的滚尺/主体同步启动帧、两次主体弧形换代的中点/终点、`10.90s` 和末帧。

## 当前状态

```text
HTML/CSS/SVG/GSAP：已完成
变量示例：已完成
音效单次触发声明：已完成
主体图片：已完成
视频渲染：已执行
```
