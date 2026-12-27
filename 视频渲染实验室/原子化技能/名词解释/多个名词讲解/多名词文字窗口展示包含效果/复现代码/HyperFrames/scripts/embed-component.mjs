import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const indexPath = path.join(projectRoot, "index.html");
const componentPath = path.join(projectRoot, "components", "relation-stage.js");
const startMarker = "      /* RELATION_COMPONENT_START */";
const endMarker = "      /* RELATION_COMPONENT_END */";

const index = fs.readFileSync(indexPath, "utf8");
const componentLines = fs
  .readFileSync(componentPath, "utf8")
  .trim()
  .split(/\r?\n/)
  .filter((line) => line.trim() !== "")
  .map((line) => line.trim());
const compactLines = [];
for (let index = 0; index < componentLines.length; index += 3) {
  compactLines.push(componentLines.slice(index, index + 3).join(" "));
}
const component = compactLines.map((line) => `      ${line}`).join("\n");

const start = index.indexOf(startMarker);
const end = index.indexOf(endMarker);
if (start < 0 || end < 0 || end <= start) {
  throw new Error("index.html is missing relation-component markers.");
}

const generated = [
  startMarker,
  "      /* Generated from components/relation-stage.js. Do not edit this block directly. */",
  component,
  endMarker,
].join("\n");

const next =
  index.slice(0, start) +
  generated +
  index.slice(end + endMarker.length);
fs.writeFileSync(indexPath, next.replace(/\r?\n/g, "\n"), "utf8");

console.log("Embedded components/relation-stage.js into index.html.");
