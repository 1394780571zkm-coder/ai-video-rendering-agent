# 04 万物线框造型与 SVG 路径构建指南

> **核心原则**：文案里聊什么物体，画面就用线框画什么物体！不要用“电池卡片”代表所有东西，也不要用“棋子小人”代表非人类对象。

---

## 一、27 种内置跨领域原型速查（`shape: "<name>"`）

| 领域分类 | 原型 ID | 视觉构成特点 | 推荐材质 |
|---|---|---|---|
| **植物 / 食品** | `apple` | 有机双瓣果身 + 弯果梗 + 叶脉小叶 + 果蒂凹弧 | Material A / B 皆可 |
| | `grape_cluster` | **10 颗深度重叠圆果粒**（每颗独立月牙排线阴影！）+ 小藤叶 + 螺旋卷须 | Material B 极佳 / A 亦可 |
| | `water_drop` | 经典水滴 + 内部反光弧 | Material B / A |
| | `leaf` | 微倾叶片 + 中脉与侧脉 | Material B / A |
| | `citrus` | 柑橘/柠檬 8 瓣横切面 | Material B / A |
| | `coffee_bean` | S 形中缝咖啡豆 | Material B / A |
| | `beaker_drip` | 带倾倒口的手冲滤杯/计量烧杯 | Material A / B |
| **航天 / 物理** | `planet_earth` | 球体 + 柔和经纬弧 + 写意贝塞尔五大洲海岸线 | Material A 极佳 |
| | `satellite` | 倾斜星体 + 双翼多格太阳帆板 + 抛物天线 | Material B |
| | `rocket` | 流线整流罩 + 双后掠尾翼 + 舷窗 + 喷口微焰 | Material B / A |
| | `radar_dish` | 斜倾抛物碟面 + 支架底座 + 2 道发射信号弧 | Material B |
| **科技 / 硬件** | `gpu_chip` | 倒角封装 + **四周 20 根金属引脚** + 内部硅 Die 框 | Material A 极佳 |
| | `cooling_unit` | 液冷散热水箱 + 顶部双进出水管 + 侧边鳍片线 | Material A / B |
| | `server_rack` | 4 层刀片机柜 + 指示灯圆点 + 散热槽线 | Material B / A |
| | `cloud_node` | 扁底四瓣技术云朵 | Material B / A |
| | `lightning` | 锐利高压闪电符号 | Material B / A |
| | `gear` | 8 齿齿轮 + 中心轴孔（配合 `spin_speed_deg` / `spin_track` 真实旋转！） | Material B |
| | `flame` | 双舌热浪火焰 + 内核轮廓 | Material B / A |
| | `battery_notch` | 带右上凸耳的电池轮廓（原片同款，**仅限电池/储能/档案题材！**） | Material A |
| **医学 / 通用** | `heart` | 经典有机心形 | Material A / B |
| | `hourglass` | 沙漏轮廓 | Material A / B |
| | `shield` | 防护盾牌（安全/风控/法规） | Material A / B |
| | `coin_stack` | 4 层立体叠放硬币 | Material B |
| | `house` | 尖顶住宅/建筑剪影 | Material A / B |
| | `document` | 折角文档 + 4 条正文线 | Material B / A |
| | `clean_card` | 极简圆角竖板（无特定物象的纯数据/概念铭牌） | Material A |
| **人物（慎用）** | `peg_person` | 圆头 + 圆底梯形（**仅当文案明确提到“人/角色/群体”时调用！**） | Material B |

---

## 二、遇到未内置的新物体怎么办？直接写标准 SVG `<path d="...">`！

`shape_grammar.py` 内置完整 SVG Path 解析器，支持 **`M/m`、`L/l`、`H/h`、`V/v`、`C/c`、`S/s`、`Q/q`、`T/t`、`Z/z`** 全部绝对与相对指令！

### 写法 A：标准 SVG 路径字典（推荐！如实验 03 现场创建的温度计探头）
```json
"shape": {
  "name": "thermometer_svg",
  "svg_path": "M -0.18,0.88 C -0.18,0.98 0.18,0.98 0.18,0.88 L 0.18,-0.18 C 0.44,-0.30 0.52,-0.62 0.34,-0.84 C 0.16,-1.04 -0.16,-1.04 -0.34,-0.84 C -0.52,-0.62 -0.44,-0.30 -0.18,-0.18 Z",
  "detail_svg_paths": [
    { "d": "M 0,0.46 L 0,-0.56", "weight": 0.85, "alpha": 0.92 },
    { "d": "M 0.28,0.62 L 0.50,0.62 M 0.28,0.34 L 0.46,0.34", "weight": 0.60, "alpha": 0.78 }
  ],
  "svg_y_down": false,
  "aspect": 0.62,
  "auto_normalize": true
}
```
> **小贴士**：如果你直接从普通 `<svg viewBox="0 0 100 100">`（Y 轴向下）里写/粘贴 `d="..."`，只需设置 **`"svg_y_down": true`** 和 **`"auto_normalize": true`**，引擎会自动上下翻转、居中并等比缩放到 `[-0.94, +0.94]`！

### 写法 B：零曲线基础图元拼装（适合低等级模型快速画任意物体！）
```json
"shape": {
  "name": "coffee_cup",
  "parts": [
    { "type": "roundrect", "cx": -0.06, "cy": -0.05, "w": 1.10, "h": 1.25, "r": 0.18 }
  ],
  "details": [
    { "type": "arc", "cx": 0.52, "cy": 0.02, "rx": 0.30, "ry": 0.36, "a0": -85, "a1": 85, "weight": 1.1 },
    { "type": "polyline", "pts": [[-0.25, 0.75], [-0.18, 0.95], [-0.26, 1.12]], "weight": 0.6, "alpha": 0.7 },
    { "type": "polyline", "pts": [[0.10, 0.75], [0.17, 0.95], [0.09, 1.12]], "weight": 0.6, "alpha": 0.7 }
  ],
  "auto_normalize": true
}
```

### 写法 C：多部件深度重叠（Material B 专享高级质感！）
按 **“从后到前”** 顺序把多个闭合图元放进 `parts`，每一层都会**自动获得独立不透明炭灰遮挡底 + 左上光右侧月牙钢笔排线阴影 + 纯白描边**（就像本技能的 `grape_cluster` 10 颗重叠葡萄一样立体生动！）。

---

## 三、绘制高颜值线框造型的 4 条黄金审美约束

1. **剪影先过关**：缩到 `64×64` 像素也能 0.3 秒认出是什么物体（如苹果必须有果梗+小叶+双瓣凹顶，GPU 必须有四周引脚，卫星必须有双翼帆板）。
2. **外粗内细**：主轮廓描边 `weight = 1.0`，内部结构细节线（叶脉/经纬/鳍片/反光弧）控制在 `weight = 0.40–0.65`、`alpha = 0.35–0.72`，避免内部糊成一团白线。
3. **配件分离**：在 Material A 中，不该装液体的附属部分（如苹果的叶子、液冷器的进出水管、火箭的尾翼）放入 `accessory_svg_paths`，只让容器主腔参与 `vertical` 液面填充。
4. **拟人克制**：非人物物体默认 **`expression: "none"`**（保持高级博物学/工程学线框质感）；仅在需要俏皮拟人情绪转折或 `peg_person` 时，才启用 2 笔画微表情（`neutral / angry / squint / shock / happy`）。
