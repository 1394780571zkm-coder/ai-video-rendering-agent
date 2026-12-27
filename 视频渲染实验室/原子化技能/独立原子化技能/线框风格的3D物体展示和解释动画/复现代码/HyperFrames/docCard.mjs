/**
 * docCard.mjs — High-resolution (1600x1020) procedural dark technical wireframe
 * specification card with:
 *  - Sticky Header + Clipped Scrollable Body Viewport
 *  - True Two-Layer Clipped Reversed-Color Neon Highlighter Sweep
 *  - Embedded Live Isometric 3D Wireframe Micro-Simulation (L-Bar + Vernier Ruler!)
 *  - Independent Darkened Blueprint Back Face (Zero mirrored text / Zero Z-fighting!)
 *  - Triptych Spotlight Dim-Mask + Exact Normalized UV Anchor Export for Cross-Card Polylines
 */
import * as T from "./assets/vendor/three/three.module.min.js";
import { roundRect, drawSeal } from "./seals.mjs";
import { clamp, mix, lerpHex } from "./motion.mjs";

const CARD_W = 1600;
const CARD_H = 1020;

/** Project a 3D point inside the embedded isometric micro-simulation canvas. */
function isoProj(x, y, z, cx, cy, scale, yaw = -0.58, pitch = 0.48) {
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  const rx = x * cyaw - z * syaw;
  const rz = x * syaw + z * cyaw;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const ry = y * cp - rz * sp;
  const depth = y * sp + rz * cp;
  return { x: cx + rx * scale, y: cy - ry * scale, depth };
}

/** Draws a crisp real-time isometric 3D wireframe apparatus inside the document card! */
function drawEmbeddedSimRig(ctx, sim, rx, ry, rw, rh, palette, time) {
  const kind = sim.rig || "pack";
  const accent = sim.color || palette.accent;
  const fill = clamp(sim.fill ?? 0.85, 0.02, 1.0);
  const cx = rx + rw * 0.50;
  const cy = ry + rh * 0.56;
  const yaw = (sim.yaw ?? -0.54) + Math.sin(time * 0.85) * 0.07;
  const pitch = sim.pitch ?? 0.44;
  const P = (x, y, z, sc = rw * 0.165) => isoProj(x, y, z, cx, cy, sc, yaw, pitch);

  ctx.save();
  // Subtle blueprint floor calibration crosshairs inside sim window
  ctx.strokeStyle = "rgba(180,192,204,0.11)";
  ctx.lineWidth = 1.2;
  for (let g = -2; g <= 2; g++) {
    const a = P(g * 1.1, -0.35, -1.6), b = P(g * 1.1, -0.35, 1.6);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    const c = P(-2.2, -0.35, g * 0.8), d = P(2.2, -0.35, g * 0.8);
    ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.stroke();
  }

  const drawPoly = (pts, fillStyle, strokeStyle, lw = 2.0) => {
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    if (fillStyle) { ctx.fillStyle = fillStyle; ctx.fill(); }
    if (strokeStyle) { ctx.strokeStyle = strokeStyle; ctx.lineWidth = lw; ctx.stroke(); }
  };

  if (kind === "cylinder") {
    const sc = rh * 0.34;
    const rad = 0.72, hTot = 2.05, y0 = -0.78;
    const segs = 36;
    const ringPts = (y, r = rad) => Array.from({ length: segs }, (_, i) => {
      const a = (i / segs) * Math.PI * 2;
      return P(Math.cos(a) * r, y, Math.sin(a) * r, sc);
    });
    const bot = ringPts(y0), top = ringPts(y0 + hTot);
    const fy = y0 + 0.06 + fill * (hTot - 0.14);
    const fTop = ringPts(fy, rad * 0.88);
    const fBot = ringPts(y0 + 0.06, rad * 0.88);
    // Find left/right silhouette bounds
    const minMaxX = (arr) => [arr.reduce((a, b) => (a.x < b.x ? a : b)), arr.reduce((a, b) => (a.x > b.x ? a : b))];
    const [fL, fR] = minMaxX(fBot);
    const [ftL, ftR] = minMaxX(fTop);
    // Fluid fill column
    drawPoly([fL, ftL, ftR, fR], `${accent}44`, null);
    drawPoly(fBot, `${accent}55`, accent, 1.5);
    // Internal graduation rings
    for (let k = 1; k <= 4; k++) {
      const gy = y0 + (k / 5) * hTot;
      if (gy < fy) drawPoly(ringPts(gy, rad * 0.87), null, `${accent}66`, 1.0);
    }
    drawPoly(fTop, `${accent}cc`, "#ffffff", 2.0);
    // Outer wireframe shell
    const [bL, bR] = minMaxX(bot);
    const [tL, tR] = minMaxX(top);
    drawPoly(bot, null, "rgba(218,226,234,0.72)", 2.0);
    drawPoly(top, "rgba(218,226,234,0.08)", "#e6ecf2", 2.2);
    ctx.strokeStyle = "#d8e0e8"; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(bL.x, bL.y); ctx.lineTo(tL.x, tL.y); ctx.moveTo(bR.x, bR.y); ctx.lineTo(tR.x, tR.y); ctx.stroke();
    // Top cap
    drawPoly(ringPts(y0 + hTot + 0.18, rad * 0.34), "rgba(218,226,234,0.18)", "#e6ecf2", 1.8);
  } else if (kind === "wafer") {
    const layers = 5;
    const active = Math.max(1, Math.round(fill * layers));
    const sc = rw * 0.145;
    for (let i = 0; i < layers; i++) {
      const y = -0.58 + i * 0.30 + Math.sin(time * 2.4 - i * 0.5) * 0.025;
      const w = i === layers - 1 ? 1.55 : 1.35;
      const pts = [P(-w, y, -w, sc), P(w, y, -w, sc), P(w, y, w, sc), P(-w, y, w, sc)];
      const lit = i < active;
      drawPoly(pts, lit ? `${accent}26` : "rgba(255,255,255,0.03)", lit ? accent : "rgba(180,192,204,0.38)", lit ? 2.2 : 1.4);
      if (lit) {
        const cw = w * 0.52;
        drawPoly([P(-cw, y, -cw, sc), P(cw, y, -cw, sc), P(cw, y, cw, sc), P(-cw, y, cw, sc)], `${accent}55`, accent, 1.2);
      }
    }
  } else if (kind === "turbine") {
    const sc = rh * 0.36;
    const segs = 32;
    const mkR = (y, r) => Array.from({ length: segs }, (_, i) => {
      const a = (i / segs) * Math.PI * 2;
      return P(Math.cos(a) * r, y, Math.sin(a) * r, sc);
    });
    drawPoly(mkR(-0.65, 1.05), "rgba(255,255,255,0.03)", "rgba(214,222,230,0.65)", 1.8);
    drawPoly(mkR(0.65, 0.92), "rgba(255,255,255,0.04)", "#e0e7ee", 2.0);
    // Spinning rotor blades
    const spin = time * (1.8 + fill * 3.0);
    for (const [ryOff, dir, col] of [[-0.22, 1, "#b4c0cc"], [0.18, -1.2, accent]]) {
      for (let b = 0; b < 8; b++) {
        const a = spin * dir + (b / 8) * Math.PI * 2;
        const p0 = P(0, ryOff, 0, sc);
        const p1 = P(Math.cos(a) * 0.88, ryOff + 0.06, Math.sin(a) * 0.88, sc);
        const p2 = P(Math.cos(a + 0.28) * 0.84, ryOff - 0.06, Math.sin(a + 0.28) * 0.84, sc);
        drawPoly([p0, p1, p2], `${col}44`, col, 1.6);
      }
    }
    const gy = -0.58 + fill * 1.15;
    drawPoly(mkR(gy, 1.12), null, accent, 2.4);
  } else if (kind === "lens") {
    const sc = rh * 0.38;
    const mkX = (x, r) => Array.from({ length: 28 }, (_, i) => {
      const a = (i / 28) * Math.PI * 2;
      return P(x, Math.cos(a) * r, Math.sin(a) * r, sc);
    });
    const shift = (fill - 0.5) * 0.7;
    const f1 = P(-1.45, 0, 0, sc), fM = P(shift * 0.5, 0, 0, sc), f2 = P(1.55, 0, 0, sc);
    ctx.strokeStyle = `${accent}99`; ctx.lineWidth = 1.8;
    for (const s of [-0.75, 0, 0.75]) {
      const a = P(-1.45, s, 0, sc), b = P(shift, s * 0.45, 0, sc), c = P(1.55, -s * 0.15, 0, sc);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.stroke();
    }
    drawPoly(mkX(-1.35, 0.86), "rgba(255,255,255,0.04)", "#d4dce4", 2.0);
    drawPoly(mkX(shift, 0.72), `${accent}30`, accent, 2.4);
    drawPoly(mkX(1.25, 0.82), "rgba(255,255,255,0.04)", "#d4dce4", 2.0);
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.arc(f2.x, f2.y, 5, 0, Math.PI * 2); ctx.fill();
  } else {
    // Iconic U03 S07 Isometric Glowing Wireframe Module Slab ("pack")!
    const W = 2.05, H = 0.48, D = 1.15;
    const sc = rw * 0.145;
    const v = [
      P(-W, 0, -D, sc), P(W, 0, -D, sc), P(W, 0, D, sc), P(-W, 0, D, sc),
      P(-W, H, -D, sc), P(W, H, -D, sc), P(W, H, D, sc), P(-W, H, D, sc),
    ];
    // Back hidden wireframe hint
    ctx.strokeStyle = "rgba(180,190,202,0.16)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(v[0].x, v[0].y); ctx.lineTo(v[1].x, v[1].y);
    ctx.moveTo(v[0].x, v[0].y); ctx.lineTo(v[3].x, v[3].y);
    ctx.moveTo(v[0].x, v[0].y); ctx.lineTo(v[4].x, v[4].y);
    ctx.stroke();

    // Left / Front / Top visible faces
    drawPoly([v[3], v[2], v[6], v[7]], "#13161b", "#d0d7de", 2.0);
    drawPoly([v[2], v[1], v[5], v[6]], "#0e1115", "#b6bec7", 1.8);
    drawPoly([v[4], v[5], v[6], v[7]], "#181c22", "#e2e8ee", 2.2);

    // Top inner engraved label aligned with isometric axes
    const tc = P(0, H + 0.01, 0, sc);
    const tx = P(1, H + 0.01, 0, sc);
    const tz = P(0, H + 0.01, 1, sc);
    const ux = (tx.x - tc.x) / 72, uy = (tx.y - tc.y) / 72;
    const vx = (tz.x - tc.x) / 72, vy = (tz.y - tc.y) / 72;
    ctx.save();
    ctx.transform(ux, uy, vx, vy, tc.x, tc.y);
    const pulse = 0.86 + 0.14 * Math.sin(time * 4.2);
    ctx.globalAlpha = pulse;
    ctx.fillStyle = accent;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 14;
    ctx.font = `700 44px "Bahnschrift", "Consolas", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(sim.rigLabel || "POWER", 0, 0);
    ctx.restore();

    // Front face tiny recessed badge
    const bPts = [
      P(-W * 0.88, H * 0.24, D + 0.01, sc),
      P(-W * 0.34, H * 0.24, D + 0.01, sc),
      P(-W * 0.34, H * 0.76, D + 0.01, sc),
      P(-W * 0.88, H * 0.76, D + 0.01, sc),
    ];
    drawPoly(bPts, "#1c2128", "rgba(210,218,226,0.55)", 1.3);

    // Front face segmented neon live telemetry bar!
    const nSeg = 18;
    const litN = Math.round(fill * nSeg);
    const x0 = -W * 0.18, x1 = W * 0.88;
    const step = (x1 - x0) / nSeg;
    for (let i = 0; i < nSeg; i++) {
      const sx0 = x0 + i * step + step * 0.1;
      const sx1 = sx0 + step * 0.76;
      const pts = [
        P(sx0, H * 0.33, D + 0.015, sc),
        P(sx1, H * 0.33, D + 0.015, sc),
        P(sx1, H * 0.67, D + 0.015, sc),
        P(sx0, H * 0.67, D + 0.015, sc),
      ];
      const isLit = i < litN;
      ctx.save();
      if (isLit) { ctx.shadowColor = accent; ctx.shadowBlur = 10; }
      drawPoly(pts, isLit ? accent : "#242a32", null);
      ctx.restore();
    }
  }
  ctx.restore();
}

/**
 * Create a high-resolution procedural 3D document card mesh + live renderer.
 *
 * spec = {
 *   id: "card1",
 *   metaTop: "No.001 / STD-450 / 第 11 页",
 *   title: "主标题",
 *   subtitle: "副标题说明",
 *   submeta: "发布机构 · 日期",
 *   seal: "hex_core", // optional neutral geometric seal
 *   blocks: [
 *     { type: "heading", text: "7. 关键判据" },
 *     { type: "line", text: "正文行，含核心数值 80% 与 1.25 系数。", hlId: "h1", chips: [{ id: "c1", match: "80%" }] },
 *     { type: "gap", h: 28 },
 *     { type: "sim", title: "循环测试", subtitle: "...", rig: "pack", rigLabel: "ACTIVE",
 *       rulerLabel: "健康系数 (SOH)", ticks: [0, 0.5, 0.8, 0.9, 1.0],
 *       metrics: [{ label: "循环次数", unit: "次" }, { label: "保留率", unit: "%" }] },
 *   ]
 * }
 */
export function createDocumentCard(spec, palette, opts = {}) {
  const worldW = opts.worldW ?? 6.2;
  const worldH = worldW * (CARD_H / CARD_W);

  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  const frontTex = new T.CanvasTexture(canvas);
  frontTex.colorSpace = T.SRGBColorSpace;
  frontTex.anisotropy = 8;
  frontTex.minFilter = T.LinearFilter;
  frontTex.magFilter = T.LinearFilter;

  // Independent darkened blueprint back face (zero mirrored text, zero Z-fighting!)
  const bc = document.createElement("canvas");
  bc.width = 1024;
  bc.height = Math.round(1024 * (CARD_H / CARD_W));
  const bctx = bc.getContext("2d");
  bctx.fillStyle = palette.cardBackBg;
  roundRect(bctx, 8, 8, bc.width - 16, bc.height - 16, 22);
  bctx.fill();
  bctx.save();
  bctx.clip();
  bctx.strokeStyle = "rgba(180,192,208,0.06)";
  bctx.lineWidth = 2;
  for (let d = -bc.height; d < bc.width + bc.height; d += 28) {
    bctx.beginPath(); bctx.moveTo(d, 0); bctx.lineTo(d - bc.height, bc.height); bctx.stroke();
  }
  bctx.restore();
  bctx.strokeStyle = "rgba(196,204,214,0.45)";
  bctx.lineWidth = 3;
  roundRect(bctx, 8, 8, bc.width - 16, bc.height - 16, 22);
  bctx.stroke();
  drawSeal(bctx, spec.seal || "frame", bc.width / 2, bc.height * 0.45, 58, {
    fg: "rgba(196,204,214,0.42)",
    lineWidth: 3.5,
  });
  bctx.fillStyle = "rgba(196,204,214,0.45)";
  bctx.textAlign = "center";
  bctx.font = `600 24px "Bahnschrift", "Consolas", sans-serif`;
  bctx.fillText(spec.metaTop || "ARCHIVE RECORD", bc.width / 2, bc.height * 0.62);
  const backTex = new T.CanvasTexture(bc);
  backTex.colorSpace = T.SRGBColorSpace;

  const group = new T.Group();
  const frontMat = new T.MeshBasicMaterial({ map: frontTex, transparent: true, side: T.FrontSide });
  const frontMesh = new T.Mesh(new T.PlaneGeometry(worldW, worldH), frontMat);
  frontMesh.position.z = 0.008;
  group.add(frontMesh);

  const backMat = new T.MeshBasicMaterial({ map: backTex, transparent: true, side: T.FrontSide });
  const backMesh = new T.Mesh(new T.PlaneGeometry(worldW, worldH), backMat);
  backMesh.rotation.y = Math.PI;
  backMesh.position.z = -0.008;
  group.add(backMesh);

  // Exact tracked chip rectangles in normalized card UV [u, v, uw, vh] (0,0 top-left -> 1,1 bottom-right)
  const chipAnchors = new Map();
  let lastRenderSig = "";

  function draw(state = {}) {
    const {
      scrollY = 0,
      highlights = {},     // { hlId: 0..1 }
      dimAmount = 0,       // 0..0.85 for triptych evidence spotlight!
      chipLights = {},     // { chipId: 0..1 } kept 100% neon bright above dimAmount!
      simState = null,     // { fill, rulerValue, values: ["500", "90%"], lockedTick, color, chipId, chipText }
      time = 0,
      borderBoost = 0,
      force = false,
      opacity = 1,
    } = state;

    frontMat.opacity = clamp(opacity);
    backMat.opacity = clamp(opacity);
    group.visible = opacity > 0.005;
    if (!group.visible) return;

    const sig = force ? "" : JSON.stringify([
      Math.round(scrollY * 2),
      Object.entries(highlights).map(([k, v]) => `${k}:${Math.round(v * 100)}`),
      Math.round(dimAmount * 100),
      Object.entries(chipLights).map(([k, v]) => `${k}:${Math.round(v * 100)}`),
      simState ? [Math.round((simState.fill || 0) * 400), simState.rulerValue?.toFixed(3), simState.values, Math.round(time * 30)] : 0,
      Math.round(borderBoost * 20),
    ]);
    if (sig && sig === lastRenderSig) return;
    lastRenderSig = sig;

    chipAnchors.clear();
    const padX = 88;
    const hdrTop = 54;
    const hdrRuleY = spec.submeta ? 308 : 268;
    const rad = 28;
    const accent = palette.accent;

    ctx.clearRect(0, 0, CARD_W, CARD_H);

    // Outer solid dark technical frame
    ctx.save();
    roundRect(ctx, 10, 10, CARD_W - 20, CARD_H - 20, rad);
    ctx.fillStyle = palette.cardBg;
    ctx.fill();
    ctx.clip();

    // Very subtle internal top hairline accent strip
    ctx.fillStyle = "rgba(255,255,255,0.035)";
    ctx.fillRect(0, 0, CARD_W, 82);

    // ── STICKY HEADER ──
    ctx.fillStyle = palette.textMuted;
    ctx.font = `600 25px "Bahnschrift", "Consolas", "Noto Sans SC", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(spec.metaTop || "No.001 / TECHNICAL RECORD", padX, hdrTop);

    // Tiny status dot + optional neutral geometric seal top-right
    if (spec.seal) {
      drawSeal(ctx, spec.seal, CARD_W - padX - 38, hdrTop + 104, 42, {
        fg: "rgba(218,226,234,0.48)",
        accent,
        lineWidth: 3.2,
      });
    }
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(CARD_W - padX - 6, hdrTop, 6.5, 0, Math.PI * 2);
    ctx.fill();

    // Main title
    ctx.fillStyle = palette.textPrimary;
    ctx.font = `700 66px "Noto Sans SC", "Microsoft YaHei", "Bahnschrift", sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(spec.title || "技术规范文档", padX, 96);

    if (spec.subtitle) {
      ctx.fillStyle = palette.textBody;
      ctx.font = `500 38px "Noto Sans SC", "Bahnschrift", "Microsoft YaHei", sans-serif`;
      ctx.fillText(spec.subtitle, padX, 180);
    }
    if (spec.submeta) {
      ctx.fillStyle = palette.textMuted;
      ctx.font = `500 26px "Bahnschrift", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
      ctx.fillText(spec.submeta, padX, 238);
    }

    // Header divider hairline
    ctx.strokeStyle = palette.cardRule;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, hdrRuleY);
    ctx.lineTo(CARD_W - padX, hdrRuleY);
    ctx.stroke();

    // Small active tick on left of header rule
    ctx.fillStyle = accent;
    ctx.fillRect(padX, hdrRuleY - 2, 72, 4);

    // ── CLIPPED SCROLLABLE BODY VIEWPORT ──
    const bodyTop = hdrRuleY + 18;
    const bodyBottom = CARD_H - 44;
    const litChipsQueue = [];

    ctx.save();
    ctx.beginPath();
    ctx.rect(padX - 18, bodyTop, CARD_W - (padX - 18) * 2, bodyBottom - bodyTop);
    ctx.clip();

    let y = bodyTop + 34 - scrollY;
    for (const blk of spec.blocks || []) {
      if (blk.type === "gap") {
        y += blk.h || 28;
        continue;
      }
      if (blk.type === "rule") {
        ctx.strokeStyle = palette.cardRule;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(padX, y + 10); ctx.lineTo(CARD_W - padX, y + 10); ctx.stroke();
        y += 28;
        continue;
      }
      if (blk.type === "heading") {
        ctx.fillStyle = palette.textPrimary;
        ctx.font = `700 ${blk.size || 44}px "Noto Sans SC", "Bahnschrift", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(blk.text, padX, y);
        y += (blk.size || 44) + (blk.gapAfter ?? 28);
        continue;
      }
      if (blk.type === "line" || blk.type === "muted") {
        const fs = blk.size || 37;
        const lh = blk.lh || Math.round(fs * 1.66);
        const fontStr = `${blk.bold ? 700 : 500} ${fs}px "Noto Sans SC", "Bahnschrift", "Microsoft YaHei", sans-serif`;
        ctx.font = fontStr;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const cy = y + lh * 0.5;
        const text = blk.text || "";
        const tw = ctx.measureText(text).width;

        // Check highlighter sweep (0..1)
        const hlP = blk.hlId ? clamp(highlights[blk.hlId] ?? 0) : 0;
        const hlStart = blk.hlStart ? ctx.measureText(text.slice(0, blk.hlStart)).width : 0;
        const hlEnd = blk.hlEnd ? ctx.measureText(text.slice(0, blk.hlEnd)).width : tw;
        const barW = Math.max(0, (hlEnd - hlStart + 14) * hlP);
        const barX = padX + hlStart - 7;
        const barY = cy - fs * 0.64;
        const barH = fs * 1.28;

        // Layer 1: normal light text
        ctx.fillStyle = blk.type === "muted" ? palette.textMuted : palette.textBody;
        ctx.fillText(text, padX, cy);

        // Layer 2: Two-layer clipped neon highlighter + reversed sharp black ink!
        if (barW > 1) {
          ctx.save();
          roundRect(ctx, barX, barY, barW, barH, 4);
          ctx.fillStyle = blk.hlColor || accent;
          ctx.fill();
          ctx.clip();
          ctx.fillStyle = palette.accentInk;
          ctx.font = `700 ${fs}px "Noto Sans SC", "Bahnschrift", "Microsoft YaHei", sans-serif`;
          ctx.fillText(text, padX, cy);
          ctx.restore();
          // Crisp bright marker leading flare while sweeping
          if (hlP > 0.02 && hlP < 0.98) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(barX + barW - 3, barY - 2, 4, barH + 4);
          }
        }

        // Track exact inline numeric/keyword chip anchors (for triptych cross-card spotlight & lines!)
        if (blk.chips && cy >= bodyTop && cy <= bodyBottom) {
          for (const ch of blk.chips) {
            const idx = ch.index !== undefined ? ch.index : text.indexOf(ch.match);
            if (idx >= 0) {
              const preW = ctx.measureText(text.slice(0, idx)).width;
              const chipText = ch.match;
              const chipW = ctx.measureText(chipText).width;
              const cx0 = padX + preW - 8;
              const cy0 = cy - fs * 0.66;
              const cw = chipW + 16;
              const chH = fs * 1.32;
              chipAnchors.set(ch.id, {
                u: (cx0 + cw / 2) / CARD_W,
                v: (cy0 + chH / 2) / CARD_H,
                uw: cw / CARD_W,
                vh: chH / CARD_H,
                text: chipText,
              });
              const light = clamp(chipLights[ch.id] ?? 0);
              if (light > 0.01) {
                litChipsQueue.push({ x: cx0, y: cy0, w: cw, h: chH, text: chipText, fs, light, cy });
              }
            }
          }
        }
        y += lh;
        continue;
      }
      if (blk.type === "sim") {
        // Embedded live L-Bar 3D wireframe micro-simulation panel (iconic U03 S07–S09!)
        const simH = blk.h || 595;
        const st = simState || { fill: 0.9, rulerValue: 0.9, values: ["500", "90%"] };
        const simAccent = st.color || accent;

        ctx.fillStyle = palette.textPrimary;
        ctx.font = `700 42px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(blk.title || "实时工况仿真", padX, y);

        if (blk.subtitle) {
          ctx.fillStyle = palette.textMuted;
          ctx.font = `500 27px "Noto Sans SC", "Bahnschrift", sans-serif`;
          ctx.fillText(blk.subtitle, padX, y + 54);
        }

        // Left telemetry readout columns
        const metrics = blk.metrics || [];
        const mTop = y + 188;
        const colW = 295;
        for (let i = 0; i < metrics.length; i++) {
          const m = metrics[i];
          const mx = padX + i * colW;
          ctx.fillStyle = palette.textMuted;
          ctx.font = `600 28px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
          ctx.textBaseline = "top";
          ctx.fillText(m.label, mx, mTop);

          const valStr = (st.values && st.values[i] !== undefined) ? String(st.values[i]) : "0";
          ctx.font = `700 76px "Bahnschrift", "Consolas", sans-serif`;
          ctx.fillStyle = m.accent ? simAccent : palette.textPrimary;
          ctx.fillText(valStr, mx, mTop + 40);
          const vw = ctx.measureText(valStr).width;
          if (m.unit) {
            ctx.font = `600 34px "Noto Sans SC", "Bahnschrift", sans-serif`;
            ctx.fillStyle = palette.textBody;
            ctx.fillText(m.unit, mx + vw + 10, mTop + 74);
          }
          // Register metric value as a trackable chip anchor if chipId provided!
          if (m.chipId) {
            const fullTxt = `${valStr}${m.unit || ""}`;
            const cw = vw + (m.unit ? ctx.measureText(m.unit).width + 16 : 0) + 26;
            const chH = 82;
            const cx0 = mx - 12;
            const cy0 = mTop + 34;
            chipAnchors.set(m.chipId, {
              u: (cx0 + cw / 2) / CARD_W,
              v: (cy0 + chH / 2) / CARD_H,
              uw: cw / CARD_W,
              vh: chH / CARD_H,
              text: fullTxt,
            });
            const light = clamp(chipLights[m.chipId] ?? 0);
            if (light > 0.01) {
              litChipsQueue.push({
                x: cx0, y: cy0, w: cw, h: chH, text: fullTxt, fs: 52, light, cy: cy0 + chH / 2,
              });
            }
          }
        }

        // Right live projected isometric 3D wireframe hardware rig!
        const rigX = padX + 610;
        const rigY = y + 58;
        const rigW = CARD_W - padX - rigX;
        const rigH = 385;
        drawEmbeddedSimRig(ctx, {
          rig: blk.rig || "pack",
          rigLabel: blk.rigLabel || "POWER",
          fill: st.fill ?? 0.85,
          color: simAccent,
        }, rigX, rigY, rigW, rigH, palette, time);

        // Bottom precision Vernier metric ruler (SOH scale!)
        const rulerY = y + 508;
        const rX0 = padX;
        const rX1 = CARD_W - padX;
        const rW = rX1 - rX0;
        const rMin = blk.min ?? 0;
        const rMax = blk.max ?? 1;
        const rVal = clamp(st.rulerValue ?? 0.85, rMin, rMax);
        const rU = (rVal - rMin) / Math.max(1e-6, rMax - rMin);
        const curX = rX0 + rU * rW;

        ctx.fillStyle = palette.textMuted;
        ctx.font = `500 22px "Noto Sans SC", "Bahnschrift", sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.fillText(blk.rulerLabel || "综合健康系数", rX0, rulerY - 18);

        // Track background + active neon bar
        ctx.fillStyle = "#262b32";
        roundRect(ctx, rX0, rulerY - 3, rW, 6, 3);
        ctx.fill();
        ctx.fillStyle = simAccent;
        roundRect(ctx, rX0, rulerY - 3, Math.max(4, curX - rX0), 6, 3);
        ctx.fill();

        // Fine Vernier sub-ticks (50 divisions)
        for (let k = 0; k <= 50; k++) {
          const tx = rX0 + (k / 50) * rW;
          const isMaj = k % 5 === 0;
          ctx.strokeStyle = isMaj ? "rgba(210,218,226,0.34)" : "rgba(210,218,226,0.12)";
          ctx.lineWidth = isMaj ? 1.5 : 1;
          ctx.beginPath(); ctx.moveTo(tx, rulerY + 6); ctx.lineTo(tx, rulerY + (isMaj ? 18 : 11)); ctx.stroke();
        }

        // Named milestone ticks
        const ticks = blk.ticks || [0, 0.5, 0.8, 0.9, 1.0];
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        for (const tk of ticks) {
          const tu = (tk - rMin) / Math.max(1e-6, rMax - rMin);
          const tx = rX0 + tu * rW;
          const isLocked = st.lockedTick !== undefined && Math.abs(tk - st.lockedTick) < 0.002;
          ctx.strokeStyle = isLocked ? simAccent : "#8c949e";
          ctx.lineWidth = isLocked ? 3 : 2;
          ctx.beginPath(); ctx.moveTo(tx, rulerY - 10); ctx.lineTo(tx, rulerY + 22); ctx.stroke();
          ctx.fillStyle = isLocked ? simAccent : palette.textMuted;
          ctx.font = `${isLocked ? 700 : 500} 21px "Bahnschrift", "Consolas", sans-serif`;
          ctx.fillText(blk.tickFormat ? blk.tickFormat(tk) : String(tk), tx, rulerY + 27);
        }

        // Glowing live Vernier capsule indicator + value readout above
        ctx.save();
        ctx.shadowColor = simAccent;
        ctx.shadowBlur = 16;
        ctx.fillStyle = simAccent;
        roundRect(ctx, curX - 9, rulerY - 14, 18, 28, 6);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        roundRect(ctx, curX - 2.5, rulerY - 8, 5, 16, 2);
        ctx.fill();
        ctx.restore();

        const fmtVal = st.rulerText ?? rVal.toFixed(blk.decimals ?? 3);
        ctx.fillStyle = simAccent;
        ctx.font = `700 28px "Bahnschrift", "Consolas", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(fmtVal, Math.max(rX0 + 48, Math.min(rX1 - 48, curX)), rulerY - 22);

        y += simH;
      }
    }
    ctx.restore(); // end scrollable body clip

    // Subtle right-edge scroll position bar (editorial tactile detail)
    if (scrollY > 1) {
      const sbX = CARD_W - 40;
      const sbH = bodyBottom - bodyTop - 60;
      const thumbY = bodyTop + 30 + clamp(scrollY / 900) * (sbH - 90);
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      roundRect(ctx, sbX, bodyTop + 30, 5, sbH, 2.5);
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.55;
      roundRect(ctx, sbX, thumbY, 5, 90, 2.5);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // ── TRIPTYCH DIM-MASK SPOTLIGHT (keeps chosen chip pills 100% razor-bright!) ──
    if (dimAmount > 0.005) {
      ctx.fillStyle = `rgba(6, 7, 9, ${clamp(dimAmount, 0, 0.90).toFixed(3)})`;
      ctx.fillRect(0, 0, CARD_W, CARD_H);

      for (const lc of litChipsQueue) {
        ctx.save();
        ctx.globalAlpha = lc.light;
        ctx.shadowColor = accent;
        ctx.shadowBlur = 24 * lc.light;
        roundRect(ctx, lc.x - 2, lc.y - 2, lc.w + 4, lc.h + 4, 6);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = palette.accentInk;
        ctx.font = `800 ${lc.fs}px "Bahnschrift", "Noto Sans SC", "Consolas", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(lc.text, lc.x + lc.w / 2, lc.cy);
        ctx.restore();
      }
    }

    ctx.restore(); // end outer card clip

    // Crisp outer rounded wireframe border
    ctx.strokeStyle = lerpHex(palette.cardBorder, accent, clamp(borderBoost) * 0.65);
    ctx.globalAlpha = mix(0.92, 0.56, clamp(dimAmount));
    ctx.lineWidth = 3.5;
    roundRect(ctx, 10, 10, CARD_W - 20, CARD_H - 20, rad);
    ctx.stroke();
    ctx.globalAlpha = 1;

    frontTex.needsUpdate = true;
  }

  /** Returns the exact 3D world position of a tracked chip center or perimeter edge ("center"|"left"|"right"|"top"|"bottom"). */
  function getChipWorldPos(chipId, out = new T.Vector3(), side = "center") {
    const a = chipAnchors.get(chipId);
    if (!a) return null;
    let u = a.u, v = a.v;
    const padU = 0.004, padV = 0.006;
    if (side === "left") u -= a.uw * 0.5 + padU;
    else if (side === "right") u += a.uw * 0.5 + padU;
    else if (side === "top") v -= a.vh * 0.5 + padV;
    else if (side === "bottom") v += a.vh * 0.5 + padV;
    const lx = (u - 0.5) * worldW;
    const ly = (0.5 - v) * worldH;
    out.set(lx, ly, 0.02);
    return group.localToWorld(out);
  }

  draw({ force: true });

  return {
    id: spec.id || "card",
    group,
    worldW,
    worldH,
    canvas,
    draw,
    getChipWorldPos,
    getChipAnchor(id) { return chipAnchors.get(id) || null; },
  };
}
