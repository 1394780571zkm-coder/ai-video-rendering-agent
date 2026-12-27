# 极简策展深红谢幕片尾动画

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


通用 16:9（`1920×1080 @ 30fps`）片尾谢幕原子化技能。

## 目录结构

- `assets/fixed_outro_video.mp4`：右侧永久固定的 AI 剪辑软件演示视频（`10.40s`）
- `assets/fonts/`：本地离线字体（思源宋体、思源黑体、Georgia）
- `scripts/render_outro.py`：一键渲染入口脚本
- `templates/example_input.json`：每期可变内容 JSON 示例
- `参考视频/极简策展深红谢幕片尾动画_示例成片.mp4`：工作台展示用标准示例成片
- `参考帧/原创关键帧/原创_01_动作总览.jpg`：6 帧抽检拼图

## 快速使用

```powershell
python ".\scripts\render_outro.py" `
  --input ".\templates\example_input.json" `
  --output ".\实验文件夹\新片尾.mp4" `
  --preview-sheet ".\实验文件夹\新片尾_预览.jpg"
```
