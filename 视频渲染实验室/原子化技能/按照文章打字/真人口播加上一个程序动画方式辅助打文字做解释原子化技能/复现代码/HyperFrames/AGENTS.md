# HyperFrames 工程规则

这是固定模板母工程。普通换稿只编辑 `params/本次内容.json` 并运行 `npm.cmd run render:content`；不得阅读或重写 `index.html`、`components/reasoning-board-template.js`。

只有修改模板时才编辑源码。模板必须继续满足：固定本地背景视频位于最底层并可跨任务复用；普通换稿不得为背景另行生成视频；程序暗层位于视频上；斜角面板使用中性黑灰半透明底，能隐约透出背景视频；不得出现蓝色或蓝绿色反光；只允许面板最外圈白色线条保留克制柔光；无渐变、无背景模糊、无音频、无网络请求；所有动画由一个暂停的 GSAP 时间线确定性驱动。

修改后必须运行 `npm.cmd run check:template`、`npm.cmd run check`，并查看快照与最终 MP4。
