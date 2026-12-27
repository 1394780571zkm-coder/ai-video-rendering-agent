# 可编辑母工程

普通换稿只修改 `用户输入.json`，然后从技能根目录运行：

```powershell
node scripts/render.mjs
```

`items` 每项需要：

- `id`：唯一英文短标识。
- `noun`：名词。
- `topicGroup`：该名词所属的文稿话题组。
- `image`：最终透明图片。
- `greenScreen`：可选，AI 生图绿幕源；填写后构建脚本会在需要时重新抠图。
- `x`、`y`：1920×1080 画布中的中心坐标。
- `size`：主体盒边长，普通对象 240 至 420，核心对象 300 至 480。
- `at`：口播点到该名词的秒数。
- `exitAt`：可选；该名词所在话题结束、对象退出的秒数。
- `from`：`top`、`bottom`、`left`、`right` 或 `center`。
- `row`：普通对象所在并排行，`top` 或 `bottom`；同一组同一行最多 4 项。
- `role`：可选 `anchor`，只给跨段仍被讨论的核心对象。
- `moveAt`、`toX`、`toY`、`toSize`：可选；核心对象为最终关系阶段让位、居中或收回尺寸时的变化。

`relations` 只记录口播直接支持、且绘制时两端仍在场的关系。不要为了填满画面自动补线。
