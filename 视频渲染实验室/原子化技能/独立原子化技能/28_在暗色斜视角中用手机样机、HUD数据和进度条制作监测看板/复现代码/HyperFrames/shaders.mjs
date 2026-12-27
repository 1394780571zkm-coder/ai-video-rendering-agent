// Custom GLSL Shaders for Anti-Aliased Engineering Desk Grid, Reactive Floor Bounce,
// and Real 1/4-Res Selective Bloom + 2-Frame Negative Invert Glitch Post-Processing.
// Strict compliance: ZERO CSS/Canvas gradients; pure solid #101010 outer field!

import * as THREE from "./assets/vendor/three/three.module.min.js";

export function createEngineeringGridMaterial(palette) {
  return new THREE.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    uniforms: {
      uBgColor: { value: new THREE.Color(palette.bgHex) },
      uMinorColor: { value: new THREE.Color(palette.gridMinor) },
      uMajorColor: { value: new THREE.Color(palette.gridMajor) },
      uAccentColor: { value: new THREE.Color(palette.signal) },
      uMinorStep: { value: 0.42 },
      uMajorStep: { value: 2.10 },
      uFadeRadius: { value: 22.0 },
      uTime: { value: 0.0 },
      uPulseCenter: { value: new THREE.Vector2(0, 0) },
      uPulseStrength: { value: 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uBgColor;
      uniform vec3 uMinorColor;
      uniform vec3 uMajorColor;
      uniform vec3 uAccentColor;
      uniform float uMinorStep;
      uniform float uMajorStep;
      uniform float uFadeRadius;
      uniform float uTime;
      uniform vec2 uPulseCenter;
      uniform float uPulseStrength;
      varying vec3 vWorldPos;

      float gridLine(vec2 coord, float stepSize, float thickness) {
        vec2 p = coord / stepSize;
        vec2 fw = fwidth(p);
        vec2 dist = abs(fract(p - 0.5) - 0.5) / max(fw, vec2(0.0001));
        float line = 1.0 - min(min(dist.x, dist.y), 1.0);
        return smoothstep(0.0, 1.0, line * thickness);
      }

      void main() {
        vec2 xz = vWorldPos.xz;
        float r = length(xz);
        float atten = 1.0 - smoothstep(uFadeRadius * 0.42, uFadeRadius, r);

        float minor = gridLine(xz, uMinorStep, 0.85) * 0.58 * atten;
        float major = gridLine(xz, uMajorStep, 1.05) * 0.92 * atten;

        // Subtle intersection crosshair dots at major grid intersections
        vec2 mp = fract(xz / uMajorStep + 0.5) - 0.5;
        float dCross = length(mp * uMajorStep);
        float dotMask = (1.0 - smoothstep(0.018, 0.036, dCross)) * atten * 0.65;

        vec3 col = uBgColor;
        col = mix(col, uMinorColor, minor);
        col = mix(col, uMajorColor, major);
        col = mix(col, uMajorColor * 1.45, dotMask);

        // Extremely localized subtle floor specular bounce under active HUD/device
        if (uPulseStrength > 0.001) {
          float pr = length(xz - uPulseCenter);
          float bounce = exp(-pr * pr * 0.16) * uPulseStrength * 0.14;
          col += uAccentColor * bounce * (0.45 + 0.55 * major);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

// Analytical crisp contact shadow under 3D hardware (uses quadratic falloff in shader, never CSS/Canvas gradient)
export function createContactShadowMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uOpacity: { value: 0.72 },
      uSoftness: { value: 0.24 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      uniform float uSoftness;
      varying vec2 vUv;
      void main() {
        vec2 p = abs(vUv * 2.0 - 1.0);
        vec2 q = max(p - (1.0 - uSoftness), 0.0) / max(uSoftness, 0.001);
        float d = length(q);
        float alpha = (1.0 - smoothstep(0.0, 1.0, d)) * uOpacity;
        gl_FragColor = vec4(0.02, 0.02, 0.025, alpha);
      }
    `,
  });
}

// Real 1/4-resolution selective bloom + 2-frame negative invert glitch post-processor
export function createPostPipeline(renderer, width, height) {
  const fullRT = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    samples: 4,
  });

  const bw = Math.max(64, Math.floor(width / 4));
  const bh = Math.max(64, Math.floor(height / 4));
  const rtOpts = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
  };
  const brightRT = new THREE.WebGLRenderTarget(bw, bh, rtOpts);
  const blurH_RT = new THREE.WebGLRenderTarget(bw, bh, rtOpts);
  const blurV_RT = new THREE.WebGLRenderTarget(bw, bh, rtOpts);

  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);

  const brightMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: fullRT.texture },
      uThreshold: { value: 0.56 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform float uThreshold;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tScene, vUv);
        float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
        // Only bloom vibrant emissive telemetry accents (keep crisp white alert cards sharp!)
        float mask = smoothstep(uThreshold, uThreshold + 0.25, lum) * smoothstep(0.16, 0.42, sat);
        gl_FragColor = vec4(c.rgb * mask, 1.0);
      }
    `,
  });

  const makeBlurMat = (dir) => new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null },
      uTexel: { value: new THREE.Vector2(dir[0] / bw, dir[1] / bh) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tInput;
      uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
        sum += texture2D(tInput, vUv + uTexel * 1.384615).rgb * 0.316216;
        sum += texture2D(tInput, vUv - uTexel * 1.384615).rgb * 0.316216;
        sum += texture2D(tInput, vUv + uTexel * 3.230769).rgb * 0.070270;
        sum += texture2D(tInput, vUv - uTexel * 3.230769).rgb * 0.070270;
        gl_FragColor = vec4(sum, 1.0);
      }
    `,
  });

  const blurHMat = makeBlurMat([1.6, 0]);
  const blurVMat = makeBlurMat([0, 1.6]);

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: fullRT.texture },
      tBloom: { value: blurV_RT.texture },
      uBloomStrength: { value: 0.78 },
      uGlitchMode: { value: 0 }, // 0=normal, 1=invert_white, 2=dark_ghost, 3=settle
      uJitter: { value: new THREE.Vector2(0, 0) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform float uBloomStrength;
      uniform int uGlitchMode;
      uniform vec2 uJitter;
      varying vec2 vUv;

      void main() {
        vec2 uv = vUv;
        if (uGlitchMode == 1) {
          // Authentic 2-frame inverted negative flash with double-exposure offset (Video 28 #122!)
          vec3 c1 = texture2D(tScene, uv).rgb;
          vec3 c2 = texture2D(tScene, clamp(uv + uJitter, 0.0, 1.0)).rgb;
          vec3 inv = vec3(0.95) - (c1 * 0.62 + c2 * 0.58);
          float l = dot(inv, vec3(0.299, 0.587, 0.114));
          gl_FragColor = vec4(mix(inv, vec3(l), 0.72), 1.0);
          return;
        }
        if (uGlitchMode == 2) {
          // Authentic dark wireframe edge-extract ghost frame (Video 28 #123!)
          vec2 px = vec2(1.0 / 1280.0, 1.0 / 720.0) * 2.2;
          vec3 c0 = texture2D(tScene, clamp(uv + uJitter, 0.0, 1.0)).rgb;
          vec3 cx = texture2D(tScene, clamp(uv + uJitter + vec2(px.x, 0.0), 0.0, 1.0)).rgb;
          vec3 cy = texture2D(tScene, clamp(uv + uJitter + vec2(0.0, px.y), 0.0, 1.0)).rgb;
          float edge = length(c0 - cx) + length(c0 - cy);
          vec3 ghost = vec3(0.03, 0.035, 0.04) + vec3(0.42, 0.55, 0.48) * smoothstep(0.04, 0.26, edge);
          gl_FragColor = vec4(ghost, 1.0);
          return;
        }
        vec2 suv = uGlitchMode == 3 ? clamp(uv + uJitter * 0.4, 0.0, 1.0) : uv;
        vec3 base = texture2D(tScene, suv).rgb;
        vec3 bloom = texture2D(tBloom, suv).rgb * uBloomStrength;
        vec3 col = base + bloom;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const quadScene = new THREE.Scene();
  const quadMesh = new THREE.Mesh(quadGeo, brightMat);
  quadScene.add(quadMesh);

  function render(scene, camera, opts = {}) {
    const glitch = opts.glitch || { active: false, mode: "none", jitterX: 0, jitterY: 0 };
    compositeMat.uniforms.uBloomStrength.value = opts.bloomStrength ?? 0.78;
    compositeMat.uniforms.uGlitchMode.value =
      glitch.mode === "invert_white" ? 1 :
      glitch.mode === "dark_ghost" ? 2 :
      glitch.mode === "settle" ? 3 : 0;
    compositeMat.uniforms.uJitter.value.set(glitch.jitterX || 0, glitch.jitterY || 0);

    renderer.setRenderTarget(fullRT);
    renderer.clear();
    renderer.render(scene, camera);

    // 1. Bright extract
    quadMesh.material = brightMat;
    renderer.setRenderTarget(brightRT);
    renderer.render(quadScene, orthoCam);

    // 2. Horizontal blur
    blurHMat.uniforms.tInput.value = brightRT.texture;
    quadMesh.material = blurHMat;
    renderer.setRenderTarget(blurH_RT);
    renderer.render(quadScene, orthoCam);

    // 3. Vertical blur
    blurVMat.uniforms.tInput.value = blurH_RT.texture;
    quadMesh.material = blurVMat;
    renderer.setRenderTarget(blurV_RT);
    renderer.render(quadScene, orthoCam);

    // 4. Second blur pass for creamy industrial OLED glow
    blurHMat.uniforms.tInput.value = blurV_RT.texture;
    quadMesh.material = blurHMat;
    renderer.setRenderTarget(blurH_RT);
    renderer.render(quadScene, orthoCam);

    blurVMat.uniforms.tInput.value = blurH_RT.texture;
    quadMesh.material = blurVMat;
    renderer.setRenderTarget(blurV_RT);
    renderer.render(quadScene, orthoCam);

    // 5. Final composite to screen
    quadMesh.material = compositeMat;
    renderer.setRenderTarget(null);
    renderer.render(quadScene, orthoCam);
  }

  return { render };
}
