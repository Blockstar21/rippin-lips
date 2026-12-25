// Screen-space atmosphere: ambient occlusion from the depth buffer and a low, sunlit mist layer that hugs the water.
// One full-screen pass right after the scene is drawn. It reads the depth the scene left behind, so it costs one
// depth read per pixel for the mist, plus eight more for the occlusion where that is switched on (High only).
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// Fresnel rim light and back-lit translucency for materials tagged RL_RIM / RL_SSS (the fisherman, his boat, the fish):
// edges facing away from the eye pick up the sky, and when the sun is behind them thin parts (ears, fins) glow through.
THREE.ShaderChunk.lights_fragment_end += `
#if defined(RL_RIM) || defined(RL_SSS)
{ float rlNV = clamp(dot(normal, geometryViewDir), 0.0, 1.0), rlF = pow(1.0 - rlNV, 4.0), rlBack = 0.0; vec3 rlSky = vec3(0.0), rlSun = vec3(0.0);
  #if NUM_HEMI_LIGHTS > 0
  rlSky = hemisphereLights[0].skyColor;
  #endif
  #if NUM_DIR_LIGHTS > 0
  rlSun = directionalLights[0].color; rlBack = clamp(dot(-geometryViewDir, directionalLights[0].direction), 0.0, 1.0);
  #endif
  #ifdef RL_RIM
  reflectedLight.indirectSpecular += rlF * (rlSky * 0.35 + rlSun * pow(rlBack, 3.0) * 0.16) * mix(vec3(1.0), diffuseColor.rgb, 0.4);
  #endif
  #ifdef RL_SSS
  reflectedLight.directDiffuse += diffuseColor.rgb * RL_SSS_TINT * rlSun * pow(rlBack, 4.0) * (0.12 + 0.6 * rlF) * 0.45;
  #endif
}
#endif
`;
// tag every lit material under root; tint is the colour light takes on passing through (reddish for skin and fins)
export function tagLook(root, { sss = null, skip = null } = {}) {
  const seen = new Set();
  root.traverse((o) => { if (!o.isMesh) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
    if (!m || seen.has(m) || !(m.isMeshStandardMaterial || m.isMeshPhongMaterial || m.isMeshLambertMaterial) || (skip && skip(m, o))) continue; seen.add(m);
    const d = Object.assign({}, m.defines || {}); if ('RL_RIM' in d) continue; d.RL_RIM = '';
    const t = sss && sss(m, o); if (t) { d.RL_SSS = ''; d.RL_SSS_TINT = `vec3(${t.map((x) => x.toFixed(2)).join(',')})`; }
    m.defines = d; m.needsUpdate = true; } });
}
export function lookDefines(m, sssTint) { const d = Object.assign({}, m.defines || {}, { RL_RIM: '' }); if (sssTint) { d.RL_SSS = ''; d.RL_SSS_TINT = `vec3(${sssTint.map((x) => x.toFixed(2)).join(',')})`; } m.defines = d; return m; }

const frag = `
#include <packing>
uniform sampler2D tDiffuse; uniform sampler2D tDepth;
uniform float cameraNear, cameraFar, uAO, uAspect, uProj11, uTime, uMist, uMistH, uSunVis, uUnder, uMistOn;
uniform mat4 uProjInv, uCamWorld; uniform vec3 uCamPos, uSunDir, uSunCol, uFogCol;
varying vec2 vUv;
float viewZ(vec2 uv) { return perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cameraNear, cameraFar); }
vec3 viewPos(vec2 uv, float z) { vec4 v = uProjInv * vec4(uv * 2.0 - 1.0, 0.0, 1.0); v.xyz /= v.w; return v.xyz * (z / v.z); }
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
  vec4 c = texture2D(tDiffuse, vUv), c0 = c;
  if (uUnder > 0.5) { gl_FragColor = c; return; }
  float d = texture2D(tDepth, vUv).x;
  bool sky = d >= 0.99999;
  float z = sky ? -3000.0 : viewZ(vUv);
  vec3 vp = viewPos(vUv, z);
  vec3 wp = (uCamWorld * vec4(vp, 1.0)).xyz;
  // contact shading: how much of the hemisphere above this point is hidden by nearby surfaces (only above the water line,
  // because through the water the depth belongs to the lake bed while the colour is the water's surface)
  if (uAO > 0.0) {
    // derivatives are taken outside any per-pixel branch, so every pixel of a 2x2 block runs this part
    vec3 n = cross(dFdx(vp), dFdy(vp)); float nl = length(n); n = nl > 1e-12 ? n / nl : vec3(0.0, 0.0, 1.0);
    float r = 0.5, pr = min(0.5 * r * uProj11 / max(-z, 0.1), 0.06), occ = 0.0;
    vec2 qp = mod(floor(gl_FragCoord.xy), 2.0);
    float rot = (qp.x + 2.0 * qp.y) * 1.5708 + 0.4; // each pixel of the 2x2 block looks along a different set of directions
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 2.39996 + rot, s = (float(i) + 0.5) / 8.0;
      vec2 o = vec2(cos(a) / uAspect, sin(a)) * pr * s;
      vec2 su = clamp(vUv + o, vec2(0.001), vec2(0.999));
      float sd = texture2D(tDepth, su).x;
      vec3 v = viewPos(su, perspectiveDepthToViewZ(min(sd, 0.99999), cameraNear, cameraFar)) - vp;
      float l = length(v);
      occ += step(sd, 0.99998) * max(dot(n, v / max(l, 1e-4)) - 0.12, 0.0) * (1.0 - smoothstep(r * 0.6, r * 1.6, l));
    }
    float w = (sky || -z > 45.0 || wp.y < 0.02) ? 0.0 : 1.0 - smoothstep(25.0, 45.0, -z);
    float ao = clamp(occ / 8.0 * 1.4, 0.0, 0.7) * w;
    // and the four results are averaged across the block, which smooths the grain without a separate blur
    vec2 sg = 1.0 - 2.0 * qp; ao += 0.5 * sg.x * dFdx(ao); ao += 0.5 * sg.y * dFdy(ao);
    c.rgb *= 1.0 - clamp(ao, 0.0, 0.7) * uAO;
  }
  if (uMistOn > 0.5) {
    vec3 rd = wp - uCamPos; float L = length(rd); vec3 dir = rd / max(L, 1e-3);
    if (sky) L = 3000.0;
    if (wp.y < 0.0 && dir.y < -1e-4) L = min(L, max(uCamPos.y, 0.0) / -dir.y); // stop at the water surface, not the lake bed
    L = min(L, 3000.0);
    // the mist thins with height: integrate that exponential falloff along the ray from the eye to the surface
    float b = 1.0 / uMistH, y0 = max(uCamPos.y, 0.0), y1 = max(y0 + dir.y * L, 0.0), dy = clamp((y1 - y0) * b, -40.0, 40.0);
    float g = abs(dy) > 1e-3 ? (1.0 - exp(-dy)) / dy : 1.0;
    // it drifts in slow banks rather than sitting as one even sheet
    vec3 pm = uCamPos + dir * min(L, 120.0) * 0.6;
    float bank = 0.45 + 0.9 * vnoise(pm.xz * 0.025 + uTime * vec2(0.012, 0.007)) * (0.6 + 0.4 * vnoise(pm.xz * 0.09 - uTime * 0.02));
    float od = uMist * exp(-y0 * b) * L * g * bank;
    float a = clamp(1.0 - exp(-od), 0.0, 0.8);
    // looking toward a low sun the mist glows with forward-scattered light
    float mu = max(dot(dir, uSunDir), 0.0);
    vec3 mc = uFogCol + uSunCol * uSunVis * (pow(mu, 6.0) * 0.6 + pow(mu, 32.0) * 0.8);
    c.rgb = mix(c.rgb, mc, a);
  }
  // never let this pass turn a good pixel bad: if anything went wrong (a missing depth buffer, say) keep the scene's own colour
  if (any(isnan(c.rgb)) || any(isinf(c.rgb))) c = c0;
  gl_FragColor = c;
}`;

export class AtmosPass extends Pass {
  constructor(camera, { ao = 0, mist = true } = {}) {
    super();
    this.camera = camera; this.needsSwap = true;
    this.uniforms = {
      tDiffuse: { value: null }, tDepth: { value: null }, cameraNear: { value: 0.1 }, cameraFar: { value: 1000 },
      uAO: { value: ao }, uAspect: { value: 1 }, uProj11: { value: 1 }, uTime: { value: 0 }, uMist: { value: 0 }, uMistH: { value: 8 },
      uSunVis: { value: 0 }, uUnder: { value: 0 }, uMistOn: { value: mist ? 1 : 0 },
      uProjInv: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 0.9, 0.8) }, uFogCol: { value: new THREE.Color(0.7, 0.8, 0.9) },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, depthTest: false, depthWrite: false, extensions: { derivatives: true },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: frag,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  render(renderer, writeBuffer, readBuffer) {
    const u = this.uniforms, cam = this.camera;
    if (!readBuffer.depthTexture || (u.uAO.value <= 0 && u.uMistOn.value < 0.5)) { u.uUnder.value = 1; }
    u.tDiffuse.value = readBuffer.texture; u.tDepth.value = readBuffer.depthTexture;
    u.cameraNear.value = cam.near; u.cameraFar.value = cam.far; u.uAspect.value = cam.aspect; u.uProj11.value = cam.projectionMatrix.elements[5];
    u.uProjInv.value.copy(cam.projectionMatrixInverse); u.uCamWorld.value.copy(cam.matrixWorld); cam.getWorldPosition(u.uCamPos.value);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }
  dispose() { this.material.dispose(); this.fsQuad.dispose(); }
}

// How thick the mist lies on the water at water level (per metre) and how quickly it thins with height (metres),
// from the hour of the day and the weather: heavy at dawn, light at midday, back in the evening, thick in rain.
export function mistFor(hour, weather) {
  const dawn = Math.exp(-((hour - 6.6) ** 2) / 1.6), dusk = Math.exp(-((hour - 19.6) ** 2) / 2.2), night = hour < 5.5 || hour > 20.5 ? 1 : 0;
  let den = 0.0004 + dawn * 0.0055 + dusk * 0.0016 + night * 0.0012, h = 6 - dawn * 2.5;
  if (weather && weather.rain) { den += 0.0016; h += 6; }
  if (weather && weather.storm) { den += 0.0018; h += 5; }
  if (weather && weather.cloud > 0.7) den += 0.0006;
  return { den, h };
}
