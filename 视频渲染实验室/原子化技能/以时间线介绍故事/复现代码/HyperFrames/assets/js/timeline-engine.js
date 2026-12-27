import * as THREE from "three";
import {
  PAPER_HEX,
  INK_HEX,
  clamp,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  phase,
  createRoundedOutlinePlane,
  createStandeeMesh,
  createPlinth,
  createSteppedPlinth,
  createPCTowerModel,
  createServerFarmModel,
  createGPUStackModel,
  createBlackBoxLockModel,
  createCylinderModel,
  createUnitBlocksModel,
  createWireframeMountainModel,
  createRocketModel,
  createFlameSprite,
  createExplosionRig,
  createDataMatrixRig,
  createGroundTextPlane,
  createMiniBranchQueue,
  createOrgGroup,
  createHighlightZone,
  createGalleryWall,
  createConnectorLine,
  createPersonStandeeMesh,
  createCutoutStandee,
  createChapterMarker,
} from "./models-3d.js";
import { createOverlayController } from "./overlay-2d.js";

const WIDTH = 1920;
const HEIGHT = 1080;

const sceneCfg = window.TIMELINE_SCENE || { duration: 28, tracks: [], nodes: [], effects: [], overlays: [], camera: [] };
const DURATION = Number(sceneCfg.duration) > 0 ? Number(sceneCfg.duration) : 28;

const canvas = document.getElementById("gl-canvas");
const stage3d = document.getElementById("stage-3d");
const overlayLayer = document.getElementById("overlay-layer");
const dateHud = document.getElementById("date-pill-hud");

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
});
renderer.setSize(WIDTH, HEIGHT, false);
renderer.setPixelRatio(1);
renderer.setClearColor(PAPER_HEX, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(PAPER_HEX);

const camera = new THREE.PerspectiveCamera(34, WIDTH / HEIGHT, 0.1, 220);

// Clean studio architectural lighting (flat & crisp, no muddy shadows)
scene.add(new THREE.AmbientLight(0xffffff, 1.85));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
keyLight.position.set(-14, 28, 18);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0xf6f6f2, 0.55);
fillLight.position.set(16, 12, -10);
scene.add(fillLight);

// Z=0 Infinite pure warm-white paper plane + subtle architectural grid lines (NO GRADIENTS)
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(320, 180),
  new THREE.MeshBasicMaterial({ color: PAPER_HEX })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = 0;
scene.add(ground);

const gridHelper = new THREE.GridHelper(240, 240, 0xdadbd5, 0xe3e3de);
gridHelper.position.y = 0.004;
scene.add(gridHelper);

// Z=1 Semantic Timeline Rails + Ticks + Flat Ground Dates
const trackMap = new Map();
const railUpdaters = [];

for (const tr of sceneCfg.tracks || []) {
  const trGroup = new THREE.Group();
  const z = Number(tr.z || 0);
  const startX = Number(tr.startX ?? -16);
  const endX = Number(tr.endX ?? 48);
  const length = Math.max(4, endX - startX);
  const color = new THREE.Color(tr.color || "#2e9e7e");

  const railGeo = new THREE.PlaneGeometry(length, 0.075);
  railGeo.translate(length / 2, 0, 0);
  const railMesh = new THREE.Mesh(railGeo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
  railMesh.rotation.x = -Math.PI / 2;
  railMesh.position.set(startX, 0.012, z);
  trGroup.add(railMesh);

  // Track ticks & flat ground date strings
  for (const tk of tr.ticks || []) {
    const tx = Number(tk.x || 0);
    const tickMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.055, 0.42),
      new THREE.MeshBasicMaterial({ color: INK_HEX, side: THREE.DoubleSide })
    );
    tickMesh.rotation.x = -Math.PI / 2;
    tickMesh.position.set(tx, 0.014, z);
    trGroup.add(tickMesh);

    if (tk.label) {
      const datePlane = createGroundTextPlane(tk.label, {
        width: 2.3,
        height: 0.62,
        fontSize: 66,
        color: "#222428",
      });
      datePlane.position.set(tx, 0.014, z + 0.62);
      trGroup.add(datePlane);
    }
  }

  scene.add(trGroup);
  trackMap.set(tr.id, { cfg: tr, z });

  const drawStart = Number(tr.drawStart ?? 0);
  const drawDuration = Number(tr.drawDuration ?? 0.9);
  railUpdaters.push((t) => {
    const p = easeOutCubic(phase(t, drawStart, drawDuration));
    railMesh.scale.x = Math.max(0.0001, p);
    trGroup.visible = p > 0.001;
  });
}

// Z=2..4 Nodes (Standees, 3D models, Counters, Mini branches, Org groups)
const nodeObjects = new Map();
const nodeUpdaters = [];

function buildModel3D(kind, cfg) {
  switch (kind) {
    case "pc":
      return createPCTowerModel();
    case "server_farm":
      return createServerFarmModel(cfg.cols || 5, cfg.rows || 3);
    case "gpu_stack":
      return createGPUStackModel(cfg.count || 4);
    case "blackbox":
      return createBlackBoxLockModel();
    case "cylinder":
      return createCylinderModel(cfg.fillRatio ?? 0.65);
    case "blocks":
      return createUnitBlocksModel(cfg.count || 6);
    case "mountain":
      return createWireframeMountainModel(cfg.height || 3.2, cfg.radius || 1.65, cfg.groundLabel || "");
    case "rocket":
      return createRocketModel();
    default:
      return createBlackBoxLockModel();
  }
}

for (const nd of sceneCfg.nodes || []) {
  const trInfo = trackMap.get(nd.track) || { z: 0 };
  const railZ = trInfo.z;
  const x = Number(nd.x || 0);
  const zOffset = Number(nd.zOffset ?? -2.4);
  const z = railZ + zOffset;
  const at = Number(nd.at ?? 0);

  const root = new THREE.Group();
  root.position.set(x, 0, z);
  scene.add(root);

  let topY = 2.2;
  let mainVisual = root;

  if (nd.type === "standee") {
    const standee = createStandeeMesh(nd);
    const w = standee.width;
    const h = standee.height;
    const useStepped = Boolean(nd.steppedPlinth || (standee.tier === "high" && nd.plinth !== false));
    const useRegularPlinth = !useStepped && Boolean(nd.plinth) && standee.tier !== "low";

    // Connector dot on rail + stem line (thinner minimalist line for low-importance branches)
    const stemClearance = standee.tier === "low" ? 0.96 : useStepped ? 1.42 : 1.15;
    const stemLen = Math.abs(zOffset) - stemClearance;
    if (stemLen > 0.1) {
      const dir = zOffset < 0 ? 1 : -1;
      const dotRadius = standee.tier === "low" ? 0.08 : standee.tier === "high" ? 0.13 : 0.11;
      const dotColor = standee.tier === "low" ? 0x5c6470 : INK_HEX;
      const dot = new THREE.Mesh(
        new THREE.CircleGeometry(dotRadius, 20),
        new THREE.MeshBasicMaterial({ color: dotColor })
      );
      dot.rotation.x = -Math.PI / 2;
      dot.position.set(0, 0.018, -zOffset);
      root.add(dot);

      const stemW = standee.tier === "low" ? 0.032 : standee.tier === "high" ? 0.058 : 0.045;
      const stem = new THREE.Mesh(
        new THREE.PlaneGeometry(stemW, stemLen),
        new THREE.MeshBasicMaterial({ color: dotColor, side: THREE.DoubleSide })
      );
      stem.rotation.x = -Math.PI / 2;
      stem.position.set(0, 0.016, dir * (stemClearance + stemLen / 2));
      root.add(stem);
    }

    let plinthY = 0;
    let baseplate;
    if (useStepped) {
      const stepped = createSteppedPlinth(w + 0.42, 0.54, h * 0.92 + 0.24, standee.accentHex || "#0ca868");
      root.add(stepped.group);
      plinthY = stepped.totalHeight;
      baseplate = createRoundedOutlinePlane(w + 0.18, h * 0.84, 0.18, "#181818", standee.baseFill || "#ffffff", 6);
      baseplate.position.set(0, plinthY + 0.008, 0);
      root.add(baseplate);
    } else {
      const bpStroke = standee.tier === "low" ? "#454d59" : "#181818";
      const bpWidthPx = standee.tier === "low" ? 5.5 : 7;
      baseplate = createRoundedOutlinePlane(
        w + (standee.tier === "low" ? 0.22 : 0.34),
        h * (standee.tier === "low" ? 0.90 : 0.96),
        0.22,
        bpStroke,
        standee.baseFill || "#ffffff",
        bpWidthPx
      );
      baseplate.position.set(0, 0.015, 0);
      root.add(baseplate);
      if (useRegularPlinth) {
        plinthY = 0.42;
        const pl = createPlinth(w + 0.5, 0.42, h * 0.96 + 0.3);
        root.add(pl);
      }
    }

    topY = h + plinthY;
    const pivotZ = useStepped ? (h * 0.84) / 2 - 0.10 : (h * 0.96) / 2 - 0.15;
    standee.pivot.position.set(0, 0.02 + plinthY, pivotZ);
    root.add(standee.pivot);
    mainVisual = standee.pivot;

    // Optional ground launch shockwave ring
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.0, 48),
      new THREE.MeshBasicMaterial({ color: 0x35383e, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.02, 0);
    root.add(ring);

    nodeUpdaters.push((t) => {
      const baseP = easeOutCubic(phase(t, Math.max(0, at - 0.22), 0.25));
      root.visible = baseP > 0.001;
      baseplate.scale.setScalar(Math.max(0.001, baseP));

      const popP = phase(t, at, 0.44);
      const rot = -Math.PI / 2 * (1 - easeOutBack(popP, 1.45));
      standee.pivot.rotation.x = rot;
      standee.pivot.visible = popP > 0.01;

      if (nd.shockwaveOnEnter) {
        const rp = phase(t, at + 0.06, 0.72);
        ring.visible = rp > 0 && rp < 1;
        ring.scale.setScalar(1.4 + easeOutCubic(rp) * 4.4);
        ring.material.opacity = (1 - rp) * 0.52;
      } else {
        ring.visible = false;
      }
    });
  } else if (nd.type === "model3d") {
    const plinthH = nd.plinth ? 0.42 : 0;
    if (nd.plinth) {
      root.add(createPlinth(nd.plinthW || 3.4, plinthH, nd.plinthD || 2.8));
    }
    const model = buildModel3D(nd.modelKind, nd);
    model.position.y = plinthH;
    root.add(model);
    mainVisual = model;
    topY = plinthH + (nd.topY || (nd.modelKind === "pc" ? 2.35 : nd.modelKind === "mountain" ? nd.height || 3.2 : 2.0));

    if (nd.groundLabel && nd.modelKind !== "mountain") {
      const lbl = createGroundTextPlane(nd.groundLabel, {
        width: 3.4,
        height: 0.66,
        fontSize: 56,
        color: "#222428",
      });
      lbl.position.set(0, 0.02, (nd.plinthD || 2.4) / 2 + 0.55);
      root.add(lbl);
    }

    nodeUpdaters.push((t) => {
      const p = phase(t, at, 0.46);
      root.visible = p > 0.001;
      if (nd.modelKind === "server_farm" && model.userData.racks) {
        for (const r of model.userData.racks) {
          const rp = phase(t, at + r.idx * 0.035, 0.36);
          r.rack.scale.set(1, Math.max(0.001, easeOutBack(rp, 1.25)), 1);
          r.rack.visible = rp > 0.01;
        }
      } else {
        model.scale.setScalar(Math.max(0.001, easeOutBack(p, 1.35)));
      }
    });
  } else if (nd.type === "counter") {
    const plane = createGroundTextPlane(nd.initialText || "0", {
      width: nd.width || 5.2,
      height: nd.height || 1.7,
      fontSize: nd.fontSize || 112,
      topLabel: nd.topLabel || "",
      unitPill: nd.unitPill || "",
      unitColor: nd.unitColor || "#d9462f",
      color: "#151515",
    });
    plane.position.y = 0.025;
    root.add(plane);

    const rollStart = Number(nd.rollStart ?? at);
    const rollDuration = Number(nd.rollDuration ?? 2.2);
    const fromVal = Number(nd.from ?? 0);
    const toVal = Number(nd.to ?? 100000);
    const suffix = nd.suffix || "";

    nodeUpdaters.push((t) => {
      const visP = easeOutCubic(phase(t, at, 0.30));
      root.visible = visP > 0.001;
      plane.material.opacity = visP;
      const rp = easeOutCubic(phase(t, rollStart, rollDuration));
      const val = Math.round(fromVal + (toVal - fromVal) * rp);
      plane.userData.setText(val.toLocaleString("en-US") + suffix);
    });
  } else if (nd.type === "mini_branch") {
    const queue = createMiniBranchQueue(nd);
    root.add(queue);
    nodeUpdaters.push((t) => {
      const p = easeOutCubic(phase(t, at, 0.55));
      root.visible = p > 0.001;
      queue.scale.setScalar(Math.max(0.001, p));
    });
  } else if (nd.type === "org_group") {
    const org = createOrgGroup(nd);
    root.add(org);
    nodeUpdaters.push((t) => {
      const p = phase(t, at, 0.48);
      root.visible = p > 0.001;
      org.scale.setScalar(Math.max(0.001, easeOutCubic(p)));
      if (org.userData.standeePivot) {
        const sp = phase(t, at + 0.12, 0.42);
        org.userData.standeePivot.rotation.x = -Math.PI / 2 * (1 - easeOutBack(sp, 1.4));
      }
    });
  } else if (nd.type === "highlight_zone") {
    const hz = createHighlightZone(nd);
    root.add(hz);
    nodeUpdaters.push((t) => {
      const p = easeOutBack(phase(t, at, 0.42), 1.3);
      root.visible = p > 0.001;
      hz.scale.setScalar(Math.max(0.001, p));
    });
  } else if (nd.type === "gallery_wall") {
    const wall = createGalleryWall(nd);
    root.add(wall);
    nodeUpdaters.push((t) => {
      root.visible = t >= at;
      for (const c of wall.userData.cards || []) {
        const cp = phase(t, at + c.idx * 0.06, 0.34);
        c.mesh.visible = cp > 0.01;
        c.mesh.scale.setScalar(Math.max(0.001, easeOutBack(cp, 1.35)));
      }
    });
  } else if (nd.type === "person_standee") {
    const baseplate = createRoundedOutlinePlane(3.75, 2.25, 0.24, "#181818", "#ffffff", 7);
    baseplate.position.set(0, 0.015, 0);
    root.add(baseplate);
    const pCard = createPersonStandeeMesh(nd, () => renderTimelineAt(currentTime));
    pCard.pivot.position.set(0, 0.02, 0.96);
    root.add(pCard.pivot);
    mainVisual = pCard.pivot;
    topY = pCard.height;

    const stemLen = Math.abs(zOffset) - 1.15;
    if (stemLen > 0.1) {
      const dir = zOffset < 0 ? 1 : -1;
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.11, 20), new THREE.MeshBasicMaterial({ color: INK_HEX }));
      dot.rotation.x = -Math.PI / 2;
      dot.position.set(0, 0.018, -zOffset);
      root.add(dot);
      const stem = new THREE.Mesh(new THREE.PlaneGeometry(0.045, stemLen), new THREE.MeshBasicMaterial({ color: INK_HEX, side: THREE.DoubleSide }));
      stem.rotation.x = -Math.PI / 2;
      stem.position.set(0, 0.016, dir * (1.15 + stemLen / 2));
      root.add(stem);
    }

    nodeUpdaters.push((t) => {
      const bp = easeOutCubic(phase(t, Math.max(0, at - 0.2), 0.24));
      root.visible = bp > 0.001;
      baseplate.scale.setScalar(Math.max(0.001, bp));
      const popP = phase(t, at, 0.44);
      pCard.pivot.rotation.x = -Math.PI / 2 * (1 - easeOutBack(popP, 1.45));
      pCard.pivot.visible = popP > 0.01;
    });
  } else if (nd.type === "cutout_standee") {
    const cs = createCutoutStandee(nd, () => renderTimelineAt(currentTime));
    root.add(cs.group);
    mainVisual = cs.stand;
    topY = (nd.height || 2.75) + 0.45;
    const baseStandY = cs.stand.position.y;
    nodeUpdaters.push((t) => {
      const p = phase(t, at, 0.46);
      root.visible = p > 0.001;
      cs.group.scale.setScalar(Math.max(0.001, easeOutBack(p, 1.35)));
      if (p >= 1 && nd.microFloat !== false) {
        // Subtle 0.014 breathing so object stays tightly seated on its plinth
        cs.stand.position.y = baseStandY + (1 + Math.sin((t - at) * 2.2 + x * 0.4)) * 0.008;
      } else {
        cs.stand.position.y = baseStandY;
      }
    });
  } else if (nd.type === "chapter_marker") {
    const ch = createChapterMarker(nd);
    root.add(ch);
    nodeUpdaters.push((t) => {
      const p = easeOutCubic(phase(t, at, 0.5));
      root.visible = p > 0.001;
      ch.scale.setScalar(0.85 + 0.15 * p);
    });
  }

  // Optional in-place smooth exit / micro-replacement (nd.exitAt)
  if (Number.isFinite(Number(nd.exitAt))) {
    const exitAt = Number(nd.exitAt);
    const exitDur = Number(nd.exitDuration ?? 0.44);
    nodeUpdaters.push((t) => {
      if (t <= exitAt) {
        root.scale.setScalar(1);
        return;
      }
      const ep = easeInOutCubic(phase(t, exitAt, exitDur));
      if (ep >= 0.995) {
        root.visible = false;
      } else {
        root.scale.setScalar(Math.max(0.001, 1 - ep));
      }
    });
  }

  nodeObjects.set(nd.id, { cfg: nd, root, mainVisual, x, z, topY });
}

// Optional 3D Connectors between any two named nodes (因果/依赖/并列关系线 + 流量粒子脉冲)
for (const conn of sceneCfg.connectors || []) {
  const a = nodeObjects.get(conn.from);
  const b = nodeObjects.get(conn.to);
  if (!a || !b) continue;
  const rig = createConnectorLine({ x: a.x, z: a.z }, { x: b.x, z: b.z }, conn);
  scene.add(rig);
  const start = Number(conn.at ?? 0);
  const dur = Number(conn.duration ?? 0.55);
  const exitAt = Number.isFinite(Number(conn.exitAt)) ? Number(conn.exitAt) : null;
  const exitDur = Number(conn.exitDuration ?? 0.4);
  nodeUpdaters.push((t) => {
    if (exitAt !== null && t >= exitAt + exitDur) {
      rig.visible = false;
      return;
    }
    const p = easeOutCubic(phase(t, start, dur));
    const outMul = exitAt !== null && t > exitAt ? 1 - easeInOutCubic(phase(t, exitAt, exitDur)) : 1;
    rig.visible = p > 0.005 && outMul > 0.01;
    rig.userData.line.scale.x = Math.max(0.001, p * outMul);
    rig.userData.head.visible = p > 0.92 && outMul > 0.4;

    const packets = rig.userData.packets || [];
    if (packets.length > 0) {
      const flowStart = Number(conn.flowStart ?? start + dur * 0.6);
      const flowEnd = Number(conn.flowEnd ?? DURATION);
      const activeFlow = t >= flowStart && t <= flowEnd && outMul > 0.2;
      const fp = rig.userData.fromPos;
      const tp = rig.userData.toPos;
      packets.forEach((pkt, idx) => {
        if (!activeFlow) {
          pkt.visible = false;
          return;
        }
        const cyc = ((t - flowStart) * 0.95 + idx / packets.length) % 1;
        pkt.visible = true;
        pkt.position.x = fp.x + (tp.x - fp.x) * cyc;
        pkt.position.z = fp.z + (tp.z - fp.z) * cyc;
        const pulse = Math.sin(cyc * Math.PI);
        pkt.scale.setScalar(0.75 + 0.55 * pulse);
      });
    }

    // 3D Parabolic Energy Arc + Flying Orb + Target Standee Resonance Ripple (关联立牌空间跃迁动画)
    const { arcCurve, arcMesh, arcOutline, arcOrb, relayRing } = rig.userData;
    if (arcMesh && arcOutline && arcCurve) {
      const arcP = easeOutCubic(phase(t, start, dur));
      const totalIdx = arcMesh.userData.totalIndices || 2304;
      const drawCnt = Math.max(0, Math.floor((totalIdx * arcP) / 6) * 6);
      arcMesh.geometry.setDrawRange(0, drawCnt);
      arcOutline.geometry.setDrawRange(0, drawCnt);
      arcMesh.visible = arcP > 0.01 && outMul > 0.05;
      arcOutline.visible = arcP > 0.01 && outMul > 0.05;

      if (arcOrb) {
        const orbEnd = Number(conn.flowEnd ?? DURATION);
        const orbActive = t >= start && t <= orbEnd && outMul > 0.2;
        if (!orbActive) {
          arcOrb.visible = false;
        } else {
          arcOrb.visible = true;
          const orbT = t < start + dur ? arcP : ((t - (start + dur)) * 0.72) % 1;
          const pt = arcCurve.getPoint(clamp(orbT, 0, 1));
          arcOrb.position.copy(pt);
          arcOrb.scale.setScalar(0.85 + 0.35 * Math.sin(orbT * Math.PI));
        }
      }
    }

    if (relayRing) {
      const impactStart = start + dur * 0.88;
      const rp = phase(t, impactStart, 0.78);
      if (rp > 0 && rp < 1 && outMul > 0.2) {
        relayRing.visible = true;
        relayRing.scale.setScalar(1.1 + easeOutCubic(rp) * 3.6);
        relayRing.material.opacity = (1 - rp) * 0.72;
      } else {
        relayRing.visible = false;
      }
      // Subtle receiving acknowledgment pulse on target standee when link arrives
      const bounceP = phase(t, impactStart, 0.34);
      if (bounceP > 0 && bounceP < 1 && b.mainVisual) {
        const bs = 1 + Math.sin(bounceP * Math.PI) * 0.065;
        b.mainVisual.scale.setScalar(bs);
      } else if (b.mainVisual && bounceP >= 1) {
        b.mainVisual.scale.setScalar(1);
      }
    }
  });
}

// Z=5 Verb Effects (flame, explode, absorb_matrix, flatten_mountain)
const effectUpdaters = [];

for (const ef of sceneCfg.effects || []) {
  const target = nodeObjects.get(ef.target);
  if (!target) continue;

  if (ef.type === "flame") {
    const sp = createFlameSprite();
    sp.position.set(target.x, target.topY + 0.55, target.z);
    scene.add(sp);
    const start = Number(ef.start ?? 0);
    const end = Number(ef.end ?? DURATION);

    effectUpdaters.push((t) => {
      if (t < start || t > end) {
        sp.visible = false;
        return;
      }
      sp.visible = true;
      const enter = easeOutBack(phase(t, start, 0.32), 1.4);
      const pulse = 1 + Math.sin((t - start) * 14) * 0.08;
      const grow = ef.rampUp ? 0.88 + 0.42 * phase(t, start, Math.max(0.5, end - start)) : 1;
      const sc = enter * pulse * grow * (ef.scale || 1);
      sp.scale.set(1.25 * sc, 1.56 * sc, 1);
    });
  } else if (ef.type === "explode") {
    const rig = createExplosionRig(ef.seed || 2026);
    rig.group.position.set(target.x, 0.02, target.z);
    scene.add(rig.group);

    const detonateAt = Number(ef.detonateAt ?? ef.start ?? 5);
    const duration = Number(ef.duration ?? 1.55);

    effectUpdaters.push((t) => {
      const p = phase(t, detonateAt, duration);
      target.mainVisual.visible = t < detonateAt;
      rig.update(t >= detonateAt ? p : 0);
    });
  } else if (ef.type === "absorb_matrix") {
    const matrix = createDataMatrixRig({
      cols: ef.cols || 14,
      rows: ef.rows || 5,
      seed: ef.seed || 77,
    });
    const offsetZ = Number(ef.offsetZ ?? -2.9);
    matrix.group.position.set(target.x, 0.01, target.z + offsetZ);
    scene.add(matrix.group);

    const showAt = Number(ef.showAt ?? Math.max(0, (ef.start || 0) - 0.5));
    const start = Number(ef.start ?? 1.5);
    const duration = Number(ef.duration ?? 2.6);
    const targetLocal = new THREE.Vector3(0, 1.15, -offsetZ);

    effectUpdaters.push((t) => {
      const showP = easeOutCubic(phase(t, showAt, 0.35));
      matrix.group.visible = showP > 0.001;
      matrix.group.scale.setScalar(Math.max(0.001, showP));
      const ap = phase(t, start, duration);
      matrix.update(ap, targetLocal);
    });
  } else if (ef.type === "flatten_mountain") {
    const start = Number(ef.start ?? 0);
    const duration = Number(ef.duration ?? 0.65);
    effectUpdaters.push((t) => {
      const p = easeInOutCubic(phase(t, start, duration));
      const m = target.mainVisual.userData?.mountainMesh || target.mainVisual;
      m.scale.y = Math.max(0.12, 1 - p * 0.88);
    });
  } else if (ef.type === "swap_base") {
    const oldPlinth = createPlinth(3.8, 0.42, 2.2);
    const oldLbl = createGroundTextPlane(ef.oldLabel || "OLD BASE", { width: 3.2, height: 0.65, fontSize: 56, color: "#787a7e" });
    oldLbl.position.set(0, 0.44, 0);
    oldPlinth.add(oldLbl);
    oldPlinth.position.set(target.x, 0, target.z);
    scene.add(oldPlinth);

    const newPlinth = createPlinth(3.8, 0.42, 2.2);
    const newLbl = createGroundTextPlane(ef.newLabel || "NEW BASE", { width: 3.2, height: 0.65, fontSize: 56, color: "#2e9e7e" });
    newLbl.position.set(0, 0.44, 0);
    newPlinth.add(newLbl);
    newPlinth.position.set(target.x + 5.2, 0, target.z);
    scene.add(newPlinth);

    const start = Number(ef.start ?? 0);
    const duration = Number(ef.duration ?? 0.85);
    effectUpdaters.push((t) => {
      const p = easeInOutCubic(phase(t, start, duration));
      oldPlinth.position.x = target.x - p * 5.2;
      oldPlinth.visible = p < 0.98;
      newPlinth.position.x = target.x + (1 - p) * 5.2;
      newPlinth.visible = p > 0.02;
    });
  }
}

// 2D Overlay Controller
const overlayCtrl = createOverlayController(sceneCfg.overlays || [], overlayLayer, dateHud, stage3d);

// Deterministic Camera Director
const camFrames = [...(sceneCfg.camera || [])].sort((a, b) => Number(a.at) - Number(b.at));
const camPos = new THREE.Vector3();
const camLook = new THREE.Vector3();

function updateCamera(t) {
  if (camFrames.length === 0) {
    camera.position.set(0, 8.2, 12.2);
    camera.lookAt(0, 0.8, 0);
    return;
  }
  if (t <= camFrames[0].at) {
    const f = camFrames[0];
    camera.position.set(...f.pos);
    camera.lookAt(...f.look);
    if (f.fov && camera.fov !== f.fov) {
      camera.fov = f.fov;
      camera.updateProjectionMatrix();
    }
    return;
  }
  const last = camFrames[camFrames.length - 1];
  if (t >= last.at) {
    camera.position.set(...last.pos);
    camera.lookAt(...last.look);
    if (last.fov && camera.fov !== last.fov) {
      camera.fov = last.fov;
      camera.updateProjectionMatrix();
    }
    return;
  }

  let a = camFrames[0];
  let b = camFrames[1];
  for (let i = 0; i < camFrames.length - 1; i++) {
    if (t >= camFrames[i].at && t <= camFrames[i + 1].at) {
      a = camFrames[i];
      b = camFrames[i + 1];
      break;
    }
  }
  const span = Math.max(0.0001, b.at - a.at);
  const rawP = clamp((t - a.at) / span);
  const p = b.ease === "linear" ? rawP : easeInOutCubic(rawP);

  // Automatic cinematic lift arc when flying across long timeline spans (>18 units)
  const travelDist = Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
  const autoLift = b.arcLift === false ? 0 : travelDist > 18 ? Math.min(7.5, (travelDist - 14) * 0.35) : Number(b.arcLift || 0);
  const liftY = Math.sin(p * Math.PI) * autoLift;

  camPos.set(
    a.pos[0] + (b.pos[0] - a.pos[0]) * p,
    a.pos[1] + (b.pos[1] - a.pos[1]) * p + liftY,
    a.pos[2] + (b.pos[2] - a.pos[2]) * p
  );
  camLook.set(
    a.look[0] + (b.look[0] - a.look[0]) * p,
    a.look[1] + (b.look[1] - a.look[1]) * p,
    a.look[2] + (b.look[2] - a.look[2]) * p
  );
  camera.position.copy(camPos);
  camera.lookAt(camLook);

  // Optional deterministic camera impact shakes (e.g. throne slam or finale stamp)
  for (const sh of sceneCfg.cameraShakes || []) {
    const sp = phase(t, Number(sh.at || 0), Number(sh.duration || 0.28));
    if (sp > 0 && sp < 1) {
      const damp = (1 - sp) * Number(sh.amp || 0.14);
      camera.position.x += Math.sin(sp * Math.PI * 7) * damp;
      camera.position.y += Math.cos(sp * Math.PI * 6) * damp * 0.7;
    }
  }

  const fov = (a.fov || 34) + ((b.fov || 34) - (a.fov || 34)) * p;
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

let currentTime = 0;

function renderTimelineAt(rawTime) {
  const t = clamp(Number.isFinite(rawTime) ? rawTime : 0, 0, DURATION);
  currentTime = t;

  for (const fn of railUpdaters) fn(t);
  for (const fn of nodeUpdaters) fn(t);
  for (const fn of effectUpdaters) fn(t);
  updateCamera(t);
  overlayCtrl.update(t);

  renderer.render(scene, camera);
}

window.__renderTimelineAt = renderTimelineAt;
window.__hfTimelineReady = true;

window.addEventListener("hf-seek", (event) => {
  const nextTime = Number(event.detail?.time ?? event.detail ?? 0);
  renderTimelineAt(nextTime);
});

document.fonts.ready.then(() => {
  renderTimelineAt(currentTime);
});
renderTimelineAt(0);
