/**
 * Skill 1 Pure-Surface Background Engines (STRICTLY ZERO GRADIENTS — Hard Rule Compliant!)
 * Modes:
 *   1. kinetic_marquee — Deep solid charcoal + alternating Solid Bold & Hollow Stroke scrolling topic words
 *   2. tactile_paper   — Matte warm studio paper + subtle procedural micro-fiber & drafting margin marks
 *   3. clean_workflow  — Crisp light engineering studio + subtle architectural dot grid
 *   4. live_transparent — Transparent stage for live-action fullscreen speaker compositing
 */

export function drawBackground(ctx, maskCtx, mode, pal, W, H, t, opts = {}) {
  const u = Math.min(W, H) / 1080;

  if (mode === "live_transparent") {
    // Keep alpha = 0 in vfx_pack mode; in preview mode draw clean studio charcoal frame
    if (!opts.vfxPack) {
      ctx.fillStyle = "#16181D";
      ctx.fillRect(0, 0, W, H);
    }
    return;
  }

  // Base pure solid fill (ZERO linear/radial/conic gradients!)
  ctx.fillStyle = opts.bgOverride || pal.bgSolid;
  ctx.fillRect(0, 0, W, H);

  if (maskCtx) {
    // Full solid background occupies opaque stage (R=255, G=0 behind, B=0 no bloom)
    maskCtx.fillStyle = "rgb(255, 0, 0)";
    maskCtx.fillRect(0, 0, W, H);
  }

  if (mode === "kinetic_marquee") {
    const words = Array.isArray(opts.marqueeWords) && opts.marqueeWords.length
      ? opts.marqueeWords
      : ["SYSTEM", "CRAFT"];
    const solidWord = String(words[0] || "SYSTEM").toUpperCase();
    const hollowWord = String(words[1] || words[0] || "CRAFT").toUpperCase();
    const isPort = H > W;
    const fontSize = Math.round((isPort ? 116 : 132) * u);
    const rowH = Math.round(fontSize * 1.12);
    const rows = Math.ceil(H / rowH) + 2;
    const speed = Number(opts.marqueeSpeed ?? 44) * u;

    ctx.save();
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (let r = 0; r < rows; r++) {
      const y = (r - 0.3) * rowH + rowH * 0.5;
      const dir = r % 2 === 0 ? -1 : 1;
      const shift = (t * speed * (r % 2 === 0 ? 1.0 : 0.78) * dir);
      ctx.font = `900 ${fontSize}px "Geom", "NanoHeavy", "NotoSansSC", sans-serif`;
      const unitA = solidWord + "   ";
      const unitB = hollowWord + "   ";
      const wA = ctx.measureText(unitA).width;
      const wB = ctx.measureText(unitB).width;
      const pairW = Math.max(240 * u, wA + wB);
      let x = ((shift % pairW) - pairW) + ((r % 3) * -pairW * 0.28);
      while (x < W + pairW) {
        // Pair: Solid Bold word + Hollow Outlined Stroke word (exact Video-1 signature!)
        const startHollow = r % 2 === 1;
        if (!startHollow) {
          ctx.fillStyle = pal.marqueeSolid || "#23252C";
          ctx.fillText(solidWord, x, y);
          ctx.lineWidth = Math.max(1.5, 2.2 * u);
          ctx.strokeStyle = pal.marqueeStroke || "rgba(255,255,255,0.10)";
          ctx.strokeText(hollowWord, x + wA, y);
        } else {
          ctx.lineWidth = Math.max(1.5, 2.2 * u);
          ctx.strokeStyle = pal.marqueeStroke || "rgba(255,255,255,0.10)";
          ctx.strokeText(hollowWord, x, y);
          ctx.fillStyle = pal.marqueeSolid || "#23252C";
          ctx.fillText(solidWord, x + wB, y);
        }
        x += pairW;
      }
    }
    ctx.restore();
    return;
  }

  if (mode === "tactile_paper") {
    // Pure matte warm paper + subtle geometric dot grid & deterministic paper speckles (zero gradient!)
    ctx.save();
    const step = Math.round(44 * u);
    ctx.fillStyle = "rgba(24,24,26,0.06)";
    for (let y = step; y < H; y += step) {
      for (let x = step; x < W; x += step) {
        ctx.fillRect(x, y, Math.max(1.5, 1.8 * u), Math.max(1.5, 1.8 * u));
      }
    }
    // Subtle top/bottom drafting desk margin rules
    ctx.strokeStyle = "rgba(24,24,26,0.07)";
    ctx.lineWidth = 1;
    const m = Math.round(32 * u);
    ctx.strokeRect(m, m, W - m * 2, H - m * 2);
    // Deterministic fine paper fiber flecks
    ctx.fillStyle = "rgba(110,102,86,0.08)";
    for (let i = 0; i < 95; i++) {
      const rx = ((i * 7919 + 101) % 997) / 997 * W;
      const ry = ((i * 6131 + 317) % 991) / 991 * H;
      ctx.fillRect(rx, ry, 2 * u, 1.2 * u);
    }
    ctx.restore();
    return;
  }

  if (mode === "clean_workflow") {
    ctx.save();
    const step = Math.round(36 * u);
    ctx.fillStyle = "rgba(24,26,31,0.08)";
    for (let y = step; y < H; y += step) {
      for (let x = step; x < W; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.15 * u, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    return;
  }

  if (mode === "editorial_blueprint" || mode === "editorial_obsidian") {
    const isDark = mode === "editorial_obsidian";
    ctx.save();
    // Subtle precision architectural blueprint grid (ZERO gradients!)
    const gridStep = Math.round(56 * u);
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.032)" : "rgba(22,23,26,0.032)";
    ctx.lineWidth = 1;
    for (let x = gridStep; x < W; x += gridStep) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = gridStep; y < H; y += gridStep) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }

    // Signature Editorial Top Hairline Chrome (`FIG. 0X // SUBTITLE`)
    const padX = Math.round(W * (H > W ? 0.055 : 0.042));
    const headY = Math.round(36 * u);
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.12)" : "rgba(22,23,26,0.12)";
    ctx.lineWidth = 1.2 * u;
    ctx.beginPath();
    ctx.moveTo(padX, headY + 18 * u);
    ctx.lineTo(W - padX, headY + 18 * u);
    ctx.stroke();

    ctx.fillStyle = isDark ? "rgba(242,241,236,0.52)" : "rgba(22,23,26,0.50)";
    ctx.font = `600 ${Math.round(13 * u)}px "Geom", "NotoSansSC", sans-serif`;
    ctx.textBaseline = "middle";
    if (opts.sectionTag) {
      ctx.textAlign = "left";
      ctx.fillText(String(opts.sectionTag).toUpperCase(), padX, headY);
    }
    if (opts.figTag) {
      ctx.textAlign = "right";
      ctx.fillText(String(opts.figTag).toUpperCase(), W - padX, headY);
    }
    ctx.restore();
  }
}
