import * as T from "./assets/vendor/three/three.module.min.js";

const FONT_SANS = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
const FONT_MONO = '"Consolas", "Bahnschrift", "Cascadia Mono", monospace';

function makeTex(canvas) {
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function roundRectPath(ctx, x, y, w, h, r) {
  const cr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + cr, y);
  ctx.arcTo(x + w, y, x + w, y + h, cr);
  ctx.arcTo(x + w, y + h, x, y + h, cr);
  ctx.arcTo(x, y + h, x, y, cr);
  ctx.arcTo(x, y, x + w, y, cr);
  ctx.closePath();
}

/**
 * 16 Crisp Original De-Branded Architectural Vector Icons
 * Used across medallions, Kanban rows, workflow nodes, browser capsules, and toolbars.
 */
export function drawVectorIcon(ctx, name, cx, cy, r, strokeCol, accentCol) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = strokeCol;
  ctx.fillStyle = strokeCol;
  ctx.lineWidth = Math.max(2.2, r * 0.13);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (name) {
    case "chip": {
      const s = r * 0.56;
      roundRectPath(ctx, -s, -s, s * 2, s * 2, r * 0.18);
      ctx.stroke();
      ctx.fillStyle = accentCol;
      roundRectPath(ctx, -s * 0.45, -s * 0.45, s * 0.9, s * 0.9, r * 0.1);
      ctx.fill();
      for (let i = -1; i <= 1; i++) {
        const o = i * s * 0.58;
        ctx.beginPath();
        ctx.moveTo(o, -s); ctx.lineTo(o, -r * 0.95);
        ctx.moveTo(o, s); ctx.lineTo(o, r * 0.95);
        ctx.moveTo(-s, o); ctx.lineTo(-r * 0.95, o);
        ctx.moveTo(s, o); ctx.lineTo(r * 0.95, o);
        ctx.stroke();
      }
      break;
    }
    case "shield": {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.82);
      ctx.lineTo(r * 0.68, -r * 0.48);
      ctx.lineTo(r * 0.58, r * 0.24);
      ctx.quadraticCurveTo(0, r * 0.84, 0, r * 0.88);
      ctx.quadraticCurveTo(0, r * 0.84, -r * 0.58, r * 0.24);
      ctx.lineTo(-r * 0.68, -r * 0.48);
      ctx.closePath();
      ctx.stroke();
      ctx.strokeStyle = accentCol;
      ctx.beginPath();
      ctx.moveTo(-r * 0.24, r * 0.04);
      ctx.lineTo(-r * 0.04, r * 0.26);
      ctx.lineTo(r * 0.30, -r * 0.18);
      ctx.stroke();
      break;
    }
    case "globe": {
      ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, r * 0.36, r * 0.78, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.78, 0); ctx.lineTo(r * 0.78, 0);
      ctx.moveTo(-r * 0.66, -r * 0.38); ctx.lineTo(r * 0.66, -r * 0.38);
      ctx.moveTo(-r * 0.66, r * 0.38); ctx.lineTo(r * 0.66, r * 0.38);
      ctx.stroke();
      ctx.fillStyle = accentCol;
      ctx.beginPath(); ctx.arc(r * 0.35, -r * 0.35, r * 0.14, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case "database": {
      const rx = r * 0.68, ry = r * 0.22;
      ctx.beginPath(); ctx.ellipse(0, -r * 0.50, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-rx, -r * 0.50); ctx.lineTo(-rx, r * 0.50);
      ctx.ellipse(0, r * 0.50, rx, ry, 0, Math.PI, 0, true);
      ctx.lineTo(rx, -r * 0.50);
      ctx.stroke();
      ctx.strokeStyle = accentCol;
      ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI); ctx.stroke();
      break;
    }
    case "code": {
      ctx.beginPath();
      ctx.moveTo(-r * 0.32, -r * 0.42); ctx.lineTo(-r * 0.76, 0); ctx.lineTo(-r * 0.32, r * 0.42);
      ctx.moveTo(r * 0.32, -r * 0.42); ctx.lineTo(r * 0.76, 0); ctx.lineTo(r * 0.32, r * 0.42);
      ctx.stroke();
      ctx.strokeStyle = accentCol;
      ctx.beginPath(); ctx.moveTo(r * 0.12, -r * 0.58); ctx.lineTo(-r * 0.12, r * 0.58); ctx.stroke();
      break;
    }
    case "cloud": {
      ctx.beginPath();
      ctx.arc(-r * 0.32, r * 0.12, r * 0.38, Math.PI * 0.5, Math.PI * 1.45);
      ctx.arc(0, -r * 0.16, r * 0.42, Math.PI * 1.05, Math.PI * 1.95);
      ctx.arc(r * 0.42, r * 0.14, r * 0.34, Math.PI * 1.5, Math.PI * 0.5);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = accentCol;
      ctx.beginPath(); ctx.arc(0, r * 0.16, r * 0.14, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case "dna": {
      for (let i = -3; i <= 3; i++) {
        const y = i * r * 0.24;
        const x = Math.sin(i * 0.75) * r * 0.52;
        ctx.strokeStyle = i % 2 === 0 ? accentCol : strokeCol;
        ctx.beginPath(); ctx.moveTo(-x, y); ctx.lineTo(x, y); ctx.stroke();
        ctx.fillStyle = strokeCol;
        ctx.beginPath(); ctx.arc(-x, y, r * 0.09, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, r * 0.09, 0, Math.PI * 2); ctx.fill();
      }
      break;
    }
    case "bolt": {
      ctx.beginPath();
      ctx.moveTo(r * 0.12, -r * 0.85);
      ctx.lineTo(-r * 0.48, r * 0.06);
      ctx.lineTo(r * 0.04, r * 0.06);
      ctx.lineTo(-r * 0.16, r * 0.85);
      ctx.lineTo(r * 0.50, -r * 0.10);
      ctx.lineTo(-r * 0.02, -r * 0.10);
      ctx.closePath();
      ctx.fillStyle = accentCol;
      ctx.fill();
      ctx.stroke();
      break;
    }
    case "gear": {
      ctx.beginPath(); ctx.arc(0, 0, r * 0.50, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = accentCol;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.20, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.52, Math.sin(a) * r * 0.52);
        ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
        ctx.stroke();
      }
      break;
    }
    case "chart": {
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, -r * 0.65); ctx.lineTo(-r * 0.72, r * 0.68); ctx.lineTo(r * 0.76, r * 0.68);
      ctx.stroke();
      ctx.fillStyle = strokeCol;
      ctx.fillRect(-r * 0.48, r * 0.16, r * 0.22, r * 0.46);
      ctx.fillRect(-r * 0.10, -r * 0.14, r * 0.22, r * 0.76);
      ctx.fillStyle = accentCol;
      ctx.fillRect(r * 0.28, -r * 0.48, r * 0.22, r * 1.10);
      break;
    }
    case "lock": {
      roundRectPath(ctx, -r * 0.56, -r * 0.08, r * 1.12, r * 0.86, r * 0.18);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(0, -r * 0.14, r * 0.36, Math.PI, 0); ctx.stroke();
      ctx.fillStyle = accentCol;
      ctx.beginPath(); ctx.arc(0, r * 0.30, r * 0.15, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case "eye": {
      ctx.beginPath();
      ctx.moveTo(-r * 0.84, 0);
      ctx.quadraticCurveTo(0, -r * 0.68, r * 0.84, 0);
      ctx.quadraticCurveTo(0, r * 0.68, -r * 0.84, 0);
      ctx.stroke();
      ctx.fillStyle = accentCol;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case "wave": {
      ctx.strokeStyle = accentCol;
      ctx.beginPath();
      for (let i = -8; i <= 8; i++) {
        const x = (i / 8) * r * 0.82;
        const y = Math.sin(i * 0.75) * r * 0.46;
        if (i === -8) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      break;
    }
    case "cube": {
      const s = r * 0.68;
      ctx.beginPath();
      ctx.moveTo(0, -s); ctx.lineTo(s * 0.88, -s * 0.48); ctx.lineTo(s * 0.88, s * 0.48);
      ctx.lineTo(0, s); ctx.lineTo(-s * 0.88, s * 0.48); ctx.lineTo(-s * 0.88, -s * 0.48);
      ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = accentCol;
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, s);
      ctx.moveTo(0, 0); ctx.lineTo(s * 0.88, -s * 0.48);
      ctx.moveTo(0, 0); ctx.lineTo(-s * 0.88, -s * 0.48);
      ctx.stroke();
      break;
    }
    case "leaf": {
      ctx.beginPath();
      ctx.moveTo(-r * 0.62, r * 0.62);
      ctx.quadraticCurveTo(-r * 0.68, -r * 0.56, r * 0.64, -r * 0.64);
      ctx.quadraticCurveTo(r * 0.56, r * 0.68, -r * 0.62, r * 0.62);
      ctx.stroke();
      ctx.strokeStyle = accentCol;
      ctx.beginPath(); ctx.moveTo(-r * 0.56, r * 0.56); ctx.lineTo(r * 0.42, -r * 0.42); ctx.stroke();
      break;
    }
    case "radar":
    default: {
      ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = accentCol;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r * 0.58, -r * 0.52); ctx.stroke();
      ctx.fillStyle = accentCol;
      ctx.beginPath(); ctx.arc(r * 0.42, -r * 0.36, r * 0.13, 0, Math.PI * 2); ctx.fill();
      break;
    }
  }
  ctx.restore();
}

/**
 * 1. Frosted Code / Data Window Texture (Clean Syntax OR Scrambled Hex for Laser Scan Wipe!)
 */
export function buildCodeWindowTexture(palette, opts = {}) {
  const W = 1280, H = 760;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  const isDarkWin = opts.darkWindow ?? palette.isDark;
  if (isDarkWin) {
    ctx.fillStyle = palette.obsidianGlass;
    roundRectPath(ctx, 4, 4, W - 8, H - 8, 28);
    ctx.fill();
  }

  // Top bar divider
  ctx.strokeStyle = isDarkWin ? "rgba(255,255,255,0.10)" : "rgba(24,28,31,0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(36, 92); ctx.lineTo(W - 36, 92); ctx.stroke();

  // Top-left glowing accent tag pill
  const tag = opts.tag || "module.core";
  ctx.font = `700 24px ${FONT_MONO}`;
  const tagW = Math.max(140, ctx.measureText(tag).width + 44);
  ctx.fillStyle = palette.accent;
  roundRectPath(ctx, 42, 26, tagW, 44, 22);
  ctx.fill();
  ctx.fillStyle = "#0A1812";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(tag, 42 + tagW * 0.5, 49);

  // Subtle status subtitle
  if (opts.statusText) {
    ctx.textAlign = "left";
    ctx.font = `600 22px ${FONT_SANS}`;
    ctx.fillStyle = isDarkWin ? "#9BA9B2" : palette.inkSecondary;
    ctx.fillText(opts.statusText, 62 + tagW, 49);
  }

  // Top-right macOS minimal architectural dots
  const dotColors = isDarkWin
    ? ["rgba(255,255,255,0.28)", "rgba(255,255,255,0.28)", palette.accent]
    : ["rgba(24,28,31,0.20)", "rgba(24,28,31,0.20)", palette.accent];
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = dotColors[i];
    ctx.beginPath(); ctx.arc(W - 116 + i * 32, 48, 8.5, 0, Math.PI * 2); ctx.fill();
  }

  // Code / Diff / Scrambled lines
  const lines = opts.lines || [];
  const scrambled = opts.scrambled ?? false;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const startY = 136;
  const rowH = 44;

  lines.slice(0, 13).forEach((ln, idx) => {
    const y = startY + idx * rowH;
    // Line number
    ctx.font = `500 20px ${FONT_MONO}`;
    ctx.fillStyle = isDarkWin ? "rgba(255,255,255,0.28)" : "rgba(24,28,31,0.30)";
    ctx.fillText(String(idx + 1).padStart(2, "0"), 44, y);

    if (scrambled) {
      // Encrypted/noisy hex blocks with occasional black redaction bars (V21 U01 style!)
      ctx.font = `600 21px ${FONT_MONO}`;
      ctx.fillStyle = isDarkWin ? "#8D9AA3" : "#444C52";
      ctx.fillText(ln, 96, y);
      if (idx % 3 === 1) {
        ctx.fillStyle = isDarkWin ? "rgba(255,255,255,0.16)" : "rgba(24,28,31,0.72)";
        roundRectPath(ctx, 112 + (idx * 57) % 380, y - 13, 148, 26, 6);
        ctx.fill();
      }
    } else {
      const isAdd = ln.startsWith("+");
      const isDel = ln.startsWith("-");
      const isComment = ln.trim().startsWith("//") || ln.trim().startsWith("#");
      if (isAdd) {
        ctx.fillStyle = isDarkWin ? "rgba(36,230,144,0.14)" : "rgba(30,219,134,0.16)";
        roundRectPath(ctx, 88, y - 18, W - 128, 36, 8);
        ctx.fill();
      } else if (isDel) {
        ctx.fillStyle = isDarkWin ? "rgba(242,110,91,0.16)" : "rgba(240,100,88,0.14)";
        roundRectPath(ctx, 88, y - 18, W - 128, 36, 8);
        ctx.fill();
      }

      ctx.font = `${isAdd || isDel ? 700 : 600} 22px ${FONT_MONO}`;
      if (isAdd) ctx.fillStyle = isDarkWin ? palette.accentGlow : palette.accentDark;
      else if (isDel) ctx.fillStyle = palette.secondary;
      else if (isComment) ctx.fillStyle = isDarkWin ? "#6D808D" : palette.inkMuted;
      else if (ln.includes("=>") || ln.includes("def ") || ln.includes("class ") || ln.includes("return")) {
        ctx.fillStyle = isDarkWin ? "#74C7FF" : palette.blue;
      } else {
        ctx.fillStyle = isDarkWin ? "#E6EEF2" : palette.inkPrimary;
      }
      ctx.fillText(ln, 102, y);
    }
  });

  // Bottom status micro-bar
  ctx.fillStyle = isDarkWin ? "rgba(255,255,255,0.06)" : "rgba(24,28,31,0.05)";
  roundRectPath(ctx, 36, H - 62, W - 72, 34, 10);
  ctx.fill();
  ctx.font = `600 18px ${FONT_MONO}`;
  ctx.fillStyle = isDarkWin ? palette.accentGlow : palette.inkSecondary;
  ctx.fillText(opts.footer || (scrambled ? "ENCRYPTED PAYLOAD · RAW HEX STREAM" : "VERIFIED STRUCTURE · CLEAN LAYER"), 56, H - 45);

  return makeTex(c);
}

/**
 * 2. Core Obsidian / Frosted Acrylic Square Tile (V21 U01 "程序" / "壳" / "逆向工具")
 */
export function buildCoreTileTexture(palette, opts = {}) {
  const S = 720;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, S, S);

  const dark = opts.dark ?? false;
  if (dark) {
    ctx.fillStyle = palette.obsidian;
    roundRectPath(ctx, 8, 8, S - 16, S - 16, 88);
    ctx.fill();
  }

  // Optional corner accent peel wedge (V21 U01 emerald corner tear!)
  if (opts.peelCorner) {
    ctx.save();
    roundRectPath(ctx, 8, 8, S - 16, S - 16, 88);
    ctx.clip();
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.moveTo(S * 0.56, 0);
    ctx.lineTo(S, 0);
    ctx.lineTo(S, S * 0.44);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Subtle architectural inner hairline frame
  ctx.strokeStyle = dark ? "rgba(255,255,255,0.12)" : "rgba(24,28,31,0.10)";
  ctx.lineWidth = 3;
  roundRectPath(ctx, 36, 36, S - 72, S - 72, 62);
  ctx.stroke();

  // Optional subtle top micro-code
  if (opts.codeTag) {
    ctx.font = `700 26px ${FONT_MONO}`;
    ctx.fillStyle = dark ? palette.accentGlow : palette.inkMuted;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.codeTag, S * 0.5, 118);
  }

  // Main giant bold centerpiece text
  const title = opts.title || "核心";
  const len = [...title].length;
  const fz = len <= 1 ? 260 : len <= 2 ? 176 : len <= 4 ? 112 : 76;
  ctx.font = `900 ${fz}px ${FONT_SANS}`;
  ctx.fillStyle = dark ? palette.obsidianText : palette.inkPrimary;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(title, S * 0.5, opts.badge ? S * 0.44 : S * 0.51);

  // Bottom glowing accent pill badge (e.g. target.bin)
  if (opts.badge) {
    ctx.font = `700 32px ${FONT_MONO}`;
    const bw = Math.max(220, ctx.measureText(opts.badge).width + 64);
    ctx.fillStyle = palette.accent;
    roundRectPath(ctx, (S - bw) * 0.5, S * 0.72, bw, 66, 33);
    ctx.fill();
    ctx.fillStyle = "#081710";
    ctx.fillText(opts.badge, S * 0.5, S * 0.72 + 34);
  }

  return makeTex(c);
}

/**
 * 3. Floating Frosted Glass Capsule Pill (V21 U01 peeled attributes / V26 U09 action capsule)
 */
export function buildPillTexture(palette, opts = {}) {
  const W = 520, H = 220;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  if (opts.topAccentBar) {
    ctx.fillStyle = palette.accent;
    roundRectPath(ctx, 18, 12, W - 36, 22, 11);
    ctx.fill();
  }

  if (opts.darkButton) {
    ctx.fillStyle = palette.obsidian;
    roundRectPath(ctx, 52, 68, W - 104, 100, 28);
    ctx.fill();
    ctx.font = `700 44px ${FONT_SANS}`;
    ctx.fillStyle = palette.obsidianText;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.text || "执行", W * 0.5, 119);
  } else {
    const dark = opts.dark ?? false;
    if (dark) {
      ctx.fillStyle = palette.obsidian;
      roundRectPath(ctx, 8, 8, W - 16, H - 16, 44);
      ctx.fill();
    }
    if (opts.icon) {
      drawVectorIcon(ctx, opts.icon, 92, H * 0.5, 34, dark ? palette.obsidianText : palette.inkPrimary, palette.accent);
    }
    ctx.font = `800 ${opts.fontSize || 56}px ${FONT_SANS}`;
    ctx.fillStyle = dark ? palette.obsidianText : palette.inkPrimary;
    ctx.textAlign = opts.icon ? "left" : "center";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.text || "标签", opts.icon ? 152 : W * 0.5, H * 0.52);
  }
  return makeTex(c);
}

/**
 * 4. Frosted Workflow Node Card (V21 U02 architectural card with generous breathing space)
 */
export function buildWorkflowCardTexture(palette, opts = {}) {
  const W = 960, H = 600;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // Subtle top accent bar & index pill
  const stepNum = opts.index || "01";
  ctx.fillStyle = palette.obsidian;
  roundRectPath(ctx, 48, 44, 92, 46, 23);
  ctx.fill();
  ctx.font = `700 24px ${FONT_MONO}`;
  ctx.fillStyle = palette.accentGlow;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(stepNum, 94, 68);

  if (opts.tag) {
    ctx.font = `700 22px ${FONT_MONO}`;
    const tw = Math.max(120, ctx.measureText(opts.tag).width + 36);
    ctx.fillStyle = palette.accentSoft;
    roundRectPath(ctx, 156, 46, tw, 42, 21);
    ctx.fill();
    ctx.fillStyle = palette.isDark ? palette.accentGlow : palette.accentDark;
    ctx.fillText(opts.tag, 156 + tw * 0.5, 68);
  }

  // Optional top-right micro architectural icon
  if (opts.icon) {
    drawVectorIcon(ctx, opts.icon, W - 92, 74, 34, palette.inkPrimary, palette.accent);
  }

  // Delicate divider
  ctx.strokeStyle = palette.isDark ? "rgba(255,255,255,0.10)" : "rgba(24,28,31,0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(48, 120); ctx.lineTo(W - 48, 120); ctx.stroke();

  // Main Title
  const title = opts.title || "阶段节点";
  const tLen = [...title].length;
  const titleSize = tLen <= 5 ? 74 : tLen <= 8 ? 60 : 48;
  ctx.font = `900 ${titleSize}px ${FONT_SANS}`;
  ctx.fillStyle = palette.inkPrimary;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(title, 52, 246);

  // Primary Subtitle / Role
  if (opts.subtitle) {
    ctx.font = `600 34px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkSecondary;
    ctx.fillText(opts.subtitle, 52, 346);
  }

  // Secondary Detail Pill Strip
  const chips = opts.chips || [];
  let cx = 52;
  ctx.font = `600 24px ${FONT_SANS}`;
  chips.slice(0, 3).forEach((ch, idx) => {
    const cw = ctx.measureText(ch).width + 40;
    if (cx + cw > W - 48) return;
    ctx.fillStyle = idx === 0
      ? (palette.isDark ? "rgba(36,230,144,0.18)" : palette.accentSoft)
      : (palette.isDark ? "rgba(255,255,255,0.08)" : "rgba(24,28,31,0.06)");
    roundRectPath(ctx, cx, 434, cw, 54, 16);
    ctx.fill();
    ctx.fillStyle = idx === 0 ? (palette.isDark ? palette.accentGlow : palette.accentDark) : palette.inkPrimary;
    ctx.fillText(ch, cx + 20, 462);
    cx += cw + 18;
  });

  // Bottom progress accent hairline
  ctx.fillStyle = palette.accent;
  roundRectPath(ctx, 52, H - 46, 120, 8, 4);
  ctx.fill();

  return makeTex(c);
}

/**
 * 5. Multi-Column Frosted Kanban Card (V21 U03 — Obsidian Header + Status Pills / Gantt Bars)
 */
export function buildKanbanColumnTexture(palette, opts = {}) {
  const W = 720, H = 960;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // Crisp Obsidian Header Bar
  ctx.fillStyle = palette.obsidian;
  roundRectPath(ctx, 26, 26, W - 52, 108, 26);
  ctx.fill();

  // Accent dot + Title + Column Number
  ctx.fillStyle = palette.accent;
  ctx.beginPath(); ctx.arc(72, 80, 12, 0, Math.PI * 2); ctx.fill();

  ctx.font = `800 40px ${FONT_SANS}`;
  ctx.fillStyle = palette.obsidianText;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(opts.title || "模块列", 104, 82);

  ctx.font = `700 34px ${FONT_MONO}`;
  ctx.fillStyle = "rgba(255,255,255,0.46)";
  ctx.textAlign = "right";
  ctx.fillText(opts.index || "01", W - 58, 82);

  const items = opts.items || [];
  const kind = opts.kind || "list"; // "list" | "pills" | "gantt"
  const startY = 188;
  const rowH = 142;

  items.slice(0, 5).forEach((item, idx) => {
    const y = startY + idx * rowH;
    // Soft row card tray
    ctx.fillStyle = palette.isDark ? "rgba(255,255,255,0.05)" : "rgba(24,28,31,0.04)";
    roundRectPath(ctx, 32, y, W - 64, 114, 22);
    ctx.fill();

    if (kind === "list") {
      drawVectorIcon(ctx, item.icon || "cube", 86, y + 57, 24, palette.inkPrimary, palette.accent);
      ctx.font = `700 32px ${FONT_SANS}`;
      ctx.fillStyle = palette.inkPrimary;
      ctx.textAlign = "left";
      ctx.fillText(item.label, 134, y + 58);

      // Count pill
      ctx.fillStyle = palette.accentSoft;
      roundRectPath(ctx, W - 134, y + 34, 78, 46, 23);
      ctx.fill();
      ctx.font = `700 26px ${FONT_MONO}`;
      ctx.fillStyle = palette.isDark ? palette.accentGlow : palette.accentDark;
      ctx.textAlign = "center";
      ctx.fillText(String(item.value ?? (12 - idx * 2)), W - 95, y + 58);
    } else if (kind === "pills") {
      // Name avatar circle + label + dual status pills
      ctx.fillStyle = palette.obsidian;
      ctx.beginPath(); ctx.arc(82, y + 57, 24, 0, Math.PI * 2); ctx.fill();
      ctx.font = `700 22px ${FONT_MONO}`;
      ctx.fillStyle = palette.accentGlow;
      ctx.textAlign = "center";
      ctx.fillText(String(idx + 1), 82, y + 58);

      ctx.font = `700 30px ${FONT_SANS}`;
      ctx.fillStyle = palette.inkPrimary;
      ctx.textAlign = "left";
      ctx.fillText(item.label, 126, y + 58);

      const pillText = item.status || "已就绪";
      ctx.fillStyle = idx % 2 === 0 ? palette.accent : palette.accentSoft;
      roundRectPath(ctx, W - 240, y + 32, 184, 50, 25);
      ctx.fill();
      ctx.font = `700 24px ${FONT_SANS}`;
      ctx.fillStyle = idx % 2 === 0 ? "#091810" : (palette.isDark ? palette.accentGlow : palette.accentDark);
      ctx.textAlign = "center";
      ctx.fillText(pillText, W - 148, y + 58);
    } else {
      // Gantt progress bars
      ctx.font = `700 28px ${FONT_SANS}`;
      ctx.fillStyle = palette.inkPrimary;
      ctx.textAlign = "left";
      ctx.fillText(item.label, 58, y + 38);

      // Track
      const trackX = 58, trackW = W - 116;
      ctx.fillStyle = palette.isDark ? "rgba(255,255,255,0.09)" : "rgba(24,28,31,0.08)";
      roundRectPath(ctx, trackX, y + 66, trackW, 24, 12);
      ctx.fill();

      // Active Gantt bar segment
      const s0 = item.start ?? (idx * 0.14);
      const len = item.len ?? 0.42;
      ctx.fillStyle = idx === 1 ? palette.obsidian : palette.accent;
      roundRectPath(ctx, trackX + trackW * s0, y + 66, trackW * len, 24, 12);
      ctx.fill();
    }
  });

  return makeTex(c);
}

/**
 * 6. High-Density Translucent Specification Document Sheet (V21 U03 3D fanned stack!)
 */
export function buildSpecSheetTexture(palette, opts = {}) {
  const W = 840, H = 1080;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // Subtle paper sheet fill so stacked pages read crisply over each other
  ctx.fillStyle = palette.isDark ? "rgba(28,36,40,0.92)" : "rgba(252,252,250,0.94)";
  roundRectPath(ctx, 4, 4, W - 8, H - 8, 22);
  ctx.fill();

  // Top index strip
  ctx.fillStyle = palette.accent;
  ctx.fillRect(54, 52, 92, 10);

  ctx.font = `700 22px ${FONT_MONO}`;
  ctx.fillStyle = palette.inkMuted;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillText(opts.docId || "SPEC-01", W - 54, 58);

  // Sheet Headline
  ctx.textAlign = "left";
  ctx.font = `900 44px ${FONT_SANS}`;
  ctx.fillStyle = palette.inkPrimary;
  ctx.fillText(opts.title || "细则与规范清单", 54, 126);

  // Highlight callout box
  ctx.fillStyle = palette.accentSoft;
  roundRectPath(ctx, 54, 178, W - 108, 92, 16);
  ctx.fill();
  ctx.font = `700 26px ${FONT_SANS}`;
  ctx.fillStyle = palette.isDark ? palette.accentGlow : palette.accentDark;
  ctx.fillText(opts.highlight || "核心约束条件 · 关键验收条款", 82, 226);

  // Structured specification bullet lines + crisp architectural micro-text bars
  const bullets = opts.bullets || ["参数定义与输入边界", "异常回退与容错阈值", "跨部门交接标准", "状态机流转规则", "日志审计与留痕格式"];
  let y = 326;
  bullets.forEach((b, i) => {
    ctx.fillStyle = palette.obsidian;
    ctx.beginPath(); ctx.arc(68, y, 7, 0, Math.PI * 2); ctx.fill();
    ctx.font = `700 27px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkPrimary;
    ctx.fillText(b, 96, y + 2);

    // Subtle secondary structured wire lines (gives real dense document look without cluttering readability!)
    ctx.fillStyle = palette.isDark ? "rgba(255,255,255,0.14)" : "rgba(24,28,31,0.12)";
    roundRectPath(ctx, 96, y + 28, W - 180 - ((i * 73) % 140), 12, 6);
    ctx.fill();
    roundRectPath(ctx, 96, y + 50, W - 260 - ((i * 41) % 120), 12, 6);
    ctx.fill();
    y += 126;
  });

  // Footer hairline
  ctx.strokeStyle = palette.isDark ? "rgba(255,255,255,0.10)" : "rgba(24,28,31,0.10)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(54, H - 84); ctx.lineTo(W - 54, H - 84); ctx.stroke();
  ctx.font = `600 20px ${FONT_MONO}`;
  ctx.fillStyle = palette.inkMuted;
  ctx.fillText(opts.footer || "REVISION 2.4 · ARCHITECTURE BRIEF", 54, H - 48);

  return makeTex(c);
}

/**
 * 7. Circular High-Craft Architectural Medallion Badge (V24 U04 — Zero third-party logos!)
 */
export function buildMedallionTexture(palette, opts = {}) {
  const S = 512;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, S, S);

  const cx = S * 0.5, cy = S * 0.5, r = S * 0.42;

  // Outer crisp ring
  ctx.fillStyle = opts.dark ? palette.obsidian : palette.glassTint;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();

  ctx.strokeStyle = opts.active ? palette.accent : (opts.dark ? "rgba(255,255,255,0.22)" : "rgba(24,28,31,0.16)");
  ctx.lineWidth = 10;
  ctx.beginPath(); ctx.arc(cx, cy, r - 6, 0, Math.PI * 2); ctx.stroke();

  // Inner concentric technical ring
  ctx.strokeStyle = opts.dark ? "rgba(255,255,255,0.10)" : "rgba(24,28,31,0.08)";
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 8]);
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);

  // Center crisp domain icon
  drawVectorIcon(
    ctx,
    opts.icon || "chip",
    cx,
    opts.label ? cy - 22 : cy,
    r * 0.44,
    opts.dark ? palette.obsidianText : palette.inkPrimary,
    palette.accent
  );

  if (opts.label) {
    ctx.font = `800 34px ${FONT_SANS}`;
    ctx.fillStyle = opts.dark ? palette.obsidianText : palette.inkPrimary;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.label, cx, cy + r * 0.48);
  }

  return makeTex(c);
}

/**
 * 8. Browser Capsule / Viewport Frame Texture (V24 U04)
 */
export function buildBrowserFrameTexture(palette, opts = {}) {
  const W = 1440, H = 760;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // macOS dots top-left
  const dots = [palette.secondary, palette.amber, palette.accent];
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = dots[i];
    ctx.beginPath(); ctx.arc(64 + i * 34, 52, 10, 0, Math.PI * 2); ctx.fill();
  }

  // Address / title pill
  ctx.fillStyle = palette.isDark ? "rgba(255,255,255,0.07)" : "rgba(24,28,31,0.05)";
  roundRectPath(ctx, 210, 26, W - 420, 52, 26);
  ctx.fill();
  ctx.font = `600 24px ${FONT_MONO}`;
  ctx.fillStyle = palette.inkSecondary;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(opts.url || "workspace.open / runtime-hub", W * 0.5, 53);

  // Header separator
  ctx.strokeStyle = palette.isDark ? "rgba(255,255,255,0.10)" : "rgba(24,28,31,0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(32, 102); ctx.lineTo(W - 32, 102); ctx.stroke();

  if (opts.footerNote) {
    ctx.font = `700 24px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkMuted;
    ctx.textAlign = "center";
    ctx.fillText(opts.footerNote, W * 0.5, H - 52);
  }

  return makeTex(c);
}

/**
 * 9. Multi-Keyhole Physical Padlock & Metallic Key Textures (V24 U05)
 */
export function buildPadlockTexture(palette, opts = {}) {
  const W = 820, H = 960;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  const cx = W * 0.5;
  // Shackle U-arch (lit metallic silver-white with inner shadow edge)
  ctx.strokeStyle = palette.isDark ? "#E4ECEF" : "#22292E";
  ctx.lineWidth = 64;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 148, 390);
  ctx.lineTo(cx - 148, 224);
  ctx.arc(cx, 224, 148, Math.PI, 0);
  ctx.lineTo(cx + 148, 390);
  ctx.stroke();

  // Inner specular highlight along shackle
  ctx.strokeStyle = palette.isDark ? "#FFFFFF" : "#56636B";
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.moveTo(cx - 162, 370);
  ctx.lineTo(cx - 162, 224);
  ctx.arc(cx, 224, 162, Math.PI, Math.PI * 1.45);
  ctx.stroke();

  // Lock body (extruded matte white / obsidian sculptural block)
  ctx.fillStyle = palette.isDark ? "#EFF4F6" : "#1B2126";
  roundRectPath(ctx, 110, 360, 600, 440, 56);
  ctx.fill();

  // Body beveled rim
  ctx.strokeStyle = palette.isDark ? "#B7C4CA" : "#3E4B54";
  ctx.lineWidth = 8;
  roundRectPath(ctx, 118, 368, 584, 424, 50);
  ctx.stroke();

  // 3 Keyholes with labels
  const labels = opts.keyLabels || ["条件 1", "条件 2", "条件 3"];
  const unlockedCount = opts.unlockedCount ?? 0;
  const holeXs = [cx - 172, cx, cx + 172];
  holeXs.forEach((hx, i) => {
    const active = i < unlockedCount;
    ctx.fillStyle = active ? palette.accent : (palette.isDark ? "#13191D" : "#EFF4F6");
    ctx.beginPath(); ctx.arc(hx, 540, 38, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(hx - 18, 558);
    ctx.lineTo(hx + 18, 558);
    ctx.lineTo(hx + 28, 646);
    ctx.lineTo(hx - 28, 646);
    ctx.closePath();
    ctx.fill();

    ctx.font = `700 28px ${FONT_SANS}`;
    ctx.fillStyle = active ? palette.accentDark : (palette.isDark ? "#3A464E" : "#B8C4CC");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(labels[i] || `条件 ${i + 1}`, hx, 710);
  });

  // Top title tag
  if (opts.title) {
    ctx.fillStyle = palette.accent;
    roundRectPath(ctx, cx - 160, 840, 320, 58, 29);
    ctx.fill();
    ctx.font = `800 30px ${FONT_SANS}`;
    ctx.fillStyle = "#081710";
    ctx.textAlign = "center";
    ctx.fillText(opts.title, cx, 870);
  }

  return makeTex(c);
}

export function buildKeyTexture(palette) {
  const W = 520, H = 220;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // High-contrast graphite metallic key with bright specular outline (pops crisply on white OR obsidian lock bodies!)
  const mainCol = "#36424A";
  const rimCol = palette.isDark ? "#9FB4BF" : "#E6EEF2";
  const hiCol = palette.accent;

  // Key bow (outer ring + crisp rim)
  ctx.strokeStyle = mainCol;
  ctx.lineWidth = 30;
  ctx.beginPath(); ctx.arc(104, 110, 62, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = rimCol;
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(104, 110, 76, 0, Math.PI * 2); ctx.stroke();

  // Accent luminous inner ring
  ctx.strokeStyle = hiCol;
  ctx.lineWidth = 10;
  ctx.beginPath(); ctx.arc(104, 110, 36, 0, Math.PI * 2); ctx.stroke();

  // Key shaft & precision teeth with bright edge highlight
  ctx.fillStyle = mainCol;
  roundRectPath(ctx, 162, 92, 316, 36, 14);
  ctx.fill();
  ctx.fillRect(356, 124, 30, 50);
  ctx.fillRect(408, 124, 30, 36);
  ctx.fillRect(446, 124, 26, 54);
  ctx.strokeStyle = rimCol;
  ctx.lineWidth = 3;
  roundRectPath(ctx, 162, 92, 316, 36, 14);
  ctx.stroke();

  return makeTex(c);
}

/**
 * 10. Translucent Wireframe Prototype & Interactive Input Console (V26 U08 / U10)
 */
export function buildPrototypeConsoleTexture(palette, opts = {}) {
  const W = 1360, H = 760;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // Header strip
  ctx.font = `800 34px ${FONT_SANS}`;
  ctx.fillStyle = palette.inkPrimary;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(opts.title || "交互控制台原型", 56, 68);

  if (opts.badge) {
    ctx.font = `700 22px ${FONT_MONO}`;
    const bw = ctx.measureText(opts.badge).width + 40;
    ctx.fillStyle = palette.accentSoft;
    roundRectPath(ctx, W - 56 - bw, 44, bw, 46, 23);
    ctx.fill();
    ctx.fillStyle = palette.isDark ? palette.accentGlow : palette.accentDark;
    ctx.textAlign = "center";
    ctx.fillText(opts.badge, W - 56 - bw * 0.5, 68);
  }

  ctx.strokeStyle = palette.isDark ? "rgba(255,255,255,0.10)" : "rgba(24,28,31,0.08)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(48, 118); ctx.lineTo(W - 48, 118); ctx.stroke();

  // Main prompt / editing canvas area
  ctx.fillStyle = palette.isDark ? "rgba(255,255,255,0.04)" : "rgba(24,28,31,0.03)";
  roundRectPath(ctx, 56, 154, W - 112, 344, 24);
  ctx.fill();

  // Blinking emerald vertical caret + placeholder text
  ctx.fillStyle = palette.accent;
  roundRectPath(ctx, 96, 206, 6, 48, 3);
  ctx.fill();
  ctx.font = `600 34px ${FONT_SANS}`;
  ctx.fillStyle = palette.inkSecondary;
  ctx.textAlign = "left";
  ctx.fillText(opts.placeholder || "按住快捷触发，实时输入核心指令...", 122, 232);

  // Secondary micro wireframe metric chips inside canvas
  const subItems = opts.subItems || ["模式 A · 自动校验", "模式 B · 实时同步", "模式 C · 零延迟直连"];
  subItems.slice(0, 3).forEach((s, i) => {
    const bx = 96 + i * 384;
    ctx.fillStyle = palette.isDark ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.78)";
    roundRectPath(ctx, bx, 326, 356, 128, 18);
    ctx.fill();
    ctx.strokeStyle = i === 1 ? palette.accent : (palette.isDark ? "rgba(255,255,255,0.12)" : "rgba(24,28,31,0.09)");
    ctx.lineWidth = i === 1 ? 3 : 2;
    roundRectPath(ctx, bx, 326, 356, 128, 18);
    ctx.stroke();

    ctx.font = `700 22px ${FONT_MONO}`;
    ctx.fillStyle = i === 1 ? (palette.isDark ? palette.accentGlow : palette.accentDark) : palette.inkMuted;
    ctx.fillText(`0${i + 1}`, bx + 24, 366);

    ctx.font = `700 26px ${FONT_SANS}`;
    ctx.fillStyle = palette.inkPrimary;
    ctx.fillText(s, bx + 24, 412);
  });

  // Bottom toolbar icons (left) + primary accent button (right)
  const icons = opts.toolIcons || ["wave", "code", "gear", "shield", "radar"];
  icons.slice(0, 5).forEach((ic, i) => {
    const ix = 96 + i * 94;
    ctx.fillStyle = i === 0 ? palette.accentSoft : (palette.isDark ? "rgba(255,255,255,0.07)" : "rgba(24,28,31,0.06)");
    roundRectPath(ctx, ix, 558, 68, 68, 18);
    ctx.fill();
    drawVectorIcon(ctx, ic, ix + 34, 592, 21, palette.inkPrimary, palette.accent);
  });

  // Right primary action button (bright mint/accent)
  ctx.fillStyle = palette.accent;
  roundRectPath(ctx, W - 280, 554, 224, 76, 38);
  ctx.fill();
  ctx.font = `800 32px ${FONT_SANS}`;
  ctx.fillStyle = "#081710";
  ctx.textAlign = "center";
  ctx.fillText(opts.actionText || "确认执行", W - 168, 593);

  // Secondary dark pill button next to it
  ctx.fillStyle = palette.obsidian;
  roundRectPath(ctx, W - 510, 554, 206, 76, 38);
  ctx.fill();
  ctx.fillStyle = palette.obsidianText;
  ctx.fillText(opts.secondaryAction || "快捷触发", W - 407, 593);

  return makeTex(c);
}

/**
 * 11. Geometric Direct-Link Crest Texture (Replaces cheap emoji in V26 U09!)
 */
export function buildDirectLinkCrestTexture(palette) {
  const S = 384;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, S, S);
  const cx = S * 0.5, cy = S * 0.5;

  // Soft accent halo disc
  ctx.fillStyle = palette.accentSoft;
  ctx.beginPath(); ctx.arc(cx, cy, 152, 0, Math.PI * 2); ctx.fill();

  // Interlocked geometric double links
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 22;
  ctx.lineCap = "round";
  roundRectPath(ctx, cx - 104, cy - 42, 128, 84, 42);
  ctx.stroke();

  ctx.strokeStyle = palette.obsidian;
  ctx.lineWidth = 22;
  roundRectPath(ctx, cx - 24, cy - 42, 128, 84, 42);
  ctx.stroke();

  // Center luminous spark diamond
  ctx.fillStyle = palette.accentGlow;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 28);
  ctx.lineTo(cx + 22, cy);
  ctx.lineTo(cx, cy + 28);
  ctx.lineTo(cx - 22, cy);
  ctx.closePath();
  ctx.fill();

  return makeTex(c);
}
