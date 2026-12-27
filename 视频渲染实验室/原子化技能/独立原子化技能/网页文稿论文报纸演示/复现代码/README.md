# 复现代码说明（网页文稿论文报纸演示 · 唯一可编辑母工程）

> **2026-12-27 参考资产更新**：本技能外部素材已经清理，当前自制成片及精确时间的截图见[原创参考帧说明](../参考帧/参考帧说明.md)。历史技法说明保留为设计规律，历史原片时间与当前成片时间不等同。


本目录为唯一可编辑母工程，纯 Python 运行（`numpy`、`opencv-python`、`pillow`、`imageio-ffmpeg`），零 Node.js / After Effects 外部依赖，多核并行渲染 `1280×720@30fps` 仅约 **10–25 秒/条**。

## 模块结构
- `doc_layouts.py`：12+ 种真实媒介文档矢量排版与图文内容填充引擎（官方文档、产品规格书、三类报头新闻/报纸、学术期刊/arXiv含公式、斜置长文博客含极简点阵流程图、暖棉纸图文、GitHub README + 矢量徽章与奖杯、官方白底声明、暗色质疑论坛、财经长文、社媒推文卡、红框封号警告卡），内置 `line_ink_metrics()` 字墨对称居中度量、中文避头点禁则与 `paste_editorial_photo()` 真实高清摄影贴图。
- `doc_effects.py`：三大构成美学与物理材质着色内核（6 类有机纸张纹理、制图桌网格/十字准星/竖排半透明背景字、顶置柔光箱打光与四角暗角、3 套原创牛皮纸书签 `chamfer_ledger / ribbon_top / notch_minimal` + 5 色特种纸夹页、真 Alpha 镂空装订孔、垂直居中羽化荧光擦扫、原位黑底绿字日期擦换、正反色双语译文条、绿丸黑底反白参数释义、6-DOF 3D 相机透视投影与防黑角过采样、动态 Tilt-Shift 光学浅景深、真实 3D 对角卷角翻页、磨砂玻璃浮空 3D K 线绿转红急跌卡、分割极性满幅翠绿定论卡）。
- `easing_and_motion.py`：动画 12 原则数学缓动曲线、纸张阻尼摆动与 6-DOF 相机轨迹插值（`zoom / cx / cy / pitch / yaw / roll / dof / focus_y / blur`）。
- `material_and_camera_presets.json`：v3.1.0 机器可读质感与运镜预设注册表，固化纸张材质、原创书签、装订孔、高亮色值、顶置打光与 4 套 6-DOF 3D 运镜曲线。
- `scene_runner.py`：声明式 JSON 驱动引擎（`16:9` & `9:16` 自适应排布、多核并行、自动竖屏倾角衰减、强制 `-an` 零音轨）。
- `qa_check.py`：**v3.2.0 阻断式（fail-closed）通用质量门禁**，对应 [05_合格画面强制准出清单.md](../技能说明/05_合格画面强制准出清单.md) 与《原子化技能正式成片硬规则》：**只锁工艺底线与反抄袭红线、兼容未来新创组件**（递归校验任意层级 `*_image_path` 真实存在且 `>=640×360`、禁用 `avatar=true` 与 `illustration` 占位、拦截源片抄袭装帧同时允许在 `doc_effects.py` 新增原创 `tab_style`、强制 `folder_doc`/`folder_page_curl` 及任意显式 `camera` 轨迹含 6-DOF 3D 斜角运镜、`ffmpeg` 实测 `audio_streams == 0`、零黑帧、聚光亮度差 `>= 6.0`）。

## 常用命令
```powershell
# 1. 事前预检 JSON
python qa_check.py ../实验文件夹/实验01_固态电池国标发布与参数解读/scene_spec.json

# 2. 渲染 16:9 正式纯净 MP4（1280x720@30fps，无音轨 -an）
python scene_runner.py ../实验文件夹/实验01_固态电池国标发布与参数解读/scene_spec.json out.mp4 1280 720 30

# 3. 渲染 1080p 母版
python scene_runner.py ../实验文件夹/实验01_固态电池国标发布与参数解读/scene_spec.json out_1080p.mp4 1920 1080 30

# 4. 渲染 9:16 竖屏
python scene_runner.py ../实验文件夹/实验03_芯片巨头财报震荡与社区风波全追踪/scene_spec.json out_9x16.mp4 720 1280 30

# 5. 事后完整硬规则验收
python qa_check.py ../实验文件夹/实验01_固态电池国标发布与参数解读/scene_spec.json out.mp4 qa_report.json

# 6. 一键重渲染全部 3 组跨领域实验 + 拼图 + QA 报告
python ../scripts/render_all_experiments.py
```
