import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const indexPath = resolve(root, "index.html");
const timelinePath = resolve(root, "timeline.source.js");
const start = "<!-- TIMELINE:START";
const end = "<!-- TIMELINE:END -->";
const index = await readFile(indexPath, "utf8");
const timeline = (await readFile(timelinePath, "utf8")).trim();
const startIndex = index.indexOf(start);
const endIndex = index.indexOf(end, startIndex);

if (startIndex < 0 || endIndex < 0) throw new Error("找不到时间线同步标记。");

const replacement = `<!-- TIMELINE:START | 由 scripts/embed-timeline.mjs 从 timeline.source.js 同步 -->\n      <script>\n${timeline.split("\n").map((line) => `        ${line}`).join("\n")}\n      </script>\n      `;

await writeFile(indexPath, `${index.slice(0, startIndex)}${replacement}${index.slice(endIndex)}`, "utf8");
console.log("已把 timeline.source.js 同步到 index.html。");
