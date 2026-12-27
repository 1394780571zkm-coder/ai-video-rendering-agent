# 斜角媒体观点弹幕母工程

这是本技能唯一可编辑 HyperFrames 母工程。普通实验复制本目录，只替换 `user-input.txt` 与工程内部媒体。

## 输入字段

```text
媒体类型：image
媒体路径：assets/images/horse.jpg
媒体适配：cover
文稿：一篇完整中文口播
强调色：#f4d35e
启用音效：否
音效路径：
```

## 常用命令

```text
npm.cmd run build:variables
npm.cmd run verify:template
npm.cmd run check
npm.cmd run snapshot
npm.cmd run keyframes
npm.cmd run render:user
```

`render:user` 会先生成变量、同步静态时长、检查模板接入，再把母工程正式输出写入 `outputs/斜角媒体观点弹幕_母工程标准输出.mp4`。

## 目录职责

- `components/tilted-barrage.js`：唯一保存斜角窗、槽位、上移和悬浮实现。
- `scripts/parse-barrage-brief.mjs`：把中文输入转成受控变量。
- `scripts/verify-template.mjs`：防止组件失去接入或被入口重写。
- `assets/`：本地图片、视频、字体和 GSAP。
- `params/`：可直接核对的示例参数。
- `outputs/`：母工程正式输出。

不得从本工程之外跨目录引用媒体或依赖。
