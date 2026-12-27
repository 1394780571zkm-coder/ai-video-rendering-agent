(function (global) {
  "use strict";

  const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  /**
   * 1. Deterministic Physical Micro-Shake (Zero Math.random)
   * Use on impact beats: stamp slam, rank overtake, cloud sever, error burst, key press
   */
  function microShake(u, hitU, span = 0.022, amp = 3.2) {
    if (u < hitU || u > hitU + span) return { x: 0, y: 0 };
    const q = (u - hitU) / span;
    const decay = 1 - q;
    return {
      x: Math.sin(q * Math.PI * 6) * amp * decay,
      y: Math.cos(q * Math.PI * 5) * amp * 0.7 * decay,
    };
  }

  /**
   * 2. Architectural Live-Tracking Calibration Rulers (Top + Left)
   * Automatically elevates sparse & medium-density layouts with zero visual clutter
   */
  function rulersHTML(dark = false) {
    const stroke = dark ? "#ffffff" : "#181a19";
    const majOp = dark ? 0.24 : 0.34;
    const minOp = dark ? 0.1 : 0.15;
    const topTicks = Array.from({ length: 48 }, (_, i) => {
      const x = i * 40;
      const major = i % 4 === 0;
      return `<line x1="${x}" y1="${major ? 0 : 7}" x2="${x}" y2="16" stroke="${stroke}" stroke-opacity="${major ? majOp : minOp}" stroke-width="1.2"/>`;
    }).join("");
    const leftTicks = Array.from({ length: 28 }, (_, i) => {
      const y = i * 40;
      const major = i % 4 === 0;
      return `<line x1="${major ? 0 : 7}" y1="${y}" x2="16" y2="${y}" stroke="${stroke}" stroke-opacity="${major ? majOp : minOp}" stroke-width="1.2"/>`;
    }).join("");
    const cls = dark ? "cp-ruler-dark" : "";
    return `
      <div class="cp-ruler-top ${cls}"><svg class="cp-rtop-svg" width="1920" height="16" viewBox="0 0 1920 16">${topTicks}</svg></div>
      <div class="cp-ruler-left ${cls}"><svg class="cp-rleft-svg" width="16" height="1080" viewBox="0 0 16 1080">${leftTicks}</svg></div>
    `;
  }

  function syncRulers(rootEl, camTx = 0, camTy = 0) {
    const top = rootEl.querySelector(".cp-rtop-svg");
    const left = rootEl.querySelector(".cp-rleft-svg");
    if (top) top.style.transform = `translateX(${(camTx * 0.65).toFixed(1)}px)`;
    if (left) left.style.transform = `translateY(${(camTy * 0.65).toFixed(1)}px)`;
  }

  /**
   * 3. Live 30fps Deterministic Fourier Harmonic Waveform + Scanning Emerald Window
   */
  function fourierWaveSVG(idPrefix, barCount = 56, width = 1200, height = 190) {
    const step = (width - 24) / Math.max(1, barCount - 1);
    const barW = Math.max(3, Math.min(6, step * 0.52));
    const bars = Array.from({ length: barCount }, (_, i) => {
      const bx = 12 + i * step - barW * 0.5;
      return `<rect id="${idPrefix}-b-${i}" class="cp-fbar" x="${bx.toFixed(1)}" y="${(height * 0.45).toFixed(1)}" width="${barW.toFixed(1)}" height="18" rx="${(barW * 0.5).toFixed(1)}" fill="#232826"/>`;
    }).join("");
    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">${bars}</svg>`;
  }

  function animateFourierWave(bars, scanEl, t, width, height, opts = {}) {
    const count = bars.length;
    if (!count) return;
    const scanSpeed = opts.scanSpeed || 0.28;
    const scanU = (t * scanSpeed) % 1;
    const scanW = opts.scanWidth || Math.max(54, width * 0.14);
    const scanLeft = lerp(12, Math.max(16, width - scanW - 12), scanU);
    if (scanEl) scanEl.style.left = `${scanLeft.toFixed(1)}px`;

    const baseColor = opts.color || "#252b28";
    const hlColor = opts.highlightColor || "#22e57e";
    const hlRange = opts.highlightRange || null;
    const maxAmp = height * 0.72;
    const step = (width - 24) / Math.max(1, count - 1);

    for (let i = 0; i < count; i++) {
      const bar = bars[i];
      if (!bar) continue;
      const norm = i / Math.max(1, count - 1);
      const env = Math.sin(norm * Math.PI);
      const h1 = Math.sin(norm * 16 + t * 5.6);
      const h2 = Math.cos(norm * 27 - t * 3.8) * 0.55;
      const h3 = Math.sin(norm * 41 + t * 7.9) * 0.3;
      const amp = Math.abs(0.44 + 0.56 * ((h1 + h2 + h3) / 1.85));
      const h = Math.max(10, Math.round(14 + env * maxAmp * amp));
      bar.setAttribute("height", String(h));
      bar.setAttribute("y", String(Math.round((height - h) * 0.5)));
      const bx = 12 + i * step;
      const inScan = scanEl && bx >= scanLeft - 4 && bx <= scanLeft + scanW + 4;
      const inRange = hlRange && norm >= hlRange[0] && norm <= hlRange[1];
      bar.setAttribute("fill", inScan || inRange ? hlColor : baseColor);
    }
  }

  /**
   * 4. Expanding Dual-Ring Acoustic / Radar Sonar Animation
   */
  function animateSonarPair(ring1, ring2, t, speed = 0.7, maxScale = 1.85, baseOpacity = 0.65) {
    const p1 = (t * speed) % 1;
    const p2 = (t * speed + 0.5) % 1;
    if (ring1) {
      ring1.style.transform = `scale(${lerp(0.55, maxScale, p1).toFixed(3)})`;
      ring1.style.opacity = String((baseOpacity * (1 - p1)).toFixed(3));
    }
    if (ring2) {
      ring2.style.transform = `scale(${lerp(0.55, maxScale, p2).toFixed(3)})`;
      ring2.style.opacity = String((baseOpacity * (1 - p2)).toFixed(3));
    }
  }

  /**
   * 5. Travelling Signal Packet along Straight or Circular Orbit
   */
  function animateBusDot(dotEl, x1, y1, x2, y2, t, speed = 1.2, offset = 0, active = true) {
    if (!dotEl) return;
    if (!active) {
      dotEl.setAttribute("opacity", "0");
      return;
    }
    const ph = (t * speed + offset) % 1;
    dotEl.setAttribute("cx", lerp(x1, x2, ph).toFixed(1));
    dotEl.setAttribute("cy", lerp(y1, y2, ph).toFixed(1));
    dotEl.setAttribute("opacity", (Math.sin(ph * Math.PI) * 0.95).toFixed(2));
  }

  function animateOrbitDot(dotEl, cx, cy, r, t, speed = 0.25, offset = 0, active = true) {
    if (!dotEl) return;
    if (!active) {
      dotEl.setAttribute("opacity", "0");
      return;
    }
    const ang = ((t * speed + offset) % 1) * Math.PI * 2 - Math.PI * 0.5;
    dotEl.setAttribute("cx", (cx + Math.cos(ang) * r).toFixed(1));
    dotEl.setAttribute("cy", (cy + Math.sin(ang) * r).toFixed(1));
    dotEl.setAttribute("opacity", "0.95");
  }

  /**
   * 6. Expanding Single-Shot Shockwave / Lock Ring
   */
  function animateShockRing(el, u, hitU, span = 0.1, startScale = 0.88, endScale = 1.65) {
    if (!el) return;
    if (u < hitU || u > hitU + span) {
      el.style.opacity = "0";
      return;
    }
    const p = clamp01((u - hitU) / span);
    const ease = 1 - Math.pow(1 - p, 3);
    el.style.opacity = String(((1 - p) * 0.88).toFixed(3));
    el.style.transform = `scale(${lerp(startScale, endScale, ease).toFixed(3)})`;
  }

  global.CPKit = {
    microShake,
    rulersHTML,
    syncRulers,
    fourierWaveSVG,
    animateFourierWave,
    animateSonarPair,
    animateBusDot,
    animateOrbitDot,
    animateShockRing,
  };
})(window);
