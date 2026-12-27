# HyperFrames 泛化工程

## 规格

- 画布：1920×1080。
- 时长：15 秒。
- 帧率：30 fps。
- 动画：纯 HTML/CSS 与本地 GSAP。
- 实体名：进场后在同一条 paused GSAP 时间线中进行有限、错相的轻柔浮动。
- 合成 ID：dual-entity-timeline。
- 音效：空，不创建 audio。

## 文件

- index.html：构图、变量解析、节点生成和 GSAP 时间线。
- index.motion.json：运动意图检查。
- variables.example.json：原创实验参数。
- assets/vendor/gsap.min.js：本地 GSAP。
- assets/fonts：本地字体。
- assets/media：两个透明主体图的目标目录。
- renders：未来渲染结果。
- snapshots：未来关键帧。

## 必需素材

正式渲染前放入：

- assets/media/胶片相机主体.png
- assets/media/数码相机主体.png

如替换领域，同时修改 entityAImage 与 entityBImage。不得使用网络 URL 或参考视频截图。

## 变量

- topicTitle：主题标题。
- entityAName、entityBName：左右实体名。
- entityAImage、entityBImage：透明主体图。
- entityANodesJson、entityBNodesJson：节点数组的 JSON 字符串。
- relationTime、relationLabel：结尾关系。
- backgroundColor、entityAColor、entityBColor、textColor：主题颜色。

节点对象字段：

    {
      "time": "2007",
      "title": "工艺价值回归",
      "detail": "转向创作与收藏",
      "order": 5
    }

数字年份自动升序；非数字阶段使用 order。每方支持二至六个节点。

## 镜头时间

- 0.0–3.2 秒：左实体聚焦。
- 3.2–3.8 秒：水平甩镜。
- 3.8–6.8 秒：右实体聚焦。
- 6.8–7.6 秒：拉远到双方全景。
- 7.6–13.6 秒：共同时间轴推进。
- 13.6–15.0 秒：关系结论。

## 验证建议

在本目录执行：

    npx hyperframes lint .
    npx hyperframes validate .
    npx hyperframes inspect .
    npx hyperframes snapshot . --frames 8

变量验证时使用 variables.example.json，并启用严格变量检查。主体图未准备好时不要开始正式渲染。

## 正式成片限制

- 不显示逐字字幕。
- 不显示水印。
- 不显示 DEMO、FRAME、样片或素材说明。
- 不复制参考片品牌、数据和固定视觉风格。
