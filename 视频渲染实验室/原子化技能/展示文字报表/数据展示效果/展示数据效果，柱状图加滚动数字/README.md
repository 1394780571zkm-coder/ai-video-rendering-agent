# 数据展示效果

这是“展示文字报表”分类下的一个独立原子化技能，用于把口播文稿里的**巨量数字**转化为：

```text
顶部巨型动态数字 + 下方斜向透视报表 + 图表与数字同步波动
```

参考视频只用于学习数字、透视报表和运动节奏。**不吸收参考视频中的人物头像、口播画面、字幕、UP主名称、平台水印、账号标志，或 `MASSIVE METRIC / LIVE` 这类没有信息价值的装饰性英文角标。**

## 最简单的使用方式

低能力智能体不需要修改 HTML，也不需要理解动画代码：

1. 只替换 `复现代码/HyperFrames/user-input.txt` 的内容。
2. 双击或运行 `复现代码/HyperFrames/render-user-video.cmd`。
3. 在 `复现代码/HyperFrames/renders/user-data-report.mp4` 取得成片。

输入既可以是一句话，例如“这条视频播放量突破500万”，也可以是“月份 + 数值”的数据表。解析器会自动计算总量、平均值、最高值、最低值、纵轴范围和下降月份。

## 适用场景

- “这条视频播放量突破了500万。”
- “公司成交额涨到了12.5亿元。”
- “新增用户超过300万人。”
- “累计销量达到80万件。”
- “风险敞口扩大到140万口。”

## 泛化逻辑

先从口播文稿提取：

1. 指标名称。
2. 起始值与目标值。
3. 数值量级：千、万、百万、千万、亿。
4. 计量单位：元、美元、次、人、件、单、口等。
5. 指标语义：金额、播放量、用户量、销量或通用指标。

再选择图表：

| 文案语义 | 默认图表 | 单位示例 |
|---|---|---|
| 金额、营收、成交额、市值 | K线图 | 万元、亿元、万美元 |
| 播放量、浏览量、曝光量 | 柱状图 | 万次、亿次 |
| 用户、粉丝、订阅、人数 | 折线图 | 万人、亿人 |
| 销量、订单、出货量 | 柱状图 | 万件、万单 |
| 其它巨量数字 | 折线图 | 使用文案原单位 |

图表纵轴、报表标题、横轴阶段和顶部单位必须使用同一套文案语义，不能出现“顶部500万元、报表却写播放量”的错配。

顶部主数字必须展开为完整阿拉伯数字，确保视觉冲击力。例如口播说“播放量突破500万”时，顶部显示 `5,000,000次`；下方报表纵轴仍可写成 `500万次`，保证小字可读。

## 模板参数

| 参数 | 作用 |
|---|---|
| `metricLabel` | 指标名称，如播放量、成交额 |
| `startValue` | 起始值，默认0 |
| `targetValue` | 顶部完整目标数字，如500万写为5000000 |
| `prefix` | 前缀，如¥、$ |
| `unit` | 顶部基础单位，如次、元、人 |
| `axisDivisor` | 报表纵轴缩写除数，如万=10000、亿=100000000 |
| `axisUnit` | 报表纵轴单位，如万次、亿元 |
| `metricKind` | money / views / users / sales / generic |
| `chartMode` | auto / bar / line / candlestick |
| `reportTitle` | 报表标题 |
| `xLabels` | 横轴标签，逗号分隔 |
| `seriesValues` | 真实数据序列，逗号分隔；留空则使用固定展示波形 |
| `chartMaxValue` | 图表纵轴上限；真实序列建议独立于顶部总量 |
| `summaryText` | 月均、最高、最低等摘要 |
| `accentColor` | 数字与图表强调色 |

## 动画结构

- 0-0.3秒：数字从0出现，透视报表进入。
- 0.3-2.5秒：数字按固定波形上下波动并逐步逼近目标值。
- 同期：图表柱、折线或K线同步展开，扫描点沿数据移动。
- 2.5-2.933秒：稳定停在目标值，供剪辑使用。

模板固定为 `1920×1080 / 30fps / 88帧 / 2.933333秒`。

## 文案解析助手

```powershell
node scripts/parse-metric-brief.mjs "这条视频播放量突破500万"
node scripts/parse-metric-brief.mjs "公司成交额涨到了12.5亿元" --out variables.json
node scripts/parse-metric-brief.mjs --file 用户输入.txt --out variables.json
```

生成的JSON可以直接传给HyperFrames：

```powershell
npm.cmd run render -- --variables-file variables.json --quality high --output renders/result.mp4
```

## 文件结构

```text
数据展示效果/
├── README.md
├── SKILL.md
├── 参考视频/
├── 技能说明/
├── 复现代码/HyperFrames/
│   ├── index.html
│   ├── user-input.txt
│   ├── render-user-video.cmd
│   ├── 用户输入.txt（中文示例副本）
│   ├── 一键渲染.ps1
│   ├── scripts/parse-metric-brief.mjs
│   ├── 示例参数_*.json
│   └── assets/fonts/
└── 实验文件夹/实验一_播放量突破500万/
```
