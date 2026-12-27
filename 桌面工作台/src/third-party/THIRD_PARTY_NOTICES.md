# 剪辑工作台 · 第三方开源声明

剪辑工作台（左侧「台」）在开发时参考并改写了以下开源项目。本文件与同目录下的授权原文随软件一同分发，不得删除。

## FreeCut

- 项目地址：https://github.com/walterlow/freecut
- 授权：MIT License，Copyright (c) 2025 FreeCut（原文见 `FreeCut-LICENSE.txt`）
- 使用方式：将其时间线的吸附目标模型（片段首尾 / 播放头吸附与像素阈值）、以光标为锚点的缩放滚动换算、拖拽阈值判定、微移与波纹删除等快捷键语义，用原生 JavaScript 改写后用于 `edit-studio-core.js` 与 `edit-studio-view.js`。未直接包含 FreeCut 的 React 组件与样式。

## Elah

- 项目地址：https://github.com/elahlabs/elah
- 授权：Apache License 2.0，Copyright 2026 Elah Labs Private Limited（原文见 `Elah-LICENSE.txt`，NOTICE 见 `Elah-NOTICE.txt`）
- 使用方式：参考其“同一份可编辑工程文档既供人工剪辑、也供 AI 读取”的设计，形成 `剪辑工作台/时间线.json` 的逐字 / 逐元素时间结构。未直接包含 Elah 的源代码、图标或字体。
