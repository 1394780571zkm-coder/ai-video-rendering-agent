# HyperFrames 唯一母工程

当前固定使用 HyperFrames 0.7.71。母工程基线已经通过严格检查并真实渲染到 `outputs/母工程基线_上字幕下图片.mp4`。

这个工程是本技能唯一可编辑母工程。固定组件位于：

- `components/split-caption-image-template.css`
- `components/split-caption-image-template.js`

普通换稿不编辑组件和 `index.html`。只修改 `user-input.txt` 的题目、显示文字和背景图片，然后运行：

```powershell
npm.cmd run render:user
```

脚本会自动拆成一至两行、复制背景图、生成精确金属字、同步时长、检查模板接入并渲染。母工程输出进入 `outputs/`；实验工程输出进入该实验自己的 `渲染结果/`。

建立新实验包：

```powershell
node scripts/create-experiment.mjs --编号 02 --主题 "专注与切换" --题目 "为什么忙得越多，反而越慢" --文字 "真正的效率，不是把每分钟塞满｜而是让重要的事持续向前" --图片 "本地图片绝对路径"
```

出现以下情况时不要直跑：改变 1:2 构图、交界线、字速、字体、金属材质、图片类别、动画轨迹、音频，或显示文字无法压缩到两行 50 字以内。
