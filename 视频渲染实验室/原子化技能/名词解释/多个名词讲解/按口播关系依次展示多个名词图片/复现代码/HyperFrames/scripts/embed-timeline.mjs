import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const sourcePath = path.join(projectRoot, "timeline.source.js");
const indexPath = path.join(projectRoot, "index.html");
const source = fs.readFileSync(sourcePath, "utf8").trim();
const index = fs.readFileSync(indexPath, "utf8");

new Function(source);

const compact = source.replace(/\s+/g, " ").trim();
const block = [
  "    <!-- TIMELINE:START - generated from timeline.source.js -->",
  `    <script>${compact}</script>`,
  "    <!-- TIMELINE:END -->",
].join("\n");
const pattern =
  /    <!-- TIMELINE:START - generated from timeline\.source\.js -->[\s\S]*?    <!-- TIMELINE:END -->/;

if (!pattern.test(index)) {
  throw new Error("index.html 中缺少时间线生成标记");
}

fs.writeFileSync(indexPath, index.replace(pattern, block), "utf8");
console.log("已把 timeline.source.js 嵌入 index.html");
