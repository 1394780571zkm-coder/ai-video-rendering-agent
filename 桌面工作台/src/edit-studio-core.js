// 剪辑工作台 · 数据模型与剪辑操作（纯逻辑，不触碰 DOM）。
// 吸附目标、光标锚点缩放与拖拽阈值的思路改写自 FreeCut（MIT License），
// 授权原文见 third-party/FreeCut-LICENSE.txt。
(() => {
  "use strict";
  const Studio = (window.Studio = window.Studio || {});

  // 自上而下：文字 → 素材（用户的图片与视频）→ 单元动画 → 口播主轨 → 音频（音乐与音效）。
  // 轨道越靠上画面越靠前，素材轨在单元动画之上，用户放的图片不会被单元动画盖住。
  const TRACK_META = {
    text: { label: "文字", height: 34, rank: 1, accepts: ["text"] },
    video: { label: "素材", height: 50, rank: 2, accepts: ["video", "image"] },
    animation: { label: "单元动画", height: 54, rank: 3, accepts: ["video", "image"] },
    main: { label: "口播主轨", height: 66, rank: 4, accepts: ["video", "audio", "image"] },
    audio: { label: "音频", height: 42, rank: 6, accepts: ["audio", "video"] },
  };
  const PERSISTENT_TYPES = ["main", "audio"];
  const MIN_CLIP_MS = 34;
  const DEFAULT_CANVAS = { width: 1920, height: 1080, fps: 30, ratio: "16:9" };
  const RATIOS = {
    "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080], "4:3": [1440, 1080], "3:4": [1080, 1440], "21:9": [2560, 1080],
  };

  let idCounter = 0;
  function uid(prefix = "c") {
    idCounter = (idCounter + 1) % 1e6;
    return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }

  function hashString(text) {
    let hash = 2166136261;
    for (const char of String(text)) {
      hash ^= char.codePointAt(0);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash.toString(36);
  }

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const clipDuration = (clip) => Math.max(0, (clip.out - clip.in) / (clip.speed || 1));
  const clipEnd = (clip) => clip.start + clipDuration(clip);
  const defaultTransform = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
  const defaultColor = () => ({ brightness: 0, contrast: 0, saturation: 0, hue: 0 });
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

  function mediaKind(path) {
    const value = String(path || "").toLowerCase();
    if (/\.(mp4|mov|mkv|webm|m4v|avi)$/.test(value)) return "video";
    if (/\.(mp3|wav|m4a|aac|flac|ogg)$/.test(value)) return "audio";
    if (/\.(png|jpe?g|webp|gif|bmp)$/.test(value)) return "image";
    return "";
  }

  function fileUrl(path) {
    const value = String(path || "");
    if (!value) return "";
    if (/^(file|blob|data|https?):/i.test(value)) return value;
    const normalized = value.replaceAll("\\", "/");
    return `file:///${normalized.split("/").map((part, index) => (index === 0 ? part : encodeURIComponent(part))).join("/")}`;
  }

  function baseName(path) {
    return String(path || "").split(/[\\/]/).pop() || "";
  }

  function sourceIdFor(path) {
    return `s${hashString(String(path || "").toLowerCase())}`;
  }

  function ensureSource(doc, path, extra = {}) {
    const id = sourceIdFor(path);
    const current = doc.sources[id] || { id, path, name: baseName(path), kind: mediaKind(path), durationMs: 0, width: 0, height: 0, hasAudio: mediaKind(path) !== "image" };
    doc.sources[id] = { ...current, ...Object.fromEntries(Object.entries(extra).filter(([, value]) => value !== undefined && value !== null && value !== "")) };
    return doc.sources[id];
  }

  function trackRank(track) {
    return TRACK_META[track.type]?.rank ?? 2;
  }

  function sortTracks(doc) {
    const indexed = doc.tracks.map((track, index) => ({ track, index }));
    indexed.sort((a, b) => trackRank(a.track) - trackRank(b.track) || a.index - b.index);
    doc.tracks = indexed.map((entry) => entry.track);
  }

  function makeTrack(type, name) {
    return { id: uid("t"), type, name: name || TRACK_META[type]?.label || "轨道", locked: false, hidden: false, muted: false, clips: [] };
  }

  function mainTrack(doc) {
    let track = doc.tracks.find((entry) => entry.type === "main");
    if (!track) {
      track = makeTrack("main");
      doc.tracks.push(track);
      sortTracks(doc);
    }
    return track;
  }

  function ensurePersistentTracks(doc) {
    for (const type of PERSISTENT_TYPES) if (!doc.tracks.some((track) => track.type === type)) doc.tracks.push(makeTrack(type));
    sortTracks(doc);
  }

  const isMaterialTrack = (track) => track?.type === "video" && !track.presenterSelections;
  const isGeneratedPresenterClip = (clip) => clip.role === "presenter-selection" && String(clip.id).startsWith("presenter-");

  function laneFor(doc, kind) {
    const type = kind === "audio" ? "audio" : "video";
    const lanes = doc.tracks.filter((track) => track.type === type && !track.locked && trackAccepts(track, { kind }));
    return (type === "video" ? lanes.at(-1) : lanes[0]) || null;
  }

  function animationTrack(doc) {
    let track = doc.tracks.find((entry) => entry.type === "animation");
    if (!track) {
      track = makeTrack("animation");
      doc.tracks.push(track);
      sortTracks(doc);
    }
    return track;
  }

  function findClip(doc, clipId) {
    for (const track of doc.tracks) {
      const clip = track.clips.find((entry) => entry.id === clipId);
      if (clip) return { track, clip };
    }
    return null;
  }

  function allClips(doc) {
    return doc.tracks.flatMap((track) => track.clips.map((clip) => ({ track, clip })));
  }

  function packMain(doc) {
    let cursor = 0;
    for (const clip of mainTrack(doc).clips) {
      clip.start = cursor;
      cursor += clipDuration(clip);
    }
    remapTrimSuggestions(doc);
  }

  // 黄条保存原片中的位置，分割后的片段继承同一绑定身份。
  function bindTrimSuggestions(doc) {
    const suggestions = doc.narrationTrimSuggestions;
    if (!suggestions) return;
    const clips = mainTrack(doc).clips;
    for (const clip of clips) clip.trimAnchorId ||= clip.id;
    for (const cut of suggestions.cuts) {
      cut.anchors = clips.flatMap((clip) => {
        const start = Math.max(cut.startMs, clip.start);
        const end = Math.min(cut.endMs, clipEnd(clip));
        if (end <= start) return [];
        return [{ clipId: clip.trimAnchorId, sourceId: clip.sourceId,
          startMs: clip.in + (start - clip.start) * clip.speed,
          endMs: clip.in + (end - clip.start) * clip.speed }];
      });
    }
  }

  function remapTrimSuggestions(doc) {
    const suggestions = doc.narrationTrimSuggestions;
    if (!suggestions || suggestions.cuts.some((cut) => !Array.isArray(cut.anchors))) return;
    const clips = mainTrack(doc).clips;
    suggestions.cuts = suggestions.cuts.flatMap((cut) => {
      const pieces = [];
      for (const clip of clips) {
        for (const anchor of cut.anchors) {
          if (anchor.clipId !== (clip.trimAnchorId || clip.id) || anchor.sourceId !== clip.sourceId) continue;
          const start = Math.max(anchor.startMs, clip.in);
          const end = Math.min(anchor.endMs, clip.out);
          if (end <= start) continue;
          pieces.push({ ...cut,
            startMs: clip.start + (start - clip.in) / clip.speed,
            endMs: clip.start + (end - clip.in) / clip.speed,
            anchors: [{ ...anchor, startMs: start, endMs: end }] });
        }
      }
      pieces.sort((a, b) => a.startMs - b.startMs);
      const merged = [];
      for (const piece of pieces) {
        const previous = merged.at(-1);
        if (previous && Math.abs(previous.endMs - piece.startMs) < 0.01) {
          previous.endMs = piece.endMs;
          previous.anchors.push(...piece.anchors);
        } else merged.push(piece);
      }
      return merged;
    }).sort((a, b) => a.startMs - b.startMs);
  }

  // 把当前保留片段和黄条映射回原片，供粗剪编码和恢复时使用。
  function roughSourceCuts(doc, sourceDuration, { includeSuggestions = true } = {}) {
    const cuts = includeSuggestions ? doc.narrationTrimSuggestions?.cuts || [] : [];
    const kept = [];
    for (const clip of mainTrack(doc).clips) {
      let cursor = clip.start;
      for (const cut of cuts) {
        if (cut.endMs <= cursor || cut.startMs >= clipEnd(clip)) continue;
        if (cut.startMs > cursor) kept.push({ startMs: clip.in + (cursor - clip.start) * clip.speed,
          endMs: clip.in + (cut.startMs - clip.start) * clip.speed });
        cursor = Math.min(clipEnd(clip), Math.max(cursor, cut.endMs));
      }
      if (cursor < clipEnd(clip)) kept.push({ startMs: clip.in + (cursor - clip.start) * clip.speed, endMs: clip.out });
    }
    kept.sort((a, b) => a.startMs - b.startMs);
    const removed = [];
    let cursor = 0;
    for (const range of kept) {
      const start = clamp(Math.round(range.startMs), 0, sourceDuration);
      const end = clamp(Math.round(range.endMs), 0, sourceDuration);
      if (start > cursor) removed.push({ startMs: cursor, endMs: start });
      cursor = Math.max(cursor, end);
    }
    if (cursor < sourceDuration) removed.push({ startMs: cursor, endMs: sourceDuration });
    return removed;
  }

  function timelineDuration(doc) {
    let end = 0;
    for (const track of doc.tracks) for (const clip of track.clips) end = Math.max(end, clipEnd(clip));
    return Math.max(1000, end);
  }

  function skipTrimTime(time, cuts) {
    let next = time;
    for (const cut of [...cuts].sort((a, b) => a.startMs - b.startMs)) {
      if (next >= cut.startMs && next < cut.endMs) next = cut.endMs;
    }
    return next;
  }

  function trimCutBounds(doc, index) {
    const cuts = doc.narrationTrimSuggestions.cuts;
    const removed = cuts.reduce((sum, cut) => sum + cut.endMs - cut.startMs, 0);
    return { min: cuts[index - 1]?.endMs || 0,
      max: cuts[index + 1]?.startMs ?? timelineDuration(doc),
      available: Math.max(0, timelineDuration(doc) - removed - 100) };
  }

  // ---------- 口播主轨与逐字卡点 ----------

  function narrationSignature(load) {
    return hashString(JSON.stringify((load.units || []).map((unit) => [unit.unitId, unit.mediaPath, unit.startMs, unit.endMs, unit.characters.length])));
  }

  function narrationClip(doc, unit) {
    const source = ensureSource(doc, unit.mediaPath, { kind: unit.mediaType === "audio" ? "audio" : "video", origin: "narration" });
    return {
      id: uid("n"), role: "narration", type: "media", unitId: unit.unitId, sourceId: source.id,
      name: `${String(unit.order).padStart(2, "0")} · ${unit.title || unit.unitId}`,
      start: 0, in: unit.startMs, out: unit.endMs, speed: 1,
      transform: defaultTransform(), color: defaultColor(), volume: 1, muted: false,
    };
  }

  function narrationContentSignature(load) {
    const units = (load.units || []).filter(unit => unit.aligned).sort((a, b) => a.order - b.order);
    return hashString(JSON.stringify([units[0]?.mediaPath, units[0]?.startMs, units.at(-1)?.endMs,
      units.flatMap(unit => unit.characters.map(row => [unit.mediaPath, row.char, row.startMs, row.endMs]))]));
  }

  function repartitionNarrationClips(doc, units) {
    const main = mainTrack(doc);
    const bySource = new Map();
    for (const unit of units) {
      const sourceId = sourceIdFor(unit.mediaPath);
      if (!bySource.has(sourceId)) bySource.set(sourceId, []);
      bySource.get(sourceId).push(unit);
    }
    for (const list of bySource.values()) list.sort((a, b) => a.startMs - b.startMs);
    if (doc.narrationTrimSuggestions?.cuts.some(cut => !Array.isArray(cut.anchors))) bindTrimSuggestions(doc);

    // Rejoin earlier automatic slices only when their editable properties and positions still match.
    const comparable = ({ id, unitId, name, start, in: sourceIn, out, ...settings }) => JSON.stringify(settings);
    const joined = [];
    for (const clip of main.clips) {
      const left = joined.at(-1);
      if (clip.narrationSplitOrigin && left?.narrationSplitOrigin === clip.narrationSplitOrigin &&
          left.out === clip.in && Math.abs(clipEnd(left) - clip.start) < 0.001 && comparable(left) === comparable(clip)) {
        left.out = clip.out;
      } else {
        joined.push({ ...clip });
      }
    }

    main.clips = joined.flatMap(clip => {
      const list = bySource.get(clip.sourceId);
      if (clip.role !== 'narration' || !list?.length) return [clip];
      const first = Math.max(0, lowerBound(list, clip.in, 'startMs') - 1);
      let index = list[first + 1]?.startMs === clip.in ? first + 1 : first;
      let start = clip.in;
      const pieces = [];
      while (start < clip.out) {
        const unit = list[index];
        const end = Math.min(clip.out, list[index + 1]?.startMs ?? clip.out);
        if (end > start) {
          const piece = clone(clip);
          Object.assign(piece, { id: pieces.length ? uid('n') : clip.id, unitId: unit.unitId,
            name: `${String(unit.order).padStart(2, '0')} · ${unit.title || unit.unitId}`,
            start: clip.start + (start - clip.in) / clip.speed, in: start, out: end });
          pieces.push(piece);
          start = end;
        }
        index += 1;
      }
      if (pieces.length > 1) for (const piece of pieces) {
        piece.narrationSplitOrigin = clip.narrationSplitOrigin || clip.id;
        piece.trimAnchorId = clip.trimAnchorId || clip.id;
      }
      return pieces;
    });
    remapTrimSuggestions(doc);
  }

  function rebuildNarration(doc, load, previousLoad) {
    const main = mainTrack(doc);
    const contentSignature = narrationContentSignature(load);
    const oldContent = doc.narration?.contentSignature || (previousLoad && narrationContentSignature(previousLoad));
    const units = (load.units || []).filter(unit => unit.aligned).sort((a, b) => a.order - b.order);
    const sourceIds = new Set(units.map(unit => sourceIdFor(unit.mediaPath)));
    const reusingSameMedia = (doc.narration?.pendingAlignment || !oldContent) && main.clips.some(clip =>
      clip.role === 'narration' && sourceIds.has(clip.sourceId));
    if (doc.narration && (oldContent === contentSignature || reusingSameMedia)) {
      repartitionNarrationClips(doc, units);
    } else {
      main.clips = units.map(unit => narrationClip(doc, unit));
      packMain(doc);
    }
    doc.narration = { signature: narrationSignature(load), contentSignature, units: (load.units || []).map((unit) => unit.unitId) };
  }

  function createDocument(load) {
    const ratio = DEFAULT_CANVAS.ratio;
    const doc = {
      schemaVersion: 1, projectId: load.projectId, createdAt: new Date().toISOString(), updatedAt: "",
      canvas: { ...DEFAULT_CANVAS },
      settings: { previewMode: "performance", snapping: true, linkage: true, previewAxis: false, pxPerMs: 0.08, timelineHeight: 340, captions: true, ratio },
      sources: {}, tracks: PERSISTENT_TYPES.map((type) => makeTrack(type)), narration: null, placedOutputs: [], imports: [],
      narrationTrimSuggestions: null, // 口播剪辑建议：{ cuts: [{ startMs, endMs }], phase: 'editing'|'confirmed'|null, sourcePath: string }
    };
    rebuildNarration(doc, load);
    return doc;
  }

  function importedMedia(doc) {
    const files = new Map();
    function add(path) {
      if (typeof path !== "string" || !mediaKind(path)) return;
      const key = path.replaceAll("/", "\\").toLowerCase();
      if (!files.has(key)) files.set(key, { path, name: baseName(path), kind: mediaKind(path) });
    }
    for (const path of doc.imports || []) add(path);
    // 旧工程只记录了外部拖入的文件，资源库素材需从时间线找回。
    for (const { clip } of allClips(doc)) {
      if (clip.role === "overlay" && !clip.unitId) add(doc.sources[clip.sourceId]?.path);
    }
    return [...files.values()];
  }

  function normalizeDocument(raw, load) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.tracks) || raw.projectId !== load.projectId) return null;
    const doc = clone(raw);
    doc.canvas = { ...DEFAULT_CANVAS, ...(doc.canvas || {}) };
    doc.settings = { ...createDocument({ projectId: load.projectId, units: [] }).settings, ...(doc.settings || {}) };
    doc.sources = doc.sources && typeof doc.sources === "object" ? doc.sources : {};
    doc.placedOutputs = Array.isArray(doc.placedOutputs) ? doc.placedOutputs : [];
    doc.imports = Array.isArray(doc.imports) ? doc.imports : [];
    // 口播剪辑建议
    doc.narrationTrimSuggestions = raw.narrationTrimSuggestions && typeof raw.narrationTrimSuggestions === "object"
      ? { ...raw.narrationTrimSuggestions, cuts: Array.isArray(raw.narrationTrimSuggestions.cuts) ? raw.narrationTrimSuggestions.cuts : [] }
      : null;
    // 旧版的「调节」轨与调色已下线：去掉调节片段，旧的调色参数归零。
    doc.tracks = doc.tracks.filter((track) => track && TRACK_META[track.type]);
    const misplacedMedia = [];
    for (const track of doc.tracks) {
      track.id ||= uid("t");
      if (isMaterialTrack(track) && (track.name === "画中画" || !track.name)) track.name = TRACK_META.video.label;
      track.clips = Array.isArray(track.clips) ? track.clips : [];
      for (const clip of track.clips) {
        clip.id ||= uid("c");
        clip.speed = clamp(num(clip.speed, 1), 0.1, 10);
        clip.transform = { ...defaultTransform(), ...(clip.transform || {}) };
        clip.color = { ...defaultColor(), ...clip.color };
        clip.volume = num(clip.volume, 1);
      }
      // 旧版重叠处理会把自动出镜片段挤出原轨，素材导入也可能误用出镜轨。
      track.clips = track.clips.filter((clip) => {
        if (clip.type === "adjust") return false;
        if (!track.presenterSelections) return !isGeneratedPresenterClip(clip);
        if (isGeneratedPresenterClip(clip)) return true;
        misplacedMedia.push(clip);
        return false;
      });
    }
    for (const clip of misplacedMedia) placeOnTrack(doc, clip);
    pruneEmptyTracks(doc);
    if (doc.narrationTrimSuggestions?.cuts.some((cut) => !Array.isArray(cut.anchors))) bindTrimSuggestions(doc);
    return doc;
  }

  // 逐字索引：每个口播媒体一份按源时间排序的字表。
  function buildCharacterIndex(load) {
    const byPath = new Map();
    for (const unit of load.units || []) {
      if (!unit.aligned) continue;
      const sourceId = sourceIdFor(unit.mediaPath);
      if (!byPath.has(sourceId)) byPath.set(sourceId, []);
      const rows = byPath.get(sourceId);
      unit.characters.forEach((row, index) => rows.push({ char: row.char, startMs: row.startMs, endMs: row.endMs, unitId: unit.unitId, order: unit.order, index }));
    }
    for (const rows of byPath.values()) rows.sort((a, b) => a.startMs - b.startMs);
    return byPath;
  }

  function lowerBound(rows, value, key) {
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid][key] < value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // 把源素材中的逐字时间映射到当前剪辑后的成片时间轴。
  function mapCharacters(doc, characterIndex) {
    const mapped = [];
    for (const clip of mainTrack(doc).clips) {
      const rows = characterIndex.get(clip.sourceId);
      if (!rows?.length) continue;
      for (let index = lowerBound(rows, clip.in - 1, "startMs"); index < rows.length; index += 1) {
        const row = rows[index];
        if (row.startMs >= clip.out) break;
        if (row.startMs < clip.in) continue;
        const t0 = clip.start + (row.startMs - clip.in) / clip.speed;
        const t1 = clip.start + (Math.min(row.endMs, clip.out) - clip.in) / clip.speed;
        mapped.push({ t0, t1: Math.max(t0 + 1, t1), char: row.char, unitId: row.unitId, order: row.order, index: row.index, sourceStartMs: row.startMs, sourceEndMs: row.endMs, clipId: clip.id });
      }
    }
    mapped.sort((a, b) => a.t0 - b.t0);
    return mapped;
  }

  function unitSpans(doc) {
    const spans = new Map();
    for (const clip of mainTrack(doc).clips) {
      if (!clip.unitId) continue;
      const span = spans.get(clip.unitId) || { start: Infinity, end: 0 };
      span.start = Math.min(span.start, clip.start);
      span.end = Math.max(span.end, clipEnd(clip));
      spans.set(clip.unitId, span);
    }
    return spans;
  }

  function syncPresenterSelections(doc, load) {
    const previous = doc.tracks.find(track => track.presenterSelections);
    const clips = [];
    const main = mainTrack(doc);
    for (const unit of load.units || []) {
      if (!unit.textMatches || unit.mediaType !== 'video') continue;
      const text = unit.narration || '';
      const count = value => (value.match(/[\p{L}\p{N}\p{S}\p{M}]/gu) || []).length;
      for (const selection of unit.presenterSelections || []) {
        if (text.slice(selection.start, selection.end) !== selection.sourceText) continue;
        const first = count(text.slice(0, selection.start));
        const last = first + count(selection.sourceText);
        const rows = unit.characters.slice(first, last);
        if (!rows.length) continue;
        const start = rows[0].startMs;
        const end = rows.at(-1).endMs;
        for (const host of [...main.clips].sort((a, b) => a.start - b.start)) {
          if (host.role !== 'narration' || host.unitId !== unit.unitId || host.sourceId !== sourceIdFor(unit.mediaPath)) continue;
          const from = Math.max(host.in, start), to = Math.min(host.out, end);
          if (to <= from) continue;
          const clipStart = host.start + (from - host.in) / host.speed;
          clips.push({ ...clone(host), id: `presenter-${selection.intentId}-${host.id}`, role: 'presenter-selection',
            name: '真人出镜', in: from, out: to, start: clipStart,
            muted: true, groupId: undefined, entranceMs: 0 });
        }
      }
    }
    const current = previous?.clips || [];
    if (JSON.stringify(current) === JSON.stringify(clips)) return false;
    if (!previous && !clips.length) return false;
    if (!previous) {
      const track = makeTrack('video', '真人出镜');
      track.presenterSelections = true;
      track.locked = true;
      track.clips = clips;
      doc.tracks.unshift(track);
    } else {
      previous.clips = clips;
      if (!clips.length) doc.tracks = doc.tracks.filter(track => track !== previous);
    }
    return true;
  }

  // ---------- 联动：非主轨元素随口播源时间移动 ----------

  function captureAnchors(doc) {
    const main = mainTrack(doc).clips;
    const anchors = [];
    for (const track of doc.tracks) {
      if (track.type === "main" || track.presenterSelections) continue;
      for (const clip of track.clips) {
        const host = main.find((entry) => clip.start >= entry.start - 0.5 && clip.start < clipEnd(entry) - 0.5);
        if (host) anchors.push({ clip, hostId: host.id, sourceId: host.sourceId, sourceTime: host.in + (clip.start - host.start) * host.speed });
      }
    }
    return anchors;
  }

  function applyAnchors(doc, anchors, skipIds = new Set()) {
    const main = mainTrack(doc).clips;
    for (const anchor of anchors) {
      if (skipIds.has(anchor.clip.id)) continue;
      const contains = (entry) => entry.sourceId === anchor.sourceId && anchor.sourceTime >= entry.in && anchor.sourceTime < entry.out;
      const target = main.find((entry) => entry.id === anchor.hostId && contains(entry)) || main.find(contains);
      if (target) {
        anchor.clip.start = target.start + (anchor.sourceTime - target.in) / target.speed;
        continue;
      }
      const host = main.find((entry) => entry.id === anchor.hostId);
      if (host) anchor.clip.start = anchor.sourceTime < host.in ? host.start : clipEnd(host);
    }
  }

  function mutateMain(doc, mutate, { linkage = true } = {}) {
    if (doc.narrationTrimSuggestions?.cuts.some((cut) => !Array.isArray(cut.anchors))) bindTrimSuggestions(doc);
    const anchors = linkage ? captureAnchors(doc) : [];
    mutate(mainTrack(doc));
    packMain(doc);
    if (linkage) applyAnchors(doc, anchors);
    resolveOverlaps(doc);
  }

  function clipFits(track, clip, ignoreIds = new Set()) {
    const end = clipEnd(clip);
    return !track.clips.some((entry) => entry !== clip && !ignoreIds.has(entry.id) && entry.start < end - 0.5 && clipEnd(entry) > clip.start + 0.5);
  }

  function compatibleTrackType(clip) {
    if (clip.type === "text") return "text";
    if (clip.role === "unit-animation") return "animation";
    const kind = clip.kind || "video";
    return kind === "audio" ? "audio" : "video";
  }

  function trackAccepts(track, clip) {
    if (track.type === "main" || track.presenterSelections) return false;
    if (clip.type === "text") return track.type === "text";
    const kind = clip.kind || "video";
    if (isMaterialTrack(track)) {
      if (track.independent && !track.clips.includes(clip)) return false;
      if (track.clips.some((entry) => (entry.kind || "video") !== kind)) return false;
    }
    return (TRACK_META[track.type]?.accepts || []).includes(kind);
  }

  function placeOnTrack(doc, clip, preferredTrack = null) {
    const preferredIndex = doc.tracks.indexOf(preferredTrack);
    if (preferredIndex < 0 || preferredTrack.locked || !trackAccepts(preferredTrack, clip)) preferredTrack = null;
    const type = preferredTrack?.type || compatibleTrackType(clip);
    const candidates = doc.tracks.filter((track) => track.type === type && !track.locked && trackAccepts(track, clip));
    if (!preferredTrack && type === "video") candidates.reverse();
    if (preferredTrack) candidates.sort((a, b) => Math.abs(doc.tracks.indexOf(a) - preferredIndex) - Math.abs(doc.tracks.indexOf(b) - preferredIndex));
    const track = candidates.find((entry) => clipFits(entry, clip));
    if (track) {
      track.clips.push(clip);
      track.clips.sort((a, b) => a.start - b.start);
      return track;
    }
    return createClipTrack(doc, clip, type);
  }

  function createClipTrack(doc, clip, type = compatibleTrackType(clip), { above = null, independent = false } = {}) {
    const created = makeTrack(type === "animation" ? "video" : type);
    created.clips.push(clip);
    if (independent) created.independent = true;
    const sameType = doc.tracks.filter((track) => track.type === created.type && !track.presenterSelections);
    if (above && doc.tracks.includes(above)) doc.tracks.splice(doc.tracks.indexOf(above), 0, created);
    else if (!sameType.length) doc.tracks.push(created);
    else if (created.type === "audio") doc.tracks.splice(doc.tracks.indexOf(sameType.at(-1)) + 1, 0, created);
    else doc.tracks.splice(doc.tracks.indexOf(sameType[0]), 0, created);
    sortTracks(doc);
    return created;
  }

  function resolveOverlaps(doc) {
    for (const track of [...doc.tracks]) {
      if (track.type === "main" || track.presenterSelections) continue;
      track.clips.sort((a, b) => a.start - b.start);
      for (let index = 1; index < track.clips.length; index += 1) {
        const previous = track.clips[index - 1];
        const clip = track.clips[index];
        if (clip.start < clipEnd(previous) - 0.5) {
          track.clips.splice(index, 1);
          index -= 1;
          const others = track.independent ? [] : doc.tracks.filter((entry) => entry !== track && entry.type === track.type);
          const fallback = others.find((entry) => trackAccepts(entry, clip) && !entry.locked && clipFits(entry, clip));
          if (fallback) {
            fallback.clips.push(clip);
            fallback.clips.sort((a, b) => a.start - b.start);
          } else {
            const created = createClipTrack(doc, clip, track.type, { above: track, independent: track.independent });
            if (isMaterialTrack(track)) {
              created.hidden = track.hidden;
              created.muted = track.muted;
            }
          }
        }
      }
    }
    pruneEmptyTracks(doc);
  }

  // 空轨道会被收起，主轨与音频轨除外。
  function pruneEmptyTracks(doc) {
    const keep = new Set();
    for (const type of PERSISTENT_TYPES) {
      const lanes = doc.tracks.filter((track) => track.type === type);
      if (lanes.length && !lanes.some((track) => track.clips.length)) keep.add(lanes[0]);
    }
    doc.tracks = doc.tracks.filter((track) => track.clips.length || track.type === "main" || keep.has(track));
    ensurePersistentTracks(doc);
  }

  function moveToIndependentTracks(doc, ids) {
    const entries = allClips(doc).filter(({ track, clip }) => isMaterialTrack(track) && !track.locked
      && !track.independent && ids.has(clip.id));
    for (const { track, clip } of entries) {
      track.clips = track.clips.filter((entry) => entry !== clip);
      const created = createClipTrack(doc, clip, "video", { above: track, independent: true });
      created.hidden = track.hidden;
      created.muted = track.muted;
    }
    if (entries.length) pruneEmptyTracks(doc);
  }

  function adjacentMaterialTrack(doc, track, direction) {
    if (!isMaterialTrack(track) || track.locked) return null;
    const tracks = doc.tracks.filter(isMaterialTrack);
    const adjacent = tracks[tracks.indexOf(track) + direction];
    return adjacent && !adjacent.locked ? adjacent : null;
  }

  function moveMaterialTrack(doc, track, direction) {
    const adjacent = adjacentMaterialTrack(doc, track, direction);
    if (!adjacent) return;
    const from = doc.tracks.indexOf(track);
    const to = doc.tracks.indexOf(adjacent);
    [doc.tracks[from], doc.tracks[to]] = [doc.tracks[to], doc.tracks[from]];
  }

  // ---------- 剪辑操作 ----------

  function clipBlocks(track) {
    const blocks = [];
    for (const clip of track.clips) {
      const block = blocks.at(-1);
      if (track.type === "main" && clip.groupId && block?.[0].groupId === clip.groupId && block[0].unitId === clip.unitId) block.push(clip);
      else blocks.push([clip]);
    }
    return blocks;
  }

  function expandSelection(doc, ids) {
    const selected = new Set(ids);
    for (const block of clipBlocks(mainTrack(doc))) {
      if (block.length > 1 && block.some((clip) => selected.has(clip.id))) {
        for (const clip of block) selected.add(clip.id);
      }
    }
    return selected;
  }

  function combinableClips(doc, ids) {
    const main = mainTrack(doc);
    if (ids.size < 2 || main.locked) return [];
    const clips = main.clips.filter((clip) => ids.has(clip.id));
    if (clips.length !== ids.size) return [];
    const { unitId, groupId } = clips[0];
    const first = main.clips.indexOf(clips[0]);
    if (!unitId || clips.some((clip, index) => clip.unitId !== unitId || clip !== main.clips[first + index])) return [];
    return groupId && clips.every((clip) => clip.groupId === groupId) ? [] : clips;
  }

  function assignGroup(clips) {
    const groupId = clips.length > 1 ? uid("g") : "";
    for (const clip of clips) {
      if (groupId) clip.groupId = groupId;
      else delete clip.groupId;
    }
  }

  function combineClips(doc, ids) {
    const clips = combinableClips(doc, ids);
    if (!clips.length) return [];
    const main = mainTrack(doc);
    const first = main.clips.indexOf(clips[0]);
    const merged = [];
    const comparable = ({ id, groupId, start, in: sourceIn, out, ...settings }) => JSON.stringify(settings);
    for (const clip of clips) {
      const previous = merged.at(-1);
      // Undo an accidental cut only where the source and edit settings are continuous.
      if (previous && previous.out === clip.in && comparable(previous) === comparable(clip)) previous.out = clip.out;
      else merged.push(clip);
    }
    assignGroup(merged);
    main.clips.splice(first, clips.length, ...merged);
    packMain(doc);
    return merged.map((clip) => clip.id);
  }

  function splitClip(doc, clipId, time, linkage = true) {
    const found = findClip(doc, clipId);
    if (!found || found.track.locked) return null;
    const { track, clip } = found;
    if (time <= clip.start + MIN_CLIP_MS || time >= clipEnd(clip) - MIN_CLIP_MS) return null;
    const offset = (time - clip.start) * clip.speed;
    if (track.type === "main") {
      if (doc.narrationTrimSuggestions?.cuts.some((cut) => !Array.isArray(cut.anchors))) bindTrimSuggestions(doc);
      clip.trimAnchorId ||= clip.id;
    }
    const right = { ...clone(clip), id: uid(track.type === "main" ? "n" : "c"), in: clip.in + offset, start: time };
    delete right.narrationSplitOrigin;
    clip.out = clip.in + offset;
    const index = track.clips.indexOf(clip);
    track.clips.splice(index + 1, 0, right);
    if (track.type === "main") {
      if (clip.groupId) {
        const block = clipBlocks(track).find((entry) => entry.includes(clip));
        const cut = block.indexOf(right);
        assignGroup(block.slice(0, cut));
        assignGroup(block.slice(cut));
      }
      packMain(doc);
    }
    void linkage;
    return right;
  }

  function trimAt(doc, clipId, time, side, linkage = true) {
    const found = findClip(doc, clipId);
    if (!found || found.track.locked) return false;
    const { track, clip } = found;
    if (time <= clip.start + MIN_CLIP_MS / 2 || time >= clipEnd(clip) - MIN_CLIP_MS / 2) return false;
    const offset = (time - clip.start) * clip.speed;
    if (track.type === "main") {
      mutateMain(doc, () => {
        if (side === "left") clip.in += offset;
        else clip.out = clip.in + offset;
      }, { linkage });
    } else if (side === "left") {
      clip.in += offset;
      clip.start = time;
    } else {
      clip.out = clip.in + offset;
    }
    return true;
  }

  function deleteClips(doc, ids, { ripple = false, linkage = true } = {}) {
    if (doc.narrationTrimSuggestions?.cuts.some((cut) => !Array.isArray(cut.anchors))) bindTrimSuggestions(doc);
    const remove = new Set(ids);
    const main = mainTrack(doc);
    const removingMain = main.clips.some((clip) => remove.has(clip.id) && !main.locked);
    for (const track of doc.tracks) {
      if (track.type === "main" || track.locked || track.presenterSelections) continue;
      const removed = track.clips.filter((clip) => remove.has(clip.id));
      if (!removed.length) continue;
      track.clips = track.clips.filter((clip) => !remove.has(clip.id));
      if (ripple) {
        for (const gone of removed.sort((a, b) => b.start - a.start)) {
          const span = clipDuration(gone);
          for (const clip of track.clips) if (clip.start >= clipEnd(gone) - 0.5) clip.start -= span;
        }
      }
    }
    if (removingMain) {
      const anchors = linkage ? captureAnchors(doc).filter((anchor) => !remove.has(anchor.clip.id)) : [];
      main.clips = main.clips.filter((clip) => !remove.has(clip.id));
      packMain(doc);
      if (linkage) applyAnchors(doc, anchors);
    }
    resolveOverlaps(doc);
  }

  function setClipSpeed(doc, clipId, speed, linkage = true) {
    const found = findClip(doc, clipId);
    if (!found || found.clip.type !== "media" || found.clip.kind === "image") return;
    const value = clamp(num(speed, 1), 0.1, 10);
    if (found.track.type === "main") mutateMain(doc, () => { found.clip.speed = value; }, { linkage });
    else {
      found.clip.speed = value;
      resolveOverlaps(doc);
    }
  }

  function moveMainClip(doc, clipId, targetIndex, linkage = true) {
    const main = mainTrack(doc);
    const block = clipBlocks(main).find((entry) => entry.some((clip) => clip.id === clipId));
    if (!block || main.locked) return;
    const from = main.clips.indexOf(block[0]);
    if (targetIndex >= from && targetIndex <= from + block.length) return;
    mutateMain(doc, (track) => {
      track.clips.splice(from, block.length);
      const index = clamp(targetIndex > from ? targetIndex - block.length : targetIndex, 0, track.clips.length);
      track.clips.splice(index, 0, ...block);
    }, { linkage });
  }

  function editPoints(doc) {
    const points = new Set([0]);
    for (const track of doc.tracks) for (const clip of track.clips) {
      points.add(Math.round(clip.start));
      points.add(Math.round(clipEnd(clip)));
    }
    return [...points].sort((a, b) => a - b);
  }

  // 吸附目标：片段首尾 + 播放头（FreeCut 的 item-start / item-end / playhead 模型）。
  function snapEdges(doc, excludeIds = new Set(), playhead = null) {
    const edges = [];
    for (const track of doc.tracks) {
      if (track.hidden) continue;
      for (const clip of track.clips) {
        if (excludeIds.has(clip.id)) continue;
        edges.push(clip.start, clipEnd(clip));
      }
    }
    if (Number.isFinite(playhead)) edges.push(playhead);
    edges.push(0);
    return [...new Set(edges.map((value) => Math.round(value * 10) / 10))].sort((a, b) => a - b);
  }

  function nearestSnap(edges, value, threshold) {
    let lo = 0;
    let hi = edges.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (edges[mid] < value) lo = mid + 1;
      else hi = mid;
    }
    const index = lo;
    let best = null;
    for (const candidate of [edges[index - 1], edges[index]]) {
      if (candidate === undefined) continue;
      const distance = Math.abs(candidate - value);
      if (distance <= threshold && (!best || distance < best.distance)) best = { value: candidate, distance };
    }
    return best;
  }

  // ---------- 新建元素 ----------

  function mediaClip(source, start, { durationMs, role = "overlay", unitId = "" } = {}) {
    const kind = source.kind || mediaKind(source.path);
    const length = kind === "image" ? (durationMs || 4000) : Math.max(MIN_CLIP_MS, durationMs || source.durationMs || 4000);
    return {
      id: uid("c"), type: "media", role, kind, unitId, sourceId: source.id, name: source.name,
      start, in: 0, out: length, speed: 1, transform: defaultTransform(), color: defaultColor(),
      volume: 1, muted: role === "unit-animation",
    };
  }

  // 默认字体：微软雅黑。其余字体来自 工具包/字体，由资源库统一登记。
  const DEFAULT_FONT = { id: "font:microsoft-yahei", name: "微软雅黑", family: "Microsoft YaHei" };
  const CAPTION_EFFECTS = [
    {
      id: "editorial_outline", name: "极简策展描边", desc: "清晰黑描边 + 柔影",
      color: "#f8f6f0", subColor: "#dcd8ce", strokeColor: "#121418", strokeWidth: 4,
      bold: true, background: "", shadowBlur: 10, shadowColor: "rgba(0,0,0,0.65)", shadowOffsetY: 3, accentBar: "",
    },
    {
      id: "cinema_capsule", name: "黑底半透胶囊", desc: "高级圆角深黑底条",
      color: "#ffffff", subColor: "#d8dde6", strokeColor: "#000000", strokeWidth: 0,
      bold: true, background: "rgba(14,16,22,0.76)", shadowBlur: 0, shadowColor: "", shadowOffsetY: 0, accentBar: "",
    },
    {
      id: "warm_gold_shadow", name: "电影暖金质感", desc: "暖金主字 + 影院阴影",
      color: "#f7d774", subColor: "#f0e8d0", strokeColor: "#1b160c", strokeWidth: 3,
      bold: true, background: "", shadowBlur: 14, shadowColor: "rgba(0,0,0,0.78)", shadowOffsetY: 4, accentBar: "",
    },
    {
      id: "crimson_bar", name: "红标画报条", desc: "左侧红竖条 + 策展底卡",
      color: "#ffffff", subColor: "#cfd5df", strokeColor: "#000000", strokeWidth: 0,
      bold: true, background: "rgba(10,12,18,0.82)", shadowBlur: 0, shadowColor: "", shadowOffsetY: 0, accentBar: "#e53935",
    },
    {
      id: "pop_yellow_outline", name: "高能醒目黄黑", desc: "亮黄粗字 + 强对比描边",
      color: "#ffe45e", subColor: "#ffffff", strokeColor: "#141414", strokeWidth: 7,
      bold: true, background: "", shadowBlur: 6, shadowColor: "rgba(0,0,0,0.6)", shadowOffsetY: 3, accentBar: "",
    },
    {
      id: "clean_plain", name: "纯净无描边", desc: "极简原字无描边底色",
      color: "#ffffff", subColor: "#d8d8d8", strokeColor: "#000000", strokeWidth: 0,
      bold: false, background: "", shadowBlur: 4, shadowColor: "rgba(0,0,0,0.35)", shadowOffsetY: 2, accentBar: "",
    },
  ];
  const TEXT_STYLES = {
    default: { content: "默认文本", fontSize: 72, color: "#ffffff", strokeColor: "#000000", strokeWidth: 0, bold: true, background: "", y: 0 },
    subtitle: {
      content: "字幕文字", fontSize: 52, color: "#f8f6f0", subColor: "#dcd8ce", subFontSize: 26,
      strokeColor: "#121418", strokeWidth: 4, bold: true, background: "",
      shadowBlur: 10, shadowColor: "rgba(0,0,0,0.65)", shadowOffsetY: 3, accentBar: "",
      effectPreset: "editorial_outline", bilingual: false, subContent: "", y: 420,
    },
  };

  function textClip(start, styleKey = "default", overrides = {}) {
    const style = TEXT_STYLES[styleKey] || TEXT_STYLES.default;
    const duration = overrides.durationMs || 3000;
    const font = overrides.font || DEFAULT_FONT;
    const content = overrides.content || style.content;
    return {
      id: uid("x"), type: "text", role: "overlay", kind: "text", name: content,
      start, in: 0, out: duration, speed: 1,
      transform: { ...defaultTransform(), x: overrides.x ?? 0, y: overrides.y ?? style.y },
      color: defaultColor(), volume: 0, muted: true,
      text: {
        content,
        fontSize: overrides.fontSize ?? style.fontSize,
        color: overrides.color ?? style.color,
        strokeColor: overrides.strokeColor ?? style.strokeColor,
        strokeWidth: overrides.strokeWidth ?? style.strokeWidth,
        bold: overrides.bold ?? style.bold,
        background: overrides.background ?? style.background,
        align: overrides.align || "center",
        fontId: font.id, fontName: font.name, fontFamily: font.family, fontWeight: font.weight || 0,
        effectPreset: overrides.effectPreset ?? style.effectPreset ?? "",
        shadowBlur: overrides.shadowBlur ?? style.shadowBlur ?? 0,
        shadowColor: overrides.shadowColor ?? style.shadowColor ?? "",
        shadowOffsetY: overrides.shadowOffsetY ?? style.shadowOffsetY ?? 0,
        accentBar: overrides.accentBar ?? style.accentBar ?? "",
        bilingual: Boolean(overrides.bilingual ?? style.bilingual ?? false),
        subContent: overrides.subContent ?? style.subContent ?? "",
        subFontSize: overrides.subFontSize ?? style.subFontSize ?? Math.max(14, Math.round((overrides.fontSize ?? style.fontSize) * 0.5)),
        subColor: overrides.subColor ?? style.subColor ?? "#dcd8ce",
      },
    };
  }

  // 按逐字时间生成字幕：在标点处断句，每句的出现与消失卡在第一个字与下一句第一个字。
  function captionPhrases(load, mapped) {
    const phrases = [];
    const byUnit = new Map();
    for (const row of mapped) {
      if (!byUnit.has(row.unitId)) byUnit.set(row.unitId, new Map());
      byUnit.get(row.unitId).set(row.index, row);
    }
    for (const unit of load.units || []) {
      const rows = byUnit.get(unit.unitId);
      if (!rows) continue;
      const text = unit.alignedText || unit.narration || "";
      let pointer = 0;
      let current = { text: "", first: null, last: null };
      const flush = () => {
        if (current.first && current.text.trim()) phrases.push({ unitId: unit.unitId, text: current.text.trim(), start: current.first.t0, end: current.last.t1 });
        current = { text: "", first: null, last: null };
      };
      for (const char of text) {
        const isContent = /[\p{L}\p{N}\p{S}\p{M}]/u.test(char);
        if (isContent) {
          const source = unit.characters[pointer];
          let row = null;
          if (source && source.char === char) {
            row = rows.get(pointer);
            pointer += 1;
          }
          if (row) {
            current.first ||= row;
            current.last = row;
            current.text += char;
          } else if (current.first) {
            flush();
          }
          if ([...current.text].length >= 16) flush();
        } else if (/[，。！？；、,.!?;：:…\n]/u.test(char)) {
          flush();
        } else if (current.first) {
          current.text += char;
        }
      }
      flush();
    }
    phrases.sort((a, b) => a.start - b.start);
    for (let index = 0; index < phrases.length; index += 1) {
      const next = phrases[index + 1];
      const desiredEnd = next ? Math.min(next.start, phrases[index].end + 600) : phrases[index].end + 400;
      phrases[index].end = Math.max(phrases[index].start + 300, desiredEnd);
    }
    return phrases;
  }

  // ---------- 颜色与几何（预览与导出共用同一套换算） ----------

  function colorCss(color = {}) {
    const brightness = clamp(num(color.brightness), -100, 100);
    const contrast = clamp(num(color.contrast), -100, 100);
    const saturation = clamp(num(color.saturation), -100, 100);
    const hue = clamp(num(color.hue), -100, 100);
    const parts = [];
    if (brightness) parts.push(`brightness(${(1 + brightness / 100 * 0.6).toFixed(4)})`);
    if (contrast) parts.push(`contrast(${(1 + contrast / 100 * 0.7).toFixed(4)})`);
    if (saturation) parts.push(`saturate(${(1 + saturation / 100).toFixed(4)})`);
    if (hue) parts.push(`hue-rotate(${(hue * 1.8).toFixed(2)}deg)`);
    return parts.join(" ");
  }

  function fitSize(sourceWidth, sourceHeight, canvas, fit = "contain") {
    const width = Math.max(1, sourceWidth || canvas.width);
    const height = Math.max(1, sourceHeight || canvas.height);
    if (fit === "none") return { width, height };
    const scale = Math.min(canvas.width / width, canvas.height / height);
    return { width: width * scale, height: height * scale };
  }

  function formatTimecode(ms, fps = 30) {
    const value = Math.max(0, Math.round(ms));
    const totalSeconds = Math.floor(value / 1000);
    const frames = Math.floor((value % 1000) / (1000 / fps));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
  }

  function formatShort(ms) {
    const value = Math.max(0, ms) / 1000;
    if (value < 60) return `${value.toFixed(1)}s`;
    const minutes = Math.floor(value / 60);
    return `${minutes}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  }

  // ---------- 给大模型读取的成片时间线 ----------

  function buildTimelineExport(doc, load, mapped, extra = {}) {
    const spans = unitSpans(doc);
    const charsByUnit = new Map();
    for (const row of mapped) {
      if (!charsByUnit.has(row.unitId)) charsByUnit.set(row.unitId, []);
      charsByUnit.get(row.unitId).push({ index: row.index, char: row.char, startMs: Math.round(row.t0), endMs: Math.round(row.t1), sourceStartMs: row.sourceStartMs, sourceEndMs: row.sourceEndMs });
    }
    const anchorFor = (time) => {
      const index = Math.max(0, lowerBound(mapped, time + 0.5, "t0") - 1);
      const row = mapped[index];
      return row ? { unitId: row.unitId, charIndex: row.index, char: row.char, charStartMs: Math.round(row.t0), offsetMs: Math.round(time - row.t0) } : null;
    };
    return {
      schemaVersion: 1,
      说明: "剪辑工作台生成的成片时间线。时间单位为毫秒，均以最终成片时间轴为准。units[].characters 是每个字在成片中的出现与结束时间；tracks[].clips 是每段口播、视频、图片、音频与文字在成片中的时间段、源素材裁切范围和画面参数，anchor 指出该元素出现时正在念的字；文字片段的 text.fontId / fontName 对应资源库里的字体。resourceLibrary 指向用户打过标签的音乐、音效、图片、视频与字体，可按标签挑选素材。",
      projectId: doc.projectId, projectName: load.projectName, updatedAt: new Date().toISOString(),
      resourceLibrary: extra.resourceLibrary || null,
      canvas: doc.canvas, durationMs: Math.round(timelineDuration(doc)),
      units: (load.units || []).map((unit) => {
        const span = spans.get(unit.unitId);
        const characters = charsByUnit.get(unit.unitId) || [];
        return {
          unitId: unit.unitId, order: unit.order, title: unit.title, text: unit.alignedText || unit.narration,
          textMatchesManuscript: unit.textMatches,
          timelineStartMs: span ? Math.round(span.start) : null, timelineEndMs: span ? Math.round(span.end) : null,
          characters, removedCharacters: Math.max(0, unit.characters.length - characters.length),
        };
      }),
      tracks: doc.tracks.map((track, order) => ({
        trackId: track.id, type: track.type, name: track.name, order, hidden: track.hidden, muted: track.muted,
        clips: track.clips.map((clip) => {
          const source = clip.sourceId ? doc.sources[clip.sourceId] : null;
          return {
            clipId: clip.id, kind: clip.type === "media" ? clip.kind || source?.kind : clip.type, role: clip.role, name: clip.name,
            unitId: clip.unitId || null, path: source?.path || null,
            startMs: Math.round(clip.start), endMs: Math.round(clipEnd(clip)),
            sourceInMs: Math.round(clip.in), sourceOutMs: Math.round(clip.out), speed: clip.speed,
            transform: clip.transform, color: clip.color, volume: clip.volume, muted: clip.muted,
            text: clip.text || null, anchor: anchorFor(clip.start),
          };
        }),
      })),
    };
  }

  // ---------- 撤销 / 恢复 ----------

  function createHistory(limit = 120) {
    return { undo: [], redo: [], limit };
  }

  function snapshot(doc) {
    if (doc.narrationTrimSuggestions?.cuts.some((cut) => !Array.isArray(cut.anchors))) bindTrimSuggestions(doc);
    return JSON.stringify({ tracks: doc.tracks, canvas: doc.canvas, narrationTrimSuggestions: doc.narrationTrimSuggestions });
  }

  function restore(doc, text) {
    const value = JSON.parse(text);
    doc.tracks = value.tracks;
    doc.canvas = value.canvas;
    doc.narrationTrimSuggestions = value.narrationTrimSuggestions || null;
  }

  // ---------- 口播剪辑建议应用 ----------

  /**
   * 应用口播剪辑建议：根据标记的删除区间分割主轨片段并移除
   * @param {Object} doc - 文档对象
   * @param {Array<{startMs: number, endMs: number}>} cuts - 要删除的时间区间数组
   * @returns {Array<string>} 被删除的片段ID数组
   */
  function applyTrimSuggestionsToMain(doc, cuts) {
    if (!cuts || cuts.length === 0) return [];

    const main = mainTrack(doc);
    if (!main) return [];

    // 按时间排序删除区间
    const sortedCuts = [...cuts].sort((a, b) => a.startMs - b.startMs);
    const deletedIds = [];

    // 从后向前处理，避免索引变化问题
    for (let i = main.clips.length - 1; i >= 0; i--) {
      const clip = main.clips[i];
      const clipStart = clip.start;
      const clipEnd = clipEnd(clip);

      for (const cut of sortedCuts) {
        // 片段完全在删除区间之前或之后，跳过
        if (clipEnd <= cut.startMs || clipStart >= cut.endMs) continue;

        // 片段完全在删除区间内
        if (clipStart >= cut.startMs && clipEnd <= cut.endMs) {
          deletedIds.push(clip.id);
          main.clips.splice(i, 1);
          break;
        }

        // 片段横跨删除区间的开始
        if (clipStart < cut.startMs && clipEnd > cut.startMs) {
          if (clipEnd <= cut.endMs) {
            // 只截掉尾部
            clip.out = clip.in + (cut.startMs - clipStart) * clip.speed;
          } else {
            // 分成两段：删除区间前和后
            const beforeOut = clip.in + (cut.startMs - clipStart) * clip.speed;
            const afterIn = clip.in + (cut.endMs - clipStart) * clip.speed;
            const afterClip = {
              ...clone(clip),
              id: uid(),
              start: cut.endMs,
              in: afterIn,
            };
            clip.out = beforeOut;
            main.clips.splice(i + 1, 0, afterClip);
          }
        }
        // 片段横跨删除区间的结束
        else if (clipStart >= cut.startMs && clipStart < cut.endMs && clipEnd > cut.endMs) {
          // 截掉头部
          const removed = cut.endMs - clipStart;
          clip.start = cut.endMs;
          clip.in += removed * clip.speed;
        }
      }
    }

    // 重新打包主轨，消除时间间隙
    packMain(doc);

    return deletedIds;
  }

  Object.assign(Studio, {
    TRACK_META, PERSISTENT_TYPES, MIN_CLIP_MS, RATIOS, DEFAULT_FONT, TEXT_STYLES, CAPTION_EFFECTS,
    uid, clamp, num, clone, escape, clipDuration, clipEnd, defaultTransform, defaultColor, mediaKind, fileUrl, baseName,
    narrationClip, sourceIdFor, ensureSource, sortTracks, makeTrack, mainTrack, animationTrack, ensurePersistentTracks, laneFor, isMaterialTrack, findClip, allClips, packMain, timelineDuration, skipTrimTime, trimCutBounds,
    bindTrimSuggestions, remapTrimSuggestions, roughSourceCuts,
    narrationSignature, narrationContentSignature, rebuildNarration, createDocument, normalizeDocument, buildCharacterIndex, mapCharacters, unitSpans, syncPresenterSelections, lowerBound,
    captureAnchors, applyAnchors, mutateMain, clipFits, trackAccepts, placeOnTrack, createClipTrack, resolveOverlaps, pruneEmptyTracks,
    moveToIndependentTracks, adjacentMaterialTrack, moveMaterialTrack,
    clipBlocks, expandSelection, combinableClips, combineClips, splitClip, trimAt, deleteClips, setClipSpeed, moveMainClip, editPoints, snapEdges, nearestSnap,
    mediaClip, textClip, captionPhrases, colorCss, fitSize, formatTimecode, formatShort,
    buildTimelineExport, createHistory, snapshot, restore, applyTrimSuggestionsToMain, importedMedia,
  });
})();
