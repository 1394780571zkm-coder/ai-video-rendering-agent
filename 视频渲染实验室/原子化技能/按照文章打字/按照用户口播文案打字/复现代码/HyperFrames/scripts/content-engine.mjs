const BOUNDARY_RE = /[，,。！？!?；;：:\n]+/u;
const ENUMERATION_RE = /[、/／|｜]+/u;

const HIGHLIGHT_CADENCE = [
  true,
  false,
  true,
  false,
  false,
  false,
  false,
  true,
  false,
  false,
  true,
  true,
  false,
];

const STANDALONE_WORDS = new Set([
  "白天",
  "晚上",
  "早上",
  "清晨",
  "凌晨",
  "中午",
  "下午",
  "深夜",
  "现在",
  "后来",
  "当时",
  "曾经",
  "首先",
  "其次",
  "然后",
  "最后",
  "车贷",
  "房贷",
  "网贷",
  "工资",
  "收入",
  "存款",
  "负债",
  "一个人",
]);

const FUNCTION_WORDS = new Set([
  "的",
  "了",
  "着",
  "和",
  "与",
  "及",
  "被",
  "把",
  "在",
  "是",
  "也",
  "又",
  "就",
  "都",
  "而",
  "而且",
  "并且",
  "如果",
  "因为",
  "所以",
  "但是",
  "一个",
  "这个",
  "那个",
]);

const GROUP_SIZE_CADENCE = [4, 3, 5, 4, 3];
const GROUP_ALIGN_CADENCE = ["start", "end", "start", "end", "start"];
const ROW_GAP_CADENCE = [5, 8, 6, 10, 7];
const FONT_SCALE_CADENCE = [1.08, 0.86, 1.18, 0.94, 1.28, 0.82, 1.04, 0.9];
const CAMERA_SCALE_CADENCE = [1.72, 1.22, 2.18, 1.38, 2.62, 1.08, 1.86, 1.3];
const GROUP_GAP = 18;

const wordSegmenter = typeof Intl?.Segmenter === "function"
  ? new Intl.Segmenter("zh-CN", { granularity: "word" })
  : null;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value) {
  return Number(value.toFixed(3));
}

function visibleChars(text) {
  return Array.from(text).filter((char) => !/\s/u.test(char));
}

function visualWidthUnits(text) {
  return Array.from(text).reduce((sum, char) => {
    if (/\s/u.test(char)) return sum + 0.34;
    if (/[\x00-\x7F]/u.test(char)) return sum + 0.62;
    return sum + 1;
  }, 0);
}

function normalizeSource(rawText) {
  const normalized = rawText
    .replace(/^\uFEFF/u, "")
    .replace(/\r\n?/gu, "\n")
    .replace(/[\t\u00A0]+/gu, " ")
    .trim();

  if (!normalized) {
    throw new Error("口播文稿为空，无法生成文字动画。请提供包含正文的 UTF-8 文本文件。");
  }

  return normalized;
}

function tokenizeWords(text) {
  if (!wordSegmenter) return Array.from(text);
  return Array.from(wordSegmenter.segment(text), ({ segment }) => segment)
    .filter((token) => token && !/^\s+$/u.test(token));
}

function isContentToken(token) {
  return visibleChars(token).length >= 2 && !FUNCTION_WORDS.has(token) && !/^\p{P}+$/u.test(token);
}

function splitLongToken(token, targetMax) {
  const chars = Array.from(token);
  if (chars.length <= targetMax) return [token];
  const pieces = [];
  for (let index = 0; index < chars.length; index += targetMax) {
    pieces.push(chars.slice(index, index + targetMax).join(""));
  }
  return pieces;
}

function packSemanticPart(part, clauseIndex, forceShort = false) {
  const compact = part.replace(/\s+/gu, "").trim();
  if (!compact) return [];

  const tokens = tokenizeWords(compact);
  const pairedShortNouns =
    tokens.length >= 2
    && tokens.length <= 3
    && tokens.every((token) => {
      const length = visibleChars(token).length;
      return isContentToken(token) && length >= 2 && length <= 3;
    })
    && tokens.reduce((sum, token) => sum + visibleChars(token).length, 0) <= 8;
  const targetMax = [7, 6, 8, 5][clauseIndex % 4];
  const units = [];
  let buffer = "";

  function flush() {
    if (!buffer) return;
    units.push(buffer);
    buffer = "";
  }

  for (const rawToken of tokens) {
    for (const token of splitLongToken(rawToken, targetMax)) {
      const length = visibleChars(token).length;
      const semanticShort =
        (length >= 2 && length <= 4 && STANDALONE_WORDS.has(token))
        || (pairedShortNouns && isContentToken(token))
        || (forceShort && length >= 2 && length <= 4);

      if (semanticShort) {
        if (buffer && visibleChars(buffer).length === 1) {
          if (units.length > 0) {
            units[units.length - 1] += buffer;
            units.push(token);
          } else units.push(buffer + token);
          buffer = "";
        } else {
          flush();
          units.push(token);
        }
        continue;
      }

      const nextLength = visibleChars(buffer + token).length;
      if (buffer && nextLength > targetMax && visibleChars(buffer).length >= 3) flush();
      buffer += token;
    }
  }
  flush();

  for (let index = 0; index < units.length; index += 1) {
    if (visibleChars(units[index]).length !== 1 || units.length === 1) continue;
    if (index > 0) {
      units[index - 1] += units[index];
      units.splice(index, 1);
      index -= 1;
    } else {
      units[1] = units[0] + units[1];
      units.splice(0, 1);
      index -= 1;
    }
  }

  if (units.length >= 2) {
    const last = units.at(-1);
    const previous = units.at(-2);
    if (
      visibleChars(last).length < 3
      && !STANDALONE_WORDS.has(last)
      && visibleChars(previous + last).length <= 10
    ) {
      units.splice(-2, 2, previous + last);
    }
  }

  return units.flatMap((unit) => {
    const phrase = "一个人";
    if (!unit.startsWith(phrase) || unit === phrase) return [unit];
    const remainder = Array.from(unit).slice(Array.from(phrase).length).join("");
    return visibleChars(remainder).length >= 2 ? [phrase, remainder] : [unit];
  });
}

function parseSource(rawText) {
  const normalized = normalizeSource(rawText);
  const clauses = normalized
    .split(BOUNDARY_RE)
    .map((clause) => clause.replace(/\s+/gu, " ").trim())
    .filter(Boolean);

  if (clauses.length === 0) {
    throw new Error("没有提取到可显示的有效文字片段。");
  }

  const units = [];
  clauses.forEach((clauseText, clauseIndex) => {
    const enumeratedParts = clauseText.split(ENUMERATION_RE).map((part) => part.trim()).filter(Boolean);
    const clauseUnits = enumeratedParts.flatMap((part) => (
      packSemanticPart(part, clauseIndex, enumeratedParts.length > 1)
    ));

    clauseUnits.forEach((text, unitIndex) => {
      units.push({
        text,
        clauseText,
        clauseIndex,
        unitIndex,
        clauseUnitCount: clauseUnits.length,
        semanticShort: visibleChars(text).length <= 4,
      });
    });
  });

  return { normalized, clauses, units };
}

export function parseSegments(rawText) {
  return parseSource(rawText).units.map(({ text }) => text);
}

function typographyFor(text, index, semanticShort) {
  const length = visibleChars(text).length;
  const baseSize = length <= 2 ? 118 : length <= 4 ? 126 : length <= 6 ? 116 : length <= 8 ? 104 : length <= 10 ? 94 : 86;
  const semanticFactor = semanticShort ? (index % 3 === 0 ? 1.12 : 0.92) : 1;
  const fontSize = Math.round(clamp(baseSize * FONT_SCALE_CADENCE[index % FONT_SCALE_CADENCE.length] * semanticFactor, 78, 174));
  const lineHeight = 0.9;
  const estimatedWidth = Math.max(fontSize * 1.1, visualWidthUnits(text) * fontSize * 0.91);
  const estimatedHeight = fontSize * lineHeight;

  return {
    fontSize,
    maxWidth: Math.ceil(estimatedWidth + 6),
    lineHeight,
    estimatedWidth: Math.ceil(estimatedWidth),
    estimatedHeight: Math.ceil(estimatedHeight),
  };
}

function emphasisFor(text, index) {
  const chars = Array.from(text);
  if (!HIGHLIGHT_CADENCE[index % HIGHLIGHT_CADENCE.length] || chars.length < 2) {
    return { baseText: text, accentText: "" };
  }

  const accentLength = clamp(Math.round(chars.length * 0.3), 2, 4);
  return {
    baseText: chars.slice(0, -accentLength).join(""),
    accentText: chars.slice(-accentLength).join(""),
  };
}

function rotatePoint(x, y, degrees) {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

function bboxForGroup(group) {
  if (group.rotation === 0) {
    return {
      minX: group.x,
      minY: group.y,
      maxX: group.x + group.width,
      maxY: group.y + group.height,
    };
  }
  if (group.rotation === -90) {
    return {
      minX: group.x,
      minY: group.y - group.width,
      maxX: group.x + group.height,
      maxY: group.y,
    };
  }
  return {
    minX: group.x - group.height,
    minY: group.y,
    maxX: group.x,
    maxY: group.y + group.width,
  };
}

function placeGroups(segments) {
  const groups = [];
  let segmentCursor = 0;
  let groupIndex = 0;

  while (segmentCursor < segments.length) {
    const requestedSize = GROUP_SIZE_CADENCE[groupIndex % GROUP_SIZE_CADENCE.length];
    const items = segments.slice(segmentCursor, segmentCursor + requestedSize);
    const align = GROUP_ALIGN_CADENCE[groupIndex % GROUP_ALIGN_CADENCE.length];
    const rowGap = ROW_GAP_CADENCE[groupIndex % ROW_GAP_CADENCE.length];
    const width = Math.max(...items.map((item) => item.estimatedWidth));
    let localY = 0;

    items.forEach((item) => {
      item.localX = align === "end" ? width - item.estimatedWidth : 0;
      item.localY = localY;
      localY += item.estimatedHeight + rowGap;
    });

    const height = localY - rowGap;
    const rotation = groupIndex % 2 === 0 ? 0 : -90;
    const group = {
      id: `group-${String(groupIndex + 1).padStart(2, "0")}`,
      index: groupIndex,
      rotation,
      align,
      rowGap,
      width: round(width),
      height: round(height),
      x: 0,
      y: 0,
      junction: null,
      segmentIds: items.map((item) => item.id),
    };

    if (groupIndex === 0) {
      group.x = 0;
      group.y = 0;
      group.junction = { x: 0, y: 0 };
    } else {
      const previous = groups.at(-1);
      const previousBox = previous.bbox;
      if (rotation === -90) {
        const desiredLeft = previousBox.maxX + GROUP_GAP;
        const desiredTop = previousBox.minY;
        group.x = desiredLeft;
        group.y = desiredTop + group.width;
        group.junction = { x: previousBox.maxX, y: previousBox.minY };
      } else if (rotation === 90) {
        const desiredRight = previousBox.minX - GROUP_GAP;
        const desiredTop = previousBox.minY;
        group.x = desiredRight;
        group.y = desiredTop;
        group.junction = { x: previousBox.minX, y: previousBox.minY };
      } else {
        group.y = previousBox.maxY + GROUP_GAP;
        if (previous.rotation === -90) {
          group.x = previousBox.minX;
          group.junction = { x: previousBox.minX, y: previousBox.maxY };
        } else {
          group.x = previousBox.maxX - group.width;
          group.junction = { x: previousBox.maxX, y: previousBox.maxY };
        }
      }
    }

    group.bbox = bboxForGroup(group);
    group.center = {
      x: round((group.bbox.minX + group.bbox.maxX) / 2),
      y: round((group.bbox.minY + group.bbox.maxY) / 2),
    };

    items.forEach((item, itemIndex) => {
      const localCenterX = item.localX + item.estimatedWidth / 2;
      const localCenterY = item.localY + item.estimatedHeight / 2;
      const rotatedCenter = rotatePoint(localCenterX, localCenterY, rotation);
      const screenWidth = rotation === 0 ? item.estimatedWidth : item.estimatedHeight;
      const screenHeight = rotation === 0 ? item.estimatedHeight : item.estimatedWidth;

      item.groupId = group.id;
      item.groupIndex = groupIndex;
      item.groupRotation = rotation;
      item.isTurnStart = groupIndex > 0 && itemIndex === 0;
      item.x = round(group.x + rotatedCenter.x);
      item.y = round(group.y + rotatedCenter.y);
      item.worldBox = {
        minX: round(item.x - screenWidth / 2),
        minY: round(item.y - screenHeight / 2),
        maxX: round(item.x + screenWidth / 2),
        maxY: round(item.y + screenHeight / 2),
      };
    });

    groups.push(group);
    segmentCursor += items.length;
    groupIndex += 1;
  }

  return groups;
}

function unionBounds(a, b) {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function cameraFor(segment, index, groups) {
  const group = groups[segment.groupIndex];
  const previousGroup = groups[segment.groupIndex - 1];
  const fitScale = Math.min(
    (1920 * 0.82) / Math.max(1, segment.worldBox.maxX - segment.worldBox.minX),
    (1080 * 0.7) / Math.max(1, segment.worldBox.maxY - segment.worldBox.minY),
  );
  let scale = clamp(
    Math.min(CAMERA_SCALE_CADENCE[index % CAMERA_SCALE_CADENCE.length], fitScale * 1.04),
    0.5,
    4.2,
  );
  let focusX = segment.x;
  let focusY = segment.y;

  if (segment.isTurnStart && previousGroup) {
    const relationBounds = unionBounds(previousGroup.bbox, segment.worldBox);
    const relationFit = Math.min(
      (1920 * 0.84) / Math.max(1, relationBounds.maxX - relationBounds.minX),
      (1080 * 0.78) / Math.max(1, relationBounds.maxY - relationBounds.minY),
    );
    scale = clamp(Math.min(scale, relationFit), 0.5, 4.2);
    focusX = segment.x * 0.62 + group.junction.x * 0.38;
    focusY = segment.y * 0.62 + group.junction.y * 0.38;
  }

  const impact = segment.isTurnStart || segment.semanticShort || index % 4 === 0;
  return {
    focusX: round(focusX),
    focusY: round(focusY),
    scale: round(scale),
    rotation: -group.rotation,
    impact,
    punchScale: round(clamp(scale * (impact ? 1.28 : 1.08), 0.54, 5.1)),
  };
}

export function buildPlanFromText(rawText, options = {}) {
  const source = parseSource(rawText);
  const charSeconds = Number(options.charSeconds ?? 0.09);
  const lineCharSeconds = Number(options.lineCharSeconds ?? 0.25);
  const introHold = Number(options.introHold ?? 0.18);
  const tailHold = Number(options.tailHold ?? 1.0);

  if (!Number.isFinite(charSeconds) || charSeconds < 0.04 || charSeconds > 0.2) {
    throw new Error("charSeconds 必须在 0.04 到 0.20 秒之间。");
  }
  if (!Number.isFinite(lineCharSeconds) || lineCharSeconds < charSeconds || lineCharSeconds > 1) {
    throw new Error("lineCharSeconds 必须大于或等于 charSeconds，并且不超过 1 秒。");
  }

  let cursor = introHold;
  const segments = source.units.map((unit, index) => {
    const chars = visibleChars(unit.text);
    const length = chars.length;
    const typography = typographyFor(unit.text, index, unit.semanticShort);
    const emphasis = emphasisFor(unit.text, index);
    const typingDuration = Math.max(0.26, length * charSeconds);
    const lineDuration = Math.max(typingDuration, length * lineCharSeconds);
    const holdDuration = lineDuration - typingDuration;
    const start = cursor;
    const typingStart = start;
    const typeEnd = typingStart + typingDuration;
    const end = typingStart + lineDuration;

    cursor = end;
    return {
      id: `segment-${String(index + 1).padStart(2, "0")}`,
      index,
      text: unit.text,
      clauseText: unit.clauseText,
      clauseIndex: unit.clauseIndex,
      unitIndex: unit.unitIndex,
      clauseUnitCount: unit.clauseUnitCount,
      semanticShort: unit.semanticShort,
      ...emphasis,
      charCount: length,
      start: round(start),
      typingStart: round(typingStart),
      typeEnd: round(typeEnd),
      end: round(end),
      typingDuration: round(typingDuration),
      lineDuration: round(lineDuration),
      nextLineStart: round(end),
      holdDuration: round(holdDuration),
      moveDuration: round(Math.min(clamp(0.3 + length * 0.012, 0.22, 0.46), lineDuration * 0.72)),
      ...typography,
    };
  });

  const groups = placeGroups(segments);
  segments.forEach((segment, index) => {
    segment.camera = cameraFor(segment, index, groups);
  });

  const duration = round(cursor + tailHold);
  return {
    version: 4,
    duration,
    introHold,
    tailHold,
    charSeconds,
    lineCharSeconds,
    timingRule: "next typingStart = current typingStart + max(typingDuration, charCount * lineCharSeconds)",
    sourceClauseCount: source.clauses.length,
    segmentCount: segments.length,
    sourceCharCount: visibleChars(source.clauses.join("").replace(/[、/／|｜]+/gu, "")).length,
    layout: {
      groupGap: GROUP_GAP,
      orientationFamily: [0, -90],
      settledScreenRotation: 0,
    },
    palette: {
      background: "#010001",
      foreground: "#FCFCFC",
      accent: "#A5050A",
    },
    groups,
    segments,
  };
}
