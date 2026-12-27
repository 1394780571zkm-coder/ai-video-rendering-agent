# AI 视频渲染智能体（AI Video Rendering Agent）

> **将口播文稿直接转化为可执行的视频工程** —— 集「写稿 → 提词/录屏 → 离线转写与口播剪辑 → 语义分段与动画规划 → 原子化技能视频渲染 → 封面工坊 → 成片导出」于一体的本地 Windows AI 视频剪辑与渲染工作台。

[![License: NC-SA 1.0](https://img.shields.io/badge/License-Non--Commercial%20Share--Alike%201.0-crimson.svg)](./LICENSE)
[![Platform: Windows x64](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6.svg)](#解压即用版下载推荐零配置)
[![Release](https://img.shields.io/github/v/release/1394780571zkm-coder/ai-video-rendering-agent)](https://github.com/1394780571zkm-coder/ai-video-rendering-agent/releases)

> [!IMPORTANT]
> **许可协议声明（请务必阅读）**：本项目采用 [《个人非商用传染性开源许可协议 v1.0》](./LICENSE) 发布。
> - **仅限个人非商业使用**：个人可免费下载、学习、使用与二次开发；
> - **禁止任何商业用途**：未经作者书面授权，严禁用于商业项目、公司/MCN/工作室生产、收费剪辑、付费课程捆绑、SaaS 或打包转售；
> - **二创软件本身也必须开源**：任何基于本项目的修改、二次开发或衍生软件（含非商业网络服务），都必须按**相同协议**公开完整源代码并保留原作者署名。

---

## 解压即用版下载（推荐，零配置）

普通用户**不需要**自己安装 Python、Node.js、FFmpeg、Chromium 或单独下载离线语音模型。  
请直接前往本仓库的 [**GitHub Releases**](https://github.com/1394780571zkm-coder/ai-video-rendering-agent/releases) 下载完整预打包版本（已内置完整运行环境、FunASR 离线转写模型、FFmpeg、HyperFrames、无头 Chrome、72 套视频原子化技能与标准参考预览、17 套封面技能）。

### 3 步快速启动

由于完整绿色包约 **8.3 GB**（超过 GitHub 单文件 2 GB 附件上限），我们在 Release 中提供了 **5 个分卷文件** 与一键合并工具：

1. **下载全部文件到同一个文件夹**（请保持文件名不变）：
   - `AIStudio.zip.001` ~ `AIStudio.zip.005`（5 个必下分卷）
   - `merge-and-verify.cmd`（推荐，双击自动合并并校验完整性）
   - `AIStudio-Setup-Helper.exe`（可选，免手动解压的图形化安装向导）
   - `SHA256.txt`（完整性校验清单）
2. **合并并解压**：
   - **方式 A（推荐，无需第三方解压软件）**：双击 `merge-and-verify.cmd`，等待其自动合并生成 `AIStudio.zip` 并校验 SHA-256；随后右键 `AIStudio.zip` 选择「全部提取」到短路径（例如 `D:\AIStudio`），打开目录双击 **`AIStudio.exe`** 即可启动！
   - **方式 B（解压助手向导）**：先运行 `merge-and-verify.cmd` 得到 `AIStudio.zip`，再双击同目录下的 `AIStudio-Setup-Helper.exe`，选择空目录自动安装并创建快捷方式。
   - **方式 C（7-Zip / Bandizip 用户）**：若本机已装 7-Zip / Bandizip，也可以直接右键 `AIStudio.zip.001` 解压得到 `AIStudio` 文件夹，再双击 `AIStudio.exe`。
3. **连接自己的 AI 模型**：
   - 打开工作台后，点击「连接设置」，登录或配置自己的大模型服务（支持 Codex、Google Antigravity、MiniMax、火山方舟/豆包及多账号会员代理等）。
   - 离线语音转写、口播剪辑与本地渲染均使用内置环境离线运行；联网大模型与 AI 生图按你自己的账号/API 计费。

> [!TIP]
> **环境与路径建议**
> - 系统要求：Windows 10 / 11 64 位，本地 NTFS 磁盘；
> - 预留空间：下载完压缩包后，目标盘建议另留 **15 GB 以上** 可用空间；
> - 目录路径：建议使用短路径（如 `D:\AIStudio`），避免放进网盘同步目录、含分号路径或极深嵌套文件夹；
> - 请勿在压缩软件预览窗口里直接运行 `AIStudio.exe`，首次启动整理并校验文件约需 1～2 分钟，请耐心等待。

---

## 核心特性

- **一体化桌面工作台（`桌面工作台/`）**：基于 Electron 构建，整合项目管理、口播时间线剪辑、分镜/单元协同画布、动画预览审查、多模型网关与成片合成导出。
- **文稿写作与润色助手（`文稿编辑器/`）**：支持 Markdown 口播稿写作、大纲管理、智能校对/润色、划词检索与语义单元联动。
- **口播提词、录屏与无稿剪辑（`自媒体口播神器/`）**：内置桌面提词器（实时跟读）、FunASR 本地离线语音识别与逐字时间戳对齐、静音与口误片段自动裁剪、音频后期优化。
- **自进化「原子化技能」视频渲染引擎（`视频渲染实验室/` + `画面渲染方法库/`）**：
  - 将口播文稿自动拆分为语义单元，结合中文语法与视觉语言规则进行分镜与动效规划；
  - 内置 70+ 可复用原子化视频渲染技能（基于 HyperFrames / HTML / Canvas / SVG / Remotion 范式）；
  - 支持「创技能」工作流：吸收用户喜爱的参考画面特点并沉淀为新的可复用原子化技能。
- **智能封面工坊（`桌面工作台/cover-workspace/`）**：支持真人出镜与非真人出镜多类封面原子化技能、标题锁定、参考图风格匹配与多图生图工作流。
- **多模型提供方支持**：支持 OpenAI Codex App Server、Google Antigravity ACP、MiniMax、火山方舟/豆包及内置多会员轮询/兜底代理网关。

---

## 仓库目录说明

> 本 Git 仓库保留完整的脱敏源码、规则库、技能定义与渲染脚本；超大体积的运行环境、离线模型、字体与参考视频已完整打包在 [Releases 解压即用版](https://github.com/1394780571zkm-coder/ai-video-rendering-agent/releases) 中，以保持源码仓库轻量且便于 Clone 与二次开发。

```text
ai-video-rendering-agent/
├── 桌面工作台/                  # Electron 桌面主工作台源码、规则与封面工坊
│   ├── src/                    # 主进程、预加载桥接、剪辑台、多模型网关、单元渲染调度
│   ├── cover-workspace/        # 封面工坊前后端与封面原子化技能规则
│   ├── 规则/                   # 工作台编排与创技能规则
│   └── package.json
├── 文稿编辑器/                  # 独立/嵌入式口播文稿写作与大纲编辑器
│   ├── src/
│   ├── 规则/
│   └── package.json
├── 自媒体口播神器/              # Python FastAPI 后端、FunASR 转写、提词器与口播剪辑引擎
│   ├── app.py / desktop.py
│   ├── editor/                 # 口播剪辑与音频优化模块
│   ├── teleprompter/           # 桌面提词器与实时 ASR 跟读
│   └── requirements-desktop.txt
├── 视频渲染实验室/              # 语义分段、口播动画化规则与 70+ 原子化视频技能源码
│   ├── 口播文稿动画化/
│   └── 原子化技能/
├── 画面渲染方法库/              # 视觉动效与镜头语言方法论
├── 工具包/                      # 渲染辅助脚本与时间戳工具
├── .agents/skills/             # 智能体扩展技能定义
├── 规则唯一归属与目录作用域总规则.md
├── 软件愿景.txt
├── LICENSE                     # 个人非商用传染性开源许可协议（中英双语）
└── README.md
```

---

## 开发者从源码运行

如果你希望进行二次开发（二次开发成果请遵守 [LICENSE](./LICENSE) 的开源与非商用要求）：

### 环境准备
- **操作系统**：Windows 10 / 11 x64
- **Node.js**：推荐 v24.x（用于运行桌面工作台与 HyperFrames）
- **Python**：推荐 3.12（用于运行 `自媒体口播神器` 后端与离线 ASR）
- **FFmpeg / FFprobe**：放入 `自媒体口播神器/tools/ffmpeg/bin/` 或加入系统 `PATH`

### 安装依赖与启动

```powershell
# 1. 安装桌面工作台与文稿编辑器依赖
cd 桌面工作台
npm install
cd ..\文稿编辑器
npm install

# 2. 创建 Python 虚拟环境并安装口播后端依赖（在 自媒体口播神器 目录下）
cd ..\自媒体口播神器
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements-desktop.txt
# 并按本机显卡情况安装对应版本的 PyTorch / Torchaudio（CPU 或 CUDA）

# 3. 启动桌面工作台
cd ..\桌面工作台
npm start
```

> 若希望直接获取已配齐的运行环境、FunASR 离线模型、字体与技能参考预览，可直接下载 [Releases](https://github.com/1394780571zkm-coder/ai-video-rendering-agent/releases) 解压即用包对照运行。

---

## 许可证

Copyright (c) 2026 `1394780571zkm-coder`

本项目采用 **《AI 视频渲染智能体个人非商用传染性开源许可协议 v1.0》（Non-Commercial Share-Alike Software License v1.0）** 授权，完整条款请查看 [LICENSE](./LICENSE)。

简明摘要（完整法律约束以 [LICENSE](./LICENSE) 正文为准）：
- ✅ 允许个人免费学习、使用、修改与非商业分发；
- 🔁 **强传染性开源**：任何二创、修改或衍生软件（含在线/网络服务）**必须同样开源完整源码并继续采用本协议**；
- ❌ **禁止商用**：不得用于任何直接或间接的商业用途，商用请联系作者获取书面授权。
