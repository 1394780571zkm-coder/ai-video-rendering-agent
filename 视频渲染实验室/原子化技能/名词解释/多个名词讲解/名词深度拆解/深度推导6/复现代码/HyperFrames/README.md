# 深度推导6 HyperFrames 母工程

这是本技能唯一可编辑母工程。它保存青蛙成长示例的无限斜面、同排四节点、纵向下指、图表上移和继续深挖实现。

## 本地运行

```powershell
npm.cmd run check
npm.cmd run dev
```

用户批准最终预览后：

```powershell
npm.cmd run render -- --quality high --output outputs/深度推导6_无限斜面纵向推导.mp4
```

## 结构入口

- `index.html`：当前完整母工程和唯一时间线。
- `index.motion.json`：同排节点的顺序与重合检查。
- `assets/images/`：工程实际使用的透明位图。
- `assets/asset-chain/`：每张图的绿幕源图、抠像过程图和透明正式图。
- `assets/vendor/gsap/gsap-3.14.2.min.js`：项目内本地依赖。

## 维护原则

新题材先复制本工程到实验目录，再依据三层内容结构编辑副本。不要直接把硬编码文字机械替换成不相干概念；先重新判断阶段数量、图表条件和纵向滚动距离。母工程正式运行不依赖 CDN 或上级路径。
