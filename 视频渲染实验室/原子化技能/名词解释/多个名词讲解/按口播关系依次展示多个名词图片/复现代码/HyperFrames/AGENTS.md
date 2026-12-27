# HyperFrames 复现工程说明

## 修改前先做什么

只要要检查、修改、预览或渲染此工程，先使用对应的 HyperFrames 技能。它负责时间属性、时间线注册、媒体处理和渲染验收规则。

## 常用命令

```bash
npm run dev
npm run check
npm run render
npx hyperframes lint --verbose
```

`npm run dev` 是持续运行的预览服务，不能作为一次性前台命令执行。

## 工程结构

- `index.html`：主画面与根时间线。
- `timeline.source.js`：便于维护的时间线来源，修改后要运行 `node scripts/embed-timeline.mjs`。
- `styles.css`：画面样式。
- `assets/`：图片、音频、字体与本地 GSAP。
- `验收/`：检查日志、关键帧和接触表；正式交付成片放在对应的 `实验文件夹/…/渲染结果/`。

## 不可破坏的规则

1. 每个有时间的元素都要有 `data-start`、`data-duration`、`data-track-index`，并带 `class="clip"`。
2. GSAP 时间线必须暂停并注册到 `window.__timelines`。
3. 视频如有音频，视频元素保持 `muted`，音频使用独立 `<audio>` 元素。
4. 不使用 `Date.now()`、`Math.random()`、网络抓取等非确定性逻辑。
5. 改动 HTML、样式或时间线后，必须运行 `npm run check`；输出正式视频前还要渲染并检查最终接触表。
