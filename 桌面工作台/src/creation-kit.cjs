// Recompose editable components from either approved example without modifying its master.
const fs = require("node:fs");
const path = require("node:path");

const { fitScene } = require("./unit-scene-player.js");
function load(example, canvas) {
  if (!["A", "B"].includes(example)) throw Error("请选择 A 或 B");
  return fitScene(JSON.parse(fs.readFileSync(path.join(__dirname, example + ".json"),"utf8")),canvas);
}
function component(example, group, { prefix, shift = 0, dx = 0, dy = 0, overrides = {} }) {
  const scene = load(example);
  const parts = scene.slice(1).filter(layer => (layer.group || layer.id) === group && layer.type !== "camera");
  if (!parts.length || !/^[a-zA-Z][\w-]*$/.test(prefix || "")) throw Error("缺少组件或有效实例前缀");
  return parts.map(layer => ({
    ...layer,
    x:(layer.x ?? 0)+dx, y:(layer.y ?? 0)+dy,
    start:(layer.start ?? 0)+shift, end:(layer.end ?? scene[0].duration)+shift,
    ...overrides[layer.id],
    id:prefix+"_"+layer.id, group:prefix+" · "+group,
  }));
}
module.exports = {load,component};
