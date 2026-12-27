import { semanticModels, shapes } from "./shapes.mjs";

export const actions = ["reveal", "impact", "fly", "field", "stack", "connect", "grow", "transform", "compare", "focus"];
export const cameras = ["orbit", "eye", "whip", "wide", "low", "push", "follow"];
export const palettes = ["ion", "amber", "glacier"];
const surfaces = ["records", "tiles", "beacons"];
const effects = ["ring", "particles", "stage", "trail", "pulse"];
const layoutActions = { across: ["compare", "connect"], depth: ["compare", "connect"], hierarchy: ["focus", "reveal"] };

const actionRules = [
  ["impact", /撞|撞击|砸向|击碎|冲击|爆裂|impact|collid|shatter|crash|strike/iu],
  ["compare", /对比|相比|相较|分别是|vs\.?\b|versus|compar/iu],
  ["stack", /叠[成起加高放]|堆[到叠成积起]|摞|高柱|stack|pile|tower/iu],
  ["field", /铺[满开设排]|成[片排列]|密密麻麻|数[百千万]个|规模|遍布|rows? of|spread|coverage|grid/iu],
  ["fly", /飞[向过出入往越去行]|抛出|射[出向入]|发射|降落|穿过|launch|fl(?:y|ies|ying)|land(?:s|ed|ing)?\b|glide/iu],
  ["connect", /接通|相连|连接|传[给输到递回]|交[给付]|串联|汇入|流[到向进过]|connect|transmi|deliver|flow/iu],
  ["grow", /长[成出高大]|增长|升[高至到]|攀升|扩大|发芽|增加|grow|rise|sprout|increase/iu],
  ["transform", /变成|转化|换成|变为|转为|转换|transform|convert|turns? into/iu],
  ["reveal", /聚合|组装|凝聚|拼[合成装]|形成|组建|assemble|gather|form(?:s|ed|ing)?\b/iu],
];
const defaultCamera = { reveal: "orbit", impact: "whip", fly: "follow", field: "wide", stack: "low",
  connect: "wide", grow: "low", transform: "orbit", compare: "eye", focus: "push" };
const durationWeight = { reveal: 4.0, impact: 3.2, fly: 3.3, field: 4.1, stack: 4.1,
  connect: 3.6, grow: 3.7, transform: 3.5, compare: 3.6, focus: 3.0 };
const quantityPattern = /(?:成千上万|数以[十百千万亿]+计|数[十百千万亿]+|\d[\d,.，]*\s*[十百千万亿]*|[零一二两三四五六七八九十百千万亿]+)\s*(?:多\s*)?(?:公里|千米|米|厘米|毫米|公顷|兆瓦|千瓦|毫秒|平方米|立方米|吨|元|年|秒|天|份|箱|枚|个|张|页|座|块|条|次|层|倍|%|km\b|m\b|pages?\b|rows?\b|boxes?\b)/iu;
const denied = /(?:没有|没能|并未|从未|尚未|未曾|未能|并不|不会|不再)[^，,。!?！？]{0,10}$|\b(?:never|not|failed to)(?:\s+\S+){0,3}\s*$/iu;
const maxShots = 120;

function presentModels(text) {
  return semanticModels.map(([name, pattern]) => ({ name, match: pattern.exec(text) }))
    .filter(item => item.match).sort((a, b) => a.match.index - b.match.index).map(item => item.name);
}

function localLabel(text) {
  const clause = text.replace(/[，、。！？；:：,.!?;]+$/u, "").trim();
  return Array.from(clause).length <= 20 ? clause : "";
}

function autoShots(text) {
  const clauses = text.split(/(?<=[。！？；!?;]|(?<!\d)\.|\.(?!\d))|\r?\n/u);
  const beats = clauses.flatMap(line => {
    const parts = line.split(/[，,]/u);
    const meaningful = parts.filter(part => actionRules.some(([, pattern]) => pattern.test(part))).length;
    return meaningful >= 2 ? parts : [line];
  }).map(line => line.trim()).filter(line => /[\p{L}\p{N}]/u.test(line));
  if (!beats.length) throw new Error("文案需要至少一个有内容的句子。");
  const shots = [];
  for (const [index, source] of beats.entries()) {
    const verb = actionRules.find(([, pattern]) => pattern.test(source));
    const [before, after] = verb ? source.split(verb[1], 2) : [source, ""];
    const negated = verb && denied.test(before);
    const action = negated ? "focus" : verb?.[0] || (index === 0 ? "reveal" : "focus");
    const models = presentModels(source);
    const previous = shots.at(-1)?.subject;
    const actor = presentModels(before.split(/[的，,]/u).at(-1) || "")[0];
    let subject = actor || models[0] || previous || "beacon";
    let secondary = models.find(model => model !== subject);
    if (action === "impact" && models.length > 1) {
      subject = models[1];
      secondary = models[0];
    }
    if (["connect", "grow", "transform"].includes(action)) {
      secondary = presentModels(after || "")[0] || models.find(model => model !== subject);
    }
    if (["field", "stack"].includes(action) && previous && previous !== "beacon") {
      subject = previous;
      secondary = undefined;
    }
    const measure = source.match(quantityPattern)?.[0]?.trim();
    const label = measure || (negated || action === "compare" || subject === "beacon" ? localLabel(source) : "");
    shots.push({ action, subject, secondary, label, source });
  }
  return shots;
}

function normalizeModel(value, fallback, position) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "string" && Object.hasOwn(shapes, value)) return value;
  const layers = value?.layers;
  if (!Array.isArray(layers) || layers.length < 1 || layers.length > 8) {
    throw new Error(`${position} 应为内置模型名，或包含 1 至 8 层的 layers 对象。`);
  }
  const first = layers[0];
  const width = first?.[0]?.length;
  const height = first?.length;
  if (!Number.isInteger(width) || width < 1 || width > 24 || !Number.isInteger(height) || height < 1 || height > 24) {
    throw new Error(`${position} 每层最多 24×24 格。`);
  }
  let filled = 0;
  for (const layer of layers) {
    if (!Array.isArray(layer) || layer.length !== height || layer.some(row => typeof row !== "string" || row.length !== width || !/^[.123]+$/.test(row))) {
      throw new Error(`${position} 所有层须等宽等高，只使用 .123。`);
    }
    filled += layer.join("").replace(/\./g, "").length;
  }
  if (!filled || filled > 1800) throw new Error(`${position} 须包含 1 至 1800 个实体方块。`);
  return { layers };
}

function option(value, allowed, fallback, label) {
  if (value === undefined) return fallback;
  if (allowed.includes(value)) return value;
  throw new Error(`${label} 的可选值为 ${allowed.join("、")}。`);
}

function normalizeEffects(input, action, heading) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.some(value => !effects.includes(value)) || new Set(input).size !== input.length) {
    throw new Error(`${heading} effects 须为不重复的数组，可选 ${effects.join("、")}。`);
  }
  const support = { stage: ["focus", "reveal", "fly", "field", "stack"], trail: ["impact", "fly", "connect"], pulse: ["impact"] };
  for (const value of input) {
    if (support[value] && !support[value].includes(action)) throw new Error(`${heading} ${action} 不支持独立 ${value}。`);
  }
  return input;
}

function normalizeCameraPath(input, heading) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input) || input.length < 2 || input.length > 12 || input[0]?.at !== 0 || input.at(-1)?.at !== 1) {
    throw new Error(`${heading} cameraPath 须有 2 至 12 个关键点，从 at=0 到 at=1。`);
  }
  let last = -1;
  return input.map((key, index) => {
    const { at, yaw, height, distance, target = [0, 1.4, 0] } = key || {};
    if (![at, yaw, height, distance].every(Number.isFinite) || at <= last || at > 1
      || Math.abs(yaw) > 720 || height < .15 || height > 60 || distance < 2 || distance > 80
      || !Array.isArray(target) || target.length !== 3 || !target.every(value => Number.isFinite(value) && Math.abs(value) <= 60)) {
      throw new Error(`${heading} cameraPath 第 ${index + 1} 个关键点无效。`);
    }
    last = at;
    return { at, yaw, height, distance, target, ease: option(key.ease, ["smooth", "linear", "in", "out"], "smooth", `${heading} cameraPath ease`) };
  });
}

function normalizeCompanions(input, layout, heading) {
  if (input === undefined) return undefined;
  if (layout !== "hierarchy" || !Array.isArray(input) || input.length > 2) {
    throw new Error(`${heading} companions 仅用于 hierarchy，最多两个。`);
  }
  return input.map((item, index) => {
    if (!item?.model) throw new Error(`${heading} companions 第 ${index + 1} 项缺少 model。`);
    const at = item.at ?? (.36 + index * .19);
    if (!Number.isFinite(at) || at < 0 || at > .77) throw new Error(`${heading} companions at 须在 0 至 .77。`);
    return { model: normalizeModel(item.model, null, `${heading} companions`), at,
      entrance: option(item.entrance, ["drop", "gather", "present"], "drop", `${heading} companions entrance`) };
  });
}

export function buildPlan({ text, shots: inputShots, duration, palette, width = 1920, height = 1080 } = {}) {
  if (typeof text !== "string" || !text.trim()) throw new Error("缺少本次用户文案 text。");
  if (![width, height].every(value => Number.isInteger(value) && value >= 128 && value <= 4096 && value % 2 === 0)) {
    throw new Error("宽高各须为 128 至 4096 的偶数像素，可任意组合画幅。");
  }
  if (inputShots !== undefined && (!Array.isArray(inputShots) || inputShots.length < 1)) throw new Error("shots 须为非空数组。");
  const source = text.trim();
  const shots = (inputShots || autoShots(source)).map((shot, index) => {
    const heading = `镜头 ${index + 1}`;
    if (!shot || typeof shot !== "object" || Array.isArray(shot)) throw new Error(`${heading} 须为对象。`);
    const action = option(shot.action, actions, "reveal", heading + " action");
    const evidence = typeof shot.source === "string" ? shot.source.trim() : "";
    if (typeof evidence !== "string" || !evidence || !source.includes(evidence)) {
      throw new Error(`${heading} source 须是本次文案里的连续原文。`);
    }
    if (shot.duration !== undefined && (!Number.isFinite(shot.duration) || shot.duration <= 0)) {
      throw new Error(`${heading} duration 须为正秒数。`);
    }
    const label = typeof shot.label === "string" ? shot.label.trim() : "";
    if (Array.from(label).length > 28) throw new Error(`${heading} label 最多 28 个字符。`);
    const surface = option(shot.surface, surfaces, "records", heading + " surface");
    const layout = option(shot.layout, ["auto", "across", "depth", "hierarchy"], "auto", heading + " layout");
    if (layout !== "auto" && !layoutActions[layout].includes(action)) throw new Error(`${heading} ${action} 不支持 ${layout} 布局。`);
    if (layout === "hierarchy" && shot.secondary != null) throw new Error(`${heading} 层级构图请用 companions 声明辅助物。`);
    if (shot.count !== undefined && (action !== "field" || surface === "records"
      || !Number.isInteger(shot.count) || shot.count < 1 || shot.count > 800)) {
      throw new Error(`${heading} count 仅用于 tiles 或 beacons 的 field，范围 1 至 800。`);
    }
    return { source: evidence, action, camera: option(shot.camera, cameras, defaultCamera[action], heading + " camera"),
      subject: normalizeModel(shot.subject, "beacon", heading + " subject"),
      secondary: normalizeModel(shot.secondary, null, heading + " secondary"),
      result: normalizeModel(shot.result, null, heading + " result"),
      layout, effects: normalizeEffects(shot.effects, action, heading),
      companions: normalizeCompanions(shot.companions, layout, heading),
      cameraPath: normalizeCameraPath(shot.cameraPath, heading),
      entry: option(shot.entry, ["present", "gather"], undefined, heading + " entry"),
      transition: option(shot.transition, ["fade", "cut", "match"], undefined, heading + " transition"),
      label, duration: shot.duration ?? durationWeight[action], stage: Boolean(shot.stage), surface, count: shot.count };
  });
  if (shots.length > maxShots) throw new Error(`一个单元最多 ${maxShots} 个镜头，请按段落拆分长稿。`);
  const originalLength = shots.reduce((sum, shot) => sum + shot.duration, 0);
  const total = duration ?? Number(Math.min(originalLength, 600).toFixed(6));
  if (!Number.isFinite(total) || total < 0.5 || total > 600) throw new Error("成片时长支持 0.5 至 600 秒。");
  if (total / shots.length < 0.5) throw new Error("每秒最多两个镜头，请合并信息点或延长单元。");
  let cursor = 0;
  shots.forEach((shot, index) => {
    const start = cursor;
    cursor += total * shot.duration / originalLength;
    shot.start = Number(start.toFixed(6));
    shot.end = index === shots.length - 1 ? total : Number(cursor.toFixed(6));
    if (shot.end - shot.start < 0.24) throw new Error(`镜头 ${index + 1} 短于 0.24 秒，请调整时长权重。`);
  });
  return { text: source, duration: total, width, height, palette: option(palette, palettes, "ion", "palette"), shots };
}
