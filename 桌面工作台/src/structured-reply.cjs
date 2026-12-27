"use strict";

const ANIMATION_PLAN_KEYS = ["reply", "plan", "needsClarification"];
const WORKER_RECEIPT_KEYS = [
  "status",
  "outputPaths",
  "blockingCode",
  "missingMaterials",
  "entryPath",
  "frames",
  "compatible",
  "hardBlockers",
  "passed",
  "issues",
];

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function tryParseJsonObject(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractBalancedJsonObjects(text) {
  const source = String(text || "");
  const results = [];
  let inString = false;
  let escaped = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }
    if (ch === "\"") {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start >= 0) {
          const slice = source.slice(start, i + 1);
          const parsed = tryParseJsonObject(slice);
          if (parsed) results.push(parsed);
          start = -1;
        }
      }
    }
  }
  return results;
}

function extractFencedJsonObjects(text) {
  const source = String(text || "");
  const results = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRegex.exec(source)) !== null) {
    const body = String(match[1] || "").trim();
    const direct = tryParseJsonObject(body);
    if (direct) {
      results.push(direct);
    } else {
      results.push(...extractBalancedJsonObjects(body));
    }
  }
  return results;
}

function pickBestCandidate(candidates, preferredKeys = []) {
  if (!candidates.length) return null;
  if (!preferredKeys.length) return candidates[candidates.length - 1];
  let best = null;
  let bestScore = -1;
  for (const candidate of candidates) {
    let score = 0;
    for (const key of preferredKeys) {
      if (Object.prototype.hasOwnProperty.call(candidate, key)) score += 1;
    }
    if (score > bestScore || (score === bestScore && score > 0)) {
      best = candidate;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : candidates[candidates.length - 1];
}

function parseStructuredJson(content, preferredKeys = []) {
  const raw = String(content || "").trim();
  if (!raw) return null;
  const direct = tryParseJsonObject(raw);
  if (direct) return direct;

  const fenced = extractFencedJsonObjects(raw);
  if (fenced.length) {
    const chosen = pickBestCandidate(fenced, preferredKeys);
    if (chosen) return chosen;
  }

  const embedded = extractBalancedJsonObjects(raw);
  if (embedded.length) {
    return pickBestCandidate(embedded, preferredKeys);
  }
  return null;
}

function extractPartialJsonStringField(content, fieldName) {
  const source = String(content || "");
  const escapedKey = fieldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`"${escapedKey}"\\s*:\\s*"`, "g");
  let match;
  let lastValue = "";
  while ((match = pattern.exec(source)) !== null) {
    let i = match.index + match[0].length;
    let escaped = false;
    let closed = false;
    for (; i < source.length; i += 1) {
      const ch = source[i];
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        closed = true;
        break;
      }
    }
    if (!closed) continue;
    const literal = source.slice(match.index + match[0].length - 1, i + 1);
    try {
      const decoded = JSON.parse(literal);
      if (typeof decoded === "string" && decoded.trim()) lastValue = decoded.trim();
    } catch {
      // Allow raw newlines inside a non-strictly-escaped JSON string literal.
      try {
        const repaired = literal.replace(/\r?\n/g, "\\n");
        const decoded = JSON.parse(repaired);
        if (typeof decoded === "string" && decoded.trim()) lastValue = decoded.trim();
      } catch {
        // Ignore unparseable fragment.
      }
    }
  }
  return lastValue;
}

function extractPartialJsonBooleanField(content, fieldName) {
  const source = String(content || "");
  const escapedKey = fieldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = [...source.matchAll(new RegExp(`"${escapedKey}"\\s*:\\s*(true|false)\\b`, "gi"))];
  if (!matches.length) return null;
  return matches[matches.length - 1][1].toLowerCase() === "true";
}

function formatStructuredValueAsText(value, depth = 0) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);

  const prefix = depth > 0 ? "  ".repeat(depth) : "";
  if (Array.isArray(value)) {
    const lines = [];
    for (const item of value) {
      if (item === null || item === undefined) continue;
      if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
        const text = String(item).trim();
        if (text) lines.push(`${prefix}- ${text}`);
      } else if (isPlainObject(item)) {
        const entries = Object.entries(item).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "");
        if (!entries.length) continue;
        const inlineAllSimple = entries.every(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean");
        if (inlineAllSimple && entries.length <= 2) {
          lines.push(`${prefix}- ${entries.map(([k, v]) => `${k}：${String(v).trim()}`).join("；")}`);
        } else {
          const [firstKey, firstVal] = entries[0];
          const firstFormatted = formatStructuredValueAsText(firstVal, depth + 1);
          if (typeof firstVal === "object") {
            lines.push(`${prefix}- ${firstKey}：\n${firstFormatted}`);
          } else {
            lines.push(`${prefix}- ${firstKey}：${firstFormatted}`);
          }
          for (const [k, v] of entries.slice(1)) {
            const formatted = formatStructuredValueAsText(v, depth + 1);
            if (!formatted) continue;
            if (typeof v === "object") {
              lines.push(`${prefix}  ${k}：\n${formatted}`);
            } else {
              lines.push(`${prefix}  ${k}：${formatted}`);
            }
          }
        }
      } else {
        const formatted = formatStructuredValueAsText(item, depth + 1);
        if (formatted) lines.push(`${prefix}- ${formatted}`);
      }
    }
    return lines.join("\n");
  }

  if (isPlainObject(value)) {
    const sections = [];
    for (const [key, val] of Object.entries(value)) {
      const formatted = formatStructuredValueAsText(val, depth + 1);
      if (!formatted) continue;
      if (isPlainObject(val) || Array.isArray(val)) {
        sections.push(`${prefix}${key}：\n${formatted}`);
      } else {
        sections.push(`${prefix}${key}：${formatted}`);
      }
    }
    return sections.join(depth === 0 ? "\n\n" : "\n");
  }

  return String(value).trim();
}

function isAnimationPlanEnvelope(obj) {
  if (!isPlainObject(obj)) return false;
  const hasReply = typeof obj.reply === "string" && obj.reply.trim().length > 0;
  const hasPlan = Object.prototype.hasOwnProperty.call(obj, "plan");
  const hasClarification = typeof obj.needsClarification === "boolean"
    || obj.needsClarification === "true"
    || obj.needsClarification === "false";
  return (hasReply && (hasPlan || hasClarification))
    || (hasPlan && hasClarification)
    || (hasReply && Object.keys(obj).every((k) => ANIMATION_PLAN_KEYS.includes(k)));
}

function isWorkerReceiptEnvelope(obj) {
  if (!isPlainObject(obj)) return false;
  if (typeof obj.summary !== "string" || !obj.summary.trim()) return false;
  return WORKER_RECEIPT_KEYS.some((key) => Object.prototype.hasOwnProperty.call(obj, key));
}

function parseAnimationPlanResponse(content) {
  const raw = String(content || "").trim();
  if (!raw) return { structured: false, reply: "", planText: "", needsClarification: null };

  const parsed = parseStructuredJson(raw, ANIMATION_PLAN_KEYS);
  if (isAnimationPlanEnvelope(parsed)) {
    let reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
    const planText = formatStructuredValueAsText(parsed.plan);
    const needsClarification = typeof parsed.needsClarification === "boolean"
      ? parsed.needsClarification
      : parsed.needsClarification === "true"
      ? true
      : parsed.needsClarification === "false"
      ? false
      : null;

    if (reply) {
      const nested = parseStructuredJson(reply, ANIMATION_PLAN_KEYS);
      if (isAnimationPlanEnvelope(nested) && typeof nested.reply === "string" && nested.reply.trim()) {
        reply = nested.reply.trim();
      }
    }
    if (!reply && planText) reply = planText;
    return { structured: true, reply, planText, needsClarification };
  }

  // Fallback for truncated / slightly malformed JSON envelopes that still carry `"reply": "..."`
  if (/"reply"\s*:\s*"/.test(raw) && (/"plan"\s*:/.test(raw) || /"needsClarification"\s*:/.test(raw))) {
    const reply = extractPartialJsonStringField(raw, "reply");
    if (reply) {
      const needsClarification = extractPartialJsonBooleanField(raw, "needsClarification");
      const planText = extractPartialJsonStringField(raw, "plan");
      return { structured: true, reply, planText, needsClarification };
    }
  }

  return { structured: false, reply: raw, planText: "", needsClarification: null };
}

function extractAssistantDisplayText(content) {
  const raw = String(content || "").trim();
  if (!raw) return "";

  const planParsed = parseAnimationPlanResponse(raw);
  if (planParsed.structured && planParsed.reply) {
    return planParsed.reply;
  }

  const workerParsed = parseStructuredJson(raw, ["summary", ...WORKER_RECEIPT_KEYS]);
  if (isWorkerReceiptEnvelope(workerParsed)) {
    return workerParsed.summary.trim();
  }

  if (/"summary"\s*:\s*"/.test(raw)
      && (/"status"\s*:/.test(raw) || /"outputPaths"\s*:/.test(raw) || /"blockingCode"\s*:/.test(raw) || /"frames"\s*:/.test(raw))) {
    const summary = extractPartialJsonStringField(raw, "summary");
    if (summary) return summary;
  }

  return raw;
}

module.exports = {
  ANIMATION_PLAN_KEYS,
  WORKER_RECEIPT_KEYS,
  parseStructuredJson,
  formatStructuredValueAsText,
  parseAnimationPlanResponse,
  extractAssistantDisplayText,
};
