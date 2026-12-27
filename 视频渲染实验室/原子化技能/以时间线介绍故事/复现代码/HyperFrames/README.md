# 唯一母工程（HyperFrames — 以时间线介绍故事）

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


## 引擎架构

本母工程采用 **100% 离线 Three.js + GSAP + 2D 建筑图纸风覆层混合引擎**，专为 HyperFrames 确定性逐帧渲染设计：

- `index.html`：HyperFrames 主入口（`1920×1080`，`30fps`），绑定 `window.__timelines["timeline-story"]` 与 `hf-seek` 事件。
- `assets/js/models-3d.js`：程序化赛璐璐黑边 3D 模型与特效工厂（立牌、底座、白色凸台、PC 主机、服务器机房阵列、显卡堆叠、黑盒大锁、玻璃量筒、单位方块阵、线框低多边形大山、火箭、卡通火焰、爆炸球+碎片+双环冲击波、数据图标吸收矩阵、地面滚数）。
- `assets/js/overlay-2d.js`：2D 极简黑框证据弹窗引擎（浏览器、公告文档与荧光高亮、套娃叠卡、社区双人问答、多零件架构拼装、暗黑节点工作流、悬殊比例尺、双色情绪对比、前后对比、终幕马赛克墙）+ 右上角日期药丸 HUD。
- `assets/js/timeline-engine.js`：时间轴主引擎、无限暖白坐标纸世界、多轨道语义时间线、确定性运镜导演系统。
- `scripts/check-integrity.mjs`：静态硬规则自检（拦截渐变背景、外部 CDN、缺失本地依赖、节点间距碰撞与越界时间）。
- `params/example.json` & `scene-data.js`：母工程原创基准演示剧本（28 秒完整串联 5 大核心镜头段落）。

## 如何使用与派生新实验

**禁止直接覆写母工程做临时实验**。新文稿请统一使用技能根目录生产脚本派生独立实验：

```powershell
# 在技能根目录执行
node scripts/produce.mjs --input <新实验剧本.json> --output-dir <实验目录/复现代码/HyperFrames> --render --snapshots
```

## 母工程离线校验命令

```powershell
node scripts/check-integrity.mjs
```
