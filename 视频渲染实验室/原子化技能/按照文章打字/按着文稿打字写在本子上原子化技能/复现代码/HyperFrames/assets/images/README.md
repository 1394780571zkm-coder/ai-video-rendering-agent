# 可复用纸张材质

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../../../../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


这里存放不带文字、不带水印、不绑定具体主题的纸张底纹，供 HyperFrames 动画复用。

| 文件 | 视觉特点 | 建议用途 |
| --- | --- | --- |
| `paper-clean-ivory.png` | 干净、温暖、纹理很轻 | 日常笔记、知识解释、手写账簿 |
| `paper-archival-warm.png` | 轻微做旧、暖米色 | 历史、档案、故事、回忆类内容 |
| `paper-technical-cool.png` | 冷灰、现代、克制 | 科技、研究、数据、工程说明 |
| `paper-recycled-fiber.png` | 自然纤维和细小纸屑 | 环保、手作、自然、生活方式内容 |

## 复用规则

1. 原图只作为纸张底纹，不直接把标题或正文画进图片。
2. 横线、方格、页边距和文字继续由 HTML/CSS 叠加，便于改变大小和颜色。
3. 使用时通过 `background-image` 把横线、轻微调色层和纸张材质依次叠加。
4. 保留这些原始文件；如果需要调色，另存新文件，不覆盖原图。
5. 选择材质时应服从用户指定的风格；用户没有指定时，默认使用 `paper-clean-ivory.png`。
6. 纹理只能出现在真实纸页区域：左页、右页、正在翻动的纸页正面和纸页背面。
7. 禁止把纹理加到整本书、封面、舞台背景或中间书脊夹缝。`.seam` 必须使用自身完全不透明的渐变或材质，不能让下方纸纹透出来。
8. 纸纹不能压过正文和横线。需要减弱时，应在纹理上方增加透明度约 `0.08` 至 `0.25` 的浅色调色层，而不是直接降低整个纸页的不透明度。

## 四种纹理怎样选择

- 普通知识、自我介绍、日常笔记：`paper-clean-ivory.png`。
- 回忆、历史、故事、档案感：`paper-archival-warm.png`。
- 科技、研究、工程、数据：`paper-technical-cool.png`。
- 环保、自然、手工、生活方式：`paper-recycled-fiber.png`。

只替换下面示例中的 `--paper-texture` 文件名即可更换纸张风格，原有动画、横线、书脊和文字排版不应跟着改变。

## CSS 使用示例

```css
#root {
  --paper-texture: url("assets/images/paper-clean-ivory.png");
}

.page,
.face {
  background-image:
    repeating-linear-gradient(to bottom,
      transparent 0,
      transparent 62px,
      rgba(34, 43, 50, 0.25) 63px,
      rgba(34, 43, 50, 0.25) 65px),
    linear-gradient(rgba(245, 243, 235, 0.14), rgba(245, 243, 235, 0.14)),
    var(--paper-texture);
  background-size: auto, auto, cover;
  background-position: center;
}

.seam {
  /* 必须完全不透明；这里禁止使用 --paper-texture。 */
  background: linear-gradient(90deg, #3e3f3c, #deddd3 47%, #f0efe6 53%, #3e3f3a);
}
```

## 验收方法

1. 截取书本完全展开的画面，确认左右页能看到轻微纸纤维。
2. 放大中间夹缝，确认夹缝只有书脊阴影和高光，没有颗粒、纤维或纸屑。
3. 检查翻页中段，确认翻动页正面和背面都有纸感，但夹缝仍保持独立材质。
4. 检查正文、横线和光标仍然清楚，纸纹不能成为最抢眼的元素。
