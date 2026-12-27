import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const templatePath = path.join(projectRoot, "index.template.html");
const paramsPath = path.join(projectRoot, "params", "current.json");
const outputPath = path.join(projectRoot, "index.html");
const vendorPath = path.join(
  projectRoot,
  "assets",
  "vendor",
  "gsap",
  "gsap-3.14.2.min.js",
);
const threeVendorPath = path.join(
  projectRoot,
  "assets",
  "vendor",
  "three",
  "three.module.min.js",
);
const threeCoreVendorPath = path.join(
  projectRoot,
  "assets",
  "vendor",
  "three",
  "three.core.min.js",
);
const css3dVendorPath = path.join(
  projectRoot,
  "assets",
  "vendor",
  "three",
  "addons",
  "renderers",
  "CSS3DRenderer.js",
);
const scene3dPath = path.join(projectRoot, "scripts", "scene-3d.js");

const expectedIcons = {
  platform: "assets/icons/transparent/platform.png",
  user: "assets/icons/transparent/user.png",
  rider: "assets/icons/transparent/rider.png",
  restaurant: "assets/icons/transparent/restaurant.png",
  aiDelivery: "assets/icons/transparent/ai-delivery.png",
};

function fail(message) {
  throw new Error(`[build-composition] ${message}`);
}

function requireObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(`${label} must be an object.`);
  }
}

function requireText(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    fail(`${label} must be a non-empty string.`);
  }
}

function requireNumber(value, label) {
  if (!Number.isFinite(value)) {
    fail(`${label} must be a finite number.`);
  }
}

function textLength(value) {
  return Array.from(value.replace(/\s/g, "")).length;
}

function assertInsideProject(relativePath, label) {
  requireText(relativePath, label);
  if (path.isAbsolute(relativePath)) {
    fail(`${label} must be relative to the HyperFrames project.`);
  }
  const absolutePath = path.resolve(projectRoot, relativePath);
  const relativeToRoot = path.relative(projectRoot, absolutePath);
  if (
    relativeToRoot === "" ||
    relativeToRoot.startsWith(`..${path.sep}`) ||
    relativeToRoot === ".." ||
    path.isAbsolute(relativeToRoot)
  ) {
    fail(`${label} resolves outside the HyperFrames project.`);
  }
  return absolutePath;
}

function validateParams(params) {
  requireObject(params, "params");
  requireObject(params.composition, "composition");
  requireObject(params.disruption, "disruption");
  requireObject(params.finalTransformation, "finalTransformation");
  requireObject(params.timings, "timings");
  requireText(params.topic, "topic");

  const composition = params.composition;
  const exactComposition = {
    id: "main",
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 38,
  };
  for (const [key, expected] of Object.entries(exactComposition)) {
    if (composition[key] !== expected) {
      fail(`composition.${key} must be ${JSON.stringify(expected)}.`);
    }
  }
  for (const key of ["background", "surface", "accent", "foreground", "muted"]) {
    requireText(composition[key], `composition.${key}`);
    if (!/^#[0-9a-f]{6}$/i.test(composition[key])) {
      fail(`composition.${key} must be a six-digit hex color.`);
    }
  }

  if (!Array.isArray(params.coreNodes) || params.coreNodes.length !== 3) {
    fail("coreNodes must contain the three opening noun cards for this composition.");
  }
  const coreNodeIds = new Set();
  params.coreNodes.forEach((node, index) => {
    requireObject(node, `coreNodes[${index}]`);
    for (const key of ["id", "name", "summary", "icon"]) {
      requireText(node[key], `coreNodes[${index}].${key}`);
    }
    if (coreNodeIds.has(node.id)) {
      fail(`coreNodes contains duplicate id ${node.id}.`);
    }
    coreNodeIds.add(node.id);
    if (textLength(node.name) < 2 || textLength(node.name) > 8) {
      fail(`coreNodes[${index}].name must contain 2 to 8 Chinese characters.`);
    }
    if (node.emphasis !== undefined) {
      requireText(node.emphasis, `coreNodes[${index}].emphasis`);
      if (textLength(node.emphasis) > 4) {
        fail(`coreNodes[${index}].emphasis must not exceed 4 Chinese characters.`);
      }
    }
    assertInsideProject(node.icon, `coreNodes[${index}].icon`);
  });
  for (const id of ["user", "platform", "rider"]) {
    if (!coreNodeIds.has(id)) {
      fail(`coreNodes must include id ${id}.`);
    }
  }

  if (
    !Array.isArray(params.supportingNodes) ||
    params.supportingNodes.length !== 1 ||
    params.supportingNodes[0]?.id !== "restaurant"
  ) {
    fail("supportingNodes must contain the restaurant supporting card.");
  }
  const restaurant = params.supportingNodes[0];
  for (const key of ["id", "name", "summary", "icon"]) {
    requireText(restaurant[key], `supportingNodes[0].${key}`);
  }
  assertInsideProject(restaurant.icon, "supportingNodes[0].icon");

  if (!Array.isArray(params.relations) || params.relations.length !== 3) {
    fail("relations must contain exactly three directed entries.");
  }
  params.relations.forEach((relation, index) => {
    requireObject(relation, `relations[${index}]`);
    for (const key of ["from", "to", "label"]) {
      requireText(relation[key], `relations[${index}].${key}`);
    }
    if (!coreNodeIds.has(relation.from) || !coreNodeIds.has(relation.to)) {
      fail(`relations[${index}] references an unknown core node.`);
    }
    if (textLength(relation.label) < 2 || textLength(relation.label) > 6) {
      fail(`relations[${index}].label must contain 2 to 6 Chinese characters.`);
    }
  });

  requireText(params.emphasisWord, "emphasisWord");
  if (textLength(params.emphasisWord) < 2 || textLength(params.emphasisWord) > 4) {
    fail("emphasisWord must contain 2 to 4 Chinese characters.");
  }

  if (!Array.isArray(params.premises) || params.premises.length !== 3) {
    fail("premises must contain exactly three circumference entries.");
  }
  params.premises.forEach((premise, index) => {
    requireObject(premise, `premises[${index}]`);
    for (const key of ["title", "detail"]) {
      requireText(premise[key], `premises[${index}].${key}`);
    }
    if (textLength(premise.title) < 2 || textLength(premise.title) > 7) {
      fail(`premises[${index}].title must contain 2 to 7 Chinese characters.`);
    }
    if (textLength(premise.detail) > 22) {
      fail(`premises[${index}].detail must not exceed 22 Chinese characters.`);
    }
  });

  for (const key of ["title", "detail", "icon"]) {
    requireText(params.disruption[key], `disruption.${key}`);
  }
  assertInsideProject(params.disruption.icon, "disruption.icon");
  if (
    !Array.isArray(params.disruption.technologyTags) ||
    params.disruption.technologyTags.length !== 3
  ) {
    fail("disruption.technologyTags must contain exactly three short labels.");
  }
  params.disruption.technologyTags.forEach((label, index) => {
    requireText(label, `disruption.technologyTags[${index}]`);
    if (textLength(label) < 2 || textLength(label) > 7) {
      fail(`disruption.technologyTags[${index}] must contain 2 to 7 characters.`);
    }
  });
  if (
    !Array.isArray(params.disruption.changedPremises) ||
    params.disruption.changedPremises.length !== params.premises.length
  ) {
    fail("disruption.changedPremises must match the number of premises.");
  }
  params.disruption.changedPremises.forEach((label, index) =>
    requireText(label, `disruption.changedPremises[${index}]`),
  );

  for (const key of ["from", "to"]) {
    requireText(params.finalTransformation[key], `finalTransformation.${key}`);
    if (textLength(params.finalTransformation[key]) > 10) {
      fail(`finalTransformation.${key} must not exceed 10 Chinese characters.`);
    }
  }

  const orderedTimingKeys = [
    "userIn",
    "riderIn",
    "deliveryIn",
    "platformIn",
    "feeIn",
    "incomeIn",
    "detailIn",
    "enclosureStart",
    "enclosureEnd",
    "premiseTitleIn",
    "premiseTitleOut",
    "premiseOneIn",
    "premiseTwoIn",
    "premiseThreeIn",
    "tourEnd",
    "aiIn",
    "technologyOneIn",
    "technologyTwoIn",
    "technologyThreeIn",
    "premisesReplace",
    "oldModelBreak",
    "finalRelationIn",
    "finalTextIn",
  ];
  let previous = -Infinity;
  for (const key of orderedTimingKeys) {
    requireNumber(params.timings[key], `timings.${key}`);
    if (params.timings[key] < previous) {
      fail(`timings.${key} must not precede the prior beat.`);
    }
    previous = params.timings[key];
  }
  if (params.timings.finalTextIn >= composition.duration) {
    fail("final text must enter before the composition ends.");
  }
}

function normalizeParams(params) {
  const core = Object.fromEntries(params.coreNodes.map((node) => [node.id, node]));
  const restaurant = params.supportingNodes.find((node) => node.id === "restaurant");
  const relationIds = ["fee", "income", "delivery"];
  const premiseIds = ["speed", "labor", "alternative"];
  const premiseAngles = [150, -90, 30];
  return {
    composition: params.composition,
    icons: {
      user: core.user.icon,
      platform: core.platform.icon,
      rider: core.rider.icon,
      restaurant: restaurant.icon,
      aiDelivery: params.disruption.icon,
    },
    nodes: {
      user: { label: core.user.name, role: core.user.summary },
      platform: {
        label: core.platform.name,
        role: core.platform.summary,
        detail: core.platform.emphasis || params.emphasisWord,
      },
      rider: { label: core.rider.name, role: core.rider.summary },
      restaurant: { label: restaurant.name, role: restaurant.summary },
      aiDelivery: {
        label: params.disruption.title,
        role: params.disruption.detail,
      },
    },
    relationships: params.relations.map((relation, index) => ({
      id: relationIds[index],
      ...relation,
    })),
    premisesTitle: `${params.premises.length}个要点`,
    premises: params.premises.map((premise, index) => ({
      id: premiseIds[index],
      label: premise.title,
      summary: premise.detail,
      replacement: params.disruption.changedPremises[index],
      angleDeg: premiseAngles[index],
    })),
    disruption: {
      label: params.disruption.title,
      technologies: params.disruption.technologyTags,
    },
    finalRelation: {
      from: core.rider.name,
      to: params.disruption.title,
      transition: `${params.finalTransformation.from} → ${params.finalTransformation.to}`,
    },
    timings: params.timings,
  };
}

function replaceTemplate(template, runtimeParams) {
  const replacements = {
    "{{COMPOSITION_ATTRIBUTE}}": "composition-id",
    "{{WIDTH}}": String(runtimeParams.composition.width),
    "{{HEIGHT}}": String(runtimeParams.composition.height),
    "{{FPS}}": String(runtimeParams.composition.fps),
    "{{DURATION}}": String(runtimeParams.composition.duration),
    "{{BACKGROUND}}": runtimeParams.composition.background,
    "{{SURFACE}}": runtimeParams.composition.surface,
    "{{ACCENT}}": runtimeParams.composition.accent,
    "{{FOREGROUND}}": runtimeParams.composition.foreground,
    "{{MUTED}}": runtimeParams.composition.muted,
    "{{ICON_USER}}": runtimeParams.icons.user,
    "{{ICON_PLATFORM}}": runtimeParams.icons.platform,
    "{{ICON_RIDER}}": runtimeParams.icons.rider,
    "{{ICON_RESTAURANT}}": runtimeParams.icons.restaurant,
    "{{ICON_AI_DELIVERY}}": runtimeParams.icons.aiDelivery,
    "{{PARAMS_JSON}}": JSON.stringify(runtimeParams, null, 2).replaceAll(
      "<",
      "\\u003c",
    ),
  };
  let output = template;
  for (const [marker, value] of Object.entries(replacements)) {
    if (!output.includes(marker)) {
      fail(`Template marker ${marker} is missing.`);
    }
    output = output.replaceAll(marker, value);
  }
  const leftovers = output.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (leftovers) {
    fail(`Unresolved template markers: ${[...new Set(leftovers)].join(", ")}`);
  }
  return output;
}

function pngHasTransparency(buffer) {
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(pngSignature)) {
    return { isPng: false, hasTransparency: false };
  }
  const colorType = buffer[25];
  const directAlpha = colorType === 4 || colorType === 6;
  let offset = 8;
  let hasTransparencyChunk = false;
  while (offset + 12 <= buffer.length) {
    const chunkLength = buffer.readUInt32BE(offset);
    const chunkType = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    if (chunkType === "tRNS") {
      hasTransparencyChunk = true;
    }
    offset += 12 + chunkLength;
    if (chunkType === "IEND") {
      break;
    }
  }
  return {
    isPng: true,
    hasTransparency: directAlpha || hasTransparencyChunk,
  };
}

async function validateRequiredFiles(params) {
  const problems = [];
  try {
    const vendorStat = await stat(vendorPath);
    if (!vendorStat.isFile() || vendorStat.size === 0) {
      problems.push("assets/vendor/gsap/gsap-3.14.2.min.js is not a readable file.");
    }
  } catch {
    problems.push("assets/vendor/gsap/gsap-3.14.2.min.js is missing.");
  }

  for (const [absolutePath, relativePath] of [
    [threeVendorPath, "assets/vendor/three/three.module.min.js"],
    [threeCoreVendorPath, "assets/vendor/three/three.core.min.js"],
    [
      css3dVendorPath,
      "assets/vendor/three/addons/renderers/CSS3DRenderer.js",
    ],
    [scene3dPath, "scripts/scene-3d.js"],
  ]) {
    try {
      const fileStat = await stat(absolutePath);
      if (!fileStat.isFile() || fileStat.size === 0) {
        problems.push(`${relativePath} is not a readable file.`);
      }
    } catch {
      problems.push(`${relativePath} is missing.`);
    }
  }

  for (const [key, relativePath] of Object.entries(params.icons)) {
    const absolutePath = assertInsideProject(relativePath, `icons.${key}`);
    try {
      const fileStat = await stat(absolutePath);
      if (!fileStat.isFile() || fileStat.size === 0) {
        problems.push(`${relativePath} is not a non-empty file.`);
        continue;
      }
      const bytes = await readFile(absolutePath);
      const png = pngHasTransparency(bytes);
      if (!png.isPng) {
        problems.push(`${relativePath} is not a real PNG file.`);
      } else if (!png.hasTransparency) {
        problems.push(`${relativePath} has no alpha channel or transparency chunk.`);
      }
    } catch {
      problems.push(`${relativePath} is missing.`);
    }
  }

  if (problems.length > 0) {
    fail(
      [
        "The source index.html was emitted, but the composition is not renderable.",
        "Required local transparent PNG assets failed validation:",
        ...problems.map((problem) => `- ${problem}`),
        "Generate and key the five approved AI icon images; do not substitute SVG, emoji, CSS drawings, or placeholders.",
      ].join("\n"),
    );
  }
}

const [templateText, paramsText] = await Promise.all([
  readFile(templatePath, "utf8"),
  readFile(paramsPath, "utf8"),
]);
const params = JSON.parse(paramsText);
validateParams(params);
const runtimeParams = normalizeParams(params);
const output = replaceTemplate(templateText, runtimeParams);
await validateRequiredFiles(runtimeParams);
await writeFile(outputPath, output, "utf8");

console.log(
  `[build-composition] Built index.html (${params.composition.width}x${params.composition.height}, ${params.composition.fps}fps, ${params.composition.duration}s).`,
);
