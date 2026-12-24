// Noise and the shaders of the 3D scene: sky, lava, glowing points and ribbons, rim light of the mages. No DOM.
import * as THREE from 'three';

/** A repeatable random stream for building geometry. */
export function rng(seed: number): () => number {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const hash3 = (x: number, y: number, z: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Smooth value noise, 0..1. */
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const s = (t: number): number => t * t * (3 - 2 * t);
  const u = s(x - xi), v = s(y - yi), w = s(z - zi);
  const row = (dy: number, dz: number): number => mix(hash3(xi, yi + dy, zi + dz), hash3(xi + 1, yi + dy, zi + dz), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}

const NOISE_GLSL = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return v;
  }`;

/** Tone mapping and sRGB when a material draws straight to the screen (low quality); nothing when the glow pass follows. */
const SCREEN_GLSL = /* glsl */ `
        #include <tonemapping_fragment>
        #include <colorspace_fragment>`;

/** The sky dome: gradient, clouds, stars and the moon or the sun. Directions are taken from the eye. */
export function skyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTime: { value: 0 }, uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
      uHalo: { value: new THREE.Color() }, uDisc: { value: new THREE.Vector3() }, uStars: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uTime, uStars; uniform vec3 uZenith, uHorizon, uHalo, uDisc;
      ${NOISE_GLSL}
      void main() {
        vec3 d = normalize(vDir);
        vec2 p = d.xy / max(0.2, -d.z);
        float up = clamp(p.y / 0.42, 0.0, 1.0);
        vec3 col = mix(uHorizon, uZenith, pow(up, 0.62));
        // Stars: one per grid cell, twinkling.
        vec2 g = p * 95.0; vec2 id = floor(g); float h = hash(id);
        vec2 c = fract(g) - 0.5 - (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.6;
        float star = step(0.86, h) * smoothstep(0.13 * (0.4 + h * 0.6), 0.0, length(c));
        col += star * uStars * up * (0.7 + 0.5 * sin(uTime * 2.0 + h * 90.0)) * vec3(1.0, 0.95, 0.9) * 1.6;
        // Milky way and thin clouds lit by the disc.
        float band = exp(-pow((p.y - 0.24 - p.x * 0.35) * 6.0, 2.0));
        col += uStars * band * fbm(p * 9.0) * uHorizon * 0.5;
        vec2 q = p - uDisc.xy; float r = length(q);
        float cloud = smoothstep(0.42, 0.85, fbm(vec2(p.x * 3.2 + uTime * 0.006, p.y * 13.0)));
        col = mix(col, uHorizon * 1.15 + uHalo * 0.28 * exp(-r * 4.0), cloud * 0.55 * (1.0 - up * 0.6));
        // The disc with faint seas, a tight corona and a wide halo.
        float disc = smoothstep(uDisc.z, uDisc.z * 0.95, r);
        col += disc * uHalo * (1.15 - 0.45 * fbm(q / uDisc.z * 2.2 + 4.0)) * (1.0 - cloud * 0.5) * 0.85;
        col += uHalo * (0.26 * exp(-max(0.0, r - uDisc.z) * 26.0) + 0.13 * exp(-r * 5.0));
        gl_FragColor = vec4(col, 1.0);
        ${SCREEN_GLSL}
      }`,
  });
}

/** The lava sea: slow plates of dark crust with bright cracks. */
export function lavaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFog: { value: new THREE.Color() } },
    vertexShader: /* glsl */ `
      varying vec3 vPos; uniform float uTime;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        w.y += sin(w.x * 0.09 + uTime * 1.1) * 0.6 + sin(w.x * 0.05 - w.z * 0.11 + uTime * 0.8) * 0.7 - 0.6;
        vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vPos; uniform float uTime; uniform vec3 uFog;
      ${NOISE_GLSL}
      void main() {
        vec2 p = vPos.xz * vec2(0.034, 0.042);
        vec2 warp = vec2(fbm(p + uTime * 0.05), fbm(p * 1.1 - uTime * 0.04 + 8.0));
        float n = fbm(p * 1.4 + warp * 1.9 + vec2(uTime * 0.03, 0.0));
        float crack = 1.0 - smoothstep(0.0, 0.045, abs(n - 0.47));
        float hot = smoothstep(0.6, 0.8, n + 0.05 * sin(uTime * 0.7 + p.x * 2.0));
        float warm = 1.0 - smoothstep(0.0, 0.2, abs(n - 0.47));
        vec3 crust = vec3(0.028, 0.012, 0.014) * (0.5 + fbm(p * 9.0) * 1.3);
        float calm = 1.0 - 0.45 * smoothstep(20.0, 160.0, -vPos.z);
        vec3 col = crust + calm * ( warm * vec3(0.3, 0.035, 0.004) + crack * vec3(1.7, 0.4, 0.045) + hot * vec3(1.3, 0.28, 0.025));
        // Brighter where it meets the battle plane.
        col += vec3(0.8, 0.17, 0.015) * exp(-abs(vPos.z) * 0.12) * 0.3;
        float far = smoothstep(90.0, 470.0, -vPos.z);
        gl_FragColor = vec4(mix(col, uFog * 0.8 + vec3(0.1, 0.02, 0.0), far * 0.9), 1.0);
        ${SCREEN_GLSL}
      }`,
  });
}

/** A sheet of drifting mist between the background layers. */
export function mistMaterial(color: THREE.ColorRepresentation, strength: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uStrength: { value: strength } },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos;
      void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vPos; uniform float uTime, uStrength; uniform vec3 uColor;
      ${NOISE_GLSL}
      void main() {
        float n = fbm(vec2(vPos.x * 0.012 + uTime * 0.02, vPos.y * 0.03 + vPos.z));
        float a = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.3, vUv.y) * smoothstep(0.2, 0.8, n);
        gl_FragColor = vec4(uColor, a * uStrength);
        ${SCREEN_GLSL}
      }`,
  });
}

/** Round glowing points; `size` is in wu and shrinks with distance. */
export function pointMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uPx: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute vec4 tint; attribute float size; varying vec4 vTint; uniform float uPx;
      void main() {
        vTint = tint; vec4 v = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * uPx / -v.z; gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 vTint;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = max(0.0, 1.0 - r); a = a * a * (1.0 + 1.6 * a * a);
        gl_FragColor = vec4(vTint.rgb, a * vTint.a);
        ${SCREEN_GLSL}
      }`,
  });
}

/** Glowing ribbons, bright in the middle but never white: the colour tells the element or the owner. `side` runs -1..1 across. */
export function ribbonMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 tint; attribute float side; varying vec4 vTint; varying float vSide;
      void main() { vTint = tint; vSide = side; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec4 vTint; varying float vSide;
      void main() {
        float s = 1.0 - abs(vSide); float core = smoothstep(0.55, 0.95, s);
        gl_FragColor = vec4(vTint.rgb * (1.0 + core), vTint.a * (s * s * 0.75 + core));
        ${SCREEN_GLSL}
      }`,
  });
}

/** A see-through energy ball: bright at the silhouette, with a hexagon net that ripples. */
export function shieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color() }, uPower: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vN, vV, vP;
      void main() { vP = position; vN = normalize(normalMatrix * normal); vec4 v = modelViewMatrix * vec4(position, 1.0); vV = normalize(-v.xyz); gl_Position = projectionMatrix * v; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN, vV, vP; uniform float uTime, uPower; uniform vec3 uColor;
      float hexEdge(vec2 p) {
        const vec2 s = vec2(1.0, 1.7320508);
        vec4 c = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
        vec4 h = vec4(p - c.xy * s, p - (c.zw + 0.5) * s);
        vec2 q = abs(dot(h.xy, h.xy) < dot(h.zw, h.zw) ? h.xy : h.zw);
        return 0.5 - max(dot(q, s * 0.5), q.x);
      }
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.6);
        float net = 1.0 - smoothstep(0.0, 0.07, hexEdge(vP.xy * 5.0));
        float wave = 0.5 + 0.5 * sin(length(vP.xy) * 12.0 - uTime * 14.0);
        gl_FragColor = vec4(uColor * (1.0 + f), (f * 1.1 + net * (0.12 + 0.3 * wave) * (0.35 + f) + 0.04) * uPower);
        ${SCREEN_GLSL}
      }`,
  });
}

/** Uniforms a mage's materials share: rim light, a flash over the whole body, and the sway of the cloth. */
export interface BodyUniforms {
  uRim: { value: THREE.Color };
  uFlash: { value: THREE.Color };
  uSway: { value: THREE.Vector3 };
}

/** Adds a rim light and a flash colour to a standard material; `cloth` also sways its lower part. */
export function bodyMaterial(m: THREE.MeshStandardMaterial, u: BodyUniforms, cloth = false): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.fragmentShader = `uniform vec3 uRim; uniform vec3 uFlash;\n${shader.fragmentShader}`.replace('#include <opaque_fragment>', /* glsl */ `
      float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
      outgoingLight += uRim * rim + uFlash * (0.16 + rim);
      #include <opaque_fragment>`);
    if (cloth) {
      shader.vertexShader = `uniform vec3 uSway;\n${shader.vertexShader}`.replace('#include <begin_vertex>', /* glsl */ `
        #include <begin_vertex>
        float low = clamp((13.0 - position.y) / 13.0, 0.0, 1.0); low *= low;
        transformed.xz += uSway.xy * low;
        transformed.xz *= 1.0 + low * 0.06 * sin(uSway.z + position.y * 0.9 + atan(position.x, position.z) * 3.0);`);
    }
  };
  m.customProgramCacheKey = () => `body${cloth}`;
  return m;
}
