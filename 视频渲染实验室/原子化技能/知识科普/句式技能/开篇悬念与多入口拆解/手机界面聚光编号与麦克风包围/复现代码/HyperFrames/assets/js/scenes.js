(function (global) {
  "use strict";

  const H = global.CPHalftone;
  const K = global.CPKit;

  // Deterministic Easing Utilities
  const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const prog = (t, s, e) => (e <= s ? (t >= s ? 1 : 0) : clamp01((t - s) / (e - s)));
  const easeOutCubic = (x) => 1 - Math.pow(1 - clamp01(x), 3);
  const easeInOutCubic = (x) => {
    const t = clamp01(x);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  };
  const easeOutExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)));
  const easeOutBack = (x, s = 1.45) => {
    const t = clamp01(x) - 1;
    return 1 + (s + 1) * t * t * t + s * t * t;
  };

  function paperBackdropHTML(cool = false, patternMode = "jing", dotWord = "") {
    const useJing = patternMode === "jing" || patternMode === true;
    const useDots = patternMode === "dots";
    return `
      <div class="cp-texture-layer ${cool ? "cp-bg-paper-cool" : "cp-bg-paper"}"></div>
      <svg class="cp-texture-layer" viewBox="0 0 1920 1080" aria-hidden="true">
        ${useJing ? '<rect width="1920" height="1080" fill="url(#cp-light-jing)"/>' : ""}
        ${useDots ? '<rect width="1920" height="1080" fill="url(#cp-light-dots)"/>' : ""}
        <rect width="1920" height="1080" filter="url(#cp-paper-grain)" opacity="0.88"/>
      </svg>
      ${dotWord ? H.createDotWordWallSVG(dotWord, { opacity: 0.145, cell: 62, sub: 15, dotR: 2.0 }) : ""}
      <div class="cp-paper-vignette"></div>
    `;
  }

  function darkBackdropHTML(withGrid = true, blueprint = false, mode = "studio") {
    if (mode === "midband") {
      return `
        <div class="cp-texture-layer cp-bg-dark-midband"></div>
        <svg class="cp-texture-layer" viewBox="0 0 1920 1080" aria-hidden="true">
          <rect width="1920" height="1080" filter="url(#cp-paper-grain)" opacity="0.52"/>
        </svg>
        <div class="cp-dark-midband-vignette"></div>
      `;
    }
    if (mode === "greenGrid") {
      return `
        <div class="cp-texture-layer cp-bg-dark-pitch"></div>
        <svg class="cp-texture-layer" viewBox="0 0 1920 1080" aria-hidden="true">
          <rect width="1920" height="1080" fill="url(#cp-dark-green-grid)"/>
          <rect width="1920" height="1080" filter="url(#cp-paper-grain)" opacity="0.48"/>
        </svg>
        <div class="cp-dark-green-vignette"></div>
      `;
    }
    return `
      <div class="cp-texture-layer cp-bg-dark"></div>
      <svg class="cp-texture-layer" viewBox="0 0 1920 1080" aria-hidden="true">
        ${blueprint ? '<rect width="1920" height="1080" fill="url(#cp-dark-cross)"/>' : ""}
        ${withGrid && !blueprint ? '<rect width="1920" height="1080" fill="url(#cp-dark-grid)"/>' : ""}
        ${blueprint ? '<line x1="96" y1="0" x2="96" y2="1080" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1"/><line x1="1824" y1="0" x2="1824" y2="1080" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1"/><line x1="0" y1="72" x2="1920" y2="72" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1"/><line x1="0" y1="1008" x2="1920" y2="1008" stroke="#ffffff" stroke-opacity="0.06" stroke-width="1"/>' : ""}
        <rect width="1920" height="1080" filter="url(#cp-paper-grain)" opacity="0.65"/>
      </svg>
      <div class="cp-dark-vignette"></div>
    `;
  }

  function bracketsHTML() {
    return `<span class="cp-bracket-tl"></span><span class="cp-bracket-tr"></span><span class="cp-bracket-bl"></span><span class="cp-bracket-br"></span>`;
  }

  // Crisp halftone radar/sensor reticle icon for non-microphone hardware topics (FSD, satellites, etc.)
  function createRadarCoreSVG(size = 148) {
    return `<svg viewBox="0 0 160 160" width="${size}" height="${size}" aria-hidden="true">
      <circle cx="80" cy="80" r="64" fill="none" stroke="#34f59a" stroke-width="2.5" stroke-dasharray="7 5" opacity="0.82"/>
      <circle cx="80" cy="80" r="44" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.72"/>
      <circle cx="80" cy="80" r="22" fill="none" stroke="#34f59a" stroke-width="2.5"/>
      <line x1="80" y1="10" x2="80" y2="150" stroke="#ffffff" stroke-opacity="0.32" stroke-width="1.5"/>
      <line x1="10" y1="80" x2="150" y2="80" stroke="#ffffff" stroke-opacity="0.32" stroke-width="1.5"/>
      <path d="M 80 80 L 128 38 A 64 64 0 0 1 142 94 Z" fill="#22e57e" fill-opacity="0.28"/>
      <circle cx="114" cy="54" r="5.5" fill="#34f59a"/>
      <circle cx="52" cy="108" r="4.5" fill="#ffffff"/>
      <circle cx="80" cy="80" r="7" fill="#34f59a" stroke="#0d1411" stroke-width="2"/>
    </svg>`;
  }

  // =========================================================================
  // SCENE 1 (AE FLAGSHIP V2): phoneEntriesHook — 开篇悬念与多入口聚光编号拆解
  // =========================================================================
  function mountPhoneEntriesHook(el, p) {
    const appTitle = p.appTitle || "鲜享生鲜 · 结算页";
    const question = p.question || "这半张结算页藏了几个续费暗门？";
    const reply = p.reply || "一滑到底，五个开关全默认勾选";
    const draftStr = p.draftText || "只想安安静静结个账...";
    const heroLeft = p.heroLeft || "续费";
    const heroRight = p.heroRight || "暗门";
    const dotWord = p.dotWord || "SUBS";
    const kbBarLeft = p.kbBarLeft || "会员省钱 · 智能推荐";
    const kbBarRight = p.kbBarRight || "极速免密";
    const calloutTag = p.calloutTag || "INTERFACE AUDIT";
    const summaryLabel = p.summaryLabel || "半屏暗藏 5 个扣费开关";
    const hudLeft = p.hudLeft || "INTERFACE DISSECTION // 16:9 ARCHIVE";
    const hudRight = p.hudRight || "5-POINT ENTRY AUDIT";
    const entries = p.entries || [
      { num: 1, label: "自动续费勾选", x: 30, y: 536, r: 22, cam: { s: 1.95, tx: 175, ty: -65, rz: -2.2 } },
      { num: 2, label: "领券绑卡入口", x: 334, y: 536, r: 22, cam: { s: 2.05, tx: -115, ty: -65, rz: 1.8 } },
      { num: 3, label: "默认运费险项", x: 400, y: 590, r: 22, cam: { s: 2.1, tx: -165, ty: -130, rz: 2.4 } },
      { num: 4, label: "小字免密开关", x: 400, y: 650, r: 23, cam: { s: 2.05, tx: -155, ty: -190, rz: -1.6 } },
      { num: 5, label: "底部极速扣款", x: 404, y: 868, r: 25, cam: { s: 2.15, tx: -175, ty: -375, rz: 2.6 } },
    ];
    const keys = p.keys || [
      "礼券", "1", "2", "3", "退格",
      "积分", "4", "5", "6", "清空",
      "分期", "7", "8", "9", "明细",
      "协议", "00", "0", ".", "确认",
    ];

    el.innerHTML = `
      ${paperBackdropHTML(true, "jing")}
      <div id="s1-dot-parallax" style="position:absolute;inset:-60px;pointer-events:none;">
        ${H.createDotWordWallSVG(dotWord, { opacity: 0.145, cell: 72, sub: 16, dotR: 2.1 })}
      </div>
      ${K.rulersHTML(false)}
      <div class="s6-hud-meta" style="left:86px;">${hudLeft}</div>
      <div class="s6-hud-meta" style="right:86px;color:#15844c;font-weight:700;">${hudRight}</div>

      <div class="s1-glow-backdrop" id="s1-glow-bg">${darkBackdropHTML(false, false, "greenGrid")}</div>

      <div class="cp-cam-rig" id="s1-rig">
        <div class="s1-floor" id="s1-floor"></div>
        <div class="cp-shock-ring" id="s1-floor-shock" style="left:710px;top:510px;width:500px;height:500px;"></div>
        <div class="s1-hero-title" id="s1-hero-title">
          <span>${heroLeft}</span><span>${heroRight}</span>
        </div>
        <div class="s1-mics-layer" id="s1-mics">
          <div id="s1-mic-1" style="position:absolute;left:368px;top:510px;transform-origin:left center;">${H.createStudioBoomMic("left")}</div>
          <div id="s1-mic-2" style="position:absolute;left:328px;top:675px;transform-origin:left center;">${H.createStudioBoomMic("left")}</div>
          <div id="s1-mic-3" style="position:absolute;right:368px;top:495px;transform-origin:right center;">${H.createStudioBoomMic("right")}</div>
          <div id="s1-mic-4" style="position:absolute;right:328px;top:665px;transform-origin:right center;">${H.createStudioBoomMic("right")}</div>
        </div>
        <div class="s1-camera" id="s1-cam">
          <div class="s1-phone-wrap" id="s1-phone">
            <div class="s1-phone">
              <div class="s1-screen">
                <div class="s1-status-bar">
                  <span>09:41</span>
                  <div class="s1-notch"></div>
                  <span>5G 100%</span>
                </div>
                <div class="s1-app-head">
                  <span>‹ 返回</span>
                  <span>${appTitle}</span>
                  <span>···</span>
                </div>
                <div class="s1-chat-body">
                  <div class="s1-msg-row">
                    <div class="s1-avatar">SYS</div>
                    <div class="s1-bubble">${question}</div>
                  </div>
                  <div class="s1-msg-row me" id="s1-reply-row">
                    <div class="s1-avatar mint">ME</div>
                    <div class="s1-bubble me">${reply}</div>
                  </div>
                </div>
                <div class="s1-composer">
                  <div class="s1-round-btn" style="font-size:15px;">✓</div>
                  <div class="s1-input-pill">
                    <span id="s1-typing"></span>
                    <span style="color:#15844c;font-weight:700;">●</span>
                  </div>
                  <div class="s1-round-btn" style="font-size:15px;">¥</div>
                  <div class="s1-round-btn" style="font-size:17px;">＋</div>
                </div>
                <div class="s1-kb">
                  <div class="s1-kb-bar">
                    <span>${kbBarLeft}</span>
                    <span style="display:inline-flex;gap:12px;color:#15844c;font-weight:700;"><span>${kbBarRight}</span><span>●</span></span>
                  </div>
                  <div class="s1-kb-grid">
                    ${keys
                      .map((k, i) => {
                        const cls = i === 19 ? "s1-key send" : i % 5 === 0 || i % 5 === 4 ? "s1-key fn" : "s1-key";
                        return `<div class="${cls}">${k}</div>`;
                      })
                      .join("")}
                  </div>
                  <div class="s1-kb-foot">
                    <span style="font-size:18px;color:#555a58;">⚙</span>
                    <div style="width:130px;height:5px;border-radius:3px;background:#222524;"></div>
                    <span style="font-size:18px;color:#15844c;font-weight:700;">◉</span>
                  </div>
                </div>
                <div class="s1-dimmer" id="s1-dimmer"></div>
                ${entries
                  .map(
                    (e, i) => `
                    <div class="s1-spot-pulse" id="s1-spulse-${i}" style="left:${e.x - e.r}px;top:${e.y - e.r}px;width:${e.r * 2}px;height:${e.r * 2}px;opacity:0;"></div>
                    <div class="s1-spot" id="s1-spot-${i}" style="left:${e.x - e.r}px;top:${e.y - e.r}px;width:${e.r * 2}px;height:${e.r * 2}px;"></div>
                    <div class="s1-num-badge" id="s1-badge-${i}" style="left:${e.x - 17}px;top:${e.y - e.r - 40}px;">${e.num}</div>
                  `
                  )
                  .join("")}
              </div>
            </div>
          </div>
        </div>
        <div class="s1-callout-pill" id="s1-callout" style="border:2px solid #22e57e;box-shadow:-12px 22px 44px rgba(15,20,18,0.34);">
          <div style="display:flex;align-items:center;gap:10px;font-family:var(--font-geom);font-size:15px;color:var(--cp-mint);letter-spacing:0.12em;">
            <span class="s6-led"></span><span>${calloutTag}</span>
          </div>
          <div id="s1-callout-text" style="font-size:32px;font-weight:700;margin-top:6px;">答案是 5 个入口</div>
        </div>
      </div>
    `;

    const rig = el.querySelector("#s1-rig");
    const dotParallax = el.querySelector("#s1-dot-parallax");
    const floor = el.querySelector("#s1-floor");
    const floorShock = el.querySelector("#s1-floor-shock");
    const hero = el.querySelector("#s1-hero-title");
    const phone = el.querySelector("#s1-phone");
    const phoneBody = el.querySelector(".s1-phone");
    const glowBg = el.querySelector("#s1-glow-bg");
    const dimmer = el.querySelector("#s1-dimmer");
    const typing = el.querySelector("#s1-typing");
    const replyRow = el.querySelector("#s1-reply-row");
    const callout = el.querySelector("#s1-callout");
    const calloutText = el.querySelector("#s1-callout-text");
    const mics = [1, 2, 3, 4].map((i) => el.querySelector(`#s1-mic-${i}`));
    const spots = entries.map((_, i) => el.querySelector(`#s1-spot-${i}`));
    const spulses = entries.map((_, i) => el.querySelector(`#s1-spulse-${i}`));
    const badges = entries.map((_, i) => el.querySelector(`#s1-badge-${i}`));

    return function update(t, dur) {
      const u = clamp01(t / dur);

      // Typing in composer during u: 0.04..0.18
      const typeP = prog(u, 0.04, 0.18);
      typing.textContent = draftStr.slice(0, Math.round(draftStr.length * typeP));
      const repP = easeOutBack(prog(u, 0.08, 0.16));
      replyRow.style.opacity = String(clamp01(prog(u, 0.08, 0.14)));
      replyRow.style.transform = `translateY(${lerp(18, 0, repP)}px)`;

      // Dimmer & 1..5 badges reveal (u: 0.20..0.34), fade down on zoom-out (u: 0.72..0.80)
      const dimIn = easeOutCubic(prog(u, 0.2, 0.26));
      const dimOut = easeOutCubic(prog(u, 0.72, 0.78));
      dimmer.style.opacity = String(dimIn * (1 - dimOut * 0.85));

      entries.forEach((_, i) => {
        const bStart = 0.22 + i * 0.026;
        const bp = easeOutBack(prog(u, bStart, bStart + 0.05));
        const activeStart = 0.34 + i * 0.072;
        const isCurrent = u >= activeStart && u < activeStart + 0.072;
        const pulse = isCurrent ? 1.18 : 1;
        spots[i].style.opacity = String(clamp01(bp) * (1 - dimOut * 0.3));
        spots[i].style.transform = `scale(${bp * pulse})`;
        badges[i].style.opacity = String(clamp01(bp) * (1 - dimOut * 0.8));
        badges[i].style.transform = `scale(${bp}) translateY(${isCurrent ? -6 : 0}px)`;
        // Live radar ring pulse on currently focused spot
        if (isCurrent) {
          const sp = ((u - activeStart) / 0.072) % 1;
          spulses[i].style.opacity = String(((1 - sp) * 0.88).toFixed(3));
          spulses[i].style.transform = `scale(${lerp(1, 2.35, sp).toFixed(3)})`;
        } else {
          spulses[i].style.opacity = "0";
        }
      });

      // Camera choreography on phone
      let scale = 1, tx = 0, ty = 0, rx = 0, ry = 0, rz = 0;
      if (u < 0.18) {
        const p0 = easeOutExpo(prog(u, 0, 0.16));
        scale = lerp(1.18, 0.96, p0);
        tx = lerp(-80, 0, p0);
        ty = lerp(-120, 0, p0);
        rx = lerp(16, 0, p0);
        ry = lerp(-14, 0, p0);
        rz = lerp(-12, 0, p0);
      } else if (u < 0.34) {
        const p1 = easeInOutCubic(prog(u, 0.18, 0.34));
        scale = lerp(0.96, 1.02, p1);
      } else if (u < 0.72) {
        const segLen = 0.38 / entries.length;
        const rawIdx = (u - 0.34) / segLen;
        const idx = Math.min(entries.length - 1, Math.floor(rawIdx));
        const local = easeInOutCubic(clamp01((rawIdx - idx) * 2.4));
        const prev = idx === 0 ? { s: 1.02, tx: 0, ty: 0, rz: 0 } : entries[idx - 1].cam;
        const cur = entries[idx].cam;
        scale = lerp(prev.s, cur.s, local);
        tx = lerp(prev.tx, cur.tx, local);
        ty = lerp(prev.ty, cur.ty, local);
        rz = lerp(prev.rz, cur.rz, local);
        calloutText.textContent = `0${entries[idx].num} · ${entries[idx].label}`;
      } else {
        const pOut = easeOutExpo(prog(u, 0.72, 0.84));
        const last = entries[entries.length - 1].cam;
        scale = lerp(last.s, 0.8, pOut);
        tx = lerp(last.tx, 0, pOut);
        ty = lerp(last.ty, 14, pOut);
        rz = lerp(last.rz, 0, pOut);
        calloutText.textContent = summaryLabel;
      }

      phone.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(4)}) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg)`;

      // Parallax dot-word wall + live rulers + physical micro-shake on dark floor slam
      dotParallax.style.transform = `translate3d(${(tx * 0.18).toFixed(1)}px, ${(ty * 0.12).toFixed(1)}px, 0) scale(${lerp(1, 1.045, u).toFixed(4)})`;
      K.syncRulers(el, tx * 0.25, ty * 0.25);
      const shSlam = K.microShake(u, 0.8, 0.025, 3.6);
      rig.style.transform = `translate3d(${shSlam.x.toFixed(1)}px, ${shSlam.y.toFixed(1)}px, 0)`;

      // Signature Emerald Backlight + Dark Green Grid Reveal Beat (u: 0.56..0.75)
      const glowIn = easeInOutCubic(prog(u, 0.56, 0.62));
      const glowOut = easeInOutCubic(prog(u, 0.72, 0.78));
      const glowAlpha = glowIn * (1 - glowOut);
      if (glowBg) glowBg.style.opacity = String(glowAlpha.toFixed(3));
      if (phoneBody) phoneBody.classList.toggle("emerald-glow", glowAlpha > 0.25);

      // Callout pill
      const coIn = easeOutBack(prog(u, 0.24, 0.31));
      const coOut = easeOutCubic(prog(u, 0.74, 0.8));
      callout.style.opacity = String(clamp01(coIn) * (1 - coOut));
      callout.style.transform = `translateX(${lerp(50, 0, coIn)}px)`;

      // Split Dark Floor + Shockwave + Studio Mics + Giant Emerald Title (u: 0.74..0.92)
      const flP = easeOutExpo(prog(u, 0.75, 0.84));
      floor.style.transform = `scaleY(${flP.toFixed(4)})`;
      floor.style.opacity = String(flP > 0.01 ? 1 : 0);
      K.animateShockRing(floorShock, u, 0.79, 0.12, 0.6, 1.85);

      const hP = easeOutBack(prog(u, 0.8, 0.9), 1.2);
      hero.style.opacity = String(clamp01(prog(u, 0.8, 0.87)));
      hero.style.transform = `translateY(${lerp(90, 0, hP)}px) scale(${lerp(0.9, 1, hP)})`;
      hero.classList.toggle("cp-chroma-flash", false);

      const micAngles = [
        { from: -38, to: -6, dx: -160 },
        { from: -44, to: 10, dx: -180 },
        { from: 38, to: 8, dx: 160 },
        { from: 46, to: -10, dx: 180 },
      ];
      mics.forEach((m, i) => {
        const mp = easeOutBack(prog(u, 0.77 + i * 0.02, 0.86 + i * 0.02), 1.35);
        const cfg = micAngles[i];
        m.style.opacity = String(clamp01(prog(u, 0.77 + i * 0.02, 0.81 + i * 0.02)));
        m.style.transform = `translateX(${lerp(cfg.dx, 0, mp)}px) rotate(${lerp(cfg.from, cfg.to, mp)}deg)`;
      });
    };
  }

  // =========================================================================
  // SCENE 2 (AE FLAGSHIP V2): darkTerminalBrandsIso — 顶光暗窗厂商列阵 + 2D→3D物理翻转等轴领地
  // =========================================================================
  function mountDarkTerminalBrandsIso(el, p) {
    const watermark = p.watermark || "固态电池";
    const windowTitle = p.windowTitle || "BATTERY MATRIX // SOLID-STATE RACE";
    const hudLeft = p.hudLeft || "SECTOR MATRIX // 16:9 ARCHIVE";
    const hudRight = p.hudRight || "GRID SCALE 24PX · 04 CHANNELS";
    const footerLeft = p.footerLeft || "TRACK: SOLID-STATE ENERGY · NEW ENTRANTS";
    const footerRight = p.footerRight || "● LIVE SYNC · 4 CHALLENGERS";
    const chipSub = p.chipSub || "NEW WAVE";
    const brands = p.brands || [
      { name: "清源能源", product: "硫化物固态芯", icon: "orbit", color: "#15844c" },
      { name: "磐石电芯", product: "凝聚态高密包", icon: "wave", color: "#2d6cdf" },
      { name: "极光动力", product: "零热失控模组", icon: "prism", color: "#d95b26" },
      { name: "领航电池", product: "千公里超充阵", icon: "grid", color: "#7b4ae2" },
    ];
    const incumbents = p.incumbents || [
      { title: "传统液态阵营", sub: "原有产能 · 48%", x: 40, y: 40, w: 410, h: 540 },
      { title: "常规铁锂底座", sub: "成本防线 · 31%", x: 476, y: 40, w: 424, h: 256 },
      { title: "三元老牌阵营", sub: "存量装车 · 21%", x: 476, y: 322, w: 424, h: 258 },
    ];
    const challengers = p.challengers || ["固态抢滩", "半固切入", "全固破局"];

    el.innerHTML = `
      ${darkBackdropHTML(true, true)}
      ${K.rulersHTML(true)}
      <div style="position:absolute;left:96px;top:20px;font-family:var(--font-geom);font-size:13px;letter-spacing:0.16em;color:rgba(255,255,255,0.34);">${hudLeft}</div>
      <div style="position:absolute;right:96px;top:20px;font-family:var(--font-geom);font-size:13px;letter-spacing:0.16em;color:rgba(52,245,154,0.58);font-weight:700;">${hudRight}</div>

      <div class="cp-cam-rig" id="s2-cam">
        <div class="s2-terminal" id="s2-term">
          <div class="s2-term-bar">
            <div style="display:flex;align-items:center;gap:14px;">
              <span class="s2-led-orb"></span>
              <span style="font-family:var(--font-geom);font-size:15px;font-weight:700;color:#eef2ef;letter-spacing:0.12em;">${windowTitle}</span>
            </div>
            <div class="s2-win-ctrls">
              <span class="s2-win-btn">—</span>
              <span class="s2-win-btn">□</span>
              <span class="s2-win-btn">↻</span>
            </div>
          </div>
          <div class="s2-term-body">
            <svg class="cp-texture-layer" viewBox="0 0 1500 772" style="width:1500px;height:772px;">
              <rect width="1500" height="772" fill="url(#cp-dark-grid)"/>
              <line x1="0" y1="304" x2="1500" y2="304" stroke="#ffffff" stroke-opacity="0.07" stroke-dasharray="6 6"/>
              <line x1="0" y1="538" x2="1500" y2="538" stroke="#22e57e" stroke-opacity="0.16"/>
            </svg>
            <div class="s2-scan-laser" id="s2-laser" style="top:18px;"></div>
            <div class="s2-inner-watermark">${watermark}</div>
            ${brands
              .map(
                (b, i) => `
                <div class="s2-brand-col" id="s2-col-${i}">
                  <div class="s2-brand-pill" id="s2-pill-${i}">
                    <span class="s2-brand-idx">0${i + 1}</span>
                    <span>${b.name}</span>
                  </div>
                  <div style="height:26px;width:2px;background:rgba(52,245,154,0.28);"></div>
                  <div class="s2-ribbon" id="s2-rib-${i}">${b.product}</div>
                  <div class="s2-icon-box" id="s2-ico-${i}">${H.createBrandIcon(b.icon, b.color)}</div>
                </div>
              `
              )
              .join("")}
          </div>
          <div class="s2-term-footer">
            <span>${footerLeft}</span>
            <span style="color:var(--cp-mint);">${footerRight}</span>
          </div>
        </div>

        <div class="s2-iso-stage" id="s2-iso">
          <div class="s2-iso-board" id="s2-iso-board">
            <div class="s2-iso-base"></div>
            ${incumbents
              .map(
                (inc, i) => `
                <div class="s2-iso-tile" id="s2-tile-${i}" style="left:${inc.x}px;top:${inc.y}px;width:${inc.w}px;height:${inc.h}px;">
                  <div style="font-size:38px;font-weight:700;letter-spacing:0.05em;">${inc.title}</div>
                  <div style="font-family:var(--font-geom);font-size:20px;color:var(--cp-mint-bright);">${inc.sub}</div>
                </div>
              `
              )
              .join("")}
            ${challengers
              .map(
                (ch, i) => `
                <div class="cp-shock-ring" id="s2-shk-${i}" style="left:${180 + i * 240 + 15}px;top:${170 + (i % 2) * 140 - 24}px;width:180px;height:180px;"></div>
                <div class="s2-iso-chip" id="s2-chip-${i}" style="left:${180 + i * 240}px;top:${170 + (i % 2) * 140}px;">
                  <span>${ch}</span>
                  <span style="font-family:var(--font-geom);font-size:14px;opacity:0.78;margin-top:4px;">${chipSub}</span>
                </div>
              `
              )
              .join("")}
          </div>
        </div>
      </div>
    `;

    const cam = el.querySelector("#s2-cam");
    const term = el.querySelector("#s2-term");
    const laser = el.querySelector("#s2-laser");
    const iso = el.querySelector("#s2-iso");
    const isoBoard = el.querySelector("#s2-iso-board");
    const cols = brands.map((_, i) => el.querySelector(`#s2-col-${i}`));
    const pills = brands.map((_, i) => el.querySelector(`#s2-pill-${i}`));
    const ribs = brands.map((_, i) => el.querySelector(`#s2-rib-${i}`));
    const icos = brands.map((_, i) => el.querySelector(`#s2-ico-${i}`));
    const chips = challengers.map((_, i) => el.querySelector(`#s2-chip-${i}`));
    const shks = challengers.map((_, i) => el.querySelector(`#s2-shk-${i}`));

    return function update(t, dur) {
      const u = clamp01(t / dur);
      const splitU = 0.6;

      // Continuous camera push + deterministic physical micro-shakes when each challenger slams down
      let sx = 0, sy = 0;
      challengers.forEach((_, i) => {
        const hitU = splitU + 0.145 + i * 0.075;
        const sh = K.microShake(u, hitU, 0.022, 3.4);
        sx += sh.x;
        sy += sh.y;
      });
      const camTx = u < splitU ? lerp(12, -12, prog(u, 0, splitU)) : lerp(-10, 6, prog(u, splitU, 1));
      const camScale = u < splitU ? lerp(0.97, 1.025, easeInOutCubic(prog(u, 0, splitU))) : lerp(0.98, 1.03, easeOutCubic(prog(u, splitU, 1)));
      cam.style.transform = `translate3d(${(camTx + sx).toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(${camScale.toFixed(4)})`;
      K.syncRulers(el, camTx, 0);

      // Sweeping emerald optical laser across top-lit dark terminal grid
      const laserU = (t * 0.34) % 1;
      laser.style.top = `${lerp(14, 752, laserU).toFixed(1)}px`;
      laser.style.opacity = String((Math.sin(laserU * Math.PI) * 0.82).toFixed(2));

      // Act 1 -> Act 2 TRUE 2D-to-3D PHYSICAL MORPH (terminal tilts back into isometric deck!)
      const termIn = easeOutExpo(prog(u, 0, 0.1));
      const morphP = easeInOutCubic(prog(u, splitU - 0.06, splitU + 0.04));
      term.style.opacity = String((termIn * (1 - prog(morphP, 0.35, 0.92))).toFixed(4));
      const tScale = lerp(0.92, 1, termIn) * lerp(1, 0.64, morphP);
      const tRx = lerp(0, 56, morphP);
      const tRz = lerp(0, -36, morphP);
      const tTy = lerp(34, 0, termIn) + lerp(0, 42, morphP);
      term.style.transform = `translateY(${tTy.toFixed(1)}px) scale(${tScale.toFixed(4)}) rotateX(${tRx.toFixed(2)}deg) rotateZ(${tRz.toFixed(2)}deg)`;

      // Column spacing smoothly widens from 3 cols to 4 cols at u: 0.37..0.45
      const expand4 = easeInOutCubic(prog(u, 0.37, 0.45));
      const x3 = [225, 612, 999, 1340];
      const x4 = [108, 444, 780, 1116];

      brands.forEach((_, i) => {
        const cx = lerp(x3[i], x4[i], expand4);
        cols[i].style.left = `${cx.toFixed(1)}px`;

        const pillStart = i < 3 ? 0.06 + i * 0.05 : 0.39;
        const pp = easeOutBack(prog(u, pillStart, pillStart + 0.07));
        pills[i].style.opacity = String(clamp01(pp));
        pills[i].style.transform = `translateY(${lerp(24, 0, pp)}px) scale(${lerp(0.85, 1, pp)})`;

        const icoStart = i < 3 ? 0.18 + i * 0.044 : 0.43;
        const ip = easeOutBack(prog(u, icoStart, icoStart + 0.09), 1.35);
        icos[i].style.opacity = String(clamp01(prog(u, icoStart, icoStart + 0.035)));
        icos[i].style.transform = `translateY(${lerp(-180, 0, ip)}px) rotate(${lerp(i % 2 === 0 ? -24 : 24, 0, ip)}deg)`;

        const ribStart = i < 3 ? 0.25 + i * 0.038 : 0.46;
        const rp = easeOutBack(prog(u, ribStart, ribStart + 0.06));
        ribs[i].style.opacity = String(clamp01(rp));
        ribs[i].style.transform = `scale(${lerp(0.7, 1, rp)}) translateY(${lerp(14, 0, rp)}px)`;
      });

      // Act 2: 3D Isometric Glowing Emerald Territory rising directly out of morphed plane
      const isoIn = easeOutExpo(prog(u, splitU - 0.02, splitU + 0.06));
      iso.style.opacity = String(isoIn.toFixed(4));
      const yaw = lerp(-40, -31, easeInOutCubic(prog(u, splitU, 1)));
      isoBoard.style.transform = `scale(${lerp(0.84, 1.03, isoIn).toFixed(4)}) rotateX(56deg) rotateZ(${yaw.toFixed(2)}deg)`;

      chips.forEach((chip, i) => {
        const cs = splitU + 0.08 + i * 0.075;
        const cp = easeOutBack(prog(u, cs, cs + 0.1), 1.28);
        chip.style.opacity = String(clamp01(prog(u, cs, cs + 0.035)));
        chip.style.transform = `translate3d(0, 0, ${lerp(260, 48 + i * 6, cp).toFixed(1)}px) rotate(${lerp(-14 + i * 7, -4 + i * 3, cp).toFixed(2)}deg)`;
        K.animateShockRing(shks[i], u, cs + 0.065, 0.11, 0.75, 1.85);
      });
    };
  }

  // =========================================================================
  // SCENE 3 (AE FLAGSHIP V2): dotMatrixFlywheel — 极简点阵核心机 + 光纤四要素 + 能量环飞轮人群矩阵
  // =========================================================================
  function mountDotMatrixFlywheel(el, p) {
    const dotWord = p.dotWord || "GRID";
    const hudLeft = p.hudLeft || "DYNAMIC FLYWHEEL // NETWORK EFFECT";
    const hudRight = p.hudRight || "LIVE NODE TELEMETRY";
    const queryStr = p.queryStr || "grid.load.sync()";
    const candidates = p.candidates || ["谷电储能", "峰时放电", "跨区调峰", "稳频控制"];
    const scatterChars = p.scatterChars || [
      { ch: "峰", x: 460, y: 260, s: 58, o: 0.9 },
      { ch: "谷", x: 1380, y: 240, s: 52, o: 0.85 },
      { ch: "光", x: 350, y: 460, s: 64, o: 0.92 },
      { ch: "风", x: 1490, y: 470, s: 60, o: 0.88 },
      { ch: "储", x: 520, y: 690, s: 44, o: 0.72 },
      { ch: "荷", x: 1340, y: 710, s: 48, o: 0.78 },
      { ch: "频", x: 610, y: 170, s: 34, o: 0.55 },
      { ch: "压", x: 1270, y: 165, s: 36, o: 0.6 },
      { ch: "网", x: 250, y: 310, s: 38, o: 0.48 },
      { ch: "度", x: 1600, y: 330, s: 40, o: 0.52 },
      { ch: "调", x: 390, y: 780, s: 32, o: 0.46 },
      { ch: "稳", x: 1510, y: 800, s: 34, o: 0.5 },
    ];
    const factors = p.factors || [
      { text: "工业用电峰值", x: 1295, y: 335 },
      { text: "实时气温曲线", x: 345, y: 325 },
      { text: "储能电池余量", x: 1315, y: 585 },
      { text: "光伏发电出力", x: 315, y: 595 },
    ];
    const loopNodes = p.loopNodes || ["接入电站越多", "预测调度越精准", "电价越低 · 吸引更多用户"];
    const miniKeys = p.miniKeys || "1234567890ABCDEFGMWKV".split("");

    // Compute clean Bezier fiber endpoints between central device and each factor card
    const facLinks = factors.map((f) => {
      const isRight = f.x > 960;
      const sx = isRight ? 1175 : 745;
      const sy = f.y + 32;
      const ex = isRight ? f.x - 10 : f.x + 250;
      const ey = f.y + 32;
      return { sx, sy, ex, ey };
    });

    el.innerHTML = `
      ${paperBackdropHTML(false, "jing")}
      <div id="s3-dot-parallax" style="position:absolute;inset:-60px;pointer-events:none;">
        ${H.createDotWordWallSVG(dotWord, { opacity: 0.145, cell: 72, sub: 16, dotR: 2.1 })}
      </div>
      ${K.rulersHTML(false)}
      <div class="s6-hud-meta" style="left:86px;">${hudLeft}</div>
      <div class="s6-hud-meta" style="right:86px;color:#15844c;font-weight:700;">${hudRight}</div>

      <div class="s3-world" id="s3-world">
        <div class="s3-user-matrix" id="s3-matrix">${H.createUserMatrixSVG(28, 18)}</div>

        <!-- Emerald Fiber Conduits Linking Central Core to 4 Black Factor Cards -->
        <svg id="s3-fac-svg" class="s7-glow-link" style="position:absolute;inset:0;width:1920px;height:1080px;pointer-events:none;opacity:0;">
          ${facLinks
            .map(
              (lk, i) => `
              <line x1="${lk.sx}" y1="${lk.sy}" x2="${lk.ex}" y2="${lk.ey}" stroke="#22e57e" stroke-width="3.5" stroke-dasharray="8 6" stroke-opacity="0.72"/>
              <circle id="s3-fdot-${i}" cx="${lk.sx}" cy="${lk.sy}" r="6.5" fill="#34f59a" stroke="#141618" stroke-width="2" opacity="0"/>
            `
            )
            .join("")}
        </svg>

        <svg class="s3-flywheel-svg" id="s3-fw-svg" viewBox="0 0 1200 1200">
          <defs>
            <marker id="cp-fw-arr" viewBox="0 0 12 12" refX="7" refY="6" markerWidth="10" markerHeight="10" orient="auto">
              <path d="M 1 1 L 10 6 L 1 11 z" fill="#18a85c"/>
            </marker>
          </defs>
          <circle id="s3-ring" cx="600" cy="600" r="465" fill="none" stroke="#18a85c" stroke-width="3.5" stroke-dasharray="2922" stroke-dashoffset="2922"/>
          <path d="M 600 135 A 465 465 0 0 1 1003 832" fill="none" stroke="#18a85c" stroke-width="3.5" marker-end="url(#cp-fw-arr)" id="s3-arc-1"/>
          <path d="M 1003 832 A 465 465 0 0 1 197 832" fill="none" stroke="#18a85c" stroke-width="3.5" marker-end="url(#cp-fw-arr)" id="s3-arc-2"/>
          <path d="M 197 832 A 465 465 0 0 1 600 135" fill="none" stroke="#18a85c" stroke-width="3.5" marker-end="url(#cp-fw-arr)" id="s3-arc-3"/>
          <circle cx="600" cy="135" r="11" fill="#22e57e" stroke="#141615" stroke-width="2.5"/>
          <circle cx="1003" cy="832" r="11" fill="#22e57e" stroke="#141615" stroke-width="2.5"/>
          <circle cx="197" cy="832" r="11" fill="#22e57e" stroke="#141615" stroke-width="2.5"/>
          <!-- 3 Continuously Orbiting Emerald Energy Packets along Flywheel Ring -->
          <circle id="s3-orb-0" cx="600" cy="135" r="9" fill="#34f59a" stroke="#ffffff" stroke-width="2" opacity="0"/>
          <circle id="s3-orb-1" cx="600" cy="135" r="9" fill="#34f59a" stroke="#ffffff" stroke-width="2" opacity="0"/>
          <circle id="s3-orb-2" cx="600" cy="135" r="9" fill="#34f59a" stroke="#ffffff" stroke-width="2" opacity="0"/>
        </svg>

        <div class="s3-fw-pill" id="s3-fw-l0" style="left:750px;top:16px;min-width:420px;">
          <span class="s6-led"></span><span>${loopNodes[0]}</span>
        </div>
        <div class="s3-fw-pill" id="s3-fw-l1" style="left:1375px;top:725px;min-width:390px;">
          <span class="s6-led"></span><span>${loopNodes[1]}</span>
        </div>
        <div class="s3-fw-pill" id="s3-fw-l2" style="left:70px;top:725px;min-width:460px;">
          <span class="s6-led"></span><span>${loopNodes[2]}</span>
        </div>

        ${scatterChars
          .map(
            (sc, i) =>
              `<div class="s3-scatter-char" id="s3-sc-${i}" style="left:${sc.x}px;top:${sc.y}px;font-size:${sc.s}px;">${sc.ch}</div>`
          )
          .join("")}

        ${factors
          .map(
            (f, i) => `
            <div class="cp-black-tag" id="s3-fac-${i}" style="position:absolute;left:${f.x}px;top:${f.y}px;">
              <span class="s6-led"></span>
              <span>${f.text}</span>
            </div>
          `
          )
          .join("")}

        <div class="s3-wire-phone" id="s3-phone">
          <div class="s3-input-box"><span id="s3-qtext"></span><span style="color:var(--cp-emerald-deep);margin-left:3px;">|</span></div>
          <div class="s3-dot-stage">
            ${Array.from({ length: 25 }, (_, i) => `<div class="s3-dot-cell" id="s3-dot-${i}"></div>`).join("")}
          </div>
          <div class="s3-cand-bar">
            ${candidates.map((c, i) => `<span class="${i === 0 ? "hl" : ""}">${c}</span>`).join("")}
          </div>
          <div class="s3-mini-keys">
            ${miniKeys.map((k, i) => `<div class="s3-mini-k" id="s3-mk-${i}">${k}</div>`).join("")}
          </div>
        </div>
      </div>
    `;

    const dotParallax = el.querySelector("#s3-dot-parallax");
    const world = el.querySelector("#s3-world");
    const matrix = el.querySelector("#s3-matrix");
    const qtext = el.querySelector("#s3-qtext");
    const dots = Array.from({ length: 25 }, (_, i) => el.querySelector(`#s3-dot-${i}`));
    const mkeys = miniKeys.map((_, i) => el.querySelector(`#s3-mk-${i}`));
    const scEls = scatterChars.map((_, i) => el.querySelector(`#s3-sc-${i}`));
    const facEls = factors.map((_, i) => el.querySelector(`#s3-fac-${i}`));
    const facSvg = el.querySelector("#s3-fac-svg");
    const facDots = facLinks.map((_, i) => el.querySelector(`#s3-fdot-${i}`));
    const fwSvg = el.querySelector("#s3-fw-svg");
    const ring = el.querySelector("#s3-ring");
    const orbs = [0, 1, 2].map((i) => el.querySelector(`#s3-orb-${i}`));
    const fwLabels = [0, 1, 2].map((i) => el.querySelector(`#s3-fw-l${i}`));

    return function update(t, dur) {
      const u = clamp01(t / dur);

      // Typing & active dot columns
      const qp = prog(u, 0.03, 0.2);
      qtext.textContent = queryStr.slice(0, Math.round(queryStr.length * qp));
      const activeCol = Math.floor(u * 14) % 5;
      dots.forEach((d, i) => {
        const col = i % 5;
        const row = Math.floor(i / 5);
        const on = col === activeCol || (u > 0.35 && col === (activeCol + 2) % 5 && row % 2 === 0);
        d.classList.toggle("active", on);
      });
      const activeKey = Math.floor(u * 26) % mkeys.length;
      mkeys.forEach((k, i) => k.classList.toggle("pressed", i === activeKey && u < 0.55));

      // Radial concept scatter burst (u: 0.14..0.34)
      const scIn = easeOutExpo(prog(u, 0.14, 0.24));
      const scOut = easeInOutCubic(prog(u, 0.31, 0.37));
      scatterChars.forEach((sc, i) => {
        const dx = (sc.x - 960) * (1 - scIn) * 0.55;
        const dy = (sc.y - 540) * (1 - scIn) * 0.55;
        scEls[i].style.opacity = String(sc.o * scIn * (1 - scOut));
        scEls[i].style.transform = `translate(${(-dx).toFixed(1)}px, ${(-dy).toFixed(1)}px) scale(${lerp(0.6, 1, scIn)})`;
      });

      // 4 High-contrast black factor tags + travelling emerald fiber packets (u: 0.36..0.56)
      const facFade = easeInOutCubic(prog(u, 0.55, 0.61));
      const facVis = clamp01(prog(u, 0.36, 0.42)) * (1 - facFade);
      facSvg.style.opacity = String(facVis.toFixed(3));
      factors.forEach((_, i) => {
        const fp = easeOutBack(prog(u, 0.36 + i * 0.036, 0.43 + i * 0.036));
        facEls[i].style.opacity = String(clamp01(fp) * (1 - facFade));
        facEls[i].style.transform = `scale(${lerp(0.75, 1, fp)}) translateY(${lerp(18, 0, fp)}px)`;
        const lk = facLinks[i];
        K.animateBusDot(facDots[i], lk.sx, lk.sy, lk.ex, lk.ey, t, 1.3, i * 0.25, facVis > 0.2);
      });

      // Flywheel zoom-out + infinite user-silhouette matrix + physical lock shake (u: 0.58..1.0)
      const zOut = easeInOutCubic(prog(u, 0.58, 0.72));
      const shLock = K.microShake(u, 0.785, 0.022, 2.8);
      const camTx = lerp(10, -8, prog(u, 0, 0.58)) * (1 - zOut);
      world.style.transform = `translate3d(${(camTx + shLock.x).toFixed(1)}px, ${shLock.y.toFixed(1)}px, 0) scale(${lerp(1, 0.68, zOut).toFixed(4)})`;
      dotParallax.style.transform = `translate3d(${(camTx * 0.35).toFixed(1)}px, 0, 0) scale(${lerp(1, 1.05, u).toFixed(4)})`;
      K.syncRulers(el, camTx, 0);
      matrix.style.opacity = String(easeOutCubic(prog(u, 0.6, 0.74)));

      const ringP = easeInOutCubic(prog(u, 0.63, 0.79));
      fwSvg.style.opacity = String(ringP > 0.01 ? 1 : 0);
      ring.setAttribute("stroke-dashoffset", String((2922 * (1 - ringP)).toFixed(1)));
      orbs.forEach((orb, i) => {
        K.animateOrbitDot(orb, 600, 600, 465, t, 0.24, i / 3, ringP > 0.35);
      });

      fwLabels.forEach((lb, i) => {
        const lp = easeOutBack(prog(u, 0.66 + i * 0.045, 0.73 + i * 0.045));
        lb.style.opacity = String(clamp01(lp));
        lb.style.transform = `scale(${lerp(0.84, 1, lp)})`;
      });
    };
  }

  // =========================================================================
  // SCENE 4 (AE FLAGSHIP V2): dialogueAndAiCleanup — 广角3D弹幕色差 + 实时傅里叶波与AI纠偏控制台
  // =========================================================================
  function mountDialogueAndAiCleanup(el, p) {
    const dotWord = p.dotWord || "CLEAN";
    const hudLeft = p.hudLeft || "SIGNAL TELEMETRY // AI PARAMETER CLEANUP";
    const hudRight = p.hudRight || "LIVE FOURIER DE-NOISE";
    const termTitle = p.termTitle || "智能手冲参数纠偏终端";
    const bubbles = p.bubbles || [
      { meta: "2026.10.05  IP:上海", text: "手冲党坚持纯手工控温，全凭手感", tone: "mint", side: "left", x: 165, y: 122, ry: 14, rz: -1.4 },
      { meta: "2026.10.07  IP:杭州", text: "一早起来手抖浇偏，整杯直接发涩", tone: "white", side: "right", x: 895, y: 242, ry: -15, rz: 1.2 },
      { meta: "2026.10.13  IP:成都", text: "AI 咖啡机连水温曲线都能自动修正", tone: "white", side: "left", x: 265, y: 505, ry: 13, rz: -0.9 },
      { meta: "2026.10.15  IP:深圳", text: "以前练控水手法，现在练调参数", tone: "white", side: "right", x: 1015, y: 658, ry: -16, rz: 1.4 },
      { meta: "2026.10.18  IP:北京", text: "关键是稳定复现每一杯黄金萃取", tone: "mint", side: "left", x: 145, y: 748, ry: 15, rz: -1.2 },
    ];
    const waveTags = p.waveTags || [
      { label: "水温过低", x: 520, y: 112, lineH: 132 },
      { label: "流速不稳", x: 860, y: 396, lineH: -116 },
      { label: "闷蒸超时", x: 1210, y: 112, lineH: 132 },
    ];
    const rawTokens = p.rawTokens || [
      { text: "96度", drop: true },
      { text: "偏苦", drop: true },
      { text: "粗磨", drop: true },
      { text: "算了", drop: true },
      { text: "92度", drop: false },
      { text: "中细磨", drop: false },
      { text: "黄金萃取", drop: false },
    ];
    const finalSentence = p.finalSentence || "92度中细磨，黄金萃取。";

    const rayTargets = [470, 620, 790, 960, 1130, 1300, 1450];

    el.innerHTML = `
      <div id="s4-act1" style="position:absolute;inset:0;">
        ${darkBackdropHTML(false, false, "midband")}
        ${K.rulersHTML(true)}
        <div class="s4-wide-stage" id="s4-wide">
          <div class="s4-float-spark" id="s4-spark" style="right:330px;top:565px;"></div>
          ${bubbles
            .map(
              (b, i) => `
              <div class="s4-bubble-card ${b.side || (b.x > 700 ? "right" : "left")}" id="s4-bub-${i}" style="left:${b.x}px;top:${b.y}px;">
                <div class="s4-bubble-meta">${b.meta}</div>
                <div class="s4-bubble-pill ${b.tone}">${b.text}</div>
              </div>
            `
            )
            .join("")}
        </div>
      </div>

      <div id="s4-act2" style="position:absolute;inset:0;">
        ${paperBackdropHTML(false, "jing")}
        <div id="s4-dot-parallax" style="position:absolute;inset:-60px;pointer-events:none;">
          ${H.createDotWordWallSVG(dotWord, { opacity: 0.14, cell: 74, sub: 16, dotR: 2.1 })}
        </div>
        ${K.rulersHTML(false)}
        <div class="s6-hud-meta" style="left:86px;">${hudLeft}</div>
        <div class="s6-hud-meta" style="right:86px;color:#15844c;font-weight:700;">${hudRight}</div>

        <div class="cp-cam-rig" id="s4-cam2">
          <div id="s4-wave-group" style="position:absolute;left:150px;top:150px;width:1620px;height:420px;">
            <div style="position:absolute;left:0;top:76px;">${H.createHalftoneHead(250)}</div>
            <div id="s4-wave-bars" class="cp-bezel-card" style="position:absolute;left:285px;top:116px;width:1244px;height:212px;padding:10px 12px;display:flex;align-items:center;justify-content:center;overflow:hidden;">
              <div class="s6-wave-scan" id="s4-wscan" style="left:24px;width:120px;"></div>
              ${K.fourierWaveSVG("s4w", 72, 1210, 184)}
            </div>
            ${waveTags
              .map(
                (wt, i) => `
                <div id="s4-wtag-${i}" style="position:absolute;left:${wt.x}px;top:${wt.y}px;display:flex;flex-direction:column;align-items:center;">
                  <div style="background:#d9f5e4;border:2px solid #15844c;color:#0e6237;font-size:24px;font-weight:700;padding:6px 18px;border-radius:6px;box-shadow:0 8px 18px rgba(21,132,76,0.16);">${wt.label}</div>
                  <div style="width:2.5px;height:${Math.abs(wt.lineH)}px;background:#18a85c;margin-top:6px;"></div>
                </div>
              `
              )
              .join("")}
          </div>

          <svg id="s4-synapse" class="s7-glow-link" style="position:absolute;inset:0;width:1920px;height:1080px;pointer-events:none;">
            ${rayTargets
              .map(
                (tx, i) => `
                <line id="s4-ray-${i}" x1="960" y1="265" x2="${tx}" y2="480" stroke="#22e57e" stroke-width="2.2" stroke-dasharray="6 6" opacity="0"/>
                <circle id="s4-rdot-${i}" cx="960" cy="265" r="5.5" fill="#34f59a" stroke="#141618" stroke-width="1.6" opacity="0"/>
              `
              )
              .join("")}
          </svg>

          <div id="s4-brain" style="position:absolute;left:874px;top:148px;width:172px;height:172px;">
            ${H.createHalftoneBrain(172, 0.88)}
          </div>

          <div class="s4-console-win" id="s4-win">
            <div class="s4-console-head">
              <span style="display:inline-flex;align-items:center;gap:10px;"><span class="s6-led"></span><span>${termTitle}</span></span>
              <span style="letter-spacing:0.18em;color:#34f59a;">REAL-TIME FILTER</span>
            </div>
            <div class="s4-retro-body" id="s4-raw-line" style="height:210px;">
              ${rawTokens.map((tk, i) => `<span class="s4-tok" id="s4-tk-${i}">${tk.text}</span>`).join("")}
            </div>
            <div class="s4-retro-body" id="s4-final-line" style="position:absolute;left:0;right:0;top:50px;height:210px;opacity:0;color:#111412;font-size:48px;">
              <span style="position:relative;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin-right:10px;">
                <span style="width:16px;height:16px;border-radius:50%;background:var(--cp-mint);box-shadow:0 0 12px rgba(34,229,126,0.8);"></span>
                <span class="cp-shock-ring" id="s4-lock-shock" style="inset:-16px;"></span>
              </span>
              <span>${finalSentence}</span>
            </div>
          </div>
        </div>
      </div>
    `;

    const act1 = el.querySelector("#s4-act1");
    const wide = el.querySelector("#s4-wide");
    const spark = el.querySelector("#s4-spark");
    const act2 = el.querySelector("#s4-act2");
    const cam2 = el.querySelector("#s4-cam2");
    const dotParallax = el.querySelector("#s4-dot-parallax");
    const bubEls = bubbles.map((_, i) => el.querySelector(`#s4-bub-${i}`));
    const waveGroup = el.querySelector("#s4-wave-group");
    const wscan = el.querySelector("#s4-wscan");
    const wbars = Array.from({ length: 72 }, (_, i) => el.querySelector(`#s4w-b-${i}`));
    const waveTagsEls = waveTags.map((_, i) => el.querySelector(`#s4-wtag-${i}`));
    const brain = el.querySelector("#s4-brain");
    const rays = rayTargets.map((_, i) => el.querySelector(`#s4-ray-${i}`));
    const rdots = rayTargets.map((_, i) => el.querySelector(`#s4-rdot-${i}`));
    const win = el.querySelector("#s4-win");
    const rawLine = el.querySelector("#s4-raw-line");
    const finalLine = el.querySelector("#s4-final-line");
    const lockShock = el.querySelector("#s4-lock-shock");
    const tokEls = rawTokens.map((_, i) => el.querySelector(`#s4-tk-${i}`));

    return function update(t, dur) {
      const u = clamp01(t / dur);
      const cut = 0.4;

      // Act 1: Staggered wide-angle 3D chat bubbles + floating emerald spark
      const slideOut = easeInOutCubic(prog(u, cut - 0.04, cut + 0.04));
      act1.style.opacity = String(1 - slideOut);
      act1.style.transform = `translateX(${(-slideOut * 120).toFixed(1)}px)`;
      const wScale = lerp(0.97, 1.03, prog(u, 0, cut));
      wide.style.transform = `scale(${wScale.toFixed(4)})`;
      spark.style.transform = `translate3d(${(Math.sin(t * 2.2) * 14).toFixed(1)}px, ${(Math.cos(t * 1.8) * 10).toFixed(1)}px, 0) rotate(${(-18 + Math.sin(t * 2) * 6).toFixed(1)}deg)`;

      bubbles.forEach((b, i) => {
        const bs = 0.03 + i * 0.052;
        const bp = easeOutBack(prog(u, bs, bs + 0.095), 1.4);
        const ry = b.ry != null ? b.ry : b.x > 700 ? -15 : 14;
        const rz = b.rz != null ? b.rz : b.x > 700 ? 1.2 : -1.2;
        const drift = Math.sin(u * 12 + i * 1.4) * 3.5;
        bubEls[i].style.opacity = String(clamp01(bp));
        bubEls[i].style.transform = `translate3d(0, ${(lerp(40, 0, bp) + drift).toFixed(1)}px, 0) scale(${lerp(0.84, 1, bp).toFixed(4)}) rotateY(${ry}deg) rotateZ(${rz}deg)`;
      });

      // Act 2: Live Fourier Waveform + AI Brain Synapse + Double-Material Cleanup Console
      act2.style.opacity = String(slideOut);
      act2.style.transform = `translateX(${((1 - slideOut) * 120).toFixed(1)}px)`;

      const shClean = K.microShake(u, 0.855, 0.022, 3.0);
      const c2Tx = lerp(14, -10, prog(u, cut, 1));
      const c2Scale = lerp(0.975, 1.02, easeOutCubic(prog(u, cut, 0.94)));
      cam2.style.transform = `translate3d(${(c2Tx + shClean.x).toFixed(1)}px, ${shClean.y.toFixed(1)}px, 0) scale(${c2Scale.toFixed(4)})`;
      dotParallax.style.transform = `translate3d(${(c2Tx * 0.35).toFixed(1)}px, 0, 0)`;
      K.syncRulers(act2, c2Tx, 0);

      // Animate live 30fps Fourier wave while Act 2 wave stage is visible
      const waveOut = easeInOutCubic(prog(u, 0.56, 0.64));
      waveGroup.style.opacity = String(1 - waveOut);
      waveGroup.style.transform = `translateY(${(-waveOut * 80).toFixed(1)}px)`;
      if (slideOut > 0.02 && waveOut < 0.98) {
        K.animateFourierWave(wbars, wscan, t, 1210, 184, {
          scanSpeed: 0.42,
          scanWidth: 120,
          highlightRange: [0.68, 0.85],
        });
      }
      waveTagsEls.forEach((wt, i) => {
        const wp = easeOutBack(prog(u, 0.44 + i * 0.035, 0.5 + i * 0.035));
        wt.style.opacity = String(clamp01(wp));
        wt.style.transform = `translateY(${lerp(-18, 0, wp)}px)`;
      });

      // Double-Material Console enters u: 0.57..0.66
      const winIn = easeOutExpo(prog(u, 0.57, 0.66));
      win.style.opacity = String(winIn);
      win.style.transform = `translateY(${lerp(90, 0, winIn)}px)`;
      win.classList.toggle("cp-chroma-flash", u >= 0.855 && u <= 0.91);

      // Tokens stream in & get flagged/cleaned
      const flagP = prog(u, 0.77, 0.83);
      const cleanP = easeInOutCubic(prog(u, 0.85, 0.92));

      rawTokens.forEach((tk, i) => {
        const ts = 0.61 + i * 0.015;
        const tp = clamp01(prog(u, ts, ts + 0.025));
        tokEls[i].style.opacity = String(tp);
        tokEls[i].classList.toggle("flagged", tk.drop && flagP > 0.35);
      });
      rawLine.style.opacity = String(1 - cleanP);
      finalLine.style.opacity = String(cleanP);
      finalLine.style.transform = `scale(${lerp(0.92, 1, cleanP)})`;
      K.animateShockRing(lockShock, u, 0.86, 0.11, 0.7, 2.2);

      // AI Brain descends overhead + travelling emerald synapse data packets fire down
      const brainP = easeOutBack(prog(u, 0.72, 0.81), 1.25);
      brain.style.opacity = String(clamp01(brainP));
      brain.style.transform = `translateY(${lerp(-110, 0, brainP)}px) scale(${lerp(0.7, 1, brainP)})`;

      const rayAlpha = easeOutCubic(prog(u, 0.77, 0.83)) * (1 - easeOutCubic(prog(u, 0.91, 0.97)) * 0.6);
      rays.forEach((r, i) => {
        r.setAttribute("opacity", String(rayAlpha.toFixed(2)));
        K.animateBusDot(rdots[i], 960, 265, rayTargets[i], 480, t, 1.35, i * 0.14, rayAlpha > 0.25);
      });
    };
  }

  // =========================================================================
  // SCENE 5 (AE FLAGSHIP V2): tactileFolderAnd3dHighlight — 实体档案夹 + 3D报道划词 + 品牌直译高定台
  // =========================================================================
  function mountTactileFolderAnd3dHighlight(el, p) {
    const topBar = p.topBar || "OrbitLink Direct · Available Worldwide";
    const navBrand = p.navBrand || "OrbitLink";
    const navLinks = p.navLinks || ["Direct", "Orbit", "Enterprise", "Coverage"];
    const navBtn = p.navBtn || "Launch";
    const kickerEn = p.kickerEn || "DIRECT-TO-CELL SATELLITE NETWORK";
    const headline1 = p.headline1 || "No tower,";
    const headline2 = p.headline2 || "just sky.";
    const hlLine1 = p.hlLine1 || "让普通智能手机直接连接近地轨道卫星";
    const hlLine2 = p.hlLine2 || "荒漠海洋全天候零盲区双向应急通信";
    const cta = p.cta || "Explore Orbital Coverage";
    const subCompat = p.subCompat || "Works with standard 5G & LTE smartphones worldwide";
    const curveText = p.curveText || "orbital link routed directly to everyday mobile devices";
    const spineText = p.spineText || "SPACE ARCHIVE";
    const ticker = p.ticker || "Direct-to-cell orbital mesh · Zero dead zones across sea and desert ·";
    const masthead = p.masthead || "GLOBAL SPACE DISPATCH";
    const mastheadSub = p.mastheadSub || "ORBIT · TELECOM · HARDWARE · ANALYSIS";
    const byline = p.byline || "By Orbital Tech Desk · Updated 2026-08-18 · 4 min read";
    const reportTitle = p.reportTitle || "ORBITAL REPORT · 2026";
    const reportKicker = p.reportKicker || "近地轨直连卫星组网半年突破六千颗";
    const bodyP1 =
      p.bodyP1 ||
      "Recent orbital telemetry confirms direct-to-cell constellations are becoming a baseline connectivity layer for standard smartphones, bypassing ground tower gaps across maritime, desert, and alpine corridors.";
    const reportFacts = p.reportFacts || [
      "已完成 2.8 亿美元发射融资，轨位估值突破 20 亿美元",
      "累计入轨卫星超 6,400 颗，覆盖 140 个国家偏远航线",
    ];
    const bodyP2 =
      p.bodyP2 ||
      "Next-generation phased-array transponders allow everyday handsets to lock onto overhead satellites without external antennas, bringing resilient messaging and rescue routing to remote territories.";
    const scaleTag = p.scaleTag || "VERIFIED COVERAGE METRIC";
    const calloutBig = p.calloutBig || "超过 4,800 万";
    const calloutSub = p.calloutSub || "全球偏远地区与远洋航线累计覆盖终端";
    const brandEn = p.brandEn || "Starbeam";
    const brandZh = p.brandZh || "星束通";
    const ratingVal = p.ratingVal || "99.4%";
    const ratingLabel = p.ratingLabel || "应急求救接通率";
    const metricVal = p.metricVal || "80万+";
    const metricLabel = p.metricLabel || "首批直连服务激活终端";
    const dotWord = p.dotWord || "ORBIT";

    el.innerHTML = `
      ${paperBackdropHTML(true, "jing")}

      <!-- ACT 1 (High-Content Restraint: Full-Bleed Tactile Manila Folder + Live Mini-Wave) -->
      <div class="s5-folder-stage" id="s5-act1">
        <div class="s5-spine-text">${spineText}</div>
        <div class="s5-folder-pack" id="s5-folder">
          <div class="s5-tab-back">
            <div style="font-family:var(--font-geom);font-size:32px;font-weight:700;color:#232624;padding:118px 0 0 11px;">02</div>
            <div style="margin:26px 0 0 10px;width:36px;border:1.2px solid #484b47;padding:10px 4px;font-family:var(--font-geom);font-size:10px;writing-mode:vertical-rl;height:180px;color:#353835;">DOC-02 · FILE REF</div>
          </div>
          <div class="s5-tab-front">
            <div style="font-family:var(--font-geom);font-size:46px;font-weight:700;letter-spacing:-0.02em;">01</div>
            <div style="margin-top:28px;border:1.5px solid #424642;padding:10px 7px;font-family:var(--font-geom);font-size:12px;line-height:1.55;writing-mode:vertical-rl;height:258px;color:#323632;display:flex;justify-content:space-between;">
              <span>INDEX · CODE NUMBER</span>
              <span>ARCHIVE-2026-08 · VERIFIED</span>
            </div>
          </div>
          <div class="s5-blue-sheet"></div>
          <div class="s5-tape-2"></div>
          <div class="s5-web-sheet">
            <div class="s5-web-topbar">
              <span style="width:8px;height:8px;border-radius:50%;background:var(--cp-mint-bright);"></span>
              <span>${topBar}</span>
              <span style="opacity:0.7;">›</span>
            </div>
            <div class="s5-web-navbar">
              <div class="s5-nav-brand">
                <span style="background:var(--cp-mint-bright);color:#0b1c12;padding:4px 10px;border-radius:6px;font-size:18px;">◈</span>
                <span>${navBrand}</span>
              </div>
              <div class="s5-nav-links">
                ${navLinks.map((lnk) => `<span>${lnk}</span>`).join("")}
                <span class="s5-nav-btn">${navBtn}</span>
              </div>
            </div>
            <div class="s5-punch-hole"></div>
            <div class="s5-tape"></div>

            <div style="padding:52px 120px 0;">
              <div style="text-align:center;font-family:var(--font-geom);font-size:14px;letter-spacing:0.22em;color:#666d66;margin-bottom:14px;">${kickerEn}</div>
              <div class="s5-editorial-h1">${headline1}</div>
              <div class="s5-editorial-h1" style="font-style:italic;">${headline2}</div>

              <div style="margin-top:42px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">
                <span class="cp-highlight-wrap" style="font-size:33px;font-weight:700;color:#0a2215;">
                  <span class="cp-highlight-bar" id="s5-hl-1"></span>
                  <span>${hlLine1}</span>
                </span>
                <span class="cp-highlight-wrap" style="font-size:33px;font-weight:700;color:#0a2215;">
                  <span class="cp-highlight-bar" id="s5-hl-2"></span>
                  <span>${hlLine2}</span>
                </span>
              </div>

              <div class="s5-cta-btn">
                <span style="display:inline-grid;grid-template-columns:1fr 1fr;gap:3px;width:22px;height:22px;">
                  <span style="background:#181a19;"></span><span style="background:#181a19;"></span>
                  <span style="background:#181a19;"></span><span style="background:#181a19;"></span>
                </span>
                <span>${cta}</span>
              </div>

              <div style="margin-top:22px;text-align:center;font-family:var(--font-geom);font-size:18px;color:#666b64;">
                ${subCompat}
              </div>
            </div>

            <svg style="position:absolute;left:56px;bottom:28px;width:540px;height:420px;pointer-events:none;" viewBox="0 0 540 420">
              <defs>
                <path id="s5-curve" d="M 110 70 C 10 160, 50 350, 290 375 C 400 385, 480 345, 530 320"/>
              </defs>
              <text fill="#8a8d82" font-family="CPGeom, sans-serif" font-size="20" letter-spacing="1.2">
                <textPath href="#s5-curve">${curveText}</textPath>
              </text>
            </svg>

            <div class="s5-wave-pill">
              ${K.fourierWaveSVG("s5w", 24, 136, 44)}
            </div>

            <div class="s5-ticker-strip">${ticker}</div>
          </div>
        </div>
      </div>

      <!-- ACT 2 (High-Content Restraint: 3D Tilted Editorial Newsprint + Black Callout) -->
      <div class="s5-folder-stage" id="s5-act2">
        <div class="s5-report-sheet" id="s5-report">
          <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2.5px solid #181a19;padding-bottom:14px;">
            <div style="display:flex;align-items:center;gap:22px;">
              <span style="font-family:var(--font-serif);font-size:26px;font-weight:700;color:#141615;">${masthead}</span>
              <span style="font-family:var(--font-geom);font-size:15px;letter-spacing:0.08em;color:#6c726d;">${mastheadSub}</span>
            </div>
            <span class="cp-mint-pill" style="font-size:15px;">${reportTitle}</span>
          </div>
          <div style="margin-top:16px;display:flex;justify-content:space-between;align-items:center;font-family:var(--font-geom);font-size:16px;color:#787e79;border-bottom:1px solid #dfe2dc;padding-bottom:14px;">
            <span>${byline}</span>
            <span style="display:flex;gap:14px;"><span>🔖 Save</span><span>Aa Size</span><span>↗ Share</span></span>
          </div>
          <div style="margin-top:26px;font-size:44px;font-weight:700;color:#141615;line-height:1.22;">${reportKicker}</div>
          <p style="margin-top:18px;font-family:var(--font-serif);font-size:22px;line-height:1.68;color:#828883;">
            ${bodyP1}
          </p>
          <div style="margin-top:22px;display:flex;flex-direction:column;gap:16px;">
            <div style="font-size:32px;font-weight:700;line-height:1.48;">
              <span class="cp-highlight-wrap"><span class="cp-highlight-bar" id="s5-rhl-1"></span><span>${reportFacts[0]}</span></span>
            </div>
            <div style="font-size:32px;font-weight:700;line-height:1.48;">
              <span class="cp-highlight-wrap"><span class="cp-highlight-bar" id="s5-rhl-2"></span><span>${reportFacts[1]}</span></span>
            </div>
          </div>
          <p style="margin-top:18px;font-family:var(--font-serif);font-size:20px;line-height:1.6;color:#939894;">
            ${bodyP2}
          </p>
          <div class="s5-black-callout" id="s5-black-box" style="margin-top:26px;display:flex;align-items:baseline;justify-content:space-between;">
            <div>
              <div style="font-family:var(--font-geom);font-size:18px;color:var(--cp-mint);letter-spacing:0.1em;">${scaleTag}</div>
              <div style="font-size:28px;margin-top:6px;">${calloutSub}</div>
            </div>
            <div style="font-family:var(--font-heavy);font-size:74px;color:var(--cp-mint-bright);letter-spacing:0.02em;">${calloutBig}</div>
          </div>
        </div>
      </div>

      <!-- ACT 3 (Sparse Density Compensation: Dot-Word Parallax + Rulers + Double-Material Console + Optical Lock) -->
      <div id="s5-act3" style="position:absolute;inset:0;opacity:0;">
        <div id="s5-dot-parallax" style="position:absolute;inset:-60px;pointer-events:none;">
          ${H.createDotWordWallSVG(dotWord, { opacity: 0.145, cell: 74, sub: 16, dotR: 2.1 })}
        </div>
        ${K.rulersHTML(false)}
        <div class="s6-hud-meta" style="left:86px;">BRAND IDENTITY // VERIFIED ADOPTION</div>
        <div class="s6-hud-meta" style="right:86px;color:#15844c;font-weight:700;">LIVE SCALE METRIC</div>

        <div id="s5-a3-rig" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:62px;">
          <div id="s5-brand-lock" style="position:relative;display:inline-flex;align-items:center;gap:26px;padding:18px 34px;border-radius:24px;">
            <div class="cp-shock-ring" id="s5-brand-shock" style="left:50%;top:50%;width:240px;height:240px;margin-left:-120px;margin-top:-120px;"></div>
            <div style="width:92px;height:92px;border-radius:22px;background:#141618;border:2px solid #353c38;box-shadow:0 16px 32px rgba(20,24,22,0.22);display:flex;align-items:center;justify-content:center;">
              ${H.createBrandIcon("orbit", "#22e57e")}
            </div>
            <div style="position:relative;font-family:var(--font-geom);font-size:112px;font-weight:700;color:#141618;line-height:1.1;padding:8px 26px;">
              <span id="s5-en-word">${brandEn}</span>
              <div id="s5-zh-wipe" style="position:absolute;inset:0;background:var(--cp-mint-bright);color:#0b1a10;font-family:var(--font-heavy);display:flex;align-items:center;justify-content:center;border-radius:12px;transform-origin:left center;box-shadow:0 12px 32px rgba(34,229,126,0.34);">
                ${brandZh}
              </div>
            </div>
          </div>
          <div id="s5-metric-card" class="cp-bezel-card cp-brackets" style="display:flex;align-items:center;gap:52px;padding:34px 62px;">
            ${bracketsHTML()}
            <div style="text-align:center;">
              <div style="font-family:var(--font-geom);font-size:50px;font-weight:700;color:#181a19;">${ratingVal}</div>
              <div style="font-size:20px;color:#5a605b;margin-top:6px;">${ratingLabel}</div>
            </div>
            <div style="width:2px;height:80px;background:#c7cbc5;"></div>
            <div style="text-align:center;">
              <span class="cp-highlight-wrap" style="font-family:var(--font-heavy);font-size:58px;color:#0a2215;">
                <span class="cp-highlight-bar" id="s5-mhl"></span>
                <span>${metricVal}</span>
              </span>
              <div style="font-size:20px;color:#5a605b;margin-top:8px;">${metricLabel}</div>
            </div>
          </div>
        </div>
      </div>
    `;

    const act1 = el.querySelector("#s5-act1");
    const folder = el.querySelector("#s5-folder");
    const hl1 = el.querySelector("#s5-hl-1");
    const hl2 = el.querySelector("#s5-hl-2");
    const s5wbars = Array.from({ length: 24 }, (_, i) => el.querySelector(`#s5w-b-${i}`));
    const act2 = el.querySelector("#s5-act2");
    const report = el.querySelector("#s5-report");
    const rhl1 = el.querySelector("#s5-rhl-1");
    const rhl2 = el.querySelector("#s5-rhl-2");
    const blackBox = el.querySelector("#s5-black-box");
    const act3 = el.querySelector("#s5-act3");
    const dotParallax = el.querySelector("#s5-dot-parallax");
    const a3Rig = el.querySelector("#s5-a3-rig");
    const brandLock = el.querySelector("#s5-brand-lock");
    const brandShock = el.querySelector("#s5-brand-shock");
    const enWord = el.querySelector("#s5-en-word");
    const zhWipe = el.querySelector("#s5-zh-wipe");
    const metricCard = el.querySelector("#s5-metric-card");
    const mhl = el.querySelector("#s5-mhl");

    return function update(t, dur) {
      const u = clamp01(t / dur);

      // Act 1: Manila Folder (u: 0..0.44) + live breathing mini waveform inside pill
      const fIn = easeOutExpo(prog(u, 0, 0.1));
      const fOut = easeInOutCubic(prog(u, 0.4, 0.48));
      act1.style.opacity = String(1 - fOut);
      folder.style.transform = `translateY(${lerp(90, 0, fIn) - fOut * 110}px) scale(${lerp(0.94, 1.01, easeInOutCubic(prog(u, 0, 0.42)))}) rotateX(${lerp(8, 1.5, fIn)}deg) rotateY(${lerp(-6, 1, prog(u, 0, 0.42))}deg)`;
      hl1.style.transform = `scaleX(${easeInOutCubic(prog(u, 0.12, 0.24)).toFixed(4)})`;
      hl2.style.transform = `scaleX(${easeInOutCubic(prog(u, 0.21, 0.34)).toFixed(4)})`;
      if (fOut < 0.95) {
        K.animateFourierWave(s5wbars, null, t, 136, 44, { color: "#181a19", highlightColor: "#15844c", highlightRange: [0.32, 0.68] });
      }

      // Act 2: 3D Tilted Report (u: 0.44..0.78)
      const rIn = easeOutExpo(prog(u, 0.43, 0.51));
      const rOut = easeInOutCubic(prog(u, 0.74, 0.8));
      act2.style.opacity = String(rIn * (1 - rOut));
      const panY = lerp(30, -34, easeInOutCubic(prog(u, 0.48, 0.74)));
      report.style.transform = `translateY(${panY.toFixed(1)}px) rotateX(${lerp(11, 5, prog(u, 0.46, 0.74))}deg) rotateY(${lerp(-7, 2, prog(u, 0.46, 0.74))}deg) rotateZ(-1.2deg) scale(${lerp(0.94, 1.02, rIn)})`;
      rhl1.style.transform = `scaleX(${easeInOutCubic(prog(u, 0.5, 0.59)).toFixed(4)})`;
      rhl2.style.transform = `scaleX(${easeInOutCubic(prog(u, 0.58, 0.67)).toFixed(4)})`;
      const bbP = easeOutBack(prog(u, 0.64, 0.72));
      blackBox.style.opacity = String(clamp01(bbP));
      blackBox.style.transform = `translateY(${lerp(28, 0, bbP)}px)`;

      // Act 3: Sparse Compensation Brand Wipe + Double-Material Metric Console + Micro-Shake
      const a3In = easeOutExpo(prog(u, 0.77, 0.83));
      act3.style.opacity = String(a3In);
      const a3Tx = lerp(18, -8, prog(u, 0.77, 1));
      const shWipe = K.microShake(u, 0.875, 0.022, 2.8);
      a3Rig.style.transform = `translate3d(${(shWipe.x).toFixed(1)}px, ${shWipe.y.toFixed(1)}px, 0) scale(${lerp(0.96, 1.015, easeOutCubic(prog(u, 0.77, 0.96))).toFixed(4)})`;
      dotParallax.style.transform = `translate3d(${(a3Tx * 0.4).toFixed(1)}px, 0, 0)`;
      K.syncRulers(act3, a3Tx, 0);

      const wipeP = easeInOutCubic(prog(u, 0.82, 0.885));
      zhWipe.style.transform = `scaleX(${wipeP.toFixed(4)})`;
      enWord.style.opacity = String((1 - prog(wipeP, 0.72, 0.98)).toFixed(3));
      zhWipe.classList.toggle("cp-chroma-flash", u >= 0.875 && u <= 0.925);
      K.animateShockRing(brandShock, u, 0.875, 0.1, 0.7, 1.8);

      const mcP = easeOutBack(prog(u, 0.86, 0.935));
      metricCard.style.opacity = String(clamp01(mcP));
      metricCard.style.transform = `translateY(${lerp(36, 0, mcP)}px)`;
      mhl.style.transform = `scaleX(${easeInOutCubic(prog(u, 0.91, 0.97)).toFixed(4)})`;
    };
  }

  // =========================================================================
  // SCENE 6 (V2 FLAGSHIP AE GRADE): techArchitectureNeural
  // Live Fourier Waveform + Cascading Error Rack + 3D Obsidian Neural Compute Bay
  // + Physical 3D Compression Morph Into Device Silicon NPU + Contextual Optical Lock
  // =========================================================================
  function mountTechArchitectureNeural(el, p) {
    const heroCode = p.heroCode || "FSD";
    const heroSub = p.heroSub || "端到端智驾感知核心";
    const hudLeft = p.hudLeft || "AUTONOMOUS ARCHITECTURE // END-TO-END EVOLUTION";
    const hudPhases = p.hudPhases || [
      "LIVE SENSOR DECODING",
      "CASCADE PIPELINE VS END-TO-END",
      "ON-DEVICE NPU · DECISION LOCK",
    ];
    const heroSpec = p.heroSpec || "120HZ REAL-TIME ROAD SCENE PROBABILITY ENGINE";
    const signalTitle = p.signalTitle || "SENSOR STREAM";
    const signalFormat = p.signalFormat || "LIDAR · 120HZ";
    const sensorSub = p.sensorSub || "120HZ LOCKED";
    const sensorSnr = p.sensorSnr || "LAT 8MS";
    const probTitle = p.probTitle || "多目标轨迹概率解码 · PROBABILITY";
    const legacyBadge = p.legacyBadge || "早期分模块流水线 · 误差逐级放大";
    const errTags = p.errTags || ["+4% 感知漏检", "+13% 规划迟滞", "+31% 级联抖动"];
    const neuralBadge = p.neuralBadge || "端到端神经网络 · 统一联合优化";
    const npuTag = p.npuTag || "ON-DEVICE NPU";
    const npuTitle = p.npuTitle || "车端轻量化压缩";
    const npuDie = p.npuDie || "NPU DIE · INT4";
    const npuLat = p.npuLat || "12MS LOCAL";
    const npuZero = p.npuZero || "ZERO CLOUD LATENCY";
    const offlineBadge = p.offlineBadge || "✓ 离网毫秒决策";
    const cloudOffLabel = p.cloudOffLabel || "无需云端回传";
    const contextTag = p.contextTag || "CONTEXTUAL DECISION";
    const contextTitle = p.contextTitle || "大模型复杂路况联合判别";
    const scoreTitle = p.scoreTitle || "ACTION SCORING";
    const sensorIcon = p.sensorIcon || "radar";
    const probs = p.probs || [
      { text: "前方慢车并线", pct: 21, win: false },
      { text: "行人鬼探头制动", pct: 68, win: true },
      { text: "旁车误报阴影", pct: 11, win: false },
    ];
    const modules = p.modules || ["感知检测", "路径规划", "规控执行"];
    const forkWords = p.forkWords || [
      { word: "加速", score: "0.08", win: false },
      { word: "礼让", score: "0.97", win: true },
      { word: "变道", score: "0.05", win: false },
    ];
    const slotPrefix = p.slotPrefix || "遇斑马线";
    const slotAnswer = p.slotAnswer || "礼让";
    const slotSuffix = p.slotSuffix || "平稳刹停";

    // Build 5-layer (4-5-6-5-4) curved cubic-Bezier optical neural network inside 1060x320 viewport
    const layers = [4, 5, 6, 5, 4];
    const xs = [95, 312, 530, 748, 965];
    const nodePos = [];
    layers.forEach((cnt, li) => {
      const col = [];
      const padY = cnt === 6 ? 34 : cnt === 5 ? 52 : 70;
      for (let ni = 0; ni < cnt; ni++) {
        const y = padY + ni * ((320 - padY * 2) / (cnt - 1));
        col.push({ x: xs[li], y });
      }
      nodePos.push(col);
    });

    const edgesSvg = [];
    const hotPaths = [];
    for (let li = 0; li < layers.length - 1; li++) {
      nodePos[li].forEach((a, ai) => {
        nodePos[li + 1].forEach((b, bi) => {
          const isHot = (ai + bi + li) % 3 === 0;
          const cx1 = a.x + (b.x - a.x) * 0.45;
          const cx2 = a.x + (b.x - a.x) * 0.55;
          const d = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${cx1.toFixed(1)} ${a.y.toFixed(1)}, ${cx2.toFixed(1)} ${b.y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
          edgesSvg.push(
            `<path class="s6-nn-edge" data-layer="${li}" d="${d}" fill="none" stroke="${isHot ? "#22e57e" : "#4b5a53"}" stroke-width="${isHot ? "1.8" : "1"}" stroke-opacity="${isHot ? "0.48" : "0.24"}"/>`
          );
          if (isHot && hotPaths.length < 16) {
            hotPaths.push({ li, a, b, cx1, cx2 });
          }
        });
      });
    }

    const nodesSvg = [];
    nodePos.forEach((col, li) => {
      col.forEach((pt, ni) => {
        nodesSvg.push(
          `<g class="s6-nn-node-g" data-layer="${li}" data-idx="${ni}">
            <circle class="s6-nn-halo" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="15" fill="none" stroke="#34f59a" stroke-width="1.6" opacity="0"/>
            <circle class="s6-nn-core" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="7.5" fill="#1b2621" stroke="#5b7266" stroke-width="2"/>
          </g>`
        );
      });
    });

    const impulseSvg = hotPaths
      .map(
        (_, i) =>
          `<circle class="s6-nn-pkt" id="s6-pkt-${i}" cx="95" cy="160" r="4.8" fill="#34f59a" stroke="#ffffff" stroke-width="1.2" opacity="0"/>`
      )
      .join("");

    const waveBarCount = 52;
    const waveBarsSvg = Array.from({ length: waveBarCount }, (_, i) => {
      const bx = 18 + i * 8.2;
      return `<rect class="s6-wbar" id="s6-wb-${i}" x="${bx.toFixed(1)}" y="110" width="4.4" height="20" rx="2.2" fill="#232826"/>`;
    }).join("");

    const errCounts = [1, 3, 6];

    el.innerHTML = `
      ${paperBackdropHTML(true, "jing")}
      <div id="s6-dot-parallax" style="position:absolute;inset:-60px;pointer-events:none;">
        ${H.createDotWordWallSVG(heroCode.length <= 5 ? heroCode : "MODEL", { opacity: 0.15, cell: 76, sub: 16, dotR: 2.2 })}
      </div>

      ${K.rulersHTML(false)}
      <div class="s6-hud-meta" style="left:86px;">${hudLeft}</div>
      <div class="s6-hud-meta" style="right:86px;color:#15844c;font-weight:700;" id="s6-hud-phase">${hudPhases[0]}</div>

      <div class="s6-cam-rig" id="s6-cam">

        <!-- ACT I: Live Harmonic Sensor Stream + Probability Deck -->
        <div id="s6-p1" style="position:absolute;inset:0;">
          <div style="position:absolute;left:0;right:0;top:92px;display:flex;flex-direction:column;align-items:center;">
            <div style="display:flex;align-items:center;gap:22px;">
              <div style="font-family:var(--font-geom);font-size:88px;font-weight:700;letter-spacing:0.06em;color:#141618;line-height:0.95;">${heroCode}</div>
              <div style="display:flex;flex-direction:column;gap:6px;padding-left:22px;border-left:3px solid #22e57e;">
                <span style="font-size:32px;font-weight:700;color:#141618;">${heroSub}</span>
                <span style="font-family:var(--font-geom);font-size:14px;letter-spacing:0.16em;color:#5d6460;">${heroSpec}</span>
              </div>
            </div>
          </div>

          <svg class="s7-glow-link" style="position:absolute;inset:0;width:1920px;height:1080px;pointer-events:none;">
            <path d="M 588 538 C 618 538, 626 538, 656 538" fill="none" stroke="#22e57e" stroke-width="5" stroke-linecap="round"/>
            <path d="M 1012 538 C 1044 538, 1052 538, 1084 538" fill="none" stroke="#22e57e" stroke-width="5" stroke-linecap="round"/>
            <circle id="s6-bus1-dot" cx="595" cy="538" r="7" fill="#34f59a" stroke="#141618" stroke-width="2"/>
            <circle id="s6-bus2-dot" cx="1020" cy="538" r="7" fill="#34f59a" stroke="#141618" stroke-width="2"/>
          </svg>

          <div class="s6-console" style="left:116px;top:330px;width:472px;height:418px;">
            <div class="s6-console-hdr">
              <span style="display:inline-flex;align-items:center;gap:10px;"><span class="s6-led"></span><span>${signalTitle}</span></span>
              <span>${signalFormat}</span>
            </div>
            <div style="position:relative;height:310px;display:flex;align-items:center;justify-content:center;padding:12px;">
              <div class="s6-wave-scan" id="s6-wscan" style="left:40px;"></div>
              <svg viewBox="0 0 460 240" width="446" height="240">${waveBarsSvg}</svg>
            </div>
            <div style="height:52px;padding:0 22px;border-top:1px solid rgba(24,26,25,0.1);display:flex;align-items:center;justify-content:space-between;font-family:var(--font-geom);font-size:13px;color:#5e6460;">
              <span>0.00s</span><span>SAMPLING FRAME</span><span>0.48s</span>
            </div>
          </div>

          <div class="s6-console" style="left:656px;top:314px;width:356px;height:450px;">
            <div class="s6-console-hdr">
              <span style="color:#15844c;">${heroCode} CORE</span>
              <span>ACTIVE</span>
            </div>
            <div class="s6-sensor-screen">
              <svg class="cp-texture-layer" style="width:320px;height:296px;" viewBox="0 0 320 296">
                <rect width="320" height="296" fill="url(#cp-dark-grid)"/>
              </svg>
              <div class="s6-sonar-ring" id="s6-sonar-1"></div>
              <div class="s6-sonar-ring" id="s6-sonar-2"></div>
              <div style="position:relative;z-index:2;">
                ${sensorIcon === "mic" ? `<div style="filter:invert(1) brightness(1.08);">${H.createHalftoneMic(124, 164)}</div>` : createRadarCoreSVG(156)}
              </div>
            </div>
            <div style="padding:0 22px;display:flex;align-items:center;justify-content:space-between;font-family:var(--font-geom);font-size:13px;color:#3d4440;">
              <span style="display:inline-flex;align-items:center;gap:8px;"><span class="s6-led"></span><span>${sensorSub}</span></span>
              <span>${sensorSnr}</span>
            </div>
          </div>

          <div class="s6-console" style="left:1084px;top:314px;width:716px;height:450px;">
            <div class="s6-console-hdr">
              <span>${probTitle}</span>
              <span style="color:#15844c;">TOP-1 LOCK</span>
            </div>
            <div style="padding:26px 30px;display:flex;flex-direction:column;gap:22px;">
              ${probs
                .map(
                  (pr, i) => `
                  <div class="s6-prob-row ${pr.win ? "win" : ""}" id="s6-prow-${i}">
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                      <div style="display:flex;align-items:center;gap:12px;">
                        <span style="font-size:${pr.win ? "32px" : "24px"};font-weight:${pr.win ? "700" : "500"};color:${pr.win ? "#121514" : "#6f7672"};">${pr.text}</span>
                        ${pr.win ? '<span style="padding:3px 10px;border-radius:999px;background:#141618;color:#34f59a;font-family:var(--font-geom);font-size:12px;font-weight:700;">BEST MATCH</span>' : ""}
                      </div>
                      <span id="s6-pct-${i}" style="font-family:var(--font-geom);font-size:${pr.win ? "30px" : "22px"};font-weight:700;color:${pr.win ? "#15844c" : "#808783"};">0%</span>
                    </div>
                    <div class="s6-prob-track">
                      <div class="s6-prob-fill ${pr.win ? "win" : ""}" id="s6-pf-${i}" style="width:${pr.pct}%;"></div>
                    </div>
                  </div>
                `
                )
                .join("")}
            </div>
          </div>
        </div>

        <!-- ACT II TOP: Legacy 3-Module Pipeline (Cascading Faults) -->
        <div id="s6-p2-top" style="position:absolute;inset:0;opacity:0;">
          <div style="position:absolute;left:0;right:0;top:92px;display:flex;justify-content:center;">
            <div style="display:inline-flex;align-items:center;gap:12px;background:#eceee9;border:2px solid #b4b9b4;color:#4a504c;font-size:23px;font-weight:700;padding:8px 24px;border-radius:999px;">
              <span class="s6-led red"></span>
              <span>${legacyBadge}</span>
            </div>
          </div>

          <div class="s6-legacy-rack" id="s6-rack">
            ${bracketsHTML()}
            ${modules
              .map(
                (m, i) => `
                <div class="s6-module-card" id="s6-mod-${i}">
                  <div style="display:flex;justify-content:space-between;align-items:center;">
                    <span style="font-family:var(--font-geom);font-size:14px;color:#737974;letter-spacing:0.12em;">STAGE 0${i + 1}</span>
                    <span id="s6-etag-${i}" style="font-family:var(--font-geom);font-size:13px;font-weight:700;color:#e5484d;opacity:0;">${errTags[i] || "+ERR"}</span>
                  </div>
                  <div style="font-size:32px;font-weight:700;color:#181a19;">${m}</div>
                  <div id="s6-err-${i}" style="display:flex;gap:8px;align-items:center;min-height:18px;">
                    ${Array.from({ length: errCounts[i] || i + 1 }, () => `<span style="width:13px;height:13px;border-radius:50%;background:#e5484d;box-shadow:0 0 10px rgba(229,72,77,0.7);"></span>`).join("")}
                  </div>
                </div>
              `
              )
              .join('<div class="s6-bus-pipe"><div class="s6-bus-pulse" id="s6-bp"></div></div>')}
          </div>

          <div id="s6-p2-nn-pill" style="position:absolute;left:0;right:0;top:418px;display:flex;justify-content:center;opacity:0;">
            <div style="display:inline-flex;align-items:center;gap:12px;background:#141618;color:#34f59a;border:2px solid #22e57e;font-size:25px;font-weight:700;padding:9px 28px;border-radius:999px;box-shadow:0 12px 28px rgba(20,24,22,0.22);">
              <span class="s6-led"></span>
              <span>${neuralBadge}</span>
            </div>
          </div>
        </div>

        <!-- SHARED HERO MORPH OBJECT: 3D Obsidian Neural Compute Bay -->
        <div class="s6-neural-bay-anchor" id="s6-nn-anchor" style="opacity:0;">
          <div class="s6-neural-bay" id="s6-nn-bay">
            <div class="s6-bay-chrome" id="s6-bay-chrome">
              <span style="display:inline-flex;align-items:center;gap:12px;"><span class="s6-led"></span><span>END-TO-END NEURAL ENGINE // 5-LAYER SYNAPTIC CORE</span></span>
              <span id="s6-loss-readout" style="color:#34f59a;">JOINT LOSS 0.420</span>
            </div>
            <div class="s6-bay-body">
              <svg class="cp-texture-layer" style="width:1180px;height:402px;" viewBox="0 0 1180 402">
                <rect width="1180" height="402" fill="url(#cp-dark-grid)"/>
              </svg>
              <svg viewBox="0 0 1060 320" width="1080" height="336" id="s6-nn-svg" style="position:relative;z-index:2;">
                ${edgesSvg.join("")}
                ${nodesSvg.join("")}
                ${impulseSvg}
              </svg>
            </div>
          </div>
        </div>

        <!-- ACT III: 3D Extruded Hardware NPU + Cloud Sever + Contextual Decision Lock -->
        <div id="s6-p3" style="position:absolute;inset:0;opacity:0;">
          <div class="s6-3d-phone" id="s6-phone3d">
            <div class="s6-3d-phone-screen">
              <div style="width:94px;height:20px;border-radius:10px;background:#090b0a;border:1px solid #2a312e;"></div>
              <div style="text-align:center;">
                <div style="font-family:var(--font-geom);font-size:15px;letter-spacing:0.18em;color:#34f59a;font-weight:700;">${npuTag}</div>
                <div style="font-size:24px;font-weight:700;color:#ffffff;margin-top:4px;">${npuTitle}</div>
              </div>

              <div class="s6-npu-socket" id="s6-npu-socket">
                <svg style="position:absolute;inset:-12px;width:328px;height:228px;pointer-events:none;" viewBox="0 0 328 228">
                  ${[42, 76, 110, 144, 178].map((y) => `<rect x="0" y="${y}" width="12" height="5" rx="2" fill="#22e57e" fill-opacity="0.55"/><rect x="316" y="${y}" width="12" height="5" rx="2" fill="#22e57e" fill-opacity="0.55"/>`).join("")}
                  ${[64, 108, 152, 196, 240].map((x) => `<rect x="${x}" y="0" width="5" height="12" rx="2" fill="#22e57e" fill-opacity="0.55"/><rect x="${x}" y="216" width="5" height="12" rx="2" fill="#22e57e" fill-opacity="0.55"/>`).join("")}
                </svg>
                <span style="position:absolute;top:10px;left:14px;font-family:var(--font-geom);font-size:11px;color:rgba(52,245,154,0.82);letter-spacing:0.14em;">${npuDie}</span>
                <span style="position:absolute;bottom:10px;right:14px;font-family:var(--font-geom);font-size:11px;color:rgba(255,255,255,0.52);">${npuLat}</span>
              </div>

              <div style="width:100%;display:flex;flex-direction:column;align-items:center;gap:14px;">
                <div style="font-family:var(--font-geom);font-size:14px;color:rgba(255,255,255,0.62);letter-spacing:0.1em;">${npuZero}</div>
                <div class="cp-mint-pill" id="s6-offline-ok" style="font-size:24px;padding:12px 26px;border-radius:999px;">${offlineBadge}</div>
              </div>
            </div>
          </div>

          <svg style="position:absolute;left:540px;top:418px;width:144px;height:96px;overflow:visible;">
            <line id="s6-cloud-line" x1="4" y1="48" x2="138" y2="48" stroke="#7d8480" stroke-width="3" stroke-dasharray="8 7"/>
            <g id="s6-cross" transform="translate(71,48)">
              <circle r="28" fill="rgba(229,72,77,0.16)" stroke="#e5484d" stroke-width="4.5"/>
              <line x1="-11" y1="-11" x2="11" y2="11" stroke="#e5484d" stroke-width="4.5" stroke-linecap="round"/>
              <line x1="11" y1="-11" x2="-11" y2="11" stroke="#e5484d" stroke-width="4.5" stroke-linecap="round"/>
            </g>
          </svg>

          <div id="s6-cloud-wrap" style="position:absolute;left:674px;top:376px;display:flex;flex-direction:column;align-items:center;gap:12px;">
            ${H.createHalftoneCloud(196, 128)}
            <div style="padding:6px 16px;border-radius:999px;background:#dfe2df;border:1.5px solid #b5bab5;font-size:19px;font-weight:700;color:#626864;">${cloudOffLabel}</div>
          </div>

          <div style="position:absolute;left:934px;top:128px;width:868px;height:810px;">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:0 12px;">
              <div>
                <div style="font-family:var(--font-geom);font-size:14px;letter-spacing:0.16em;color:#15844c;font-weight:700;">${contextTag}</div>
                <div style="font-size:38px;font-weight:700;color:#141618;margin-top:4px;">${contextTitle}</div>
              </div>
              <div style="position:relative;width:132px;height:132px;border-radius:50%;background:#e6e8e7;border:4px solid #ffffff;box-shadow:0 14px 32px rgba(20,24,22,0.14);display:flex;align-items:center;justify-content:center;">
                ${bracketsHTML()}
                ${H.createHalftoneBrain(106, 0.92)}
              </div>
            </div>

            <svg style="position:absolute;right:54px;top:130px;width:240px;height:54px;pointer-events:none;">
              <line id="s6-sray-1" x1="185" y1="0" x2="40" y2="52" stroke="#22e57e" stroke-width="2" stroke-dasharray="5 5"/>
              <line id="s6-sray-2" x1="185" y1="0" x2="115" y2="52" stroke="#22e57e" stroke-width="2" stroke-dasharray="5 5"/>
              <line id="s6-sray-3" x1="185" y1="0" x2="185" y2="52" stroke="#22e57e" stroke-width="2" stroke-dasharray="5 5"/>
            </svg>

            <div class="s6-console" style="position:relative;left:0;top:36px;width:100%;height:376px;">
              <div class="s6-console-hdr">
                <span style="display:inline-flex;align-items:center;gap:10px;"><span class="s6-led"></span><span>${scoreTitle}</span></span>
                <span>SOFTMAX WEIGHT</span>
              </div>
              <div style="padding:26px 32px;display:flex;flex-direction:column;gap:22px;">
                ${forkWords
                  .map(
                    (fw, i) => `
                    <div style="display:flex;align-items:center;gap:22px;padding:10px 16px;border-radius:12px;background:${fw.win ? "#ffffff" : "rgba(255,255,255,0.4)"};border:2px solid ${fw.win ? "#15844c" : "rgba(24,26,25,0.08)"};box-shadow:${fw.win ? "0 10px 26px rgba(21,132,76,0.14)" : "none"};">
                      <div style="width:128px;height:58px;border-radius:8px;background:${fw.win ? "#141618" : "#dce0dd"};color:${fw.win ? "#34f59a" : "#6c726e"};display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:700;">${fw.word}</div>
                      <div class="s6-prob-track" style="flex:1;height:18px;">
                        <div id="s6-fk-${i}" class="s6-prob-fill ${fw.win ? "win" : ""}" style="width:${Math.round(Number(fw.score) * 100)}%;"></div>
                      </div>
                      <div id="s6-fscore-${i}" style="width:88px;text-align:right;font-family:var(--font-geom);font-size:28px;font-weight:700;color:${fw.win ? "#15844c" : "#808783"};">0.00</div>
                    </div>
                  `
                  )
                  .join("")}
              </div>
            </div>

            <div class="s6-slot-capsule" id="s6-slot-bar" style="top:38px;">
              <span>${slotPrefix}</span>
              <span class="s6-slot-token" id="s6-slot-ans">
                <span>${slotAnswer}</span>
                <span class="s6-token-ripple" id="s6-tok-rip"></span>
              </span>
              <span>${slotSuffix}</span>
              <span style="color:#15844c;font-size:48px;">✓</span>
            </div>
          </div>
        </div>
      </div>
    `;

    // Query DOM refs once
    const cam = el.querySelector("#s6-cam");
    const dotParallax = el.querySelector("#s6-dot-parallax");
    const hudPhase = el.querySelector("#s6-hud-phase");

    const p1 = el.querySelector("#s6-p1");
    const waveBars = Array.from({ length: waveBarCount }, (_, i) => el.querySelector(`#s6-wb-${i}`));
    const wscan = el.querySelector("#s6-wscan");
    const sonar1 = el.querySelector("#s6-sonar-1");
    const sonar2 = el.querySelector("#s6-sonar-2");
    const bus1Dot = el.querySelector("#s6-bus1-dot");
    const bus2Dot = el.querySelector("#s6-bus2-dot");
    const pfs = probs.map((_, i) => el.querySelector(`#s6-pf-${i}`));
    const pctEls = probs.map((_, i) => el.querySelector(`#s6-pct-${i}`));

    const p2Top = el.querySelector("#s6-p2-top");
    const p2NnPill = el.querySelector("#s6-p2-nn-pill");
    const modEls = modules.map((_, i) => el.querySelector(`#s6-mod-${i}`));
    const errs = modules.map((_, i) => el.querySelector(`#s6-err-${i}`));
    const etags = modules.map((_, i) => el.querySelector(`#s6-etag-${i}`));
    const busPulses = Array.from(el.querySelectorAll(".s6-bus-pulse"));

    const nnAnchor = el.querySelector("#s6-nn-anchor");
    const nnBay = el.querySelector("#s6-nn-bay");
    const bayChrome = el.querySelector("#s6-bay-chrome");
    const lossReadout = el.querySelector("#s6-loss-readout");
    const nnNodeGroups = Array.from(el.querySelectorAll(".s6-nn-node-g"));
    const nnPkts = hotPaths.map((_, i) => el.querySelector(`#s6-pkt-${i}`));

    const p3 = el.querySelector("#s6-p3");
    const phone3d = el.querySelector("#s6-phone3d");
    const okPill = el.querySelector("#s6-offline-ok");
    const cross = el.querySelector("#s6-cross");
    const cloudWrap = el.querySelector("#s6-cloud-wrap");
    const fks = forkWords.map((_, i) => el.querySelector(`#s6-fk-${i}`));
    const fScores = forkWords.map((_, i) => el.querySelector(`#s6-fscore-${i}`));
    const slotBar = el.querySelector("#s6-slot-bar");
    const slotAns = el.querySelector("#s6-slot-ans");
    const tokRip = el.querySelector("#s6-tok-rip");

    return function update(t, dur) {
      const u = clamp01(t / dur);

      if (hudPhase) {
        hudPhase.textContent = u < 0.34 ? hudPhases[0] : u < 0.69 ? hudPhases[1] : hudPhases[2];
      }

      const shErr = K.microShake(u, 0.455, 0.022, 3.2);
      const shCut = K.microShake(u, 0.765, 0.02, 3.6);
      const shLock = K.microShake(u, 0.875, 0.018, 2.8);

      let camScale = 1, camTx = 0, camTy = 0, camRy = 0;
      if (u < 0.34) {
        const pA = easeInOutCubic(prog(u, 0, 0.3));
        camScale = lerp(0.95, 1.03, pA);
        camTx = lerp(18, -22, pA);
        camRy = lerp(2.2, -1.6, pA);
      } else if (u < 0.69) {
        const pB = easeInOutCubic(prog(u, 0.34, 0.64));
        camScale = lerp(0.97, 1.035, pB);
        camTy = lerp(14, -22, pB);
        camRy = lerp(-1.5, 1.2, pB);
      } else {
        const pC = easeOutCubic(prog(u, 0.69, 0.86));
        camScale = lerp(0.97, 1.02, pC);
        camTx = lerp(-16, 0, pC);
        camRy = lerp(1.4, 0, pC);
      }

      const sx = camTx + shErr.x + shCut.x + shLock.x;
      const sy = camTy + shErr.y + shCut.y + shLock.y;
      cam.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) scale(${camScale.toFixed(4)}) rotateY(${camRy.toFixed(2)}deg)`;

      dotParallax.style.transform = `translate3d(${(camTx * 0.35).toFixed(1)}px, ${(camTy * 0.35).toFixed(1)}px, 0) scale(${lerp(1, 1.04, u).toFixed(4)})`;
      K.syncRulers(el, camTx, camTy);

      // ACT I
      const p1Out = easeInOutCubic(prog(u, 0.29, 0.36));
      p1.style.opacity = String((1 - p1Out).toFixed(4));
      p1.style.transform = p1Out > 0 ? `translateY(${(-p1Out * 95).toFixed(1)}px) scale(${(1 - 0.06 * p1Out).toFixed(4)})` : "none";

      if (p1Out < 0.99) {
        const scanU = (u * 3.1) % 1;
        const scanLeft = lerp(22, 376, scanU);
        wscan.style.left = `${scanLeft.toFixed(1)}px`;

        waveBars.forEach((bar, i) => {
          const norm = i / (waveBarCount - 1);
          const env = Math.sin(norm * Math.PI);
          const h1 = Math.sin(norm * 14 + t * 5.8);
          const h2 = Math.cos(norm * 23 - t * 3.9) * 0.55;
          const h3 = Math.sin(norm * 37 + t * 8.2) * 0.3;
          const h = Math.max(12, Math.round(18 + env * 145 * Math.abs(0.45 + 0.55 * (h1 + h2 + h3) / 1.85)));
          bar.setAttribute("height", String(h));
          bar.setAttribute("y", String(Math.round(120 - h / 2)));
          const bx = 18 + i * 8.2;
          const inScan = bx >= scanLeft - 8 && bx <= scanLeft + 62;
          bar.setAttribute("fill", inScan ? "#22e57e" : "#252b28");
        });

        K.animateSonarPair(sonar1, sonar2, t, 0.72, 1.75, 0.68);
        K.animateBusDot(bus1Dot, 590, 538, 654, 538, t, 1.4, 0, true);
        K.animateBusDot(bus2Dot, 1014, 538, 1082, 538, t, 1.4, 0.45, true);

        probs.forEach((pr, i) => {
          const pp = easeOutExpo(prog(u, 0.06 + i * 0.035, 0.21 + i * 0.035));
          pfs[i].style.transform = `scaleX(${pp.toFixed(4)})`;
          pctEls[i].textContent = `${Math.round(pr.pct * pp)}%`;
        });
      }

      // ACT II TOP
      const p2In = easeOutExpo(prog(u, 0.32, 0.39));
      const p2Out = easeInOutCubic(prog(u, 0.64, 0.7));
      p2Top.style.opacity = String((p2In * (1 - p2Out)).toFixed(4));
      p2Top.style.transform = `translateY(${(lerp(68, 0, p2In) - p2Out * 110).toFixed(1)}px)`;

      if (u >= 0.31 && u <= 0.72) {
        modules.forEach((_, i) => {
          const hit = 0.375 + i * 0.04;
          const ep = easeOutBack(prog(u, hit, hit + 0.05), 1.65);
          errs[i].style.opacity = String(clamp01(ep).toFixed(3));
          errs[i].style.transform = `scale(${lerp(0.45, 1, ep).toFixed(3)})`;
          etags[i].style.opacity = String(clamp01(prog(u, hit + 0.01, hit + 0.045)).toFixed(3));
          modEls[i].classList.toggle("fault", i === 2 && u >= 0.45);
        });
        busPulses.forEach((bp, i) => {
          const ph = ((t * 1.15) + i * 0.45) % 1;
          bp.style.left = `${lerp(-34, 84, ph).toFixed(1)}px`;
        });
      }

      // SHARED 3D OBSIDIAN NEURAL BAY -> PHYSICAL MORPH INTO NPU SOCKET
      const bayIn = easeOutExpo(prog(u, 0.41, 0.49));
      const morphP = easeInOutCubic(prog(u, 0.66, 0.76));
      nnAnchor.style.opacity = String(bayIn.toFixed(4));
      if (p2NnPill) {
        p2NnPill.style.opacity = String((bayIn * (1 - p2Out)).toFixed(4));
        p2NnPill.style.transform = `translateY(${lerp(24, 0, bayIn).toFixed(1)}px)`;
      }

      const bayTx = lerp(0, -610, morphP);
      const bayTy = lerp(lerp(75, 0, bayIn), -160, morphP);
      const bayScale = lerp(lerp(0.9, 1, bayIn), 0.242, morphP);
      const bayRx = lerp(11, 0, morphP);
      const bayRy = lerp(0, 7, morphP);
      nnAnchor.style.transform = `translate3d(${bayTx.toFixed(1)}px, ${bayTy.toFixed(1)}px, 0) scale(${bayScale.toFixed(4)})`;
      nnBay.style.transform = `rotateX(${bayRx.toFixed(2)}deg) rotateY(${bayRy.toFixed(2)}deg)`;
      nnBay.style.borderColor = morphP > 0.6 ? "#34f59a" : "#59635e";
      bayChrome.style.height = `${Math.round(lerp(50, 0, prog(morphP, 0.25, 0.8)))}px`;
      bayChrome.style.borderBottomWidth = morphP > 0.7 ? "0px" : "1.5px";
      bayChrome.style.opacity = String((1 - prog(morphP, 0.15, 0.55)).toFixed(3));

      const lossP = easeOutCubic(prog(u, 0.47, 0.64));
      lossReadout.textContent = `JOINT LOSS ${lerp(0.42, 0.018, lossP).toFixed(3)} · OPTIMAL`;

      const waveSweep = prog(u, 0.46, 0.63);
      nnNodeGroups.forEach((g) => {
        const li = Number(g.getAttribute("data-layer"));
        const core = g.querySelector(".s6-nn-core");
        const halo = g.querySelector(".s6-nn-halo");
        const active = u >= 0.46 && (li / 4 <= waveSweep + 0.08 || u >= 0.64);
        core.setAttribute("fill", active ? "#22e57e" : "#1b2621");
        core.setAttribute("stroke", active ? "#d4ffe8" : "#5b7266");
        const pulse = active ? 0.4 + 0.45 * Math.abs(Math.sin(t * 4.2 - li * 0.9)) : 0;
        halo.setAttribute("opacity", pulse.toFixed(2));
      });

      hotPaths.forEach((hp, i) => {
        const pkt = nnPkts[i];
        if (u < 0.46) {
          pkt.setAttribute("opacity", "0");
          return;
        }
        const sp = ((t * 0.95) + i * 0.17 + hp.li * 0.21) % 1;
        const inv = 1 - sp;
        const px =
          inv * inv * inv * hp.a.x +
          3 * inv * inv * sp * hp.cx1 +
          3 * inv * sp * sp * hp.cx2 +
          sp * sp * sp * hp.b.x;
        const py =
          inv * inv * inv * hp.a.y +
          3 * inv * inv * sp * hp.a.y +
          3 * inv * sp * sp * hp.b.y +
          sp * sp * sp * hp.b.y;
        pkt.setAttribute("cx", px.toFixed(1));
        pkt.setAttribute("cy", py.toFixed(1));
        pkt.setAttribute("opacity", (Math.sin(sp * Math.PI) * 0.95).toFixed(2));
      });

      // ACT III
      const p3In = easeOutExpo(prog(u, 0.68, 0.76));
      p3.style.opacity = String(p3In.toFixed(4));
      phone3d.style.transform = `perspective(1400px) translateX(${lerp(-90, 0, p3In).toFixed(1)}px) rotateY(7deg) rotateX(2deg)`;
      phone3d.classList.toggle("npu-locked", u >= 0.755);

      const crP = easeOutBack(prog(u, 0.755, 0.8), 1.75);
      cross.setAttribute("opacity", String(clamp01(prog(u, 0.75, 0.775)).toFixed(3)));
      cross.setAttribute("transform", `translate(71,48) scale(${lerp(1.8, 1, crP).toFixed(3)})`);
      cloudWrap.style.opacity = String(lerp(1, 0.42, easeOutCubic(prog(u, 0.77, 0.83))).toFixed(3));

      const okP = easeOutBack(prog(u, 0.77, 0.83), 1.5);
      okPill.style.opacity = String(clamp01(prog(u, 0.765, 0.795)).toFixed(3));
      okPill.style.transform = `scale(${lerp(0.74, 1, okP).toFixed(3)})`;

      forkWords.forEach((fw, i) => {
        const fp = easeOutExpo(prog(u, 0.75 + i * 0.028, 0.86 + i * 0.028));
        fks[i].style.transform = `scaleX(${fp.toFixed(4)})`;
        fScores[i].textContent = (Number(fw.score) * fp).toFixed(2);
      });

      const capIn = easeOutBack(prog(u, 0.84, 0.9), 1.38);
      slotBar.style.opacity = String(clamp01(prog(u, 0.835, 0.865)).toFixed(3));
      slotBar.style.transform = `translateY(${lerp(36, 0, easeOutCubic(prog(u, 0.84, 0.9))).toFixed(1)}px) scale(${lerp(0.92, 1, capIn).toFixed(4)})`;
      slotBar.classList.toggle("chroma", u >= 0.862 && u <= 0.908);

      const saP = easeOutBack(prog(u, 0.868, 0.925), 1.65);
      slotAns.style.transform = `scale(${lerp(0.66, 1, saP).toFixed(4)})`;

      const ripP = prog(u, 0.875, 0.96);
      tokRip.style.opacity = String((ripP > 0 && ripP < 1 ? (1 - ripP) * 0.85 : 0).toFixed(3));
      tokRip.style.transform = `scale(${lerp(0.95, 1.62, easeOutCubic(ripP)).toFixed(3)})`;
    };
  }

  // =========================================================================
  // SCENE 7 (AE FLAGSHIP V2): bypassTopologyAndDesktopUI — 三节点去中介握手 + 桌面标尺 + 3D实体键帽
  // =========================================================================
  function mountBypassTopologyAndDesktopUI(el, p) {
    const dotWord = p.dotWord || "DIRECT";
    const hudLeft = p.hudLeft || "DISINTERMEDIATION // DIRECT TOPOLOGY";
    const hudRight = p.hudRight || "ZERO MIDDLEMAN ROUTING";
    const leftNode = p.leftNode || "源头工厂";
    const midNode = p.midNode || "多层代理";
    const rightNode = p.rightNode || "消费者";
    const topoCap = p.topoCap || "省去中间环节 · 工厂直连";
    const deskTitle = p.deskTitle || "选品直采工作台 · # 供应链直连通道";
    const deskVer = p.deskVer || "SUPPLY DESK v4.2 · HOTKEY READY";
    const channels = p.channels || [
      { name: "# 源头工厂直采", desc: "已接入 420 家认证直供产线" },
      { name: "# 跨境物流同步", desc: "按住 Fn 快捷核验出厂排期" },
      { name: "# 实时比价看板", desc: "跨平台自动拉取源头出货价" },
    ];
    const chatQ = p.chatQ || "切换到桌面选品台，一键就能跳过三层分销直接询价？";
    const chatA = p.chatA || "查产线、核出厂价、按住快捷键直连工厂全都打通了";
    const desktopHint = p.desktopHint || "按住鼠标或快捷键，直接调取源头工厂实时出货价...";
    const toolbarBtn = p.toolbarBtn || "◉ 一键查厂";
    const sendText = p.sendText || "发起询价";
    const tip1 = p.tip1 || "直连厂长报价";
    const tip2 = p.tip2 || "一键调取源头报价 (按住 Fn)";
    const keyWatermark = p.keyWatermark || "SHORTCUT";
    const keyBanner = p.keyBanner || "跨系统全局查厂快捷键";
    const keyQuery = p.keyQuery || "调取义乌源头厂今日现货报价！";
    const keys = p.keys || ["Ctrl", "Fn", "Opt", "⌘", "SPACE"];

    el.innerHTML = `
      <div id="s7-light" style="position:absolute;inset:0;">
        ${paperBackdropHTML(true, "jing")}

        <!-- Sub 1 (Sparse Density Compensation: Parallax Dot-Word + Rulers + Data Packets + Shockwave Handshake) -->
        <div id="s7-topo" style="position:absolute;inset:0;">
          <div id="s7-dot-parallax" style="position:absolute;inset:-60px;pointer-events:none;">
            ${H.createDotWordWallSVG(dotWord, { opacity: 0.145, cell: 74, sub: 16, dotR: 2.1 })}
          </div>
          ${K.rulersHTML(false)}
          <div class="s6-hud-meta" style="left:86px;">${hudLeft}</div>
          <div class="s6-hud-meta" style="right:86px;color:#15844c;font-weight:700;">${hudRight}</div>

          <div class="cp-cam-rig" id="s7-topo-rig">
            <svg class="s7-glow-link" style="position:absolute;inset:0;width:1920px;height:1080px;pointer-events:none;">
              <line id="s7-link" x1="560" y1="540" x2="1360" y2="540" stroke="#22e57e" stroke-width="9" stroke-linecap="round"/>
              <circle id="s7-pdot-1" cx="560" cy="540" r="8.5" fill="#34f59a" stroke="#141618" stroke-width="2" opacity="0"/>
              <circle id="s7-pdot-2" cx="1360" cy="540" r="8.5" fill="#34f59a" stroke="#141618" stroke-width="2" opacity="0"/>
            </svg>
            <div class="s7-node-card" id="s7-nL" style="left:398px;top:428px;font-size:${leftNode.length > 3 ? "40px" : "46px"};">${leftNode}</div>
            <div class="s7-node-card" id="s7-nM" style="left:838px;top:428px;font-size:${midNode.length > 3 ? "40px" : "46px"};">${midNode}</div>
            <div class="s7-node-card" id="s7-nR" style="left:1278px;top:428px;font-size:${rightNode.length > 3 ? "40px" : "46px"};">${rightNode}</div>

            <div class="cp-shock-ring" id="s7-hs-shock" style="left:860px;top:440px;width:200px;height:200px;"></div>
            <div id="s7-handshake" style="position:absolute;left:885px;top:465px;width:150px;height:150px;border-radius:50%;background:var(--cp-mint-bright);border:3.5px solid #141618;display:flex;align-items:center;justify-content:center;box-shadow:0 18px 36px rgba(34,229,126,0.38);opacity:0;">
              <svg viewBox="0 0 80 80" width="84" height="84">
                <path d="M16 42 L30 28 L42 36 L54 26 L66 38 L52 54 L44 52 L34 54 Z" fill="#141618"/>
                <path d="M28 44 L36 52 L54 34" fill="none" stroke="#34f59a" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
            </div>
            <div id="s7-topo-cap" class="cp-black-tag" style="position:absolute;left:50%;top:730px;transform:translateX(-50%);opacity:0;">
              <span class="s6-led"></span><span>${topoCap}</span>
            </div>
          </div>
        </div>

        <!-- Sub 2 (High-Density Restraint: Full Desktop Workspace Window + Cursor Hover Tooltips) -->
        <div id="s7-desk" style="position:absolute;inset:0;opacity:0;">
          <div class="s7-desktop-box">
            <div class="s7-desk-titlebar">
              <div style="display:flex;align-items:center;gap:10px;">
                <span style="width:13px;height:13px;border-radius:50%;background:#e5484d;"></span>
                <span style="width:13px;height:13px;border-radius:50%;background:#f5b82e;"></span>
                <span style="width:13px;height:13px;border-radius:50%;background:#22e57e;"></span>
                <span style="margin-left:14px;font-size:18px;font-weight:700;color:#2c302e;">${deskTitle}</span>
              </div>
              <span style="font-family:var(--font-geom);font-size:14px;color:#626863;">${deskVer}</span>
            </div>
            <div class="s7-desk-main">
              <div class="s7-desk-sidebar">
                <div style="font-family:var(--font-geom);font-size:13px;color:#737974;letter-spacing:0.1em;padding-left:6px;">CHANNELS</div>
                ${channels
                  .map(
                    (ch, idx) => `
                    <div class="s7-desk-chat-item ${idx === 0 ? "active" : ""}">
                      <strong style="font-size:18px;color:${idx === 0 ? "#f3f5f2" : "#282c2a"};">${ch.name}</strong>
                      <span style="font-size:14px;color:${idx === 0 ? "#9ea6a1" : "#6e746f"};">${ch.desc}</span>
                    </div>
                  `
                  )
                  .join("")}
              </div>
              <div class="s7-desk-workspace">
                <div style="display:flex;flex-direction:column;gap:18px;">
                  <div style="align-self:flex-start;background:#eceee9;padding:16px 22px;border-radius:14px;font-size:21px;color:#262a28;">${chatQ}</div>
                  <div style="align-self:flex-end;background:#dff7ea;border:1.5px solid #15844c;padding:16px 22px;border-radius:14px;font-size:21px;color:#0e301d;font-weight:700;">${chatA}</div>
                </div>
                <div style="border:2px solid #cfd4ce;border-radius:16px;background:#ffffff;padding:24px 28px 20px;box-shadow:0 12px 26px rgba(20,24,22,0.06);">
                  <div style="font-size:28px;color:#8e948f;min-height:84px;">${desktopHint}</div>
                  <div style="display:flex;align-items:center;justify-content:space-between;border-top:1.5px solid #e4e7e2;padding-top:18px;position:relative;">
                    <div style="display:flex;gap:26px;font-size:25px;color:#5a605b;">
                      <span>⌘</span><span>📁</span><span>✂</span>
                      <span style="color:#15844c;font-weight:700;background:#e4f7ec;padding:4px 14px;border-radius:8px;">${toolbarBtn}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:16px;">
                      <div style="width:46px;height:46px;border-radius:50%;border:2px solid #222524;display:flex;align-items:center;justify-content:center;font-size:20px;">⚡</div>
                      <div class="cp-mint-pill" style="font-size:22px;padding:9px 26px;">${sendText}</div>
                    </div>
                    <div class="s7-tooltip" id="s7-tip-2" style="left:172px;top:-74px;">${tip2}</div>
                    <div class="s7-tooltip" id="s7-tip-1" style="right:104px;top:-74px;">${tip1}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <svg id="s7-cursor" viewBox="0 0 36 44" width="38" height="46" style="position:absolute;left:540px;top:820px;filter:drop-shadow(0 6px 10px rgba(0,0,0,0.28));">
            <path d="M4 3 L32 24 L19 26 L25 40 L18 42 L12 28 L4 34 Z" fill="#141618" stroke="#ffffff" stroke-width="2"/>
          </svg>
        </div>
      </div>

      <!-- Sub 3 (Sparse Dark Stage: Dark Rulers + 3D Sculpted Keycap Cluster + Optical Lock Pill) -->
      <div id="s7-dark" style="position:absolute;inset:0;opacity:0;">
        ${darkBackdropHTML(true, true)}
        ${K.rulersHTML(true)}
        <div style="position:absolute;left:96px;top:20px;font-family:var(--font-geom);font-size:13px;letter-spacing:0.16em;color:rgba(255,255,255,0.34);">GLOBAL HOTKEY // HARDWARE TRIGGER</div>
        <div style="position:absolute;right:96px;top:20px;font-family:var(--font-geom);font-size:13px;letter-spacing:0.16em;color:rgba(52,245,154,0.58);font-weight:700;">INSTANT DISPATCH</div>

        <div class="cp-cam-rig" id="s7-dark-rig">
          <div class="s2-inner-watermark" style="bottom:195px;font-size:245px;">${keyWatermark}</div>
          <div style="position:absolute;left:0;right:0;top:126px;display:flex;justify-content:center;">
            <div class="cp-mint-pill" style="font-size:24px;padding:8px 24px;">${keyBanner}</div>
          </div>
          <div id="s7-pill-bar" style="position:absolute;left:450px;top:240px;width:1020px;height:132px;border-radius:66px;background:#e4e7dc;border:4px solid var(--cp-mint-bright);display:flex;align-items:center;padding:0 28px;gap:26px;box-shadow:0 24px 64px rgba(34,229,126,0.24);transform-origin:left center;">
            <div style="width:82px;height:82px;border-radius:50%;background:var(--cp-mint);display:flex;align-items:center;justify-content:center;flex-shrink:0;">
              <svg viewBox="0 0 40 40" width="42" height="42">
                <path d="M22 4 L9 22 H19 L17 36 L31 18 H21 Z" fill="#0b1d12"/>
              </svg>
            </div>
            <div id="s7-pill-text" style="font-family:var(--font-heavy);font-size:48px;color:#141618;white-space:nowrap;"></div>
          </div>

          <div class="s7-keycap-dock">
            <div class="s7-keycap" id="s7-k0">${keys[0] || "Ctrl"}</div>
            <div class="s7-keycap" id="s7-k1">${keys[1] || "Fn"}</div>
            <div class="s7-keycap">${keys[2] || "Opt"}</div>
            <div class="s7-keycap">${keys[3] || "⌘"}</div>
            <div class="s7-keycap" style="grid-column:span 2;">${keys[4] || "SPACE"}</div>
          </div>
        </div>
      </div>
    `;

    const topo = el.querySelector("#s7-topo");
    const topoRig = el.querySelector("#s7-topo-rig");
    const dotParallax = el.querySelector("#s7-dot-parallax");
    const nL = el.querySelector("#s7-nL");
    const nM = el.querySelector("#s7-nM");
    const nR = el.querySelector("#s7-nR");
    const link = el.querySelector("#s7-link");
    const pdot1 = el.querySelector("#s7-pdot-1");
    const pdot2 = el.querySelector("#s7-pdot-2");
    const hs = el.querySelector("#s7-handshake");
    const hsShock = el.querySelector("#s7-hs-shock");
    const cap = el.querySelector("#s7-topo-cap");
    const desk = el.querySelector("#s7-desk");
    const tip1El = el.querySelector("#s7-tip-1");
    const tip2El = el.querySelector("#s7-tip-2");
    const cursor = el.querySelector("#s7-cursor");
    const light = el.querySelector("#s7-light");
    const dark = el.querySelector("#s7-dark");
    const darkRig = el.querySelector("#s7-dark-rig");
    const pillBar = el.querySelector("#s7-pill-bar");
    const pillText = el.querySelector("#s7-pill-text");
    const k0 = el.querySelector("#s7-k0");
    const k1 = el.querySelector("#s7-k1");

    return function update(t, dur) {
      const u = clamp01(t / dur);

      // Sub 1: Bypass 3-node -> Direct Handshake + Travelling Data Packets + Micro-Shake (u: 0..0.38)
      const bypass = easeInOutCubic(prog(u, 0.14, 0.25));
      const topoOut = easeInOutCubic(prog(u, 0.34, 0.4));
      topo.style.opacity = String(1 - topoOut);
      const tCamTx = lerp(14, -10, prog(u, 0, 0.36));
      const tCamScale = lerp(0.96, 1.03, easeOutCubic(prog(u, 0, 0.32)));
      const shHs = K.microShake(u, 0.225, 0.022, 3.4);
      topoRig.style.transform = `translate3d(${(tCamTx + shHs.x).toFixed(1)}px, ${shHs.y.toFixed(1)}px, 0) scale(${tCamScale.toFixed(4)})`;
      dotParallax.style.transform = `translate3d(${(tCamTx * 0.35).toFixed(1)}px, 0, 0)`;
      K.syncRulers(topo, tCamTx, 0);

      nL.style.left = `${lerp(398, 598, bypass).toFixed(1)}px`;
      nR.style.left = `${lerp(1278, 1078, bypass).toFixed(1)}px`;
      nM.style.opacity = String(1 - easeOutCubic(prog(u, 0.13, 0.21)));
      nM.style.transform = `scale(${lerp(1, 0.65, bypass)}) translateY(${lerp(0, -45, bypass)}px)`;
      link.setAttribute("opacity", String((1 - bypass * 0.65).toFixed(2)));
      K.animateBusDot(pdot1, 560, 540, 1360, 540, t, 1.25, 0, u < 0.22);
      K.animateBusDot(pdot2, 1360, 540, 560, 540, t, 1.25, 0.5, u < 0.22);

      const hsP = easeOutBack(prog(u, 0.21, 0.29));
      hs.style.opacity = String(clamp01(hsP));
      hs.style.transform = `scale(${lerp(0.5, 1, hsP)})`;
      K.animateShockRing(hsShock, u, 0.22, 0.12, 0.72, 1.95);
      cap.style.opacity = String(clamp01(prog(u, 0.23, 0.3)));

      // Sub 2: Desktop tooltips (u: 0.37..0.68)
      const deskIn = easeOutExpo(prog(u, 0.37, 0.44));
      const darkCut = easeInOutCubic(prog(u, 0.65, 0.71));
      desk.style.opacity = String(deskIn);
      light.style.opacity = String(1 - darkCut);

      const moveCur = easeInOutCubic(prog(u, 0.48, 0.58));
      cursor.style.left = `${lerp(1455, 795, moveCur).toFixed(1)}px`;
      cursor.style.top = `828.0px`;

      const t1P = easeOutBack(prog(u, 0.44, 0.5));
      const t2P = easeOutBack(prog(u, 0.55, 0.61));
      tip1El.style.opacity = String(clamp01(t1P));
      tip1El.style.transform = `translateY(${lerp(14, 0, t1P)}px)`;
      tip2El.style.opacity = String(clamp01(t2P));
      tip2El.style.transform = `translateY(${lerp(14, 0, t2P)}px)`;

      // Sub 3: Dark 3D Keycap + Expanding Pill + Micro-Shake + Optical Lock Shimmer (u: 0.65..1.0)
      dark.style.opacity = String(darkCut);
      const dCamTx = lerp(10, -8, prog(u, 0.65, 1));
      const shKey = K.microShake(u, 0.705, 0.02, 2.8);
      darkRig.style.transform = `translate3d(${(dCamTx + shKey.x).toFixed(1)}px, ${shKey.y.toFixed(1)}px, 0) scale(${lerp(0.97, 1.02, prog(u, 0.65, 1)).toFixed(4)})`;
      K.syncRulers(dark, dCamTx, 0);

      const pressed = u > 0.7;
      k0.classList.toggle("pressed", pressed);
      k1.classList.toggle("pressed", pressed);
      const pillExp = easeOutExpo(prog(u, 0.71, 0.81));
      pillBar.style.opacity = String(clamp01(prog(u, 0.69, 0.74)));
      pillBar.style.transform = `scaleX(${lerp(0.16, 1, pillExp).toFixed(4)})`;
      pillBar.classList.toggle("cp-chroma-flash", u >= 0.895 && u <= 0.945);
      const txtP = prog(u, 0.77, 0.9);
      pillText.textContent = keyQuery.slice(0, Math.round(keyQuery.length * txtP)) + (txtP > 0.05 ? " |" : "");
    };
  }

  // =========================================================================
  // SCENE 8 (AE FLAGSHIP V2): hybridMediaFrameAndSurround — 电影取景器原色槽 + 实时时间码与演播室包围
  // =========================================================================
  function mountHybridMediaFrameAndSurround(el, p) {
    const sourceLabel = p.sourceLabel || "来源：SolarPack 户外光能电站实景评测";
    const livePhoto = p.livePhoto || "./assets/images/demo_live_video_slot.jpg";
    const presenterPhoto = p.presenterPhoto || "./assets/images/demo_presenter_studio.jpg";
    const hudTag = p.hudTag || "LIVE TELEMETRY SYNC";
    const bubble1 = p.bubble1 || "正午实测光伏板输入 210W，阴云下稳定 145W。";
    const bubble2 = p.bubble2 || "峰值转换效率 23.4% · 满电户外续航 14 小时";
    const sidebarItems = p.sidebarItems || [
      { label: "清源电站", sub: "01", icon: "orbit", color: "#e56a2c" },
      { label: "极光电源", sub: "02", icon: "wave", color: "#2d6cdf" },
      { label: "磐石储能", sub: "03", icon: "shield", color: "#15844c" },
    ];
    const bottomIcons = [
      { kind: "orbit", color: "#15844c" },
      { kind: "prism", color: "#d95b26" },
      { kind: "wave", color: "#2d6cdf" },
      { kind: "grid", color: "#7b4ae2" },
      { kind: "spark", color: "#15844c" },
    ];

    const fStops = [
      { label: "11", y: 24 },
      { label: "8", y: 74 },
      { label: "5.6", y: 124 },
      { label: "4", y: 174 },
      { label: "2.8", y: 224 },
      { label: "2", y: 274 },
    ];

    el.innerHTML = `
      <!-- Mode A (High-Content Real-Photo Restraint): Cinema Viewfinder Frame + Live Timecode + Live Fourier Mini-Wave -->
      <div id="s8-modeA" style="position:absolute;inset:0;">
        ${darkBackdropHTML(true, true)}
        <div class="s8-studio-margin-text" style="left:28px;">VIEWPORT</div>
        <div class="s8-studio-margin-text" style="right:28px;">REC // 30P</div>

        <div class="s8-source-plate">
          <div class="s8-led-mount"><div class="s8-led-bar"></div></div>
          <span style="font-size:24px;font-weight:700;color:#eff2ef;letter-spacing:0.04em;">${sourceLabel}</span>
          <span style="width:6px;height:6px;border-radius:50%;background:#868c88;margin-left:6px;"></span>
        </div>

        <div class="s8-frame-outer">
          <div class="s8-media-slot">
            <img id="s8-live-img" src="${livePhoto}" alt="实景演示画面" style="width:100%;height:100%;object-fit:cover;display:block;transform-origin:center center;"/>

            <svg style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;" viewBox="0 0 1576 900">
              <path d="M 32 64 L 32 32 L 64 32" fill="none" stroke="#ffffff" stroke-width="2" stroke-opacity="0.65"/>
              <path d="M 1544 64 L 1544 32 L 1512 32" fill="none" stroke="#ffffff" stroke-width="2" stroke-opacity="0.65"/>
              <path d="M 32 836 L 32 868 L 64 868" fill="none" stroke="#ffffff" stroke-width="2" stroke-opacity="0.65"/>
              <path d="M 1544 836 L 1544 868 L 1512 868" fill="none" stroke="#ffffff" stroke-width="2" stroke-opacity="0.65"/>
            </svg>

            <div style="position:absolute;right:42px;top:36px;display:flex;align-items:center;gap:12px;background:rgba(16,18,17,0.74);border:1px solid rgba(255,255,255,0.22);padding:8px 18px;border-radius:6px;font-family:var(--font-geom);font-size:15px;color:#f2f5f3;letter-spacing:0.08em;">
              <span style="width:9px;height:9px;border-radius:50%;background:var(--cp-mint-bright);box-shadow:0 0 10px rgba(52,245,154,0.85);"></span>
              <span id="s8-tc">RAW COLOR · 00:00:00:00</span>
            </div>

            <div class="s8-live-hud">
              <div class="s8-voice-cap" id="s8-vcap">
                <span style="width:12px;height:12px;border-radius:50%;background:var(--cp-mint-bright);box-shadow:0 0 10px rgba(52,245,154,0.85);"></span>
                ${K.fourierWaveSVG("s8w", 26, 148, 30)}
              </div>
              <div class="s8-transcript-card" id="s8-tb1">
                <span id="s8-tb1-txt"></span>
              </div>
              <div class="s8-transcript-card" id="s8-tb2" style="background:#141716;color:#f3f5f2;border-left:5px solid var(--cp-mint-bright);">
                <div style="font-family:var(--font-geom);font-size:13px;color:var(--cp-mint-bright);letter-spacing:0.12em;margin-bottom:4px;">${hudTag}</div>
                <div>${bubble2}</div>
              </div>
            </div>
          </div>
        </div>

        <svg class="s8-aperture-gauge" viewBox="0 0 96 308">
          <rect x="44" y="10" width="38" height="288" rx="4" fill="rgba(16,18,17,0.72)" stroke="rgba(255,255,255,0.34)" stroke-width="1.4"/>
          <rect id="s8-ap-fill" x="46" y="236" width="34" height="60" rx="2" fill="#f3f5f3"/>
          ${fStops
            .map(
              (fs) => `
              <line x1="46" y1="${fs.y}" x2="54" y2="${fs.y}" stroke="#ffffff" stroke-width="1.5" stroke-opacity="0.72"/>
              <text x="64" y="${fs.y + 5}" text-anchor="middle" fill="#ffffff" font-family="CPGeom, sans-serif" font-size="14" font-weight="700" opacity="0.92">${fs.label}</text>
            `
            )
            .join("")}
          <g id="s8-ap-needle" transform="translate(0, 124)">
            <line x1="6" y1="0" x2="88" y2="0" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"/>
            <polygon points="36,-5 44,0 36,5" fill="#34f59a"/>
          </g>
        </svg>

        <div class="s8-ev-meter">
          <span>···3</span>
          <span>···2</span>
          <span>···1</span>
          <span style="display:inline-block;width:7px;height:28px;background:#ffffff;border-radius:2px;box-shadow:0 0 10px rgba(255,255,255,0.6);"></span>
          <span>1···</span>
          <span>2···</span>
          <span>3···</span>
        </div>
      </div>

      <!-- Mode B (High-Content Full-Color Studio Presenter): Left Badge Stack + 6 Broadcast Mics + Bottom 5-App Dock -->
      <div id="s8-modeB" style="position:absolute;inset:0;opacity:0;">
        <img id="s8-pres-img" src="${presenterPhoto}" alt="原创演播室口播示范" style="position:absolute;inset:0;width:1920px;height:1080px;object-fit:cover;display:block;transform-origin:center center;"/>

        ${sidebarItems
          .map(
            (sb, i) => `
            <div class="s8-sidebar-badge" id="s8-sb-${i}" style="top:${164 + i * 176}px;">
              ${H.createBrandIcon(sb.icon, sb.color)}
              <span style="font-size:17px;font-weight:700;color:#181a19;margin-top:-2px;">${sb.label}</span>
            </div>
          `
          )
          .join("")}

        <div id="s8-bm-0" style="position:absolute;left:-20px;top:290px;transform-origin:left center;">${H.createStudioBoomMic("left")}</div>
        <div id="s8-bm-1" style="position:absolute;left:-6px;top:505px;transform-origin:left center;">${H.createStudioBoomMic("left")}</div>
        <div id="s8-bm-2" style="position:absolute;left:-14px;top:720px;transform-origin:left center;">${H.createStudioBoomMic("left")}</div>
        <div id="s8-bm-3" style="position:absolute;right:-20px;top:280px;transform-origin:right center;">${H.createStudioBoomMic("right")}</div>
        <div id="s8-bm-4" style="position:absolute;right:-6px;top:495px;transform-origin:right center;">${H.createStudioBoomMic("right")}</div>
        <div id="s8-bm-5" style="position:absolute;right:-14px;top:710px;transform-origin:right center;">${H.createStudioBoomMic("right")}</div>

        <div id="s8-dock" style="position:absolute;left:506px;bottom:42px;display:flex;gap:34px;">
          ${bottomIcons
            .map(
              (ic, i) => `
              <div id="s8-di-${i}" style="width:152px;height:152px;border-radius:32px;background:#f8f9f7;border:3px solid #181a19;display:flex;align-items:center;justify-content:center;box-shadow:inset 0 2px 0 #ffffff, 0 22px 44px rgba(0,0,0,0.45);">
                ${H.createBrandIcon(ic.kind, ic.color)}
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `;

    const modeA = el.querySelector("#s8-modeA");
    const modeB = el.querySelector("#s8-modeB");
    const liveImg = el.querySelector("#s8-live-img");
    const presImg = el.querySelector("#s8-pres-img");
    const tcEl = el.querySelector("#s8-tc");
    const needle = el.querySelector("#s8-ap-needle");
    const apFill = el.querySelector("#s8-ap-fill");
    const vcap = el.querySelector("#s8-vcap");
    const s8wbars = Array.from({ length: 26 }, (_, i) => el.querySelector(`#s8w-b-${i}`));
    const tb1 = el.querySelector("#s8-tb1");
    const tb1Txt = el.querySelector("#s8-tb1-txt");
    const tb2 = el.querySelector("#s8-tb2");
    const sbs = sidebarItems.map((_, i) => el.querySelector(`#s8-sb-${i}`));
    const bms = [0, 1, 2, 3, 4, 5].map((i) => el.querySelector(`#s8-bm-${i}`));
    const dock = el.querySelector("#s8-dock");
    const dis = bottomIcons.map((_, i) => el.querySelector(`#s8-di-${i}`));

    return function update(t, dur) {
      const u = clamp01(t / dur);
      const cut = 0.48;
      const sw = easeInOutCubic(prog(u, cut - 0.03, cut + 0.03));

      // Mode A: Cinema Monitor + Live Ticking Timecode + Live Fourier Waveform
      modeA.style.opacity = String(1 - sw);
      const kenA = lerp(1.0, 1.045, prog(u, 0, cut));
      liveImg.style.transform = `scale(${kenA.toFixed(4)})`;

      const sec = Math.floor(t);
      const frm = Math.floor((t - sec) * 30);
      tcEl.textContent = `RAW COLOR · 00:00:${String(sec).padStart(2, "0")}:${String(frm).padStart(2, "0")}`;

      if (sw < 0.96) {
        K.animateFourierWave(s8wbars, null, t, 148, 30, {
          color: "#ffffff",
          highlightColor: "#34f59a",
          highlightRange: [0.35, 0.72],
        });
      }

      const apY = lerp(174, 74, easeInOutCubic(prog(u, 0.04, cut - 0.04)));
      needle.setAttribute("transform", `translate(0, ${apY.toFixed(1)})`);
      apFill.setAttribute("y", String((apY + 72).toFixed(1)));
      apFill.setAttribute("height", String(Math.max(24, 296 - (apY + 72)).toFixed(1)));

      const vcP = easeOutBack(prog(u, 0.05, 0.12));
      vcap.style.opacity = String(clamp01(vcP));
      vcap.style.transform = `scale(${lerp(0.84, 1, vcP)})`;

      const b1In = easeOutBack(prog(u, 0.1, 0.17));
      tb1.style.opacity = String(clamp01(b1In));
      tb1.style.transform = `translateY(${lerp(20, 0, b1In)}px)`;
      const tP = prog(u, 0.13, 0.28);
      tb1Txt.textContent = bubble1.slice(0, Math.round(bubble1.length * tP)) + (tP > 0.05 && tP < 1 ? " |" : "");

      const b2In = easeOutBack(prog(u, 0.29, 0.37));
      tb2.style.opacity = String(clamp01(b2In));
      tb2.style.transform = `translateY(${lerp(24, 0, b2In)}px)`;

      // Mode B: Full-Color Studio Presenter + Left Badge Stack + 6 Boom Mics + Bottom 5-Icon Dock
      modeB.style.opacity = String(sw);
      const kenB = lerp(1.0, 1.03, prog(u, cut, 1));
      presImg.style.transform = `scale(${kenB.toFixed(4)})`;

      sbs.forEach((sb, i) => {
        const sp = easeOutBack(prog(u, 0.5 + i * 0.036, 0.56 + i * 0.036));
        const sbOut = easeOutCubic(prog(u, 0.67, 0.72));
        sb.style.opacity = String(clamp01(sp) * (1 - sbOut));
        sb.style.transform = `translateX(${lerp(-110, 0, sp)}px) scale(${lerp(0.8, 1, sp)})`;
      });

      bms.forEach((bm, i) => {
        const bp = easeOutBack(prog(u, 0.68 + i * 0.022, 0.75 + i * 0.022), 1.3);
        const dir = i < 3 ? -1 : 1;
        bm.style.opacity = String(clamp01(prog(u, 0.68 + i * 0.022, 0.72 + i * 0.022)));
        bm.style.transform = `translateX(${lerp(dir * 320, 0, bp)}px)`;
      });

      const shDock = K.microShake(u, 0.87, 0.02, 2.2);
      dock.style.transform = `translate3d(${shDock.x.toFixed(1)}px, ${shDock.y.toFixed(1)}px, 0)`;
      dis.forEach((di, i) => {
        const dp = easeOutBack(prog(u, 0.8 + i * 0.02, 0.87 + i * 0.02));
        di.style.opacity = String(clamp01(dp));
        di.style.transform = `translateY(${lerp(140, 0, dp)}px)`;
      });
    };
  }

  // =========================================================================
  // POS SHOWCASE PLATE RENDERER (AE FLAGSHIP V2 — Double-Material Consoles & Rulers)
  // =========================================================================
  function mountPosShowcasePlate(el, p) {
    const mode = p.dark ? darkBackdropHTML(true, true) : paperBackdropHTML(true, "jing", p.dotWord || "");
    const ink = p.dark ? "#f3f5f2" : "#181a19";
    const subInk = p.dark ? "#a5ada8" : "#555a56";
    const borderCol = p.dark ? "rgba(255,255,255,0.18)" : "#232625";
    const cardCls = p.dark ? "cp-pos-dark-card cp-brackets" : "cp-bezel-card cp-brackets";
    const cards = p.cards || [];

    el.innerHTML = `
      ${mode}
      ${K.rulersHTML(Boolean(p.dark))}
      <div style="position:absolute;left:92px;top:66px;right:92px;display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid ${borderCol};padding-bottom:22px;">
        <div>
          <div style="display:inline-flex;align-items:center;gap:10px;font-family:var(--font-geom);font-size:19px;font-weight:700;color:var(--cp-mint);letter-spacing:0.12em;">
            <span class="s6-led"></span><span>${p.code || "POS VISUAL SPEC"}</span>
          </div>
          <div style="font-family:var(--font-heavy);font-size:54px;color:${ink};margin-top:6px;">${p.title || "词性视觉表达图例"}</div>
        </div>
        <div style="text-align:right;max-width:660px;">
          <div class="cp-mint-pill" style="font-size:19px;">${p.badge || "1080P 旗舰参考"}</div>
          <div style="font-size:21px;color:${subInk};margin-top:10px;">${p.subtitle || ""}</div>
        </div>
      </div>
      <div style="position:absolute;left:92px;right:92px;top:248px;bottom:76px;display:grid;grid-template-columns:repeat(${cards.length || 2}, 1fr);gap:34px;">
        ${cards
          .map(
            (c) => `
            <div class="${cardCls}" style="padding:28px 30px;display:flex;flex-direction:column;justify-content:space-between;">
              ${bracketsHTML()}
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <span style="font-family:var(--font-geom);font-size:17px;font-weight:700;color:${p.dark ? "#34f59a" : "var(--cp-emerald-deep)"};">${c.tag || ""}</span>
                  <span style="font-size:16px;color:${subInk};">${c.dim || ""}</span>
                </div>
                <div style="font-size:31px;font-weight:700;color:${ink};margin-top:8px;">${c.heading || ""}</div>
              </div>
              <div style="flex:1;display:flex;align-items:center;justify-content:center;margin:18px 0;position:relative;overflow:hidden;">
                ${c.visualHtml || ""}
              </div>
              <div style="border-top:1.5px solid ${p.dark ? "rgba(255,255,255,0.12)" : "#cfd3ce"};padding-top:16px;font-size:20px;line-height:1.52;color:${subInk};">
                ${c.rule || ""}
              </div>
            </div>
          `
          )
          .join("")}
      </div>
    `;
    return function update() {};
  }

  global.CPScenes = {
    phoneEntriesHook: mountPhoneEntriesHook,
    darkTerminalBrandsIso: mountDarkTerminalBrandsIso,
    dotMatrixFlywheel: mountDotMatrixFlywheel,
    dialogueAndAiCleanup: mountDialogueAndAiCleanup,
    tactileFolderAnd3dHighlight: mountTactileFolderAnd3dHighlight,
    techArchitectureNeural: mountTechArchitectureNeural,
    bypassTopologyAndDesktopUI: mountBypassTopologyAndDesktopUI,
    hybridMediaFrameAndSurround: mountHybridMediaFrameAndSurround,
    posShowcasePlate: mountPosShowcasePlate,
  };
})(window);
