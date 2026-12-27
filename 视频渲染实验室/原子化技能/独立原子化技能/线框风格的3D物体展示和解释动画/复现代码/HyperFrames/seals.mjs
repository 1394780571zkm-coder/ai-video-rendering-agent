/**
 * seals.mjs — 16 brand-neutral procedural geometric engineering seals/badges.
 * HARD RULE: Zero external commercial logos or trademarks (e.g. GM/Ford/Chrysler/Apple).
 * Used for sequential face-stamped emblems on 3D archive boxes & specification headers.
 */

export const SEAL_NAMES = [
  "hex_core",
  "turbine",
  "orbit",
  "radar",
  "gear",
  "prism",
  "wave",
  "shield",
  "triad",
  "compass",
  "node",
  "chevron",
  "aperture",
  "helix",
  "frame",
  "grid_cross",
];

/**
 * Draw a crisp geometric stamp emblem centered at (cx, cy) inside radius r.
 * Supports optional short label text underneath or monochrome ink tinting.
 */
export function drawSeal(ctx, kind, cx, cy, r, opts = {}) {
  const {
    fg = "#1d160f",
    bg = null,
    accent = "#07fb8e",
    label = "",
    badgeStyle = "ring", // "ring" | "plate" | "solid"
    lineWidth = Math.max(1.6, r * 0.11),
  } = opts;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (badgeStyle === "plate") {
    const pad = r * 1.12;
    ctx.fillStyle = bg || fg;
    roundRect(ctx, -pad, -pad, pad * 2, pad * 2, r * 0.24);
    ctx.fill();
    ctx.strokeStyle = bg ? fg : accent;
    ctx.lineWidth = lineWidth * 0.7;
    ctx.stroke();
  } else if (badgeStyle === "solid") {
    ctx.fillStyle = bg || fg;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.05, 0, Math.PI * 2);
    ctx.fill();
  } else {
    if (bg) {
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = fg;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  const ink = badgeStyle === "plate" || badgeStyle === "solid" ? (bg ? fg : "#f4f1ea") : fg;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = lineWidth;

  const s = r * 0.62;
  switch (kind) {
    case "hex_core": {
      poly(ctx, 6, s, -Math.PI / 6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.34, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "turbine": {
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * s * 0.2, Math.sin(a) * s * 0.2);
        ctx.quadraticCurveTo(
          Math.cos(a + 0.55) * s * 0.72,
          Math.sin(a + 0.55) * s * 0.72,
          Math.cos(a + 0.25) * s * 0.98,
          Math.sin(a + 0.25) * s * 0.98
        );
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "orbit": {
      ctx.save();
      ctx.rotate(-0.45);
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 1.02, s * 0.44, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.rotate(0.9);
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 1.02, s * 0.44, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.22, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "radar": {
      for (const k of [0.38, 0.72, 1.0]) {
        ctx.beginPath();
        ctx.arc(0, 0, s * k, -Math.PI * 0.85, Math.PI * 0.15);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(s * 0.82, -s * 0.52);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.16, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "gear": {
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * s * 0.56, Math.sin(a) * s * 0.56);
        ctx.lineTo(Math.cos(a) * s * 0.98, Math.sin(a) * s * 0.98);
        ctx.stroke();
      }
      break;
    }
    case "prism": {
      poly(ctx, 3, s * 0.98, -Math.PI / 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.96);
      ctx.lineTo(0, s * 0.48);
      ctx.moveTo(-s * 0.83, s * 0.48);
      ctx.lineTo(0, 0);
      ctx.lineTo(s * 0.83, s * 0.48);
      ctx.stroke();
      break;
    }
    case "wave": {
      for (let i = -2; i <= 2; i++) {
        const h = s * (1.0 - Math.abs(i) * 0.26);
        ctx.beginPath();
        ctx.moveTo(i * s * 0.36, -h * 0.65);
        ctx.lineTo(i * s * 0.36, h * 0.65);
        ctx.stroke();
      }
      break;
    }
    case "shield": {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.95);
      ctx.lineTo(s * 0.82, -s * 0.55);
      ctx.lineTo(s * 0.68, s * 0.35);
      ctx.lineTo(0, s * 0.98);
      ctx.lineTo(-s * 0.68, s * 0.35);
      ctx.lineTo(-s * 0.82, -s * 0.55);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.34, 0.05 * s);
      ctx.lineTo(-s * 0.06, s * 0.36);
      ctx.lineTo(s * 0.38, -s * 0.25);
      ctx.stroke();
      break;
    }
    case "triad": {
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
        const px = Math.cos(a) * s * 0.58;
        const py = Math.sin(a) * s * 0.58;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, s * 0.24, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case "compass": {
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s * 0.28, 0);
      ctx.lineTo(0, s);
      ctx.lineTo(-s * 0.28, 0);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.82, 0);
      ctx.lineTo(s * 0.82, 0);
      ctx.stroke();
      break;
    }
    case "node": {
      ctx.strokeRect(-s * 0.45, -s * 0.45, s * 0.9, s * 0.9);
      for (const d of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(d * s * 0.45, -s * 0.2);
        ctx.lineTo(d * s * 0.95, -s * 0.2);
        ctx.moveTo(d * s * 0.45, s * 0.2);
        ctx.lineTo(d * s * 0.95, s * 0.2);
        ctx.moveTo(-s * 0.2, d * s * 0.45);
        ctx.lineTo(-s * 0.2, d * s * 0.95);
        ctx.moveTo(s * 0.2, d * s * 0.45);
        ctx.lineTo(s * 0.2, d * s * 0.95);
        ctx.stroke();
      }
      break;
    }
    case "chevron": {
      for (const oy of [-s * 0.36, 0.06 * s, s * 0.48]) {
        ctx.beginPath();
        ctx.moveTo(-s * 0.72, oy + s * 0.22);
        ctx.lineTo(0, oy - s * 0.24);
        ctx.lineTo(s * 0.72, oy + s * 0.22);
        ctx.stroke();
      }
      break;
    }
    case "aperture": {
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.92, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const a2 = a + 1.05;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * s * 0.38, Math.sin(a) * s * 0.38);
        ctx.lineTo(Math.cos(a2) * s * 0.9, Math.sin(a2) * s * 0.9);
        ctx.stroke();
      }
      break;
    }
    case "helix": {
      ctx.beginPath();
      for (let i = -8; i <= 8; i++) {
        const y = (i / 8) * s * 0.85;
        const x = Math.sin((i / 8) * Math.PI) * s * 0.55;
        i === -8 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.beginPath();
      for (let i = -8; i <= 8; i++) {
        const y = (i / 8) * s * 0.85;
        const x = -Math.sin((i / 8) * Math.PI) * s * 0.55;
        i === -8 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
      break;
    }
    case "frame": {
      const a = s * 0.82, b = s * 0.35;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sx * a, sy * (a - b));
          ctx.lineTo(sx * a, sy * a);
          ctx.lineTo(sx * (a - b), sy * a);
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.25, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    default: {
      ctx.beginPath();
      ctx.moveTo(-s * 0.85, 0);
      ctx.lineTo(s * 0.85, 0);
      ctx.moveTo(0, -s * 0.85);
      ctx.lineTo(0, s * 0.85);
      ctx.stroke();
      ctx.strokeRect(-s * 0.5, -s * 0.5, s, s);
      break;
    }
  }

  if (label) {
    ctx.fillStyle = fg;
    ctx.font = `700 ${Math.round(r * 0.52)}px "Bahnschrift", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(label, 0, r * 1.26);
  }
  ctx.restore();
}

function poly(ctx, sides, r, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i * Math.PI * 2) / sides;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
