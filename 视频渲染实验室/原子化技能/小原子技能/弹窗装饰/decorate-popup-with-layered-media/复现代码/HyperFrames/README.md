# 分层媒体双弹窗装饰 HyperFrames 母工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


## 入口与素材

- 入口：`index.html`
- 共享包边：`assets/images/IMG-01_金属橄榄枝包边_已抠图_粉幕.png`
- 左侧背景：`assets/images/IMG-02A_现代制造产业背景.png`
- 右侧背景：`assets/images/IMG-02B_政策会议背景.png`
- 左侧材质字：`assets/images/IMG-03A_产业材质字_已抠图_粉幕.png`
- 右侧材质字：`assets/images/IMG-03B_政策材质字_已抠图_粉幕.png`
- 来源幕布图也保存在同目录，正式 HTML 只引用已抠图版本。
- 规格：1920×1080、30fps、6 秒、无音轨。

```powershell
npm.cmd run check
npx.cmd --yes hyperframes@0.7.68 snapshot --at 1.2,1.8,3.2,4.0,5.8
npx.cmd --yes hyperframes@0.7.68 render --quality high --output outputs/正式复现成片-背景橙闪修正版.mp4
```

替换任一图片后都要重新检查：纯黑底是否保留、两张语义图是否清晰可见但不抢字、材质字是否准确、激活时是否只有黑色内区闪一次 `#FF4800` 橙色，以及边框、文字、底线是否完全未被染色或缩放。
