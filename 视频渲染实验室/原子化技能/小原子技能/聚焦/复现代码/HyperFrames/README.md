# 名词具象图挡板纵深 HyperFrames 母工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


## 入口与参数

- 入口：`index.html`
- 唯一图片插槽：`assets/images/主体图片插槽.png`。
- 时间：3.2 秒；画布：1920×1080；帧率：30fps。
- 本地依赖：`assets/vendor/gsap/gsap-3.14.2.min.js`。
- 图片嵌入组件：`components/focus-shutter-subject-slot.js`。
- 完整运动组件：`components/focus-shutter-motion-template.js`。
- 固定层级：米黄色构成网格背景 < 上挡板 < 主体图片 < 下挡板。
- 固定节奏：主体与上下挡板于 0.16 秒同帧启动，0.66 秒共同过冲，0.86 秒同步回弹落位。
- 挡板高度：画面高度的 38%；最终中心展示带约 540px，只遮主体真实可见下沿少量区域。

## 检查与渲染

```powershell
npm.cmd run check
npm.cmd run snapshot
npm.cmd run render -- --quality high --output outputs/正式复现成片.mp4
```

正式渲染保持无授权音轨。输出经用户确认前，不替换根目录外部参考视频。

普通换图不得从本目录手工修改工程。回到技能根目录运行 `scripts/produce-focus-shutter-experiment.mjs`，它会自动建立派生实验并保持本母工程不变。
