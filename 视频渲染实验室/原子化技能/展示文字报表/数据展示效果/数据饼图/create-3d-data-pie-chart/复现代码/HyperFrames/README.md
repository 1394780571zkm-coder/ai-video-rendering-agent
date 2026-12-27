# 唯一 HyperFrames 母版

此目录是本技能唯一可执行母版。`assets/pie-chart-scene.js` 根据参数中的 `value` 生成真实三维扇区，`scripts/produce-3d-pie-chart.mjs` 负责写入配置并完成检查、快照、渲染和媒体校验。

- `params/`：可复制的输入参数。
- `assets/`：唯一代码、字体和本地依赖。
- `outputs/`：当前正式母版渲染结果。
- `index.html`：唯一合成入口。

实验目录只能保存参数、检查帧和渲染结果，不得复制本目录源码。
