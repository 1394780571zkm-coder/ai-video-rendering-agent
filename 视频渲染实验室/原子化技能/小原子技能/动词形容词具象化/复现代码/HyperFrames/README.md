# 动词形容词具象化 HyperFrames 母工程

同一份 `index.html` 已通过参数生成 `BOOM!`、`夯爆了`、`惊爆价` 三种 1920×1080、30fps、5.6 秒的无声小原子动画。成片运行时使用的 GSAP、字体和图片均已项目内本地化；首次安装 HyperFrames CLI 仍可能需要包管理器联网。

## 参数入口

用 `--variables-file` 读取 `params/boom.json`、`params/hype.json` 或 `params/price.json`。主要参数如下：

- `effectType`：`boom`、`hype`、`price`。
- `stickerText`：贴纸语义文字；当 `stickerSrc` 存在时只作为可审计元数据，不再负责实际字形。
- `stickerSrc`：项目内 AI 爆炸字效贴纸路径；当前 HYPE/PRICE 分别使用 `IMG-05/IMG-06`。
- `foregroundSrc`：项目内前景图片路径。
- `targetLeft`、`targetTop`、`targetRight`、`targetBottom`：点击帧上主体框的归一化边界，取值 0–1。
- `clickX`、`clickY`：归一化点击点，也是贴纸几何中心；没有可靠点击点时使用主体框视觉中心。

主体框要框住口播真正指向的可见对象，不要框整张卡片或整幅画面。出现多个同类对象时，选择触发帧中被强调的那个；仍无法判断时，应先由用户指定。运动素材要在触发帧采样主体框和点击点。

## 点击点定位

三类贴纸只使用一个确定位置：

1. 鼠标箭头尖端在 `clickX/clickY` 对应坐标按下。
2. 贴纸稳定框与 Q 弹过程均以同一坐标为几何中心，即 `stickerCenter=clickPoint`。
3. 不计算右上、左上、右下、左下或左右相邻候选，也不在点击后做随机选位、评分或避让。
4. 若点击点太靠近画布边缘，应先调整目标布局和真实鼠标点击点；贴纸不能脱离鼠标位置单独移动。

## 三种反应

- `boom`：1.97 秒把同一前景位图无缝切换为 5×4 切片，2.03–2.87 秒按固定径向向量炸出画面；只有这一种会把主体炸开。
- `hype`：2.067–2.567 秒让对应前景完成恰好三次左右周期，振幅依次为 24、18、12px，最后回到 0。
- `price`：整片不改变前景的 transform 或 opacity，只移动光标并弹出贴纸。

三种效果都在 1.93–2.57 秒按 `0.08 → 1.22 → 0.92 → 1` 弹出贴纸，最终状态保持到片尾，不黑场、不复位。

## 检查与渲染

```powershell
npm.cmd run check -- --snapshots
npm.cmd run render -- --variables-file params/boom.json --fps 30 --output outputs/动词形容词具象化_BOOM.mp4
npm.cmd run render -- --variables-file params/hype.json --fps 30 --output "../../实验文件夹/实验01_夯爆了/渲染结果/动词形容词具象化_夯爆了.mp4"
npm.cmd run render -- --variables-file params/price.json --fps 30 --output "../../实验文件夹/实验02_惊爆价/渲染结果/动词形容词具象化_惊爆价.mp4"
```

`IMG-01/02/03` 首轮素材和 `IMG-04/05/06` 本轮素材的绿幕源图、透明抠图均已放入 `assets/images/`；当前 HYPE/PRICE 都使用 `IMG-04` 共用键盘，并分别使用 `IMG-05/06` 的 AI 爆炸字效。

## 本轮输出状态

三支 MP4 均已通过完整 HyperFrames check；runtime、layout、motion 为 0 error。`ffprobe` 实测三支均为 H.264 / yuv420p / 1920×1080 / 30 fps / 5.600 秒 / 168 帧，只有 video stream、没有音轨。

| 输出 | 字节数 | SHA-256 |
|---|---:|---|
| `outputs/动词形容词具象化_BOOM.mp4` | 1,619,917 | `2596D283EEEBFC657B8A401AF62E48FCE374B7C3B736C04B7ED626EA3EA0802E` |
| `../../实验文件夹/实验01_夯爆了/渲染结果/动词形容词具象化_夯爆了.mp4` | 1,412,999 | `0EE57458233063A021862AFC7EFB3866D2081A92EA5B1B82392DE661D0F95F4A` |
| `../../实验文件夹/实验02_惊爆价/渲染结果/动词形容词具象化_惊爆价.mp4` | 1,144,372 | `BCA3E44A2A5212355D283F10FF4BE3524124741E442855C79EA116481F2C8C1F` |

母工程 `snapshots/` 保存通用检查证据，`outputs/` 保留 `BOOM` 技术原件与本轮两支带日期的 AI 爆炸字效技术原件；实验01/02分别归档自己的参数、素材、稳定文件名 MP4 与检查帧，但不复制母工程 `index.html`。
