window.buildPieChartInterface = function buildPieChartInterface() {
  const data = window.PIE_CHART_DATA;
  if (!data) throw new Error("PIE_CHART_DATA is missing. Run the production script first.");
  const get = (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing required element #${id}`);
    return element;
  };

  get("title-line-1").textContent = data.titleLines[0];
  get("title-line-2").textContent = data.titleLines[1];
  get("source-text").textContent = data.source;
  get("core-name").textContent = data.coreLabel;
  get("core-value").textContent = data.coreValue;

  const labelsLayer = get("labels-layer");
  const leaders = get("leaders");
  const microGridDots = get("micro-grid-dots");
  for (let row = 0; row < 5; row += 1) {
    for (let column = 0; column < 11; column += 1) {
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", String(5 + column * 18));
      dot.setAttribute("cy", String(3 + row * 18));
      dot.setAttribute("r", "1.8");
      microGridDots.appendChild(dot);
    }
  }

  function readableLabelColor(hex) {
    const raw = hex.replace("#", "");
    const rgb = [0, 2, 4].map((offset) => Number.parseInt(raw.slice(offset, offset + 2), 16));
    const background = [7, 81, 125];
    const luminance = (values) => {
      const linear = values.map((value) => {
        const channel = value / 255;
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    };
    const bgLuminance = luminance(background);
    let candidate = rgb;
    for (let step = 0; step <= 10; step += 1) {
      const foreground = luminance(candidate);
      const ratio = (Math.max(foreground, bgLuminance) + 0.05) / (Math.min(foreground, bgLuminance) + 0.05);
      if (ratio >= 3.2) break;
      candidate = candidate.map((value) => Math.round(value + (255 - value) * 0.18));
    }
    return `rgb(${candidate.join(", ")})`;
  }

  data.segments.forEach((segment) => {
    const label = document.createElement("article");
    label.id = `label-${segment.id}`;
    label.className = "data-label";
    label.dataset.side = segment.labelSide;
    label.dataset.segmentId = segment.id;
    label.style.top = `${segment.labelY}px`;
    label.style.setProperty("--segment-color", readableLabelColor(segment.color));
    label.style.setProperty("--raw-segment-color", segment.color);
    label.innerHTML = `
      <div class="data-percent-row">
        ${segment.labelSide === "right" ? '<span class="data-color-dot"></span>' : ""}
        <span class="data-percent" id="percent-${segment.id}">0%</span>
        ${segment.labelSide === "left" ? '<span class="data-color-dot"></span>' : ""}
      </div>
      <div class="data-name">${segment.label}</div>
    `;
    labelsLayer.appendChild(label);

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.id = `leader-${segment.id}`;
    path.classList.add("leader-path");
    path.setAttribute("stroke", segment.color);
    path.setAttribute("d", "M 960 540 L 960 540 L 960 540");
    leaders.appendChild(path);

    const terminal = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    terminal.id = `terminal-${segment.id}`;
    terminal.classList.add("leader-terminal");
    terminal.setAttribute("r", "7");
    terminal.setAttribute("fill", segment.color);
    leaders.appendChild(terminal);
  });

  const timeline = window.__timelines["precision-3d-pie-chart"];
  timeline.addLabel("open", 0.22);
  timeline.fromTo(
    "#title-block",
    { x: -34, opacity: 0 },
    { x: 0, opacity: 1, duration: 0.72, ease: "power4.out", immediateRender: false },
    "open",
  );
  timeline.fromTo(
    "#title-rule span",
    { scaleX: 0 },
    { scaleX: 1, duration: 0.88, ease: "expo.out", immediateRender: false },
    "open+=0.28",
  );
  timeline.fromTo(
    "#micro-grid",
    { opacity: 0 },
    { opacity: 0.58, duration: 0.72, ease: "sine.out", immediateRender: false },
    1.84,
  );
  timeline.fromTo(
    ["#blue-orbit", "#warm-orbit"],
    { scale: 0.84, opacity: 0 },
    { scale: 1, opacity: 1, duration: 1.35, ease: "sine.out", stagger: 0.12, immediateRender: false },
    0.48,
  );

  timeline.addLabel("assembled", 2.18);
  timeline.fromTo(
    "#core-label",
    { scale: 0.76, opacity: 0 },
    { scale: 1, opacity: 1, duration: 0.72, ease: "power4.out", immediateRender: false },
    1.62,
  );

  data.segments.forEach((segment, index) => {
    const label = `#label-${segment.id}`;
    const leader = `#leader-${segment.id}`;
    const terminal = `#terminal-${segment.id}`;
    const direction = segment.labelSide === "left" ? -38 : 38;
    const percent = get(`percent-${segment.id}`);
    const counterState = { value: 0 };
    const entryAt = 2.08 + index * 0.08;

    timeline.fromTo(
      label,
      { x: direction, opacity: 0 },
      { x: 0, opacity: 1, duration: 0.62, ease: index % 2 === 0 ? "power3.out" : "circ.out", immediateRender: false },
      entryAt,
    );
    timeline.fromTo(
      [leader, terminal],
      { opacity: 0 },
      { opacity: 0.9, duration: 0.42, ease: "power2.out", immediateRender: false },
      entryAt + 0.16,
    );
    timeline.to(
      counterState,
      {
        value: segment.value,
        duration: 0.92,
        ease: "power3.out",
        onUpdate: () => {
          percent.textContent = `${Math.round(counterState.value)}%`;
        },
      },
      entryAt,
    );
    timeline.fromTo(
      percent,
      { scale: 0.58 },
      { scale: 1, duration: 0.92, ease: "power3.out", immediateRender: false },
      entryAt,
    );

    const focusIn = segment.focusAt;
    const focusOut = focusIn + segment.focusDuration * 0.7;
    timeline.to(
      label,
      { scale: 1.085, x: segment.labelSide === "left" ? -12 : 12, duration: 0.28, ease: "expo.out" },
      focusIn,
    );
    timeline.to([leader, terminal], { opacity: 1, duration: 0.22, ease: "power1.out" }, focusIn);
    timeline.to(label, { scale: 1, x: 0, duration: 0.32, ease: "sine.inOut" }, focusOut);
    timeline.to([leader, terminal], { opacity: 0.9, duration: 0.24, ease: "power1.in" }, focusOut);
  });

  timeline.fromTo(
    "#source-note",
    { y: 22, opacity: 0 },
    { y: 0, opacity: 1, duration: 0.62, ease: "power3.out", immediateRender: false },
    2.62,
  );
  timeline.to("#blue-orbit", { scale: 1.018, opacity: 0.78, duration: 1.5, yoyo: true, repeat: 2, ease: "sine.inOut" }, 3.0);

  timeline.seek(0);
};
