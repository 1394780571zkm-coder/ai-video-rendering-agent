/**
 * objects.mjs — 18 Built-in 2D-to-3D Concept Prototypes + Parametric buildCustomForm(spec)
 * + Hero Concept Sphere + Automatic Dashed 3D Bounding Cage + Projected 45° Hatched Ground Shadow
 * + Dashed Ground Target Footprint & Alignment Crosshair (+).
 */
import * as THREE from "./assets/vendor/three/three.module.min.js";
import {
  createHeroSphereMaterial,
  createPrintMaterial,
  createHatchedShadowMaterial,
  makeSphereLabelTexture,
} from "./shaders.mjs";
import { createStatusMedallion } from "./sigils.mjs";

export const BUILTIN_PROTOTYPES = [
  // Sculptural Geometric Classics (7)
  "halftone_sphere",
  "matte_cone",
  "lattice_cube",
  "ribbed_cylinder",
  "etched_torus",
  "faceted_prism",
  "stepped_pyramid",
  // Domain-Generalized Multi-Part Composite Forms (11)
  "microchip_die",
  "radar_dish",
  "orbital_ring",
  "layered_stack",
  "gear_cluster",
  "arch_tower",
  "optical_lens",
  "bridge_truss",
  "vessel_core",
  "network_hub",
  "dna_helix",
];

// Cast shadow direction on XZ plane (consistent with key light L = (-0.62, 0.72, 0.56))
export const SHADOW_ANGLE_RAD = Math.atan2(0.42, 0.91); // ~24.8° toward lower-right

/**
 * Build a custom projected shadow BufferGeometry on XZ plane (y = 0)
 * where uv.x in [0,1] runs along cast direction (for smooth sweep expansion)
 * and uv.y in [0,1] runs from interior center (0) to silhouette perimeter (1) (for crisp ink contour).
 */
function buildCastShadowGeometry(radiusX = 0.75, radiusZ = 0.58, castLen = 1.15, shape = "pill") {
  const segs = shape === "rect" ? 4 : 48;
  const pts = [];
  if (shape === "rect") {
    // Projected skewed parallelogram/chamfer footprint for cubes/towers
    pts.push(
      [-radiusX * 0.75, -radiusZ * 0.65],
      [radiusX * 0.55, -radiusZ * 0.65],
      [radiusX * 0.55 + castLen, -radiusZ * 0.35],
      [radiusX * 0.65 + castLen, radiusZ * 0.58],
      [-radiusX * 0.35 + castLen * 0.3, radiusZ * 0.72],
      [-radiusX * 0.78, radiusZ * 0.45]
    );
  } else {
    // Smooth stadium / cast ellipse stretching along +X from base circle to cast tip
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Shift positive-X half outward by castLen to form an authentic directional silhouette cast shadow
      const stretch = ca > 0 ? castLen * Math.pow(ca, 0.75) : 0;
      const x = ca * radiusX + stretch;
      const z = sa * radiusZ * (ca > 0 ? 1.0 - 0.08 * ca : 1.0);
      pts.push([x, z]);
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let cx = 0;
  let cz = 0;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    cx += x;
    cz += z;
  }
  cx /= pts.length;
  cz /= pts.length;
  const spanX = Math.max(0.001, maxX - minX);

  const positions = [];
  const uvs = [];
  const indices = [];

  // Vertex 0: centroid (v = 0)
  positions.push(cx, 0, cz);
  uvs.push((cx - minX) / spanX, 0.0);

  // Perimeter ring (v = 1)
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    positions.push(x, 0, z);
    uvs.push((x - minX) / spanX, 1.0);
  }
  for (let i = 0; i < pts.length; i++) {
    const next = ((i + 1) % pts.length) + 1;
    indices.push(0, i + 1, next);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a Dashed 3D Bounding Box Cage (虚线包围盒) around a Box3 size.
 */
function buildDashedBoundingCage(sizeVec, palette) {
  const group = new THREE.Group();
  const w = Math.max(0.55, sizeVec.x * 1.12);
  const h = Math.max(0.55, sizeVec.y * 1.12);
  const d = Math.max(0.55, sizeVec.z * 1.12);

  const boxGeo = new THREE.BoxGeometry(w, h, d);
  const edges = new THREE.EdgesGeometry(boxGeo);
  const dashMat = new THREE.LineDashedMaterial({
    color: new THREE.Color(palette.line),
    dashSize: 0.13,
    gapSize: 0.09,
    transparent: true,
    opacity: 0.85,
  });
  const lines = new THREE.LineSegments(edges, dashMat);
  lines.computeLineDistances();
  group.add(lines);

  // Tiny solid architectural corner ticks at the 8 vertices for drafting precision
  const tickLen = Math.min(w, h, d) * 0.14;
  const tickPts = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const vx = sx * w * 0.5;
        const vy = sy * h * 0.5;
        const vz = sz * d * 0.5;
        tickPts.push(vx, vy, vz, vx - sx * tickLen, vy, vz);
        tickPts.push(vx, vy, vz, vx, vy - sy * tickLen, vz);
        tickPts.push(vx, vy, vz, vx, vy, vz - sz * tickLen);
      }
    }
  }
  const tickGeo = new THREE.BufferGeometry();
  tickGeo.setAttribute("position", new THREE.Float32BufferAttribute(tickPts, 3));
  const tickMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(palette.ink),
    transparent: true,
    opacity: 0.72,
  });
  const ticks = new THREE.LineSegments(tickGeo, tickMat);
  group.add(ticks);

  group.userData.materials = [dashMat, tickMat];
  return group;
}

/**
 * Build a Ground Dashed Target Footprint + Alignment Crosshair (+) + Micro Cardinal Ticks.
 */
function buildGroundTargetPad(shape, radius, palette) {
  const group = new THREE.Group();
  const pts = [];
  if (shape === "diamond" || shape === "rect") {
    const rx = radius * (shape === "rect" ? 1.18 : 0.98);
    const rz = radius * (shape === "rect" ? 0.56 : 0.98);
    const rot = shape === "diamond" ? Math.PI / 4 : 0;
    const corners = [
      [-rx, -rz],
      [rx, -rz],
      [rx, rz],
      [-rx, rz],
    ].map(([x, z]) => [x * Math.cos(rot) - z * Math.sin(rot), x * Math.sin(rot) + z * Math.cos(rot)]);
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      pts.push(new THREE.Vector3(a[0], 0, a[1]), new THREE.Vector3(b[0], 0, b[1]));
    }
  } else if (shape === "hex") {
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * Math.PI * 2;
      const a1 = ((i + 1) / 6) * Math.PI * 2;
      pts.push(
        new THREE.Vector3(Math.cos(a0) * radius, 0, Math.sin(a0) * radius),
        new THREE.Vector3(Math.cos(a1) * radius, 0, Math.sin(a1) * radius)
      );
    }
  } else {
    const segs = 44;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      pts.push(
        new THREE.Vector3(Math.cos(a0) * radius, 0, Math.sin(a0) * radius),
        new THREE.Vector3(Math.cos(a1) * radius, 0, Math.sin(a1) * radius)
      );
    }
  }

  const perimGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const perimMat = new THREE.LineDashedMaterial({
    color: new THREE.Color(palette.line),
    dashSize: 0.14,
    gapSize: 0.1,
    transparent: true,
    opacity: 0.85,
  });
  const perim = new THREE.LineSegments(perimGeo, perimMat);
  perim.computeLineDistances();
  group.add(perim);

  // Center alignment crosshair (+)
  const cr = Math.min(0.24, radius * 0.32);
  const crossPts = [
    new THREE.Vector3(-cr, 0, 0),
    new THREE.Vector3(cr, 0, 0),
    new THREE.Vector3(0, 0, -cr),
    new THREE.Vector3(0, 0, cr),
  ];
  const crossGeo = new THREE.BufferGeometry().setFromPoints(crossPts);
  const crossMat = new THREE.LineBasicMaterial({
    color: new THREE.Color(palette.ink),
    transparent: true,
    opacity: 0.75,
  });
  group.add(new THREE.LineSegments(crossGeo, crossMat));

  // Lock-in pulse ring (briefly expands when entity magnetically snaps onto target pad)
  const ringGeo = new THREE.RingGeometry(radius * 0.96, radius * 1.03, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(palette.ink),
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const pulseRing = new THREE.Mesh(ringGeo, ringMat);
  pulseRing.position.y = 0.002;
  group.add(pulseRing);

  group.userData.materials = [perimMat, crossMat];
  group.userData.pulseRing = pulseRing;
  group.userData.ringMat = ringMat;
  return group;
}

/**
 * Helper to add a mesh part with crisp architectural crease lines into a solid group.
 */
function addSolidPart(solidGroup, geo, mat, palette, opts = {}) {
  const mesh = new THREE.Mesh(geo, mat);
  if (opts.pos) mesh.position.set(...opts.pos);
  if (opts.rot) mesh.rotation.set(...opts.rot);
  if (opts.scale) mesh.scale.set(...opts.scale);
  solidGroup.add(mesh);

  const edgeThreshold = opts.edgeThreshold ?? 22;
  if (edgeThreshold > 0) {
    const edges = new THREE.EdgesGeometry(geo, edgeThreshold);
    const edgeMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(palette.line),
      transparent: true,
      opacity: opts.edgeOpacity ?? 0.92,
    });
    const line = new THREE.LineSegments(edges, edgeMat);
    mesh.add(line);
    solidGroup.userData.edgeMaterials.push(edgeMat);
  }
  solidGroup.userData.printMaterials.push(mat);
  return mesh;
}

/**
 * 1. Create the Signature Hero Concept Hub (Halftone 3D Sphere + Curved Typography + Orbiting Status Medallion + 45° Hatched Ground Shadow).
 */
export function createHeroHub(palette, opts = {}) {
  const radius = opts.radius ?? 1.05;
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group(); // translates for jumpY & squash-stretch
  const spinGroup = new THREE.Group(); // rotates 360° around Y!
  bodyPivot.add(spinGroup);
  root.add(bodyPivot);

  const labelTex = makeSphereLabelTexture(opts.label || "概念\n核心", palette);
  const sphereGeo = new THREE.SphereGeometry(radius, 64, 48);
  const sphereMat = createHeroSphereMaterial(palette, labelTex, { dotScale: opts.dotScale ?? 24.0 });
  const sphere = new THREE.Mesh(sphereGeo, sphereMat);
  // Align U=0.5 front-facing toward +Z camera
  sphere.rotation.y = -Math.PI / 2;
  sphere.position.y = radius;
  spinGroup.add(sphere);

  // Subtle architectural equatorial hairline ring (optional extra 3D depth cue)
  if (opts.orbitRing) {
    const ringGeo = new THREE.TorusGeometry(radius * 1.24, 0.012, 8, 72);
    ringGeo.rotateX(Math.PI * 0.44);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(palette.lineMuted),
      transparent: true,
      opacity: 0.45,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = radius;
    bodyPivot.add(ring);
  }

  // Orbiting 3D Status Medallion (spins in 3D orbit along with spinGroup!)
  const badgeRadius = opts.badgeRadius ?? 0.34;
  const badge = createStatusMedallion(palette, opts.sigil || "confused_spiral", badgeRadius);
  const badgeAnchor = new THREE.Group();
  badgeAnchor.position.set(radius * 1.22, radius * 1.56, radius * 0.22);
  badgeAnchor.add(badge.mesh);
  spinGroup.add(badgeAnchor);

  // Anchored 45° Hatched Ground Cast Shadow (plump architectural oval, stays on y=0.003 even when sphere jumps!)
  const shadowGeo = buildCastShadowGeometry(radius * 0.94, radius * 0.84, radius * 0.92, "pill");
  const shadowMat = createHatchedShadowMaterial(palette, { density: 9.2, alpha: 0.68 });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(radius * 0.18, 0.003, radius * 0.16);
  shadowMesh.rotation.y = -SHADOW_ANGLE_RAD;
  root.add(shadowMesh);

  return {
    root,
    bodyPivot,
    spinGroup,
    sphere,
    sphereMat,
    badge,
    badgeAnchor,
    shadowMesh,
    shadowMat,
    radius,
    setState({
      x = 0,
      y = 0,
      z = 0,
      jumpY = 0,
      sx = 1,
      sy = 1,
      sz = 1,
      spinY = 0,
      scale = 1,
      opacity = 1,
      sigil,
      badgeScale = 1,
      badgeAlpha = 1,
      badgeOffset = null,
      shadowScale = 1,
      shadowAlpha = 0.66,
      shadowExpand = 1,
      accentMix = 0,
      camera = null,
    } = {}) {
      root.position.set(x, y, z);
      root.scale.setScalar(scale);
      bodyPivot.position.y = jumpY;
      bodyPivot.scale.set(sx, sy, sz);
      spinGroup.rotation.y = spinY;
      sphereMat.uniforms.uOpacity.value = opacity;
      sphereMat.uniforms.uAccentMix.value = accentMix;

      if (sigil) badge.setType(sigil);
      badge.setOpacity(badgeAlpha * opacity);
      badge.mesh.scale.setScalar(Math.max(0.001, badgeScale));
      if (badgeOffset) {
        badgeAnchor.position.set(badgeOffset[0], badgeOffset[1], badgeOffset[2]);
      }
      if (camera) {
        // Keep badge billboard readable while preserving 3D foreshortening during mid-spin!
        const spinFace = Math.cos(spinY);
        badge.faceCamera(camera);
        // Subtle horizontal perspective foreshortening when orbiting around the side
        const stretchX = 0.35 + 0.65 * Math.abs(spinFace);
        badge.mesh.scale.set(Math.max(0.001, badgeScale * stretchX), Math.max(0.001, badgeScale), 1);
      }

      shadowMesh.scale.set(shadowScale, 1, shadowScale);
      shadowMat.uniforms.uAlpha.value = shadowAlpha * opacity;
      shadowMat.uniforms.uExpand.value = shadowExpand;
    },
  };
}

/**
 * 2. Build any of the 18 Built-in Concept Prototypes OR a Custom Spec via buildCustomForm().
 * Every ConceptEntity carries:
 *   - dashed 3D bounding cage (Stage B)
 *   - clean hidden-line white 3D solid -> bottom-to-top printmaking shader sweep (Stage C -> Stage D)
 *   - ground dashed target pad + alignment crosshair (+)
 *   - projected 45° hatched cast shadow
 */
export function createConceptEntity(type, palette, opts = {}) {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group(); // moves/floats/arcs independently of the ground target pad!
  root.add(bodyGroup);

  const solidGroup = new THREE.Group();
  solidGroup.userData.printMaterials = [];
  solidGroup.userData.edgeMaterials = [];
  bodyGroup.add(solidGroup);

  const defaultModeByType = {
    halftone_sphere: "halftone",
    matte_cone: "matte_ink",
    lattice_cube: "arch_grid",
    ribbed_cylinder: "engraved_lines",
    etched_torus: "radial_etch",
    faceted_prism: "stipple_stone",
    stepped_pyramid: "engraved_lines",
    microchip_die: "arch_grid",
    radar_dish: "radial_etch",
    orbital_ring: "halftone",
    layered_stack: "engraved_lines",
    gear_cluster: "matte_ink",
    arch_tower: "arch_grid",
    optical_lens: "radial_etch",
    bridge_truss: "stipple_stone",
    vessel_core: "engraved_lines",
    network_hub: "halftone",
    dna_helix: "radial_etch",
  };

  const mode = opts.material || defaultModeByType[type] || "halftone";
  const sc = opts.scale ?? 1.0;
  const makeMat = (m = mode, extra = {}) =>
    createPrintMaterial(m, palette, {
      patternScale: opts.patternScale ?? 1.0,
      accent: opts.accent,
      accentTint: opts.accentTint ?? 0,
      ...extra,
    });

  let padShape = "circle";
  let shadowShape = "pill";

  if (opts.customSpec) {
    buildPartsFromSpec(solidGroup, opts.customSpec, palette, makeMat);
    padShape = opts.customSpec.padShape || "rect";
    shadowShape = opts.customSpec.shadowShape || "rect";
  } else {
    switch (type) {
      case "halftone_sphere": {
        const r = 0.56 * sc;
        addSolidPart(solidGroup, new THREE.SphereGeometry(r, 48, 36), makeMat(mode, { rimStrength: 0.95 }), palette, {
          pos: [0, r, 0],
          edgeThreshold: 0,
        });
        padShape = "circle";
        break;
      }
      case "matte_cone": {
        const r = 0.52 * sc;
        const h = 1.08 * sc;
        addSolidPart(solidGroup, new THREE.ConeGeometry(r, h, 40), makeMat(mode, { rimStrength: 0.9 }), palette, {
          pos: [0, h / 2, 0],
          edgeThreshold: 38,
        });
        padShape = "circle";
        break;
      }
      case "lattice_cube": {
        const s = 0.86 * sc;
        addSolidPart(solidGroup, new THREE.BoxGeometry(s, s, s), makeMat(mode, { rimStrength: 0.2 }), palette, {
          pos: [0, s / 2, 0],
          rot: [0, Math.PI / 5, 0],
          edgeThreshold: 20,
        });
        padShape = "diamond";
        shadowShape = "rect";
        break;
      }
      case "ribbed_cylinder": {
        const r = 0.46 * sc;
        const h = 1.02 * sc;
        addSolidPart(solidGroup, new THREE.CylinderGeometry(r, r, h, 44), makeMat(mode, { rimStrength: 0.92 }), palette, {
          pos: [0, h / 2, 0],
          edgeThreshold: 30,
        });
        padShape = "circle";
        break;
      }
      case "etched_torus": {
        const r = 0.42 * sc;
        const tube = 0.19 * sc;
        addSolidPart(solidGroup, new THREE.TorusGeometry(r, tube, 28, 56), makeMat(mode, { rimStrength: 0.95 }), palette, {
          pos: [0, r + tube, 0],
          rot: [0.35, -0.45, 0.15],
          edgeThreshold: 0,
        });
        padShape = "rect";
        break;
      }
      case "faceted_prism": {
        const r = 0.52 * sc;
        const h = 1.12 * sc;
        addSolidPart(solidGroup, new THREE.CylinderGeometry(r * 0.72, r, h, 6), makeMat(mode), palette, {
          pos: [0, h / 2, 0],
          edgeThreshold: 18,
        });
        addSolidPart(solidGroup, new THREE.CylinderGeometry(r * 0.38, r * 0.65, h * 0.24, 6), makeMat("matte_ink"), palette, {
          pos: [0, h + h * 0.12, 0],
          edgeThreshold: 18,
        });
        padShape = "hex";
        break;
      }
      case "stepped_pyramid": {
        for (let i = 0; i < 4; i++) {
          const w = (1.05 - i * 0.22) * sc;
          const h = 0.24 * sc;
          addSolidPart(
            solidGroup,
            new THREE.BoxGeometry(w, h, w),
            makeMat(i === 3 ? "matte_ink" : mode),
            palette,
            { pos: [0, h * 0.5 + i * h, 0], edgeThreshold: 20 }
          );
        }
        padShape = "diamond";
        shadowShape = "rect";
        break;
      }
      case "microchip_die": {
        // Multi-part silicon package: substrate + 12 perimeter pins + recessed etched die + alignment dot
        addSolidPart(solidGroup, new THREE.BoxGeometry(1.12 * sc, 0.16 * sc, 1.12 * sc), makeMat(mode), palette, {
          pos: [0, 0.12 * sc, 0],
        });
        addSolidPart(solidGroup, new THREE.BoxGeometry(0.68 * sc, 0.14 * sc, 0.68 * sc), makeMat("matte_ink"), palette, {
          pos: [0, 0.27 * sc, 0],
        });
        addSolidPart(solidGroup, new THREE.BoxGeometry(0.36 * sc, 0.08 * sc, 0.36 * sc), makeMat("halftone"), palette, {
          pos: [0, 0.38 * sc, 0],
        });
        for (let i = -1; i <= 1; i++) {
          addSolidPart(solidGroup, new THREE.BoxGeometry(0.14 * sc, 0.06 * sc, 0.1 * sc), makeMat("engraved_lines"), palette, {
            pos: [0.62 * sc, 0.06 * sc, i * 0.32 * sc],
          });
          addSolidPart(solidGroup, new THREE.BoxGeometry(0.14 * sc, 0.06 * sc, 0.1 * sc), makeMat("engraved_lines"), palette, {
            pos: [-0.62 * sc, 0.06 * sc, i * 0.32 * sc],
          });
        }
        padShape = "rect";
        shadowShape = "rect";
        break;
      }
      case "radar_dish": {
        // Pedestal base + tilted mast + parabolic bowl + feed horn tripod
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.38 * sc, 0.48 * sc, 0.22 * sc, 24), makeMat("matte_ink"), palette, {
          pos: [0, 0.11 * sc, 0],
        });
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.08 * sc, 0.11 * sc, 0.56 * sc, 16), makeMat("engraved_lines"), palette, {
          pos: [0, 0.48 * sc, 0],
        });
        const dishGeo = new THREE.SphereGeometry(0.56 * sc, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.42);
        addSolidPart(solidGroup, dishGeo, makeMat(mode, { rimStrength: 0.9 }), palette, {
          pos: [0, 0.88 * sc, 0],
          rot: [Math.PI * 0.72, 0, -0.32],
          edgeThreshold: 35,
        });
        addSolidPart(solidGroup, new THREE.SphereGeometry(0.11 * sc, 18, 14), makeMat("matte_ink"), palette, {
          pos: [0.16 * sc, 1.06 * sc, 0.26 * sc],
          edgeThreshold: 0,
        });
        padShape = "circle";
        break;
      }
      case "orbital_ring": {
        // Triple gimbal gyroscopic sphere assembly
        addSolidPart(solidGroup, new THREE.SphereGeometry(0.28 * sc, 32, 24), makeMat("matte_ink"), palette, {
          pos: [0, 0.68 * sc, 0],
          edgeThreshold: 0,
        });
        addSolidPart(solidGroup, new THREE.TorusGeometry(0.46 * sc, 0.055 * sc, 18, 48), makeMat(mode), palette, {
          pos: [0, 0.68 * sc, 0],
          rot: [0.55, 0.3, 0],
          edgeThreshold: 0,
        });
        addSolidPart(solidGroup, new THREE.TorusGeometry(0.62 * sc, 0.045 * sc, 18, 56), makeMat("engraved_lines"), palette, {
          pos: [0, 0.68 * sc, 0],
          rot: [-0.72, 0.8, 0.4],
          edgeThreshold: 0,
        });
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.22 * sc, 0.32 * sc, 0.12 * sc, 24), makeMat("arch_grid"), palette, {
          pos: [0, 0.06 * sc, 0],
        });
        padShape = "circle";
        break;
      }
      case "layered_stack": {
        // 4 architectural wafer slabs separated by slender vertical calibration rods
        for (let i = 0; i < 4; i++) {
          const h = 0.14 * sc;
          const m = i === 3 ? "matte_ink" : i % 2 === 0 ? mode : "arch_grid";
          addSolidPart(solidGroup, new THREE.BoxGeometry(0.96 * sc, h, 0.78 * sc), makeMat(m), palette, {
            pos: [0, 0.09 * sc + i * 0.28 * sc, 0],
          });
        }
        for (const [rx, rz] of [[-0.36, -0.28], [0.36, -0.28], [-0.36, 0.28], [0.36, 0.28]]) {
          addSolidPart(solidGroup, new THREE.CylinderGeometry(0.03 * sc, 0.03 * sc, 1.08 * sc, 10), makeMat("matte_ink"), palette, {
            pos: [rx * sc, 0.56 * sc, rz * sc],
            edgeThreshold: 0,
          });
        }
        padShape = "rect";
        shadowShape = "rect";
        break;
      }
      case "gear_cluster": {
        // Precision toothed mechanical wheel + recessed collar + axle
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.52 * sc, 0.52 * sc, 0.22 * sc, 32), makeMat(mode), palette, {
          pos: [0, 0.56 * sc, 0],
          rot: [Math.PI / 2, 0, 0],
        });
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.22 * sc, 0.22 * sc, 0.34 * sc, 24), makeMat("halftone"), palette, {
          pos: [0, 0.56 * sc, 0],
          rot: [Math.PI / 2, 0, 0],
        });
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          addSolidPart(solidGroup, new THREE.BoxGeometry(0.14 * sc, 0.14 * sc, 0.2 * sc), makeMat("matte_ink"), palette, {
            pos: [Math.cos(a) * 0.56 * sc, 0.56 * sc + Math.sin(a) * 0.56 * sc, 0],
            rot: [0, 0, a],
          });
        }
        addSolidPart(solidGroup, new THREE.BoxGeometry(0.68 * sc, 0.1 * sc, 0.36 * sc), makeMat("arch_grid"), palette, {
          pos: [0, 0.05 * sc, 0],
        });
        padShape = "rect";
        break;
      }
      case "arch_tower": {
        // Setback modernist skyscraper with terraced volumes & antenna spire
        addSolidPart(solidGroup, new THREE.BoxGeometry(0.84 * sc, 0.52 * sc, 0.84 * sc), makeMat(mode), palette, {
          pos: [0, 0.26 * sc, 0],
        });
        addSolidPart(solidGroup, new THREE.BoxGeometry(0.62 * sc, 0.56 * sc, 0.62 * sc), makeMat("engraved_lines"), palette, {
          pos: [0.04 * sc, 0.80 * sc, -0.04 * sc],
        });
        addSolidPart(solidGroup, new THREE.BoxGeometry(0.38 * sc, 0.34 * sc, 0.38 * sc), makeMat("matte_ink"), palette, {
          pos: [0.06 * sc, 1.25 * sc, -0.06 * sc],
        });
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.022 * sc, 0.036 * sc, 0.36 * sc, 10), makeMat("matte_ink"), palette, {
          pos: [0.06 * sc, 1.60 * sc, -0.06 * sc],
          edgeThreshold: 0,
        });
        padShape = "diamond";
        shadowShape = "rect";
        break;
      }
      case "optical_lens": {
        // Multi-barrel precision camera / telescope optical assembly
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.48 * sc, 0.52 * sc, 0.42 * sc, 36), makeMat("engraved_lines"), palette, {
          pos: [0, 0.52 * sc, -0.18 * sc],
          rot: [Math.PI / 2, 0, 0],
        });
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.42 * sc, 0.46 * sc, 0.36 * sc, 36), makeMat("matte_ink"), palette, {
          pos: [0, 0.52 * sc, 0.2 * sc],
          rot: [Math.PI / 2, 0, 0],
        });
        addSolidPart(solidGroup, new THREE.SphereGeometry(0.34 * sc, 32, 20), makeMat("halftone"), palette, {
          pos: [0, 0.52 * sc, 0.32 * sc],
          scale: [1, 1, 0.38],
          edgeThreshold: 0,
        });
        addSolidPart(solidGroup, new THREE.BoxGeometry(0.54 * sc, 0.12 * sc, 0.68 * sc), makeMat("arch_grid"), palette, {
          pos: [0, 0.06 * sc, 0],
        });
        padShape = "rect";
        break;
      }
      case "bridge_truss": {
        // Twin piers + horizontal deck + triangular truss arches
        addSolidPart(solidGroup, new THREE.BoxGeometry(1.36 * sc, 0.12 * sc, 0.42 * sc), makeMat("matte_ink"), palette, {
          pos: [0, 0.54 * sc, 0],
        });
        for (const px of [-0.46, 0.46]) {
          addSolidPart(solidGroup, new THREE.BoxGeometry(0.22 * sc, 0.52 * sc, 0.36 * sc), makeMat(mode), palette, {
            pos: [px * sc, 0.26 * sc, 0],
          });
        }
        for (const tx of [-0.3, 0.3]) {
          addSolidPart(solidGroup, new THREE.ConeGeometry(0.28 * sc, 0.42 * sc, 4), makeMat("arch_grid"), palette, {
            pos: [tx * sc, 0.81 * sc, 0],
            rot: [0, Math.PI / 4, 0],
          });
        }
        padShape = "rect";
        shadowShape = "rect";
        break;
      }
      case "vessel_core": {
        // Containment tank / reactor core with dome cap, ribbed body, flange collars & skirt
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.42 * sc, 0.48 * sc, 0.18 * sc, 32), makeMat("matte_ink"), palette, {
          pos: [0, 0.09 * sc, 0],
        });
        addSolidPart(solidGroup, new THREE.CylinderGeometry(0.42 * sc, 0.42 * sc, 0.78 * sc, 36), makeMat(mode), palette, {
          pos: [0, 0.56 * sc, 0],
        });
        addSolidPart(solidGroup, new THREE.TorusGeometry(0.45 * sc, 0.04 * sc, 12, 36), makeMat("matte_ink"), palette, {
          pos: [0, 0.94 * sc, 0],
          rot: [Math.PI / 2, 0, 0],
          edgeThreshold: 0,
        });
        addSolidPart(solidGroup, new THREE.SphereGeometry(0.42 * sc, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.5), makeMat("halftone"), palette, {
          pos: [0, 0.95 * sc, 0],
          edgeThreshold: 0,
        });
        padShape = "circle";
        break;
      }
      case "network_hub": {
        // Octahedral compute core + 6 orthogonal satellite terminal nodes
        addSolidPart(solidGroup, new THREE.OctahedronGeometry(0.42 * sc, 0), makeMat(mode), palette, {
          pos: [0, 0.62 * sc, 0],
        });
        const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
        for (const [dx, dy, dz] of dirs) {
          addSolidPart(solidGroup, new THREE.SphereGeometry(0.11 * sc, 16, 12), makeMat("matte_ink"), palette, {
            pos: [dx * 0.54 * sc, 0.62 * sc + dy * 0.54 * sc, dz * 0.54 * sc],
            edgeThreshold: 0,
          });
        }
        padShape = "hex";
        break;
      }
      case "dna_helix": {
        // Architectural double-helix rungs & twin vertical risers
        for (let i = 0; i < 7; i++) {
          const y = 0.14 * sc + i * 0.17 * sc;
          const a = i * 0.58;
          addSolidPart(solidGroup, new THREE.CylinderGeometry(0.032 * sc, 0.032 * sc, 0.64 * sc, 10), makeMat(i % 2 === 0 ? mode : "matte_ink"), palette, {
            pos: [0, y, 0],
            rot: [0, a, Math.PI / 2],
            edgeThreshold: 0,
          });
          addSolidPart(solidGroup, new THREE.SphereGeometry(0.08 * sc, 14, 10), makeMat("matte_ink"), palette, {
            pos: [Math.cos(a) * 0.34 * sc, y, -Math.sin(a) * 0.34 * sc],
            edgeThreshold: 0,
          });
          addSolidPart(solidGroup, new THREE.SphereGeometry(0.08 * sc, 14, 10), makeMat("halftone"), palette, {
            pos: [-Math.cos(a) * 0.34 * sc, y, Math.sin(a) * 0.34 * sc],
            edgeThreshold: 0,
          });
        }
        padShape = "circle";
        break;
      }
      default: {
        const s = 0.82 * sc;
        addSolidPart(solidGroup, new THREE.BoxGeometry(s, s, s), makeMat(mode), palette, {
          pos: [0, s / 2, 0],
        });
        padShape = "diamond";
        shadowShape = "rect";
      }
    }
  }

  // Compute real bounding box so sweep range [minY, maxY], dashed cage, shadow & target pad fit like a glove!
  const box = new THREE.Box3().setFromObject(solidGroup);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  for (const m of solidGroup.userData.printMaterials) {
    m.uniforms.uMinY.value = box.min.y - center.y;
    m.uniforms.uMaxY.value = box.max.y - center.y;
  }

  // Build dashed 3D wireframe bounding cage centered on solid's bounding center
  const cageGroup = buildDashedBoundingCage(size, palette);
  cageGroup.position.copy(center);
  bodyGroup.add(cageGroup);

  // Build ground dashed target pad + crosshair at root origin (y = 0.0015)
  const footprintR = Math.max(0.46, Math.max(size.x, size.z) * 0.62);
  const padGroup = buildGroundTargetPad(padShape, footprintR, palette);
  padGroup.position.y = 0.0015;
  root.add(padGroup);

  // Build projected 45° architectural hatched cast shadow on ground plane
  const shadowGeo = buildCastShadowGeometry(footprintR * 0.92, footprintR * 0.64, Math.max(0.7, size.y * 0.82), shadowShape);
  const shadowMat = createHatchedShadowMaterial(palette, { density: 12.0, alpha: 0.62 });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(footprintR * 0.12, 0.0025, footprintR * 0.05);
  shadowMesh.rotation.y = -SHADOW_ANGLE_RAD;
  root.add(shadowMesh);

  return {
    root,
    bodyGroup,
    solidGroup,
    cageGroup,
    padGroup,
    shadowMesh,
    shadowMat,
    bounds: { size, center, footprintR },
    /**
     * Stateless single-call evolution controller:
     * Drives Stage B (dashed cage) -> Stage C (clean white lineart + target pad + arc landing) -> Stage D (material sweep + hatched cast shadow).
     */
    setStage({
      targetPos = [0, 0, 0],
      bodyOffset = [0, 0, 0],
      bodyRot = [0, 0, 0],
      cageScale = 1,
      cageAlpha = 0,
      cageRot = [0, 0, 0],
      solidScale = 1,
      solidAlpha = 1,
      reveal = 1,
      padAlpha = 0,
      padLockPulse = 0,
      shadowExpand = 1,
      shadowAlpha = 0.62,
      shadowScale = 1,
    } = {}) {
      root.position.set(targetPos[0], targetPos[1], targetPos[2]);
      bodyGroup.position.set(bodyOffset[0], bodyOffset[1], bodyOffset[2]);
      bodyGroup.rotation.set(bodyRot[0], bodyRot[1], bodyRot[2]);

      // Dashed bounding cage
      cageGroup.visible = cageAlpha > 0.01 && cageScale > 0.01;
      cageGroup.scale.setScalar(Math.max(0.001, cageScale));
      cageGroup.rotation.set(cageRot[0], cageRot[1], cageRot[2]);
      for (const m of cageGroup.userData.materials) {
        m.opacity = cageAlpha * 0.86;
      }

      // Solid multi-part mesh + crease lines
      solidGroup.visible = solidAlpha > 0.01 && solidScale > 0.01;
      solidGroup.scale.setScalar(Math.max(0.001, solidScale));
      for (const m of solidGroup.userData.printMaterials) {
        m.uniforms.uOpacity.value = solidAlpha;
        m.uniforms.uReveal.value = reveal;
      }
      for (const em of solidGroup.userData.edgeMaterials) {
        em.opacity = solidAlpha * 0.92;
      }

      // Ground target pad & crosshair
      padGroup.visible = padAlpha > 0.01;
      for (const pm of padGroup.userData.materials) {
        pm.opacity = padAlpha * 0.85;
      }
      const pulse = Math.max(0, Math.min(1, padLockPulse));
      padGroup.userData.pulseRing.visible = pulse > 0.01;
      padGroup.userData.pulseRing.scale.setScalar(1.0 + pulse * 0.36);
      padGroup.userData.ringMat.opacity = (1.0 - pulse) * 0.55 * (pulse > 0.01 ? 1 : 0);

      // Projected 45° hatched shadow
      shadowMesh.visible = shadowAlpha > 0.01 && shadowExpand > 0.01;
      shadowMesh.scale.set(shadowScale, 1, shadowScale);
      shadowMat.uniforms.uExpand.value = shadowExpand;
      shadowMat.uniforms.uAlpha.value = shadowAlpha;
    },
  };
}

/**
 * 3. Parametric Custom Form Builder (for any domain-specific object not in the 18 built-in prototypes!)
 * spec = {
 *   padShape: "circle" | "diamond" | "rect" | "hex",
 *   shadowShape: "pill" | "rect",
 *   parts: [
 *     { geo: "box"|"cylinder"|"cone"|"sphere"|"torus"|"octahedron", args: [...], pos: [x,y,z], rot: [x,y,z], scale: [x,y,z], material: "halftone"|"matte_ink"|"arch_grid"|"engraved_lines"|"radial_etch"|"stipple_stone" }
 *   ]
 * }
 */
export function buildCustomForm(spec, palette, opts = {}) {
  return createConceptEntity("custom", palette, { ...opts, customSpec: spec });
}

function buildPartsFromSpec(solidGroup, spec, palette, makeMat) {
  const parts = Array.isArray(spec?.parts) ? spec.parts : [];
  for (const p of parts) {
    let geo;
    const a = p.args || [];
    switch (p.geo) {
      case "sphere":
        geo = new THREE.SphereGeometry(a[0] ?? 0.4, a[1] ?? 32, a[2] ?? 24);
        break;
      case "cylinder":
        geo = new THREE.CylinderGeometry(a[0] ?? 0.35, a[1] ?? 0.35, a[2] ?? 0.8, a[3] ?? 32);
        break;
      case "cone":
        geo = new THREE.ConeGeometry(a[0] ?? 0.4, a[1] ?? 0.85, a[2] ?? 32);
        break;
      case "torus":
        geo = new THREE.TorusGeometry(a[0] ?? 0.4, a[1] ?? 0.12, a[2] ?? 20, a[3] ?? 48);
        break;
      case "octahedron":
        geo = new THREE.OctahedronGeometry(a[0] ?? 0.45, a[1] ?? 0);
        break;
      default:
        geo = new THREE.BoxGeometry(a[0] ?? 0.6, a[1] ?? 0.6, a[2] ?? 0.6);
        break;
    }
    addSolidPart(solidGroup, geo, makeMat(p.material || "arch_grid"), palette, {
      pos: p.pos,
      rot: p.rot,
      scale: p.scale,
      edgeThreshold: p.geo === "sphere" || p.geo === "torus" ? 0 : (p.edgeThreshold ?? 22),
    });
  }
}
