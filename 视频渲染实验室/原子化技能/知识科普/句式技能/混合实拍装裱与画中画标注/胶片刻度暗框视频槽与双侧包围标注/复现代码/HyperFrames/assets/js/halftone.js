(function (global) {
  "use strict";

  // Deterministic PRNG (Mulberry32) for 100% seek-reproducible geometry
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Build crisp halftone dot-engraving SVG inside a polygon/distance field
  function buildHalftoneSVG(w, h, step, sdfFn, opts = {}) {
    const color = opts.color || "#181a19";
    const accentColor = opts.accentColor || "#22e57e";
    const maxR = opts.maxR || step * 0.46;
    const minR = opts.minR || 0.7;
    const circles = [];
    for (let y = step * 0.5; y < h; y += step) {
      const rowOffset = Math.round(y / step) % 2 === 0 ? 0 : step * 0.5;
      for (let x = step * 0.5 + rowOffset; x < w; x += step) {
        const res = sdfFn(x / w, y / h);
        if (!res || res.density <= 0.04) continue;
        const r = minR + (maxR - minR) * Math.min(1, Math.max(0, res.density));
        const fill = res.accent ? accentColor : color;
        circles.push(
          `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${fill}"/>`
        );
      }
    }
    const extra = opts.extraSvg || "";
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${circles.join("")}${extra}</svg>`;
  }

  // 1. Halftone Side-Profile Human Head (distilled from 03:20 & 04:37)
  function createHalftoneHead(size = 240, opts = {}) {
    const step = Math.max(5.5, size / 36);
    return buildHalftoneSVG(
      size,
      size,
      step,
      (u, v) => {
        // Cranium
        const dx1 = (u - 0.48) / 0.24;
        const dy1 = (v - 0.34) / 0.25;
        const dHead = dx1 * dx1 + dy1 * dy1;
        // Jaw / face front facing right
        const inFace = u > 0.46 && u < 0.76 && v > 0.3 && v < 0.64;
        const nose = Math.hypot((u - 0.75) / 0.08, (v - 0.45) / 0.055) < 1;
        const chin = Math.hypot((u - 0.68) / 0.1, (v - 0.59) / 0.075) < 1;
        const neck = u > 0.34 && u < 0.56 && v >= 0.55 && v < 0.78;
        const shoulder = Math.hypot((u - 0.44) / 0.34, (v - 0.92) / 0.2) < 1 && v > 0.72;
        const inside = dHead < 1 || (inFace && u - 0.48 + (v - 0.32) * 0.35 < 0.29) || nose || chin || neck || shoulder;
        if (!inside) return null;
        // Directional halftone shading (lighter left-top, darker right-bottom)
        const shade = 0.24 + 0.78 * Math.min(1, Math.max(0, (u - 0.22) * 0.9 + (v - 0.18) * 0.55));
        return { density: shade };
      },
      {
        color: opts.color || "#181a19",
        extraSvg: `<path d="M ${size * 0.48} ${size * 0.09} C ${size * 0.66} ${size * 0.09}, ${size * 0.74} ${size * 0.22}, ${size * 0.73} ${size * 0.36} L ${size * 0.8} ${size * 0.46} L ${size * 0.73} ${size * 0.49} L ${size * 0.74} ${size * 0.58} C ${size * 0.71} ${size * 0.64}, ${size * 0.61} ${size * 0.66}, ${size * 0.55} ${size * 0.65} L ${size * 0.56} ${size * 0.75} C ${size * 0.72} ${size * 0.78}, ${size * 0.78} ${size * 0.87}, ${size * 0.79} ${size * 0.95} L ${size * 0.12} ${size * 0.95} C ${size * 0.14} ${size * 0.84}, ${size * 0.24} ${size * 0.76}, ${size * 0.34} ${size * 0.74} L ${size * 0.35} ${size * 0.58} C ${size * 0.24} ${size * 0.51}, ${size * 0.23} ${size * 0.35}, ${size * 0.26} ${size * 0.25} C ${size * 0.29} ${size * 0.15}, ${size * 0.38} ${size * 0.09}, ${size * 0.48} ${size * 0.09} Z" fill="none" stroke="${opts.color || "#181a19"}" stroke-width="1.6" stroke-opacity="0.55"/>`
      }
    );
  }

  // 2. Halftone Anatomical AI Brain (distilled from 03:34 & 04:44)
  function createHalftoneBrain(size = 156, glow = 0) {
    const step = Math.max(4.4, size / 30);
    const foldSvg = `
      <path d="M ${size * 0.22} ${size * 0.54} C ${size * 0.16} ${size * 0.36}, ${size * 0.28} ${size * 0.18}, ${size * 0.5} ${size * 0.17} C ${size * 0.72} ${size * 0.16}, ${size * 0.86} ${size * 0.32}, ${size * 0.83} ${size * 0.52} C ${size * 0.81} ${size * 0.66}, ${size * 0.7} ${size * 0.74}, ${size * 0.56} ${size * 0.72} C ${size * 0.54} ${size * 0.8}, ${size * 0.44} ${size * 0.84}, ${size * 0.37} ${size * 0.77} C ${size * 0.26} ${size * 0.74}, ${size * 0.21} ${size * 0.65}, ${size * 0.22} ${size * 0.54} Z" fill="none" stroke="#181a19" stroke-width="2"/>
      <path d="M ${size * 0.32} ${size * 0.38} Q ${size * 0.45} ${size * 0.28} ${size * 0.58} ${size * 0.36} T ${size * 0.74} ${size * 0.44}" fill="none" stroke="#181a19" stroke-width="1.5" stroke-opacity="0.7"/>
      <path d="M ${size * 0.28} ${size * 0.54} Q ${size * 0.44} ${size * 0.46} ${size * 0.61} ${size * 0.55} T ${size * 0.76} ${size * 0.58}" fill="none" stroke="#181a19" stroke-width="1.5" stroke-opacity="0.7"/>
      <path d="M ${size * 0.47} ${size * 0.22} Q ${size * 0.5} ${size * 0.44} ${size * 0.48} ${size * 0.68}" fill="none" stroke="${glow > 0.3 ? "#15844c" : "#181a19"}" stroke-width="1.6" stroke-opacity="0.75"/>
    `;
    return buildHalftoneSVG(
      size,
      size,
      step,
      (u, v) => {
        const d1 = Math.hypot((u - 0.46) / 0.3, (v - 0.44) / 0.27);
        const d2 = Math.hypot((u - 0.63) / 0.22, (v - 0.48) / 0.24);
        const d3 = Math.hypot((u - 0.44) / 0.16, (v - 0.67) / 0.13);
        const inside = d1 < 1 || d2 < 1 || d3 < 1;
        if (!inside) return null;
        const ripple = 0.5 + 0.5 * Math.sin(u * 26 + v * 19);
        const density = 0.28 + 0.65 * (0.4 + 0.6 * ripple);
        const accent = glow > 0.2 && Math.hypot(u - 0.52, v - 0.46) < 0.22 * glow;
        return { density, accent };
      },
      { color: "#1d201f", accentColor: "#22e57e", extraSvg: foldSvg }
    );
  }

  // 3. Halftone Retro Condenser Microphone (distilled from 03:38 & 03:44)
  function createHalftoneMic(w = 120, h = 160) {
    const step = 4.6;
    const frame = `
      <rect x="${w * 0.31}" y="${h * 0.1}" width="${w * 0.38}" height="${h * 0.48}" rx="${w * 0.19}" fill="none" stroke="#181a19" stroke-width="2.2"/>
      <path d="M ${w * 0.21} ${h * 0.39} A ${w * 0.29} ${h * 0.25} 0 0 0 ${w * 0.79} ${h * 0.39}" fill="none" stroke="#181a19" stroke-width="2.6" stroke-linecap="round"/>
      <line x1="${w * 0.5}" y1="${h * 0.64}" x2="${w * 0.5}" y2="${h * 0.85}" stroke="#181a19" stroke-width="3"/>
      <line x1="${w * 0.3}" y1="${h * 0.85}" x2="${w * 0.7}" y2="${h * 0.85}" stroke="#181a19" stroke-width="4" stroke-linecap="round"/>
      <line x1="${w * 0.33}" y1="${h * 0.34}" x2="${w * 0.67}" y2="${h * 0.34}" stroke="#181a19" stroke-width="1.4" stroke-opacity="0.65"/>
    `;
    return buildHalftoneSVG(
      w,
      h,
      step,
      (u, v) => {
        if (u < 0.32 || u > 0.68 || v < 0.11 || v > 0.57) return null;
        const cx = (u - 0.5) / 0.18;
        const capTop = v < 0.26 ? Math.hypot(cx, (v - 0.26) / 0.15) < 1 : true;
        const capBot = v > 0.43 ? Math.hypot(cx, (v - 0.43) / 0.14) < 1 : true;
        if (!capTop || !capBot) return null;
        return { density: 0.25 + 0.72 * Math.max(0, (u - 0.3) / 0.38) };
      },
      { color: "#191c1b", extraSvg: frame }
    );
  }

  // 4. Halftone Dark Cloud (distilled from 04:25)
  function createHalftoneCloud(w = 210, h = 136) {
    const step = 5.2;
    return buildHalftoneSVG(
      w,
      h,
      step,
      (u, v) => {
        const c1 = Math.hypot((u - 0.33) / 0.22, (v - 0.58) / 0.26) < 1;
        const c2 = Math.hypot((u - 0.53) / 0.25, (v - 0.42) / 0.31) < 1;
        const c3 = Math.hypot((u - 0.72) / 0.2, (v - 0.57) / 0.26) < 1;
        const base = u > 0.24 && u < 0.78 && v > 0.52 && v < 0.82;
        if (!(c1 || c2 || c3 || base)) return null;
        const shade = 0.38 + 0.62 * Math.min(1, Math.max(0, v * 1.15 - 0.15));
        return { density: shade };
      },
      { color: "#151716" }
    );
  }

  // 5. Studio Broadcast Boom Microphone Vector (distilled from 00:20 & 07:34)
  function createStudioBoomMic(direction = "left") {
    const flip = direction === "right" ? 'transform="scale(-1,1) translate(-420,0)"' : "";
    return `<svg viewBox="0 0 420 150" width="420" height="150" xmlns="http://www.w3.org/2000/svg">
      <g ${flip}>
        <line x1="0" y1="126" x2="210" y2="86" stroke="#2c3033" stroke-width="10" stroke-linecap="round"/>
        <line x1="0" y1="116" x2="210" y2="76" stroke="#484e54" stroke-width="4" stroke-linecap="round"/>
        <circle cx="210" cy="81" r="13" fill="#1b1e20" stroke="#707880" stroke-width="3"/>
        <line x1="210" y1="81" x2="314" y2="62" stroke="#25282b" stroke-width="9" stroke-linecap="round"/>
        <path d="M 304 42 C 330 34, 344 50, 338 78" fill="none" stroke="#626970" stroke-width="4"/>
        <rect x="318" y="34" width="66" height="40" rx="18" transform="rotate(-11 350 54)" fill="#222629" stroke="#858e96" stroke-width="2.5"/>
        <rect x="358" y="29" width="48" height="44" rx="22" transform="rotate(-11 382 51)" fill="#3b4147" stroke="#9aa3ac" stroke-width="2"/>
        <line x1="368" y1="36" x2="375" y2="68" stroke="#181a1c" stroke-width="2.2"/>
        <line x1="378" y1="34" x2="385" y2="66" stroke="#181a1c" stroke-width="2.2"/>
        <line x1="388" y1="32" x2="395" y2="64" stroke="#181a1c" stroke-width="2.2"/>
        <circle cx="332" cy="57" r="4" fill="#22e57e"/>
      </g>
    </svg>`;
  }

  // 6. Crisp Audio Waveform Bars SVG (distilled from 03:22 & 03:42)
  function createWaveformBars(w, h, count, seed, opts = {}) {
    const rand = mulberry32(seed || 104729);
    const color = opts.color || "#222524";
    const highlightRange = opts.highlightRange || null;
    const hlColor = opts.highlightColor || "#22e57e";
    const progress = opts.progress !== undefined ? opts.progress : 1;
    const barW = Math.max(2.2, (w / count) * 0.56);
    const step = w / count;
    const rects = [];
    const maxIdx = Math.floor(count * Math.max(0, Math.min(1, progress)));
    for (let i = 0; i < maxIdx; i++) {
      const u = i / count;
      const env = Math.sin(u * Math.PI) * (0.45 + 0.55 * Math.abs(Math.sin(u * 14.5 + seed)));
      const amp = Math.max(0.08, env * (0.35 + 0.65 * rand()));
      const bh = amp * (h * 0.88);
      const y = (h - bh) / 2;
      const x = i * step;
      const isHl = highlightRange && u >= highlightRange[0] && u <= highlightRange[1];
      rects.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="1" fill="${isHl ? hlColor : color}"/>`
      );
    }
    return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${rects.join("")}</svg>`;
  }

  // 7. Pale-Emerald User Silhouette Matrix Background (distilled from 02:10–02:14)
  function createUserMatrixSVG(cols = 28, rows = 18) {
    const cw = 96;
    const ch = 104;
    const W = cols * cw;
    const H = rows * ch;
    const parts = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = c * cw + cw * 0.5;
        const cy = r * ch + ch * 0.5;
        const dist = Math.hypot((c - cols / 2) / (cols * 0.5), (r - rows / 2) / (rows * 0.5));
        const op = dist < 0.24 ? 0.04 : Math.min(0.42, 0.14 + dist * 0.26);
        parts.push(
          `<g opacity="${op.toFixed(2)}" fill="#4ba877">` +
            `<circle cx="${cx}" cy="${cy - 8}" r="7"/>` +
            `<path d="M ${cx - 13} ${cy + 14} C ${cx - 13} ${cy + 4}, ${cx + 13} ${cy + 4}, ${cx + 13} ${cy + 14} Z"/>` +
          `</g>`
        );
      }
    }
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">${parts.join("")}</svg>`;
  }

  // 8. Rich Multi-Layer Brand App Emblems (100% Original, Commercial App-Icon Craft)
  function createBrandIcon(kind, color = "#15844c") {
    const shapes = {
      orbit: `
        <rect x="6" y="6" width="52" height="52" rx="14" fill="#edf7f1"/>
        <circle cx="32" cy="32" r="19" fill="none" stroke="${color}" stroke-width="4.5"/>
        <path d="M 16 36 C 22 22, 42 22, 48 36" fill="none" stroke="#181a19" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="32" cy="32" r="6.5" fill="#181a19"/>
        <circle cx="46" cy="19" r="5.5" fill="#22e57e" stroke="#ffffff" stroke-width="2"/>
      `,
      prism: `
        <rect x="6" y="6" width="52" height="52" rx="14" fill="#fff2ec"/>
        <polygon points="32,11 53,47 11,47" fill="${color}" stroke="#181a19" stroke-width="2" stroke-linejoin="round"/>
        <polygon points="32,22 44,44 20,44" fill="#ffffff"/>
        <polygon points="32,30 38,41 26,41" fill="#22e57e"/>
      `,
      wave: `
        <rect x="6" y="6" width="52" height="52" rx="14" fill="#edf2fc"/>
        <rect x="13" y="25" width="7" height="16" rx="3.5" fill="${color}"/>
        <rect x="23" y="15" width="7" height="34" rx="3.5" fill="#181a19"/>
        <rect x="33" y="20" width="7" height="24" rx="3.5" fill="#22e57e"/>
        <rect x="43" y="13" width="7" height="38" rx="3.5" fill="${color}"/>
      `,
      grid: `
        <rect x="6" y="6" width="52" height="52" rx="14" fill="#f3eefc"/>
        <rect x="13" y="13" width="16" height="16" rx="5" fill="#181a19"/>
        <rect x="35" y="13" width="16" height="16" rx="5" fill="#22e57e"/>
        <rect x="13" y="35" width="16" height="16" rx="5" fill="${color}"/>
        <rect x="35" y="35" width="16" height="16" rx="5" fill="#181a19"/>
        <circle cx="21" cy="21" r="3" fill="#ffffff"/>
        <circle cx="43" cy="43" r="3" fill="#34f59a"/>
      `,
      spark: `
        <rect x="6" y="6" width="52" height="52" rx="14" fill="#eef9f2"/>
        <path d="M32 9 L38.5 25.5 L55 32 L38.5 38.5 L32 55 L25.5 38.5 L9 32 L25.5 25.5 Z" fill="${color}"/>
        <circle cx="32" cy="32" r="7" fill="#ffffff"/>
        <circle cx="32" cy="32" r="3.5" fill="#181a19"/>
      `,
      shield: `
        <rect x="6" y="6" width="52" height="52" rx="14" fill="#eaf7f0"/>
        <path d="M32 10 L51 18 V33 C51 45 42 52 32 55 C22 52 13 45 13 33 V18 Z" fill="${color}" stroke="#181a19" stroke-width="2"/>
        <path d="M23 33 L29.5 39.5 L42 26" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
      `,
    };
    return `<svg viewBox="0 0 64 64" width="84" height="84" xmlns="http://www.w3.org/2000/svg">${shapes[kind] || shapes.orbit}</svg>`;
  }

  // 8. Giant Editorial Halftone Dot-Matrix Typography Backdrop (distilled from Screenshot 4)
  const DOT_FONT_5X7 = {
    A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
    H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    V: ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
    W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    0: ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    2: ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    3: ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  };

  function createDotWordWallSVG(text = "INPUT", opts = {}) {
    const clean = String(text || "INPUT").toUpperCase().replace(/[^A-Z0-9]/g, "") || "INPUT";
    const color = opts.color || "#181a19";
    const opacity = opts.opacity != null ? opts.opacity : 0.14;
    const cell = opts.cell || 66; // macro pixel size
    const sub = opts.sub || 16; // dot pitch inside each macro pixel
    const dotR = opts.dotR || 2.1;
    const chars = clean.split("");
    const totalCols = chars.length * 6 - 1;
    const totalW = totalCols * cell;
    const startX = Math.round((1920 - totalW) * 0.5);
    const startY = opts.y != null ? opts.y : Math.round((1080 - 7 * cell) * 0.5);

    const circles = [];
    chars.forEach((ch, ci) => {
      const grid = DOT_FONT_5X7[ch] || DOT_FONT_5X7.A;
      const gx0 = startX + ci * 6 * cell;
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 5; c++) {
          if (grid[r][c] !== "1") continue;
          const bx = gx0 + c * cell;
          const by = startY + r * cell;
          for (let dy = sub * 0.5; dy < cell; dy += sub) {
            for (let dx = sub * 0.5; dx < cell; dx += sub) {
              const px = bx + dx;
              const py = by + dy;
              if (px < 10 || px > 1910 || py < 10 || py > 1070) continue;
              // Soft edge density fade near left/right bounds for editorial depth
              const edgeFade = Math.min(1, Math.min(px, 1920 - px) / 220);
              const rad = (dotR * (0.65 + 0.35 * edgeFade)).toFixed(2);
              circles.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${rad}"/>`);
            }
          }
        }
      }
    });
    return `<svg class="cp-texture-layer" viewBox="0 0 1920 1080" aria-hidden="true"><g fill="${color}" fill-opacity="${opacity}">${circles.join("")}</g></svg>`;
  }

  global.CPHalftone = {
    mulberry32,
    createHalftoneHead,
    createHalftoneBrain,
    createHalftoneMic,
    createHalftoneCloud,
    createStudioBoomMic,
    createWaveformBars,
    createUserMatrixSVG,
    createBrandIcon,
    createDotWordWallSVG,
  };
})(window);
