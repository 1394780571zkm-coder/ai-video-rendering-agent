# HyperFrames Composition Project

修改本工程前先读取 `/hyperframes`，再读取 `/hyperframes-core`、`/hyperframes-animation`、`/hyperframes-keyframes` 与 `/hyperframes-cli` 的相关部分。

本工程的固定约束：

- 唯一合成入口为 `index.html`。
- 所有动画使用一个同步创建、暂停并注册到 `window.__timelines["large-noun-network"]` 的 GSAP 时间线。
- 所有素材必须是项目内本地文件；GSAP 使用 `assets/vendor/gsap/gsap-3.14.2.min.js`。
- 禁止运行时联网、随机数、计时器、无限循环、CSS transition 和布局属性动画。
- 修改后必须运行 `npm run check`、关键帧诊断、渲染和最终 MP4 抽帧。

