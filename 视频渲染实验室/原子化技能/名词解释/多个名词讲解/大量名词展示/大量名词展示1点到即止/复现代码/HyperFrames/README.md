# 可编辑工程

维护这三处即可：

1. `用户输入.json`：填入整段口播、厂商／名词、产品名和本地 Logo 图片。
2. `assets/logos/`：存放真实厂商或产品 Logo；来源记录在 `.media/manifest.jsonl`。
3. 输出脚本：`render-user-video.cmd` 生成无人满屏 MP4；`render-presenter-demo.cmd` 生成真人透明叠加 WebM。

## 输入格式

```json
{
  "hasPresenter": false,
  "narrationText": "公司 A——产品甲；公司 B——产品乙。",
  "narrationDurationSec": 0,
  "items": [
    {
      "company": "公司 A",
      "model": "产品甲",
      "image": "./assets/logos/company-a.png",
      "accent": "#176b55",
      "soft": "#d9efe7"
    }
  ]
}
```

- `image` 必填，且必须是真实素材；品牌名词使用可追溯的官方／公开 Logo，不使用字母占位或生成式假 Logo。
- `narrationDurationSec` 大于 0 时使用精确口播时长；为 0 或省略时由 `narrationText` 估算。
- 正式成片至少 8 项，推荐 10 至 24 项。每侧最多显示 5 张，卡片尺寸和移动速度会随名词总数与时长自动计算。
- `hasPresenter: true` 时画布只有两侧卡片不透明；请用 `.webm` Alpha 版本与用户真人视频叠加，不能使用 H.264 MP4。

不要新建第二份 `HyperFrames` 工程。发现问题，直接修改这里的 `index.html` 后重新检查和渲染。
