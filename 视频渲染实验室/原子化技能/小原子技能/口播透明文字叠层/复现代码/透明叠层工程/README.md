# 透明叠层母工程

本工程用 SVG 字形排版生成 RGBA PNG 帧，再用 FFmpeg 编为 ProRes 4444。示例预览中的人物是代码绘制的定位示意，不参与透明交付。九种排版见 `presets.json`；`input.example.json` 是未来调用时可复制修改的输入。

```powershell
npm install
npm run sample
npm run reference
node render.mjs --input input.example.json --out outputs/自定义片段
```

输入 `layout` 取九种场景之一；`lines` 为实际显示字句；`duration` 单位秒；`width`、`height`、`fps` 需与口播片段一致。当前可执行母工程已验证 16:9；9:16 必须依据目标截图另做版式，程序会拒绝直接拉伸。程序对每种版式的字句数量和长度设门槛，超限时应精简或重排。`--sample` 生成九种版式的透明静帧、合成检查图、前后景动画和总览图。实际项目应先读文稿与截图，修改字句、时点、配色与避让，再渲染。示例文案不代表用户实际口播。

输入可选 `previewImage`，路径相对 JSON 文件，用于把真实截图作为检查底图。`behind-person` 使用真实截图时还须给同尺寸、已抠像的透明人物帧 `cutoutImage`，才能检查人物前后层级；本工程不自动抠像。输出中 `front.mov`、`back.mov` 是透明视频；`front-frames/`、`back-frames/` 是无损 PNG 序列；`preview.png` 仅用于检查。仅有后景文字时也保留空的前景轨，便于对齐。剪辑层顺序见 `技能说明/动画与交付规则.md`。

`npm run reference` 使用 `assets/真人口播原图.png` 和对应的透明人物抠像，从九种版式合成 960×540、25fps 的无声 H.264 MP4 到 `outputs/参考视频候选.mp4`。检查通过后，将同一文件复制到技能根目录的 `参考视频/`，供桌面工作台的技能卡片读取。参考视频是带真人底图的合成预览；真实交付仍使用前后景透明层。
