import * as THREE from "./assets/vendor/three/three.module.min.js";

// Core Three.js Dark Architectural Drafting Studio + Dual-Pass HalfFloat Selective Bloom
// Strictly obeys zero-gradient backdrop hard rule: pure solid matte clearColor + fwidth() fading grid

export function createStudio(worldCanvas, hudCanvas, width, height, pal) {
  const renderer = new THREE.WebGLRenderer({
    canvas: worldCanvas,
    antialias: true,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.setClearColor(pal.bgInt, 1);

  hudCanvas.width = width;
  hudCanvas.height = height;
  const hudCtx = hudCanvas.getContext("2d");

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(pal.bgInt);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 140);
  camera.position.set(0, 0.4, 8.8);

  // Subtle architectural lighting for 3D objects (lit / transition / shadow faces)
  const hemi = new THREE.HemisphereLight(0xeef5f2, 0x101412, 0.78);
  scene.add(hemi);
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
  keyLight.position.set(5.5, 7.5, 8.0);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(pal.accentInt, 0.85);
  rimLight.position.set(-6.0, -3.0, 5.0);
  scene.add(rimLight);

  // --- 1. Anti-aliased fwidth() Architectural Drafting Backplane Grid ---
  // Fades smoothly into exact pal.bgHex before screen corners so top-left/top-right stay 100% uniform matte!
  const gridUniforms = {
    uBg: { value: new THREE.Color(pal.bgInt) },
    uMinor: { value: new THREE.Color(pal.gridMinorHex) },
    uMajor: { value: new THREE.Color(pal.gridMajorHex) },
    uAccent: { value: new THREE.Color(pal.accentInt) },
    uFocus: { value: new THREE.Vector2(0, 0) },
    uTime: { value: 0 },
  };

  const gridMat = new THREE.ShaderMaterial({
    uniforms: gridUniforms,
    depthWrite: false,
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uBg;
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      uniform vec3 uAccent;
      uniform vec2 uFocus;
      uniform float uTime;
      varying vec3 vWorld;

      float gridLine(vec2 coord, float stepSize, float thickness) {
        vec2 g = abs(fract(coord / stepSize - 0.5) - 0.5) / (fwidth(coord / stepSize) + 1e-4);
        float line = min(g.x, g.y);
        return 1.0 - smoothstep(0.0, thickness, line);
      }

      void main() {
        vec2 p = vWorld.xy;
        float minor = gridLine(p, 0.55, 1.15);
        float major = gridLine(p, 2.20, 1.35);

        // Micro "+" crosshair intersections at major grid corners
        vec2 cell = abs(fract(p / 2.20 + 0.5) - 0.5) * 2.20;
        float crossH = step(cell.y, 0.015) * step(cell.x, 0.085);
        float crossV = step(cell.x, 0.015) * step(cell.y, 0.085);
        float crossMask = max(crossH, crossV);

        // Local distance attenuation around camera focus so outer screen corners stay pure uniform uBg
        float dist = length(p - uFocus);
        float fade = 1.0 - smoothstep(3.6, 8.8, dist);

        vec3 col = uBg;
        col = mix(col, uMinor, minor * 0.58 * fade);
        col = mix(col, uMajor, major * 0.85 * fade);
        col = mix(col, mix(uMajor, uAccent, 0.25), crossMask * 0.65 * fade);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const backGrid = new THREE.Mesh(new THREE.PlaneGeometry(80, 48), gridMat);
  backGrid.position.set(0, 0, -0.55);
  scene.add(backGrid);

  // --- 2. Protruding Dashed White CAD Architectural Reference Lines ---
  const cadGroup = new THREE.Group();
  cadGroup.position.z = -0.35;
  scene.add(cadGroup);

  function setCadGuides(guides = []) {
    while (cadGroup.children.length > 0) {
      const ch = cadGroup.children.pop();
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material) ch.material.dispose();
    }
    for (const g of guides) {
      const pts = [new THREE.Vector3(...g.from), new THREE.Vector3(...g.to)];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineDashedMaterial({
        color: new THREE.Color(g.color || pal.cadDashHex),
        dashSize: g.dashSize || 0.14,
        gapSize: g.gapSize || 0.10,
        transparent: true,
        opacity: g.opacity ?? 0.52,
      });
      const line = new THREE.Line(geo, mat);
      line.computeLineDistances();
      cadGroup.add(line);
    }
  }

  // --- 3. Ultra-Subtle Drifting Precision Dust Motes (keeps >1s holds alive!) ---
  const moteCount = 96;
  const motePos = new Float32Array(moteCount * 3);
  const moteSeeds = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    // deterministic pseudo-random (concurrent worker safe!)
    const s1 = Math.sin(i * 12.9898 + 1.23) * 43758.5453;
    const s2 = Math.sin(i * 78.233 + 4.56) * 43758.5453;
    const s3 = Math.sin(i * 37.719 + 7.89) * 43758.5453;
    const rx = (s1 - Math.floor(s1)) * 2 - 1;
    const ry = (s2 - Math.floor(s2)) * 2 - 1;
    const rz = (s3 - Math.floor(s3)) * 2 - 1;
    moteSeeds[i * 3] = rx * 11.5;
    moteSeeds[i * 3 + 1] = ry * 6.0;
    moteSeeds[i * 3 + 2] = -0.2 + rz * 2.2;
    motePos[i * 3] = moteSeeds[i * 3];
    motePos[i * 3 + 1] = moteSeeds[i * 3 + 1];
    motePos[i * 3 + 2] = moteSeeds[i * 3 + 2];
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: new THREE.Color(pal.accentHex),
    size: 0.032,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  scene.add(motes);

  // --- 4. Self-Contained Dual-Pass HalfFloat Selective Bloom Pipeline ---
  const rtScene = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples: 4,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const bw = Math.max(256, Math.round(width * 0.35));
  const bh = Math.max(144, Math.round(height * 0.35));
  const rtBright = new THREE.WebGLRenderTarget(bw, bh, { type: THREE.HalfFloatType });
  const rtBlurA = new THREE.WebGLRenderTarget(bw, bh, { type: THREE.HalfFloatType });
  const rtBlurB = new THREE.WebGLRenderTarget(bw, bh, { type: THREE.HalfFloatType });

  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);

  const brightMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: rtScene.texture },
      uThreshold: { value: pal.bloomThreshold ?? 0.72 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform float uThreshold;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tScene, vUv).rgb;
        float mx = max(c.r, max(c.g, c.b));
        float sat = mx - min(c.r, min(c.g, c.b));
        // Selective bloom: prioritize luminous saturated accents over white body text
        float score = mx * 0.72 + sat * 0.55;
        float k = smoothstep(uThreshold, uThreshold + 0.28, score);
        gl_FragColor = vec4(c * k, 1.0);
      }
    `,
  });

  const blurMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null },
      uStep: { value: new THREE.Vector2(1 / bw, 0) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tInput;
      uniform vec2 uStep;
      varying vec2 vUv;
      void main() {
        vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
        sum += texture2D(tInput, vUv + uStep * 1.384615).rgb * 0.316216;
        sum += texture2D(tInput, vUv - uStep * 1.384615).rgb * 0.316216;
        sum += texture2D(tInput, vUv + uStep * 3.230769).rgb * 0.070270;
        sum += texture2D(tInput, vUv - uStep * 3.230769).rgb * 0.070270;
        gl_FragColor = vec4(sum, 1.0);
      }
    `,
  });

  const compMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: rtScene.texture },
      tBloom: { value: rtBlurB.texture },
      uStrength: { value: pal.bloomStrength ?? 0.52 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform float uStrength;
      varying vec2 vUv;
      void main() {
        vec3 base = texture2D(tScene, vUv).rgb;
        vec3 glow = texture2D(tBloom, vUv).rgb;
        vec3 col = base + glow * uStrength;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const quadScene = new THREE.Scene();
  const quadMesh = new THREE.Mesh(quadGeo, brightMat);
  quadScene.add(quadMesh);

  function applyCamera(camState) {
    camera.fov = camState.fov ?? 40;
    camera.updateProjectionMatrix();
    camera.position.set(...camState.pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(...camState.target);
    // Apply exact cinema roll around view axis (Dutch angle!)
    if (camState.rollDeg) {
      camera.rotateZ((camState.rollDeg * Math.PI) / 180);
    }
    gridUniforms.uFocus.value.set(camState.target[0], camState.target[1]);
  }

  function renderFrame(time, camState, impact = { mode: "none", intensity: 0 }, hudFn = null) {
    applyCamera(camState);
    gridUniforms.uTime.value = time;

    // Update drifting motes deterministically from `time`
    const arr = moteGeo.attributes.position.array;
    for (let i = 0; i < moteCount; i++) {
      arr[i * 3] = moteSeeds[i * 3] + Math.sin(time * 0.35 + i) * 0.22;
      arr[i * 3 + 1] = moteSeeds[i * 3 + 1] + Math.cos(time * 0.28 + i * 1.3) * 0.16;
    }
    moteGeo.attributes.position.needsUpdate = true;

    // Pass 1: Render 3D world to MSAA HalfFloat RT
    renderer.setRenderTarget(rtScene);
    renderer.clear();
    renderer.render(scene, camera);

    // Pass 2: Extract selective highlights
    quadMesh.material = brightMat;
    renderer.setRenderTarget(rtBright);
    renderer.render(quadScene, quadCam);

    // Pass 3: 2-iteration separable blur
    quadMesh.material = blurMat;
    blurMat.uniforms.tInput.value = rtBright.texture;
    blurMat.uniforms.uStep.value.set(1.6 / bw, 0);
    renderer.setRenderTarget(rtBlurA);
    renderer.render(quadScene, quadCam);

    blurMat.uniforms.tInput.value = rtBlurA.texture;
    blurMat.uniforms.uStep.value.set(0, 1.6 / bh);
    renderer.setRenderTarget(rtBlurB);
    renderer.render(quadScene, quadCam);

    blurMat.uniforms.tInput.value = rtBlurB.texture;
    blurMat.uniforms.uStep.value.set(3.0 / bw, 0);
    renderer.setRenderTarget(rtBlurA);
    renderer.render(quadScene, quadCam);

    blurMat.uniforms.tInput.value = rtBlurA.texture;
    blurMat.uniforms.uStep.value.set(0, 3.0 / bh);
    renderer.setRenderTarget(rtBlurB);
    renderer.render(quadScene, quadCam);

    // Pass 4: Composite sharp scene + selective bloom to screen
    quadMesh.material = compMat;
    renderer.setRenderTarget(null);
    renderer.render(quadScene, quadCam);

    // Pass 5: Crisp 1:1 native HUD overlay (and Video 28 2-frame invert/wireframe impact punctuation!)
    hudCtx.clearRect(0, 0, width, height);
    if (impact && impact.mode === "invert") {
      // High-contrast crisp inversion beat (replicates Video 28 #122 15.12s visual punctuation)
      hudCtx.save();
      hudCtx.fillStyle = `rgba(244, 248, 246, ${0.86 * impact.intensity})`;
      hudCtx.fillRect(0, 0, width, height);
      hudCtx.strokeStyle = pal.bgHex;
      hudCtx.lineWidth = 2;
      for (let y = 0; y < height; y += 28) {
        hudCtx.beginPath();
        hudCtx.moveTo(0, y);
        hudCtx.lineTo(width, y);
        hudCtx.stroke();
      }
      hudCtx.restore();
    } else if (impact && impact.mode === "wireframe") {
      // Crisp wireframe silhouette flicker beat (replicates Video 28 #123 15.25s)
      hudCtx.save();
      hudCtx.fillStyle = `rgba(12, 14, 13, ${0.72 * impact.intensity})`;
      hudCtx.fillRect(0, 0, width, height);
      hudCtx.strokeStyle = pal.accentHex;
      hudCtx.lineWidth = 1.5;
      hudCtx.setLineDash([8, 6]);
      hudCtx.strokeRect(width * 0.08, height * 0.12, width * 0.84, height * 0.76);
      hudCtx.restore();
    }

    if (typeof hudFn === "function") {
      hudFn(hudCtx, camera, width, height);
    }
  }

  return {
    renderer,
    scene,
    camera,
    hudCtx,
    setCadGuides,
    renderFrame,
  };
}
