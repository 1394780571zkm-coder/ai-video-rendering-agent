import fs from "node:fs";
import path from "node:path";

const projectRoot = process.cwd();
const indexPath = path.join(projectRoot, "index.html");
const componentPaths = [
  path.join(projectRoot, "components", "notebook-paper-slot.js"),
  path.join(projectRoot, "components", "notebook-motion-template.js"),
];

const failures = [];
for (const componentPath of componentPaths) {
  if (!fs.existsSync(componentPath)) {
    failures.push(`缺少模板组件：${path.relative(projectRoot, componentPath)}`);
  }
}

if (!fs.existsSync(indexPath)) {
  failures.push("缺少母工程入口：index.html");
} else {
  const html = fs.readFileSync(indexPath, "utf8");
  const requiredSnippets = [
    'src="components/notebook-paper-slot.js"',
    'src="components/notebook-motion-template.js"',
    "NotebookPaperSlot.apply(root,v.paperTexture,defaults.paperTexture)",
    "NotebookMotionTemplate.apply(tl,v.durationSeconds)",
  ];
  for (const snippet of requiredSnippets) {
    if (!html.includes(snippet)) {
      failures.push(`入口没有接入模板：${snippet}`);
    }
  }

  const forbiddenSnippets = [
    "const allowedPaperTextures",
    'tl.fromTo("#notebook-book"',
    'tl.to("#notebook-book",{y:-6',
  ];
  for (const snippet of forbiddenSnippets) {
    if (html.includes(snippet)) {
      failures.push(`入口重新出现已模板化的旧实现：${snippet}`);
    }
  }
}

if (failures.length > 0) {
  console.error("模板化复用保障检查失败：");
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exit(1);
}

console.log("模板化复用保障检查通过：纸张嵌入槽与账簿运动均由组件提供。");
