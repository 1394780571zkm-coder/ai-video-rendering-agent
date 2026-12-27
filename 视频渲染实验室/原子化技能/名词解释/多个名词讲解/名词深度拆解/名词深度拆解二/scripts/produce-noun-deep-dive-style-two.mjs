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

// 对外输入只使用画面位置槽位，不把母案例的“用户/平台/骑手/餐厅”
// 当成业务语义。runtimeId 与文件名只是现有母工程的内部兼容键。
const slotContract = Object.freeze({
  left: {
    runtimeId: "user",
    iconFile: "user.png",
    iconParamPath: "assets/icons/transparent/user.png",
    aliases: ["left", "upper-left", "user"],
  },
  focus: {
    runtimeId: "platform",
    iconFile: "platform.png",
    iconParamPath: "assets/icons/transparent/platform.png",
    aliases: ["focus", "lower-focus", "center", "platform"],
  },
  right: {
    runtimeId: "rider",
    iconFile: "rider.png",
    iconParamPath: "assets/icons/transparent/rider.png",
    aliases: ["right", "upper-right", "rider"],
  },
  support: {
    runtimeId: "restaurant",
    iconFile: "restaurant.png",
    iconParamPath: "assets/icons/transparent/restaurant.png",
    aliases: ["support", "supporting", "restaurant"],
  },
  disruption: {
    runtimeId: "aiDelivery",
    iconFile: "ai-delivery.png",
    iconParamPath: "assets/icons/transparent/ai-delivery.png",
    aliases: ["disruption", "change", "ai-delivery", "aiDelivery"],
  },
});
const coreSlotOrder = ["left", "focus", "right"];
const requiredIconNames = Object.values(slotContract).map(
  ({ iconFile }) => iconFile,
);
const requiredGreenScreenStages = [
  { stage: "未抠图", suffix: "_未抠图_绿幕.png" },
  { stage: "已抠图", suffix: "_已抠图_绿幕.png" },
];
const iconParamPaths = Object.fromEntries(
  Object.entries(slotContract).map(([slot, definition]) => [
    slot,
    definition.iconParamPath,
  ]),
);
const requiredLocal3DDependencyPaths = [
  "assets/vendor/three/three.core.min.js",
  "assets/vendor/three/three.module.min.js",
  "assets/vendor/three/addons/renderers/CSS3DRenderer.js",
  "scripts/scene-3d.js",
];
const fixedFramePlan = [
  ["01_首组核心关系_2.3s.png", 2.3],
  ["02_三节点模型完成_5.8s.png", 5.8],
  ["03_保护罩描边_7.3s.png", 7.3],
  ["04_保护罩三维倾斜_8.2s.png", 8.2],
  ["05_三个要点总标题_10.2s.png", 10.2],
  ["06_前提一运镜_12.5s.png", 12.5],
  ["07_前提二运镜_16.8s.png", 16.8],
  ["08_前提三运镜_21.2s.png", 21.2],
  ["09_扰动节点进入_26.5s.png", 26.5],
  ["10_扰动改变三个前提_31.0s.png", 31.0],
  ["11_旧模型散开_32.8s.png", 32.8],
  ["12_最终关系转型_37.0s.png", 37.0],
];
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let activeContext = null;
let runEnvironment = process.env;

const usage =
  "用法：node scripts/produce-noun-deep-dive-style-two.mjs --input <结构化JSON> --narration-file <口播TXT> --icons-dir <AI位图图标目录> --topic <实验主题> [--plan-only] [--resume]";

const fail = (message) => {
  throw new Error(message);
};

const parseArguments = (argv) => {
  const valueFlags = new Set([
    "--input",
    "--narration-file",
    "--icons-dir",
    "--topic",
  ]);
  const booleanFlags = new Set(["--plan-only", "--resume", "--help"]);
  const parsed = {
    input: "",
    narrationFile: "",
    iconsDir: "",
    topic: "",
    planOnly: false,
    resume: false,
    help: false,
  };
  const seen = new Set();
  const keys = {
    "--input": "input",
    "--narration-file": "narrationFile",
    "--icons-dir": "iconsDir",
    "--topic": "topic",
    "--plan-only": "planOnly",
    "--resume": "resume",
    "--help": "help",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!valueFlags.has(argument) && !booleanFlags.has(argument)) {
      fail(`不支持的参数：${argument}。\n${usage}`);
    }
    if (seen.has(argument)) fail(`参数不能重复：${argument}。`);
    seen.add(argument);
    if (booleanFlags.has(argument)) {
      parsed[keys[argument]] = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      fail(`参数 ${argument} 缺少值。\n${usage}`);
    }
    parsed[keys[argument]] = value;
    index += 1;
  }
  return parsed;
};

const ensureFile = (candidate, label) => {
  const resolved = path.resolve(candidate);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    fail(`找不到${label}：${resolved}`);
  }
  return fs.realpathSync(resolved);
};

const ensureDirectory = (candidate, label) => {
  const resolved = path.resolve(candidate);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    fail(`找不到${label}：${resolved}`);
  }
  return fs.realpathSync(resolved);
};

const readJson = (filePath, label) => {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/u, ""));
  } catch (error) {
    fail(`${label}不是有效的 UTF-8 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
};

const write = (filePath, content) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, String(content).replace(/\r?\n/g, "\n"), "utf8");
};

const append = (filePath, content) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.appendFileSync(filePath, String(content).replace(/\r?\n/g, "\n"), "utf8");
};

const hashFile = (filePath) =>
  crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();

const inspectLocal3DDependencies = (projectRoot, projectLabel) =>
  requiredLocal3DDependencyPaths.map((relativePath) => {
    const filePath = path.join(projectRoot, relativePath);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      fail(`${projectLabel}缺少本地 3D 依赖：${relativePath}`);
    }
    return {
      relativePath,
      size: fs.statSync(filePath).size,
      sha256: hashFile(filePath),
    };
  });

const verifyCopiedLocal3DDependencies = (projectRoot) => {
  const masterDependencies = inspectLocal3DDependencies(
    masterProject,
    "唯一母工程",
  );
  const copiedDependencies = inspectLocal3DDependencies(
    projectRoot,
    "派生工程",
  );
  return copiedDependencies.map((dependency, index) => {
    const masterDependency = masterDependencies[index];
    if (dependency.sha256 !== masterDependency.sha256) {
      fail(
        `派生工程的本地 3D 依赖与唯一母工程不一致：${dependency.relativePath}`,
      );
    }
    return {
      ...dependency,
      masterSha256: masterDependency.sha256,
      copiedAndVerified: true,
    };
  });
};

const sameFileContent = (left, right) =>
  fs.existsSync(left) &&
  fs.existsSync(right) &&
  fs.statSync(left).size === fs.statSync(right).size &&
  hashFile(left) === hashFile(right);

const sanitizeTopic = (value) =>
  String(value || "")
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/gu, "_")
    .replace(/\s+/gu, "_")
    .replace(/_+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 32);

const characterCount = (value) => [...String(value)].length;

const shortText = (
  value,
  label,
  { minimum = 1, maximum, optional = false } = {},
) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    if (optional) return "";
    fail(`${label}不能为空。`);
  }
  if (typeof value !== "string") fail(`${label}必须是字符串。`);
  const normalized = value.trim();
  if (/[\r\n]/u.test(normalized)) fail(`${label}只能是一行短文本。`);
  const length = characterCount(normalized);
  if (length < minimum || length > maximum) {
    fail(`${label}长度必须为 ${minimum} 至 ${maximum} 个字符，当前为 ${length} 个字符。`);
  }
  return normalized;
};

const ensurePlainObject = (value, label) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(`${label}必须是 JSON 对象。`);
  }
  return value;
};

const rejectAudioRequestFields = (value, pointer = "结构化输入") => {
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      rejectAudioRequestFields(item, `${pointer}[${index}]`),
    );
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (
      /(?:audio|voiceover|voice|speech|tts|bgm|music|sound|sfx|音频|音轨|配音|旁白|背景音乐|音效)/iu.test(
        key,
      )
    ) {
      fail(
        `${pointer}.${key} 是声音字段；“名词深度拆解二”固定输出零音频流，文字稿不得生成配音，也不得加入背景音乐或音效。`,
      );
    }
    rejectAudioRequestFields(child, `${pointer}.${key}`);
  }
};

const ensureExactArray = (value, label, count) => {
  if (!Array.isArray(value) || value.length !== count) {
    fail(`${label}必须恰好包含 ${count} 项。`);
  }
  return value;
};

const validateGenericShortStrings = (value, pointer = "输入") => {
  if (typeof value === "string") {
    if (/[\r\n]/u.test(value)) fail(`${pointer}只能是一行短文本。`);
    if (characterCount(value.trim()) > 48) {
      fail(`${pointer}超过 48 个字符，不属于受控短文本。长口播只能放在 --narration-file。`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateGenericShortStrings(item, `${pointer}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      validateGenericShortStrings(child, `${pointer}.${key}`);
    }
  }
};

const resolveSlotDefinition = (rawSlot, label, allowedSlots) => {
  const slotText = shortText(rawSlot, label, { maximum: 24 }).toLowerCase();
  for (const slot of allowedSlots) {
    const definition = slotContract[slot];
    if (
      definition.aliases.some(
        (alias) => String(alias).toLowerCase() === slotText,
      )
    ) {
      return { slot, definition };
    }
  }
  fail(
    `${label}“${rawSlot}”不是本模板的画面槽位。核心节点使用 left、focus、right；辅助节点使用 support；扰动节点使用 disruption。user、platform、rider、restaurant、ai-delivery 仅作为母案例兼容别名。`,
  );
};

const validateSlotIcon = (rawIcon, slot, label) => {
  if (rawIcon === undefined) return;
  const icon = shortText(rawIcon, label, { maximum: 48 });
  const expectedIcon = slotContract[slot].iconFile;
  if (path.posix.basename(icon.replace(/\\/gu, "/")) !== expectedIcon) {
    fail(
      `${label} 必须使用画面槽位 ${slot} 的位图文件 ${expectedIcon}。文件名是母工程的内部兼容键，不代表本次名词语义。`,
    );
  }
};

const normalizeStructuredInput = (rawInput, defaultCurrent) => {
  const input = ensurePlainObject(rawInput, "结构化输入");
  rejectAudioRequestFields(input);
  validateGenericShortStrings(input);
  const rawNodes = ensureExactArray(input.coreNodes, "coreNodes", 3);
  const rawRelations = ensureExactArray(input.relations, "relations", 3);
  const rawPremises = ensureExactArray(input.premises, "premises", 3);
  const rawDisruption = ensurePlainObject(input.disruption, "disruption");
  const rawFinal = ensurePlainObject(input.finalTransformation, "finalTransformation");
  if (input.supportingNode !== undefined && input.supportingNodes !== undefined) {
    fail("supportingNode 与 supportingNodes 只能使用一个，不能同时出现。");
  }
  let rawSupportingNode;
  if (input.supportingNode !== undefined) {
    rawSupportingNode = ensurePlainObject(
      input.supportingNode,
      "supportingNode",
    );
  } else if (input.supportingNodes !== undefined) {
    rawSupportingNode = ensureExactArray(
      input.supportingNodes,
      "supportingNodes",
      1,
    )[0];
  } else {
    fail(
      "缺少 supportingNode。必须显式提供一个 slot 为 support 的辅助名词；脚本不会再从母案例回退为“餐厅”。",
    );
  }

  const parsedNodeRows = rawNodes.map((rawNode, index) => {
    const node = ensurePlainObject(rawNode, `coreNodes[${index}]`);
    const rawId = shortText(node.id || node.slot, `coreNodes[${index}].id`, {
      maximum: 24,
    });
    const { slot, definition } = resolveSlotDefinition(
      node.slot || node.presentationSlot || node.id,
      `coreNodes[${index}].slot`,
      coreSlotOrder,
    );
    const label = shortText(
      node.label || node.name || node.title,
      `coreNodes[${index}].label`,
      { minimum: 2, maximum: 8 },
    );
    const role = shortText(
      node.role || node.summary || node.detail,
      `coreNodes[${index}].role`,
      { maximum: 18 },
    );
    const emphasis = shortText(
      node.emphasis,
      `coreNodes[${index}].emphasis`,
      { minimum: 2, maximum: 4, optional: true },
    );
    validateSlotIcon(node.icon, slot, `coreNodes[${index}].icon`);
    return {
      rawId,
      slot,
      runtimeSlot: definition.runtimeId,
      label,
      role,
      emphasis,
    };
  });
  if (new Set(parsedNodeRows.map((item) => item.rawId)).size !== 3) {
    fail("三个 coreNodes 的 id 必须互不重复。");
  }
  if (new Set(parsedNodeRows.map((item) => item.slot)).size !== 3) {
    fail("三个 coreNodes 必须分别占用 left、focus、right，不能重复占用同一个画面槽位。");
  }
  for (const node of parsedNodeRows) {
    if (node.slot !== "focus" && node.emphasis) {
      fail(
        `coreNodes 的 ${node.slot} 槽位不能设置 emphasis；卡后巨字只属于 focus 槽位。`,
      );
    }
  }
  const focusNode = parsedNodeRows.find((node) => node.slot === "focus");
  const topLevelEmphasis = shortText(input.emphasisWord, "emphasisWord", {
    minimum: 2,
    maximum: 4,
    optional: true,
  });
  if (
    topLevelEmphasis &&
    focusNode.emphasis &&
    topLevelEmphasis !== focusNode.emphasis
  ) {
    fail("emphasisWord 必须与 focus 槽位节点的 emphasis 完全一致。");
  }
  const emphasisWord = topLevelEmphasis || focusNode.emphasis;
  if (!emphasisWord) {
    fail(
      "缺少卡后巨字。请提供 2 至 4 个字符的 emphasisWord，或写入 focus 槽位节点的 emphasis。",
    );
  }
  const nodeRows = parsedNodeRows
    .map((node) =>
      node.slot === "focus" ? { ...node, emphasis: emphasisWord } : node,
    )
    .sort(
      (left, right) =>
        coreSlotOrder.indexOf(left.slot) - coreSlotOrder.indexOf(right.slot),
    );

  const endpointMap = new Map();
  for (const row of nodeRows) {
    endpointMap.set(row.rawId, row);
    endpointMap.set(row.slot, row);
    endpointMap.set(row.runtimeSlot, row);
    for (const alias of slotContract[row.slot].aliases) {
      endpointMap.set(alias, row);
    }
    if (!endpointMap.has(row.label)) endpointMap.set(row.label, row);
  }
  const resolveEndpoint = (value, label) => {
    const endpoint = shortText(value, label, { maximum: 24 });
    const mapped = endpointMap.get(endpoint);
    if (!mapped) fail(`${label}“${endpoint}”没有对应的 coreNodes 节点。`);
    return mapped;
  };

  const relationships = rawRelations.map((rawRelation, index) => {
    const relation = ensurePlainObject(rawRelation, `relations[${index}]`);
    const fromNode = resolveEndpoint(
      relation.from,
      `relations[${index}].from`,
    );
    const toNode = resolveEndpoint(relation.to, `relations[${index}].to`);
    if (fromNode.runtimeSlot === toNode.runtimeSlot) {
      fail(`relations[${index}] 的起点和终点不能相同。`);
    }
    return {
      id: `relation-${index + 1}`,
      from: fromNode.runtimeSlot,
      to: toNode.runtimeSlot,
      fromInputId: fromNode.rawId,
      toInputId: toNode.rawId,
      label: shortText(relation.label || relation.text, `relations[${index}].label`, {
        minimum: 2,
        maximum: 6,
      }),
    };
  });
  const participatingSlots = new Set(
    relationships.flatMap((relation) => [relation.from, relation.to]),
  );
  if (participatingSlots.size !== 3) {
    fail("三条 relations 必须共同连接全部三个 coreNodes。");
  }

  const technologyTagsRaw =
    rawDisruption.technologyTags ?? rawDisruption.technologies;
  const technologyTags = ensureExactArray(
    technologyTagsRaw,
    "disruption.technologyTags",
    3,
  ).map((item, index) =>
    shortText(item, `disruption.technologyTags[${index}]`, {
      minimum: 2,
      maximum: 7,
    }),
  );

  const changedPremisesRaw = rawDisruption.changedPremises;
  let changedPremises = [];
  if (changedPremisesRaw !== undefined) {
    changedPremises = ensureExactArray(
      changedPremisesRaw,
      "disruption.changedPremises",
      3,
    ).map((item, index) =>
      shortText(item, `disruption.changedPremises[${index}]`, { maximum: 12 }),
    );
  }

  const defaultPremises = Array.isArray(defaultCurrent.premises)
    ? defaultCurrent.premises
    : [];
  const premises = rawPremises.map((rawPremise, index) => {
    const premise = ensurePlainObject(rawPremise, `premises[${index}]`);
    const inlineReplacement = shortText(
      premise.replacement,
      `premises[${index}].replacement`,
      { maximum: 12, optional: true },
    );
    if (
      inlineReplacement &&
      changedPremises[index] &&
      inlineReplacement !== changedPremises[index]
    ) {
      fail(
        `premises[${index}].replacement 必须与 disruption.changedPremises[${index}] 完全一致。`,
      );
    }
    const replacement = inlineReplacement || changedPremises[index];
    if (!replacement) {
      fail(
        `缺少 premises[${index}] 的改变后短句。请提供 premises[${index}].replacement，或提供完整的 disruption.changedPremises。`,
      );
    }
    return {
      id: String(defaultPremises[index]?.id || `premise-${index + 1}`),
      label: shortText(
        premise.label || premise.title,
        `premises[${index}].label`,
        { minimum: 2, maximum: 7 },
      ),
      summary: shortText(
        premise.summary || premise.detail,
        `premises[${index}].summary`,
        { maximum: 22 },
      ),
      replacement: shortText(
        replacement,
        `premises[${index}].replacement`,
        { maximum: 12 },
      ),
      angleDeg: Number.isFinite(Number(defaultPremises[index]?.angleDeg))
        ? Number(defaultPremises[index].angleDeg)
        : [-90, 30, 150][index],
    };
  });

  const supporting = ensurePlainObject(rawSupportingNode, "supportingNode");
  const supportingSlot = resolveSlotDefinition(
    supporting.slot || supporting.presentationSlot || supporting.id,
    "supportingNode.slot",
    ["support"],
  );
  const supportingNode = {
    rawId: shortText(
      supporting.id || supporting.slot,
      "supportingNode.id",
      { maximum: 24 },
    ),
    slot: supportingSlot.slot,
    runtimeSlot: supportingSlot.definition.runtimeId,
    label: shortText(
      supporting.label || supporting.name || supporting.title,
      "supportingNode.label",
      { minimum: 2, maximum: 8 },
    ),
    role: shortText(
      supporting.role || supporting.summary || supporting.detail,
      "supportingNode.role",
      { maximum: 22 },
    ),
  };
  validateSlotIcon(supporting.icon, "support", "supportingNode.icon");

  const disruptionTitle = shortText(
    rawDisruption.title || rawDisruption.label,
    "disruption.title",
    { maximum: 12 },
  );
  const disruptionDetail = shortText(
    rawDisruption.detail,
    "disruption.detail",
    { maximum: 24 },
  );
  if (
    rawDisruption.slot !== undefined ||
    rawDisruption.presentationSlot !== undefined
  ) {
    resolveSlotDefinition(
      rawDisruption.slot || rawDisruption.presentationSlot,
      "disruption.slot",
      ["disruption"],
    );
  }
  validateSlotIcon(rawDisruption.icon, "disruption", "disruption.icon");
  const disruption = {
    label: disruptionTitle,
    detail: disruptionDetail,
    technologies: technologyTags,
    changedPremises: premises.map((premise) => premise.replacement),
  };

  const finalFrom = shortText(rawFinal.from, "finalTransformation.from", {
    minimum: 2,
    maximum: 10,
  });
  const finalTo = shortText(rawFinal.to, "finalTransformation.to", {
    minimum: 2,
    maximum: 10,
  });
  const finalTransition = shortText(
    rawFinal.transition || rawFinal.detail || rawFinal.summary || `${finalFrom} → ${finalTo}`,
    "finalTransformation.transition",
    { maximum: 28 },
  );
  const finalRelation = {
    from: finalFrom,
    to: finalTo,
    transition: finalTransition,
  };

  return {
    emphasisWord,
    nodeRows,
    supportingNode,
    relationships,
    premises,
    disruption,
    finalRelation,
  };
};

const validatePng = (filePath, label) => {
  if (path.extname(filePath).toLowerCase() !== ".png") {
    fail(`${label}必须使用 .png 扩展名。`);
  }
  const descriptor = fs.openSync(filePath, "r");
  try {
    const header = Buffer.alloc(pngSignature.length);
    const bytesRead = fs.readSync(descriptor, header, 0, header.length, 0);
    if (bytesRead !== pngSignature.length || !header.equals(pngSignature)) {
      fail(`${label}不是有效的 PNG 位图文件。`);
    }
  } finally {
    fs.closeSync(descriptor);
  }
};

const inspectIcons = (iconsDirectory) =>
  Object.entries(slotContract).map(([slot, definition]) => {
    const fileName = definition.iconFile;
    const filePath = path.join(iconsDirectory, fileName);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      fail(`图标目录缺少 ${fileName}：${iconsDirectory}`);
    }
    validatePng(filePath, fileName);
    return {
      slot,
      fileName,
      filePath: fs.realpathSync(filePath),
      size: fs.statSync(filePath).size,
      sha256: hashFile(filePath),
    };
  });

const inspectGreenScreenSources = (iconsDirectory) => {
  const sourceDirectory = ensureDirectory(
    path.join(path.dirname(iconsDirectory), "generated-source"),
    "AI 图标同级 generated-source 绿幕来源目录",
  );
  const files = requiredIconNames.flatMap((iconFileName) => {
    const stem = path.basename(iconFileName, path.extname(iconFileName));
    return requiredGreenScreenStages.map(({ stage, suffix }) => {
      const fileName = `${stem}${suffix}`;
      const filePath = path.join(sourceDirectory, fileName);
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        fail(
          `generated-source 缺少 ${fileName}。每张透明 AI 图标都必须保留“未抠图绿幕”和“已抠图绿幕”两份来源文件：${sourceDirectory}`,
        );
      }
      validatePng(filePath, fileName);
      return {
        iconFileName,
        stem,
        stage,
        fileName,
        filePath: fs.realpathSync(filePath),
        size: fs.statSync(filePath).size,
        sha256: hashFile(filePath),
      };
    });
  });
  return { sourceDirectory, files };
};

const listExperimentDirectories = () => {
  if (!fs.existsSync(experimentsRoot)) return [];
  return fs
    .readdirSync(experimentsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const match = entry.name.match(/^实验(\d{2})_(.+)$/u);
      return match
        ? {
            name: entry.name,
            number: Number(match[1]),
            numberText: match[1],
            topic: match[2],
            root: path.join(experimentsRoot, entry.name),
          }
        : null;
    })
    .filter(Boolean);
};

const chooseExperiment = (topic, resume) => {
  const experiments = listExperimentDirectories();
  if (resume) {
    const candidates = experiments
      .filter((entry) => entry.topic === topic)
      .sort((left, right) => right.number - left.number);
    if (!candidates.length) {
      fail(`找不到主题为“${topic}”的可继续实验。请去掉 --resume 创建新实验。`);
    }
    const candidate = candidates[0];
    const finalOutput = path.join(
      candidate.root,
      "渲染结果",
      `${candidate.name}.mp4`,
    );
    const failureEvidence = path.join(candidate.root, "失败记录.md");
    const acceptanceRecord = path.join(candidate.root, "验收记录.md");
    const acceptanceText = fs.existsSync(acceptanceRecord)
      ? fs.readFileSync(acceptanceRecord, "utf8")
      : "";
    const alreadyCompleted =
      fs.existsSync(finalOutput) &&
      /^status:\s*(待画面复核|已通过)\s*$/mu.test(acceptanceText);
    if (alreadyCompleted) {
      fail(`实验“${candidate.name}”已有完整成片，拒绝把 --resume 用于覆盖已完成实验。`);
    }
    const appearsInterrupted =
      fs.existsSync(failureEvidence) ||
      !fs.existsSync(finalOutput) ||
      /^status:\s*(处理中|失败)\s*$/mu.test(acceptanceText);
    if (!appearsInterrupted) {
      fail(`实验“${candidate.name}”没有可识别的中断或失败状态。`);
    }
    return candidate;
  }
  const highest = experiments.length
    ? Math.max(...experiments.map((entry) => entry.number))
    : 0;
  const next = highest + 1;
  if (next > 99) fail("实验编号 01 至 99 已全部占用。");
  const numberText = String(next).padStart(2, "0");
  const name = `实验${numberText}_${topic}`;
  return {
    name,
    number: next,
    numberText,
    topic,
    root: path.join(experimentsRoot, name),
  };
};

const markdownCell = (value) =>
  String(value || "")
    .replace(/\r?\n/gu, " ")
    .replace(/\|/gu, "｜")
    .trim();

const indexRow = (context, status) =>
  `| ${context.numberText} | ${markdownCell(context.topic)} | 验证三节点关系、辅助名词、整体保护罩、三前提环周运镜与扰动转型 | ${markdownCell(status)} | 否，只派生实验 | [[${context.name}/验收记录]] |`;

const updateIndex = (context, status) => {
  fs.mkdirSync(experimentsRoot, { recursive: true });
  const heading =
    "# 实验索引\n\n| 编号 | 主题 | 验证目标 | 状态 | 是否改动母工程 | 验收记录 |\n|---|---|---|---|---|---|\n";
  const current = fs.existsSync(indexPath)
    ? fs.readFileSync(indexPath, "utf8").replace(/\s+$/u, "")
    : heading.trimEnd();
  const lines = current.split(/\r?\n/u);
  const rowPrefix = `| ${context.numberText} |`;
  let found = false;
  const updated = lines.map((line) => {
    if (!line.startsWith(rowPrefix)) return line;
    found = true;
    return indexRow(context, status);
  });
  if (!found) updated.push(indexRow(context, status));
  write(indexPath, `${updated.join("\n")}\n`);
};

const appendRunRecord = (message) => {
  if (!activeContext?.root || !fs.existsSync(activeContext.root)) return;
  append(
    path.join(activeContext.root, "运行记录.md"),
    `- ${new Date().toISOString()}：${message}\n`,
  );
};

const run = (command, commandArguments, cwd, label, { capture = false } = {}) => {
  console.log(`\n${label}……`);
  appendRunRecord(`开始${label}。`);
  const options = {
    cwd,
    encoding: "utf8",
    env: runEnvironment,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  };
  const result =
    process.platform === "win32" && /\.(cmd|bat)$/iu.test(command)
      ? spawnSync(
          process.env.ComSpec || "cmd.exe",
          ["/d", "/s", "/c", command, ...commandArguments],
          options,
        )
      : spawnSync(command, commandArguments, options);
  if (result.error) {
    appendRunRecord(`${label}失败：${result.error.message}`);
    throw result.error;
  }
  if (result.status !== 0) {
    const details = capture
      ? `${result.stdout || ""}\n${result.stderr || ""}`.trim()
      : "";
    appendRunRecord(`${label}失败，退出码 ${result.status}。`);
    fail(
      `${label}失败，退出码 ${result.status}${details ? `。\n${details}` : "。"}`,
    );
  }
  appendRunRecord(`${label}通过。`);
  return capture ? `${result.stdout || ""}` : "";
};

const shouldCopyMasterPath = (sourcePath) => {
  const relative = path.relative(masterProject, sourcePath);
  if (!relative) return true;
  const parts = relative.split(path.sep);
  const normalizedParts = parts.map((part) => part.toLowerCase());
  if (
    normalizedParts[0] === "assets" &&
    normalizedParts[1] === "icons" &&
    normalizedParts[2] === "generated-source"
  ) {
    return false;
  }
  if (parts.some((part) => part === "outputs" || part === "snapshots")) {
    return false;
  }
  const validationIndex = parts.indexOf("validation");
  if (validationIndex >= 0) {
    const validationTail = parts.slice(validationIndex + 1);
    if (
      validationTail.some((part) =>
        ["artifacts", "results", "reports", "output", "outputs", "snapshots"].includes(
          part.toLowerCase(),
        ),
      )
    ) {
      return false;
    }
    if (fs.existsSync(sourcePath) && fs.statSync(sourcePath).isFile()) {
      const extension = path.extname(sourcePath).toLowerCase();
      if (![".mjs", ".js", ".cjs", ".md"].includes(extension)) return false;
    }
  }
  return true;
};

const setRenderOutput = (packageJson, outputName) => {
  if (
    !packageJson.scripts ||
    typeof packageJson.scripts["render:user"] !== "string"
  ) {
    fail("唯一母工程的 package.json 缺少 render:user 脚本。");
  }
  const outputArgument = `outputs/${outputName}`;
  const current = packageJson.scripts["render:user"];
  let next = current;
  if (/--output(?:=|\s+)/u.test(current)) {
    next = current.replace(
      /--output(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/u,
      `--output ${outputArgument}`,
    );
  } else if (/(?:^|\s)-o(?:=|\s+)/u.test(current)) {
    next = current.replace(
      /(^|\s)-o(?:=|\s+)(?:"[^"]*"|'[^']*'|\S+)/u,
      `$1-o ${outputArgument}`,
    );
  } else {
    next = `${current} --output ${outputArgument}`;
  }
  if (!next.includes("npm run verify:silent")) {
    next = `${next} && npm run verify:silent`;
  }
  packageJson.scripts["render:user"] = next;
  packageJson.scripts["verify:silent"] =
    `node validation/verify-silent-output.mjs "${outputArgument}"`;
};

const createExperimentFiles = ({
  context,
  sourceInputPath,
  narrationPath,
  narrationText,
  iconFiles,
  greenScreenSourceFiles,
  defaultCurrent,
  normalized,
  topic,
}) => {
  if (fs.existsSync(context.root)) {
    fail(`实验目录已存在，拒绝覆盖：${context.root}`);
  }
  fs.mkdirSync(context.root, { recursive: false });
  activeContext = context;
  updateIndex(context, "处理中");
  write(
    path.join(context.root, "运行记录.md"),
    `# 运行记录\n\n- ${new Date().toISOString()}：已建立隔离实验，状态为处理中。\n`,
  );

  const projectRoot = path.join(context.root, "复现代码", "HyperFrames");
  fs.cpSync(masterProject, projectRoot, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: shouldCopyMasterPath,
  });
  const local3DDependencies = verifyCopiedLocal3DDependencies(projectRoot);
  const renderRoot = path.join(context.root, "渲染结果");
  const frameRoot = path.join(context.root, "逐帧验收");
  const materialRoot = path.join(context.root, "素材");
  const projectIconRoot = path.join(projectRoot, "assets", "icons", "transparent");
  const projectGreenScreenRoot = path.join(
    projectRoot,
    "assets",
    "icons",
    "generated-source",
  );
  const materialGreenScreenRoot = path.join(
    materialRoot,
    "AI位图图标",
    "绿幕过程源图",
  );
  for (const directory of [
    path.join(projectRoot, "outputs"),
    path.join(projectRoot, "snapshots"),
    renderRoot,
    frameRoot,
    materialRoot,
    path.join(materialRoot, "AI位图图标"),
    materialGreenScreenRoot,
    projectIconRoot,
    projectGreenScreenRoot,
    path.join(projectRoot, "params"),
  ]) {
    fs.mkdirSync(directory, { recursive: true });
  }

  fs.copyFileSync(
    sourceInputPath,
    path.join(materialRoot, "结构化输入.json"),
    fs.constants.COPYFILE_EXCL,
  );
  fs.copyFileSync(
    sourceInputPath,
    path.join(projectRoot, "params", "source-input.json"),
    fs.constants.COPYFILE_EXCL,
  );
  fs.copyFileSync(
    narrationPath,
    path.join(materialRoot, "口播文稿.txt"),
    fs.constants.COPYFILE_EXCL,
  );
  fs.copyFileSync(
    narrationPath,
    path.join(projectRoot, "params", "narration.txt"),
    fs.constants.COPYFILE_EXCL,
  );
  for (const icon of iconFiles) {
    fs.copyFileSync(
      icon.filePath,
      path.join(materialRoot, "AI位图图标", icon.fileName),
      fs.constants.COPYFILE_EXCL,
    );
    fs.copyFileSync(icon.filePath, path.join(projectIconRoot, icon.fileName));
  }
  for (const source of greenScreenSourceFiles) {
    fs.copyFileSync(
      source.filePath,
      path.join(materialGreenScreenRoot, source.fileName),
      fs.constants.COPYFILE_EXCL,
    );
    fs.copyFileSync(
      source.filePath,
      path.join(projectGreenScreenRoot, source.fileName),
      fs.constants.COPYFILE_EXCL,
    );
  }

  const current = {
    ...defaultCurrent,
    topic,
    narration: narrationText,
    ...(normalized.emphasisWord
      ? { emphasisWord: normalized.emphasisWord }
      : { emphasisWord: "" }),
    source: {
      ...(defaultCurrent.source || {}),
      topic,
      structuredInput: "params/source-input.json",
      narrationFile: "params/narration.txt",
      iconSource:
        "由 --icons-dir 提供、并通过绿幕归档与 PNG 文件签名门禁的 AI 生成位图",
    },
    coreNodes: normalized.nodeRows.map((node) => ({
      id: node.runtimeSlot,
      name: node.label,
      summary: node.role,
      ...(node.emphasis ? { emphasis: node.emphasis } : {}),
      icon: iconParamPaths[node.slot],
    })),
    supportingNodes: [
      {
        id: normalized.supportingNode.runtimeSlot,
        name: normalized.supportingNode.label,
        summary: normalized.supportingNode.role,
        icon: iconParamPaths.support,
      },
    ],
    relations: normalized.relationships.map(({ from, to, label }) => ({
      from,
      to,
      label,
    })),
    premises: normalized.premises.map((premise) => ({
      title: premise.label,
      detail: premise.summary,
    })),
    disruption: {
      title: normalized.disruption.label,
      detail: normalized.disruption.detail,
      icon: iconParamPaths.disruption,
      technologyTags: normalized.disruption.technologies,
      changedPremises: normalized.disruption.changedPremises,
    },
    finalTransformation: {
      from: normalized.finalRelation.from,
      to: normalized.finalRelation.to,
    },
  };
  write(
    path.join(projectRoot, "params", "current.json"),
    `${JSON.stringify(current, null, 2)}\n`,
  );

  const packagePath = path.join(projectRoot, "package.json");
  const packageJson = readJson(packagePath, "实验工程 package.json");
  setRenderOutput(packageJson, `${context.name}.mp4`);
  write(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);

  const date = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Asia/Shanghai",
  });
  write(
    path.join(context.root, "测试题目.md"),
    `---\ntitle: ${topic}\nstatus: 处理中\nupdated: ${date}\n---\n\n# 测试题目\n\n使用 left、focus、right 三张核心名词卡、一个 support 辅助名词、三条细箭头关系、整体保护罩、沿圆周均分的三个长期前提，以及“${normalized.disruption.label}”改变三个前提后的关系转型，复刻“名词深度拆解二”固定动画结构。\n\n- 核心名词：${normalized.nodeRows.map((node) => `${node.slot}=${node.label}`).join("；")}\n- 辅助名词：support=${normalized.supportingNode.label}\n- 结构化输入：\`素材/结构化输入.json\`\n- 完整口播：\`素材/口播文稿.txt\`\n- AI 位图图标：\`素材/AI位图图标/\`\n- 绿幕过程源图：\`素材/AI位图图标/绿幕过程源图/\`\n`,
  );
  write(
    path.join(context.root, "测试分析过程.md"),
    `---\ntitle: ${context.name}测试分析过程\nstatus: 处理中\nupdated: ${date}\n---\n\n# 测试分析过程\n\n- 输入门槛已通过：3 个核心节点、3 条关系、3 个前提、disruption 与 finalTransformation 均存在。\n- 五张透明图标与十张“未抠图/已抠图”绿幕过程图均已通过 PNG 文件签名检查；它们作为 AI 生成位图进入派生工程，不使用 SVG 代替。\n- 派生时没有复制母工程旧的 \`assets/icons/generated-source/\`；本次十张绿幕过程图分别进入派生工程同名目录与素材归档目录。\n- 唯一母工程只读复制；outputs、snapshots 与 validation 产物不进入新实验。\n- 本地 Three.js 核心、Three.js 模块、CSS3DRenderer 与 \`scripts/scene-3d.js\` 已复制，并与母工程逐文件 SHA-256 一致。\n- 当前等待 build、模板检查、HyperFrames 检查、快照、正式渲染和最终 MP4 验收。\n`,
  );
  write(
    path.join(context.root, "素材需求清单.md"),
    `# 素材需求清单\n\n| 编号 | 素材 | 进入实验的位置 | 检查状态 |\n|---|---|---|---|\n${iconFiles
  .map(
    (icon, index) =>
      `| IMG-${String(index + 1).padStart(2, "0")} | ${icon.slot} 槽位 AI 生成位图 \`${icon.fileName}\` | 由 --icons-dir 提供，进入 \`素材/AI位图图标/${icon.fileName}\` 与派生工程透明图标槽 | PNG 文件签名通过 |`,
  )
  .join("\n")}
${greenScreenSourceFiles
  .map(
    (source, index) =>
      `| SRC-${String(index + 1).padStart(2, "0")} | AI 绿幕过程图 \`${source.fileName}\` | \`素材/AI位图图标/绿幕过程源图/${source.fileName}\` 与派生工程 \`assets/icons/generated-source/\` | PNG 文件签名通过 |`,
  )
  .join("\n")}\n| TXT-01 | 完整口播文稿 | \`素材/口播文稿.txt\` | 已复制 |\n| JSON-01 | 结构化动画输入 | \`素材/结构化输入.json\` | 结构门槛通过 |\n| DEP-01 | GSAP 3.14.2 与 HyperFrames 母工程代码 | 派生工程 | 从唯一母工程复制，不从 CDN 读取 |\n${local3DDependencies
  .map(
    (dependency, index) =>
      `| DEP-3D-${index + 1} | \`${dependency.relativePath}\` | 派生工程同路径 | 与母工程 SHA-256 一致：\`${dependency.sha256}\` |`,
  )
  .join("\n")}\n`,
  );
  write(
    path.join(context.root, "验收记录.md"),
    `---\ntitle: ${context.name}验收记录\nstatus: 处理中\nupdated: ${date}\n---\n\n# 验收记录\n\n实验已经建立，自动生产与媒体验收正在进行。若中途失败，失败原因会保留在本实验中，之后可用 \`--resume\` 继续。\n`,
  );

  return {
    projectRoot,
    renderRoot,
    frameRoot,
    materialRoot,
    local3DDependencies,
    innerOutput: path.join(projectRoot, "outputs", `${context.name}.mp4`),
    finalOutput: path.join(renderRoot, `${context.name}.mp4`),
  };
};

const resumeExperimentFiles = ({
  context,
  sourceInputPath,
  narrationPath,
  iconFiles,
  greenScreenSourceFiles,
}) => {
  activeContext = context;
  const projectRoot = path.join(context.root, "复现代码", "HyperFrames");
  const materialRoot = path.join(context.root, "素材");
  const savedInput = path.join(materialRoot, "结构化输入.json");
  const savedNarration = path.join(materialRoot, "口播文稿.txt");
  for (const requiredPath of [
    projectRoot,
    path.join(projectRoot, "params", "current.json"),
    path.join(projectRoot, "package.json"),
    savedInput,
    savedNarration,
  ]) {
    if (!fs.existsSync(requiredPath)) {
      fail(`中断实验不完整，无法继续：${requiredPath}`);
    }
  }
  if (!sameFileContent(sourceInputPath, savedInput)) {
    fail("--resume 提供的结构化输入与中断实验保存的输入不一致。");
  }
  if (!sameFileContent(narrationPath, savedNarration)) {
    fail("--resume 提供的口播文稿与中断实验保存的文稿不一致。");
  }
  for (const icon of iconFiles) {
    const savedIcon = path.join(materialRoot, "AI位图图标", icon.fileName);
    if (!sameFileContent(icon.filePath, savedIcon)) {
      fail(`--resume 提供的 ${icon.fileName} 与中断实验保存的图标不一致。`);
    }
  }
  for (const source of greenScreenSourceFiles) {
    const savedSource = path.join(
      materialRoot,
      "AI位图图标",
      "绿幕过程源图",
      source.fileName,
    );
    const projectSource = path.join(
      projectRoot,
      "assets",
      "icons",
      "generated-source",
      source.fileName,
    );
    if (!sameFileContent(source.filePath, savedSource)) {
      fail(
        `--resume 提供的 ${source.fileName} 与中断实验保存的绿幕过程源图不一致。`,
      );
    }
    if (!sameFileContent(source.filePath, projectSource)) {
      fail(
        `中断实验派生工程缺少或改变了 ${source.fileName}，拒绝在来源证据不完整时继续。`,
      );
    }
  }
  const local3DDependencies = verifyCopiedLocal3DDependencies(projectRoot);
  const renderRoot = path.join(context.root, "渲染结果");
  const frameRoot = path.join(context.root, "逐帧验收");
  for (const directory of [
    path.join(projectRoot, "outputs"),
    path.join(projectRoot, "snapshots"),
    renderRoot,
    frameRoot,
  ]) {
    fs.mkdirSync(directory, { recursive: true });
  }
  appendRunRecord("收到 --resume，继续同一实验，不新建编号、不替换输入。");
  updateIndex(context, "处理中，正在继续");
  return {
    projectRoot,
    renderRoot,
    frameRoot,
    materialRoot,
    local3DDependencies,
    innerOutput: path.join(projectRoot, "outputs", `${context.name}.mp4`),
    finalOutput: path.join(renderRoot, `${context.name}.mp4`),
  };
};

const parseRate = (value) => {
  const [numerator, denominator] = String(value || "").split("/").map(Number);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return Number.NaN;
  }
  return numerator / denominator;
};

const probeAndValidateVideo = (videoPath, projectRoot) => {
  if (!fs.existsSync(videoPath) || fs.statSync(videoPath).size === 0) {
    fail(`没有找到非空的最终 MP4：${videoPath}`);
  }
  const probeText = run(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", videoPath],
    projectRoot,
    "核验最终 MP4 媒体规格",
    { capture: true },
  );
  let probe;
  try {
    probe = JSON.parse(probeText);
  } catch (error) {
    fail(`ffprobe 没有返回有效 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const videos = streams.filter((stream) => stream.codec_type === "video");
  const audioCount = streams.filter((stream) => stream.codec_type === "audio").length;
  const hiddenStreamCount = streams.filter(
    (stream) => !["video", "audio"].includes(stream.codec_type),
  ).length;
  if (videos.length !== 1) fail(`最终 MP4 必须恰好有一条视频流，当前为 ${videos.length} 条。`);
  const video = videos[0];
  const frameRates = [video.avg_frame_rate, video.r_frame_rate]
    .map(parseRate)
    .filter(Number.isFinite);
  const frameRate =
    frameRates.find((rate) => Math.abs(rate - 30) <= 0.001) ??
    frameRates[0] ??
    Number.NaN;
  if (
    video.codec_name !== "h264" ||
    Number(video.width) !== 1920 ||
    Number(video.height) !== 1080 ||
    Math.abs(frameRate - 30) > 0.001 ||
    audioCount !== 0 ||
    hiddenStreamCount !== 0 ||
    streams.length !== 1
  ) {
    fail(
      `最终 MP4 规格不符：编码 ${video.codec_name || "未知"}，尺寸 ${video.width || "?"}×${video.height || "?"}，帧率 ${Number.isFinite(frameRate) ? frameRate.toFixed(3) : "未知"}，音轨 ${audioCount} 条，隐藏媒体流 ${hiddenStreamCount} 条。固定要求为 H.264、1920×1080、30fps，并且只保留一条视频流；静音或 muted 音轨也不通过。`,
    );
  }
  const duration = Number(probe.format?.duration ?? video.duration);
  if (!Number.isFinite(duration) || duration <= fixedFramePlan.at(-1)[1]) {
    fail(
      `最终 MP4 时长 ${Number.isFinite(duration) ? duration.toFixed(3) : "未知"} 秒，无法覆盖最后一个固定验收时刻 ${fixedFramePlan.at(-1)[1]} 秒。`,
    );
  }
  return { probe, video, duration, frameRate };
};

const copyFinalVideo = (innerOutput, finalOutput) => {
  if (fs.existsSync(finalOutput)) {
    if (!sameFileContent(innerOutput, finalOutput)) {
      fail(`渲染结果中已存在不同内容的同名成片，拒绝覆盖：${finalOutput}`);
    }
    return hashFile(finalOutput);
  }
  fs.copyFileSync(innerOutput, finalOutput, fs.constants.COPYFILE_EXCL);
  if (!sameFileContent(innerOutput, finalOutput)) {
    fail("工程内成片与渲染结果成片的 SHA-256 不一致。");
  }
  return hashFile(finalOutput);
};

const extractAcceptanceFrames = (finalOutput, frameRoot, projectRoot) => {
  const frameFiles = [];
  for (const [fileName, time] of fixedFramePlan) {
    const framePath = path.join(frameRoot, fileName);
    run(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-ss",
        time.toFixed(3),
        "-i",
        finalOutput,
        "-frames:v",
        "1",
        framePath,
      ],
      projectRoot,
      `从最终 MP4 抽取 ${time.toFixed(1)} 秒验收帧`,
    );
    if (!fs.existsSync(framePath) || fs.statSync(framePath).size === 0) {
      fail(`验收帧生成失败：${framePath}`);
    }
    frameFiles.push(framePath);
  }

  const contactSheet = path.join(frameRoot, "最终MP4关键时刻接触表.jpg");
  const contactArguments = ["-y", "-loglevel", "error"];
  for (const frameFile of frameFiles) contactArguments.push("-i", frameFile);
  const scaled = frameFiles
    .map((_, index) => `[${index}:v]scale=480:270:flags=lanczos[v${index}]`)
    .join(";");
  const inputs = frameFiles.map((_, index) => `[v${index}]`).join("");
  const layout = frameFiles
    .map((_, index) => `${(index % 4) * 480}_${Math.floor(index / 4) * 270}`)
    .join("|");
  contactArguments.push(
    "-filter_complex",
    `${scaled};${inputs}xstack=inputs=${frameFiles.length}:layout=${layout}:fill=0x1B191D[v]`,
    "-map",
    "[v]",
    "-frames:v",
    "1",
    "-q:v",
    "2",
    contactSheet,
  );
  run(
    "ffmpeg",
    contactArguments,
    projectRoot,
    "用最终 MP4 抽帧生成 4×3 接触表",
  );
  if (!fs.existsSync(contactSheet) || fs.statSync(contactSheet).size === 0) {
    fail("最终 MP4 关键时刻接触表没有生成。");
  }
  return { frameFiles, contactSheet };
};

const writeCompletedDocuments = ({
  context,
  normalized,
  iconFiles,
  greenScreenSourceFiles,
  media,
  outputHash,
  paths,
}) => {
  const date = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Asia/Shanghai",
  });
  const nodeSummary = normalized.nodeRows
    .map((node) => `${node.slot}=${node.label}（${node.role}）`)
    .join("、");
  const relationSummary = normalized.relationships
    .map(
      (relation) =>
        `${relation.fromInputId}→${relation.toInputId}“${relation.label}”`,
    )
    .join("；");
  const premiseSummary = normalized.premises
    .map(
      (premise, index) =>
        `${index + 1}. ${premise.label}（${premise.summary}；改变为“${premise.replacement}”）`,
    )
    .join("\n");
  write(
    path.join(context.root, "测试题目.md"),
    `---\ntitle: ${context.topic}\nstatus: 已确定\nupdated: ${date}\n---\n\n# 测试题目\n\n用本次口播驱动“名词深度拆解二”的固定模型：left、focus、right 三个核心名词先由黑面白边方块与细箭头建立关系，support 辅助名词进入前提解释，再把整体框入带排线的保护罩，沿圆周依次介绍三个长期前提，最后由“${normalized.disruption.label}”改变全部前提并呈现关系转型。\n\n- 核心节点：${nodeSummary}\n- 辅助节点：support=${normalized.supportingNode.label}（${normalized.supportingNode.role}）\n- 完整口播：\`素材/口播文稿.txt\`\n- 结构化输入：\`素材/结构化输入.json\`\n`,
  );
  write(
    path.join(context.root, "测试分析过程.md"),
    `---\ntitle: ${context.name}测试分析过程\nstatus: 待画面复核\nupdated: ${date}\n---\n\n# 测试分析过程\n\n## 输入归一化\n\n- 三个 coreNodes 已分别映射到语义中立的 left、focus、right 画面槽位；母工程内部兼容键不会写回本次业务解释。\n- 辅助节点由输入显式提供：support=${normalized.supportingNode.label}（${normalized.supportingNode.role}）。\n- 三条关系：${relationSummary}。\n- 三个圆周前提：\n${premiseSummary}\n- 扰动概念：${normalized.disruption.label}；技术标签：${normalized.disruption.technologies.join("、")}。\n- 最终转型：${normalized.finalRelation.from} → ${normalized.finalRelation.to}；${normalized.finalRelation.transition}。\n\n## 自动生产结果\n\n- 唯一母工程被复制到本实验，母工程本身没有被写入。\n- outputs、snapshots 与 validation 产物没有从母工程带入。\n- 完整文字稿只作为语义和时间证据，没有进入 TTS、配音、背景音乐或音效链。\n- 本地 Three.js 核心、Three.js 模块、CSS3DRenderer 与 \`scripts/scene-3d.js\` 已复制，并与母工程逐文件 SHA-256 一致。\n- 依次执行了 build、check:template、check、snapshot、render:user。\n- 成片已通过 H.264、1920×1080、30fps、零音频流和零隐藏媒体流门槛。\n- 12 张验收帧与 4×3 接触表均直接来自最终 MP4。\n\n## 待完成\n\n智能体查看最终 MP4 与逐帧验收图后，确认节点可读性、箭头串联、保护罩闭合、圆周均分运镜和扰动节点冲入的真实画面效果。\n`,
  );
  write(
    path.join(context.root, "素材需求清单.md"),
    `# 素材需求清单\n\n| 编号 | 素材 | 来源与处理 | 状态 |\n|---|---|---|---|\n${iconFiles
  .map(
    (icon, index) =>
      `| IMG-${String(index + 1).padStart(2, "0")} | ${icon.slot} 槽位 \`${icon.fileName}\` | 由 --icons-dir 提供并通过 AI 位图门禁；复制到 \`素材/AI位图图标/\` 与派生工程图标槽；SHA-256 \`${icon.sha256}\` | PNG 文件签名通过 |\n`,
  )
  .join("")}${greenScreenSourceFiles
  .map(
    (source, index) =>
      `| SRC-${String(index + 1).padStart(2, "0")} | \`${source.fileName}\` | 本次 AI 图标的${source.stage}绿幕过程图；复制到 \`素材/AI位图图标/绿幕过程源图/\` 与派生工程 \`assets/icons/generated-source/\`；SHA-256 \`${source.sha256}\` | PNG 文件签名通过 |\n`,
  )
  .join("")}| TXT-01 | 完整口播文稿 | 复制到 \`素材/口播文稿.txt\` 与派生工程 params | 已就绪 |\n| JSON-01 | 结构化动画输入 | 复制到 \`素材/结构化输入.json\` 与派生工程 params | 3/3/3 结构门槛通过 |\n| DEP-01 | GSAP 3.14.2 与 HyperFrames 工程依赖 | 从唯一母工程复制；不使用 CDN | 已就绪 |\n${paths.local3DDependencies
  .map(
    (dependency, index) =>
      `| DEP-3D-${index + 1} | \`${dependency.relativePath}\` | 从唯一母工程复制到派生工程同路径；SHA-256 \`${dependency.sha256}\` | 逐文件一致 |\n`,
  )
  .join("")}\n图标均按本技能门禁使用 AI 生成 PNG 位图；五张透明成品和十张绿幕过程图均归档，不以 SVG 图形代替。\n`,
  );
  write(
    path.join(context.root, "验收记录.md"),
    `---\ntitle: ${context.name}验收记录\nstatus: 待画面复核\nupdated: ${date}\n---\n\n# 验收记录\n\n## 验收对象\n\n- 最终 MP4：\`渲染结果/${context.name}.mp4\`\n- 派生工程：\`复现代码/HyperFrames/\`\n- 逐帧验收：\`逐帧验收/\`\n- 接触表：\`逐帧验收/最终MP4关键时刻接触表.jpg\`\n\n## 已完成机器检查\n\n| 检查项 | 结果 |\n|---|---|\n| 结构化输入 | 3 个核心节点、3 条关系、3 个前提；disruption 与 finalTransformation 均存在；声音字段为硬拒绝项 |\n| AI 位图图标 | 五个透明成品与十个未抠图/已抠图绿幕过程文件全部存在，扩展名与 PNG 文件签名均通过 |\n| 本地 3D 依赖 | Three.js 核心、Three.js 模块、CSS3DRenderer、scene-3d.js 均已复制且 SHA-256 与母工程一致 |\n| 生产顺序 | build → check:template → check → snapshot → render:user 全部通过 |\n| 媒体流 | H.264、1920×1080、${media.frameRate.toFixed(0)}fps、${media.duration.toFixed(2)} 秒、零音频流、零隐藏媒体流 |\n| 成片 SHA-256 | \`${outputHash}\` |\n| 最终 MP4 抽帧 | ${fixedFramePlan.map((item) => item[1].toFixed(1)).join("、")} 秒，共 12 张；接触表已生成 |\n\n## 待真实画面复核\n\n机器门槛已经通过；仍需查看成片和接触表，再确认视觉效果是否达到“名词深度拆解二”的参考风格。\n`,
  );
  appendRunRecord(
    `机器生产完成。最终成片：${path.relative(context.root, paths.finalOutput)}；SHA-256：${outputHash}。`,
  );
};

const recordFailure = (error) => {
  if (!activeContext?.root || !fs.existsSync(activeContext.root)) return;
  const message = error instanceof Error ? error.message : String(error);
  const failurePath = path.join(activeContext.root, "失败记录.md");
  if (!fs.existsSync(failurePath)) write(failurePath, "# 失败记录\n\n");
  append(
    failurePath,
    `## ${new Date().toISOString()}\n\n- 状态：失败，实验已保留。\n- 原因：${message.replace(/\r?\n/gu, "\n  ")}\n- 恢复方式：修复外部原因后，使用完全相同的输入参数并追加 \`--resume\`。\n- 保护结论：唯一母工程没有被覆盖；本次证据保留在当前实验目录。\n\n`,
  );
  appendRunRecord(`生产失败：${message.replace(/\r?\n/gu, " ")}`);
  const date = new Date().toLocaleDateString("sv-SE", {
    timeZone: "Asia/Shanghai",
  });
  write(
    path.join(activeContext.root, "验收记录.md"),
    `---\ntitle: ${activeContext.name}验收记录\nstatus: 失败\nupdated: ${date}\n---\n\n# 验收记录\n\n本次自动生产失败，实验目录和运行证据均已保留。\n\n- 原因：${message.replace(/\r?\n/gu, "\n  ")}\n- 详细记录：\`失败记录.md\` 与 \`运行记录.md\`\n- 恢复：修复外部原因后，以相同参数追加 \`--resume\`。\n`,
  );
  try {
    updateIndex(activeContext, "失败，保留证据待 --resume");
  } catch (indexError) {
    console.error(
      `同时无法更新实验索引：${indexError instanceof Error ? indexError.message : String(indexError)}`,
    );
  }
};

const main = () => {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    return;
  }
  for (const [key, label] of [
    ["input", "--input"],
    ["narrationFile", "--narration-file"],
    ["iconsDir", "--icons-dir"],
    ["topic", "--topic"],
  ]) {
    if (!options[key]) fail(`缺少 ${label}。\n${usage}`);
  }

  const topic = sanitizeTopic(options.topic);
  if (!topic) fail("--topic 经过文件名安全处理后为空。");
  const sourceInputPath = ensureFile(options.input, "结构化输入 JSON");
  const narrationPath = ensureFile(options.narrationFile, "口播文稿 TXT");
  if (path.extname(sourceInputPath).toLowerCase() !== ".json") {
    fail("--input 必须指向 .json 文件。");
  }
  if (path.extname(narrationPath).toLowerCase() !== ".txt") {
    fail("--narration-file 必须指向 .txt 文件。");
  }
  const iconsDirectory = ensureDirectory(options.iconsDir, "AI 位图图标目录");
  const narrationText = fs
    .readFileSync(narrationPath, "utf8")
    .replace(/^\uFEFF/u, "")
    .trim();
  if (characterCount(narrationText) < 20) fail("口播文稿不足 20 个字符。");
  if (characterCount(narrationText) > 10000) fail("口播文稿超过 10000 个字符。");
  const iconFiles = inspectIcons(iconsDirectory);
  const greenScreenSources = inspectGreenScreenSources(iconsDirectory);

  for (const requiredMasterPath of [
    masterProject,
    path.join(masterProject, "params", "current.json"),
    path.join(masterProject, "package.json"),
    ...requiredLocal3DDependencyPaths.map((relativePath) =>
      path.join(masterProject, relativePath),
    ),
  ]) {
    if (!fs.existsSync(requiredMasterPath)) {
      fail(`唯一母工程不完整：${requiredMasterPath}`);
    }
  }
  const local3DDependencies = inspectLocal3DDependencies(
    masterProject,
    "唯一母工程",
  );
  const defaultCurrent = readJson(
    path.join(masterProject, "params", "current.json"),
    "母工程 params/current.json",
  );
  const rawInput = readJson(sourceInputPath, "结构化输入");
  const normalized = normalizeStructuredInput(rawInput, defaultCurrent);
  const context = chooseExperiment(topic, options.resume);
  const plan = {
    executionMode: options.resume ? "继续中断实验" : "从唯一母工程派生新实验",
    experimentNumber: context.numberText,
    experimentName: context.name,
    topic,
    sourceInput: sourceInputPath,
    narrationFile: narrationPath,
    narrationCharacters: characterCount(narrationText),
    iconsDirectory,
    icons: iconFiles.map((icon) => ({
      slot: icon.slot,
      file: icon.fileName,
      format: "PNG",
      bytes: icon.size,
      sha256: icon.sha256,
    })),
    greenScreenSourceDirectory: greenScreenSources.sourceDirectory,
    greenScreenSources: greenScreenSources.files.map((source) => ({
      icon: source.iconFileName,
      stage: source.stage,
      file: source.fileName,
      format: "PNG",
      bytes: source.size,
      sha256: source.sha256,
    })),
    structure: {
      emphasisWord: normalized.emphasisWord,
      coreNodes: normalized.nodeRows.map((node) => ({
        slot: node.slot,
        label: node.label,
        role: node.role,
        emphasis: node.emphasis || "",
      })),
      supportingNode: {
        slot: normalized.supportingNode.slot,
        label: normalized.supportingNode.label,
        role: normalized.supportingNode.role,
      },
      relations: normalized.relationships.map(
        ({ fromInputId, toInputId, label }) => ({
          from: fromInputId,
          to: toInputId,
          label,
        }),
      ),
      premises: normalized.premises,
      disruption: normalized.disruption,
      finalTransformation: normalized.finalRelation,
    },
    local3DDependencies: local3DDependencies.map((dependency) => ({
      file: dependency.relativePath,
      bytes: dependency.size,
      sha256: dependency.sha256,
      copyPolicy: "随唯一母工程复制，并在派生工程逐文件复核",
    })),
    commandOrder: [
      "npm.cmd run build",
      "npm.cmd run check:template",
      "npm.cmd run check",
      "npm.cmd run snapshot",
      "npm.cmd run render:user",
    ],
    finalVideo: path.join(context.root, "渲染结果", `${context.name}.mp4`),
    acceptanceFrames: fixedFramePlan.map(([file, second]) => ({ file, second })),
    writesFiles: !options.planOnly,
  };
  if (options.planOnly) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }
  console.log("生产计划：");
  console.log(JSON.stringify(plan, null, 2));

  runEnvironment = {
    ...process.env,
    HYPERFRAMES_RUN_ID: `noun-deep-dive-${context.numberText}-${Date.now()}`,
  };
  const paths = options.resume
    ? resumeExperimentFiles({
        context,
        sourceInputPath,
        narrationPath,
        iconFiles,
        greenScreenSourceFiles: greenScreenSources.files,
      })
    : createExperimentFiles({
        context,
        sourceInputPath,
        narrationPath,
        narrationText,
        iconFiles,
        greenScreenSourceFiles: greenScreenSources.files,
        defaultCurrent,
        normalized,
        topic,
      });
  activeContext = context;

  run("npm.cmd", ["run", "build"], paths.projectRoot, "构建本次动画参数");
  run(
    "npm.cmd",
    ["run", "check:template"],
    paths.projectRoot,
    "检查固定模板接入",
  );
  run(
    "npm.cmd",
    ["run", "check"],
    paths.projectRoot,
    "执行 HyperFrames 完整检查",
  );
  run(
    "npm.cmd",
    ["run", "snapshot"],
    paths.projectRoot,
    "生成母工程定义的关键快照",
  );
  let reuseExistingRender = false;
  if (fs.existsSync(paths.innerOutput) && fs.statSync(paths.innerOutput).size > 0) {
    if (!options.resume) {
      fail(`新实验渲染前已经存在同名工程内成片，拒绝覆盖：${paths.innerOutput}`);
    }
    try {
      probeAndValidateVideo(paths.innerOutput, paths.projectRoot);
      reuseExistingRender = true;
      appendRunRecord("检测到中断前已生成且规格合格的工程内成片，跳过重复渲染。");
    } catch (probeError) {
      const archiveRoot = path.join(context.root, "失败产物");
      fs.mkdirSync(archiveRoot, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
      const archivedInner = path.join(
        archiveRoot,
        `工程内成片_${stamp}.mp4`,
      );
      fs.renameSync(paths.innerOutput, archivedInner);
      if (fs.existsSync(paths.finalOutput)) {
        fs.renameSync(
          paths.finalOutput,
          path.join(archiveRoot, `渲染结果成片_${stamp}.mp4`),
        );
      }
      appendRunRecord(
        `中断前成片未通过规格检查，已移入失败产物并重新渲染：${probeError instanceof Error ? probeError.message : String(probeError)}`,
      );
    }
  }
  if (!reuseExistingRender) {
    run(
      "npm.cmd",
      ["run", "render:user"],
      paths.projectRoot,
      "正式渲染成片",
    );
  }

  probeAndValidateVideo(paths.innerOutput, paths.projectRoot);
  const outputHash = copyFinalVideo(paths.innerOutput, paths.finalOutput);
  const media = probeAndValidateVideo(paths.finalOutput, paths.projectRoot);
  extractAcceptanceFrames(
    paths.finalOutput,
    paths.frameRoot,
    paths.projectRoot,
  );
  writeCompletedDocuments({
    context,
    normalized,
    iconFiles,
    greenScreenSourceFiles: greenScreenSources.files,
    media,
    outputHash,
    paths,
  });
  updateIndex(context, "机器检查通过，待真实画面复核");

  console.log("\n自动生产完成，等待真实画面复核：");
  console.log(`实验：${context.root}`);
  console.log(`成片：${paths.finalOutput}`);
  console.log(`逐帧验收：${paths.frameRoot}`);
  console.log(`SHA-256：${outputHash}`);
};

try {
  main();
} catch (error) {
  recordFailure(error);
  console.error(`失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
