import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const skillDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const masterDir = path.join(skillDir, "复现代码", "HyperFrames");
const experimentsDir = path.join(skillDir, "实验文件夹");
const npxCommand = process.platform === "win32" ? "npx.cmd" : "npx";
const ffprobeCommand = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
const fixedDuration = 11.6;
const placements = new Set(["center", "left", "right", "up", "down"]);
const cameraMoves = new Set(["none", "left", "right", "up", "down"]);
const tones = new Set(["crimson", "emerald", "charcoal", "ivory", "amber"]);
const protectedFiles = [
  "index.html",
  "styles.css",
  "components/relation-stage.js",
  "scripts/embed-component.mjs",
  "scripts/check-template-reuse.mjs",
  "package.json",
  "frame.md",
];

const fail = (message) => {
  console.error(`错误：${message}`);
  process.exit(1);
};

const parseArgs = (argv) => {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) fail(`无法识别参数：${token}`);
    const key = token.slice(2);
    if (["plan-only", "render", "approved"].includes(key)) {
      args[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) fail(`参数 --${key} 缺少值。`);
    args[key] = value;
    index += 1;
  }
  return args;
};

const args = parseArgs(process.argv.slice(2));
if (args.render && !args.approved) {
  fail("正式渲染必须同时提供 --approved，且此前已经取得用户明确预览批准。");
}
if (args.approved && !args.render) {
  fail("--approved 只能与 --render 一起使用。");
}
if (args.resume && args.relations) {
  fail("恢复实验时使用实验内已锁定的关系参数，不能再传 --relations。");
}
if (args["plan-only"] && args.resume) {
  fail("--plan-only 不能与 --resume 同时使用。");
}
if (!args.resume && !args.relations) {
  fail("新实验必须提供 --relations <JSON 文件>。");
}

const readJson = (filePath) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    fail(`无法读取 JSON：${filePath}\n${error.message}`);
  }
};

const normalizeHexColor = (value) =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const numberInRange = (value, min, max) =>
  Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max;

const validateGraph = (graph) => {
  const errors = [];
  const push = (condition, message) => {
    if (!condition) errors.push(message);
  };

  push(graph && typeof graph === "object", "参数根节点必须是对象。");
  if (!graph || typeof graph !== "object") return errors;
  push(
    Number(graph.duration) === fixedDuration,
    `duration 必须固定为 ${fixedDuration}。`,
  );
  push(
    typeof graph.title === "string" && graph.title.trim().length > 0,
    "title 不能为空。",
  );
  push(
    Array.isArray(graph.nodes) && graph.nodes.length >= 2 && graph.nodes.length <= 8,
    "nodes 必须包含 2 至 8 个名词。",
  );
  push(Array.isArray(graph.relations), "relations 必须是数组。");
  if (!Array.isArray(graph.nodes) || !Array.isArray(graph.relations)) return errors;

  const ids = new Set();
  graph.nodes.forEach((node, index) => {
    const prefix = `nodes[${index}]`;
    push(
      typeof node.id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(node.id),
      `${prefix}.id 只能使用小写字母、数字和连字符。`,
    );
    push(!ids.has(node.id), `${prefix}.id 重复：${node.id}`);
    ids.add(node.id);
    push(
      typeof node.label === "string" && node.label.trim().length > 0,
      `${prefix}.label 不能为空。`,
    );
    push(numberInRange(node.weight, 0.2, 1), `${prefix}.weight 必须在 0.2 至 1。`);
    push(
      numberInRange(node.revealAt, 0, fixedDuration - 0.8),
      `${prefix}.revealAt 必须在 0 至 ${fixedDuration - 0.8}。`,
    );
    push(tones.has(node.tone), `${prefix}.tone 不受支持。`);
  });

  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const topNodes = graph.nodes.filter((node) => !node.containedBy);
  const childNodes = graph.nodes.filter((node) => node.containedBy);
  push(topNodes.length >= 2 && topNodes.length <= 4, "顶层并列窗口必须为 2 至 4 个。");

  const usedPlacements = new Set();
  topNodes.forEach((node) => {
    push(placements.has(node.placement), `顶层名词 ${node.id} 的 placement 不受支持。`);
    push(
      !usedPlacements.has(node.placement),
      `顶层窗口位置重复：${node.placement}`,
    );
    usedPlacements.add(node.placement);
    push(
      cameraMoves.has(node.cameraMove),
      `顶层名词 ${node.id} 的 cameraMove 不受支持。`,
    );
  });
  push(
    topNodes.filter((node) => node.placement === "center").length === 1,
    "顶层窗口必须且只能有一个 center。",
  );

  topNodes
    .slice()
    .sort((a, b) => Number(a.revealAt) - Number(b.revealAt))
    .forEach((node, index) => {
      if (index > 0) {
        push(
          node.cameraMove !== "none",
          `新增并列名词 ${node.id} 必须切换视角，cameraMove 不能为 none。`,
        );
      }
    });

  const childrenByParent = new Map();
  childNodes.forEach((node) => {
    const parent = byId.get(node.containedBy);
    push(parent, `子名词 ${node.id} 的 containedBy 不存在。`);
    push(
      parent && !parent.containedBy,
      `子名词 ${node.id} 只能被顶层名词包含，暂不支持两层以上嵌套。`,
    );
    push(
      node.placement === undefined && node.cameraMove === undefined,
      `被包含名词 ${node.id} 不得填写 placement 或 cameraMove。`,
    );
    push(
      parent && Number(node.weight) < Number(parent.weight),
      `子名词 ${node.id} 的 weight 必须小于父名词。`,
    );
    const count = (childrenByParent.get(node.containedBy) || 0) + 1;
    childrenByParent.set(node.containedBy, count);
    push(count <= 3, `父名词 ${node.containedBy} 最多包含 3 个子名词。`);
  });

  const relationIds = new Set();
  graph.relations.forEach((relation, index) => {
    const prefix = `relations[${index}]`;
    push(
      typeof relation.id === "string" &&
        /^[a-z0-9][a-z0-9-]*$/.test(relation.id),
      `${prefix}.id 格式无效。`,
    );
    push(!relationIds.has(relation.id), `${prefix}.id 重复：${relation.id}`);
    relationIds.add(relation.id);
    push(relation.kind === "parallel", `${prefix}.kind 只能为 parallel。`);
    push(
      topNodes.some((node) => node.id === relation.from) &&
        topNodes.some((node) => node.id === relation.to) &&
        relation.from !== relation.to,
      `${prefix} 必须连接两个不同的顶层名词。`,
    );
    push(
      typeof relation.label === "string" && relation.label.trim().length > 0,
      `${prefix}.label 不能为空。`,
    );
    push(normalizeHexColor(relation.color), `${prefix}.color 必须是六位十六进制颜色。`);
    push(
      numberInRange(relation.revealAt, 0, fixedDuration - 0.5),
      `${prefix}.revealAt 超出范围。`,
    );
  });

  return errors;
};

const hashFile = (filePath) =>
  crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
const protectedHashes = (projectDir) =>
  Object.fromEntries(
    protectedFiles.map((relativePath) => [
      relativePath,
      hashFile(path.join(projectDir, relativePath)),
    ]),
  );

const quoteForCmd = (value) => {
  const text = String(value);
  return /[\s&|<>^()"]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const run = (command, commandArgs, cwd) => {
  console.log(`\n运行：${[command, ...commandArgs].join(" ")}`);
  const useCmdWrapper =
    process.platform === "win32" && command.toLowerCase().endsWith(".cmd");
  const executable = useCmdWrapper ? process.env.ComSpec || "cmd.exe" : command;
  const executableArgs = useCmdWrapper
    ? ["/d", "/s", "/c", [command, ...commandArgs.map(quoteForCmd)].join(" ")]
    : commandArgs;
  const result = spawnSync(executable, executableArgs, {
    cwd,
    encoding: "utf8",
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) fail(`命令失败，退出码 ${result.status}。`);
};

const safeTopic = (value) => {
  const cleaned = String(value || "多名词关系")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, "")
    .slice(0, 20);
  return cleaned || "多名词关系";
};

const nextExperimentName = (topic) => {
  fs.mkdirSync(experimentsDir, { recursive: true });
  const maxNumber = fs
    .readdirSync(experimentsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.endsWith(".creating"))
    .map((entry) => /^实验(\d+)_/.exec(entry.name))
    .filter(Boolean)
    .reduce((max, match) => Math.max(max, Number(match[1])), 0);
  return `实验${String(maxNumber + 1).padStart(2, "0")}_${safeTopic(topic)}`;
};

const writeGeneratedGraph = (projectDir, graph) => {
  const target = path.join(projectDir, "assets", "data", "relations.generated.js");
  fs.writeFileSync(
    target,
    `window.RELATION_GRAPH = ${JSON.stringify(graph, null, 2)};\n`,
    "utf8",
  );
};

const buildMotionAssertions = (graph) => {
  const sortedNodes = graph.nodes
    .slice()
    .sort((a, b) => Number(a.revealAt) - Number(b.revealAt));
  const assertions = sortedNodes.map((node) => ({
    kind: "appearsBy",
    selector: `#node-${node.id}`,
    bySec: Math.min(fixedDuration - 0.1, Number(node.revealAt) + 0.9),
  }));
  for (let index = 0; index < sortedNodes.length - 1; index += 1) {
    assertions.push({
      kind: "before",
      a: `#node-${sortedNodes[index].id}`,
      b: `#node-${sortedNodes[index + 1].id}`,
    });
  }
  graph.nodes
    .filter((node) => !node.containedBy)
    .forEach((node) =>
      assertions.push({ kind: "staysInFrame", selector: `#node-${node.id}` }),
    );
  assertions.push({
    kind: "keepsMoving",
    withinSelector: "#relation-scene",
    maxStaticSec: 2,
  });
  return { assertions };
};

const copyMaster = (targetProjectDir) => {
  fs.cpSync(masterDir, targetProjectDir, {
    recursive: true,
    errorOnExist: true,
    filter: (sourcePath) => {
      const relative = path.relative(masterDir, sourcePath);
      return !(
        relative === "snapshots" ||
        relative.startsWith(`snapshots${path.sep}`) ||
        relative === "renders" ||
        relative.startsWith(`renders${path.sep}`) ||
        relative === "outputs" ||
        relative.startsWith(`outputs${path.sep}`) ||
        relative === "node_modules" ||
        relative.startsWith(`node_modules${path.sep}`) ||
        relative === ".hyperframes" ||
        relative.startsWith(`.hyperframes${path.sep}`)
      );
    },
  });
};

const verifyProtectedFiles = (baseline, projectDir) => {
  const current = protectedHashes(projectDir);
  const changed = protectedFiles.filter((file) => baseline[file] !== current[file]);
  if (changed.length > 0) {
    fail(`普通换稿改动了锁定母版文件：${changed.join("、")}`);
  }
};

const verifySnapshots = (projectDir) => {
  const snapshotsDir = path.join(projectDir, "snapshots");
  const snapshots = fs.existsSync(snapshotsDir)
    ? fs
        .readdirSync(snapshotsDir)
        .filter((name) => /^frame-\d+-at-.+\.png$/i.test(name))
    : [];
  if (snapshots.length < 3) {
    fail("阶段抽帧未实际落盘，不能写入通过记录。");
  }
};

const snapshotTimes = (graph) => {
  const times = [
    0.35,
    ...graph.nodes.map((node) =>
      Math.min(fixedDuration - 0.3, Number(node.revealAt) + 0.8),
    ),
    fixedDuration - 0.8,
  ];
  return [...new Set(times.map((time) => Number(time.toFixed(2))))]
    .sort((a, b) => a - b)
    .slice(0, 8)
    .join(",");
};

const writeAcceptanceRecord = (experimentDir, graph, renderedFile = "") => {
  const topCount = graph.nodes.filter((node) => !node.containedBy).length;
  const childCount = graph.nodes.length - topCount;
  const lines = [
    "# 验收记录",
    "",
    `- 参数校验：通过（${topCount} 个顶层窗口，${childCount} 个被包含窗口）`,
    "- 母版保护检查：通过",
    "- HyperFrames 运行时、布局、运动与对比度检查：通过",
    "- 阶段抽帧：已生成到 `复现代码/HyperFrames/snapshots/`",
    renderedFile
      ? `- 最终 MP4：\`${path.relative(experimentDir, renderedFile)}\``
      : "- 最终 MP4：尚未渲染，等待用户确认 Studio 最终预览",
    "",
  ];
  fs.writeFileSync(path.join(experimentDir, "验收记录.md"), lines.join("\n"), "utf8");
};

const writeExperimentScaffold = (experimentDir, graph) => {
  fs.mkdirSync(path.join(experimentDir, "素材"), { recursive: true });
  const writeIfMissing = (fileName, lines) => {
    const target = path.join(experimentDir, fileName);
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, lines.join("\n"), "utf8");
    }
  };
  const topNodes = graph.nodes.filter((node) => !node.containedBy);
  const containedNodes = graph.nodes.filter((node) => node.containedBy);
  const testBrief = [
    "# 测试题目",
    "",
    `- 题目：${graph.title}`,
    `- 时长：${fixedDuration} 秒`,
    `- 顶层并列名词：${topNodes.map((node) => node.label).join("、")}`,
    `- 被包含名词：${containedNodes
      .map(
        (node) =>
          `${node.label}（被 ${
            graph.nodes.find((candidate) => candidate.id === node.containedBy)?.label
          } 包含）`,
      )
      .join("、")}`,
    `- 并列关系：${graph.relations
      .map(
        (relation) =>
          `${graph.nodes.find((node) => node.id === relation.from)?.label}—${
            relation.label
          }—${graph.nodes.find((node) => node.id === relation.to)?.label}`,
      )
      .join("；")}`,
    "",
    "完整受控参数见 `关系参数.json`。",
    "",
  ];
  const processRecord = [
    "# 测试分析过程",
    "",
    "1. 依据口播证据确认包含、并列和相对体量，关系语义不由动画模板自行猜测。",
    "2. 包含关系映射为父窗口完整包住子窗口；并列关系映射为窗口外的流动分节虚线。",
    "3. 按当前可见对象的整体包围范围实时居中；新增顶层并列名词前先切到更宽视野，再让新窗口入场。",
    "4. 运行母版保护检查、HyperFrames 检查和阶段抽帧；用户确认 Studio 预览后才允许正式渲染。",
    "",
  ];
  const assetList = [
    "# 素材需求清单",
    "",
    "- 名词与关系：来自本实验 `关系参数.json`。",
    "- 字体：母工程内本地 Noto Sans SC 与 Noto Serif SC。",
    "- 背景：母工程内低透明度环境视频；只作空间纹理。",
    "- 图片主体：不需要。",
    "- 配音、音乐与音效：不需要；本技能锁定输出无声成片。",
    "- 外部参考视频：只用于维护阶段观察，不进入正式渲染。",
    "",
  ];
  writeIfMissing("测试题目.md", testBrief);
  writeIfMissing("测试分析过程.md", processRecord);
  writeIfMissing("素材需求清单.md", assetList);
};

const probeRenderedFile = (filePath) => {
  const result = spawnSync(
    ffprobeCommand,
    [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,width,height,r_frame_rate:format=duration",
      "-of",
      "json",
      filePath,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (result.error || result.status !== 0) fail("最终 MP4 探测失败。");
  const probe = JSON.parse(result.stdout);
  const video = probe.streams?.find((stream) => stream.codec_type === "video");
  const duration = Number(probe.format?.duration);
  if (
    video?.width !== 1920 ||
    video?.height !== 1080 ||
    video?.r_frame_rate !== "30/1" ||
    Math.abs(duration - fixedDuration) > 0.2
  ) {
    fail(`最终 MP4 规格不符：${JSON.stringify(probe)}`);
  }
};

const validateOrFail = (graph) => {
  const errors = validateGraph(graph);
  if (errors.length > 0) {
    console.error("关系参数校验失败：");
    errors.forEach((error) => console.error(`- ${error}`));
    process.exit(1);
  }
};

if (args.resume) {
  if (
    path.basename(args.resume) !== args.resume ||
    args.resume.includes("..") ||
    !/^实验\d+_/.test(args.resume)
  ) {
    fail("--resume 只能填写实验文件夹内的单个实验名称。");
  }
  const experimentDir = path.join(experimentsDir, args.resume);
  const projectDir = path.join(experimentDir, "复现代码", "HyperFrames");
  const graphPath = path.join(experimentDir, "关系参数.json");
  if (!fs.existsSync(projectDir) || !fs.existsSync(graphPath)) {
    fail(`找不到可恢复实验：${args.resume}`);
  }
  const graph = readJson(graphPath);
  validateOrFail(graph);
  writeExperimentScaffold(experimentDir, graph);
  const baseline = protectedHashes(masterDir);
  verifyProtectedFiles(baseline, projectDir);
  run(process.execPath, ["scripts/check-template-reuse.mjs"], projectDir);
  run(
    npxCommand,
    [
      "--yes",
      "hyperframes@0.7.82",
      "check",
      "--snapshots",
      "--at",
      snapshotTimes(graph),
    ],
    projectDir,
  );
  verifyProtectedFiles(baseline, projectDir);
  verifySnapshots(projectDir);
  if (!args.render) {
    writeAcceptanceRecord(experimentDir, graph);
    console.log(`\n检查完成：${experimentDir}`);
    process.exit(0);
  }

  const outputDir = path.join(experimentDir, "渲染结果");
  fs.mkdirSync(outputDir, { recursive: true });
  const outputFile = path.join(outputDir, `${safeTopic(graph.title)}_无声.mp4`);
  run(
    npxCommand,
    [
      "--yes",
      "hyperframes@0.7.82",
      "render",
      "--quality",
      "high",
      "--output",
      outputFile,
    ],
    projectDir,
  );
  probeRenderedFile(outputFile);
  writeAcceptanceRecord(experimentDir, graph, outputFile);
  console.log(`\n渲染完成：${outputFile}`);
  process.exit(0);
}

const relationFile = path.resolve(args.relations);
if (!fs.existsSync(relationFile)) fail(`找不到关系参数：${relationFile}`);
const graph = readJson(relationFile);
validateOrFail(graph);

if (args["plan-only"]) {
  console.log(
    JSON.stringify(
      {
        valid: true,
        title: graph.title,
        duration: fixedDuration,
        topLevelNodes: graph.nodes.filter((node) => !node.containedBy).map((node) => ({
          id: node.id,
          placement: node.placement,
          cameraMove: node.cameraMove,
        })),
        containedNodes: graph.nodes
          .filter((node) => node.containedBy)
          .map((node) => ({ id: node.id, containedBy: node.containedBy })),
        parallelRelations: graph.relations.map((relation) => ({
          from: relation.from,
          to: relation.to,
          label: relation.label,
        })),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const experimentName = nextExperimentName(args.topic || graph.title);
const finalExperimentDir = path.join(experimentsDir, experimentName);
const creatingDir = `${finalExperimentDir}.creating`;
if (fs.existsSync(finalExperimentDir)) {
  fail(`实验目标已存在：${experimentName}`);
}

const projectDir = path.join(creatingDir, "复现代码", "HyperFrames");
const baseline = protectedHashes(masterDir);
if (fs.existsSync(creatingDir)) {
  const partialGraphPath = path.join(creatingDir, "关系参数.json");
  if (
    !fs.existsSync(projectDir) ||
    !fs.existsSync(partialGraphPath) ||
    JSON.stringify(readJson(partialGraphPath)) !== JSON.stringify(graph)
  ) {
    fail(`发现不匹配的临时实验，请人工检查：${creatingDir}`);
  }
  console.log(`继续上次未完成的临时实验：${creatingDir}`);
} else {
  fs.mkdirSync(path.join(creatingDir, "复现代码"), { recursive: true });
  copyMaster(projectDir);
  writeGeneratedGraph(projectDir, graph);
  fs.writeFileSync(
    path.join(projectDir, "index.motion.json"),
    `${JSON.stringify(buildMotionAssertions(graph), null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(creatingDir, "关系参数.json"),
    `${JSON.stringify(graph, null, 2)}\n`,
    "utf8",
  );
  if (args.background) {
    const background = path.resolve(args.background);
    if (!fs.existsSync(background)) fail(`找不到背景视频：${background}`);
    fs.copyFileSync(
      background,
      path.join(projectDir, "assets", "media", "ambient-background.mp4"),
    );
  }
}

writeExperimentScaffold(creatingDir, graph);
verifyProtectedFiles(baseline, projectDir);
run(process.execPath, ["scripts/check-template-reuse.mjs"], projectDir);
run(
  npxCommand,
  [
    "--yes",
    "hyperframes@0.7.82",
    "check",
    "--snapshots",
    "--at",
    snapshotTimes(graph),
  ],
  projectDir,
);
verifyProtectedFiles(baseline, projectDir);
verifySnapshots(projectDir);
writeAcceptanceRecord(creatingDir, graph);
fs.renameSync(creatingDir, finalExperimentDir);

console.log(`\n实验已建立：${finalExperimentDir}`);
console.log(
  `预览命令：cd "${path.join(finalExperimentDir, "复现代码", "HyperFrames")}"; npm.cmd run dev`,
);
console.log(
  `用户确认后渲染：node scripts/produce-noun-containment-experiment.mjs --resume "${experimentName}" --render --approved`,
);
