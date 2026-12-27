import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(scriptDir, "..");
const masterProject = path.join(skillRoot, "复现代码", "HyperFrames");
const experimentsRoot = path.join(skillRoot, "实验文件夹");
const indexPath = path.join(experimentsRoot, "实验索引.md");

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(name);
const getArg = (name, fallback = "") => {
  const index = args.indexOf(name);
  if (index < 0 || index + 1 >= args.length) return fallback;
  return args[index + 1];
};

const articleFile = getArg("--article-file");
const articleEnv = getArg("--article-env");
const requestedTopic = getArg("--topic");
const requestedTitle = getArg("--title");
const requestedPageTwoTitle = getArg("--page-two-title");
const requestedPaper = getArg("--paper");
const planOnly = hasFlag("--plan-only");
const resume = hasFlag("--resume");

const fail = (message) => {
  console.error(`失败：${message}`);
  process.exit(1);
};

const readArticle = () => {
  if (articleFile) {
    const resolved = path.resolve(articleFile);
    if (!fs.existsSync(resolved)) fail(`找不到原文文件：${resolved}`);
    return fs.readFileSync(resolved, "utf8");
  }
  if (articleEnv) {
    const value = process.env[articleEnv];
    if (!value) fail(`环境变量 ${articleEnv} 为空。`);
    return value;
  }
  fail("请传入 --article-file <UTF-8文本文件>，或 --article-env <环境变量名>。");
};

const stripOuterBrackets = (value) => {
  let text = value.replace(/^\uFEFF/, "").trim();
  for (const [left, right] of [
    ["（", "）"],
    ["(", ")"],
  ]) {
    if (text.startsWith(left) && text.endsWith(right)) {
      text = text.slice(left.length, -right.length).trim();
      break;
    }
  }
  return text;
};

const sourceArticle = stripOuterBrackets(readArticle());
const normalizedArticle = sourceArticle.replace(/\s+/g, "");
if (normalizedArticle.length < 20) fail("原文不足 20 字，无法形成完整账簿正文。");

const sentences =
  normalizedArticle.match(/[^。！？!?；;]+[。！？!?；;]?/g)?.filter(Boolean) ?? [];
if (!sentences.length) fail("没有识别到可用中文句子。");

const conclusionPattern = /(所以|因此|由此|真正|关键|不能简单|要看|意味着|结论)/;
const comparisonPattern = /(更高|更低|差异|同样|但|如果|而要|哪个|哪座|一线|二线|三线)/;
const contextPattern = /(中国|韩国|住房|房租|成本|城市|收入|交通)/;

const candidates = [];
for (let start = 0; start < sentences.length; start += 1) {
  let text = "";
  for (let end = start; end < sentences.length; end += 1) {
    text += sentences[end];
    if (text.length > 100) break;
    if (text.length < 20) continue;
    const sentenceCount = end - start + 1;
    let score = 0;
    score += text.length >= 68 ? 30 : -20;
    score += 24 - Math.abs(text.length - 84) * 0.35;
    score += /[。！？!?；;]$/.test(text) ? 6 : -8;
    score += conclusionPattern.test(text) ? 18 : 0;
    score += comparisonPattern.test(text) ? 10 : 0;
    score += contextPattern.test(text) ? 6 : 0;
    score += Math.min(sentenceCount, 3) * 2;
    score += (start / Math.max(1, sentences.length - 1)) * 8;
    if (/^(所以|因此|但是|但|而)/.test(text)) score -= 10;
    candidates.push({ start, end, sentenceCount, text, length: text.length, score });
  }
}

if (!candidates.length) fail("没有找到 20 至 100 字的连续完整原文。");
candidates.sort(
  (a, b) =>
    b.score - a.score ||
    Math.abs(a.length - 84) - Math.abs(b.length - 84) ||
    a.start - b.start,
);
const selected = candidates[0];

const ensureFromArticle = (label, value) => {
  if (value && !normalizedArticle.includes(value.replace(/\s+/g, ""))) {
    fail(`${label}“${value}”不是原文中的连续文字。`);
  }
};
ensureFromArticle("主标题", requestedTitle);
ensureFromArticle("第二页标题", requestedPageTwoTitle);

const firstSentence = sentences[0].replace(/[。！？!?；;]+$/g, "");
const autoTitle =
  firstSentence.length <= 16
    ? firstSentence
    : selected.text.match(/(住房成本|生活成本|[^，。！？!?；;]{2,8}成本)/)?.[1] ??
      selected.text.slice(0, 6);
const title = requestedTitle || autoTitle;
const pageTwoTitle =
  requestedPageTwoTitle ||
  selected.text.match(/(要看你住在哪座城市|看你住在哪座城市|不能简单说哪个国家更贵)/)?.[1] ||
  "";

const paperAliases = new Set([
  "",
  "干净象牙纸",
  "暖色档案纸",
  "冷色技术纸",
  "再生纤维纸",
]);
if (!paperAliases.has(requestedPaper)) {
  fail("纸张材质只允许：干净象牙纸、暖色档案纸、冷色技术纸、再生纤维纸。");
}

const sanitizeName = (value) =>
  String(value || "自动选段")
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/\s+/g, "_")
    .slice(0, 30) || "自动选段";

const topic = sanitizeName(requestedTopic || title);
const plan = {
  topic,
  title,
  pageTwoTitle,
  paper: requestedPaper || "按题材自动选择",
  selectedText: selected.text,
  selectedLength: selected.length,
  sourceSentenceRange: `${selected.start + 1}-${selected.end + 1}`,
};

console.log("自动选段结果：");
console.log(JSON.stringify(plan, null, 2));
if (planOnly) process.exit(0);

const nextExperimentNumber = () => {
  const values = fs
    .readdirSync(experimentsRoot, { withFileTypes: true })
    .filter((item) => item.isDirectory())
    .map((item) => item.name.match(/^实验(\d+)_/)?.[1])
    .filter(Boolean)
    .map(Number);
  return String((values.length ? Math.max(...values) : 0) + 1).padStart(2, "0");
};

const resumeEntry = resume
  ? fs
      .readdirSync(experimentsRoot, { withFileTypes: true })
      .find((item) => item.isDirectory() && item.name.endsWith(`_${topic}`))
  : null;
if (resume && !resumeEntry) fail(`找不到主题为“${topic}”的可继续实验。`);
const number = resume
  ? resumeEntry.name.match(/^实验(\d+)_/)?.[1]
  : nextExperimentNumber();
const experimentName = `实验${number}_${topic}`;
const experimentRoot = path.join(experimentsRoot, experimentName);
const projectRoot = path.join(experimentRoot, "复现代码", "HyperFrames");
const checkFramesRoot = path.join(experimentRoot, "复现代码", "检查帧");
const renderRoot = path.join(experimentRoot, "渲染结果");
const materialRoot = path.join(experimentRoot, "素材");
const outputFileName = `${experimentName}.mp4`;
const innerOutput = path.join(projectRoot, "outputs", outputFileName);
const finalOutput = path.join(renderRoot, outputFileName);

if (!resume && fs.existsSync(experimentRoot)) {
  fail(`实验目录已存在，拒绝覆盖：${experimentRoot}`);
}

const run = (command, commandArgs, cwd, { capture = false } = {}) => {
  console.log(`\n运行：${command} ${commandArgs.join(" ")}`);
  const options = {
    cwd,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  };
  const result =
    process.platform === "win32" && /\.(cmd|bat)$/i.test(command)
      ? spawnSync(
          process.env.ComSpec || "cmd.exe",
          ["/d", "/s", "/c", command, ...commandArgs],
          options,
        )
      : spawnSync(command, commandArgs, options);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = capture ? `\n${result.stdout || ""}\n${result.stderr || ""}` : "";
    throw new Error(`${command} 退出码 ${result.status}${detail}`);
  }
  return capture ? result.stdout : "";
};

const hashFile = (filePath) => {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex").toUpperCase();
};

const write = (filePath, content) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content.replace(/\r?\n/g, "\n"), "utf8");
};

const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
const cleanTopic = topic.replace(/\|/g, "");
const indexRow = `| ${number} | ${cleanTopic} | 验证一键选段、模板复用与本次真实渲染 | 处理中 | 否，只派生实验 | \`${experimentName}/验收记录.md\` |`;

const updateIndexResult = (result) => {
  const current = fs.readFileSync(indexPath, "utf8");
  const target = `| ${number} | ${cleanTopic} | 验证一键选段、模板复用与本次真实渲染 |`;
  const lines = current.split(/\r?\n/);
  const updated = lines.map((line) =>
    line.startsWith(target)
      ? `| ${number} | ${cleanTopic} | 验证一键选段、模板复用与本次真实渲染 | ${result} | 否，只派生实验 | \`${experimentName}/验收记录.md\` |`
      : line,
  );
  fs.writeFileSync(indexPath, `${updated.join("\n").replace(/\n+$/, "")}\n`, "utf8");
};

try {
  if (!resume) {
  fs.mkdirSync(experimentRoot, { recursive: false });
  fs.cpSync(masterProject, projectRoot, {
    recursive: true,
    filter: (source) => !["outputs", "snapshots"].includes(path.basename(source)),
  });
  fs.mkdirSync(path.join(projectRoot, "outputs"), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, "snapshots"), { recursive: true });
  fs.mkdirSync(checkFramesRoot, { recursive: true });
  fs.mkdirSync(renderRoot, { recursive: true });
  fs.mkdirSync(materialRoot, { recursive: true });

  write(path.join(experimentRoot, "原始文稿.txt"), `${sourceArticle}\n`);
  write(
    path.join(projectRoot, "user-input.txt"),
    `标题：${title}\n正文：${selected.text}\n第二页标题：${pageTwoTitle}\n纸张材质：${requestedPaper}\n`,
  );

  const packagePath = path.join(projectRoot, "package.json");
  const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  packageJson.scripts["render:user"] = packageJson.scripts["render:user"].replace(
    /--output\s+\S+/,
    `--output outputs/${outputFileName}`,
  );
  write(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);

  const projectReadmePath = path.join(projectRoot, "README.md");
  let projectReadme = fs.readFileSync(projectReadmePath, "utf8");
  projectReadme = projectReadme
    .replace("# HyperFrames 母工程", `# ${experimentName} 派生工程`)
    .replace(
      "这是本技能唯一可编辑母工程。",
      "这是从唯一母工程自动派生的本次实验工程。",
    )
    .replace(
      "outputs/notebook-typewriter-baseline.mp4",
      `outputs/${outputFileName}`,
    );
  write(projectReadmePath, projectReadme);

  write(
    path.join(experimentRoot, "测试题目.md"),
    `---\ntitle: ${topic}\nstatus: 已确定\nupdated: ${date}\n---\n\n# 测试题目\n\n## 用户原始题目\n\n${firstSentence}\n\n## 自动选中的连续原文\n\n${selected.text}\n\n## 本次输入\n\n- 主标题：${title}\n- 第二页标题：${pageTwoTitle || "无"}\n- 纸张材质：${requestedPaper || "按题材自动选择"}\n- 正文长度：${selected.length} 字\n- 原文句子范围：第 ${selected.start + 1} 至第 ${selected.end + 1} 句\n- 画布：1920×1080，30fps\n`,
  );
  write(
    path.join(experimentRoot, "素材需求清单.md"),
    `# 素材需求清单\n\n| 编号 | 素材 | 来源 | 本次处理 | 状态 |\n|---|---|---|---|---|\n| IMG-AUTO | 既有纸张纹理 | 从唯一母工程自动复制 | 由受控图片插槽按题材选择，不重新生成、不重新定位 | 已就绪 |\n| FONT-01 | Nani 手写字体 | 从唯一母工程自动复制 | 不修改 | 已就绪 |\n| FONT-02 | Geom 辅助字体 | 从唯一母工程自动复制 | 不修改 | 已就绪 |\n| DEP-01 | GSAP 3.14.2 | 从唯一母工程自动复制 | 不修改 | 已就绪 |\n\n本实验不新增图片、音频、箭头或装饰组件。\n`,
  );
  write(
    path.join(materialRoot, "素材说明.md"),
    "# 素材说明\n\n本实验没有新增外部素材。纸张图片、字体和 GSAP 均从唯一母工程随派生代码自动复制；正式成片无音轨。\n",
  );
  write(
    path.join(experimentRoot, "测试分析过程.md"),
    `---\ntitle: ${experimentName}测试分析过程\nstatus: 处理中\nupdated: ${date}\n---\n\n# 测试分析过程\n\n## 自动处理原则\n\n- 保留用户连续原文，不做摘要或改写。\n- 从全部 20 至 100 字连续句子窗口中，优先选择能够形成两页、语义完整、含比较或结论、接近 84 字的候选。\n- 本次选中第 ${selected.start + 1} 至第 ${selected.end + 1} 句，共 ${selected.length} 字。\n- 只替换输入和本实验输出名，不重写纸张插槽、账簿入场或悬浮组件。\n\n## 待写回结果\n\n检查、渲染和画面复核完成后写回。\n`,
  );
  write(
    path.join(experimentRoot, "验收记录.md"),
    `---\ntitle: ${experimentName}验收记录\nstatus: 处理中\nupdated: ${date}\n---\n\n# 验收记录\n\n本文件会在自动检查与渲染完成后写入机器验收结果，真实画面仍需智能体复核。\n`,
  );

  const currentIndex = fs.readFileSync(indexPath, "utf8").replace(/\s+$/, "");
  fs.writeFileSync(indexPath, `${currentIndex}\n${indexRow}\n`, "utf8");
  } else {
    const failurePath = path.join(experimentRoot, "失败记录.md");
    const historyPath = path.join(experimentRoot, "历史中断记录.md");
    if (fs.existsSync(failurePath) && !fs.existsSync(historyPath)) {
      fs.renameSync(failurePath, historyPath);
    }
  }

  if (!resume) {
    run(
      "npx.cmd",
      ["--yes", "hyperframes@latest", "upgrade", "--project", ".", "--check"],
      projectRoot,
    );
  }
  run("npm.cmd", ["run", "check"], projectRoot);

  const variables = JSON.parse(
    fs.readFileSync(path.join(projectRoot, "variables.generated.json"), "utf8"),
  );
  const snapshotTimes = [
    0.45,
    0.9,
    2.4,
    Math.max(0, variables.flipAt - 0.1),
    variables.flipAt + 0.3,
    variables.secondStart + 0.05,
    Math.max(0, variables.durationSeconds - 0.9),
  ]
    .map((value) => Number(value.toFixed(3)))
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(",");

  run("npm.cmd", ["run", "prepare:input"], projectRoot);
  run("npm.cmd", ["run", "check:template"], projectRoot);
  run(
    "npx.cmd",
    ["--yes", "hyperframes@0.7.71", "snapshot", "--at", snapshotTimes],
    projectRoot,
  );
  run("npm.cmd", ["run", "render:user"], projectRoot);

  const probeJson = run(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", innerOutput],
    projectRoot,
    { capture: true },
  );
  const probe = JSON.parse(probeJson);
  const video = probe.streams.find((stream) => stream.codec_type === "video");
  const audioCount = probe.streams.filter((stream) => stream.codec_type === "audio").length;
  if (!video) throw new Error("最终 MP4 没有视频流。");
  if (
    video.codec_name !== "h264" ||
    video.width !== 1920 ||
    video.height !== 1080 ||
    video.r_frame_rate !== "30/1" ||
    audioCount !== 0
  ) {
    throw new Error("最终 MP4 的编码、尺寸、帧率或音轨不符合固定规格。");
  }

  fs.copyFileSync(innerOutput, finalOutput);
  const innerHash = hashFile(innerOutput);
  const finalHash = hashFile(finalOutput);
  if (innerHash !== finalHash) throw new Error("内外两份成片哈希不一致。");

  const framePlan = [
    ["成片帧_入场中_0.45s.png", 0.45],
    ["成片帧_到达目标_0.9s.png", 0.9],
    ["成片帧_悬浮阶段_2.4s.png", 2.4],
    ["成片帧_翻页前.png", Math.max(0, variables.flipAt - 0.1)],
    ["成片帧_翻页展开.png", variables.flipAt + 0.3],
    ["成片帧_第二页开始.png", variables.secondStart + 0.05],
    ["成片帧_最终.png", Math.max(0, variables.durationSeconds - 0.9)],
  ];
  for (const [fileName, time] of framePlan) {
    run(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-ss",
        time.toFixed(3),
        "-i",
        innerOutput,
        "-frames:v",
        "1",
        path.join(checkFramesRoot, fileName),
      ],
      projectRoot,
    );
  }

  const contactSheet = path.join(projectRoot, "snapshots", "contact-sheet.jpg");
  if (fs.existsSync(contactSheet)) {
    fs.copyFileSync(contactSheet, path.join(checkFramesRoot, "关键阶段接触表_网页渲染.jpg"));
  }

  const componentNames = [
    "notebook-paper-slot.js",
    "notebook-motion-template.js",
  ];
  const componentResults = componentNames.map((fileName) => {
    const masterHash = hashFile(path.join(masterProject, "components", fileName));
    const experimentHash = hashFile(path.join(projectRoot, "components", fileName));
    return { fileName, masterHash, experimentHash, same: masterHash === experimentHash };
  });
  if (componentResults.some((item) => !item.same)) {
    throw new Error("实验组件与母工程组件不一致。");
  }

  const duration = Number(probe.format.duration).toFixed(2);
  const secondPageChars = selected.length - variables.flipIndex;
  write(
    path.join(checkFramesRoot, "检查帧说明.md"),
    `# 检查帧说明\n\n- 0.45 秒：账簿入场过程。\n- 0.90 秒：账簿到达固定目标。\n- 2.40 秒：有限悬浮阶段。\n- ${Math.max(0, variables.flipAt - 0.1).toFixed(2)} 秒：翻页前。\n- ${(variables.flipAt + 0.3).toFixed(2)} 秒：翻页展开。\n- ${(variables.secondStart + 0.05).toFixed(2)} 秒：第二页开始。\n- ${Math.max(0, variables.durationSeconds - 0.9).toFixed(2)} 秒：最终文字接近完整。\n\n这些图片直接从最终 MP4 抽取；\`关键阶段接触表_网页渲染.jpg\` 来自 HyperFrames 同变量快照。\n`,
  );
  write(
    path.join(experimentRoot, "测试分析过程.md"),
    `---\ntitle: ${experimentName}测试分析过程\nstatus: 待画面复核\nupdated: ${date}\n---\n\n# 测试分析过程\n\n## 自动处理原则\n\n- 保留用户连续原文，不做摘要或改写。\n- 从全部 20 至 100 字连续句子窗口中，优先选择能够形成两页、语义完整、含比较或结论、接近 84 字的候选。\n- 本次选中第 ${selected.start + 1} 至第 ${selected.end + 1} 句，共 ${selected.length} 字。\n- 只替换输入和本实验输出名，不重写纸张插槽、账簿入场或悬浮组件。\n\n## 机器检查结果\n\n- 最新版探测已在渲染前执行。\n- 模板保障与 HyperFrames 工程检查通过。\n- 自动纸张：\`${variables.paperTexture}\`。\n- 第 ${variables.flipIndex} 字后翻页，第二页 ${secondPageChars} 字；翻页开始 ${variables.flipAt.toFixed(2)} 秒，第二页开始 ${variables.secondStart.toFixed(2)} 秒，总时长 ${variables.durationSeconds.toFixed(2)} 秒。\n- 成片：H.264，1920×1080，30fps，${duration} 秒，无音轨。\n- 内外成片 SHA-256 一致：\`${innerHash}\`。\n- 两个实验组件与母工程组件逐文件 SHA-256 一致。\n\n## 待完成\n\n智能体查看最终 MP4 抽帧后，写回画面可读性、纸纹、入场、悬浮和翻页判断。\n`,
  );
  write(
    path.join(experimentRoot, "验收记录.md"),
    `---\ntitle: ${experimentName}验收记录\nstatus: 待画面复核\nupdated: ${date}\n---\n\n# 验收记录\n\n## 验收对象\n\n- 最终 MP4：\`渲染结果/${outputFileName}\`\n- 对应代码：\`复现代码/HyperFrames/\`\n- 检查帧：\`复现代码/检查帧/\`\n\n## 已完成机器检查\n\n| 检查项 | 结果 |\n|---|---|\n| 原文选段 | 第 ${selected.start + 1} 至第 ${selected.end + 1} 句，${selected.length} 字，连续原文 |\n| 模板组件 | 接入检查通过；实验与母工程两个组件逐文件哈希一致 |\n| 工程检查 | HyperFrames 检查命令通过 |\n| 分页与时长 | 第 ${variables.flipIndex} 字后翻页，第二页 ${secondPageChars} 字，总时长 ${variables.durationSeconds.toFixed(2)} 秒 |\n| 纸张材质 | \`${variables.paperTexture}\` |\n| 媒体流 | H.264、1920×1080、30fps、无音轨 |\n| 内外成片 | SHA-256 一致：\`${innerHash}\` |\n\n## 待画面复核\n\n核对纸纹、账簿入场位置、有限悬浮、翻页层级与最终文字可读性后，再改为“已通过”。\n`,
  );
  updateIndexResult("机器检查通过，待画面复核");

  console.log("\n自动生产完成，等待真实画面复核：");
  console.log(`实验：${experimentRoot}`);
  console.log(`成片：${finalOutput}`);
  console.log(`检查帧：${checkFramesRoot}`);
  console.log(`SHA-256：${innerHash}`);
} catch (error) {
  write(
    path.join(experimentRoot, "失败记录.md"),
    `# 失败记录\n\n- 时间：${new Date().toISOString()}\n- 原因：${error instanceof Error ? error.message : String(error)}\n\n母工程、参考视频和参考帧未被替换。\n`,
  );
  if (fs.existsSync(indexPath)) updateIndexResult("失败，保留记录待重试");
  console.error(error);
  process.exit(1);
}
