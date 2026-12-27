const crypto = require("node:crypto");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

function pathKey(value) {
  const resolved = path.resolve(String(value || ""));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function uniqueAbsolutePaths(values, fieldName = "paths") {
  if (!Array.isArray(values)) throw new Error(`${fieldName} 必须是绝对路径数组`);
  const seen = new Set();
  const result = [];
  for (const value of values) {
    const raw = String(value || "").trim();
    if (!raw || !path.isAbsolute(raw)) throw new Error(`${fieldName} 只能包含绝对路径：${raw || "<空>"}`);
    const resolved = path.resolve(raw);
    const key = pathKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(resolved);
  }
  return result;
}

function compactAbsoluteRoots(values) {
  const sorted = uniqueAbsolutePaths(values, "readRoots")
    .sort((left, right) => left.length - right.length || left.localeCompare(right));
  const result = [];
  for (const candidate of sorted) {
    const covered = result.some((root) => {
      const relative = path.relative(root, candidate);
      return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
    });
    if (!covered) result.push(candidate);
  }
  return result;
}

async function ordinaryDirectory(target) {
  const stat = await fsp.lstat(target).catch(() => null);
  return Boolean(stat?.isDirectory() && !stat.isSymbolicLink());
}

function tomlKey(value) {
  return JSON.stringify(String(value));
}

function profileIdentity(jobRoot) {
  const digest = crypto.createHash("sha256").update(pathKey(jobRoot), "utf8").digest("hex").slice(0, 20);
  return {
    configProfile: `workbench-atomic-${digest}`,
    readPermissionProfile: `workbench-atomic-read-${digest}`,
    writePermissionProfile: `workbench-atomic-write-${digest}`,
  };
}

function buildAtomicPermissionProfile({ jobRoot, readRoots }) {
  if (!path.isAbsolute(String(jobRoot || ""))) throw new Error("原子任务权限边界缺少绝对任务根目录");
  const resolvedJobRoot = path.resolve(jobRoot);
  const normalizedReadRoots = compactAbsoluteRoots([resolvedJobRoot, ...(readRoots || [])]);
  const identity = profileIdentity(resolvedJobRoot);
  // Native Windows elevated sandbox requires readable OS roots. It enforces
  // the write carveout; selected-skill read scope is supplied by task snapshots.
  const rootAccess = process.platform === "win32" ? "read" : "deny";
  const readLines = normalizedReadRoots.map((root) => `${tomlKey(root)} = "read"`);
  const lines = [
    `default_permissions = ${tomlKey(identity.readPermissionProfile)}`,
    "",
    ...(process.platform === "win32" ? ["[windows]", 'sandbox = "elevated"', ""] : []),
    `[permissions.${identity.readPermissionProfile}.filesystem]`,
    `":root" = "${rootAccess}"`,
    '":minimal" = "read"',
    ...readLines,
    "",
    `[permissions.${identity.readPermissionProfile}.network]`,
    "enabled = false",
    "",
    `[permissions.${identity.writePermissionProfile}]`,
    `extends = ${tomlKey(identity.readPermissionProfile)}`,
    "",
    `[permissions.${identity.writePermissionProfile}.filesystem]`,
    `${tomlKey(resolvedJobRoot)} = "write"`,
    "",
    `[permissions.${identity.writePermissionProfile}.network]`,
    "enabled = true",
    "",
  ];
  const configOverrides = [
    `default_permissions=${tomlKey(identity.readPermissionProfile)}`,
    ...(process.platform === "win32" ? ['windows.sandbox="elevated"'] : []),
    `permissions.${identity.readPermissionProfile}.filesystem={`
      + [`${tomlKey(":root")}=${tomlKey(rootAccess)}`, `${tomlKey(":minimal")}="read"`, ...normalizedReadRoots.map((root) => `${tomlKey(root)}="read"`)].join(",")
      + "}",
    `permissions.${identity.readPermissionProfile}.network.enabled=false`,
    `permissions.${identity.writePermissionProfile}.extends=${tomlKey(identity.readPermissionProfile)}`,
    `permissions.${identity.writePermissionProfile}.filesystem={${tomlKey(resolvedJobRoot)}="write"}`,
    `permissions.${identity.writePermissionProfile}.network.enabled=true`,
  ];
  return {
    ...identity,
    jobRoot: resolvedJobRoot,
    readRoots: normalizedReadRoots,
    content: lines.join("\n"),
    configOverrides,
    // The native Windows elevated backend currently enforces the write boundary
    // but may keep broad read access. The task context must therefore provide a
    // task-owned snapshot and never rely on source skill roots for reads.
    readIsolationMode: process.platform === "win32" ? "task_snapshot_allowlist" : "os_filesystem_allowlist",
    osReadDenyExpected: process.platform !== "win32",
  };
}

async function discoverAtomicRuntimeDependencyRoots({ homeDirectory = os.homedir(), env = process.env } = {}) {
  const candidates = [];
  const browserExecutable = String(env.PUPPETEER_EXECUTABLE_PATH || "").trim();
  if (browserExecutable && path.isAbsolute(browserExecutable)) candidates.push(path.dirname(browserExecutable));
  if (homeDirectory && path.isAbsolute(homeDirectory)) {
    candidates.push(
      path.join(homeDirectory, ".cache", "hyperframes", "chrome"),
      path.join(homeDirectory, ".cache", "puppeteer"),
    );
  }
  const localAppData = String(env.LOCALAPPDATA || "").trim();
  if (localAppData && path.isAbsolute(localAppData)) candidates.push(path.join(localAppData, "ms-playwright"));
  const existing = [];
  for (const candidate of uniqueAbsolutePaths(candidates, "runtime dependency roots")) {
    if (await ordinaryDirectory(candidate)) existing.push(candidate);
  }
  return existing;
}

module.exports = {
  buildAtomicPermissionProfile,
  compactAbsoluteRoots,
  discoverAtomicRuntimeDependencyRoots,
  profileIdentity,
  uniqueAbsolutePaths,
};
