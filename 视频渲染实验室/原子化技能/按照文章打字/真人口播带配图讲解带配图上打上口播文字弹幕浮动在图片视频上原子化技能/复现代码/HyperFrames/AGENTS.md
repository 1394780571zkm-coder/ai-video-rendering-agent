# HyperFrames 工程规则

先读技能根目录 `SKILL.md`。普通换稿只修改 `user-input.txt` 和工程内媒体，不重写 `components/tilted-barrage.js`。

图片、视频和授权音效必须是组合根节点的直接子级。视频必须 `muted playsinline`。时间线暂停并注册到 `window.__timelines["tilted-media-barrage"]`。禁止 CDN、渐变、人物包装、水印、随机数、计时器和无限循环。

修改后依次运行：

```text
npm.cmd run build:variables
npm.cmd run verify:template
npm.cmd run check
```
