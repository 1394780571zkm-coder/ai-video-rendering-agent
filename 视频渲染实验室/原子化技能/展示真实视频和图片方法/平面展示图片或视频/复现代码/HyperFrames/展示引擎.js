(function () {
  "use strict";

  var DEFAULT_CONFIG = {
    styleId: "single-hero",
    frameTreatment: "editorial-card",
    duration: 5.4,
    fps: 30,
    canvas: { width: 1920, height: 1080 },
    theme: {
      bg: "#F2EBDC",
      ink: "#171A1D",
      accent: "#FF5A36",
      surface: "#FFF9EF",
    },
    copy: {
      ghost: "现场",
      keywords: [],
      sourceLabel: "",
      relation: "",
      showRelation: false,
    },
    focusIndex: 1,
    compareIndex: 4,
    focusSequence: [],
    media: [
      {
        type: "image",
        src: "素材占位/占位图片.svg",
        label: "占位验证",
        fit: "cover",
        cropFocus: "center",
        mediaStart: 0,
        loop: false,
      },
    ],
  };

  var STYLE_LIMITS = {
    "single-hero": { min: 1, max: 5 },
    "semantic-card": { min: 1, max: 1 },
    "window-stack": { min: 2, max: 4 },
    "source-callout": { min: 1, max: 1 },
    "source-popup": { min: 1, max: 1 },
    "split-compare": { min: 2, max: 2 },
    "multi-carousel": { min: 3, max: 6 },
    "triple-row": { min: 3, max: 3 },
    "quad-grid": { min: 4, max: 4 },
    "flat-grid": { min: 1, max: 7 },
    "spotlight-grid": { min: 4, max: 7 },
  };

  window.__真实媒体展示布局规格 = {
    画布: {
      比例: "16:9",
      默认宽: 1920,
      默认高: 1080,
      中心点: { x: 960, y: 540 },
      安全边距: { 左右: 96, 上下: 72, 底部字幕保留: 150 },
    },
    风格: {
      主体单卡: { styleId: "single-hero", 窗口数: 1, 同槽素材数: "1-5" },
      语义点缀卡: { styleId: "semantic-card", 窗口数: 1, 重点词数: "0-2" },
      层叠窗口: { styleId: "window-stack", 窗口数: "2-4" },
      来源连线框: { styleId: "source-callout", 窗口数: 1, 来源: "可选" },
      来源弹窗: { styleId: "source-popup", 窗口数: 1, 来源: "可选" },
      双窗对照: { styleId: "split-compare", 窗口数: 2 },
      多窗走马灯: { styleId: "multi-carousel", 窗口数: "3-6" },
      三窗横向并列: { styleId: "triple-row", 窗口数: 3 },
      四窗二乘二网格: { styleId: "quad-grid", 窗口数: 4 },
      平面等权陈列: { styleId: "flat-grid", 窗口数: "1-7" },
      并列点名聚焦: { styleId: "spotlight-grid", 窗口数: "4-7" },
    },
    文字规则: {
      默认可见解释文字: 0,
      语义点缀同帧上限: 2,
      来源文字上限: 1,
      文字与媒体像素重叠: "禁止",
    },
  };

  var root = document.getElementById("root");
  var currentConfig = null;
  var currentTimeline = null;
  var mediaRecords = [];
  var readyPromise = Promise.resolve();

  function mergeConfig(input) {
    input = input || {};
    return {
      styleId: input.styleId || DEFAULT_CONFIG.styleId,
      frameTreatment: input.frameTreatment || DEFAULT_CONFIG.frameTreatment,
      duration: Number(input.duration || DEFAULT_CONFIG.duration),
      fps: Number(input.fps || DEFAULT_CONFIG.fps),
      canvas: Object.assign({}, DEFAULT_CONFIG.canvas, input.canvas || {}),
      theme: Object.assign({}, DEFAULT_CONFIG.theme, input.theme || {}),
      copy: Object.assign({}, DEFAULT_CONFIG.copy, input.copy || {}),
      focusIndex: Number.isFinite(Number(input.focusIndex)) ? Number(input.focusIndex) : DEFAULT_CONFIG.focusIndex,
      compareIndex: Number.isFinite(Number(input.compareIndex)) ? Number(input.compareIndex) : DEFAULT_CONFIG.compareIndex,
      focusSequence: Array.isArray(input.focusSequence)
        ? input.focusSequence
            .map(function (item) {
              return { index: Number(item && item.index), at: Number(item && item.at) };
            })
            .filter(function (item) {
              return Number.isFinite(item.index) && Number.isFinite(item.at);
            })
        : [],
      media: Array.isArray(input.media) && input.media.length ? input.media.map(normalizeMedia) : DEFAULT_CONFIG.media.map(normalizeMedia),
    };
  }

  function normalizeMedia(item, index) {
    item = item || {};
    var type = item.type === "video" ? "video" : "image";
    return {
      type: type,
      src: item.src || DEFAULT_CONFIG.media[0].src,
      label: item.label || "素材 " + String((index || 0) + 1).padStart(2, "0"),
      fit: item.fit === "contain" ? "contain" : "cover",
      cropFocus: item.cropFocus || "center",
      mediaStart: Number(item.mediaStart || 0),
      showAt: Number.isFinite(Number(item.showAt)) ? Number(item.showAt) : null,
      showDuration: Number.isFinite(Number(item.showDuration)) ? Number(item.showDuration) : null,
      loop: item.loop !== false,
    };
  }

  function validateForBrowser(config) {
    if (!STYLE_LIMITS[config.styleId]) throw new Error("未知 styleId：" + config.styleId);
    if (["editorial-card", "pixel-browser"].indexOf(config.frameTreatment) < 0) {
      throw new Error("未知 frameTreatment：" + config.frameTreatment);
    }
    if (config.frameTreatment === "pixel-browser" && config.styleId !== "single-hero") {
      throw new Error("pixel-browser 只允许用于 single-hero，避免浏览器外框削弱多窗关系");
    }
    var limit = STYLE_LIMITS[config.styleId];
    if (config.media.length < limit.min || config.media.length > limit.max) {
      throw new Error(config.styleId + " 需要 " + limit.min + "-" + limit.max + " 个素材，当前为 " + config.media.length);
    }
    if (!(config.duration > 0)) throw new Error("duration 必须大于 0");
    config.media.forEach(function (item, index) {
      if (!item.src) throw new Error("media[" + index + "].src 不能为空");
    });
    var keywords = Array.isArray(config.copy.keywords) ? config.copy.keywords.filter(Boolean) : [];
    if (config.styleId === "semantic-card" && keywords.length > 2) throw new Error("semantic-card 同一画面最多允许 2 个短词");
    keywords.forEach(function (word, index) {
      var length = Array.from(String(word).trim()).length;
      if (length < 1 || length > 6) throw new Error("keywords[" + index + "] 必须为 1-6 个字符的短词");
    });
    if (Array.from(String(config.copy.sourceLabel || "").trim()).length > 12) throw new Error("sourceLabel 最多 12 个字符，请改成真实来源短名");
    if (config.copy.showRelation === true && Array.from(String(config.copy.relation || "").trim()).length > 4) {
      throw new Error("relation 最多 4 个字符");
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function shortText(value, maxLength) {
    var chars = Array.from(String(value || "").trim());
    return chars.length <= maxLength ? chars.join("") : chars.slice(0, Math.max(1, maxLength - 1)).join("") + "…";
  }

  function addBase(config) {
    root.innerHTML = "";
    root.style.width = config.canvas.width + "px";
    root.style.height = config.canvas.height + "px";
    root.setAttribute("data-width", String(config.canvas.width));
    root.setAttribute("data-height", String(config.canvas.height));
    root.setAttribute("data-duration", String(config.duration));
    root.setAttribute("data-style", config.styleId);
    root.classList.remove("ring-scene");
    root.style.setProperty("--bg", config.theme.bg);
    root.style.setProperty("--ink", config.theme.ink);
    root.style.setProperty("--accent", config.theme.accent);
    root.style.setProperty("--surface", config.theme.surface);

    var surface = el("section", "scene-surface clip");
    surface.id = "真实媒体展示场景";
    surface.setAttribute("data-start", "0");
    surface.setAttribute("data-duration", String(config.duration));
    surface.setAttribute("data-track-index", "1");
    surface.appendChild(el("div", "paper-grid"));
    surface.appendChild(el("div", "paper-grain"));

    var hAxis = el("div", "axis horizontal");
    var vAxis = el("div", "axis vertical");
    surface.appendChild(hAxis);
    surface.appendChild(vAxis);

    var ghost = el("div", "ghost-word", config.copy.ghost || "MEDIA");
    surface.appendChild(ghost);

    surface.appendChild(el("div", "corner-mark tl"));
    surface.appendChild(el("div", "corner-mark br"));

    root.appendChild(surface);
    return {
      surface: surface,
      ghost: ghost,
      hAxis: hAxis,
      vAxis: vAxis,
    };
  }

  function cropPosition(value) {
    var map = {
      center: "center center",
      top: "center top",
      bottom: "center bottom",
      left: "left center",
      right: "right center",
      "top-left": "left top",
      "top-right": "right top",
      "bottom-left": "left bottom",
      "bottom-right": "right bottom",
    };
    return map[value] || value || "center center";
  }

  function addMediaElement(viewport, spec, recordOptions) {
    var node;
    if (spec.type === "video") {
      node = document.createElement("video");
      node.muted = true;
      node.playsInline = true;
      node.preload = "auto";
      node.setAttribute("muted", "");
      node.setAttribute("playsinline", "");
      node.src = spec.src;
      node.pause();
    } else {
      node = document.createElement("img");
      node.alt = "";
      node.src = spec.src;
    }
    node.style.objectFit = spec.fit;
    node.style.objectPosition = cropPosition(spec.cropFocus);
    node.style.position = "absolute";
    node.style.inset = "0";
    viewport.appendChild(node);

    var record = {
      element: node,
      type: spec.type,
      mediaStart: spec.mediaStart,
      activeStart: recordOptions && Number.isFinite(recordOptions.activeStart) ? recordOptions.activeStart : 0,
      activeEnd: recordOptions && Number.isFinite(recordOptions.activeEnd) ? recordOptions.activeEnd : currentConfig.duration,
      loop: spec.loop,
    };
    mediaRecords.push(record);
    return node;
  }

  function addWindow(parent, options, specs) {
    options = options || {};
    specs = specs || [];
    var win = el("article", "media-window clean" + (options.compact ? " compact" : "") + (options.context ? " context" : ""));
    win.id = options.id || "media-window-" + (mediaRecords.length + 1);
    win.style.left = options.x + "px";
    win.style.top = options.y + "px";
    win.style.width = options.w + "px";
    win.style.height = options.h + "px";
    if (options.z) win.style.zIndex = String(options.z);

    var viewport = el("div", "media-viewport");
    win.appendChild(viewport);

    var assets = [];
    specs.forEach(function (spec, index) {
      var timing = options.timings && options.timings[index] ? options.timings[index] : null;
      var mediaNode = addMediaElement(viewport, spec, timing);
      mediaNode.style.opacity = index === 0 ? "1" : "0";
      assets.push(mediaNode);
    });

    parent.appendChild(win);
    return { element: win, viewport: viewport, assets: assets };
  }

  function scheduleSingleSlot(tl, windowObject, config) {
    var assets = windowObject.assets;
    if (assets.length <= 1) return;
    var automaticSpan = Math.max(0.6, (config.duration - 0.5) / assets.length);
    assets.forEach(function (asset, index) {
      var spec = config.media[index];
      var start = spec.showAt === null ? index * automaticSpan : spec.showAt;
      var end = spec.showDuration === null ? (index + 1) * automaticSpan : start + spec.showDuration;
      mediaRecords[index].activeStart = start;
      mediaRecords[index].activeEnd = Math.min(config.duration, end);
      if (index === 0) {
        tl.set(asset, { opacity: 1 }, 0);
      } else {
        tl.set(assets[index - 1], { opacity: 0 }, start);
        tl.set(asset, { opacity: 1 }, start);
      }
    });
  }

  function animateBase(tl, base, config) {
    tl.fromTo(base.hAxis, { scaleX: 0 }, { scaleX: 1, duration: 0.72, ease: "expo.out" }, 0.16);
    tl.fromTo(base.vAxis, { scaleY: 0 }, { scaleY: 1, duration: 0.58, ease: "power4.out" }, 0.24);
    tl.fromTo(base.ghost, { x: 90, opacity: 0 }, { x: 0, opacity: 1, duration: 0.9, ease: "expo.out" }, 0.32);
    var grain = base.surface.querySelector(".paper-grain");
    tl.fromTo(grain, { x: -16, y: 8, scale: 1 }, { x: 22, y: -10, scale: 1.025, duration: config.duration, ease: "sine.inOut" }, 0);
  }

  function buildSingleHero(base, config, tl) {
    var win = addWindow(
      base.surface,
      {
        id: "single-hero-window",
        x: 170,
        y: 115,
        w: 1580,
        h: 820,
      },
      config.media,
    );

    tl.fromTo(win.element, { x: -150, y: 72, scale: 0.94, rotation: -2.2, opacity: 0 }, { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.78, ease: "expo.out" }, 0.24);
    if (win.assets[0]) {
      tl.fromTo(win.assets[0], { scale: 1 }, { scale: 1.025, duration: Math.max(1, config.duration - 0.45), ease: "sine.inOut" }, 0.32);
    }
    scheduleSingleSlot(tl, win, config);
    tl.to(win.element, { scale: 0.988, duration: 0.28, ease: "power2.in" }, Math.max(0, config.duration - 0.32));
  }

  function buildPixelBrowserHero(base, config, tl) {
    var shell = el("div", "pixel-browser-shell");
    shell.id = "pixel-browser-shell";
    shell.style.transformPerspective = "1260px";

    var castShadow = el("div", "pixel-browser-cast-shadow");
    var browser = el("div", "pixel-browser-body");
    var chrome = el("div", "pixel-browser-chrome");
    var tab = el("div", "pixel-browser-tab");
    var tools = el("div", "pixel-browser-tools");
    var address = el("div", "pixel-browser-address");
    var controls = el("div", "pixel-browser-controls");
    var addressGlyph = el("div", "pixel-browser-address-glyph");

    for (var toolIndex = 0; toolIndex < 3; toolIndex += 1) tools.appendChild(el("span", "pixel-browser-tool tool-" + toolIndex));
    for (var controlIndex = 0; controlIndex < 3; controlIndex += 1) controls.appendChild(el("span", "pixel-browser-control control-" + controlIndex));
    address.appendChild(addressGlyph);
    chrome.appendChild(tab);
    chrome.appendChild(tools);
    chrome.appendChild(address);
    chrome.appendChild(controls);
    browser.appendChild(chrome);
    shell.appendChild(castShadow);
    shell.appendChild(browser);
    base.surface.appendChild(shell);

    var win = addWindow(
      browser,
      {
        id: "pixel-browser-media-window",
        x: 31,
        y: 90,
        w: 1387,
        h: 780,
        z: 4,
      },
      config.media,
    );
    win.element.classList.add("pixel-browser-media");

    tl.fromTo(
      shell,
      { x: -178, y: 136, z: -360, scale: 0.74, rotation: -8.4, rotationY: -29, rotationX: 11.5, transformPerspective: 1260, opacity: 0 },
      { x: -66, y: 40, z: 14, scale: 0.858, rotation: -5.0, rotationY: -18.8, rotationX: 7.5, transformPerspective: 1260, opacity: 1, duration: 1.06, ease: "none" },
      0.24,
    );
    tl.fromTo(castShadow, { opacity: 0, x: -52, y: 60, z: -110 }, { opacity: 0.68, x: 0, y: 0, z: -110, duration: 0.64, ease: "power3.out" }, 0.54);
    tl.fromTo(browser, { z: -90 }, { z: 0, duration: 0.82, ease: "power3.out" }, 0.32);
    if (win.assets[0]) {
      tl.fromTo(win.assets[0], { scale: 1.045 }, { scale: 1, duration: Math.max(1.2, config.duration - 1.1), ease: "sine.inOut" }, 0.44);
    }
    scheduleSingleSlot(tl, win, config);
    var driftStart = 1.3;
    var driftPoses = [
      { x: -52, y: 31, z: 30, scale: 0.872, rotation: -4.25, rotationY: -16.4, rotationX: 6.05 },
      { x: -40, y: 25, z: 43, scale: 0.882, rotation: -3.7, rotationY: -14.6, rotationX: 5.2 },
      { x: -34, y: 23, z: 50, scale: 0.888, rotation: -3.4, rotationY: -13.7, rotationX: 4.8 },
      { x: -38, y: 25, z: 50, scale: 0.888, rotation: -3.55, rotationY: -14.0, rotationX: 4.95 },
      { x: -49, y: 32, z: 38, scale: 0.878, rotation: -4.1, rotationY: -15.8, rotationX: 5.8 },
      { x: -63, y: 42, z: 22, scale: 0.864, rotation: -4.8, rotationY: -18.1, rotationX: 6.9 },
      { x: -78, y: 51, z: 7, scale: 0.842, rotation: -5.5, rotationY: -20.0, rotationX: 7.9 },
      { x: -88, y: 55, z: 0, scale: 0.832, rotation: -5.9, rotationY: -20.8, rotationX: 8.35 },
      { x: -86, y: 53, z: 3, scale: 0.836, rotation: -5.8, rotationY: -20.5, rotationX: 8.15 },
      { x: -76, y: 48, z: 11, scale: 0.846, rotation: -5.35, rotationY: -19.1, rotationX: 7.5 },
      { x: -63, y: 41, z: 21, scale: 0.86, rotation: -4.8, rotationY: -17.4, rotationX: 6.7 },
      { x: -50, y: 33, z: 32, scale: 0.873, rotation: -4.2, rotationY: -15.7, rotationX: 5.9 },
      { x: -66, y: 40, z: 14, scale: 0.858, rotation: -5.0, rotationY: -18.8, rotationX: 7.5 },
    ];
    var driftDuration = Math.max(0.06, (config.duration - driftStart) / driftPoses.length);
    driftPoses.forEach(function (pose) {
      pose.duration = driftDuration;
      pose.ease = "none";
    });
    tl.to(shell, { keyframes: driftPoses, ease: "none" }, driftStart);
  }

  var SEMANTIC_CARD_BOUNDS = { x: 370, y: 175, w: 1180, h: 700, overlap: 10 };

  function keywordPosition(index, count) {
    var b = SEMANTIC_CARD_BOUNDS;
    var leftEdgeRight = 1920 - (b.x + b.overlap);
    var rightEdgeLeft = b.x + b.w - b.overlap;
    var topEdgeBottom = 1080 - (b.y + b.overlap);
    if (count === 1) {
      return { left: 790, bottom: topEdgeBottom, rotation: 0, fromX: 0, fromY: -44 };
    }
    return [
      { right: leftEdgeRight, top: 330, rotation: 0, fromX: -48, fromY: 0 },
      { left: rightEdgeLeft, top: 330, rotation: 0, fromX: 48, fromY: 0 },
    ][index % 2];
  }

  function buildSemanticCard(base, config, tl) {
    var keywords = Array.isArray(config.copy.keywords) ? config.copy.keywords.filter(Boolean).slice(0, 2) : [];
    var tagNodes = [];
    keywords.forEach(function (word, index) {
      var p = keywordPosition(index, keywords.length);
      var tag = el("div", "keyword-tag attached", word);
      ["left", "right", "top", "bottom"].forEach(function (key) {
        if (p[key] !== undefined) tag.style[key] = p[key] + "px";
      });
      tag.style.rotation = p.rotation + "deg";
      base.surface.appendChild(tag);
      tagNodes.push({ node: tag, position: p });
    });

    var win = addWindow(
      base.surface,
      {
        id: "semantic-window",
        x: SEMANTIC_CARD_BOUNDS.x,
        y: SEMANTIC_CARD_BOUNDS.y,
        w: SEMANTIC_CARD_BOUNDS.w,
        h: SEMANTIC_CARD_BOUNDS.h,
        z: 12,
      },
      config.media,
    );
    tl.fromTo(win.element, { y: 88, scale: 0.91, rotation: 1.8, opacity: 0 }, { y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.76, ease: "expo.out" }, 0.24);
    tagNodes.forEach(function (entry, index) {
      tl.fromTo(
        entry.node,
        { x: entry.position.fromX, y: entry.position.fromY, scale: 0.78, opacity: 0 },
        { x: 0, y: 0, scale: 1, opacity: 1, duration: 0.44 + (index % 2) * 0.1, ease: index % 2 ? "back.out(1.25)" : "power4.out" },
        0.72 + index * 0.085,
      );
    });
    if (win.assets[0]) tl.fromTo(win.assets[0], { scale: 1 }, { scale: 1.028, duration: config.duration - 0.5, ease: "sine.inOut" }, 0.3);
  }

  function buildWindowStack(base, config, tl) {
    var group = el("div", "stack-group");
    group.style.position = "absolute";
    group.style.inset = "0";
    group.style.zIndex = "8";
    group.style.transformOrigin = "960px 510px";
    base.surface.appendChild(group);

    var layouts = [
      { x: 400, y: 105, w: 1120, h: 760, compact: false, context: true, z: 8 },
      { x: 130, y: 390, w: 540, h: 360, compact: true, z: 17 },
      { x: 690, y: 350, w: 540, h: 370, compact: true, z: 20 },
      { x: 1250, y: 390, w: 540, h: 360, compact: true, z: 17 },
    ];
    var windows = config.media.map(function (spec, index) {
      var p = layouts[index];
      return addWindow(
        group,
        {
          id: "stack-window-" + index,
          x: p.x,
          y: p.y,
          w: p.w,
          h: p.h,
          compact: p.compact,
          context: p.context,
          z: p.z,
        },
        [spec],
      );
    });
    tl.fromTo(group, { scale: 1.14, rotation: 7, x: 28, y: -18 }, { scale: 1, rotation: 0, x: 0, y: 0, duration: Math.max(2.8, config.duration - 1.2), ease: "sine.inOut" }, 0.18);
    tl.fromTo(windows[0].element, { opacity: 0, y: -36 }, { opacity: 1, y: 0, duration: 0.56, ease: "power3.out" }, 0.2);
    var starts = [1.72, 1.34, 0.96];
    windows.slice(1).reverse().forEach(function (w, reverseIndex) {
      var direction = reverseIndex === 0 ? 1 : reverseIndex === 2 ? -1 : 0;
      tl.fromTo(
        w.element,
        { x: direction * 150, y: -110, scale: 0.48, rotation: direction * 5, opacity: 0 },
        { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.62, ease: "back.out(1.18)" },
        starts[reverseIndex],
      );
    });
    var exitAt = Math.max(3.5, config.duration - 0.72);
    tl.to(group, { scale: 0.34, opacity: 0, duration: 0.55, ease: "power3.in" }, exitAt);
  }

  function buildSourceCallout(base, config, tl) {
    var win = addWindow(
      base.surface,
      {
        id: "source-window",
        x: 180,
        y: 130,
        w: 1380,
        h: 800,
      },
      config.media,
    );

    var verification = el("div", "verification-frame");
    verification.style.position = "absolute";
    verification.style.left = "158px";
    verification.style.top = "108px";
    verification.style.width = "1424px";
    verification.style.height = "844px";
    verification.style.zIndex = "7";
    verification.style.border = "3px solid " + config.theme.accent;
    verification.style.transformOrigin = "center center";
    base.surface.appendChild(verification);

    var path = null;
    var sourceCard = null;
    if (String(config.copy.sourceLabel || "").trim()) {
      var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "source-connector");
      path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M 1560 260 L 1580 260 L 1598 238");
      svg.appendChild(path);
      var dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", "1560");
      dot.setAttribute("cy", "260");
      dot.setAttribute("r", "7");
      svg.appendChild(dot);
      base.surface.appendChild(svg);

      sourceCard = el("div", "source-card");
      sourceCard.style.left = "1598px";
      sourceCard.style.top = "190px";
      sourceCard.appendChild(el("div", "source-value", shortText(config.copy.sourceLabel, 12)));
      base.surface.appendChild(sourceCard);
    }

    tl.fromTo(verification, { scaleX: 0.04, scaleY: 0.88, opacity: 0 }, { scaleX: 1, scaleY: 1, opacity: 1, duration: 0.58, ease: "expo.out" }, 0.22);
    tl.fromTo(win.element, { scale: 0.965, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.48, ease: "power3.out" }, 0.34);
    if (path && sourceCard) {
      var length = path.getTotalLength();
      path.style.strokeDasharray = String(length);
      path.style.strokeDashoffset = String(length);
      tl.fromTo(path, { strokeDashoffset: length }, { strokeDashoffset: 0, duration: 0.24, ease: "power2.out" }, 0.82);
      tl.fromTo(sourceCard, { x: 54, y: -18, scale: 0.9, opacity: 0 }, { x: 0, y: 0, scale: 1, opacity: 1, duration: 0.42, ease: "back.out(1.2)" }, 1.0);
    }
    if (win.assets[0] && config.media[0].type === "image") {
      tl.fromTo(win.assets[0], { scale: 1 }, { scale: 1.022, duration: config.duration - 0.4, ease: "sine.inOut" }, 0.3);
    }
  }

  function buildSourcePopup(base, config, tl) {
    var win = addWindow(
      base.surface,
      {
        id: "source-popup-window",
        x: 100,
        y: 130,
        w: 1320,
        h: 800,
      },
      config.media,
    );

    var connector = null;
    var popup = null;
    if (String(config.copy.sourceLabel || "").trim()) {
      connector = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      connector.setAttribute("class", "source-popup-connector");
      var line = document.createElementNS("http://www.w3.org/2000/svg", "path");
      line.setAttribute("d", "M 1420 770 C 1450 770 1452 744 1480 744");
      connector.appendChild(line);
      var anchor = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      anchor.setAttribute("cx", "1420");
      anchor.setAttribute("cy", "770");
      anchor.setAttribute("r", "7");
      connector.appendChild(anchor);
      base.surface.appendChild(connector);

      popup = el("div", "source-popup-card");
      popup.style.left = "1480px";
      popup.style.top = "680px";
      popup.appendChild(el("div", "source-popup-value", shortText(config.copy.sourceLabel, 12)));
      base.surface.appendChild(popup);

      var length = line.getTotalLength();
      line.style.strokeDasharray = String(length);
      line.style.strokeDashoffset = String(length);
      tl.fromTo(line, { strokeDashoffset: length }, { strokeDashoffset: 0, duration: 0.28, ease: "power2.out" }, 0.86);
      tl.fromTo(
        popup,
        { x: 86, scale: 0.7, rotation: 4, opacity: 0 },
        { x: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.48, ease: "back.out(1.35)" },
        1.02,
      );
    }

    tl.fromTo(win.element, { x: -180, scale: 0.95, opacity: 0 }, { x: 0, scale: 1, opacity: 1, duration: 0.72, ease: "expo.out" }, 0.24);
    tl.to(win.element, { scale: 1.012, duration: Math.max(1.4, config.duration - 1.6), ease: "sine.inOut" }, 1.25);
  }

  function buildSplitCompare(base, config, tl) {
    base.surface.style.perspective = "1400px";
    var left = addWindow(
      base.surface,
      {
        id: "split-left",
        x: 100,
        y: 190,
        w: 800,
        h: 620,
      },
      [config.media[0]],
    );
    var right = addWindow(
      base.surface,
      {
        id: "split-right",
        x: 1020,
        y: 190,
        w: 800,
        h: 620,
      },
      [config.media[1]],
    );
    var axis = el("div", "split-axis");
    base.surface.appendChild(axis);
    var relation = null;
    if (config.copy.showRelation === true && String(config.copy.relation || "").trim()) {
      relation = el("div", "relation-chip", shortText(config.copy.relation, 4));
      base.surface.appendChild(relation);
    }

    tl.fromTo(axis, { scaleY: 0 }, { scaleY: 1, duration: 0.55, ease: "expo.out" }, 0.2);
    tl.fromTo(left.element, { x: -320, rotationY: 10, rotation: -1.5, opacity: 0 }, { x: 0, rotationY: -2, rotation: 0, opacity: 1, transformPerspective: 1400, duration: 0.78, ease: "power4.out" }, 0.3);
    tl.fromTo(right.element, { x: 320, rotationY: -10, rotation: 1.5, opacity: 0 }, { x: 0, rotationY: 2, rotation: 0, opacity: 1, transformPerspective: 1400, duration: 0.78, ease: "expo.out" }, 0.36);
    if (relation) {
      tl.fromTo(relation, { scale: 0.45, rotation: -8, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.46, ease: "back.out(1.3)" }, 0.88);
    }
    tl.to([left.element, right.element], { rotationY: 0, scale: 1.015, duration: Math.max(1.2, config.duration - 2.1), ease: "sine.inOut" }, 1.25);
  }

  function gridPositions(count) {
    var w = 500;
    var h = 305;
    if (count <= 3) {
      var startX = (1920 - (count * w + (count - 1) * 54)) / 2;
      return Array.from({ length: count }, function (_, i) {
        return { x: startX + i * (w + 54), y: 355, w: w, h: h };
      });
    }
    var cols = 3;
    var firstRowCount = Math.min(cols, count);
    var secondRowCount = count - firstRowCount;
    var positions = [];
    var xTop = (1920 - (firstRowCount * w + (firstRowCount - 1) * 54)) / 2;
    for (var i = 0; i < firstRowCount; i += 1) positions.push({ x: xTop + i * (w + 54), y: 210, w: w, h: h });
    var xBottom = (1920 - (secondRowCount * w + Math.max(0, secondRowCount - 1) * 54)) / 2;
    for (var j = 0; j < secondRowCount; j += 1) positions.push({ x: xBottom + j * (w + 54), y: 560, w: w, h: h });
    return positions;
  }

  function buildMultiCarousel(base, config, tl) {
    var positions = gridPositions(config.media.length);
    var focusIndex = Math.max(0, Math.min(config.media.length - 1, config.focusIndex));
    var compareIndex = Math.max(0, Math.min(config.media.length - 1, config.compareIndex));
    if (compareIndex === focusIndex) compareIndex = (focusIndex + 1) % config.media.length;

    var windows = config.media.map(function (spec, index) {
      var p = positions[index];
      return addWindow(
        base.surface,
        {
          id: "multi-window-" + index,
          x: p.x,
          y: p.y,
          w: p.w,
          h: p.h,
          compact: true,
          z: index === focusIndex ? 26 : index === compareIndex ? 24 : 10,
        },
        [spec],
      );
    });
    windows.forEach(function (w, index) {
      var col = index % 3;
      var fromY = col % 2 === 0 ? 150 : -150;
      tl.fromTo(
        w.element,
        { y: fromY, x: (col - 1) * 34, scale: 0.86, opacity: 0 },
        { y: 0, x: 0, scale: 1, opacity: 1, duration: 0.62, ease: index % 2 ? "expo.out" : "power4.out" },
        0.34 + index * 0.075,
      );
      tl.to(w.element, { y: col % 2 === 0 ? -18 : 18, duration: 1.6, ease: "sine.inOut" }, 1.15);
    });
    var focusAt = Math.min(2.75, config.duration * 0.36);
    windows.forEach(function (w, index) {
      var p = positions[index];
      if (index === focusIndex) {
        var dx = 960 - (p.x + p.w / 2);
        var dy = 500 - (p.y + p.h / 2);
        tl.to(w.element, { x: dx, y: dy, scale: 1.62, opacity: 1, duration: 0.68, ease: "expo.inOut" }, focusAt);
      } else {
        tl.to(w.element, { scale: 0.84, opacity: 0.2, duration: 0.5, ease: "power2.inOut" }, focusAt);
      }
    });

    var splitAt = Math.min(config.duration - 1.55, focusAt + 2.15);
    windows.forEach(function (w, index) {
      var p = positions[index];
      if (index === focusIndex || index === compareIndex) {
        var desiredX = index === focusIndex ? 655 : 1265;
        var desiredY = 510;
        var dx2 = desiredX - (p.x + p.w / 2);
        var dy2 = desiredY - (p.y + p.h / 2);
        tl.to(w.element, { x: dx2, y: dy2, scale: 1.12, opacity: 1, duration: 0.7, ease: "power3.inOut" }, splitAt);
      } else {
        tl.to(w.element, { scale: 0.72, opacity: 0.08, duration: 0.45, ease: "power2.inOut" }, splitAt);
      }
    });
  }

  function buildTripleRow(base, config, tl) {
    var positions = [
      { x: 105, y: 330, w: 500, h: 330 },
      { x: 710, y: 330, w: 500, h: 330 },
      { x: 1315, y: 330, w: 500, h: 330 },
    ];
    var windows = config.media.map(function (spec, index) {
      var p = positions[index];
      return addWindow(base.surface, {
        id: "triple-window-" + index,
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
        compact: true,
        z: 12 + index,
      }, [spec]);
    });
    windows.forEach(function (w, index) {
      var direction = index === 0 ? -1 : index === 2 ? 1 : 0;
      tl.fromTo(
        w.element,
        { x: direction * 240, y: index === 1 ? -150 : 90, scale: 0.78, rotation: direction * 3.5, opacity: 0 },
        { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.72, ease: "expo.out" },
        0.28 + index * 0.09,
      );
    });
    tl.to(windows.map(function (w) { return w.element; }), {
      scale: 1.025,
      duration: Math.max(1.2, config.duration - 2.1),
      ease: "sine.inOut",
    }, 1.25);
  }

  function buildQuadGrid(base, config, tl) {
    var positions = [
      { x: 180, y: 110, w: 720, h: 380 },
      { x: 1020, y: 110, w: 720, h: 380 },
      { x: 180, y: 560, w: 720, h: 380 },
      { x: 1020, y: 560, w: 720, h: 380 },
    ];
    var windows = config.media.map(function (spec, index) {
      var p = positions[index];
      return addWindow(base.surface, {
        id: "quad-window-" + index,
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
        compact: true,
        z: 12 + index,
      }, [spec]);
    });
    windows.forEach(function (w, index) {
      var directionX = index % 2 === 0 ? -1 : 1;
      var directionY = index < 2 ? -1 : 1;
      tl.fromTo(
        w.element,
        { x: directionX * 180, y: directionY * 120, scale: 0.82, rotation: directionX * 2.4, opacity: 0 },
        { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.68, ease: "power4.out" },
        0.24 + index * 0.08,
      );
    });
    tl.to(windows.map(function (w) { return w.element; }), {
      scale: 1.018,
      duration: Math.max(1.2, config.duration - 2),
      ease: "sine.inOut",
    }, 1.2);
  }

  function flatGridPositions(count) {
    if (count === 1) return [{ x: 170, y: 130, w: 1580, h: 820 }];
    if (count === 2) return [
      { x: 100, y: 250, w: 800, h: 520 },
      { x: 1020, y: 250, w: 800, h: 520 },
    ];
    if (count === 3) return [
      { x: 105, y: 330, w: 500, h: 330 },
      { x: 710, y: 330, w: 500, h: 330 },
      { x: 1315, y: 330, w: 500, h: 330 },
    ];
    if (count === 4) return [
      { x: 180, y: 110, w: 720, h: 380 },
      { x: 1020, y: 110, w: 720, h: 380 },
      { x: 180, y: 560, w: 720, h: 380 },
      { x: 1020, y: 560, w: 720, h: 380 },
    ];
    if (count === 5) return [
      { x: 100, y: 150, w: 520, h: 310 },
      { x: 700, y: 150, w: 520, h: 310 },
      { x: 1300, y: 150, w: 520, h: 310 },
      { x: 390, y: 575, w: 520, h: 310 },
      { x: 1010, y: 575, w: 520, h: 310 },
    ];
    if (count === 6) return [
      { x: 100, y: 150, w: 520, h: 310 },
      { x: 700, y: 150, w: 520, h: 310 },
      { x: 1300, y: 150, w: 520, h: 310 },
      { x: 100, y: 575, w: 520, h: 310 },
      { x: 700, y: 575, w: 520, h: 310 },
      { x: 1300, y: 575, w: 520, h: 310 },
    ];
    return [
      { x: 70, y: 165, w: 390, h: 250 },
      { x: 535, y: 165, w: 390, h: 250 },
      { x: 1000, y: 165, w: 390, h: 250 },
      { x: 1465, y: 165, w: 390, h: 250 },
      { x: 190, y: 555, w: 480, h: 290 },
      { x: 720, y: 555, w: 480, h: 290 },
      { x: 1250, y: 555, w: 480, h: 290 },
    ];
  }

  function buildFlatGrid(base, config, tl) {
    var positions = flatGridPositions(config.media.length);
    var windows = config.media.map(function (spec, index) {
      var p = positions[index];
      return addWindow(base.surface, {
        id: "flat-grid-window-" + index,
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
        compact: config.media.length >= 3,
        z: 12 + index,
      }, [spec]);
    });
    windows.forEach(function (w, index) {
      var rowDirection = index % 2 === 0 ? 1 : -1;
      tl.fromTo(
        w.element,
        { y: rowDirection * 105, scale: 0.86, rotation: rowDirection * 1.4, opacity: 0 },
        { y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.64, ease: "expo.out" },
        0.22 + index * 0.065,
      );
    });
    tl.to(windows.map(function (w) { return w.element; }), {
      scale: 1.012,
      duration: Math.max(1.2, config.duration - 1.8),
      ease: "sine.inOut",
    }, 1.18);
  }

  function normalizedFocusSequence(config, earliestStart, minimumGap) {
    var count = config.media.length;
    var source = config.focusSequence.length
      ? config.focusSequence
      : Array.from({ length: count }, function (_, index) {
          return {
            index: index,
            at: 0.95 + index * Math.max(1.15, (config.duration - 2) / Math.max(1, count - 1)),
          };
        });
    var latestStart = config.duration - 0.8;
    var previousAt = Number(earliestStart || 1) - Number(minimumGap || 0.72);
    return source
      .map(function (item) {
        return {
          index: Math.max(0, Math.min(count - 1, Math.round(item.index))),
          at: Math.max(0, Math.min(latestStart, item.at)),
        };
      })
      .sort(function (a, b) { return a.at - b.at; })
      .map(function (item) {
        var at = Math.min(
          latestStart,
          Math.max(item.at, Number(earliestStart || 1), previousAt + Number(minimumGap || 0.72)),
        );
        previousAt = at;
        return { index: item.index, at: at };
      });
  }

  function focusGridPositions(count) {
    var cols = count <= 4 ? 2 : count <= 6 ? 3 : 4;
    var rows = Math.ceil(count / cols);
    var w = cols === 2 ? 620 : cols === 3 ? 490 : 390;
    var h = cols === 2 ? 340 : cols === 3 ? 290 : 250;
    var gapX = cols === 2 ? 110 : cols === 3 ? 55 : 42;
    var gapY = rows === 2 ? 92 : 54;
    var positions = [];
    for (var row = 0; row < rows; row += 1) {
      var rowCount = Math.min(cols, count - row * cols);
      var rowWidth = rowCount * w + Math.max(0, rowCount - 1) * gapX;
      var startX = (1920 - rowWidth) / 2;
      var totalHeight = rows * h + Math.max(0, rows - 1) * gapY;
      var startY = (1020 - totalHeight) / 2;
      for (var col = 0; col < rowCount; col += 1) {
        positions.push({ x: startX + col * (w + gapX), y: startY + row * (h + gapY), w: w, h: h });
      }
    }
    return positions;
  }

  function buildSpotlightGrid(base, config, tl) {
    base.surface.style.perspective = "1600px";
    var positions = focusGridPositions(config.media.length);
    var entranceStart = 0.16;
    var entranceStagger = 0.035;
    var entranceDuration = 0.4;
    var overviewHold = 0.24;
    var entranceSettledAt = entranceStart + (config.media.length - 1) * entranceStagger + entranceDuration;
    var firstFocusAt = entranceSettledAt + overviewHold;
    var minimumFocusGap = 0.72;
    var windows = config.media.map(function (spec, index) {
      var p = positions[index];
      return addWindow(base.surface, {
        id: "spotlight-window-" + index,
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
        compact: true,
        z: 10,
      }, [spec]);
    });
    windows.forEach(function (w, index) {
      tl.set(
        w.element,
        { x: 0, y: 0, z: 0, scale: 0.94, opacity: 0, "--blur": "0px" },
        0,
      );
      tl.to(
        w.element,
        {
          x: 0,
          y: 0,
          z: 0,
          scale: 1,
          opacity: 1,
          duration: entranceDuration,
          ease: "power2.out",
        },
        entranceStart + index * entranceStagger,
      );
    });
    normalizedFocusSequence(config, firstFocusAt, minimumFocusGap).forEach(function (event) {
      windows.forEach(function (w, index) {
        var p = positions[index];
        if (index === event.index) {
          var dx = 960 - (p.x + p.w / 2);
          var dy = 505 - (p.y + p.h / 2);
          tl.to(w.element, {
            x: dx,
            y: dy,
            z: 360,
            scale: config.media.length >= 7 ? 1.7 : 1.55,
            opacity: 1,
            "--blur": "0px",
            duration: 0.58,
            ease: "power3.inOut",
          }, event.at);
        } else {
          var away = p.x + p.w / 2 < 960 ? -34 : 34;
          tl.to(w.element, {
            x: away,
            y: 0,
            z: -160,
            scale: 0.8,
            opacity: 0.16,
            "--blur": "6px",
            duration: 0.52,
            ease: "power3.inOut",
          }, event.at);
        }
      });
    });
  }

  function build(config) {
    validateForBrowser(config);
    mediaRecords = [];
    var base = addBase(config);
    var tl = gsap.timeline({ paused: true });
    animateBase(tl, base, config);

    if (config.styleId === "single-hero") {
      if (config.frameTreatment === "pixel-browser") buildPixelBrowserHero(base, config, tl);
      else buildSingleHero(base, config, tl);
    }
    if (config.styleId === "semantic-card") buildSemanticCard(base, config, tl);
    if (config.styleId === "window-stack") buildWindowStack(base, config, tl);
    if (config.styleId === "source-callout") buildSourceCallout(base, config, tl);
    if (config.styleId === "source-popup") buildSourcePopup(base, config, tl);
    if (config.styleId === "split-compare") buildSplitCompare(base, config, tl);
    if (config.styleId === "multi-carousel") buildMultiCarousel(base, config, tl);
    if (config.styleId === "triple-row") buildTripleRow(base, config, tl);
    if (config.styleId === "quad-grid") buildQuadGrid(base, config, tl);
    if (config.styleId === "flat-grid") buildFlatGrid(base, config, tl);
    if (config.styleId === "spotlight-grid") buildSpotlightGrid(base, config, tl);

    window.__timelines = window.__timelines || {};
    window.__timelines["real-media-display"] = tl;
    currentTimeline = tl;
    readyPromise = waitForAllMedia();
  }

  function isVisible(node) {
    var style = window.getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0.01 && node.getClientRects().length > 0;
  }

  function textMediaOverlapIssues() {
    var textNodes = Array.from(document.querySelectorAll(".keyword-tag, .relation-chip, .source-card, .source-popup-card")).filter(isVisible);
    var mediaNodes = Array.from(document.querySelectorAll(".media-viewport")).filter(isVisible);
    var issues = [];
    textNodes.forEach(function (textNode) {
      var a = textNode.getBoundingClientRect();
      mediaNodes.forEach(function (mediaNode) {
        var b = mediaNode.getBoundingClientRect();
        var overlapWidth = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        var overlapHeight = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (overlapWidth > 0.5 && overlapHeight > 0.5) {
          issues.push({
            text: String(textNode.textContent || "").trim(),
            mediaId: mediaNode.parentElement ? mediaNode.parentElement.id : "unknown",
            overlapWidth: Number(overlapWidth.toFixed(2)),
            overlapHeight: Number(overlapHeight.toFixed(2)),
          });
        }
      });
    });
    return issues;
  }

  function waitForVideo(video) {
    if (video.readyState >= 1 && Number.isFinite(video.duration)) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error("等待视频元数据超时：" + video.currentSrc));
      }, 20000);
      function done() {
        clearTimeout(timer);
        cleanup();
        video.pause();
        resolve();
      }
      function fail() {
        clearTimeout(timer);
        cleanup();
        reject(new Error("视频加载失败：" + video.currentSrc));
      }
      function cleanup() {
        video.removeEventListener("loadedmetadata", done);
        video.removeEventListener("error", fail);
      }
      video.addEventListener("loadedmetadata", done);
      video.addEventListener("error", fail);
      video.load();
    });
  }

  function waitForImage(image) {
    if (image.complete && image.naturalWidth > 0) {
      if (typeof image.decode === "function") return image.decode().catch(function () {});
      return Promise.resolve();
    }
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error("等待图片超时：" + image.src));
      }, 15000);
      image.onload = function () {
        clearTimeout(timer);
        resolve();
      };
      image.onerror = function () {
        clearTimeout(timer);
        reject(new Error("图片加载失败：" + image.src));
      };
    });
  }

  function waitForAllMedia() {
    return Promise.all(
      mediaRecords.map(function (record) {
        return record.type === "video" ? waitForVideo(record.element) : waitForImage(record.element);
      }),
    );
  }

  function seekVideo(record, t) {
    var video = record.element;
    if (!Number.isFinite(video.duration) || video.duration <= 0) return Promise.resolve();
    var local = Math.max(0, t - record.activeStart) + record.mediaStart;
    var safeDuration = Math.max(0.04, video.duration - 0.04);
    var target = record.loop ? local % safeDuration : Math.min(local, safeDuration);
    if (Math.abs(video.currentTime - target) < 0.012 && video.readyState >= 2) {
      video.pause();
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(done, 1200);
      function done() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        video.removeEventListener("seeked", done);
        video.pause();
        resolve();
      }
      video.addEventListener("seeked", done, { once: true });
      try {
        video.currentTime = target;
      } catch {
        done();
      }
    });
  }

  window.设置真实媒体展示参数 = function (input) {
    currentConfig = mergeConfig(input);
    build(currentConfig);
    return true;
  };

  window.等待真实媒体素材就绪 = function () {
    return readyPromise;
  };

  window.设置真实媒体渲染时间 = async function (time) {
    var t = Math.max(0, Math.min(Number(time) || 0, currentConfig.duration));
    currentTimeline.time(t, false);
    await Promise.all(
      mediaRecords.map(function (record) {
        return record.type === "video" ? seekVideo(record, t) : Promise.resolve();
      }),
    );
    document.body.offsetHeight;
    return { overlapIssues: textMediaOverlapIssues() };
  };

  window.检查真实媒体文字重叠 = textMediaOverlapIssues;

  window.读取真实媒体展示状态 = function () {
    return {
      styleId: currentConfig.styleId,
      frameTreatment: currentConfig.frameTreatment,
      duration: currentConfig.duration,
      mediaCount: mediaRecords.length,
      timelineRegistered: Boolean(currentTimeline),
    };
  };

  window.设置真实媒体展示参数(DEFAULT_CONFIG);
})();
