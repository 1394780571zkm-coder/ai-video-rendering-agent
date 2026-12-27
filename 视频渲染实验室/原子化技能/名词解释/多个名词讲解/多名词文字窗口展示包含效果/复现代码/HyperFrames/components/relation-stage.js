(() => {
  const graph = window.RELATION_GRAPH;
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.relations)) {
    throw new Error("RELATION_GRAPH is missing or invalid.");
  }

  const root = document.querySelector('[data-composition-id="noun-relations"]');
  const scene = document.getElementById("relation-scene");
  const ambientVideo = document.getElementById("ambient-video");
  const world = document.getElementById("camera-world");
  const nodeLayer = document.getElementById("node-layer");
  const relationLayer = document.getElementById("relation-layer");
  const relationLabelLayer = document.getElementById("relation-label-layer");
  const duration = Number(graph.duration);

  Object.entries({
    root,
    scene,
    ambientVideo,
    world,
    nodeLayer,
    relationLayer,
    relationLabelLayer,
  }).forEach(([name, element]) => {
    if (!element) throw new Error(`Relation stage is missing #${name}.`);
  });

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error("RELATION_GRAPH.duration must be a positive number.");
  }

  scene.dataset.duration = String(duration);
  ambientVideo.dataset.duration = String(duration);

  const slotPositions = {
    center: { x: 960, y: 540 },
    left: { x: 330, y: 540 },
    right: { x: 1600, y: 540 },
    up: { x: 960, y: 248 },
    down: { x: 960, y: 818 },
  };

  const tones = new Set(["crimson", "emerald", "charcoal", "ivory", "amber"]);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const lerp = (min, max, t) => min + (max - min) * t;
  const create = (tag, className) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    return element;
  };

  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const childrenByParent = new Map();
  graph.nodes.forEach((node) => {
    if (!node.containedBy) return;
    const children = childrenByParent.get(node.containedBy) || [];
    children.push(node);
    childrenByParent.set(node.containedBy, children);
  });

  const topNodes = graph.nodes.filter((node) => !node.containedBy);
  const layoutById = new Map();
  const frameById = new Map();
  const glowById = new Map();
  const childLayerByParent = new Map();
  const childLayoutById = new Map();

  topNodes.forEach((node) => {
    const placement = node.placement || "center";
    const position = slotPositions[placement];
    if (!position) throw new Error(`Unknown placement "${placement}" for ${node.id}.`);

    const weight = clamp(Number(node.weight), 0.25, 1);
    const children = childrenByParent.get(node.id) || [];
    const hasChildren = children.length > 0;
    const width = Math.round(
      hasChildren ? lerp(430, 560, weight) : lerp(300, 430, weight),
    );
    const height = Math.round(
      hasChildren ? lerp(320, 440, weight) : lerp(190, 260, weight),
    );
    const tone = tones.has(node.tone) ? node.tone : "ivory";

    const group = create("div", "noun-group");
    group.id = `group-${node.id}`;
    group.dataset.nodeGroup = node.id;
    group.dataset.tone = tone;
    group.style.left = `${position.x}px`;
    group.style.top = `${position.y}px`;
    group.style.width = `${width}px`;
    group.style.height = `${height}px`;
    group.style.zIndex = String(10 + Math.round(weight * 10));

    const glow = create("div", "node-glow");
    glow.dataset.layoutIgnore = "";
    group.appendChild(glow);
    glowById.set(node.id, glow);

    const frame = create(
      "div",
      `noun-frame ${hasChildren ? "parent-window" : "simple-window"}`,
    );
    frame.id = `node-${node.id}`;
    frame.dataset.hfId = `node-${node.id}`;
    frame.style.setProperty(
      "--title-size",
      `${Math.round(lerp(56, 76, weight))}px`,
    );
    frame.style.setProperty(
      "--parent-title-size",
      `${Math.round(lerp(58, 76, weight))}px`,
    );

    const title = create("div", "noun-title");
    title.textContent = node.label;
    frame.appendChild(title);

    if (node.subtitle) {
      const subtitle = create("div", "noun-subtitle");
      subtitle.textContent = node.subtitle;
      frame.appendChild(subtitle);
    }

    if (hasChildren) {
      const tag = create("div", "containment-tag");
      tag.textContent = "包含";
      frame.appendChild(tag);
    }

    group.appendChild(frame);
    frameById.set(node.id, frame);

    if (hasChildren) {
      const childLayer = create("div", "child-layer");
      children
        .slice()
        .sort((a, b) => Number(a.revealAt) - Number(b.revealAt))
        .forEach((child) => {
          const childWeight = clamp(Number(child.weight), 0.2, 0.8);
          const childFrame = create("div", "noun-frame child-frame");
          childFrame.id = `node-${child.id}`;
          childFrame.dataset.hfId = `node-${child.id}`;
          const childWidth =
            children.length === 1
              ? Math.round(clamp(width * 0.68, 240, 360))
              : Math.round(clamp(width * 0.42, 180, 250));
          const childHeight = Math.round(clamp(height * 0.39, 126, 176));
          childFrame.style.width = `${childWidth}px`;
          childFrame.style.height = `${childHeight}px`;
          childFrame.style.setProperty(
            "--child-title-size",
            `${Math.round(lerp(38, 52, childWeight))}px`,
          );

          const childTitle = create("div", "noun-title");
          childTitle.textContent = child.label;
          childFrame.appendChild(childTitle);

          if (child.subtitle) {
            const childSubtitle = create("div", "noun-subtitle");
            childSubtitle.textContent = child.subtitle;
            childFrame.appendChild(childSubtitle);
          }

          childLayer.appendChild(childFrame);
          frameById.set(child.id, childFrame);
          childLayoutById.set(child.id, {
            x: position.x,
            y: position.y,
            width: childWidth,
            height: childHeight,
            parentId: node.id,
          });
        });
      group.appendChild(childLayer);
      childLayerByParent.set(node.id, childLayer);
    }

    nodeLayer.appendChild(group);
    layoutById.set(node.id, { ...position, width, height, placement, group });
  });

  const supportRadius = (layout, ux, uy) =>
    Math.abs(ux) * (layout.width / 2) + Math.abs(uy) * (layout.height / 2);

  const railById = new Map();
  const railLabelById = new Map();

  graph.relations.forEach((relation) => {
    const fromLayout = layoutById.get(relation.from);
    const toLayout = layoutById.get(relation.to);
    if (!fromLayout || !toLayout) {
      throw new Error(`Parallel relation ${relation.id} must connect top-level nodes.`);
    }

    const dx = toLayout.x - fromLayout.x;
    const dy = toLayout.y - fromLayout.y;
    const centerDistance = Math.hypot(dx, dy);
    const ux = dx / centerDistance;
    const uy = dy / centerDistance;
    const fromRadius = supportRadius(fromLayout, ux, uy);
    const toRadius = supportRadius(toLayout, ux, uy);
    const availableGap = Math.max(0, centerDistance - fromRadius - toRadius);
    const edgeClearance = clamp(availableGap * 0.18, 4, 20);
    const startInset = fromRadius + edgeClearance;
    const endInset = toRadius + edgeClearance;
    const startX = fromLayout.x + ux * startInset;
    const startY = fromLayout.y + uy * startInset;
    const railLength = Math.max(8, centerDistance - startInset - endInset);
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    const color = relation.color || "#E46C76";

    const pose = create("div", "relation-rail");
    pose.id = `relation-${relation.id}`;
    pose.dataset.hfId = `relation-${relation.id}`;
    pose.style.left = `${startX}px`;
    pose.style.top = `${startY - 9}px`;
    pose.style.width = `${railLength}px`;
    pose.style.setProperty("--rail-color", color);
    pose.style.transform = `rotate(${angle}deg)`;

    const reveal = create("div", "rail-reveal");
    const segments = create("div", "rail-segments");
    segments.style.setProperty("--rail-color", color);
    reveal.appendChild(segments);
    pose.appendChild(reveal);
    relationLayer.appendChild(pose);
    railById.set(relation.id, { reveal, segments });

    const label = create("div", "relation-label");
    label.id = `relation-label-${relation.id}`;
    label.dataset.hfId = `relation-label-${relation.id}`;
    label.dataset.layoutAllowOverlap = "";
    label.textContent = relation.label || "并列";
    label.style.left = `${(fromLayout.x + toLayout.x) / 2}px`;
    label.style.top = `${(fromLayout.y + toLayout.y) / 2 - 38}px`;
    label.style.setProperty("--rail-color", color);
    relationLabelLayer.appendChild(label);
    railLabelById.set(relation.id, label);
  });

  window.__timelines = window.__timelines || {};
  const tl = gsap.timeline({ paused: true });

  const tiltForPlacement = {
    center: 0,
    left: 7,
    right: -7,
    up: 4,
    down: -4,
  };
  const entryVector = {
    center: { x: 0, y: 72 },
    left: { x: -190, y: 18 },
    right: { x: -96, y: 18 },
    up: { x: 0, y: -150 },
    down: { x: 0, y: 150 },
  };

  graph.nodes.forEach((node) => {
    const frame = frameById.get(node.id);
    const revealAt = Number(node.revealAt);
    const parentLayout = node.containedBy
      ? layoutById.get(node.containedBy)
      : layoutById.get(node.id);
    const placement = parentLayout?.placement || "center";
    const hasEarlyContainedChild =
      !node.containedBy &&
      (childrenByParent.get(node.id) || []).some(
        (child) => Number(child.revealAt) < revealAt,
      );
    const vector = node.containedBy
      ? { x: 0, y: 24 }
      : hasEarlyContainedChild
        ? { x: 0, y: 0 }
      : entryVector[placement];
    const finalTilt = node.containedBy ? 0 : tiltForPlacement[placement];
    const startTilt = node.containedBy
      ? 0
      : finalTilt + (finalTilt >= 0 ? 8 : -8);

    tl.set(
      frame,
      {
        opacity: 0,
        scale: node.containedBy ? 0.58 : 0.78,
        x: vector.x,
        y: vector.y,
        rotationY: startTilt,
      },
      0,
    );
    tl.fromTo(
      frame,
      {
        opacity: 0,
        scale: node.containedBy ? 0.58 : 0.78,
        x: vector.x,
        y: vector.y,
        rotationY: startTilt,
      },
      {
        opacity: 1,
        scale: 1,
        x: 0,
        y: 0,
        rotationY: finalTilt,
        duration: node.containedBy ? 0.52 : 0.72,
        ease: node.containedBy ? "expo.out" : "power3.out",
        immediateRender: false,
      },
      revealAt,
    );

    if (!node.containedBy) {
      const glow = glowById.get(node.id);
      tl.set(glow, { opacity: 0, scale: 0.86 }, 0);
      tl.fromTo(
        glow,
        { opacity: 0, scale: 0.86 },
        {
          opacity: 0.24,
          scale: 1,
          duration: 0.82,
          ease: "power2.out",
          immediateRender: false,
        },
        Math.max(0.1, revealAt - 0.08),
      );
    }
  });

  childLayerByParent.forEach((childLayer, parentId) => {
    const parent = nodesById.get(parentId);
    const parentLayout = layoutById.get(parentId);
    const parentRevealAt = Number(parent?.revealAt);
    const hasEarlyChild = (childrenByParent.get(parentId) || []).some(
      (child) => Number(child.revealAt) < parentRevealAt,
    );
    if (!hasEarlyChild || !parentLayout) return;

    const preContainmentOffsetY = -Math.round(parentLayout.height * 0.2);
    tl.set(childLayer, { y: preContainmentOffsetY, z: 56 }, 0);
    tl.to(
      childLayer,
      {
        y: 0,
        z: 56,
        duration: 0.72,
        ease: "power3.inOut",
      },
      Math.max(0.2, parentRevealAt - 0.12),
    );
  });

  graph.relations.forEach((relation) => {
    const rail = railById.get(relation.id);
    const label = railLabelById.get(relation.id);
    const revealAt = Number(
      relation.revealAt ??
        Math.max(
          Number(nodesById.get(relation.from)?.revealAt || 0),
          Number(nodesById.get(relation.to)?.revealAt || 0),
        ) + 0.2,
    );

    tl.set(rail.reveal, { opacity: 0, scaleX: 0 }, 0);
    tl.set(rail.segments, { x: 0 }, 0);
    tl.set(label, { opacity: 0, scale: 0.78 }, 0);
    tl.fromTo(
      rail.reveal,
      { opacity: 0, scaleX: 0 },
      {
        opacity: 1,
        scaleX: 1,
        duration: 0.58,
        ease: "power3.out",
        immediateRender: false,
      },
      revealAt,
    );
    const flowCycleDuration = 0.55;
    const flowDuration = Math.max(flowCycleDuration, duration - revealAt);
    const flowRepeats = Math.max(
      0,
      Math.ceil(flowDuration / flowCycleDuration) - 1,
    );
    tl.fromTo(
      rail.segments,
      { x: 0 },
      {
        x: 22,
        duration: flowCycleDuration,
        repeat: flowRepeats,
        ease: "none",
        immediateRender: false,
      },
      revealAt,
    );
    tl.fromTo(
      label,
      { opacity: 0, scale: 0.78 },
      {
        opacity: 1,
        scale: 1,
        duration: 0.38,
        ease: "expo.out",
        immediateRender: false,
      },
      revealAt + 0.18,
    );
  });

  const camera = { x: 0, y: 0, scale: 1.22 };
  const applyCamera = () => {
    world.style.transform = `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale})`;
  };
  applyCamera();

  const cameraDirections = new Set(["none", "left", "right", "up", "down"]);
  const wideAngleWorldBias = {
    none: { x: 0, y: 0 },
    left: { x: 36, y: 0 },
    right: { x: -36, y: 0 },
    up: { x: 0, y: 28 },
    down: { x: 0, y: -28 },
  };
  const wideAngleScaleForStage = (visibleTopCount) => {
    if (visibleTopCount <= 1) return 1.08;
    if (visibleTopCount === 2) return 1.02;
    return Math.max(0.66, 0.78 - (visibleTopCount - 3) * 0.08);
  };
  const visibleBoxesAt = (stageTime) => {
    const boxes = topNodes
      .filter((candidate) => Number(candidate.revealAt) <= stageTime)
      .map((candidate) => layoutById.get(candidate.id))
      .filter(Boolean);

    graph.nodes
      .filter((candidate) => candidate.containedBy)
      .filter((candidate) => {
        const parent = nodesById.get(candidate.containedBy);
        return (
          Number(candidate.revealAt) <= stageTime &&
          Number(parent?.revealAt) > stageTime
        );
      })
      .forEach((candidate) => {
        const childLayout = childLayoutById.get(candidate.id);
        if (childLayout) boxes.push(childLayout);
      });

    return boxes;
  };
  const balancedCameraTarget = (boxes, scale) => {
    const minX = Math.min(...boxes.map((box) => box.x - box.width / 2));
    const maxX = Math.max(...boxes.map((box) => box.x + box.width / 2));
    const minY = Math.min(...boxes.map((box) => box.y - box.height / 2));
    const maxY = Math.max(...boxes.map((box) => box.y + box.height / 2));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    return {
      x: (960 - centerX) * scale,
      y: (540 - centerY) * scale,
    };
  };
  const hasVisibleParallelNeighbor = (node, stageTime) =>
    graph.relations.some((relation) => {
      if (relation.kind !== "parallel") return false;
      const otherId =
        relation.from === node.id
          ? relation.to
          : relation.to === node.id
            ? relation.from
            : null;
      if (!otherId) return false;
      const other = nodesById.get(otherId);
      return Boolean(
        other &&
          !other.containedBy &&
          Number(other.revealAt) < stageTime,
      );
    });

  topNodes
    .slice()
    .sort((a, b) => Number(a.revealAt) - Number(b.revealAt))
    .forEach((node, index) => {
      const direction = node.cameraMove || "none";
      if (!cameraDirections.has(direction)) {
        throw new Error(`Unknown cameraMove "${direction}" for ${node.id}.`);
      }
      const stageTime = Number(node.revealAt);
      const visibleTopCount = topNodes.filter(
        (candidate) => Number(candidate.revealAt) <= stageTime,
      ).length;
      const stageScale = wideAngleScaleForStage(visibleTopCount);
      const visibleBoxes = visibleBoxesAt(stageTime);
      const target = balancedCameraTarget(visibleBoxes, stageScale);
      const switchesView =
        direction !== "none" &&
        hasVisibleParallelNeighbor(node, stageTime);

      if (!switchesView) {
        tl.to(
          camera,
          {
            x: target.x,
            y: target.y,
            scale: stageScale,
            duration: 0.86,
            ease: "power3.inOut",
            onUpdate: applyCamera,
          },
          Math.max(0.2, stageTime - 0.24),
        );
        return;
      }

      const worldBias = wideAngleWorldBias[direction];
      const pullBackAt = Math.max(0.2, stageTime - 0.34);
      const settleAt = pullBackAt + 0.22;
      tl.addLabel(`camera-wide-${node.id}`, pullBackAt);
      tl.to(
        camera,
        {
          x: target.x + worldBias.x,
          y: target.y + worldBias.y,
          scale: Math.max(0.64, stageScale - 0.02),
          duration: 0.22,
          ease: "power3.in",
          onUpdate: applyCamera,
        },
        pullBackAt,
      );
      tl.to(
        camera,
        {
          x: target.x,
          y: target.y,
          scale: stageScale,
          duration: 0.24,
          ease: "power3.out",
          onUpdate: applyCamera,
        },
        settleAt,
      );
    });

  const marker = document.getElementById("ambient-marker");
  tl.fromTo(
    marker,
    { x: 0, y: 0, rotation: -8, scale: 0.96 },
    {
      x: 78,
      y: -24,
      rotation: 24,
      scale: 1.04,
      duration: Math.max(0.5, duration - 0.2),
      ease: "sine.inOut",
    },
    0.2,
  );

  window.__nounRelationTimeline = tl;
  window.__timelines[root.dataset.compositionId] = tl;
})();
