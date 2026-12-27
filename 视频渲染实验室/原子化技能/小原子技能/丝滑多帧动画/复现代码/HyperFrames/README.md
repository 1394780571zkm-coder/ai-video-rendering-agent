# HyperFrames 唯一母工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


## 基线

- 构图：1920×1080，12 fps，2 秒，恰好 24 个编码帧。
- 时间线：输出帧 0–11 为一秒弧线落种；输出帧 12–23 为一秒、12 帧的 `frame-02` 至 `frame-10` 发芽到成熟。
- 背景：纯色 `#EEE8D8`。
- 生长帧：`assets/rice-frames/frame-01.png` 至 `frame-10.png`。
- 图片内共享锚点：`(450, 705)`；画布目标锚点：`(960, 806)`。
- 土壤基线：`y=800`；真实土壤前景覆盖根颈 6 px，植物位于土壤背层与前景层之间。
- 纸边：沿真实水稻轮廓保留中等 5%–7% 纤维边，不使用大白纸底板。
- 正式输出：`outputs/正式复现成片_单株水稻剪纸生长.mp4`。

## 生成基线位图

```powershell
npm.cmd install
npm.cmd run assets
```

`scripts/generate-rice-assets.mjs` 从 AI 生成并去幕的 `assets/generated/rice-growth-spritesheet-v3-tight-alpha.png` 拆出十阶段主体，保留最大连通主体、向外扩张 4 px 纸边、统一锚点，并写出 `assets/rice-frames.json`。正式帧登记为 AI 位图素材的确定性后处理结果。

## 验证与渲染

```powershell
npm.cmd run check
npx.cmd --yes hyperframes@0.7.90 snapshot . --at 0.01,0.09,0.17,0.26,0.34,0.42,0.51,0.59,0.67,0.76,0.84,0.92,1.01,1.09,1.17,1.26,1.34,1.42,1.51,1.59,1.67,1.76,1.84,1.92
npx.cmd --yes hyperframes@0.7.90 keyframes . --selector "#rice-paper-01" --shot "snapshots/seed-arc-strip.png" --samples 12 --layout strip --from 0 --to 0.916667
npx.cmd --yes hyperframes@0.7.90 render . --fps 12 --quality high --output "outputs/正式复现成片_单株水稻剪纸生长.mp4"
```

运行命令前分别遵守 HyperFrames 的检查、快照、关键帧与渲染命令说明。正式成片不得带参考视频的字幕、水印或任何音轨。
