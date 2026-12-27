/**
 * 19+ high-precision editorial technical vector micro-diagrams rendered at 2x HiDPI
 * inside knowledge cards (Nature / Quanta Magazine / Swiss architectural diagram quality).
 * Also supports declarative `custom` primitives so future AI can draw any novel motif.
 */

export const DIAGRAM_TYPES = Object.freeze([
  "step_ladder",
  "stem_bars",
  "axis_strip",
  "wave_interference",
  "orbit_rings",
  "matrix_grid",
  "funnel_flow",
  "branch_tree",
  "bell_curve",
  "radar_poly",
  "circuit_bus",
  "timeline_ticks",
  "molecular_hex",
  "supply_nodes",
  "balance_beam",
  "phase_portrait",
  "layered_stack",
  "antibody_lock",
  "roast_curve",
]);

function drawCrosshair(ctx, x, y, r, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
  ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
  ctx.stroke();
}

function drawDot(ctx, x, y, r, fill, ringColor = null) {
  if (ringColor) {
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x, y, r + 4.5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function drawMicroDiagram(ctx, type, box, pal, opts = {}) {
  const { x, y, w, h } = box;
  const fg = pal.diagram;
  const muted = pal.diagramMuted;
  const acc = pal.diagramAccent;
  const caption = opts.diagramTag || "";

  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Subtle architectural corner ticks framing the diagram zone
  const tk = 10;
  ctx.strokeStyle = muted;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, tk); ctx.lineTo(0, 0); ctx.lineTo(tk, 0);
  ctx.moveTo(w - tk, h); ctx.lineTo(w, h); ctx.lineTo(w, h - tk);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const px = 18;
  const py = 18;
  const iw = w - px * 2;
  const ih = h - py * 2 - (caption ? 18 : 0);
  const cx = px + iw * 0.5;
  const cy = py + ih * 0.5;

  switch (type) {
    case "step_ladder": {
      // Axes
      ctx.strokeStyle = muted; ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, py + ih); ctx.lineTo(px + iw, py + ih);
      ctx.moveTo(px, py + ih); ctx.lineTo(px, py);
      ctx.stroke();
      // Dashed smooth envelope
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = acc; ctx.globalAlpha = 0.72; ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let i = 0; i <= 24; i++) {
        const u = i / 24;
        const sx = px + u * iw;
        const sy = py + ih - Math.pow(u, 0.78) * ih * 0.88;
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
      ctx.restore();
      // Crisp staircase
      const steps = 6;
      ctx.strokeStyle = fg; ctx.lineWidth = 2.6;
      ctx.beginPath();
      let lastX = px;
      let lastY = py + ih * 0.94;
      ctx.moveTo(lastX, lastY);
      const heights = [0.88, 0.74, 0.61, 0.45, 0.28, 0.14];
      for (let i = 0; i < steps; i++) {
        const nx = px + ((i + 1) / steps) * iw * 0.95;
        const ny = py + ih * heights[i];
        ctx.lineTo(nx, lastY);
        ctx.lineTo(nx, ny);
        lastX = nx; lastY = ny;
      }
      ctx.stroke();
      drawDot(ctx, lastX, lastY, 4.2, acc, acc);
      break;
    }

    case "stem_bars": {
      const base = py + ih * 0.84;
      ctx.strokeStyle = muted; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(px, base); ctx.lineTo(px + iw, base); ctx.stroke();
      const vals = [0.28, 0.56, 0.42, 0.86, 0.34, 0.72, 0.94, 0.48, 0.64, 0.38, 0.80];
      const hotIdx = new Set([3, 6, 10]);
      for (let i = 0; i < vals.length; i++) {
        const bx = px + (i + 0.5) * (iw / vals.length);
        const top = base - vals[i] * ih * 0.74;
        ctx.strokeStyle = hotIdx.has(i) ? acc : fg;
        ctx.lineWidth = hotIdx.has(i) ? 3.2 : 2.1;
        ctx.beginPath(); ctx.moveTo(bx, base); ctx.lineTo(bx, top); ctx.stroke();
        drawDot(ctx, bx, top, hotIdx.has(i) ? 4 : 2.6, hotIdx.has(i) ? acc : fg);
        if (i % 2 === 0) {
          ctx.strokeStyle = muted; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(bx, base + 3); ctx.lineTo(bx, base + 8); ctx.stroke();
        }
      }
      break;
    }

    case "axis_strip": {
      // Hatched central strip
      const sw = iw * 0.38;
      const sx = cx - sw * 0.5;
      ctx.save();
      ctx.beginPath(); ctx.rect(sx, py + 6, sw, ih - 12); ctx.clip();
      ctx.fillStyle = acc; ctx.globalAlpha = 0.14;
      ctx.fillRect(sx, py + 6, sw, ih - 12);
      ctx.strokeStyle = acc; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.3;
      for (let k = -ih; k < sw + ih; k += 8) {
        ctx.beginPath(); ctx.moveTo(sx + k, py + 6); ctx.lineTo(sx + k - ih, py + ih); ctx.stroke();
      }
      ctx.restore();
      ctx.strokeStyle = fg; ctx.lineWidth = 1.8;
      ctx.strokeRect(sx, py + 6, sw, ih - 12);
      // Cross axes
      ctx.strokeStyle = muted; ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, cy); ctx.lineTo(px + iw, cy);
      ctx.stroke();
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = fg; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, py); ctx.lineTo(cx, py + ih); ctx.stroke();
      ctx.restore();
      for (const f of [0.22, 0.38, 0.62, 0.78]) {
        drawDot(ctx, cx, py + ih * f, 3.6, acc, f === 0.38 ? fg : null);
      }
      break;
    }

    case "wave_interference": {
      ctx.strokeStyle = muted; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(px, cy); ctx.lineTo(px + iw, cy); ctx.stroke();
      // Secondary faint wave
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = muted; ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) {
        const u = i / 60;
        const wx = px + u * iw;
        const wy = cy - Math.sin(u * Math.PI * 3 + 0.7) * ih * 0.26;
        if (i === 0) ctx.moveTo(wx, wy); else ctx.lineTo(wx, wy);
      }
      ctx.stroke();
      ctx.restore();
      // Primary crisp harmonic wave
      ctx.strokeStyle = fg; ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (let i = 0; i <= 80; i++) {
        const u = i / 80;
        const wx = px + u * iw;
        const env = 0.55 + 0.45 * Math.sin(u * Math.PI);
        const wy = cy - (Math.sin(u * Math.PI * 4) * 0.7 + Math.sin(u * Math.PI * 8) * 0.25) * env * ih * 0.42;
        if (i === 0) ctx.moveTo(wx, wy); else ctx.lineTo(wx, wy);
      }
      ctx.stroke();
      for (const u of [0.25, 0.5, 0.75]) drawDot(ctx, px + u * iw, cy, 3.8, acc, acc);
      break;
    }

    case "orbit_rings": {
      const rx = iw * 0.45;
      const ry = ih * 0.24;
      for (const [ang, dash, col] of [[-0.38, [], fg], [0.42, [4, 4], muted], [0.04, [], acc]]) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        ctx.setLineDash(dash);
        ctx.strokeStyle = col;
        ctx.lineWidth = col === acc ? 2.2 : 1.7;
        ctx.globalAlpha = col === muted ? 0.75 : 0.95;
        ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      drawDot(ctx, cx, cy, 6.2, fg, acc);
      drawDot(ctx, cx + rx * 0.78, cy - ry * 0.62, 4.0, acc);
      drawDot(ctx, cx - rx * 0.68, cy + ry * 0.46, 3.2, fg);
      break;
    }

    case "matrix_grid": {
      const cols = 7, rows = 5;
      const cw = iw / cols, ch = ih / rows;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const rx = px + c * cw + 3;
          const ry = py + r * ch + 3;
          const inHot = r >= 1 && r <= 3 && c >= 2 && c <= 4;
          ctx.strokeStyle = inHot ? acc : muted;
          ctx.lineWidth = inHot ? 1.8 : 1.1;
          ctx.strokeRect(rx, ry, cw - 6, ch - 6);
          if (inHot) {
            ctx.fillStyle = acc;
            ctx.globalAlpha = (r === 2 && c === 3) ? 0.75 : 0.22;
            ctx.fillRect(rx + 2, ry + 2, cw - 10, ch - 10);
            ctx.globalAlpha = 1;
          } else if ((r + c) % 3 === 0) {
            drawDot(ctx, rx + (cw - 6) * 0.5, ry + (ch - 6) * 0.5, 2.0, fg);
          }
        }
      }
      break;
    }

    case "funnel_flow": {
      const stages = [0.92, 0.64, 0.40, 0.22];
      for (let i = 0; i < stages.length - 1; i++) {
        const x0 = px + (i / (stages.length - 1)) * iw;
        const x1 = px + ((i + 1) / (stages.length - 1)) * iw;
        const h0 = ih * stages[i] * 0.5;
        const h1 = ih * stages[i + 1] * 0.5;
        ctx.strokeStyle = i === stages.length - 2 ? acc : fg;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(x0, cy - h0); ctx.lineTo(x1, cy - h1);
        ctx.moveTo(x0, cy + h0); ctx.lineTo(x1, cy + h1);
        ctx.stroke();
        ctx.strokeStyle = muted; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(x0, cy - h0); ctx.lineTo(x0, cy + h0); ctx.stroke();
      }
      // Streamlines inside
      for (const s of [-0.55, 0, 0.55]) {
        ctx.strokeStyle = s === 0 ? acc : muted;
        ctx.lineWidth = s === 0 ? 2.2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(px, cy + s * ih * 0.4);
        ctx.lineTo(px + iw * 0.96, cy + s * ih * 0.08);
        ctx.stroke();
      }
      drawDot(ctx, px + iw * 0.96, cy, 4.5, acc, acc);
      break;
    }

    case "branch_tree": {
      const n0 = [px + iw * 0.08, cy];
      const n1 = [px + iw * 0.42, cy - ih * 0.28];
      const n2 = [px + iw * 0.42, cy + ih * 0.28];
      const leaves = [
        [px + iw * 0.88, cy - ih * 0.40, n1, false],
        [px + iw * 0.88, cy - ih * 0.14, n1, true],
        [px + iw * 0.88, cy + ih * 0.14, n2, false],
        [px + iw * 0.88, cy + ih * 0.40, n2, false],
      ];
      const edge = (a, b, hot) => {
        ctx.strokeStyle = hot ? acc : muted;
        ctx.lineWidth = hot ? 2.8 : 1.7;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.bezierCurveTo((a[0] + b[0]) * 0.5, a[1], (a[0] + b[0]) * 0.5, b[1], b[0], b[1]);
        ctx.stroke();
      };
      edge(n0, n1, true); edge(n0, n2, false);
      for (const [lx, ly, parent, hot] of leaves) {
        edge(parent, [lx, ly], hot);
        drawDot(ctx, lx, ly, hot ? 4.4 : 3.0, hot ? acc : fg, hot ? acc : null);
      }
      drawDot(ctx, n0[0], n0[1], 4.2, fg);
      drawDot(ctx, n1[0], n1[1], 4.0, acc);
      drawDot(ctx, n2[0], n2[1], 3.2, muted);
      break;
    }

    case "bell_curve": {
      const base = py + ih * 0.86;
      const g = u => Math.exp(-Math.pow((u - 0.5) / 0.18, 2));
      // Fill central sigma zone
      ctx.fillStyle = acc; ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.moveTo(px + iw * 0.34, base);
      for (let i = 0; i <= 30; i++) {
        const u = 0.34 + (i / 30) * 0.32;
        ctx.lineTo(px + u * iw, base - g(u) * ih * 0.74);
      }
      ctx.lineTo(px + iw * 0.66, base); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      // Baseline + curve
      ctx.strokeStyle = muted; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(px, base); ctx.lineTo(px + iw, base); ctx.stroke();
      ctx.strokeStyle = fg; ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const u = i / 64;
        const bx = px + u * iw;
        const by = base - g(u) * ih * 0.74;
        if (i === 0) ctx.moveTo(bx, by); else ctx.lineTo(bx, by);
      }
      ctx.stroke();
      ctx.save(); ctx.setLineDash([3, 4]);
      ctx.strokeStyle = acc; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(cx, base); ctx.lineTo(cx, base - ih * 0.74); ctx.stroke();
      ctx.restore();
      drawDot(ctx, cx, base - ih * 0.74, 4.0, acc, acc);
      break;
    }

    case "radar_poly": {
      const rMax = Math.min(iw, ih) * 0.45;
      const sides = 6;
      for (const sc of [0.38, 0.70, 1.0]) {
        ctx.strokeStyle = muted; ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i <= sides; i++) {
          const a = (i / sides) * Math.PI * 2 - Math.PI / 2;
          const rx = cx + Math.cos(a) * rMax * sc;
          const ry = cy + Math.sin(a) * rMax * sc;
          if (i === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
        }
        ctx.stroke();
      }
      const vals = [0.88, 0.62, 0.94, 0.46, 0.76, 0.68];
      ctx.beginPath();
      for (let i = 0; i <= sides; i++) {
        const k = i % sides;
        const a = (k / sides) * Math.PI * 2 - Math.PI / 2;
        const rx = cx + Math.cos(a) * rMax * vals[k];
        const ry = cy + Math.sin(a) * rMax * vals[k];
        if (i === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
      }
      ctx.fillStyle = acc; ctx.globalAlpha = 0.24; ctx.fill();
      ctx.globalAlpha = 1; ctx.strokeStyle = acc; ctx.lineWidth = 2.4; ctx.stroke();
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2 - Math.PI / 2;
        drawDot(ctx, cx + Math.cos(a) * rMax * vals[k], cy + Math.sin(a) * rMax * vals[k], 3.2, fg);
      }
      break;
    }

    case "circuit_bus": {
      const lanes = [0.18, 0.40, 0.62, 0.84];
      for (let i = 0; i < lanes.length; i++) {
        const ly = py + ih * lanes[i];
        const hot = i === 1 || i === 2;
        ctx.strokeStyle = hot ? (i === 1 ? acc : fg) : muted;
        ctx.lineWidth = hot ? 2.4 : 1.5;
        ctx.beginPath();
        ctx.moveTo(px, ly);
        if (i === 1) {
          ctx.lineTo(px + iw * 0.36, ly);
          ctx.lineTo(px + iw * 0.48, py + ih * lanes[2]);
          ctx.lineTo(px + iw, py + ih * lanes[2]);
        } else if (i === 2) {
          ctx.lineTo(px + iw * 0.28, ly);
          ctx.lineTo(px + iw * 0.38, py + ih * lanes[0]);
          ctx.lineTo(px + iw * 0.74, py + ih * lanes[0]);
          ctx.lineTo(px + iw * 0.84, ly);
          ctx.lineTo(px + iw, ly);
        } else {
          ctx.lineTo(px + iw, ly);
        }
        ctx.stroke();
        drawDot(ctx, px + iw * (0.2 + i * 0.22), ly, 3.6, hot ? acc : fg, i === 1 ? acc : null);
      }
      ctx.strokeStyle = fg; ctx.lineWidth = 1.8;
      ctx.strokeRect(cx - 18, cy - 18, 36, 36);
      ctx.fillStyle = pal.cardBg; ctx.fillRect(cx - 16, cy - 16, 32, 32);
      drawCrosshair(ctx, cx, cy, 8, acc);
      break;
    }

    case "timeline_ticks": {
      ctx.strokeStyle = fg; ctx.lineWidth = 2.0;
      ctx.beginPath(); ctx.moveTo(px, cy); ctx.lineTo(px + iw, cy); ctx.stroke();
      for (let i = 0; i <= 20; i++) {
        const tx = px + (i / 20) * iw;
        const major = i % 5 === 0;
        ctx.strokeStyle = major ? fg : muted;
        ctx.lineWidth = major ? 2.0 : 1.2;
        const len = major ? 16 : 7;
        ctx.beginPath(); ctx.moveTo(tx, cy - len); ctx.lineTo(tx, cy + len); ctx.stroke();
      }
      for (const [u, up] of [[0.25, -26], [0.55, 26], [0.80, -30]]) {
        const tx = px + u * iw;
        ctx.strokeStyle = acc; ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.moveTo(tx, cy); ctx.lineTo(tx, cy + up); ctx.stroke();
        drawDot(ctx, tx, cy + up, 4.2, acc, u === 0.80 ? acc : null);
      }
      break;
    }

    case "molecular_hex": {
      const r = Math.min(iw, ih) * 0.24;
      const centers = [
        [cx - r * 0.92, cy],
        [cx + r * 0.92, cy],
        [cx, cy - r * 1.42],
      ];
      for (let ci = 0; ci < centers.length; ci++) {
        const [hx, hy] = centers[ci];
        ctx.strokeStyle = ci === 2 ? acc : fg;
        ctx.lineWidth = ci === 2 ? 2.4 : 1.9;
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) {
          const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
          const vx = hx + Math.cos(a) * r;
          const vy = hy + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
        }
        ctx.stroke();
      }
      drawDot(ctx, cx, cy - r * 1.42, 4.6, acc, acc);
      drawDot(ctx, cx - r * 0.92, cy, 3.0, fg);
      drawDot(ctx, cx + r * 0.92, cy, 3.0, fg);
      break;
    }

    case "supply_nodes": {
      const pts = [
        [px + iw * 0.08, cy - ih * 0.28],
        [px + iw * 0.08, cy + ih * 0.28],
        [px + iw * 0.48, cy],
        [px + iw * 0.88, cy - ih * 0.30],
        [px + iw * 0.88, cy],
        [px + iw * 0.88, cy + ih * 0.30],
      ];
      const links = [[0,2,true],[1,2,false],[2,3,false],[2,4,true],[2,5,false]];
      for (const [a, b, hot] of links) {
        ctx.strokeStyle = hot ? acc : muted;
        ctx.lineWidth = hot ? 2.6 : 1.6;
        ctx.beginPath(); ctx.moveTo(pts[a][0], pts[a][1]); ctx.lineTo(pts[b][0], pts[b][1]); ctx.stroke();
      }
      pts.forEach(([nx, ny], idx) => {
        drawDot(ctx, nx, ny, idx === 2 ? 6.4 : 3.6, idx === 2 ? acc : fg, idx === 2 ? acc : null);
      });
      break;
    }

    case "balance_beam": {
      const base = py + ih * 0.84;
      ctx.strokeStyle = muted; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - 16, base); ctx.lineTo(cx, cy + 8); ctx.lineTo(cx + 16, base); ctx.closePath();
      ctx.stroke();
      ctx.save();
      ctx.translate(cx, cy + 8);
      ctx.rotate(-0.14);
      ctx.strokeStyle = fg; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(-iw * 0.42, 0); ctx.lineTo(iw * 0.42, 0); ctx.stroke();
      ctx.strokeStyle = acc; ctx.lineWidth = 2.0;
      ctx.strokeRect(-iw * 0.38, -22, 24, 18);
      ctx.fillStyle = acc; ctx.globalAlpha = 0.28; ctx.fillRect(-iw * 0.38, -22, 24, 18);
      ctx.globalAlpha = 1;
      drawDot(ctx, iw * 0.32, -12, 8, fg);
      ctx.restore();
      drawDot(ctx, cx, cy + 8, 4.0, acc);
      break;
    }

    case "phase_portrait": {
      ctx.strokeStyle = muted; ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(px, cy); ctx.lineTo(px + iw, cy);
      ctx.moveTo(cx, py); ctx.lineTo(cx, py + ih);
      ctx.stroke();
      ctx.strokeStyle = fg; ctx.lineWidth = 2.2;
      ctx.beginPath();
      for (let i = 0; i <= 110; i++) {
        const u = i / 110;
        const a = u * Math.PI * 5.2;
        const r = Math.min(iw, ih) * 0.46 * (1 - u * 0.86);
        const sx = cx + Math.cos(a) * r;
        const sy = cy + Math.sin(a) * r * 0.78;
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
      drawDot(ctx, cx, cy, 4.4, acc, acc);
      break;
    }

    case "layered_stack": {
      const layers = 4;
      const rw = iw * 0.70, rh = ih * 0.22;
      for (let i = layers - 1; i >= 0; i--) {
        const ly = py + ih * (0.24 + i * 0.19);
        const hot = i === 1;
        ctx.beginPath();
        ctx.moveTo(cx, ly - rh * 0.5);
        ctx.lineTo(cx + rw * 0.5, ly);
        ctx.lineTo(cx, ly + rh * 0.5);
        ctx.lineTo(cx - rw * 0.5, ly);
        ctx.closePath();
        ctx.fillStyle = hot ? acc : pal.cardBg;
        ctx.globalAlpha = hot ? 0.28 : 0.88;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = hot ? acc : fg;
        ctx.lineWidth = hot ? 2.4 : 1.6;
        ctx.stroke();
      }
      ctx.save(); ctx.setLineDash([3, 3]);
      ctx.strokeStyle = acc; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(cx, py + 4); ctx.lineTo(cx, py + ih - 4); ctx.stroke();
      ctx.restore();
      break;
    }

    case "antibody_lock": {
      // Y-shaped precision receptor docking a geometric antigen diamond
      ctx.strokeStyle = fg; ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(cx, py + ih * 0.90);
      ctx.lineTo(cx, cy + 6);
      ctx.lineTo(cx - iw * 0.26, py + ih * 0.28);
      ctx.moveTo(cx, cy + 6);
      ctx.lineTo(cx + iw * 0.26, py + ih * 0.28);
      ctx.stroke();
      // Parallel arms (Fab light chains)
      ctx.strokeStyle = muted; ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(cx - iw * 0.14, cy + 2); ctx.lineTo(cx - iw * 0.34, py + ih * 0.36);
      ctx.moveTo(cx + iw * 0.14, cy + 2); ctx.lineTo(cx + iw * 0.34, py + ih * 0.36);
      ctx.stroke();
      // Target diamond locked between arms
      ctx.strokeStyle = acc; ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(cx, py + ih * 0.08);
      ctx.lineTo(cx + 18, py + ih * 0.26);
      ctx.lineTo(cx, py + ih * 0.44);
      ctx.lineTo(cx - 18, py + ih * 0.26);
      ctx.closePath();
      ctx.fillStyle = acc; ctx.globalAlpha = 0.25; ctx.fill();
      ctx.globalAlpha = 1; ctx.stroke();
      drawDot(ctx, cx, py + ih * 0.26, 3.6, acc);
      break;
    }

    case "roast_curve": {
      const base = py + ih * 0.88;
      ctx.strokeStyle = muted; ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(px, base); ctx.lineTo(px + iw, base);
      ctx.moveTo(px, base); ctx.lineTo(px, py);
      ctx.stroke();
      // Secondary RoR declining curve
      ctx.save(); ctx.setLineDash([4, 4]);
      ctx.strokeStyle = muted; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(px, py + ih * 0.28);
      ctx.bezierCurveTo(px + iw * 0.35, py + ih * 0.24, px + iw * 0.65, py + ih * 0.56, px + iw, py + ih * 0.76);
      ctx.stroke(); ctx.restore();
      // Primary thermal bean-temp S-curve (turning point dip -> climb)
      ctx.strokeStyle = fg; ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(px, py + ih * 0.62);
      ctx.bezierCurveTo(px + iw * 0.16, py + ih * 0.90, px + iw * 0.50, py + ih * 0.55, px + iw, py + ih * 0.12);
      ctx.stroke();
      // Sweet-spot inflection bracket
      const sx = px + iw * 0.68, sy = py + ih * 0.34;
      drawDot(ctx, sx, sy, 4.4, acc, acc);
      ctx.strokeStyle = acc; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(sx, sy + 8); ctx.lineTo(sx, base); ctx.stroke();
      break;
    }

    case "custom": {
      const prims = opts.customPrimitives || [];
      for (const p of prims) {
        ctx.strokeStyle = p.accent ? acc : (p.muted ? muted : fg);
        ctx.fillStyle = p.accent ? acc : fg;
        ctx.lineWidth = p.width || 2.0;
        if (p.kind === "line") {
          ctx.beginPath();
          ctx.moveTo(px + p.x1 * iw, py + p.y1 * ih);
          ctx.lineTo(px + p.x2 * iw, py + p.y2 * ih);
          ctx.stroke();
        } else if (p.kind === "rect") {
          if (p.fill) { ctx.globalAlpha = p.alpha ?? 0.22; ctx.fillRect(px + p.x * iw, py + p.y * ih, p.w * iw, p.h * ih); ctx.globalAlpha = 1; }
          ctx.strokeRect(px + p.x * iw, py + p.y * ih, p.w * iw, p.h * ih);
        } else if (p.kind === "circle") {
          ctx.beginPath();
          ctx.arc(px + p.x * iw, py + p.y * ih, p.r * Math.min(iw, ih), 0, Math.PI * 2);
          if (p.fill) { ctx.globalAlpha = p.alpha ?? 1; ctx.fill(); ctx.globalAlpha = 1; }
          else ctx.stroke();
        }
      }
      break;
    }

    default:
      drawMicroDiagram(ctx, "step_ladder", box, pal, opts);
      ctx.restore();
      return;
  }

  if (caption) {
    ctx.fillStyle = muted;
    ctx.font = '500 18px "Consolas", "Bahnschrift", "Noto Sans SC", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(caption, w * 0.5, h - 2);
  }
  ctx.restore();
}
