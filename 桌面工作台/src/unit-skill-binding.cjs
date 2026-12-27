"use strict";

const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const path = require("node:path");

const UNIT_SKILL_BINDING_FILENAME = "原子化技能绑定.cjs";
const UNIT_SKILL_BINDING_JSON_BEGIN = "/* UNIT_SKILL_BINDING_JSON_BEGIN */";
const UNIT_SKILL_BINDING_JSON_END = "/* UNIT_SKILL_BINDING_JSON_END */";
const UNIT_SKILL_BINDING_SCHEMA_VERSION = 3;
const LEGACY_UNIT_SKILL_BINDING_SCHEMA_VERSION = 2;
const MAX_BINDING_PROGRAM_BYTES = 8 * 1024 * 1024;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const STABLE_SKILL_ID_PATTERN = /^[a-f0-9]{24}$/;
const PRESENTATION_MODES = new Set(["generated_animation", "talking_head", "provided_video"]);

function invalid(message) {
  const error = new Error(`Unit skill binding invalid: ${message}`);
  error.code = "ERR_UNIT_SKILL_BINDING_INVALID";
  return error;
}

function isPlainRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requireRecord(value, label) {
  if (!isPlainRecord(value)) throw invalid(`${label} must be a plain object`);
  return value;
}

function requireNonEmptyString(value, label) {
  if (typeof value !== "string" || !value.trim()) throw invalid(`${label} must be a non-empty string`);
  return value;
}

function requireExactKeys(value, expectedKeys, label) {
  const expected = new Set(expectedKeys);
  for (const key of Object.keys(value)) {
    if (!expected.has(key)) throw invalid(`${label} contains unsupported field ${JSON.stringify(key)}`);
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(value, key)) throw invalid(`${label} is missing field ${JSON.stringify(key)}`);
  }
}

function sha256Text(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}

function canonicalJson(value, ancestors = new Set(), label = "value") {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw invalid(`${label} contains a non-finite number`);
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value !== "object") throw invalid(`${label} contains a non-JSON value`);
  if (ancestors.has(value)) throw invalid(`${label} contains a circular reference`);

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index)) throw invalid(`${label} contains a sparse array`);
      }
      return `[${value.map((entry, index) => canonicalJson(entry, ancestors, `${label}[${index}]`)).join(",")}]`;
    }
    requireRecord(value, label);
    if (Object.getOwnPropertySymbols(value).length) throw invalid(`${label} contains symbol keys`);
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key], ancestors, `${label}.${key}`)}`);
    return `{${entries.join(",")}}`;
  } finally {
    ancestors.delete(value);
  }
}

function cloneJsonValue(value, label) {
  return JSON.parse(canonicalJson(value, new Set(), label));
}

function bindingWithoutHash(binding) {
  const result = Object.create(null);
  for (const key of Object.keys(binding)) {
    if (key !== "bindingHash") result[key] = binding[key];
  }
  return result;
}

function computeBindingHash(binding) {
  return sha256Text(canonicalJson(bindingWithoutHash(binding), new Set(), "binding"));
}

function normalizedValidationOptions(options) {
  if (options === undefined || options === null) return {};
  if (typeof options === "string") return { narration: options };
  return requireRecord(options, "validation options");
}

function normalizedSkillDescriptor(value, label, includeApplications) {
  const skill = requireRecord(value, label);
  const normalized = {
    id: skill.id,
    skillRoot: skill.skillRoot,
    relativeSkillRoot: skill.relativeSkillRoot,
    skillPath: skill.skillPath,
    skillEntrySha256: skill.skillEntrySha256,
    title: skill.title,
    referenceVideos: cloneJsonValue(skill.referenceVideos, `${label}.referenceVideos`),
  };
  if (includeApplications) {
    if (!Array.isArray(skill.applications)) throw invalid(`${label}.applications must be an array`);
    normalized.applications = skill.applications.map((application, index) => {
      requireRecord(application, `${label}.applications[${index}]`);
      return {
        segmentId: application.segmentId,
        start: application.start,
        end: application.end,
        text: application.text,
      };
    });
  }
  return normalized;
}

function createUnitSkillBinding(input) {
  const source = requireRecord(input, "input");
  const narration = requireNonEmptyString(source.narration, "input.narration");
  requireNonEmptyString(source.projectId, "input.projectId");
  requireNonEmptyString(source.unitId, "input.unitId");
  if (!Array.isArray(source.ownership)) throw invalid("input.ownership must be an array");
  if (!Array.isArray(source.renderJobs)) throw invalid("input.renderJobs must be an array");

  const narrationSha256 = sha256Text(narration);
  if (Object.hasOwn(source, "narrationSha256") && source.narrationSha256 !== narrationSha256) {
    throw invalid("input.narrationSha256 does not match input.narration");
  }

  const binding = {
    schemaVersion: UNIT_SKILL_BINDING_SCHEMA_VERSION,
    projectId: source.projectId,
    unitId: source.unitId,
    narrationSha256,
    ownership: source.ownership.map((entry, index) => {
      const segment = requireRecord(entry, `input.ownership[${index}]`);
      const text = Object.hasOwn(segment, "text")
        ? segment.text
        : Number.isSafeInteger(segment.start) && Number.isSafeInteger(segment.end)
          ? narration.slice(segment.start, segment.end)
          : segment.text;
      const textSha256 = Object.hasOwn(segment, "textSha256") ? segment.textSha256 : sha256Text(text);
      const normalized = {
        segmentId: segment.segmentId,
        start: segment.start,
        end: segment.end,
        text,
        textSha256,
        presentationMode: Object.hasOwn(segment, "presentationMode")
          ? segment.presentationMode
          : "generated_animation",
        groupId: segment.groupId,
        renderJobId: segment.renderJobId,
      };
      if (Object.hasOwn(segment, "intentId")) normalized.intentId = segment.intentId;
      return normalized;
    }),
    renderJobs: source.renderJobs.map((entry, index) => {
      const job = requireRecord(entry, `input.renderJobs[${index}]`);
      if (!Array.isArray(job.supportSkills)) throw invalid(`input.renderJobs[${index}].supportSkills must be an array`);
      return {
        renderJobId: job.renderJobId,
        groupId: job.groupId,
        primarySkill: normalizedSkillDescriptor(job.primarySkill, `input.renderJobs[${index}].primarySkill`, false),
        supportSkills: job.supportSkills.map((skill, skillIndex) => normalizedSkillDescriptor(
          skill,
          `input.renderJobs[${index}].supportSkills[${skillIndex}]`,
          true,
        )),
      };
    }),
  };

  binding.bindingHash = computeBindingHash(binding);
  return validateUnitSkillBinding(binding, { narration });
}

function validateSkillDescriptor(skill, label, includeApplications) {
  requireRecord(skill, label);
  requireExactKeys(
    skill,
    includeApplications
      ? ["id", "skillRoot", "relativeSkillRoot", "skillPath", "skillEntrySha256", "title", "referenceVideos", "applications"]
      : ["id", "skillRoot", "relativeSkillRoot", "skillPath", "skillEntrySha256", "title", "referenceVideos"],
    label,
  );

  requireNonEmptyString(skill.id, `${label}.id`);
  if (!STABLE_SKILL_ID_PATTERN.test(skill.id)) throw invalid(`${label}.id must be a 24-character stable hexadecimal id`);
  requireNonEmptyString(skill.skillRoot, `${label}.skillRoot`);
  if (!path.isAbsolute(skill.skillRoot)) throw invalid(`${label}.skillRoot must be absolute`);
  requireNonEmptyString(skill.relativeSkillRoot, `${label}.relativeSkillRoot`);
  if (path.isAbsolute(skill.relativeSkillRoot)
    || skill.relativeSkillRoot.split(/[\\/]+/).some((part) => part === "..")) {
    throw invalid(`${label}.relativeSkillRoot must be a safe relative path`);
  }
  requireNonEmptyString(skill.skillPath, `${label}.skillPath`);
  if (!path.isAbsolute(skill.skillPath)) throw invalid(`${label}.skillPath must be absolute`);
  if (path.basename(skill.skillPath).toLowerCase() !== "skill.md") {
    throw invalid(`${label}.skillPath must point to SKILL.md`);
  }
  if (path.dirname(path.resolve(skill.skillPath)).toLowerCase() !== path.resolve(skill.skillRoot).toLowerCase()) {
    throw invalid(`${label}.skillPath must be the SKILL.md inside skillRoot`);
  }
  requireNonEmptyString(skill.skillEntrySha256, `${label}.skillEntrySha256`);
  if (!SHA256_PATTERN.test(skill.skillEntrySha256)) throw invalid(`${label}.skillEntrySha256 must be lowercase SHA-256`);
  requireNonEmptyString(skill.title, `${label}.title`);
  if (!Array.isArray(skill.referenceVideos)) throw invalid(`${label}.referenceVideos must be an explicit array`);
  skill.referenceVideos.forEach((reference, index) => {
    requireRecord(reference, `${label}.referenceVideos[${index}]`);
    canonicalJson(reference, new Set(), `${label}.referenceVideos[${index}]`);
  });
  if (includeApplications) {
    if (!Array.isArray(skill.applications) || !skill.applications.length) {
      throw invalid(`${label}.applications must contain at least one bounded application`);
    }
  }
}

function validateUnitSkillBinding(value, rawOptions) {
  const options = normalizedValidationOptions(rawOptions);
  const binding = requireRecord(value, "binding");
  requireExactKeys(
    binding,
    ["schemaVersion", "projectId", "unitId", "narrationSha256", "ownership", "renderJobs", "bindingHash"],
    "binding",
  );
  if (binding.schemaVersion !== UNIT_SKILL_BINDING_SCHEMA_VERSION) {
    throw invalid(`binding.schemaVersion must be ${UNIT_SKILL_BINDING_SCHEMA_VERSION}`);
  }
  requireNonEmptyString(binding.projectId, "binding.projectId");
  requireNonEmptyString(binding.unitId, "binding.unitId");
  if (options.expectedProjectId !== undefined && binding.projectId !== options.expectedProjectId) {
    throw invalid("binding.projectId does not match the expected project");
  }
  if (options.expectedUnitId !== undefined && binding.unitId !== options.expectedUnitId) {
    throw invalid("binding.unitId does not match the expected Unit");
  }
  requireNonEmptyString(binding.narrationSha256, "binding.narrationSha256");
  if (!SHA256_PATTERN.test(binding.narrationSha256)) throw invalid("binding.narrationSha256 must be lowercase SHA-256");
  requireNonEmptyString(binding.bindingHash, "binding.bindingHash");
  if (!SHA256_PATTERN.test(binding.bindingHash)) throw invalid("binding.bindingHash must be lowercase SHA-256");

  if (!Array.isArray(binding.renderJobs)) throw invalid("binding.renderJobs must be an array");
  const jobsById = new Map();
  const jobsByGroup = new Map();
  binding.renderJobs.forEach((job, index) => {
    const label = `binding.renderJobs[${index}]`;
    requireRecord(job, label);
    requireExactKeys(job, ["renderJobId", "groupId", "primarySkill", "supportSkills"], label);
    requireNonEmptyString(job.renderJobId, `${label}.renderJobId`);
    requireNonEmptyString(job.groupId, `${label}.groupId`);
    if (jobsById.has(job.renderJobId)) throw invalid(`duplicate renderJobId ${JSON.stringify(job.renderJobId)}`);
    if (jobsByGroup.has(job.groupId)) throw invalid(`group ${JSON.stringify(job.groupId)} has more than one render job`);
    validateSkillDescriptor(job.primarySkill, `${label}.primarySkill`, false);
    if (!Array.isArray(job.supportSkills)) throw invalid(`${label}.supportSkills must be an array`);
    const supportIds = new Set();
    job.supportSkills.forEach((skill, skillIndex) => {
      const skillLabel = `${label}.supportSkills[${skillIndex}]`;
      validateSkillDescriptor(skill, skillLabel, true);
      if (skill.id === job.primarySkill.id) throw invalid(`${skillLabel} cannot also be the primary skill`);
      if (supportIds.has(skill.id)) throw invalid(`${skillLabel}.id duplicates another support skill in this job`);
      supportIds.add(skill.id);
    });
    jobsById.set(job.renderJobId, job);
    jobsByGroup.set(job.groupId, job);
  });
  const primarySkillIds = new Set(binding.renderJobs.map((job) => job.primarySkill.id));
  for (const job of binding.renderJobs) {
    for (const skill of job.supportSkills) {
      if (primarySkillIds.has(skill.id)) {
        throw invalid(`support skill ${JSON.stringify(skill.id)} cannot be a primary skill in any render job`);
      }
    }
  }

  if (!Array.isArray(binding.ownership) || !binding.ownership.length) {
    throw invalid("binding.ownership must contain at least one segment");
  }
  const segmentsById = new Map();
  const ownedJobIds = new Set();
  let renderJobOwnershipSegments = 0;
  let cursor = 0;
  binding.ownership.forEach((segment, index) => {
    const label = `binding.ownership[${index}]`;
    requireRecord(segment, label);
    const segmentKeys = [
      "segmentId",
      "start",
      "end",
      "text",
      "textSha256",
      "presentationMode",
      "groupId",
      "renderJobId",
    ];
    if (Object.hasOwn(segment, "intentId")) segmentKeys.push("intentId");
    requireExactKeys(segment, segmentKeys, label);
    requireNonEmptyString(segment.segmentId, `${label}.segmentId`);
    if (segmentsById.has(segment.segmentId)) throw invalid(`duplicate segmentId ${JSON.stringify(segment.segmentId)}`);
    if (!Number.isSafeInteger(segment.start) || !Number.isSafeInteger(segment.end)) {
      throw invalid(`${label}.start and end must be safe integers in JS string coordinates`);
    }
    if (segment.start < cursor) throw invalid(`${label} overlaps the previous ownership segment`);
    if (segment.start > cursor) throw invalid(`${label} leaves an ownership gap at JS index ${cursor}`);
    if (segment.end <= segment.start) throw invalid(`${label} must own at least one JS character`);
    if (typeof segment.text !== "string") throw invalid(`${label}.text must be a string`);
    if (segment.text.length !== segment.end - segment.start) {
      throw invalid(`${label}.text length does not match its JS start/end range`);
    }
    requireNonEmptyString(segment.textSha256, `${label}.textSha256`);
    if (!SHA256_PATTERN.test(segment.textSha256) || segment.textSha256 !== sha256Text(segment.text)) {
      throw invalid(`${label}.textSha256 does not match segment.text`);
    }
    if (!PRESENTATION_MODES.has(segment.presentationMode)) {
      throw invalid(`${label}.presentationMode must be generated_animation, talking_head, or provided_video`);
    }
    if (Object.hasOwn(segment, "intentId")
      && segment.intentId !== null
      && typeof segment.intentId !== "string") {
      throw invalid(`${label}.intentId must be a string or null when present`);
    }
    if (segment.presentationMode === "generated_animation") {
      requireNonEmptyString(segment.groupId, `${label}.groupId`);
      requireNonEmptyString(segment.renderJobId, `${label}.renderJobId`);
      const job = jobsById.get(segment.renderJobId);
      if (!job) throw invalid(`${label}.renderJobId does not name a render job`);
      if (job.groupId !== segment.groupId) throw invalid(`${label}.groupId does not match its render job`);
      ownedJobIds.add(segment.renderJobId);
      renderJobOwnershipSegments += 1;
    } else if (segment.presentationMode === "talking_head") {
      if (segment.groupId !== null) throw invalid(`${label}.groupId must be null for talking_head`);
      if (segment.renderJobId !== null) throw invalid(`${label}.renderJobId must be null for talking_head`);
    } else {
      const hasNoRenderJob = segment.groupId === null && segment.renderJobId === null;
      const hasCompleteRenderJob = segment.groupId !== null && segment.renderJobId !== null;
      if (!hasNoRenderJob && !hasCompleteRenderJob) {
        throw invalid(`${label}.provided_video groupId and renderJobId must either both be null or both name a render job`);
      }
      if (hasCompleteRenderJob) {
        requireNonEmptyString(segment.groupId, `${label}.groupId`);
        requireNonEmptyString(segment.renderJobId, `${label}.renderJobId`);
        const job = jobsById.get(segment.renderJobId);
        if (!job) throw invalid(`${label}.renderJobId does not name a render job`);
        if (job.groupId !== segment.groupId) throw invalid(`${label}.groupId does not match its render job`);
        ownedJobIds.add(segment.renderJobId);
        renderJobOwnershipSegments += 1;
      }
    }
    cursor = segment.end;
    segmentsById.set(segment.segmentId, segment);
  });

  if (!binding.renderJobs.length && renderJobOwnershipSegments > 0) {
    throw invalid("binding.renderJobs may be empty only when no ownership segment owns a render job");
  }

  const reconstructedNarration = binding.ownership.map((segment) => segment.text).join("");
  const narration = options.narration === undefined ? reconstructedNarration : options.narration;
  if (typeof narration !== "string" || !narration.length) throw invalid("narration must be a non-empty string");
  if (cursor < narration.length) throw invalid(`binding.ownership leaves a trailing gap at JS index ${cursor}`);
  if (cursor > narration.length) throw invalid("binding.ownership extends beyond the narration JS length");
  binding.ownership.forEach((segment, index) => {
    if (narration.slice(segment.start, segment.end) !== segment.text) {
      throw invalid(`binding.ownership[${index}].text does not exactly match narration`);
    }
  });
  if (reconstructedNarration !== narration) throw invalid("binding.ownership does not reconstruct the complete narration");
  if (binding.narrationSha256 !== sha256Text(narration)) {
    throw invalid("binding.narrationSha256 does not match the complete narration");
  }

  for (const job of binding.renderJobs) {
    if (!ownedJobIds.has(job.renderJobId)) {
      throw invalid(`render job ${JSON.stringify(job.renderJobId)} owns no narration segment`);
    }
    for (const skill of job.supportSkills) {
      skill.applications.forEach((application, index) => {
        const label = `support skill ${JSON.stringify(skill.id)} application[${index}]`;
        requireRecord(application, label);
        requireExactKeys(application, ["segmentId", "start", "end", "text"], label);
        requireNonEmptyString(application.segmentId, `${label}.segmentId`);
        const segment = segmentsById.get(application.segmentId);
        if (!segment) throw invalid(`${label}.segmentId does not name an ownership segment`);
        if (segment.renderJobId === null
          || (segment.presentationMode !== "generated_animation" && segment.presentationMode !== "provided_video")) {
          throw invalid(`${label} may reference only an ownership segment that owns this render job`);
        }
        if (segment.renderJobId !== job.renderJobId) throw invalid(`${label} points outside its render job`);
        if (!Number.isSafeInteger(application.start) || !Number.isSafeInteger(application.end)) {
          throw invalid(`${label}.start and end must be safe integers`);
        }
        if (application.start < segment.start || application.end > segment.end || application.end <= application.start) {
          throw invalid(`${label} is outside ownership segment ${JSON.stringify(segment.segmentId)}`);
        }
        if (typeof application.text !== "string"
          || application.text !== narration.slice(application.start, application.end)) {
          throw invalid(`${label}.text does not exactly match narration`);
        }
      });
    }
  }

  const expectedHash = computeBindingHash(binding);
  if (binding.bindingHash !== expectedHash) throw invalid("binding.bindingHash does not match canonical binding JSON");
  return binding;
}

function renderUnitSkillBindingProgram(binding, options) {
  validateUnitSkillBinding(binding, options);
  const json = JSON.stringify(binding, null, 2);
  return [
    '"use strict";',
    "",
    "const binding =",
    UNIT_SKILL_BINDING_JSON_BEGIN,
    json,
    UNIT_SKILL_BINDING_JSON_END,
    ";",
    "",
    "module.exports = Object.freeze(binding);",
    "",
  ].join("\n");
}

function extractMarkedJson(programText) {
  if (typeof programText !== "string") throw invalid("binding program must be text");
  const begin = programText.indexOf(UNIT_SKILL_BINDING_JSON_BEGIN);
  const end = programText.indexOf(UNIT_SKILL_BINDING_JSON_END);
  if (begin < 0 || end < 0 || end <= begin) throw invalid("binding program is missing its JSON markers");
  if (programText.indexOf(UNIT_SKILL_BINDING_JSON_BEGIN, begin + UNIT_SKILL_BINDING_JSON_BEGIN.length) >= 0
    || programText.indexOf(UNIT_SKILL_BINDING_JSON_END, end + UNIT_SKILL_BINDING_JSON_END.length) >= 0) {
    throw invalid("binding program must contain exactly one JSON marker pair");
  }
  return programText.slice(begin + UNIT_SKILL_BINDING_JSON_BEGIN.length, end).trim();
}

function migrateLegacyV2Binding(binding, options) {
  requireRecord(binding, "binding");
  requireExactKeys(
    binding,
    ["schemaVersion", "projectId", "unitId", "narrationSha256", "ownership", "renderJobs", "bindingHash"],
    "binding",
  );
  if (binding.schemaVersion !== LEGACY_UNIT_SKILL_BINDING_SCHEMA_VERSION) {
    throw invalid(`binding.schemaVersion must be ${UNIT_SKILL_BINDING_SCHEMA_VERSION}`);
  }
  if (!Array.isArray(binding.ownership)) throw invalid("binding.ownership must be an array");
  binding.ownership.forEach((segment, index) => {
    const label = `binding.ownership[${index}]`;
    requireRecord(segment, label);
    requireExactKeys(
      segment,
      ["segmentId", "start", "end", "text", "textSha256", "groupId", "renderJobId"],
      label,
    );
  });
  requireNonEmptyString(binding.bindingHash, "binding.bindingHash");
  if (!SHA256_PATTERN.test(binding.bindingHash)) {
    throw invalid("binding.bindingHash must be lowercase SHA-256");
  }
  const legacyExpectedHash = computeBindingHash(binding);
  if (binding.bindingHash !== legacyExpectedHash) {
    throw invalid("binding.bindingHash does not match canonical binding JSON");
  }

  const migrated = cloneJsonValue(binding, "legacy binding");
  migrated.schemaVersion = UNIT_SKILL_BINDING_SCHEMA_VERSION;
  migrated.ownership = migrated.ownership.map((segment) => ({
    ...segment,
    presentationMode: "generated_animation",
  }));
  migrated.bindingHash = computeBindingHash(migrated);
  return validateUnitSkillBinding(migrated, options);
}

function parseUnitSkillBindingProgram(programText, options) {
  const json = extractMarkedJson(programText);
  let binding;
  try {
    binding = JSON.parse(json);
  } catch (error) {
    throw invalid(`marked binding payload is not JSON: ${error.message}`);
  }
  if (binding?.schemaVersion === LEGACY_UNIT_SKILL_BINDING_SCHEMA_VERSION) {
    return migrateLegacyV2Binding(binding, options);
  }
  return validateUnitSkillBinding(binding, options);
}

function resolveBindingPath(targetPath) {
  requireNonEmptyString(targetPath, "binding target path");
  const resolved = path.resolve(targetPath);
  if (path.extname(resolved).toLowerCase() === ".cjs") {
    if (path.basename(resolved) !== UNIT_SKILL_BINDING_FILENAME) {
      throw invalid(`binding program filename must be ${UNIT_SKILL_BINDING_FILENAME}`);
    }
    return resolved;
  }
  return path.join(resolved, UNIT_SKILL_BINDING_FILENAME);
}

async function atomicWriteFile(targetPath, content) {
  const folder = path.dirname(targetPath);
  await fsp.mkdir(folder, { recursive: true });
  const suffix = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const temporaryPath = path.join(folder, `.${path.basename(targetPath)}.${suffix}.tmp`);
  const backupPath = path.join(folder, `.${path.basename(targetPath)}.${suffix}.bak`);
  let backedUp = false;
  let installed = false;
  const handle = await fsp.open(temporaryPath, "wx", 0o600);
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    const existing = await fsp.lstat(targetPath).catch((error) => {
      if (error?.code === "ENOENT") return null;
      throw error;
    });
    if (existing) {
      if (!existing.isFile() || existing.isSymbolicLink()) {
        throw invalid(`binding output target is not a regular file: ${targetPath}`);
      }
      await fsp.rename(targetPath, backupPath);
      backedUp = true;
    }
    await fsp.rename(temporaryPath, targetPath);
    installed = true;
    if (backedUp) await fsp.rm(backupPath, { force: true }).catch(() => {});
  } catch (error) {
    if (backedUp && !installed) {
      const targetExists = await fsp.lstat(targetPath).catch(() => null);
      if (!targetExists) await fsp.rename(backupPath, targetPath).catch(() => {});
    }
    throw error;
  } finally {
    await fsp.rm(temporaryPath, { force: true }).catch(() => {});
  }
}

async function writeUnitSkillBinding(targetPath, binding, options) {
  const bindingPath = resolveBindingPath(targetPath);
  const program = renderUnitSkillBindingProgram(binding, options);
  await atomicWriteFile(bindingPath, program);
  return bindingPath;
}

async function loadUnitSkillBinding(targetPath, options) {
  const bindingPath = resolveBindingPath(targetPath);
  const stat = await fsp.lstat(bindingPath).catch((error) => {
    if (error?.code === "ENOENT") throw invalid(`binding program does not exist: ${bindingPath}`);
    throw error;
  });
  if (!stat.isFile() || stat.isSymbolicLink()) throw invalid(`binding program is not a regular file: ${bindingPath}`);
  if (stat.size > MAX_BINDING_PROGRAM_BYTES) throw invalid("binding program is too large");
  const program = await fsp.readFile(bindingPath, "utf8");
  return parseUnitSkillBindingProgram(program, options);
}

function skillPreviewsFromBinding(binding, options) {
  validateUnitSkillBinding(binding, options);
  const segmentsByJob = new Map();
  for (const segment of binding.ownership) {
    if (segment.renderJobId === null) continue;
    const segmentIds = segmentsByJob.get(segment.renderJobId) || [];
    segmentIds.push(segment.segmentId);
    segmentsByJob.set(segment.renderJobId, segmentIds);
  }
  const previews = [];
  for (const job of binding.renderJobs) {
    const ownershipSegmentIds = [...(segmentsByJob.get(job.renderJobId) || [])];
    const addPreview = (skill, role) => {
      previews.push({
        previewId: `${job.renderJobId}:${role}:${skill.id}`,
        renderJobId: job.renderJobId,
        groupId: job.groupId,
        role,
        skillId: skill.id,
        title: skill.title,
        skillRoot: skill.skillRoot,
        relativeSkillRoot: skill.relativeSkillRoot,
        skillPath: skill.skillPath,
        skillEntrySha256: skill.skillEntrySha256,
        ownershipSegmentIds: [...ownershipSegmentIds],
        applications: role === "support" ? cloneJsonValue(skill.applications, "preview applications") : [],
        referenceVideos: cloneJsonValue(skill.referenceVideos, "preview reference videos"),
      });
    };
    addPreview(job.primarySkill, "primary");
    job.supportSkills.forEach((skill) => addPreview(skill, "support"));
  }
  return previews;
}

module.exports = {
  UNIT_SKILL_BINDING_FILENAME,
  UNIT_SKILL_BINDING_JSON_BEGIN,
  UNIT_SKILL_BINDING_JSON_END,
  UNIT_SKILL_BINDING_SCHEMA_VERSION,
  createUnitSkillBinding,
  renderUnitSkillBindingProgram,
  parseUnitSkillBindingProgram,
  loadUnitSkillBinding,
  writeUnitSkillBinding,
  validateUnitSkillBinding,
  skillPreviewsFromBinding,
};
