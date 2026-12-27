# 唯一母工程

`template.html.tpl` 保存固定HTML/CSS/GSAP骨架，`scripts/prepare-content.cjs` 校验输入、复制图片并生成 `index.html`。所有素材位于项目内部，渲染没有外部图片或CDN依赖。

```powershell
npm run prepare
npm run check -- --json
npm run render -- --fps 30 --quality high --workers 4 --output outputs/正式复现成片.mp4
npm run preview -- --background --no-open
```

普通换稿从技能根目录运行生产脚本，不编辑本工程。重新修改 `template.html.tpl` 后运行 prepare、完整检查与真实渲染。

运行依赖为本机已经安装的 HyperFrames 0.8.33、Chrome、FFmpeg、FFprobe。CLI优先复用E盘安装；可用 `FFMPEG_PATH` 与 `FFPROBE_PATH` 指定编码工具。GSAP、字体和所有画面图片随工程保存。

`outputs/正式复现成片.mp4` 是母工程原件；对外参考副本只在用户授权登记时人工复制到技能根目录 `参考视频/`。
