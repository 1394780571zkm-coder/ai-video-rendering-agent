# HyperFrames 工程规则

修改本工程前先读技能根目录 `SKILL.md`，再按任务读取 `技能说明/视频生成规范/`、`字体规则.md` 与 `音效规则.md`。整技能模板模式、替代入口、组件固定项和接入保障统一写在根目录 `SKILL.md`，不另建保障文件。纸张嵌入和账簿入场后悬浮必须调用 `components/` 中现有模板，禁止在 `index.html` 重写。所有定时可见元素必须是根节点直接子级并包含 `class="clip"`、`data-start`、`data-duration`、`data-track-index`。时间线必须暂停并注册到 `window.__timelines["notebook-typewriter"]`。禁止随机数、运行时网络请求和无限循环。修改后运行 `npm.cmd run check`，渲染后检查输出文件、媒体流、关键帧与时长。
