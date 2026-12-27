---
title: 名词简单介绍 HyperFrames 母工程
status: 单案例可运行
updated: 2026-07-29
---

# HyperFrames 母工程

这是本技能唯一可编辑母工程。不要在技能根目录或其他说明目录复制第二套 HTML、时间线或组件实现。

## 输入与构建

- 受控输入：`params/内容输入.json`
- 构建脚本：`scripts/build-input.mjs`
- 运行结果：`runtime-data.js`

在本目录执行：

```powershell
npm.cmd run build:input
npm.cmd run check -- --snapshots --at 0.8,4.3,7.3,10.3,12.5
```

正式渲染只能在预览和检查通过、并得到用户确认后运行：

```powershell
npm.cmd run render -- --quality high
```

## 正式输出原件

- `outputs/名词简单介绍_移动信号_正式复现成片.mp4`
- SHA256：`71ECC91E5346AB17FBC07267C9F8036DB4E45F350F05E6CA0FBC350FAD03E6D5`
- 与 `../../参考视频/名词简单介绍_优秀案例.mp4` 字节一致。

## 本地依赖

- GSAP：`assets/vendor/gsap/gsap-3.14.2.min.js`
- 中文字体：`assets/fonts/NotoSansSC-VF.ttf`

正式运行不访问外部 CDN，也不通过向上相对路径读取共享依赖。

## 维护边界

- 普通内容只修改受控输入，不直接改时间线和槽位。
- 新增任意图片路径、自由坐标、新关系几何或新画幅属于母工程维护。
- 当前四个程序化几何符号只服务已确认基线；新名词具象图必须先完成技能图片规范要求的真实位图链。
