import { clamp, easeInOutCubic, easeOutBack, easeOutCubic, phase } from "./models-3d.js";

function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderHighlightText(text, hlId, highlights = []) {
  const match = highlights.find((h) => h.id === hlId);
  if (!match || !match.phrase || !String(text).includes(match.phrase)) {
    return esc(text);
  }
  const idx = String(text).indexOf(match.phrase);
  const before = esc(String(text).slice(0, idx));
  const target = esc(match.phrase);
  const after = esc(String(text).slice(idx + match.phrase.length));
  return `${before}<span class="hl-wrap" data-hl="${esc(hlId)}"><span class="hl-bg"></span><span class="hl-txt">${target}</span></span>${after}`;
}

function buildOverlayDom(ov) {
  const shell = document.createElement("div");
  shell.className = "ov-shell";
  shell.dataset.overlayId = ov.id;

  if (ov.type === "browser") {
    const cardsHtml = (ov.cards || [])
      .map(
        (c, i) => `
      <div class="browser-item-card">
        <div class="browser-item-title">${esc(c.title)}</div>
        <div class="browser-item-desc">${esc(c.desc)}</div>
        <div class="browser-progress-meta">
          <span>${esc(c.progressLabel || "")}</span>
          <span class="browser-progress-pct" data-pct-idx="${i}">${esc(c.pctText || "0%")}</span>
        </div>
        <div class="browser-progress-track">
          <div class="browser-progress-fill" data-bar-idx="${i}" style="width:0%"></div>
        </div>
        <span class="browser-btn">${esc(c.cta || "查看详情")}</span>
      </div>`
      )
      .join("");

    shell.innerHTML = `
      <div class="arch-card browser-win">
        <div class="browser-chrome">
          <div class="browser-top-row">
            <div class="browser-dots"><i></i><i></i><i></i></div>
            <div class="browser-tab">${esc(ov.tabTitle || "Web")}</div>
          </div>
          <div class="browser-url-row">
            <div class="browser-nav-icons">← → ↻</div>
            <div class="browser-url-bar"><span>🔒</span><span>${esc(ov.url || "example.org")}</span></div>
          </div>
        </div>
        <div class="browser-body ${ov.theme === "light" ? "light-theme" : ""}">
          <div class="browser-hero-title">${esc(ov.heroTitle || "")}</div>
          <div class="browser-hero-sub">${esc(ov.heroSub || "")}</div>
          <div class="browser-cards-grid">${cardsHtml}</div>
        </div>
      </div>`;
  } else if (ov.type === "document") {
    const itemsHtml = (ov.items || [])
      .map((item, i) => `<li>${renderHighlightText(item, `item-${i}`, ov.highlights)}</li>`)
      .join("");
    shell.innerHTML = `
      <div class="arch-card doc-win">
        ${ov.eyebrow ? `<div class="doc-eyebrow">${esc(ov.eyebrow)}</div>` : ""}
        <div class="doc-title">${esc(ov.title || "")}</div>
        <ul class="doc-list">${itemsHtml}</ul>
      </div>`;
  } else if (ov.type === "matryoshka_stack") {
    const layers = ov.layers || [];
    const cardsHtml = layers
      .map((l, idx) => {
        const w = 1360 - idx * 210;
        const h = 650 - idx * 96;
        const greenW = clamp(Number(l.greenRatio ?? 0.08), 0.02, 1) * 100;
        return `
          <div class="matry-card" data-matry-idx="${idx}" style="width:${w}px;height:${h}px;z-index:${21 + idx};opacity:0;">
            <div class="matry-head">
              <div class="matry-brand">${esc(l.brand || ov.brand || "")}</div>
              <div class="matry-tag">${esc(l.tag || `TIER ${idx + 1}`)}</div>
            </div>
            <div class="matry-dark-band"></div>
            <div>
              <div class="matry-foot">
                <div>
                  <div class="matry-num-label">${esc(l.label || "解锁门槛")}</div>
                  <div class="matry-num">${esc(l.value || "")}</div>
                </div>
                <div class="matry-pill-red">${esc(l.pill || "")}</div>
              </div>
              <div class="matry-bar"><div class="matry-bar-green" style="width:${greenW}%"></div></div>
            </div>
          </div>`;
      })
      .join("");

    shell.innerHTML = `
      <div class="matryoshka-stage">
        ${cardsHtml}
        <div class="matry-lock-card" data-matry-lock="1" style="z-index:29;opacity:0;">
          <div class="matry-lock-text">${esc(ov.lockTitle || "LOCKED")}</div>
          <svg width="92" height="106" viewBox="0 0 92 106" aria-hidden="true">
            <path d="M22 46 V30 C22 14 70 14 70 30 V46" fill="none" stroke="#181818" stroke-width="11" stroke-linecap="round"/>
            <rect x="10" y="44" width="72" height="54" rx="12" fill="#d9462f" stroke="#181818" stroke-width="6"/>
            <circle cx="46" cy="67" r="7" fill="#181818"/>
            <rect x="42" y="70" width="8" height="16" rx="2" fill="#181818"/>
          </svg>
          <div class="matry-lock-badge">${esc(ov.lockBadge || "STILL LOCKED")}</div>
        </div>
      </div>`;
  } else if (ov.type === "dialogue_thread") {
    const msgsHtml = (ov.messages || [])
      .map(
        (m, idx) => `
      <div class="thread-item ${m.isReply ? "reply" : ""}" data-msg-idx="${idx}">
        <div class="thread-header">
          <div class="thread-avatar" style="background-color:${esc(m.avatarColor || (m.isReply ? "#2e9e7e" : "#d9462f"))}">${esc((m.author || "U").slice(0, 1).toUpperCase())}</div>
          <div class="thread-author">${esc(m.author || "")}</div>
          ${m.role ? `<span class="thread-role">${esc(m.role)}</span>` : ""}
          <div class="thread-time">${esc(m.time || "")}</div>
        </div>
        <div class="thread-body">${renderHighlightText(m.text || "", `msg-${idx}`, ov.highlights)}</div>
        ${m.translation ? `<div class="thread-sub">${esc(m.translation)}</div>` : ""}
        <div class="thread-meta-bar">
          <span>▲ ${esc(m.votes || "42")}</span>
          <span>回复</span>
          <span>分享</span>
        </div>
      </div>`
      )
      .join("");
    shell.innerHTML = `<div class="arch-card thread-win">${msgsHtml}</div>`;
  } else if (ov.type === "architecture_merge") {
    const slotsHtml = (ov.slots || [])
      .map(
        (s, idx) => `
      <div class="arch-slot-col">
        <div class="arch-slot-label">${esc(s.label || "")}</div>
        <div class="arch-slot-frame">
          <div class="arch-part-card old-part" data-slot-old="${idx}">
            <div class="arch-part-org">${esc(s.oldOrg || "")}</div>
            <div class="arch-part-name">${esc(s.oldName || "")}</div>
          </div>
          <div class="arch-part-card new-part" data-slot-new="${idx}" style="opacity:0;">
            <div class="arch-part-org">${esc(s.newOrg || "")}</div>
            <div class="arch-part-name">${esc(s.newName || "")}</div>
          </div>
        </div>
      </div>`
      )
      .join("");

    shell.innerHTML = `
      <div class="arch-merge-wrap">
        <div class="arch-main-box">
          <div class="arch-main-meta">${esc(ov.meta || "")}</div>
          <div class="arch-main-title">${esc(ov.title || "")}</div>
        </div>
        <div class="arch-slots-row">${slotsHtml}</div>
      </div>`;
  } else if (ov.type === "workflow_dark") {
    shell.classList.add("full-bleed");
    const steps = ov.steps || [];
    const nodesHtml = steps
      .map((st, idx) => {
        const arrow =
          idx < steps.length - 1
            ? `<svg class="wf-arrow" viewBox="0 0 130 40"><line x1="6" y1="20" x2="112" y2="20" stroke="#ffffff" stroke-width="3.5" stroke-dasharray="9 7"/><path d="M104 11 L120 20 L104 29" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
            : "";
        return `
          <div class="wf-node" data-wf-idx="${idx}">
            <div class="wf-step-pill">${esc(st.step || `STEP 0${idx + 1}`)}</div>
            <div class="wf-title">${esc(st.title || "")}</div>
            <div class="wf-desc">${esc(st.desc || "")}</div>
          </div>${arrow}`;
      })
      .join("");

    shell.innerHTML = `
      <div class="workflow-dark-bg">
        <svg class="workflow-dark-grid" viewBox="0 0 1920 1080" aria-hidden="true">
          <defs>
            <pattern id="dark-grid-pat-${esc(ov.id)}" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#252932" stroke-width="1"/>
            </pattern>
          </defs>
          <rect width="1920" height="1080" fill="url(#dark-grid-pat-${esc(ov.id)})"/>
        </svg>
        <div class="workflow-nodes">${nodesHtml}</div>
      </div>`;
  } else if (ov.type === "scale_bar") {
    const ticksHtml = (ov.ticks || [])
      .map(
        (tk) => `
      <div class="scale-tick" style="left:${clamp(tk.pos, 0.02, 0.98) * 100}%">
        <div class="scale-tick-line"></div>
        <div class="scale-tick-tag">${esc(tk.tag)}</div>
        <div class="scale-tick-val">${esc(tk.val)}</div>
      </div>`
      )
      .join("");
    shell.innerHTML = `
      <div class="arch-card scale-bar-win">
        <div class="scale-headline">${esc(ov.title || "")}</div>
        <div class="scale-current-num" data-scale-num="1">${esc(ov.startNumText || "0")}</div>
        <div class="scale-track"><div class="scale-fill" data-scale-fill="1" style="width:0%"></div></div>
        <div class="scale-ticks">${ticksHtml}</div>
      </div>`;
  } else if (ov.type === "split_contrast") {
    shell.classList.add("full-bleed");
    const cells = Array.from({ length: 14 }, (_, i) => `<div class="split-cal-cell crossed">${String(i + 1).padStart(2, "0")}</div>`).join("");
    shell.innerHTML = `
      <div class="split-contrast-bg">
        <div class="split-pane left">
          <div class="split-window">
            <div class="split-win-bar"><span>${esc(ov.leftBar || "SCHEDULE")}</span><span>${esc(ov.leftStatus || "0")}</span></div>
            <div class="split-win-body">
              <div style="font-size:28px;font-weight:900;">${esc(ov.leftTitle || "")}</div>
              <div class="split-calendar-grid">${cells}</div>
              <div style="font-size:20px;color:#555961;">${esc(ov.leftNote || "")}</div>
            </div>
          </div>
        </div>
        <div class="split-pane right">
          <div class="split-window">
            <div class="split-win-bar"><span>${esc(ov.rightBar || "GENERATION")}</span><span style="color:#2e9e7e;">READY</span></div>
            <div class="split-win-body">
              <div style="font-size:28px;font-weight:900;margin-bottom:18px;">${esc(ov.rightTitle || "")}</div>
              <div style="border:2px solid #181818;border-radius:10px;padding:18px;font-family:TimelineMono,monospace;font-size:19px;background:#fafaf7;margin-bottom:20px;">${esc(ov.rightPrompt || "")}</div>
              <div class="scale-track" style="height:16px;"><div class="scale-fill" data-split-bar="1" style="width:0%;background-color:#2e9e7e;"></div></div>
              <div style="font-size:20px;color:#4a4e54;">${esc(ov.rightNote || "")}</div>
            </div>
          </div>
        </div>
      </div>`;
  } else if (ov.type === "before_after") {
    shell.innerHTML = `
      <div class="arch-card before-after-wrap">
        <div class="ba-prompt-pill">${esc(ov.prompt || "")}</div>
        <div class="ba-pair">
          <div class="ba-box">
            ${ov.beforeSrc ? `<img src="${esc(ov.beforeSrc)}" alt="" />` : `<div style="font-size:32px;font-weight:900;">${esc(ov.beforeText || "变化前")}</div>`}
            <div class="ba-box-label">${esc(ov.beforeLabel || "变化前")}</div>
          </div>
          <svg width="110" height="44" viewBox="0 0 110 44"><line x1="8" y1="22" x2="90" y2="22" stroke="#181818" stroke-width="4"/><path d="M80 11 L98 22 L80 33" fill="none" stroke="#181818" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>
          <div class="ba-box">
            ${ov.afterSrc ? `<img src="${esc(ov.afterSrc)}" alt="" />` : `<div style="font-size:32px;font-weight:900;color:#2e9e7e;">${esc(ov.afterText || "变化后")}</div>`}
            <div class="ba-box-label">${esc(ov.afterLabel || "变化后")}</div>
          </div>
        </div>
      </div>`;
  } else if (ov.type === "image_eval") {
    const notesHtml = (ov.notes || [])
      .map((n, i) => `<div class="img-eval-note-item">${renderHighlightText(n, `note-${i}`, ov.highlights)}</div>`)
      .join("");
    const callout = ov.callout || { x: 52, y: 46, size: 170 };
    shell.innerHTML = `
      <div class="img-eval-wrap">
        <div class="img-eval-left">
          <div class="img-eval-source-card">
            <div class="img-eval-source-meta">${esc(ov.sourceMeta || "SUBJECT")}</div>
            <div class="img-eval-source-title">${esc(ov.sourceTitle || "")}</div>
          </div>
          <div class="img-eval-notes">${notesHtml}</div>
        </div>
        <div class="img-eval-viewport">
          ${
            ov.src
              ? `<img class="img-eval-media" data-eval-zoom="1" src="${esc(ov.src)}" alt="" />`
              : `<div class="img-eval-placeholder" data-eval-zoom="1">
                  <div style="font-family:TimelineMono,monospace;font-size:20px;color:#7a7d82;">${esc(ov.mediaTag || "VISUAL DETAIL INSPECTION")}</div>
                  <div style="font-family:TimelineDisplay,TimelineSans,sans-serif;font-size:44px;font-weight:900;color:#181818;">${esc(ov.mediaHeadline || "画面细节特写")}</div>
                  <div style="font-size:22px;color:#4e5258;">${esc(ov.mediaCaption || "")}</div>
                </div>`
          }
          <div class="img-eval-callout" data-eval-ring="1" style="left:${callout.x}%;top:${callout.y}%;width:${callout.size}px;height:${callout.size}px;transform:translate(-50%,-50%) scale(0);opacity:0;"></div>
        </div>
      </div>`;
  } else if (ov.type === "bar_chart") {
    const bars = ov.bars || [];
    const colsHtml = bars
      .map(
        (b, i) => `
      <div class="bar-col">
        <div class="bar-val" data-bval="${i}">0</div>
        <div class="bar-rect" data-brect="${i}" style="height:2px;background-color:${esc(b.color || (b.highlight ? "#2e9e7e" : "#22252b"))}"></div>
      </div>`
      )
      .join("");
    const labelsHtml = bars.map((b) => `<div class="bar-label">${esc(b.label)}</div>`).join("");
    shell.innerHTML = `
      <div class="arch-card chart-win">
        <div class="chart-head">
          <div>
            <div class="chart-title">${esc(ov.title || "")}</div>
            <div class="chart-sub">${esc(ov.subtitle || "")}</div>
          </div>
          ${ov.unit ? `<div class="matry-tag">${esc(ov.unit)}</div>` : ""}
        </div>
        <div class="bar-chart-area">${colsHtml}</div>
        <div class="bar-label-row">${labelsHtml}</div>
      </div>`;
  } else if (ov.type === "pie_chart") {
    const slices = ov.slices || [];
    const total = slices.reduce((acc, s) => acc + Math.max(0, Number(s.value || 0)), 0) || 1;
    const R = 148;
    const C = 2 * Math.PI * R;
    let offset = 0;
    const colors = ["#2e9e7e", "#181818", "#d9462f", "#f3d55b", "#8a8d94"];
    const circlesHtml = slices
      .map((s, i) => {
        const frac = Math.max(0, Number(s.value || 0)) / total;
        const len = frac * C;
        const curOff = offset;
        offset += len;
        return `<circle data-pie-idx="${i}" data-pie-len="${len.toFixed(2)}" data-pie-off="${curOff.toFixed(2)}" data-pie-circ="${C.toFixed(2)}" cx="210" cy="210" r="${R}" fill="none" stroke="${esc(s.color || colors[i % colors.length])}" stroke-width="64" stroke-dasharray="0 ${C.toFixed(2)}" stroke-dashoffset="${(-curOff).toFixed(2)}" transform="rotate(-90 210 210)"/>`;
      })
      .join("");
    const legendHtml = slices
      .map((s, i) => {
        const pct = ((Math.max(0, Number(s.value || 0)) / total) * 100).toFixed(1);
        return `
          <div class="pie-leg-row">
            <div class="pie-leg-left">
              <span class="pie-swatch" style="background-color:${esc(s.color || colors[i % colors.length])}"></span>
              <span>${esc(s.label)}</span>
            </div>
            <div class="pie-leg-pct">${pct}%</div>
          </div>`;
      })
      .join("");

    shell.innerHTML = `
      <div class="arch-card chart-win">
        <div class="chart-head">
          <div>
            <div class="chart-title">${esc(ov.title || "")}</div>
            <div class="chart-sub">${esc(ov.subtitle || "")}</div>
          </div>
        </div>
        <div class="pie-layout">
          <svg width="420" height="420" viewBox="0 0 420 420">
            <circle cx="210" cy="210" r="${R}" fill="none" stroke="#ecece7" stroke-width="64"/>
            ${circlesHtml}
            <circle cx="210" cy="210" r="116" fill="#ffffff" stroke="#181818" stroke-width="3"/>
            <circle cx="210" cy="210" r="180" fill="none" stroke="#181818" stroke-width="3"/>
            <text x="210" y="218" text-anchor="middle" font-family="TimelineDisplay,TimelineSans,sans-serif" font-size="30" font-weight="900" fill="#181818">${esc(ov.centerLabel || "占比")}</text>
          </svg>
          <div class="pie-legend">${legendHtml}</div>
        </div>
      </div>`;
  } else if (ov.type === "line_chart") {
    const pts = ov.points || [];
    const maxV = Math.max(...pts.map((p) => Number(p.value || 0)), 1);
    const coords = pts.map((p, i) => {
      const x = 90 + (pts.length > 1 ? (i / (pts.length - 1)) * 1120 : 560);
      const y = 370 - (Number(p.value || 0) / maxV) * 290;
      return { x, y, label: p.label, val: p.value };
    });
    const pathD = coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ");
    const dotsHtml = coords
      .map(
        (c, i) =>
          `<circle data-ldot="${i}" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="8" fill="#ffffff" stroke="#181818" stroke-width="3.5" opacity="0"/>
           <text x="${c.x.toFixed(1)}" y="415" text-anchor="middle" font-family="TimelineMono,monospace" font-size="18" font-weight="700" fill="#4e5258">${esc(c.label)}</text>`
      )
      .join("");

    shell.innerHTML = `
      <div class="arch-card chart-win">
        <div class="chart-head">
          <div>
            <div class="chart-title">${esc(ov.title || "")}</div>
            <div class="chart-sub">${esc(ov.subtitle || "")}</div>
          </div>
          <div class="chart-big-num" data-line-num="1">0</div>
        </div>
        <svg width="1300" height="440" viewBox="0 0 1300 440">
          <line x1="70" y1="370" x2="1240" y2="370" stroke="#181818" stroke-width="3"/>
          <line x1="70" y1="80" x2="70" y2="370" stroke="#181818" stroke-width="3"/>
          <path data-line-path="1" d="${pathD}" fill="none" stroke="${esc(ov.color || "#2e9e7e")}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
          ${dotsHtml}
        </svg>
      </div>`;
  } else if (ov.type === "multi_ref_merge") {
    const isSplit = ov.direction === "split";
    const leaves = (ov.leaves || [])
      .map(
        (lf, i) => `
      <div class="tree-leaf" data-tree-leaf="${i}" style="opacity:0;">
        <span class="tree-leaf-code">${esc(lf.code || `N-0${i + 1}`)}</span>
        <span class="tree-leaf-title">${esc(lf.title || "")}</span>
      </div>`
      )
      .join("");
    const hub = `
      <div class="tree-hub">
        <div class="tree-hub-eyebrow">${esc(ov.eyebrow || (isSplit ? "SINGLE → MULTI" : "MULTI → ONE"))}</div>
        <div class="tree-hub-title">${esc(ov.hubTitle || "")}</div>
        <div class="tree-hub-desc">${esc(ov.hubDesc || "")}</div>
      </div>`;
    const arrowSvg = isSplit
      ? `<svg width="160" height="420" viewBox="0 0 160 420"><line x1="12" y1="210" x2="80" y2="210" stroke="#181818" stroke-width="3.5"/><line x1="80" y1="60" x2="80" y2="360" stroke="#181818" stroke-width="3.5"/><line x1="80" y1="60" x2="148" y2="60" stroke="#181818" stroke-width="3.5"/><line x1="80" y1="160" x2="148" y2="160" stroke="#181818" stroke-width="3.5"/><line x1="80" y1="260" x2="148" y2="260" stroke="#181818" stroke-width="3.5"/><line x1="80" y1="360" x2="148" y2="360" stroke="#181818" stroke-width="3.5"/></svg>`
      : `<svg width="160" height="420" viewBox="0 0 160 420"><line x1="12" y1="60" x2="80" y2="60" stroke="#181818" stroke-width="3.5"/><line x1="12" y1="160" x2="80" y2="160" stroke="#181818" stroke-width="3.5"/><line x1="12" y1="260" x2="80" y2="260" stroke="#181818" stroke-width="3.5"/><line x1="12" y1="360" x2="80" y2="360" stroke="#181818" stroke-width="3.5"/><line x1="80" y1="60" x2="80" y2="360" stroke="#181818" stroke-width="3.5"/><line x1="80" y1="210" x2="146" y2="210" stroke="#181818" stroke-width="3.5"/><path d="M134 200 L150 210 L134 220" fill="none" stroke="#181818" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    shell.innerHTML = `<div class="tree-win">${isSplit ? `${hub}${arrowSvg}<div class="tree-col">${leaves}</div>` : `<div class="tree-col">${leaves}</div>${arrowSvg}${hub}`}</div>`;
  } else if (ov.type === "mosaic_finale") {
    shell.classList.add("full-bleed");
    const tilePalette = ["#e2ece7", "#f2e5d7", "#e1e7f2", "#f3ebd0", "#eadede", "#dcecee"];
    const tiles = Array.from({ length: 84 }, (_, i) => `<div class="mosaic-tile" style="background-color:${tilePalette[i % tilePalette.length]};"></div>`).join("");
    shell.innerHTML = `
      <div class="mosaic-finale-bg">
        <div class="mosaic-grid">${tiles}</div>
        <div class="mosaic-center-badge" data-finale-badge="1">
          <svg width="74" height="92" viewBox="0 0 256 320" aria-hidden="true">
            <path d="M128 22 C175 95 228 138 214 214 C202 276 166 298 128 298 C90 298 54 276 42 214 C28 138 82 95 128 22 Z" fill="#e0482b" stroke="#181818" stroke-width="14"/>
            <path d="M128 118 C156 165 178 196 170 238 C164 272 148 286 128 286 C108 286 92 272 86 238 C78 196 100 165 128 118 Z" fill="#f4cb42"/>
          </svg>
          <div class="mosaic-quote">${esc(ov.quote || "")}</div>
          ${ov.sub ? `<div class="mosaic-sub">${esc(ov.sub)}</div>` : ""}
        </div>
      </div>`;
  } else if (ov.type === "person_versus") {
    const left = ov.left || {};
    const right = ov.right || {};
    const avatarHtml = (p) =>
      p.avatarSrc ? `<img src="${esc(p.avatarSrc)}" alt="" />` : esc((p.initials || p.name || "A").slice(0, 2));
    shell.innerHTML = `
      <div class="versus-wrap">
        <div class="versus-card" data-vs-left="1">
          <div class="versus-avatar-ring">${avatarHtml(left)}</div>
          <div class="versus-name">${esc(left.name || "")}</div>
          <div class="versus-role-pill">${esc(left.role || "")}</div>
          <div class="versus-stance">${esc(left.stance || "")}</div>
        </div>
        <div class="versus-bolt" data-vs-bolt="1">${esc(ov.centerText || "VS")}</div>
        <div class="versus-card dark" data-vs-right="1">
          <div class="versus-avatar-ring">${avatarHtml(right)}</div>
          <div class="versus-name">${esc(right.name || "")}</div>
          <div class="versus-role-pill">${esc(right.role || "")}</div>
          <div class="versus-stance">${esc(right.stance || "")}</div>
        </div>
      </div>`;
  } else if (ov.type === "geo_route") {
    const fromPt = ov.from || { x: 860, y: 245, label: "北京 / 杭州" };
    const toPt = ov.to || { x: 280, y: 235, label: "硅谷 / 旧金山" };
    const midX = (fromPt.x + toPt.x) / 2;
    const midY = Math.min(fromPt.y, toPt.y) - 115;
    const curveD = `M ${fromPt.x} ${fromPt.y} Q ${midX} ${midY} ${toPt.x} ${toPt.y}`;
    shell.innerHTML = `
      <div class="arch-card geo-win">
        <div class="geo-head">
          <div class="geo-title">${esc(ov.title || "跨国空间路径")}</div>
          <div class="geo-badge">${esc(ov.routeTag || `${fromPt.label} → ${toPt.label}`)}</div>
        </div>
        <div class="geo-map-frame">
          <svg width="100%" height="100%" viewBox="0 0 1360 520" preserveAspectRatio="xMidYMid meet">
            <defs>
              <pattern id="geo-grid-${esc(ov.id)}" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#e0e1dc" stroke-width="1"/>
              </pattern>
            </defs>
            <rect width="1360" height="520" fill="url(#geo-grid-${esc(ov.id)})"/>
            <!-- Crisp minimalist architectural landmass silhouettes (Americas / Eurasia-Africa / Oceania) -->
            <path d="M120,120 L310,105 L360,185 L315,255 L265,280 L300,360 L255,445 L195,415 L210,330 L175,260 L130,205 Z" fill="#ffffff" stroke="#181818" stroke-width="2.5"/>
            <path d="M510,115 L700,98 L930,110 L1035,165 L980,270 L885,305 L810,275 L735,310 L690,415 L600,425 L560,315 L520,240 Z" fill="#ffffff" stroke="#181818" stroke-width="2.5"/>
            <path d="M980,355 L1115,345 L1145,425 L1035,445 L970,405 Z" fill="#ffffff" stroke="#181818" stroke-width="2.5"/>
            <!-- Route arc -->
            <path data-geo-arc="1" d="${curveD}" fill="none" stroke="#d9462f" stroke-width="5.5" stroke-dasharray="12 8" stroke-linecap="round"/>
            <!-- Origin & Destination pins -->
            <circle cx="${fromPt.x}" cy="${fromPt.y}" r="13" fill="#2e9e7e" stroke="#181818" stroke-width="3.5"/>
            <rect x="${fromPt.x - 86}" y="${fromPt.y + 22}" width="172" height="38" rx="8" fill="#ffffff" stroke="#181818" stroke-width="2.5"/>
            <text x="${fromPt.x}" y="${fromPt.y + 47}" text-anchor="middle" font-family="TimelineSans,sans-serif" font-size="20" font-weight="800" fill="#181818">${esc(fromPt.label)}</text>
            <circle cx="${toPt.x}" cy="${toPt.y}" r="13" fill="#d9462f" stroke="#181818" stroke-width="3.5"/>
            <rect x="${toPt.x - 86}" y="${toPt.y + 22}" width="172" height="38" rx="8" fill="#181818" stroke="#181818" stroke-width="2.5"/>
            <text x="${toPt.x}" y="${toPt.y + 47}" text-anchor="middle" font-family="TimelineSans,sans-serif" font-size="20" font-weight="800" fill="#ffffff">${esc(toPt.label)}</text>
            <!-- Moving tracer dot -->
            <circle data-geo-dot="1" cx="${fromPt.x}" cy="${fromPt.y}" r="9" fill="#f3d55b" stroke="#181818" stroke-width="3"/>
          </svg>
        </div>
        <div class="geo-caption-bar">
          <span>${esc(ov.captionLeft || "")}</span>
          <span style="color:#d9462f;">${esc(ov.captionRight || "")}</span>
        </div>
      </div>`;
  } else if (ov.type === "ledger_card") {
    const rowsHtml = (ov.rows || [])
      .map(
        (r, i) => `
      <div class="ledger-row ${r.flagged ? "flagged" : ""}" data-ledger-row="${i}">
        <div>
          <span class="ledger-row-name">${esc(r.name)}</span>
          ${r.note ? `<span class="ledger-row-note">${esc(r.note)}</span>` : ""}
        </div>
        <div class="ledger-row-amt">
          ${esc(r.amount)}
          ${
            r.flagged
              ? `<svg class="ledger-circle-svg" viewBox="0 0 220 74" preserveAspectRatio="none"><path data-ledger-circle="${i}" d="M 18 37 C 14 10 202 6 206 37 C 210 66 16 68 18 37" fill="none" stroke="#d9462f" stroke-width="5" stroke-linecap="round"/></svg>`
              : ""
          }
        </div>
      </div>`
      )
      .join("");
    shell.innerHTML = `
      <div class="ledger-win">
        <div class="ledger-head">
          <div class="ledger-title">${esc(ov.title || "成本与收益账单")}</div>
          <div class="ledger-serial">${esc(ov.serial || "NO. 2026-001")}</div>
        </div>
        <div class="ledger-rows">${rowsHtml}</div>
        <div class="ledger-total">
          <div class="ledger-total-label">${esc(ov.totalLabel || "最终账面落差")}</div>
          <div class="ledger-total-val">${esc(ov.totalValue || "")}</div>
        </div>
      </div>`;
  } else if (ov.type === "vs_table") {
    const rowsHtml = (ov.rows || [])
      .map(
        (r, i) => `
      <div class="vs-row" data-vrow="${i}" style="opacity:0;">
        <div class="vs-cell dim">${esc(r.dim)}</div>
        <div class="vs-cell"><span class="vs-mark ${r.aOk ? "ok" : "bad"}">${r.aOk ? "✓" : "✗"}</span><span>${esc(r.aText)}</span></div>
        <div class="vs-cell"><span class="vs-mark ${r.bOk ? "ok" : "bad"}">${r.bOk ? "✓" : "✗"}</span><span>${esc(r.bText)}</span></div>
      </div>`
      )
      .join("");
    shell.innerHTML = `
      <div class="arch-card vs-table-win">
        <div class="vs-table-title">${esc(ov.title || "核心参数横评对比")}</div>
        <div class="vs-grid">
          <div class="vs-row head">
            <div class="vs-cell dim">对比维度</div>
            <div class="vs-cell head-a">${esc(ov.colA || "传统方案")}</div>
            <div class="vs-cell head-b">${esc(ov.colB || "新方案")}</div>
          </div>
          ${rowsHtml}
        </div>
      </div>`;
  } else if (ov.type === "stamp_verdict") {
    shell.innerHTML = `
      <div class="arch-card stamp-win" data-stamp-card="1">
        <div class="stamp-eyebrow">${esc(ov.eyebrow || "FACT CHECK · 反转核验")}</div>
        <div class="stamp-claim-wrap">
          <span>${esc(ov.claim || "")}</span>
          <div class="stamp-strike-line" data-stamp-strike="1"></div>
        </div>
        <div class="stamp-seal" data-stamp-seal="1">${esc(ov.stampText || "反转")}</div>
        <div class="stamp-truth" data-stamp-truth="1">${esc(ov.truth || "")}</div>
      </div>`;
  } else if (ov.type === "fee_receipt") {
    shell.innerHTML = `
      <div class="arch-card fee-receipt-win" data-fee-card="1">
        <div class="fee-head">
          <div>
            <div class="fee-eyebrow">${esc(ov.eyebrow || "EARLY MOBILE ERA")}</div>
            <div class="fee-title">${esc(ov.title || "早期手机通信资费单")}</div>
          </div>
          <div class="fee-warn-pill">${esc(ov.warnTag || "资费痛点")}</div>
        </div>
        <div class="fee-rows">
          <div class="fee-row" data-fee-row="0">
            <div class="fee-row-left">
              <svg width="42" height="42" viewBox="0 0 42 42" aria-hidden="true">
                <rect x="4" y="4" width="34" height="34" rx="9" fill="#fff4f1" stroke="#181818" stroke-width="2.5"/>
                <path d="M14 13 C14 21 21 28 29 28 L31 24 L26 22 L24 24 C20 22 18 20 17 16 L19 14 L17 9 Z" fill="#d9462f" stroke="#181818" stroke-width="2" stroke-linejoin="round"/>
              </svg>
              <span class="fee-row-name">${esc(ov.callLabel || "打电话")}</span>
            </div>
            <div class="fee-row-price" data-fee-price="0">${esc(ov.callPrice || "-¥0.40 / 分钟")}</div>
          </div>
          <div class="fee-row" data-fee-row="1">
            <div class="fee-row-left">
              <svg width="42" height="42" viewBox="0 0 42 42" aria-hidden="true">
                <rect x="4" y="4" width="34" height="34" rx="9" fill="#fff4f1" stroke="#181818" stroke-width="2.5"/>
                <rect x="10" y="13" width="22" height="16" rx="3" fill="#ffffff" stroke="#181818" stroke-width="2.2"/>
                <path d="M11 14 L21 22 L31 14" fill="none" stroke="#d9462f" stroke-width="2.4" stroke-linecap="round"/>
              </svg>
              <span class="fee-row-name">${esc(ov.smsLabel || "发短信")}</span>
            </div>
            <div class="fee-row-price" data-fee-price="1">${esc(ov.smsPrice || "-¥0.10 / 条")}</div>
          </div>
        </div>
        <div class="fee-alert-bar" data-fee-alert="1">
          <span class="fee-alert-label">${esc(ov.totalLabel || "通信成本持续扣费")}</span>
          <div class="fee-alert-amt-wrap">
            <span class="fee-alert-amt" data-fee-total="1">-¥0.00</span>
            <div class="fee-slash-line" data-fee-slash="1"></div>
          </div>
        </div>
        <div class="fee-break-pill" data-fee-break="1">${esc(ov.breakText || "流量免费破局")}</div>
      </div>`;
  } else if (ov.type === "insight_banner") {
    shell.classList.add("top-right-float");
    shell.innerHTML = `
      <div class="arch-card insight-card" data-insight-card="1">
        <div class="insight-eyebrow">${esc(ov.eyebrow || "FIRST MOVER · 敏锐嗅觉")}</div>
        <div class="insight-quote">${renderHighlightText(ov.quote || "“手机时代的 QQ”", "ins-0", ov.highlights)}</div>
        <div class="insight-foot">
          <span class="insight-brand">${esc(ov.brand || "小米 Xiaomi")}</span>
          <span class="insight-chip" data-insight-chip="1">${esc(ov.chip || "推出 米聊 ➔")}</span>
        </div>
      </div>`;
  } else if (ov.type === "rank_climb_3d") {
    shell.style.perspective = "1350px";
    shell.innerHTML = `
      <div class="arch-card rank-win" data-rank-card="1">
        <div class="rank-head">
          <div>
            <div class="rank-eyebrow">${esc(ov.eyebrow || "APP STORE · 社交免费榜")}</div>
            <div class="rank-title">${esc(ov.title || "移动社交排行榜争霸")}</div>
          </div>
          <div class="rank-sprint-box">
            <div class="rank-sprint-meta"><span>上线冲刺周期</span><strong data-rank-month="1">1 个月</strong></div>
            <div class="rank-sprint-bar"><div class="rank-sprint-fill" data-rank-fill="1"></div></div>
          </div>
        </div>
        <div class="rank-slots">
          <div class="rank-row secondary-slot">
            <span class="rank-num muted-num">#1</span>
            <span class="rank-app muted-app">${esc(ov.top1Name || "早期移动通讯应用")}</span>
            <span class="rank-tag muted">背景参照</span>
          </div>
          <div class="rank-row slot2-wrap">
            <div class="rank-row-base" data-rank-old2="1">
              <span class="rank-num muted-num">#2</span>
              <span class="rank-app muted-app">${esc(ov.old2Name || "传统社交客户端")}</span>
              <span class="rank-tag muted">原第二名</span>
            </div>
            <div class="rank-row-challenger" data-rank-mitalk="1">
              <div class="rank-hero-bar"></div>
              <span class="rank-num orange">#2</span>
              <div class="rank-hero-text">
                <span class="rank-hero-micro">FOCUS CHALLENGER // 180-DAY SPRINT</span>
                <span class="rank-app hero-app">${esc(ov.challengerName || "米聊 MiTalk")}</span>
              </div>
              <span class="rank-tag orange">${esc(ov.challengerBadge || "半年飙升第二")}</span>
            </div>
          </div>
          <div class="rank-row secondary-slot">
            <span class="rank-num muted-num">#3</span>
            <span class="rank-app muted-app">${esc(ov.top3Name || "手机通讯录工具")}</span>
            <span class="rank-tag muted">次要分支</span>
          </div>
        </div>
      </div>`;
  } else if (ov.type === "acquaintance_split") {
    shell.innerHTML = `
      <div class="acq-layout" data-acq-wrap="1">
        <div class="arch-card acq-bridge" data-acq-bridge="1">
          <div class="acq-node phone-node">
            <span class="acq-node-tag">REAL ID</span>
            <strong>${esc(ov.leftNode || "手机号码")}</strong>
          </div>
          <div class="acq-link-track">
            <div class="acq-link-fill" data-acq-line="1"></div>
            <span class="acq-link-pill" data-acq-pill="1">${esc(ov.bridgeLabel || "✓ 熟人一键加微信")}</span>
          </div>
          <div class="acq-node wechat-node">
            <span class="acq-node-tag">WECHAT</span>
            <strong>${esc(ov.rightNode || "微信好友")}</strong>
          </div>
        </div>
        <div class="acq-cols">
          <div class="arch-card acq-col-card low-minimal" data-acq-left="1">
            <div class="acq-col-head">
              <span class="acq-col-title minimal-title">${esc(ov.leftTitle || "QQ 空间")}</span>
              <span class="acq-col-badge neutral">${esc(ov.leftBadge || "开放式广场")}</span>
            </div>
            <div class="acq-diagram">
              <svg width="240" height="176" viewBox="0 0 260 190" aria-hidden="true">
                <circle cx="130" cy="95" r="16" fill="#687280"/>
                <line x1="130" y1="72" x2="130" y2="24" stroke="#858e9b" stroke-width="2.2" stroke-dasharray="5 5"/>
                <line x1="130" y1="118" x2="130" y2="166" stroke="#858e9b" stroke-width="2.2" stroke-dasharray="5 5"/>
                <line x1="106" y1="95" x2="42" y2="95" stroke="#858e9b" stroke-width="2.2" stroke-dasharray="5 5"/>
                <line x1="154" y1="95" x2="218" y2="95" stroke="#858e9b" stroke-width="2.2" stroke-dasharray="5 5"/>
                <circle cx="130" cy="20" r="6" fill="#eef1f4" stroke="#687280" stroke-width="2"/>
                <circle cx="130" cy="170" r="6" fill="#eef1f4" stroke="#687280" stroke-width="2"/>
                <circle cx="38" cy="95" r="6" fill="#eef1f4" stroke="#687280" stroke-width="2"/>
                <circle cx="222" cy="95" r="6" fill="#eef1f4" stroke="#687280" stroke-width="2"/>
              </svg>
            </div>
            <div class="acq-col-caption minimal-caption">${esc(ov.leftCaption || "面向泛关系公开广播")}</div>
          </div>
          <div class="arch-card acq-col-card emerald hero-detail" data-acq-right="1">
            <div class="acq-hero-band">
              <span>CORE FOCUS // 真实熟人私密图谱</span>
              <span>VERIFIED · 100%</span>
            </div>
            <div class="acq-hero-inner">
              <div class="acq-col-head">
                <span class="acq-col-title hero-title">${esc(ov.rightTitle || "朋友圈")}</span>
                <span class="acq-col-badge green">${esc(ov.rightBadge || "熟人私密圈")}</span>
              </div>
              <div class="acq-diagram">
                <svg width="268" height="190" viewBox="0 0 260 190" aria-hidden="true">
                  <circle cx="130" cy="95" r="78" fill="#e1f8ee" stroke="#0ca868" stroke-width="4.5"/>
                  <circle cx="130" cy="95" r="52" fill="#f5fef9" stroke="#0ca868" stroke-width="2.5" stroke-dasharray="6 4"/>
                  <circle cx="130" cy="95" r="22" fill="#0ca868" stroke="#111111" stroke-width="3.5"/>
                  <circle cx="130" cy="43" r="10.5" fill="#ffffff" stroke="#111111" stroke-width="3"/>
                  <circle cx="175" cy="69" r="10.5" fill="#ffffff" stroke="#111111" stroke-width="3"/>
                  <circle cx="175" cy="121" r="10.5" fill="#ffffff" stroke="#111111" stroke-width="3"/>
                  <circle cx="130" cy="147" r="10.5" fill="#ffffff" stroke="#111111" stroke-width="3"/>
                  <circle cx="85" cy="121" r="10.5" fill="#ffffff" stroke="#111111" stroke-width="3"/>
                  <circle cx="85" cy="69" r="10.5" fill="#ffffff" stroke="#111111" stroke-width="3"/>
                </svg>
              </div>
              <div class="acq-hero-foot">
                <span class="acq-col-caption hero-caption">${esc(ov.rightCaption || "真实熟人互信闭环")}</span>
                <span class="acq-micro-spec">GRAPH DEPTH // 2-LAYER TRUST</span>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  } else if (ov.type === "finale_trio_stamp") {
    shell.classList.add("top-band-finale");
    const cards = ov.cards || [
      { label: "朋友交流", kind: "chat" },
      { label: "打电话", kind: "call" },
      { label: "发短信", kind: "sms" },
    ];
    const iconSvg = (kind) => {
      if (kind === "call") {
        return `<svg width="48" height="48" viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40" rx="11" fill="#eef8f4" stroke="#181818" stroke-width="2.6"/><path d="M16 15 C16 24 24 32 33 32 L35 27 L29 25 L27 27 C23 25 21 23 19 19 L21 17 L19 12 Z" fill="#2e9e7e" stroke="#181818" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
      }
      if (kind === "sms") {
        return `<svg width="48" height="48" viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40" rx="11" fill="#eef8f4" stroke="#181818" stroke-width="2.6"/><rect x="11" y="15" width="26" height="18" rx="3" fill="#ffffff" stroke="#181818" stroke-width="2.4"/><path d="M12 16 L24 25 L36 16" fill="none" stroke="#2e9e7e" stroke-width="2.6" stroke-linecap="round"/></svg>`;
      }
      return `<svg width="48" height="48" viewBox="0 0 48 48"><rect x="4" y="4" width="40" height="40" rx="11" fill="#eef8f4" stroke="#181818" stroke-width="2.6"/><circle cx="20" cy="22" r="8" fill="#2e9e7e" stroke="#181818" stroke-width="2.3"/><circle cx="29" cy="26" r="7" fill="#ffffff" stroke="#181818" stroke-width="2.3"/></svg>`;
    };
    const trioHtml = cards
      .map(
        (c, idx) => `
      <div class="arch-card trio-item" data-trio-idx="${idx}" style="opacity:0;">
        ${iconSvg(c.kind)}
        <div class="trio-text">
          <div class="trio-name">${esc(c.label)}</div>
          <div class="trio-free-tag" data-trio-tag="${idx}">¥0 免费</div>
        </div>
      </div>`
      )
      .join("");
    shell.innerHTML = `
      <div class="finale-top-bar" data-finale-wrap="1">
        <div class="trio-row">${trioHtml}</div>
        <div class="finale-green-stamp" data-finale-stamp="1">
          <span class="stamp-sub">WECHAT ERA</span>
          <strong>${esc(ov.stampText || "全部免费 · ¥0")}</strong>
        </div>
      </div>`;
  }

  return shell;
}

export function createOverlayController(overlays, container, dateHud, stage3d) {
  container.innerHTML = "";
  const items = (overlays || []).map((ov) => {
    const el = buildOverlayDom(ov);
    container.appendChild(el);
    return { cfg: ov, el };
  });

  function update(time) {
    let activeBlur = 0;
    let activeDate = "";

    for (const item of items) {
      const ov = item.cfg;
      const start = Number(ov.start || 0);
      const end = Number(ov.end || start + 3);
      const enterDur = Number(ov.enterDur ?? 0.30);
      const exitDur = Number(ov.exitDur ?? 0.24);

      if (time < start - 0.02 || time > end + 0.02) {
        item.el.style.opacity = "0";
        item.el.style.visibility = "hidden";
        continue;
      }

      item.el.style.visibility = "visible";
      const inP = easeOutCubic(phase(time, start, enterDur));
      const outP = exitDur <= 0 ? 1 : time > end - exitDur ? 1 - easeOutCubic(phase(time, end - exitDur, exitDur)) : 1;
      const vis = clamp(Math.min(inP, outP), 0, 1);

      item.el.style.opacity = vis.toFixed(4);
      if (ov.enterMode === "portal_zoom") {
        const sc = 0.16 + 0.84 * inP;
        item.el.style.transform = `translate3d(0, ${((1 - inP) * 18).toFixed(2)}px, 0) scale(${sc.toFixed(4)})`;
      } else {
        const scale =
          ov.type === "workflow_dark" || ov.type === "split_contrast" || ov.type === "finale_trio_stamp" || ov.type === "insight_banner"
            ? 1
            : 0.94 + 0.06 * inP;
        const ty =
          ov.type === "workflow_dark" || ov.type === "split_contrast" || ov.type === "finale_trio_stamp"
            ? 0
            : (1 - inP) * 26;
        item.el.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      }

      const blurWeight = ov.blurStrength ?? 1;
      let localBlur = vis * blurWeight;
      if (ov.type === "rank_climb_3d" && Number.isFinite(Number(ov.tiltAt))) {
        const tp = easeInOutCubic(phase(time, Number(ov.tiltAt), Number(ov.tiltDur ?? 1.1)));
        localBlur *= 1 - tp;
      }
      if (
        !ov.noBlur &&
        ov.type !== "workflow_dark" &&
        ov.type !== "split_contrast" &&
        ov.type !== "mosaic_finale" &&
        ov.type !== "insight_banner" &&
        ov.type !== "finale_trio_stamp"
      ) {
        activeBlur = Math.max(activeBlur, localBlur);
      }
      if (vis > 0.15 && ov.dateLabel) {
        activeDate = ov.dateLabel;
      }

      // Highlight sweep animation (documents & dialogues)
      if (Array.isArray(ov.highlights)) {
        for (const hl of ov.highlights) {
          const wrap = item.el.querySelector(`[data-hl="${hl.id}"] .hl-bg`);
          if (!wrap) continue;
          const hp = easeOutCubic(phase(time, Number(hl.start ?? start + 0.4), Number(hl.duration ?? 0.45)));
          wrap.style.transform = `scaleX(${hp.toFixed(4)})`;
        }
      }

      // Browser progress bars
      if (ov.type === "browser" && Array.isArray(ov.cards)) {
        ov.cards.forEach((c, idx) => {
          const bar = item.el.querySelector(`[data-bar-idx="${idx}"]`);
          const pctEl = item.el.querySelector(`[data-pct-idx="${idx}"]`);
          const bp = easeOutCubic(phase(time, start + 0.35 + idx * 0.2, 1.1));
          const target = clamp(Number(c.pct ?? 0), 0, 100);
          if (bar) bar.style.width = `${(target * bp).toFixed(1)}%`;
          if (pctEl) pctEl.textContent = `${(target * bp).toFixed(c.decimals ?? 1)}%`;
        });
      }

      // Matryoshka cascading stack
      if (ov.type === "matryoshka_stack") {
        const layers = ov.layers || [];
        const step = Number(ov.stepInterval || 0.24);
        layers.forEach((_, idx) => {
          const card = item.el.querySelector(`[data-matry-idx="${idx}"]`);
          if (!card) return;
          const lp = phase(time, start + idx * step, 0.32);
          const sc = 0.86 + 0.14 * easeOutBack(lp, 1.3);
          card.style.opacity = clamp(lp * 2.5).toFixed(4);
          card.style.transform = `translate(-50%, -50%) scale(${sc.toFixed(4)})`;
        });
        const lockEl = item.el.querySelector('[data-matry-lock="1"]');
        if (lockEl) {
          const lp = phase(time, start + layers.length * step + 0.12, 0.34);
          const sc = 0.72 + 0.28 * easeOutBack(lp, 1.8);
          lockEl.style.opacity = clamp(lp * 3).toFixed(4);
          lockEl.style.transform = `translate(-50%, -50%) scale(${sc.toFixed(4)})`;
        }
      }

      // Architecture merge slot swaps
      if (ov.type === "architecture_merge" && Array.isArray(ov.slots)) {
        ov.slots.forEach((s, idx) => {
          const oldCard = item.el.querySelector(`[data-slot-old="${idx}"]`);
          const newCard = item.el.querySelector(`[data-slot-new="${idx}"]`);
          const swapAt = Number(s.swapAt ?? start + 0.65 + idx * 0.72);
          const sp = easeOutCubic(phase(time, swapAt, 0.42));
          if (oldCard) {
            oldCard.style.opacity = (1 - sp).toFixed(4);
            oldCard.style.transform = `translate3d(0, ${(sp * 42).toFixed(1)}px, 0)`;
          }
          if (newCard) {
            newCard.style.opacity = sp.toFixed(4);
            newCard.style.transform = `translate3d(0, ${((1 - sp) * -42).toFixed(1)}px, 0)`;
          }
        });
      }

      // Scale bar growth
      if (ov.type === "scale_bar") {
        const bp = easeOutCubic(phase(time, start + 0.3, Math.max(0.8, end - start - 0.9)));
        const fill = item.el.querySelector('[data-scale-fill="1"]');
        const num = item.el.querySelector('[data-scale-num="1"]');
        if (fill) fill.style.width = `${(clamp(Number(ov.fillRatio ?? 0.85)) * bp * 100).toFixed(2)}%`;
        if (num && Number.isFinite(ov.targetNum)) {
          const val = Math.round(ov.targetNum * bp);
          num.textContent = val.toLocaleString("en-US") + (ov.suffix || "");
        }
      }

      // Split contrast progress bar
      if (ov.type === "split_contrast") {
        const bp = easeOutCubic(phase(time, start + 0.35, Math.max(0.8, end - start - 0.8)));
        const fill = item.el.querySelector('[data-split-bar="1"]');
        if (fill) fill.style.width = `${(bp * 100).toFixed(1)}%`;
      }

      // Image / video evaluation zoom & callout ring
      if (ov.type === "image_eval") {
        const zp = easeOutCubic(phase(time, start + 0.35, Math.max(0.8, end - start - 0.7)));
        const media = item.el.querySelector('[data-eval-zoom="1"]');
        if (media) {
          const targetZoom = Number(ov.zoom ?? 1.18);
          const sc = 1 + (targetZoom - 1) * zp;
          media.style.transform = `scale(${sc.toFixed(4)})`;
        }
        const ring = item.el.querySelector('[data-eval-ring="1"]');
        if (ring) {
          const rp = easeOutBack(phase(time, start + 0.55, 0.42), 1.4);
          ring.style.opacity = clamp(rp * 2).toFixed(4);
          ring.style.transform = `translate(-50%,-50%) scale(${Math.max(0.01, rp).toFixed(4)})`;
        }
      }

      // Bar chart deterministic growth
      if (ov.type === "bar_chart" && Array.isArray(ov.bars)) {
        const maxV = Math.max(...ov.bars.map((b) => Number(b.value || 0)), 1);
        ov.bars.forEach((b, idx) => {
          const bp = easeOutCubic(phase(time, start + 0.25 + idx * 0.14, 0.75));
          const rect = item.el.querySelector(`[data-brect="${idx}"]`);
          const valEl = item.el.querySelector(`[data-bval="${idx}"]`);
          const hPct = clamp((Number(b.value || 0) / maxV) * 84, 4, 88) * bp;
          if (rect) rect.style.height = `${hPct.toFixed(1)}%`;
          if (valEl) valEl.textContent = `${Math.round(Number(b.value || 0) * bp).toLocaleString("en-US")}${b.suffix || ""}`;
        });
      }

      // Pie chart deterministic radial sweep
      if (ov.type === "pie_chart" && Array.isArray(ov.slices)) {
        const pp = easeOutCubic(phase(time, start + 0.25, Math.max(0.9, (end - start) * 0.55)));
        ov.slices.forEach((_, idx) => {
          const c = item.el.querySelector(`[data-pie-idx="${idx}"]`);
          if (!c) return;
          const len = Number(c.dataset.pieLen || 0);
          const circ = Number(c.dataset.pieCirc || 930);
          c.setAttribute("stroke-dasharray", `${(len * pp).toFixed(2)} ${circ.toFixed(2)}`);
        });
      }

      // Line chart deterministic stroke reveal + rolling big number
      if (ov.type === "line_chart") {
        const lp = easeOutCubic(phase(time, start + 0.25, Math.max(0.9, end - start - 0.7)));
        const path = item.el.querySelector('[data-line-path="1"]');
        if (path && typeof path.getTotalLength === "function") {
          const totalL = path.getTotalLength();
          path.style.strokeDasharray = String(totalL);
          path.style.strokeDashoffset = String(totalL * (1 - lp));
        }
        const pts = ov.points || [];
        pts.forEach((_, idx) => {
          const dot = item.el.querySelector(`[data-ldot="${idx}"]`);
          if (!dot) return;
          const thresh = pts.length > 1 ? idx / (pts.length - 1) : 0;
          dot.setAttribute("opacity", lp >= thresh ? "1" : "0");
        });
        const numEl = item.el.querySelector('[data-line-num="1"]');
        if (numEl && Number.isFinite(ov.targetNum)) {
          numEl.textContent = Math.round(Number(ov.targetNum) * lp).toLocaleString("en-US") + (ov.suffix || "");
        }
      }

      // Multi-ref merge / split leaf staggered entrance
      if (ov.type === "multi_ref_merge" && Array.isArray(ov.leaves)) {
        ov.leaves.forEach((_, idx) => {
          const lf = item.el.querySelector(`[data-tree-leaf="${idx}"]`);
          if (!lf) return;
          const lp = easeOutCubic(phase(time, start + 0.22 + idx * 0.16, 0.36));
          lf.style.opacity = lp.toFixed(4);
          lf.style.transform = `translate3d(${((1 - lp) * (ov.direction === "split" ? 26 : -26)).toFixed(1)}px, 0, 0)`;
        });
      }

      // Mosaic finale gentle pop
      if (ov.type === "mosaic_finale") {
        const badge = item.el.querySelector('[data-finale-badge="1"]');
        if (badge) {
          const bp = easeOutBack(phase(time, start + 0.2, 0.55), 1.35);
          badge.style.transform = `scale(${Math.max(0.01, bp).toFixed(4)})`;
        }
      }

      // Person Versus slide-in + center VS bolt pop
      if (ov.type === "person_versus") {
        const lp = easeOutCubic(phase(time, start + 0.1, 0.42));
        const lEl = item.el.querySelector('[data-vs-left="1"]');
        const rEl = item.el.querySelector('[data-vs-right="1"]');
        const bEl = item.el.querySelector('[data-vs-bolt="1"]');
        if (lEl) lEl.style.transform = `translate3d(${((1 - lp) * -48).toFixed(1)}px, 0, 0)`;
        if (rEl) rEl.style.transform = `translate3d(${((1 - lp) * 48).toFixed(1)}px, 0, 0)`;
        if (bEl) {
          const bp = easeOutBack(phase(time, start + 0.35, 0.38), 1.8);
          bEl.style.transform = `scale(${Math.max(0.01, bp).toFixed(4)})`;
        }
      }

      // Geo Route arc trace + tracer dot
      if (ov.type === "geo_route") {
        const gp = easeOutCubic(phase(time, start + 0.28, Math.max(0.9, end - start - 0.85)));
        const arc = item.el.querySelector('[data-geo-arc="1"]');
        const dot = item.el.querySelector('[data-geo-dot="1"]');
        if (arc && typeof arc.getTotalLength === "function") {
          const L = arc.getTotalLength();
          const pt = arc.getPointAtLength(L * gp);
          if (dot) {
            dot.setAttribute("cx", pt.x.toFixed(1));
            dot.setAttribute("cy", pt.y.toFixed(1));
          }
        }
      }

      // Ledger red circle draw
      if (ov.type === "ledger_card" && Array.isArray(ov.rows)) {
        ov.rows.forEach((r, idx) => {
          if (!r.flagged) return;
          const pEl = item.el.querySelector(`[data-ledger-circle="${idx}"]`);
          if (pEl && typeof pEl.getTotalLength === "function") {
            const L = pEl.getTotalLength();
            const cp = easeOutCubic(phase(time, Number(ov.circleAt ?? start + 0.7), 0.52));
            pEl.style.strokeDasharray = String(L);
            pEl.style.strokeDashoffset = String(L * (1 - cp));
          }
        });
      }

      // VS Table staggered rows
      if (ov.type === "vs_table" && Array.isArray(ov.rows)) {
        ov.rows.forEach((_, idx) => {
          const row = item.el.querySelector(`[data-vrow="${idx}"]`);
          if (!row) return;
          const rp = easeOutCubic(phase(time, start + 0.25 + idx * 0.26, 0.36));
          row.style.opacity = rp.toFixed(4);
          row.style.transform = `translate3d(0, ${((1 - rp) * 16).toFixed(1)}px, 0)`;
        });
      }

      // Stamp Verdict strike + slam + shake + reveal truth
      if (ov.type === "stamp_verdict") {
        const strikeAt = Number(ov.strikeAt ?? start + 0.55);
        const stampAt = Number(ov.stampAt ?? strikeAt + 0.38);
        const sp = easeOutCubic(phase(time, strikeAt, 0.36));
        const strike = item.el.querySelector('[data-stamp-strike="1"]');
        if (strike) strike.style.transform = `scaleX(${sp.toFixed(4)})`;

        const seal = item.el.querySelector('[data-stamp-seal="1"]');
        const stampP = phase(time, stampAt, 0.28);
        if (seal) {
          if (stampP <= 0) {
            seal.style.opacity = "0";
          } else {
            const sc = 2.35 - 1.35 * easeOutBack(stampP, 1.15);
            seal.style.opacity = clamp(stampP * 3).toFixed(4);
            seal.style.transform = `rotate(-12deg) scale(${Math.max(0.85, sc).toFixed(4)})`;
          }
        }

        // Deterministic micro-shake right at stamp impact
        const card = item.el.querySelector('[data-stamp-card="1"]');
        if (card) {
          const shakeP = phase(time, stampAt + 0.16, 0.28);
          if (shakeP > 0 && shakeP < 1) {
            const amp = (1 - shakeP) * 9;
            const dx = Math.sin(shakeP * Math.PI * 6) * amp;
            const dy = Math.cos(shakeP * Math.PI * 5) * amp * 0.6;
            card.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
          } else {
            card.style.transform = "none";
          }
        }

        const truth = item.el.querySelector('[data-stamp-truth="1"]');
        if (truth) {
          const tp = easeOutCubic(phase(time, stampAt + 0.34, 0.42));
          truth.style.opacity = tp.toFixed(4);
          truth.style.transform = `translate3d(0, ${((1 - tp) * 18).toFixed(1)}px, 0)`;
        }
      }

      // Fee Receipt (Portal Zoom -> Intra-shot Call/SMS micro-replacement -> Red pulse -> Green slash & fold back to 3D)
      if (ov.type === "fee_receipt") {
        const callAt = Number(ov.callAt ?? start + 0.85);
        const smsAt = Number(ov.smsAt ?? start + 2.25);
        const pulseAt = Number(ov.pulseAt ?? start + 3.85);
        const slashAt = Number(ov.slashAt ?? end - 1.15);
        const foldAt = Number(ov.foldAt ?? end - 0.52);

        const r0 = item.el.querySelector('[data-fee-row="0"]');
        const r1 = item.el.querySelector('[data-fee-row="1"]');
        const p0 = easeOutBack(phase(time, callAt, 0.36), 1.35);
        const p1 = easeOutBack(phase(time, smsAt, 0.36), 1.35);
        if (r0) {
          r0.classList.toggle("active", time >= callAt);
          r0.style.transform = `scale(${(0.97 + 0.03 * Math.min(1, p0)).toFixed(4)})`;
        }
        if (r1) {
          r1.classList.toggle("active", time >= smsAt);
          r1.style.transform = `scale(${(0.97 + 0.03 * Math.min(1, p1)).toFixed(4)})`;
        }

        const totalEl = item.el.querySelector('[data-fee-total="1"]');
        if (totalEl) {
          const accP = easeOutCubic(phase(time, callAt, Math.max(0.8, pulseAt - callAt + 0.7)));
          const val = (accP * Number(ov.maxFee ?? 18.6)).toFixed(2);
          totalEl.textContent = `-¥${val}`;
        }

        const alertBar = item.el.querySelector('[data-fee-alert="1"]');
        if (alertBar) {
          const jp = phase(time, pulseAt, 0.55);
          if (jp > 0 && jp < 1) {
            const dx = Math.sin(jp * Math.PI * 8) * (1 - jp) * 6;
            alertBar.style.transform = `translate3d(${dx.toFixed(1)}px, 0, 0) scale(${(1 + Math.sin(jp * Math.PI) * 0.03).toFixed(4)})`;
          } else {
            alertBar.style.transform = "none";
          }
        }

        const slash = item.el.querySelector('[data-fee-slash="1"]');
        const sp = easeOutCubic(phase(time, slashAt, 0.30));
        if (slash) slash.style.transform = `rotate(-14deg) scaleX(${sp.toFixed(4)})`;

        const breakPill = item.el.querySelector('[data-fee-break="1"]');
        if (breakPill) {
          const bp = easeOutBack(phase(time, slashAt + 0.12, 0.32), 1.65);
          breakPill.style.opacity = clamp(bp * 2.5).toFixed(4);
          breakPill.style.transform = `translateX(-50%) scale(${Math.max(0.01, bp).toFixed(4)})`;
        }

        const card = item.el.querySelector('[data-fee-card="1"]');
        if (card) {
          const fp = easeInOutCubic(phase(time, foldAt, Math.max(0.2, end - foldAt)));
          if (fp > 0) {
            card.style.transform = `perspective(1100px) translate3d(0, ${(fp * 180).toFixed(1)}px, 0) rotateX(${(fp * 58).toFixed(1)}deg) scale(${(1 - fp * 0.76).toFixed(4)})`;
          } else {
            card.style.transform = "none";
          }
        }
      }

      // Insight Banner (Xiaomi floating insight + MiTalk slide-down morph)
      if (ov.type === "insight_banner") {
        const card = item.el.querySelector('[data-insight-card="1"]');
        const chip = item.el.querySelector('[data-insight-chip="1"]');
        const enter = easeOutBack(phase(time, start, 0.38), 1.4);
        const morphP = easeInOutCubic(phase(time, end - 0.45, 0.45));
        if (card) {
          card.style.transform = `translate3d(${((1 - enter) * 44 - morphP * 240).toFixed(1)}px, ${(morphP * 190).toFixed(1)}px, 0) scale(${(Math.max(0.01, enter) * (1 + morphP * 0.12)).toFixed(4)})`;
        }
        if (chip) {
          const cp = easeOutBack(phase(time, start + 0.55, 0.34), 1.6);
          chip.style.opacity = clamp(cp * 2).toFixed(4);
          chip.style.transform = `scale(${Math.max(0.01, cp).toFixed(4)})`;
        }
      }

      // Rank Climb 2D -> 2D-to-3D Tilt-Back Throne Transition
      if (ov.type === "rank_climb_3d") {
        const sprintStart = Number(ov.sprintStart ?? start + 0.25);
        const slamAt = Number(ov.slamAt ?? start + 1.85);
        const tiltAt = Number(ov.tiltAt ?? end - 1.35);
        const tiltDur = Number(ov.tiltDur ?? 1.25);

        const sprintP = easeOutCubic(phase(time, sprintStart, Math.max(0.4, slamAt - sprintStart)));
        const fill = item.el.querySelector('[data-rank-fill="1"]');
        const mTxt = item.el.querySelector('[data-rank-month="1"]');
        if (fill) fill.style.width = `${(sprintP * 100).toFixed(1)}%`;
        if (mTxt) mTxt.textContent = `${Math.max(1, Math.round(1 + sprintP * 5))} 个月`;

        const climbP = phase(time, slamAt - 0.26, 0.28);
        const old2 = item.el.querySelector('[data-rank-old2="1"]');
        const mitalk = item.el.querySelector('[data-rank-mitalk="1"]');
        if (old2) {
          const op = easeOutCubic(climbP);
          old2.style.opacity = (1 - op).toFixed(4);
          old2.style.transform = `translate3d(0, ${(op * 36).toFixed(1)}px, 0)`;
        }
        if (mitalk) {
          const mp = easeOutBack(climbP, 1.55);
          mitalk.style.opacity = clamp(climbP * 3).toFixed(4);
          mitalk.style.transform = `translate3d(0, ${((1 - mp) * 96).toFixed(1)}px, 0)`;
        }

        const card = item.el.querySelector('[data-rank-card="1"]');
        if (card) {
          const shakeP = phase(time, slamAt, 0.30);
          const tp = easeInOutCubic(phase(time, tiltAt, tiltDur));
          let dx = 0;
          let dy = 0;
          if (shakeP > 0 && shakeP < 1) {
            const amp = (1 - shakeP) * 9;
            dx = Math.sin(shakeP * Math.PI * 7) * amp;
            dy = Math.cos(shakeP * Math.PI * 6) * amp * 0.65;
          }
          if (tp > 0) {
            card.style.transformOrigin = "50% 88%";
            card.style.transform = `translate3d(${dx.toFixed(1)}px, ${(dy + tp * 235).toFixed(1)}px, 0) rotateX(${(tp * 68).toFixed(2)}deg) scale(${(1 - tp * 0.28).toFixed(4)})`;
            if (tp > 0.62) {
              item.el.style.opacity = clamp(1 - (tp - 0.62) / 0.38).toFixed(4);
            }
          } else {
            card.style.transform = dx || dy ? `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` : "none";
          }
        }
      }

      // Acquaintance Split (Ordered in-place replacement: Phone->WeChat bridge, then Qzone left, then Moments right, then inward fold)
      if (ov.type === "acquaintance_split") {
        const linkAt = Number(ov.linkAt ?? start + 0.35);
        const leftAt = Number(ov.leftAt ?? start + 2.4);
        const rightAt = Number(ov.rightAt ?? start + 4.1);
        const foldAt = Number(ov.foldAt ?? end - 0.6);

        const bridge = item.el.querySelector('[data-acq-bridge="1"]');
        const line = item.el.querySelector('[data-acq-line="1"]');
        const pill = item.el.querySelector('[data-acq-pill="1"]');
        const leftCol = item.el.querySelector('[data-acq-left="1"]');
        const rightCol = item.el.querySelector('[data-acq-right="1"]');
        const wrap = item.el.querySelector('[data-acq-wrap="1"]');

        const bp = easeOutBack(phase(time, start + 0.08, 0.38), 1.3);
        if (bridge) {
          bridge.style.opacity = clamp(bp * 2).toFixed(4);
          bridge.style.transform = `translate3d(0, ${((1 - bp) * -24).toFixed(1)}px, 0)`;
        }
        const lp = easeOutCubic(phase(time, linkAt, 0.55));
        if (line) line.style.width = `${(lp * 100).toFixed(1)}%`;
        if (pill) {
          const pp = easeOutBack(phase(time, linkAt + 0.32, 0.34), 1.6);
          pill.style.opacity = clamp(pp * 2.5).toFixed(4);
          pill.style.transform = `translate(-50%, -50%) scale(${Math.max(0.01, pp).toFixed(4)})`;
        }

        const cLeftP = easeOutBack(phase(time, leftAt, 0.42), 1.3);
        if (leftCol) {
          leftCol.style.opacity = clamp(cLeftP * 2.2).toFixed(4);
          leftCol.style.transform = `translate3d(${((1 - cLeftP) * -36).toFixed(1)}px, 0, 0)`;
        }

        const cRightP = easeOutBack(phase(time, rightAt, 0.42), 1.35);
        if (rightCol) {
          rightCol.style.opacity = clamp(cRightP * 2.2).toFixed(4);
          rightCol.style.transform = `translate3d(${((1 - cRightP) * 36).toFixed(1)}px, 0, 0)`;
        }

        const fp = easeInOutCubic(phase(time, foldAt, Math.max(0.2, end - foldAt)));
        if (wrap && fp > 0) {
          wrap.style.transform = `scale(${(1 - fp * 0.72).toFixed(4)}, ${(1 - fp * 0.45).toFixed(4)})`;
        } else if (wrap) {
          wrap.style.transform = "none";
        }
      }

      // Finale Trio Cards + Emerald FREE Stamp Slam
      if (ov.type === "finale_trio_stamp") {
        const cardTimes = ov.cardTimes || [start + 0.35, start + 1.25, start + 2.05];
        const stampAt = Number(ov.stampAt ?? start + 2.9);

        cardTimes.forEach((ct, idx) => {
          const el = item.el.querySelector(`[data-trio-idx="${idx}"]`);
          const tag = item.el.querySelector(`[data-trio-tag="${idx}"]`);
          if (el) {
            const cp = phase(time, Number(ct), 0.34);
            const sc = easeOutBack(cp, 1.65);
            el.style.opacity = clamp(cp * 3).toFixed(4);
            el.style.transform = `translate3d(0, ${((1 - sc) * -28).toFixed(1)}px, 0) scale(${Math.max(0.01, sc).toFixed(4)})`;
          }
          if (tag) {
            tag.classList.toggle("lit", time >= stampAt + 0.08);
          }
        });

        const stamp = item.el.querySelector('[data-finale-stamp="1"]');
        const sp = phase(time, stampAt, 0.28);
        if (stamp) {
          if (sp <= 0) {
            stamp.style.opacity = "0";
          } else {
            const sc = 2.35 - 1.35 * easeOutBack(sp, 1.2);
            stamp.style.opacity = clamp(sp * 3.2).toFixed(4);
            stamp.style.transform = `rotate(-10deg) scale(${Math.max(0.88, sc).toFixed(4)})`;
          }
        }

        const wrap = item.el.querySelector('[data-finale-wrap="1"]');
        if (wrap) {
          const shakeP = phase(time, stampAt + 0.14, 0.26);
          if (shakeP > 0 && shakeP < 1) {
            const amp = (1 - shakeP) * 7;
            wrap.style.transform = `translate3d(${(Math.sin(shakeP * Math.PI * 7) * amp).toFixed(1)}px, ${(Math.cos(shakeP * Math.PI * 6) * amp * 0.6).toFixed(1)}px, 0)`;
          } else {
            wrap.style.transform = "none";
          }
        }
      }
    }

    // Apply subtle depth blur on 3D stage only when a floating 2D modal is active
    if (stage3d) {
      if (activeBlur > 0.01) {
        stage3d.style.filter = `blur(${(activeBlur * 5.2).toFixed(2)}px) brightness(${(1 - activeBlur * 0.04).toFixed(3)})`;
      } else {
        stage3d.style.filter = "none";
      }
    }

    // Top-right Date Pill HUD
    if (dateHud) {
      if (activeDate) {
        dateHud.textContent = activeDate;
        dateHud.style.opacity = clamp(activeBlur > 0 ? activeBlur : 1).toFixed(4);
      } else {
        dateHud.style.opacity = "0";
      }
    }
  }

  return { update };
}
