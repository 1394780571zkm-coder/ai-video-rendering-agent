import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const input = path.resolve(process.argv[2] || path.join(projectRoot, "variables.example.json"));
const values = JSON.parse(fs.readFileSync(input, "utf8"));
const errors = [];

const requireString = (key, maxLength = Infinity) => {
  const value = values[key];
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`${key}: 必须是非空字符串`);
    return "";
  }
  if ([...value.trim()].length > maxLength) {
    errors.push(`${key}: 最多 ${maxLength} 个字符`);
  }
  return value.trim();
};

const resolveAsset = (key) => {
  const relative = requireString(key);
  if (!relative) return null;
  const absolute = path.resolve(projectRoot, relative);
  if (!absolute.startsWith(projectRoot + path.sep)) {
    errors.push(`${key}: 路径必须留在工程目录内`);
    return null;
  }
  if (!fs.existsSync(absolute)) {
    errors.push(`${key}: 文件不存在 ${relative}`);
    return null;
  }
  return absolute;
};

const readPngSize = (file) => {
  const buffer = fs.readFileSync(file);
  const signature = "89504e470d0a1a0a";
  if (buffer.subarray(0, 8).toString("hex") !== signature) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
};

requireString("accent");

for (let index = 1; index <= 8; index += 1) {
  requireString(`term${index}Label`, 8);
  const file = resolveAsset(`term${index}Image`);
  if (file) {
    const size = readPngSize(file);
    if (!size) {
      errors.push(`term${index}Image: 必须是 PNG`);
    } else if (size.width !== 1000 || size.height !== 1000) {
      errors.push(`term${index}Image: 应为 1000x1000，当前 ${size.width}x${size.height}`);
    }
  }
}

for (let index = 1; index <= 7; index += 1) {
  const value = requireString(`word${index}`, 6);
  if (value && [...value].length < 2) {
    errors.push(`word${index}: 背景构成词至少 2 个字符`);
  }
}

if (errors.length) {
  console.error(`参数校验失败（${errors.length} 项）：`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log("参数校验通过：8 张 1000x1000 名词图和 7 个背景构成词均可用；本案例无合成配音、无底部弹窗。");
