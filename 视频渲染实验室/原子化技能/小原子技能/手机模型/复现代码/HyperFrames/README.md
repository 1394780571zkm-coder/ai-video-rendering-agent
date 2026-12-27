# 可复用三维手机模型 HyperFrames 母工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


- 唯一模型源：`assets/model/explodable-phone-model.js`
- 入口：`index.html`
- 安装程序：`scripts/install-phone-model.mjs`
- 本地依赖：`assets/vendor/three/`、`assets/fonts/NotoSansSC-VF.ttf`
- 基线：1920×1080、30fps、8 秒。

本工程保存同一台手机的完整模型、屏幕接口、参考姿态和可选拆解能力。当前时间轴使用拆解，是为了集中验证完整手机、三维厚度、内部结构和屏幕总成，不代表未来调用必须拆开。

其他工程通过安装程序取得副本，优先把手机作为屏幕内容载体或完整三维主体使用。屏幕通过 `setScreen()` 替换；位置、缩放、旋转和翻面由调用工程的父级容器控制；没有硬件语义时保持 `setExplode(0)`。

```powershell
npm.cmd run check
npx.cmd --yes hyperframes@latest snapshot --at 0.5,2.5,5.5,7.5
```
