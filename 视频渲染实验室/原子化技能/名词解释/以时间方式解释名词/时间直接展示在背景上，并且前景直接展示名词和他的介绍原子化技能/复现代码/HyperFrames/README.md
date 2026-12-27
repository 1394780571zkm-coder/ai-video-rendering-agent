# HyperFrames 复现工程

- 画布：1920×1080。
- 时长：12 秒。
- 帧率：30fps。
- 动画：项目内本地化 GSAP 3.14.2，一条暂停时间线，可被 HyperFrames seek。
- 默认素材：assets/media/叶岚工程师.png。
- 参数样例：variables.example.json。

验证顺序：hyperframes lint → check --samples 15 → snapshot → render --fps 30 --quality high。正式测试的素材来源与参数仍以实验文件夹为准，本目录的 assets/media 是渲染镜像。
