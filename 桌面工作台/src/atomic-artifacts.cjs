const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");

const SKIP = new Set(["node_modules", ".git", ".codex-runtime", "输入上下文", "历史版本", "实验文件夹", "逐帧验收", "参考帧", "参考视频", "dist", "build", "coverage"]);
// Build folders are noisy during discovery, but an explicitly declared render
// can legitimately live there. Keep the source/history exclusions for receipts.
const RECEIPT_SKIP = new Set([...SKIP].filter((entry) => !["dist", "build"].includes(entry)));
const MEDIA = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".svg", ".avif", ".mp4", ".mov", ".webm", ".m4v", ".wav", ".mp3", ".m4a", ".ogg", ".flac"]);
const VIDEO = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const SIGNATURE_BYTES = 256 * 1024;

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

async function ordinaryPath(root, target) {
  if (!isInside(root, target)) throw new Error("产物路径越出当前任务目录。");
  let current = path.resolve(root);
  for (const segment of ["", ...path.relative(current, target).split(path.sep).filter(Boolean)]) {
    current = path.join(current, segment);
    const stat = await fsp.lstat(current);
    if (stat.isSymbolicLink()) throw new Error("产物路径不能经过符号链接。");
  }
  return fsp.stat(target);
}

async function readPrefix(target, limit = SIGNATURE_BYTES) {
  const handle = await fsp.open(target, "r");
  try {
    const stat = await handle.stat();
    const buffer = Buffer.alloc(Math.min(Number(stat.size || 0), limit));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function isoBmffBrands(bytes) {
  for (let offset = 0; offset + 16 <= bytes.length;) {
    const boxSize = bytes.readUInt32BE(offset);
    const boxType = bytes.toString("ascii", offset + 4, offset + 8);
    if (boxType === "ftyp" && boxSize >= 16 && offset + boxSize <= bytes.length) {
      const brands = [bytes.toString("ascii", offset + 8, offset + 12)];
      for (let cursor = offset + 16; cursor + 4 <= offset + boxSize; cursor += 4) {
        brands.push(bytes.toString("ascii", cursor, cursor + 4));
      }
      return brands;
    }
    if (boxSize === 1 || boxSize < 8 || offset + boxSize > bytes.length) break;
    offset += boxSize;
  }
  return [];
}

function hasMp3Frame(bytes) {
  for (let offset = 0; offset + 4 <= bytes.length; offset += 1) {
    if (bytes[offset] !== 0xff || (bytes[offset + 1] & 0xe0) !== 0xe0) continue;
    const version = (bytes[offset + 1] >> 3) & 0x03;
    const layer = (bytes[offset + 1] >> 1) & 0x03;
    const bitrate = (bytes[offset + 2] >> 4) & 0x0f;
    const sampleRate = (bytes[offset + 2] >> 2) & 0x03;
    if (version !== 1 && layer !== 0 && bitrate !== 0 && bitrate !== 15 && sampleRate !== 3) return true;
  }
  return false;
}

function matchesMediaSignature(extension, bytes) {
  if (!bytes.length) return false;
  switch (extension) {
    case ".png":
      return bytes.length >= 24
        && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        && bytes.toString("ascii", 12, 16) === "IHDR";
    case ".jpg":
    case ".jpeg":
      return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case ".webp":
      return bytes.length >= 16 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    case ".gif":
      return bytes.length >= 13 && /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6));
    case ".bmp":
      return bytes.length >= 26 && bytes.toString("ascii", 0, 2) === "BM";
    case ".svg": {
      const text = bytes.toString("utf8").replace(/^\uFEFF/u, "").trimStart();
      return !text.includes("\u0000") && /^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--(?:[\s\S]*?)-->\s*)*<svg(?:\s|>)/iu.test(text);
    }
    case ".avif": {
      const brands = isoBmffBrands(bytes).map((brand) => brand.toLowerCase());
      return brands.includes("avif") || brands.includes("avis");
    }
    case ".mp4":
    case ".mov":
    case ".m4v":
    case ".m4a":
      return isoBmffBrands(bytes).length > 0;
    case ".webm":
      return bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3;
    case ".wav":
      return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WAVE";
    case ".mp3":
      return hasMp3Frame(bytes);
    case ".ogg":
      return bytes.length >= 27 && bytes.toString("ascii", 0, 4) === "OggS";
    case ".flac":
      return bytes.length >= 8 && bytes.toString("ascii", 0, 4) === "fLaC";
    default:
      return false;
  }
}

async function assertRecognizableMedia(target, extension = path.extname(target).toLowerCase()) {
  if (!MEDIA.has(extension) || !matchesMediaSignature(extension, await readPrefix(target))) {
    throw new Error("文件内容与扩展名不符，未作为本轮媒体产物接收。");
  }
}

async function filterRecognizableMediaFiles(files = []) {
  const accepted = [];
  for (const file of Array.isArray(files) ? files : []) {
    const extension = path.extname(String(file?.path || "")).toLowerCase();
    if (!MEDIA.has(extension)) {
      accepted.push(file);
      continue;
    }
    try {
      await assertRecognizableMedia(file.path, extension);
      accepted.push(file);
    } catch {
      // Invalid generated media stays off the visible output list.
    }
  }
  return accepted;
}

async function collectAtomicEngineeringAssets(jobRoot) {
  const files = [];
  async function visit(folder, depth, assetFolder = false) {
    if (depth > 12) return;
    const stat = await fsp.lstat(folder).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) return;
    const entries = await fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink() || SKIP.has(entry.name.toLowerCase()) || SKIP.has(entry.name)) continue;
      const target = path.join(folder, entry.name);
      const inAssets = assetFolder || /^(assets?|media|images?|素材|图片)$/i.test(entry.name);
      if (entry.isDirectory()) await visit(target, depth + 1, inAssets);
      else if (entry.isFile() && MEDIA.has(path.extname(entry.name).toLowerCase())
          && (!VIDEO.has(path.extname(entry.name).toLowerCase()) || assetFolder)) {
        const item = await fsp.stat(target).catch(() => null);
        if (!item?.size) continue;
        if (!matchesMediaSignature(path.extname(entry.name).toLowerCase(), await readPrefix(target).catch(() => Buffer.alloc(0)))) continue;
        files.push({ name: entry.name, path: target, relativePath: path.relative(jobRoot, target),
          previewUrl: pathToFileURL(target).href, size: item.size, modifiedAt: item.mtime.toISOString(),
          extension: path.extname(entry.name).toLowerCase(), source: /(?:^|[\\/])(?:snapshots?|previews?|预览帧|画面预览)(?:[\\/]|$)/i.test(path.relative(jobRoot, target)) ? "engineering_preview" : "engineering_asset" });
      }
    }
  }
  await visit(path.join(jobRoot, "工程"), 0);
  return files;
}

async function fileDigest(target) {
  const digest = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(target)) digest.update(chunk);
  return digest.digest("hex");
}

async function ingestAtomicGeneratedImages(job, images = []) {
  const imported = [];
  const warnings = [];
  for (const item of Array.isArray(images) ? images : []) {
    if (item?.type !== "imageGeneration" || !path.isAbsolute(String(item.savedPath || ""))) continue;
    if (/failed|error|inprogress|in_progress|running/i.test(String(item.status || ""))) continue;
    try {
      // This exceptional source comes from the current Turn's imageGeneration protocol item,
      // never from paths written by the model in outputPaths or its prose.
      const source = path.resolve(item.savedPath);
      const stat = await fsp.lstat(source);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > 100 * 1024 * 1024) throw new Error("生成图片不是有效的普通文件或超过 100 MB。");
      const bytes = await fsp.readFile(source);
      const extension = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? ".png"
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? ".jpg"
        : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP" ? ".webp"
        : /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6)) ? ".gif" : "";
      if (!extension) throw new Error("生成图片文件头无效，未作为图片回填。");
      const digest = crypto.createHash("sha256").update(bytes).digest("hex");
      const materialRoot = path.join(job.projectRoot, "素材");
      await ordinaryPath(job.projectRoot, materialRoot);
      const localParts = path.relative(job.projectRoot, source).split(path.sep);
      if ((isInside(materialRoot, source) || isInside(path.join(job.projectRoot, "工程"), source))
          && !localParts.some((part) => SKIP.has(part) || SKIP.has(part.toLowerCase()))) {
        await ordinaryPath(job.projectRoot, source);
        imported.push({ path: source, sourcePath: source, sha256: digest, size: bytes.length });
        continue;
      }
      const destination = path.join(materialRoot, `生成图片_${digest.slice(0, 16)}${extension}`);
      const existing = await fsp.lstat(destination).catch(() => null);
      if (existing?.isSymbolicLink()) throw new Error("素材目标不能是符号链接。");
      if (!existing) await fsp.writeFile(destination, bytes, { flag: "wx" });
      else if (await fileDigest(destination) !== digest) throw new Error("同名生成图片内容冲突，未覆盖。");
      imported.push({ path: destination, sourcePath: source, sha256: digest, size: bytes.length });
    } catch (error) { warnings.push(`${item.savedPath}：${error.message}`); }
  }
  return { imported, warnings };
}

async function reconcileAtomicArtifacts(job, outputPaths = []) {
  const root = path.resolve(job.projectRoot);
  const outputRoot = path.join(root, "输出结果");
  const result = { outputPaths: [], imported: [], warnings: [] };
  for (const raw of [...new Set(Array.isArray(outputPaths) ? outputPaths : [])]) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    const source = path.resolve(root, raw);
    try {
      const stat = await ordinaryPath(root, source);
      if (!stat.isFile() || stat.size === 0) throw new Error("产物为空或不是普通文件。");
      const parts = path.relative(root, source).split(path.sep);
      if (parts.some((part) => RECEIPT_SKIP.has(part) || RECEIPT_SKIP.has(part.toLowerCase()))) throw new Error("不能把参考、依赖或历史文件当作本轮产物。");
      const ext = path.extname(source).toLowerCase();
      if (!MEDIA.has(ext)) continue;
      if (parts[0] === "素材" && parts[1] === "用户上传") throw new Error("不能把用户上传素材冒充成本轮生成产物。");
      await assertRecognizableMedia(source, ext);
      if (VIDEO.has(ext) && !isInside(outputRoot, source)) {
        // Only the model's explicitly returned video is imported; never guess the newest template MP4.
        if (parts[0] !== "工程") throw new Error("候选视频必须位于工程或输出结果目录，不能使用用户素材冒充成片。");
        const key = crypto.createHash("sha256").update(path.relative(root, source).toLowerCase()).digest("hex").slice(0, 10);
        const destination = path.join(outputRoot, `${path.basename(source, ext)}_${key}${ext}`);
        await ordinaryPath(root, outputRoot);
        const existing = await fsp.lstat(destination).catch(() => null);
        if (existing?.isSymbolicLink()) throw new Error("输出位置不能是符号链接。");
        if (!existing || await fileDigest(source) !== await fileDigest(destination)) {
          const temporary = `${destination}.${crypto.randomUUID()}.tmp`;
          try {
            await fsp.copyFile(source, temporary, fs.constants.COPYFILE_EXCL);
            await fsp.rename(temporary, destination);
          } finally { await fsp.unlink(temporary).catch(() => {}); }
        }
        result.outputPaths.push(destination);
        result.imported.push({ source, path: destination });
      } else if (!VIDEO.has(ext) && !isInside(path.join(root, "素材"), source)
          && (parts[0] !== "工程" || parts.some((part) => SKIP.has(part) || SKIP.has(part.toLowerCase())))) {
        // A declared image/audio under build/ or the task root is otherwise
        // invisible to both the material folder and engineering discovery.
        const materialRoot = path.join(root, "素材");
        await ordinaryPath(root, materialRoot);
        const digest = await fileDigest(source);
        const destination = path.join(materialRoot, `生成素材_${digest.slice(0, 16)}${ext}`);
        const existing = await fsp.lstat(destination).catch(() => null);
        if (existing?.isSymbolicLink()) throw new Error("素材位置不能是符号链接。");
        if (!existing) await fsp.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
        else if (await fileDigest(destination) !== digest) throw new Error("素材内容冲突，未覆盖。");
        result.outputPaths.push(destination);
        result.imported.push({ source, path: destination });
      } else result.outputPaths.push(source);
    } catch (error) { result.warnings.push(`${raw}：${error.message}`); }
  }
  return result;
}

module.exports = { collectAtomicEngineeringAssets, reconcileAtomicArtifacts, ingestAtomicGeneratedImages, ordinaryPath, fileDigest, assertRecognizableMedia, filterRecognizableMediaFiles };
