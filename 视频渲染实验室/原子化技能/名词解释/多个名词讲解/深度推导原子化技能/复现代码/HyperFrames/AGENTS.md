# HyperFrames Composition Project

- 修改动画前先读取 `/hyperframes`、`/hyperframes-core` 和需要的动画规则。
- 顶层 `index.html` 使用一个固定尺寸根节点和一条暂停的 GSAP 时间线。
- 时间线源文件是 `timeline.source.js`；修改后运行 `node scripts/embed-timeline.mjs` 同步到 `index.html`。
- 禁止随机数、时钟、网络请求、无限循环和 CSS 动画。
- 每次修改后运行 `npm run check -- --snapshots` 并目视检查关键帧。
- 检查通过后只能提供预览；用户明确批准前不得渲染正式 MP4。
