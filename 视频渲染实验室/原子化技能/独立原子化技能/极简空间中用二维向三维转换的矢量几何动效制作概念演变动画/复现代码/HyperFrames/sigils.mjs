/**
 * sigils.mjs — 12 Neutral Editorial Vector Status Badges (ZERO copyrighted emojis / ZERO brand IP).
 * Mounted onto a true 3D orbiting dark-ink speech-bubble medallion that foreshortens cleanly during 360° orbits.
 */
import * as THREE from "./assets/vendor/three/three.module.min.js";

export const SIGIL_TYPES = [
  "confused_spiral",
  "check_ok",
  "score_100",
  "bolt_active",
  "lock_secure",
  "alert_tri",
  "sync_loop",
  "target_hit",
  "trend_up",
  "star_peak",
  "link_node",
  "pause_hold",
];

function drawSigilCanvas(type, palette) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const r = 98;

  // Speech bubble silhouette (circle + bottom-left crisp tail)
  ctx.save();
  ctx.fillStyle = palette.badgeBg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  // Tail pointing bottom-left toward core entity
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.72, cy + r * 0.42);
  ctx.lineTo(cx - r * 0.96, cy + r * 0.92);
  ctx.lineTo(cx - r * 0.34, cy + r * 0.76);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const acc = palette.accents;
  const fgLight = palette.isDark ? "#141517" : "#fafaf7";

  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (type) {
    case "confused_spiral": {
      // Amber editorial badge with crisp geometric spiral (neutral replacement for dizzy emoji)
      ctx.fillStyle = acc.amber;
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#161617";
      ctx.lineWidth = 7.5;
      ctx.beginPath();
      for (let i = 0; i <= 54; i++) {
        const a = i * 0.25;
        const rad = i * 0.64;
        const x = Math.cos(a) * rad;
        const y = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      break;
    }
    case "check_ok": {
      // Crisp emerald rounded square + bold white checkmark
      const s = 46;
      ctx.fillStyle = acc.emerald;
      roundRect(ctx, -s, -s, s * 2, s * 2, 18);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(-22, 2);
      ctx.lineTo(-5, 19);
      ctx.lineTo(25, -17);
      ctx.stroke();
      break;
    }
    case "score_100": {
      // Vermilion italicized editorial "100" + crisp twin underline strokes
      ctx.fillStyle = acc.vermilion;
      ctx.strokeStyle = acc.vermilion;
      ctx.font = 'italic 900 56px "Arial Black", "Helvetica Neue", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("100", 0, -10);
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(-42, 24);
      ctx.lineTo(42, 18);
      ctx.moveTo(-36, 36);
      ctx.lineTo(36, 31);
      ctx.stroke();
      break;
    }
    case "bolt_active": {
      ctx.fillStyle = acc.amber;
      ctx.beginPath();
      ctx.moveTo(10, -52);
      ctx.lineTo(-30, 8);
      ctx.lineTo(-2, 8);
      ctx.lineTo(-12, 52);
      ctx.lineTo(30, -8);
      ctx.lineTo(2, -8);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "lock_secure": {
      ctx.strokeStyle = acc.emerald;
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.arc(0, -16, 22, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = acc.emerald;
      roundRect(ctx, -34, -12, 68, 52, 10);
      ctx.fill();
      ctx.fillStyle = palette.badgeBg;
      ctx.beginPath();
      ctx.arc(0, 12, 8, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "alert_tri": {
      ctx.fillStyle = acc.vermilion;
      ctx.beginPath();
      ctx.moveTo(0, -48);
      ctx.lineTo(46, 36);
      ctx.lineTo(-46, 36);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      roundRect(ctx, -5, -18, 10, 28, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 22, 6, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "sync_loop": {
      ctx.strokeStyle = acc.cobalt;
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.arc(0, 0, 34, -2.5, 0.3);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0.65, 3.45);
      ctx.stroke();
      // Two arrowheads
      ctx.fillStyle = acc.cobalt;
      drawArrowHead(ctx, 34 * Math.cos(0.35), 34 * Math.sin(0.35), 1.9, 16);
      drawArrowHead(ctx, 34 * Math.cos(3.5), 34 * Math.sin(3.5), 5.05, 16);
      break;
    }
    case "target_hit": {
      ctx.strokeStyle = acc.vermilion;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(0, 0, 42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = acc.vermilion;
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "trend_up": {
      ctx.strokeStyle = acc.emerald;
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.moveTo(-38, 28);
      ctx.lineTo(-10, 0);
      ctx.lineTo(8, 14);
      ctx.lineTo(36, -24);
      ctx.stroke();
      ctx.fillStyle = acc.emerald;
      drawArrowHead(ctx, 38, -26, -0.82, 18);
      break;
    }
    case "star_peak": {
      ctx.fillStyle = acc.amber;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        const rad = i % 2 === 0 ? 48 : 16;
        const x = Math.cos(a) * rad;
        const y = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "link_node": {
      ctx.strokeStyle = acc.cobalt;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(-28, 22);
      ctx.lineTo(28, -22);
      ctx.stroke();
      ctx.fillStyle = acc.cobalt;
      [[-28, 22], [28, -22], [26, 24]].forEach(([x, y]) => {
        ctx.beginPath();
        ctx.arc(x, y, 13, 0, Math.PI * 2);
        ctx.fill();
      });
      break;
    }
    default: {
      ctx.fillStyle = fgLight;
      roundRect(ctx, -24, -32, 16, 64, 5);
      ctx.fill();
      roundRect(ctx, 8, -32, 16, 64, 5);
      ctx.fill();
      break;
    }
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawArrowHead(ctx, x, y, angle, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(size * 0.6, 0);
  ctx.lineTo(-size * 0.5, -size * 0.48);
  ctx.lineTo(-size * 0.5, size * 0.48);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Creates a true 3D orbiting Status Medallion attached to a parent hub.
 * Supports smooth icon swaps, elastic pop scale, and 3D orbital foreshortening.
 */
export function createStatusMedallion(palette, initialType = "confused_spiral", radius = 0.38) {
  const texCache = new Map();
  const getTex = (type) => {
    if (!texCache.has(type)) texCache.set(type, drawSigilCanvas(type, palette));
    return texCache.get(type);
  };

  const geo = new THREE.PlaneGeometry(radius * 2, radius * 2);
  const mat = new THREE.MeshBasicMaterial({
    map: getTex(initialType),
    transparent: true,
    side: THREE.DoubleSide,
    depthTest: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 10;

  let currentType = initialType;

  return {
    mesh,
    setType(type) {
      if (type !== currentType) {
        currentType = type;
        mat.map = getTex(type);
        mat.needsUpdate = true;
      }
    },
    setOpacity(a) {
      mat.opacity = a;
      mesh.visible = a > 0.01;
    },
    faceCamera(camera) {
      mesh.quaternion.copy(camera.quaternion);
    },
  };
}
