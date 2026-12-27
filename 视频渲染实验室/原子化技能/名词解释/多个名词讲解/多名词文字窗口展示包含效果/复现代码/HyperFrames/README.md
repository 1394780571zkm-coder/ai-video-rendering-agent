# HyperFrames 母工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


这里是本技能唯一的可维护母工程。普通换稿不得直接编辑 `index.html`、`styles.css`、`components/relation-stage.js` 或其他锁定文件。

## 文件职责

- `assets/data/relations.generated.js`：当前关系参数的生成结果。
- `components/relation-stage.js`：窗口、虚线和镜头的单一动画实现。
- `scripts/embed-component.mjs`：把组件源码嵌入可渲染页面。
- `scripts/check-template-reuse.mjs`：验证锁定模板与变量边界。
- `outputs/`：已验收母工程产生的正式技术成片。

## 运行

```powershell
npm.cmd run template-check
npm.cmd run check
npm.cmd run dev
```

正式生产应从技能根目录调用 `scripts/produce-noun-containment-experiment.mjs`，由它复制母工程、写入关系参数、检查、抽帧，并在用户批准后渲染。
