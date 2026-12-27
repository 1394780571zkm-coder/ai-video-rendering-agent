# HyperFrames 复现工程

这是“名词深度拆解”的变量化单场景工程。默认案例为“城市韧性”，时长 15.2 秒，1920×1080，30fps，静音。

## 可替换变量

- `term`
- `clue1Title` ～ `clue4Title`
- `clue1Detail` ～ `clue4Detail`
- `question`
- `conclusion`

默认代码展示 4 条线索。扩展到 3、5、6 条时，要同时重算卡片初始位置、收拢位置、集合框高度和时间段，不能只复制 DOM。

## 关键文件

- `BRIEF.md`：本次执行意图。
- `frame.md`：原创纸片磁贴视觉规范。
- `index.html`：变量、布局和 GSAP 时间线。
- `index.motion.json`：入场顺序、在画范围和持续运动断言。
- `variables.example.json`：默认实验参数。
- `assets/media/思考者_透明.png`：实验本地透明主体。

## 本地验证

```text
npm run check
npm run dev
npm run render -- --quality high
```

正式渲染前按原子化技能规则库中的长期视觉硬规则完成背景检查。
