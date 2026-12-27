# HyperFrames 母工程

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


这是本技能唯一可编辑母工程。当前实现固定为 1920×1080、30fps、每字 0.27 秒、斜角账簿、逐字写入和条件翻页。

## 输入

编辑 `user-input.txt`：

```text
标题：来自用户文稿或由文稿提取的短标题
正文：20至100字的完整语义单元
第二页标题：可选，必须来自用户文稿
纸张材质：干净象牙纸
```

允许的纸张材质为：`干净象牙纸`、`暖色档案纸`、`冷色技术纸`、`再生纤维纸`。不填写时由脚本按题材确定，无法明确归类时使用干净象牙纸。

## 检查与渲染

```powershell
npm.cmd run check
npm.cmd run snapshot
npm.cmd run render:user
```

正式输出写入 `outputs/notebook-typewriter-baseline.mp4`。`check`、`snapshot` 和 `render:user` 都会先解析当前输入，再把变量默认值与根节点静态时长同步到 `index.html`，因此三种入口检查的是同一份内容。

三种入口还会运行 `check:template`，确认纸张嵌入槽与账簿运动仍由模板组件提供，没有被重新内联实现。

## 文件职责

- `index.html`：唯一画面与动画实现。
- `components/notebook-paper-slot.js`：受控纸张图片嵌入槽。
- `components/notebook-motion-template.js`：账簿入场并有限悬浮的固定运动模板。
- `scripts/parse-notebook-brief.mjs`：校验正文、确定分页和纸张材质。
- `scripts/sync-duration.mjs`：在检查、截图和渲染前写入当前变量默认值与根节点静态时长。
- `scripts/check-template-reuse.mjs`：阻止组件失联或同职责代码重新写回入口。
- `params/`：可复用输入样例。
- `assets/`：工程自己的字体、图片与本地依赖。
- `outputs/`：母工程正式渲染原件。
- `snapshots/`：工程检查帧，不作为参考视频替换入口。

## 固定边界

- 可见文字只来自输入文稿。
- 全画面背景使用纯深蓝黑色与 SVG 细线网格，不使用渐变。
- 纸张纹理只覆盖纸页和翻动页，不覆盖封面、外部背景或书脊。
- 当前正式渲染不含音轨；历史翻页音效没有可核验授权，不参与母工程。
