# 深度推导五 HyperFrames 母工程

这是本技能唯一可编辑母工程。它保存红薯示例的曲线关系链、落地轻弹、轮廓拖尾投影和比较板实现。

## 本地运行

```powershell
node scripts/build-input.mjs params/内容输入.json
npm.cmd run check
npm.cmd run dev
```

用户批准最终预览后：

```powershell
npm.cmd run render -- --quality high --output outputs/深度推导五_斜面曲线关系链.mp4
```

## 受控数据

- `params/内容输入.json`：三个节点文案、图片路径、比较板内容与七段顶部短句。
- `params/固定时序.json`：画布、镜头、落点和投影矩阵；普通换题不得修改。
- `runtime-data.js`：由 `scripts/build-input.mjs` 生成，不手改。

## 本地依赖

- `assets/vendor/gsap/gsap-3.14.2.min.js` 为项目内副本。
- `assets/asset-chain/` 保存每张主体的绿幕源图、抠像过程图和透明正式图。
- 正式运行不依赖 CDN 或上级目录。

## 维护原则

新题材先复制本工程到对应实验目录，再修改副本。只有经过 `check + 关键帧 + 用户最终预览批准 + render + ffprobe + 完整解码` 的实验，才有资格反向修正母工程；不得自动覆盖当前参考视频。
