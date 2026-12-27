# 语义短句推理板母工程

普通换稿不需要读源码。

## 最短使用方式

1. 复制 `params/内容输入模板.json` 为 `params/本次内容.json`。
2. 填写主题、三至七条短句、类型和关键词。背景默认直接复用工程内现成视频，不需要创建新视频。
3. 运行：

```powershell
npm.cmd run render:content
```

脚本会依次完成：输入检查、复用背景视频接入、变量生成、模板接入检查、HyperFrames 检查和高质量渲染。成片写入 `本次内容.json` 的 `outputFile`，且只能位于工程 `outputs/` 内。

## 输入约束

- `backgroundSource` 默认留空，直接复用 `assets/videos/背景视频_默认_可复用.mp4`。
- 只有用户明确提供另一条现有背景视频时才填写 `backgroundSource`；它必须是工程内的 MP4、MOV 或 WEBM，普通换稿不得生成新视频。
- 每条短句六至二十个字，类型只能是 `提问`、`陈述`、`肯定`。
- 每条只允许一个关键词，关键词必须原样包含在短句中。
- 有真人口播时间码时同时填写 `start` 与 `end`；没有时由脚本生成演示节奏，成片保持无音轨。

## 模板维护

只有改变构图或动画时才查看 `components/reasoning-board-template.js` 和 `index.html`。GSAP 使用项目内副本 `assets/vendor/gsap/gsap-3.14.2.min.js`，不得改回外部 CDN。
