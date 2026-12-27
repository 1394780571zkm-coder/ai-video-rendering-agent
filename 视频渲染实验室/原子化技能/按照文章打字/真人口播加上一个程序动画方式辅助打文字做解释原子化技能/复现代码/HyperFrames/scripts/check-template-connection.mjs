import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const indexPath = path.join(projectRoot, "index.html");
const componentPath = path.join(projectRoot, "components/reasoning-board-template.js");
const gsapPath = path.join(projectRoot, "assets/vendor/gsap/gsap-3.14.2.min.js");
const backgroundVideoPath = path.join(projectRoot, "assets/videos/背景视频_默认_可复用.mp4");
const failures = [];

for (const required of [indexPath, componentPath, gsapPath, backgroundVideoPath]) {
  if (!fs.existsSync(required)) failures.push(`缺少必要文件：${path.relative(projectRoot, required)}`);
}

if (!failures.length) {
  const index = fs.readFileSync(indexPath, "utf8");
  const component = fs.readFileSync(componentPath, "utf8");
  const combined = `${index}\n${component}`.replaceAll("http://www.w3.org/2000/svg", "");
  const requiredSnippets = [
    'src="components/reasoning-board-template.js"',
    "window.ReasoningBoardTemplate.mount",
    'src="assets/vendor/gsap/gsap-3.14.2.min.js"',
    '<video id="reasoning-background-video"',
    "background:rgba(8,8,10,.64)",
    "0 0 13px rgba(255,255,255,.42)"
  ];
  requiredSnippets.forEach((snippet) => {
    if (!index.includes(snippet)) failures.push(`入口没有接入：${snippet}`);
  });

  const forbidden = [
    ["<audio", "模板不得自行加入音频"],
    ["linear-gradient(", "模板不得使用线性渐变"],
    ["radial-gradient(", "模板不得使用径向渐变"],
    ["conic-gradient(", "模板不得使用锥形渐变"],
    ["backdrop-filter", "模板不得使用背景模糊"],
    ["blur(", "模板不得使用模糊"],
    ["--mint", "模板不得保留蓝绿色界面色"],
    ["142,215,189", "模板不得保留蓝绿色反光"],
    ["repeat:-1", "模板不得使用无限循环"],
    ["repeat: -1", "模板不得使用无限循环"],
    ["https://", "模板运行时不得依赖网络资源"],
    ["http://", "模板运行时不得依赖网络资源"]
  ];
  forbidden.forEach(([needle, message]) => {
    if (combined.toLowerCase().includes(needle.toLowerCase())) failures.push(message);
  });
}

if (failures.length) {
  failures.forEach((failure) => console.error(failure));
  process.exit(2);
}

console.log("模板接入检查通过：复用背景视频已本地化，面板为中性半透明，外框保留白色柔光，未发现蓝绿色反光或禁用实现。");
