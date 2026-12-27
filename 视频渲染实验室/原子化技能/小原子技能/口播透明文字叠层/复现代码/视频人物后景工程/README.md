# 视频人物后景工程

`behind_person.py` 读取真实口播视频，生成连续人物遮罩、已避让人物的透明大字、保留原音的检查成片和异常帧报告。调整文字时复用同源遮罩缓存；不要求人工逐帧抠图。

## 环境

需要 Python、NumPy、Pillow、FFmpeg/ffprobe。默认 MatAnyone 2 路线还需 CUDA PyTorch、官方 [MatAnyone 2](https://github.com/pq-yang/MatAnyone2) 源码及其推理依赖、官方 `matanyone2.pth` 权重，以及 `onnxruntime` 用于自动生成首帧种子。把源码放到用户缓存 `~/.cache/speech-behind-person/MatAnyone2`，权重放到 `~/.cache/speech-behind-person/models/matanyone2.pth`，也可用命令行参数指定路径。权重可从[官方 v1.0.0 发布页](https://github.com/pq-yang/MatAnyone2/releases/download/v1.0.0/matanyone2.pth)直接下载。MatAnyone 2 的 S-Lab License 1.0 只允许非商业使用，商业用途需联系作者授权。

本机已验证的 MatAnyone 2 源码提交为 `0079197acd6d16a741f71558809c06c586c579e0`；权重 SHA-256 为 `5e9821e4087231427376b437c85bb6e072b41e582314f06fd524f75bc4af5914`，脚本会校验。独立 Python 3.12 环境需安装 CUDA 版 `torch`、`torchvision`，以及 `opencv-python-headless hydra-core huggingface-hub imageio tqdm onnxruntime requests numpy pillow`。首次加载模型还会从 PyTorch 官方下载 ResNet 骨干权重，之后走本机缓存。运行时需使用该独立环境的 Python，不要用缺少 PyTorch 的系统 Python。

可选 RVM 全片路线使用 CPU ONNX 推理；脚本首次从 RVM v1.0.0 官方发布页下载 ONNX 权重到用户缓存并校验 SHA-256。

## 命令

```powershell
```

默认先用 RVM 得到首帧人物遮罩，再用 MatAnyone 2 连续处理整段视频。模型代码与权重不随技能分发；缺失时会明确报错。可通过 `--mat-source`、`--mat-checkpoint` 改变其位置。要使用 RVM 全片抠像，添加 `--backend rvm`。

`--analysis-width` 控制模型分析分辨率，输出成片和透明文字始终使用原视频分辨率。`--font-size`、`--x`、`--y`、`--letter-gap`、`--color` 控制排版。不会因模型缺失静默切换后端。报告中的 `suspect_frames` 是遮罩面积突变线索，仍需看实际相交画面。

输出包含带原声 MP4、可直接叠在原视频上的透明文字 MOV、同名 `_中间文件/人物遮罩/` PNG 序列，以及 JSON 检查报告。透明文字 MOV 不含原视频和音频。原视频应保持独立；用于剪映或 Premiere 时，将透明 MOV 与原片从同一时间点叠放。当前自动排版不会识别原视频字幕、屏幕 UI 或所有手持物，交付前须看抽帧。软 alpha 仍可能在运动模糊和细发丝处出错。
