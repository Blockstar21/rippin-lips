// Lake world: terrain, water, sky, cover and the boat.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { LAKE } from './lakes.js';
export { LAKE };

export function rng(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const ni = (g) => (g.index ? g.toNonIndexed() : g);
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
const V3 = THREE.Vector3;
export const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function hash2(ix, iy, s) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(s, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
export function vnoise(x, y, s = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, s), b = hash2(ix + 1, iy, s), c = hash2(ix, iy + 1, s), d = hash2(ix + 1, iy + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, oct = 4, s = 0) {
  let t = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { t += a * vnoise(x * f, y * f, s + i * 17); n += a; a *= 0.5; f *= 2; }
  return t / n;
}

// ---------- shared shader uniforms ----------
export const U = {
  uTime: { value: 0 },
  uTint: { value: new THREE.Color(0x0e4a44) },
  uAbove: { value: 1 },
  uCaustic: { value: 0.6 },
  // drifting cloud shadows: x strength, y cloud cover
  uCloudSh: { value: new THREE.Vector2(0, 0.3) },
  // how rain-wet things are, 0 to 1
  uRainK: { value: 0 },
};
// soft cloud shadows sliding across the lake with the wind
export const CLOUD_GLSL = `
uniform vec2 uCloudSh;
float rlCh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
float rlCn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(rlCh(i), rlCh(i + vec2(1, 0)), f.x), mix(rlCh(i + vec2(0, 1)), rlCh(i + vec2(1, 1)), f.x), f.y); }
float rlCloudShade(vec3 wp, float t){
  if (uCloudSh.x <= 0.001) return 1.0;
  vec2 p = wp.xz * 0.0032 + vec2(t * 0.018, t * 0.007);
  float n = rlCn(p) * 0.55 + rlCn(p * 2.3 + 7.1) * 0.3 + rlCn(p * 5.1 - 3.7) * 0.15;
  float c = 0.62 - uCloudSh.y * 0.28;
  return 1.0 - uCloudSh.x * smoothstep(c, c + 0.14, n) * 0.62;
}`;

const CAUSTIC_GLSL = `
float rlCaustic(vec2 xz, float t){
  vec2 p = mod(xz*0.9, 6.28318) - 250.0;
  vec2 i = p; float c = 1.0; float inten = .005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n+1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0/length(vec2(p.x / (sin(i.x+tt)/inten), p.y / (cos(i.y+tt)/inten)));
  }
  c /= 4.0; c = 1.17 - pow(c, 1.4);
  return pow(abs(c), 8.0);
}`;

const NOISE_GLSL = `
float rlH(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float rlN(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(rlH(i),rlH(i+vec2(1,0)),f.x), mix(rlH(i+vec2(0,1)),rlH(i+vec2(1,1)),f.x), f.y); }
float rlFbm(vec2 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*rlN(p); p*=2.07; a*=.5; } return s/0.9375; }`;


const SPLAT_GLSL = `
uniform sampler2D tGrassD, tGrassN, tMossD, tMossN, tForD, tForN, tGravD, tGravN, tMudD;
varying vec4 vSplat;
vec3 rlSplatN;
vec3 sTexD(sampler2D t, vec2 p){
  vec3 a = texture2D(t, p).rgb;
  #ifndef RL_SPLAT_LO
  vec3 b = texture2D(t, mat2(0.8, -0.6, 0.6, 0.8) * p * 0.31 + 0.37).rgb;
  a = mix(a, b, 0.4);
  #endif
  return a;
}
vec2 sTexN(sampler2D t, vec2 p){ return texture2D(t, p).rg * 2.0 - 1.0; }
void rlSplat(inout vec3 col, vec3 nGeo){
  vec2 xz = vWPos.xz;
  float wg = vSplat.x, wm = vSplat.y, wv = vSplat.w;
  float wf = 0.0;
  #ifdef RL_AO
  if (vWPos.y > 0.4) wf = smoothstep(0.05, 0.6, texture2D(uTreeAO, (xz + 700.0) / 1400.0).r) * (1.0 - wv);
  #endif
  float wmud = max(0.0, 1.0 - wg - wm - wv);
  // break up the boundaries with noise, then sharpen
  float n1 = rlFbm(xz * 0.21), n2 = rlFbm(xz * 0.27 + 17.0), n3 = rlFbm(xz * 0.19 - 9.0);
  wg *= 0.35 + n1; wm *= 0.35 + n2; wf *= 0.5 + n3; wv *= 0.4 + n2 * 0.6 + (1.0 - n1) * 0.3; wmud *= 0.5 + n3 * 0.5;
  vec4 w4 = pow(vec4(wg, wm, wf, wv), vec4(3.0)); float w5 = pow(wmud, 3.0);
  float ws = w4.x + w4.y + w4.z + w4.w + w5 + 1e-5; w4 /= ws; w5 /= ws;
  vec3 c = vec3(0.0); vec2 nn = vec2(0.0);
  if (w4.x > 0.01) { vec2 p = xz / 5.0; c += sTexD(tGrassD, p) * vec3(0.6, 0.72, 0.46) * w4.x; nn += sTexN(tGrassN, p) * w4.x; }
  if (w4.y > 0.01) { vec2 p = xz / 4.0; c += sTexD(tMossD, p) * w4.y; nn += sTexN(tMossN, p) * w4.y; }
  if (w4.z > 0.01) { vec2 p = xz / 3.5; c += sTexD(tForD, p) * vec3(0.8, 0.78, 0.72) * w4.z; nn += sTexN(tForN, p) * w4.z; }
  if (w4.w > 0.01) { vec2 p = xz / 2.2; c += sTexD(tGravD, p) * vec3(0.46, 0.44, 0.4) * w4.w; nn += sTexN(tGravN, p) * w4.w * 1.2; }
  if (w5 > 0.01) { vec2 p = xz / 4.5; c += sTexD(tMudD, p) * vec3(0.95, 0.9, 0.8) * w5; }
  float macro = rlFbm(xz * 0.025 + 3.0);
  col = c * (0.8 + macro * 0.4);
  float fade = 1.0 - smoothstep(40.0, 160.0, length(cameraPosition - vWPos));
  rlSplatN = normalize(nGeo + vec3(nn.x, 0.0, -nn.y) * (0.25 + 0.6 * fade));
}`;

// Adds underwater tint, caustics, optional sway/swim/detail to a standard material.
export function patchUnderwater(mat, opts = {}) {
  if (opts.detail) mat.defines = Object.assign(mat.defines || {}, { RL_DETAIL: '' });
  if (opts.ao) mat.defines = Object.assign(mat.defines || {}, { RL_AO: '' });
  if (opts.leaf) mat.defines = Object.assign(mat.defines || {}, { RL_LEAF: '' });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime; sh.uniforms.uTint = U.uTint; sh.uniforms.uAbove = U.uAbove; sh.uniforms.uCaustic = U.uCaustic; sh.uniforms.uCloudSh = U.uCloudSh;
    if (opts.swim) { sh.uniforms.uAmp = opts.swim.amp; sh.uniforms.uFreq = opts.swim.freq; if (opts.swim.gasp) sh.uniforms.uGasp = opts.swim.gasp; }
    if (opts.ao) sh.uniforms.uTreeAO = opts.ao;
    if (opts.splat) Object.assign(sh.uniforms, opts.splat);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWPos;\n' + (opts.swim ? 'uniform float uAmp; uniform float uFreq;\n' + (opts.swim.gasp ? 'uniform float uGasp; attribute vec2 aGasp;\n' : '') : '') + (opts.splat ? 'attribute vec4 splat; varying vec4 vSplat;\n' : ''));
    if (opts.splat) sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat;');
    let disp = '';
    if (opts.sway) {
      const k = opts.sway === 'grass' ? '0.12' : '0.18';
      disp = `
      #ifdef USE_INSTANCING
        vec3 ip = instanceMatrix[3].xyz;
      #else
        vec3 ip = vec3(0.0);
      #endif
      float sy = max(position.y, 0.0);
      transformed.x += sin(uTime*1.1 + ip.x*0.37 + ip.z*0.21 + position.y*0.9) * ${k} * sy * sy;
      transformed.z += cos(uTime*0.8 + ip.x*0.17 - ip.z*0.31 + position.y*0.7) * ${k} * 0.7 * sy * sy;`;
    }
    if (opts.swim) {
      disp = `
      float tail = clamp(0.32 - position.z, 0.0, 1.2);
      float ph = modelMatrix[3].x * 1.7 + modelMatrix[3].z * 1.3;
      transformed.x += sin(uTime * uFreq + ph - position.z * 7.0) * uAmp * tail * tail;` + (opts.swim.gasp ? `
      { float gp = uGasp * pow(0.5 + 0.5 * sin(uTime * 6.0), 1.5); transformed.x *= 1.0 + aGasp.x * 0.2 * gp; transformed.y -= aGasp.y * 0.024 * gp; }` : '');
    }
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>' + disp)
      .replace('#include <project_vertex>', `#include <project_vertex>
      {
        vec4 wp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
        #endif
        vWPos = (modelMatrix * wp).xyz;
      }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec3 uTint; uniform float uAbove; uniform float uCaustic;\nvarying vec3 vWPos;\n' + (opts.ao ? 'uniform sampler2D uTreeAO;\n' : '') + CAUSTIC_GLSL + NOISE_GLSL + CLOUD_GLSL + (opts.splat ? SPLAT_GLSL : '') + '\n');
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n{ float rlCs = rlCloudShade(vWPos, uTime); reflectedLight.directDiffuse *= rlCs; reflectedLight.directSpecular *= rlCs; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      #ifdef RL_SPLAT
        rlSplat(diffuseColor.rgb, normalize((vec4(vNormal, 0.0) * viewMatrix).xyz));
      #endif
      #ifdef RL_DETAIL
        float rlD = rlFbm(vWPos.xz*0.7)*0.55 + rlFbm(vWPos.xz*5.0)*0.45;
        #ifdef RL_SPLAT
        rlD = 0.6 + rlD * 0.3;
        #endif
        diffuseColor.rgb *= 0.72 + rlD*0.55;
        float rlWet = smoothstep(0.45, 0.0, vWPos.y) * smoothstep(-0.5, 0.05, vWPos.y);
        diffuseColor.rgb *= 1.0 - rlWet*0.55;
        if (vWPos.y < -0.4) {
          float alg = smoothstep(0.55, 0.75, rlFbm(vWPos.xz * 0.12 + 4.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.2, 0.08), alg * 0.55 * smoothstep(-0.4, -1.5, vWPos.y));
          #ifndef RL_SPLAT
          float peb = smoothstep(0.8, 0.9, rlN(vWPos.xz * 7.0)) * smoothstep(0.45, 0.7, rlFbm(vWPos.xz * 0.2)) * smoothstep(-0.5, -3.0, vWPos.y) * smoothstep(-9.0, -4.0, vWPos.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.28, 0.24), peb * 0.5);
          #endif
        }
        #if defined(RL_AO) && !defined(RL_SPLAT)
        if (vWPos.y > 0.2) {
          float tao = texture2D(uTreeAO, (vWPos.xz + 700.0) / 1400.0).r;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.1, 0.06) * (0.7 + rlD * 0.6), tao * 0.55);
          diffuseColor.rgb *= 1.0 - tao * 0.4;
        }
        #endif
        #ifndef RL_SPLAT
        if (vWPos.y > 2.5) {
          float dirt = smoothstep(0.5, 0.7, rlFbm(vWPos.xz * 0.05 + 9.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.15, 0.09), dirt * 0.35);
        }
        #endif
      #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      #ifdef RL_LEAF
        vec3 lp = vWPos * 2.6;
        float lf = rlN(lp.xz + lp.y * 1.7) * 0.5 + rlN(lp.zy * 2.3 + 3.1) * 0.3 + rlN(lp.xy * 4.1 - 7.0) * 0.2;
        diffuseColor.rgb *= 0.45 + lf * 1.05;
        float lf2 = rlN(lp.xz * 1.7 - lp.y * 2.1 + 11.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.25, 1.2, 0.8), smoothstep(0.6, 0.9, lf2) * 0.6);
      #endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      #ifdef RL_DETAIL
        roughnessFactor = mix(roughnessFactor, 0.3, smoothstep(0.4, 0.0, vWPos.y) * smoothstep(-0.5, 0.05, vWPos.y));
      #endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      #ifdef RL_LEAF
      { vec3 lp = vWPos * 3.0; float e = 0.06;
        float h0 = rlN(lp.xz + lp.y), hx = rlN(lp.xz + vec2(e, 0.) + lp.y), hy = rlN(lp.xz + lp.y + e);
        vec3 gw = vec3(-(hx - h0) / e, -(hy - h0) / e, -(hx - hy) / e) * 0.35;
        normal = normalize(normal + (viewMatrix * vec4(gw, 0.0)).xyz); }
      #endif
      #ifdef RL_SPLAT
        normal = normalize((viewMatrix * vec4(rlSplatN, 0.0)).xyz);
      #elif defined(RL_DETAIL)
      { vec2 p = vWPos.xz*1.6; float e = 0.04; float h0 = rlFbm(p), hx = rlFbm(p+vec2(e,0.)), hz = rlFbm(p+vec2(0.,e));
        vec3 gw = vec3(-(hx-h0)/e, 0.0, -(hz-h0)/e) * 0.09;
        if (vWPos.y < -0.2) { float rp = sin(vWPos.x * 5.0 + rlN(vWPos.xz * 0.6) * 6.0); gw.x += cos(vWPos.x * 5.0 + rlN(vWPos.xz * 0.6) * 6.0) * 0.12 * smoothstep(-0.2, -1.5, vWPos.y) * smoothstep(-6.0, -2.0, vWPos.y); }
        normal = normalize(normal + (viewMatrix * vec4(gw, 0.0)).xyz); }
      #endif`)
      .replace('#include <fog_fragment>', `
      if (vWPos.y < 0.08) {
        float dd = max(-vWPos.y, 0.0);
        ${opts.caustics === false ? '' : 'gl_FragColor.rgb += rlCaustic(vWPos.xz, uTime*0.55) * uCaustic * exp(-dd*0.16) * (diffuseColor.rgb*1.6 + 0.04) * vec3(0.85,1.0,0.9);'}
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uTint, (1.0 - exp(-dd*0.32)) * uAbove);
      }
      #include <fog_fragment>`);
  };
  mat.customProgramCacheKey = () => (opts.splat ? 'sp' : '') + 'uw' + (opts.sway || '') + (opts.swim ? 'f' : '') + (opts.caustics === false ? 'n' : '') + (opts.detail ? 'd' : '') + (opts.leaf ? 'l' : '') + (opts.ao ? 'a' : '');
  return mat;
}

// ---------- terrain ----------
export const HALF = 700, N = 320, CELL = 2 * HALF / N;
const humps = LAKE.humps;
function shoreR(th) {
  const c = Math.cos(th), s = Math.sin(th);
  let r = LAKE.base; for (const [a, f, ph] of LAKE.harm) r += a * Math.sin(f * th + ph);
  return r + (fbm(c * 1.6 + 5, s * 1.6 + 5, 3, 3) - 0.5) * LAKE.nAmp;
}
// river channels: nearest centre-line point and its half width
function riverNear(x, z) {
  let best = 1e9, bw = 30;
  for (const P of LAKE.paths) for (let i = 0; i < P.length - 1; i++) {
    const [ax, az, aw] = P[i], [bx, bz, bw2] = P[i + 1];
    const vx = bx - ax, vz = bz - az, wx = x - ax, wz = z - az;
    const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / (vx * vx + vz * vz)));
    const d = Math.hypot(wx - vx * t, wz - vz * t), w = aw + (bw2 - aw) * t;
    if (d - w < best) { best = d - w; bw = w; }
  }
  return [best + bw, bw];
}
// s: 0 at the bank, 1 at the deepest middle (inside water); e: metres beyond the bank (on land)
function lakeSE(x, z) {
  if (LAKE.type === 'river') { const [d, w] = riverNear(x, z); return [1 - d / w, d - w]; }
  const xs = x / LAKE.sx, zs = z / LAKE.sz, r = Math.hypot(xs, zs), Rs = shoreR(Math.atan2(zs, xs));
  const k = Math.min(LAKE.sx, LAKE.sz) * 0.5 + Math.max(LAKE.sx, LAKE.sz) * 0.5;
  return [1 - r / Rs, (r - Rs) * k];
}
export function shoreRadius(th) { return shoreR(th); }
function oceanHeight(x, z) {
  const n = fbm(x * 0.01, z * 0.01, 4, 11) - 0.5, fine = fbm(x * 0.06, z * 0.06, 3, 7) - 0.5;
  const d = LAKE.depth === 'reef' ? 16 + 26 * sstep(-250, 600, z) + n * 10 + fine * 2.5 : 45 + 280 * sstep(-380, 120, z) + n * 20 + fine * 4;
  let h = -d;
  for (const H of humps) { const q = Math.hypot(x - H.x, z - H.z) / H.r; h += H.h * Math.exp(-q * q * 2.2) + (q < 1.1 ? (fbm(x * 0.25, z * 0.25, 2, 9) - 0.5) * 3 * (1 - q / 1.1) : 0); }
  return [Math.min(h, -3), -999];
}
function rawHeight(x, z) {
  if (LAKE.type === 'ocean') return oceanHeight(x, z);
  const [s, e] = lakeSE(x, z);
  const n = fbm(x * 0.012, z * 0.012, 4, 11) - 0.5;
  if (s > 0) {
    let d = (2.2 * sstep(0, 0.1, s) + 7.5 * sstep(0.1, 0.3, s) + 8 * sstep(0.35, 0.95, s)) * LAKE.depthK;
    d += n * 4 * sstep(0, 0.15, s) * Math.min(1, LAKE.depthK * 1.5);
    let h = -d;
    for (const H of humps) { const q = Math.hypot(x - H.x, z - H.z) / H.r; h += H.h * Math.exp(-q * q * 2.2) * sstep(0.05, 0.2, s); }
    h += (fbm(x * 0.08, z * 0.08, 2, 7) - 0.5) * 0.7 * sstep(0, 0.1, s);
    h = Math.min(h, 0);
    if (s > 0.03) h = Math.min(h, -0.5);
    return [h, e];
  }
  const hills = fbm(x * 0.006 + 3, z * 0.006 - 2, 5, 5);
  return [e * 0.07 + sstep(0, 160, e) * Math.max(0, hills * 75 - 22) + n * 3 * sstep(0, 25, e) + sstep(0, 30, e) * 1.2, e];
}
export const heights = new Float32Array((N + 1) * (N + 1));
const bankG = new Float32Array((N + 1) * (N + 1));
for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const [h, e] = rawHeight(-HALF + i * CELL, -HALF + j * CELL); heights[j * (N + 1) + i] = h; bankG[j * (N + 1) + i] = e; }
function gridSample(A, x, z) {
  let fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
  fx = Math.min(N - 0.001, Math.max(0, fx)); fz = Math.min(N - 0.001, Math.max(0, fz));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, W = N + 1;
  const a = A[j * W + i], b = A[j * W + i + 1], c = A[(j + 1) * W + i], d = A[(j + 1) * W + i + 1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// metres beyond the bank: negative in the water, positive on land
export function bankDist(x, z) { return gridSample(bankG, x, z); }

export function heightAt(x, z) {
  let fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
  fx = Math.min(N - 0.001, Math.max(0, fx)); fz = Math.min(N - 0.001, Math.max(0, fz));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, W = N + 1;
  const a = heights[j * W + i], b = heights[j * W + i + 1], c = heights[(j + 1) * W + i], d = heights[(j + 1) * W + i + 1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// A start point in the water and an outward direction for angle th (0..2pi covers every bank).
let bankSegs = null;
function bankRay(th) {
  if (LAKE.type !== 'river') { const c = Math.cos(th), sn = Math.sin(th); return [0, 0, c, sn, LAKE.from]; }
  if (!bankSegs) {
    bankSegs = []; let tot = 0;
    for (const P of LAKE.paths) for (const side of [1, -1]) for (let i = 1; i < P.length - 1; i++) { const l = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]); bankSegs.push({ P, i, side, a: tot }); tot += l; }
    bankSegs.tot = tot;
  }
  const u = (((th / 6.283185) % 1) + 1) % 1 * bankSegs.tot;
  let lo = 0, hi = bankSegs.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bankSegs[m].a <= u) lo = m; else hi = m - 1; }
  const { P, i, side } = bankSegs[lo], tx = P[i + 1][0] - P[i - 1][0], tz = P[i + 1][1] - P[i - 1][1], tl = Math.hypot(tx, tz);
  return [P[i][0], P[i][1], -tz / tl * side, tx / tl * side, 0];
}
const shoreCache = new Map();
export function shorePoint(th) {
  const key = Math.round((((th / 6.283185) % 1) + 1) % 1 * 4096);
  let c = shoreCache.get(key);
  if (!c) {
    const [cx, cz, dx, dz, from] = bankRay(key / 4096 * 6.283185);
    let r = from;
    while (r < 900 && heightAt(cx + dx * r, cz + dz * r) < 0) r += 0.5;
    c = { x: cx + dx * r, z: cz + dz * r, r, ix: -dx, iz: -dz };
    shoreCache.set(key, c);
  }
  return c;
}
// a point e metres from the bank (e > 0 on land, e < 0 in the water) for angle th
export function bankXZ(th, e) { const p = shorePoint(th); return [p.x - p.ix * e, p.z - p.iz * e]; }

// ---------- waves (shared with JS for boat bob) ----------
export const waveState = { amp: 0.12 };
const WAVES = [[0.9, 0.42, 0.11, 1.0], [-0.6, 0.8, 0.17, 0.6], [0.3, -0.95, 0.23, 0.45], [-0.85, -0.5, 0.07, 0.8]];
export function waveHeight(x, z, t) {
  let h = 0;
  for (const [dx, dz, k, a] of WAVES) h += Math.sin((dx * x + dz * z) * k + t * Math.sqrt(9.8 * k)) * a;
  return h * waveState.amp * 0.35;
}

const R = rng(LAKE.seed);
const rr = (a, b) => a + (b - a) * R();

export const cover = { weedBeds: [], padBeds: [], logs: [], timber: null, rockAreas: [], docks: [], humps };

function mergeGeos(list) {
  const pos = [], nor = [], uv = [];
  for (const g0 of list) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    if (g.attributes.uv) uv.push(...g.attributes.uv.array); else for (let i = 0; i < g.attributes.position.count; i++) uv.push(0, 0);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return out;
}

export function buildWorld(scene, density = 1) {
  const world = {};
  const treeAO = { value: null };
  const col = new THREE.Color();

  // Terrain mesh
  const tg = new THREE.PlaneGeometry(2 * HALF, 2 * HALF, N, N);
  tg.rotateX(-Math.PI / 2);
  const tp = tg.attributes.position;
  for (let k = 0; k < tp.count; k++) tp.setY(k, heights[k]);
  tg.computeVertexNormals();
  const tn = tg.attributes.normal, cols = new Float32Array(tp.count * 3), spl = new Float32Array(tp.count * 4);
  for (let k = 0; k < tp.count; k++) {
    const x = tp.getX(k), y = tp.getY(k), z = tp.getZ(k), slope = 1 - tn.getY(k);
    const n1 = fbm(x * 0.05, z * 0.05, 3, 21), n2 = vnoise(x * 0.4, z * 0.4, 9);
    let r, g, b;
    if (LAKE.salt) { const t = sstep(-40, -6, y); r = 0.42 + t * 0.2; g = 0.4 + t * 0.18; b = 0.33 + t * 0.12; }
    else if (y < -6) { r = 0.25; g = 0.23; b = 0.16; }
    else if (y < -1.4) { const t = sstep(-6, -1.4, y); r = 0.25 + t * 0.15; g = 0.23 + t * 0.12; b = 0.16 + t * 0.08; }
    else if (y < 0.7) { r = 0.6; g = 0.53; b = 0.38; }
    else if (y < 2.2) { const t = sstep(0.7, 2.2, y); r = 0.6 - t * 0.38; g = 0.53 - t * 0.2; b = 0.38 - t * 0.26; }
    else { r = 0.2; g = 0.3; b = 0.11; if (n1 > 0.55) { r = 0.15; g = 0.21; b = 0.09; } }
    let rock = 0;
    for (const H of humps) { const q = Math.hypot(x - H.x, z - H.z) / H.r; rock = Math.max(rock, 1 - sstep(0.4, 0.9, q)); }
    if (y < 0 && rock > 0) { r += (0.45 - r) * rock; g += (0.43 - g) * rock; b += (0.38 - b) * rock; }
    if (y > 0 && slope > 0.18) { const t = sstep(0.18, 0.35, slope); r += (0.4 - r) * t; g += (0.38 - g) * t; b += (0.34 - b) * t; }
    const v = 0.82 + n1 * 0.25 + n2 * 0.1;
    col.setRGB(r * v, g * v, b * v, THREE.SRGBColorSpace);
    { // photo-texture layer weights: grass, moss/rock, forest floor, gravel (mud is the remainder)
      const beach = sstep(-1.6, -0.6, y) * (1 - sstep(0.9, 1.8, y));
      const land = sstep(0.9, 1.8, y);
      const steep = sstep(0.16, 0.32, slope);
      const n3 = fbm(x * 0.03 + 5, z * 0.03, 3, 44);
      let wg = land * (1 - steep) * sstep(0.3, 0.6, n3 + 0.15), wm = land * Math.max(steep, 1 - sstep(0.3, 0.6, n3 + 0.15)) * 0.8;
      let wf = 0, wv = LAKE.salt ? 0.75 + rock * 0.25 : beach + (y < 0 ? rock : 0) * (1 - beach);
      const sum = wg + wm + wf + wv; if (sum > 1) { wg /= sum; wm /= sum; wv /= sum; }
      spl[k * 4] = wg; spl[k * 4 + 1] = wm; spl[k * 4 + 2] = wf; spl[k * 4 + 3] = wv;
    }
    cols[k * 3] = col.r; cols[k * 3 + 1] = col.g; cols[k * 3 + 2] = col.b;
  }
  tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  tg.setAttribute('splat', new THREE.BufferAttribute(spl, 4));
  const splatU = {};
  for (const k of ['tGrassD', 'tGrassN', 'tMossD', 'tMossN', 'tForD', 'tForN', 'tGravD', 'tGravN', 'tMudD']) splatU[k] = { value: null };
  world.splatU = splatU;
  const tmat = patchUnderwater(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 0.5 }), { detail: true, ao: treeAO, splat: splatU });
  world.treeAO = treeAO;
  const terrain = new THREE.Mesh(tg, tmat); terrain.receiveShadow = true;
  scene.add(terrain);
  world.terrain = terrain;

  // Distant mountain ring
  const mg = new THREE.CylinderGeometry(1500, 1500, 1, 160, 6, true);
  const mp = mg.attributes.position;
  for (let k = 0; k < mp.count; k++) {
    const x = mp.getX(k), z = mp.getZ(k), top = mp.getY(k) > 0;
    const a = Math.atan2(z, x);
    const h = top ? 60 + fbm(Math.cos(a) * 3 + 9, Math.sin(a) * 3, 5, 2) * 260 : -20;
    mp.setY(k, h);
    const rad = top ? 1250 + vnoise(a * 7, 1, 4) * 300 : 900;
    mp.setX(k, Math.cos(a) * rad); mp.setZ(k, Math.sin(a) * rad);
  }
  mg.computeVertexNormals();
  { const mc = new Float32Array(mp.count * 3); for (let k = 0; k < mp.count; k++) { const y = mp.getY(k), t = sstep(180, 320, y) * 0.6, n = vnoise(Math.atan2(mp.getZ(k), mp.getX(k)) * 40, y * 0.02, 6); col.setRGB(0.07 + t * 0.2 + n * 0.03, 0.1 + t * 0.16 + n * 0.04, 0.07 + t * 0.14, THREE.SRGBColorSpace); mc.set([col.r, col.g, col.b], k * 3); } mg.setAttribute('color', new THREE.BufferAttribute(mc, 3)); }
  const mtn = new THREE.Mesh(mg, new THREE.MeshStandardMaterial({ color: 0x9a9a9a, vertexColors: true, roughness: 1, side: THREE.DoubleSide, envMapIntensity: 0.25, fog: false }));
  scene.add(mtn); world.mtn = mtn; mtn.visible = !LAKE.salt;
  const ground = new THREE.Mesh(new THREE.RingGeometry(680, 2200, 64, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1f2f17, roughness: 1 }));
  ground.position.y = 6; scene.add(ground);

  // Depth texture for the water shader
  const W = N + 1, dd = new Uint8Array(W * W * 4);
  for (let k = 0; k < W * W; k++) { const d = Math.max(0, -heights[k]); dd[k * 4] = Math.min(255, d / 25 * 255); dd[k * 4 + 3] = 255; }
  const depthTex = new THREE.DataTexture(dd, W, W, THREE.RGBAFormat);
  depthTex.magFilter = THREE.LinearFilter; depthTex.minFilter = THREE.LinearFilter; depthTex.needsUpdate = true;

  // Sky
  const skyU = {
    uTop: { value: new THREE.Color(0x2f6fb8) }, uHor: { value: new THREE.Color(0xbcd6e6) },
    uSunDir: { value: new THREE.Vector3(0, 0.3, 1).normalize() }, uSunCol: { value: new THREE.Color(1, 0.9, 0.75) },
    uCloud: { value: 0.3 }, uCloudCol: { value: new THREE.Color(1, 1, 1) }, uTime: U.uTime, uNight: { value: 0 },
    uHdrA: { value: null }, uHdrB: { value: null }, uHdrMix: { value: 0 }, uHdrRot: { value: new THREE.Vector2() },
    uHdrScale: { value: new THREE.Vector2(1, 1) }, uHdrOn: { value: 0 }, uHdrMax: { value: 60000 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 uTop, uHor, uSunDir, uSunCol, uCloudCol; uniform float uCloud, uTime;
      uniform float uNight;
      // stars and a rising moon in the twilight; clouds hide both
      vec3 nightSky(vec3 d, float clouds){
        if (uNight <= 0.001 || d.y <= 0.0) return vec3(0.0);
        vec2 st = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 160.0;
        vec2 ci = floor(st), cf = fract(st) - 0.5;
        float h = fract(sin(dot(ci, vec2(12.9898, 78.233))) * 43758.5453);
        float star = step(0.985, h) * smoothstep(0.32, 0.0, length(cf)) * (0.5 + 0.5 * sin(uTime * (2.0 + h * 9.0) + h * 40.0)) * (h - 0.985) * 120.0;
        vec3 md = normalize(vec3(-uSunDir.x, abs(uSunDir.y) * 0.6 + 0.22, -uSunDir.z));
        float mc = dot(d, md);
        float disc = smoothstep(0.99955, 0.99975, mc);
        float mare = 0.82 + 0.18 * fract(sin(dot(floor((d - md) * 2400.0).xy, vec2(7.1, 3.7))) * 917.3);
        vec3 moon = vec3(1.0, 0.97, 0.88) * (disc * 6.0 * mare + pow(max(mc, 0.0), 600.0) * 0.6 + pow(max(mc, 0.0), 40.0) * 0.05);
        return (vec3(star) * smoothstep(0.02, 0.3, d.y) + moon) * uNight * (1.0 - clouds);
      }
      uniform sampler2D uHdrA, uHdrB; uniform float uHdrMix, uHdrOn, uHdrMax; uniform vec2 uHdrRot, uHdrScale;
      vec3 hdrS(sampler2D t, vec3 d, float rot){ float u = fract((atan(d.z, d.x) - rot) / 6.2831853 + 0.5); float v = asin(clamp(d.y, -1., 1.)) / 3.14159265 + 0.5; return texture2D(t, vec2(u, v)).rgb; }
      vec3 hdrSky(vec3 d){ vec3 h = mix(hdrS(uHdrA, d, uHdrRot.x) * uHdrScale.x, hdrS(uHdrB, d, uHdrRot.y) * uHdrScale.y, uHdrMix); return min(h, vec3(uHdrMax)); }
      float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x), mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x), f.y); }
      float fb(vec2 p){ float s=0., a=.5; for(int i=0;i<6;i++){ s+=a*n2(p); p=p*2.03+vec2(1.7,9.2); a*=.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        if (uHdrOn > 0.999) {
          vec3 dh = d; dh.y = max(dh.y, 0.004);
          gl_FragColor = vec4(hdrSky(normalize(dh)) + nightSky(d, uCloud * 0.9), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }
        float y = max(d.y, 0.0);
        vec3 col = mix(uHor, uTop, pow(y, 0.42));
        col = mix(col, uHor * 1.06, exp(-y * 14.0) * 0.55);
        float sd = max(dot(d, uSunDir), 0.0);
        col += uSunCol * (pow(sd, 6.0) * 0.18 + pow(sd, 48.0) * 0.45 + pow(sd, 400.0) * 1.5);
        col += uSunCol * smoothstep(0.99955, 0.9998, sd) * 30.0;
        if (d.y > 0.0) {
          vec2 cp = d.xz / (d.y + 0.09) * 0.9;
          vec2 wind = vec2(uTime * 0.004, uTime * 0.0015);
          vec2 q = vec2(fb(cp * 0.6 + wind), fb(cp * 0.6 + vec2(5.2, 1.3) - wind));
          float c = fb(cp * 1.05 + q * 1.4 + wind * 2.0);
          float cov = smoothstep(1.0 - uCloud * 0.85 - 0.05, 1.0 - uCloud * 0.85 + 0.32, c);
          float c2 = fb((cp + uSunDir.xz * 0.12) * 1.05 + q * 1.4 + wind * 2.0);
          float lit = clamp((c - c2) * 4.0 + 0.55, 0.15, 1.0);
          vec3 cc = mix(uCloudCol * 0.5, uCloudCol * 1.08, lit);
          cc += uSunCol * pow(sd, 5.0) * 0.6 * (1.0 - cov * 0.6);
          cc = mix(cc, uHor, exp(-d.y * 9.0) * 0.75);
          col = mix(col, cc, cov * smoothstep(0.0, 0.05, d.y));
        } else col = mix(uHor, uHor * 0.55, smoothstep(0.0, -0.25, d.y));
        if (uHdrOn > 0.0) { vec3 dh = d; dh.y = max(dh.y, 0.004); col = mix(col, hdrSky(normalize(dh)), uHdrOn); }
        col += nightSky(d, uCloud * 0.9);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sky.frustumCulled = false; sky.renderOrder = -10;
  scene.add(sky);
  world.sky = sky; world.skyU = skyU;

  // Tileable ripple normal map (sum of integer-frequency waves)
  const waterNorm = (() => {
    const S = 256, h = new Float32Array(S * S), Rw = rng(555), waves = [];
    for (let i = 0; i < 48; i++) { const kx = Math.round((Rw() - 0.5) * 2 * (2 + i * 0.45)), kz = Math.round((Rw() - 0.5) * 2 * (2 + i * 0.45)); if (!kx && !kz) continue; waves.push([kx, kz, Rw() * 6.28, 1 / Math.pow(Math.hypot(kx, kz), 1.25)]); }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let v = 0; for (const [kx, kz, ph, a] of waves) v += Math.sin((kx * x + kz * y) / S * 6.2832 + ph) * a; h[y * S + x] = v; }
    const d = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const dx = h[y * S + ((x + 1) % S)] - h[y * S + ((x - 1 + S) % S)], dz = h[((y + 1) % S) * S + x] - h[((y - 1 + S) % S) * S + x];
      const nx = -dx * 2.2, nz = -dz * 2.2, l = Math.hypot(nx, nz, 1), k = (y * S + x) * 4;
      d[k] = (nx / l * 0.5 + 0.5) * 255; d[k + 1] = (nz / l * 0.5 + 0.5) * 255; d[k + 2] = (1 / l) * 255; d[k + 3] = 255;
    }
    const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
    return t;
  })();

  // Water
  const waterU = {
    uNorm: { value: waterNorm },
    uTime: U.uTime, uAmp: { value: 0.12 }, uDepth: { value: depthTex },
    uSunDir: skyU.uSunDir, uSunCol: skyU.uSunCol, uTop: skyU.uTop, uHor: skyU.uHor,
    uDeep: { value: new THREE.Color(0x0b3a3a) }, uShallow: { value: new THREE.Color(0x3f7a5e) },
    uFogCol: { value: new THREE.Color() }, uFogNear: { value: 200 }, uFogFar: { value: 1400 },
    uUnderCol: { value: new THREE.Color(0x0e4a44) }, uUnderDen: { value: 0.07 }, uUnder: { value: 0 },
    uHdrA: skyU.uHdrA, uHdrB: skyU.uHdrB, uHdrMix: skyU.uHdrMix, uHdrRot: skyU.uHdrRot, uHdrScale: skyU.uHdrScale, uHdrOn: skyU.uHdrOn, uHdrMax: skyU.uHdrMax,
    uCloudSh: U.uCloudSh, uRain: { value: 0 }, uRefl: { value: null }, uReflMat: { value: new THREE.Matrix4() }, uUseRefl: { value: 0 }, uFogDen: { value: 0.0011 },
  };
  const wg = new THREE.PlaneGeometry(2 * HALF, 2 * HALF, 280, 280);
  wg.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(wg, new THREE.ShaderMaterial({
    uniforms: waterU, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    vertexShader: `
      uniform float uTime, uAmp; varying vec3 vW; varying vec3 vN;
      void main(){
        vec3 p = position; float h = 0.0; vec2 g = vec2(0.0);
        ${WAVES.map(([dx, dz, k, a]) => `{ vec2 D = vec2(${dx.toFixed(3)}, ${dz.toFixed(3)}); float k=${k.toFixed(3)}; float ph = dot(D, p.xz)*k + uTime*sqrt(9.8*k); h += sin(ph)*${a.toFixed(3)}; g += D*k*cos(ph)*${a.toFixed(3)}; }`).join('\n')}
        p.y += h * uAmp * 0.35; g *= uAmp * 0.35;
        vN = normalize(vec3(-g.x, 1.0, -g.y));
        vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float uTime, uAmp, uFogNear, uFogFar, uUnderDen, uUnder; uniform sampler2D uDepth;
      uniform vec3 uSunDir, uSunCol, uTop, uHor, uDeep, uShallow, uFogCol, uUnderCol;
      ${CLOUD_GLSL}
      varying vec3 vW; varying vec3 vN;
      float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h1(i),h1(i+vec2(1,0)),f.x), mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x), f.y); }
      uniform sampler2D uRefl, uNorm; uniform mat4 uReflMat; uniform float uUseRefl, uFogDen, uRain;
      uniform sampler2D uHdrA, uHdrB; uniform float uHdrMix, uHdrOn, uHdrMax; uniform vec2 uHdrRot, uHdrScale;
      vec3 hdrS(sampler2D t, vec3 d, float rot){ float u = fract((atan(d.z, d.x) - rot) / 6.2831853 + 0.5); float v = asin(clamp(d.y, -1., 1.)) / 3.14159265 + 0.5; return texture2D(t, vec2(u, v)).rgb; }
      vec3 hdrSky(vec3 d){ vec3 h = mix(hdrS(uHdrA, d, uHdrRot.x) * uHdrScale.x, hdrS(uHdrB, d, uHdrRot.y) * uHdrScale.y, uHdrMix); return min(h, vec3(uHdrMax)); }
      vec2 nmap(vec2 p){ vec3 n = texture2D(uNorm, p).xyz * 2.0 - 1.0; return n.xy / max(n.z, 0.2); }
      vec2 rainN(vec2 p){
        vec2 g = vec2(0.0);
        for (int k = 0; k < 3; k++) {
          vec2 q = p * (1.3 + float(k) * 0.7) + float(k) * 7.31;
          vec2 id = floor(q), f = fract(q) - 0.5;
          float h = h1(id + float(k) * 3.1);
          vec2 d = f - (vec2(h, fract(h * 13.7)) - 0.5) * 0.5;
          float t = fract(uTime * (0.8 + h * 0.4) + h * 7.0), L = length(d), r = t * 0.42;
          float w = exp(-pow((L - r) * 26.0, 2.0)) * (1.0 - t) * step(0.001, L);
          g += d / max(L, 0.001) * w;
        }
        return g;
      }
      float rip(vec2 p){ return n2(p + vec2(uTime*0.6, uTime*0.25)) * 0.5 + n2(p*2.1 - vec2(uTime*0.4, -uTime*0.7)) * 0.3 + n2(p*4.7 + uTime*0.9)*0.2; }
      vec2 ripG(vec2 p, float e){ float r0 = rip(p); return vec2(rip(p + vec2(e,0.)) - r0, rip(p + vec2(0.,e)) - r0) / e; }
      void main(){
        vec3 V = normalize(cameraPosition - vW);
        float dist = length(cameraPosition - vW);
        float s = 0.35 + uAmp * 2.5;
        float fadeFine = 1.0 - smoothstep(15.0, 90.0, dist);
        vec2 g1 = nmap(vW.xz * 0.07 + vec2(uTime * 0.011, uTime * 0.006)) + nmap(vW.xz * 0.11 - vec2(uTime * 0.008, -uTime * 0.012));
        vec2 g2 = nmap(vW.xz * 0.43 + vec2(-uTime * 0.03, uTime * 0.02)) + nmap(vW.xz * 0.61 + vec2(uTime * 0.025, uTime * 0.03));
        vec2 g3 = ripG(vW.xz * 0.18 - 9.0, 0.1) * 1.4;
        // wind gusts: drifting patches where the ripples are stronger (cat's paws) and calmer slicks between them
        float gust = smoothstep(0.25, 0.75, n2(vW.xz * 0.012 + vec2(uTime * 0.018, uTime * 0.007)) * 0.7 + n2(vW.xz * 0.031 - uTime * 0.01) * 0.3);
        float rough = mix(0.55, 1.45, gust);
        vec2 g = (g1 * 0.11 + g2 * 0.075 * (0.3 + 0.7 * fadeFine)) * rough + g3 * 0.05;
        if (uRain > 0.0) g += rainN(vW.xz) * 0.5 * uRain * fadeFine;
        vec3 N = normalize(vN + vec3(-g.x, 0.0, -g.y) * s);
        N = normalize(mix(N, vec3(0,1,0), smoothstep(80.0, 600.0, dist)*0.75));
        float depth = texture2D(uDepth, (vW.xz + ${HALF.toFixed(1)}) / ${(2 * HALF).toFixed(1)}).r * 25.0;
        if (gl_FrontFacing) {
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
          vec3 R = reflect(-V, N); R.y = abs(R.y);
          vec3 sky = mix(uHor, uTop, pow(R.y, 0.5));
          vec3 shoreRefl = mix(vec3(0.03,0.06,0.03), uHor*0.6, 0.25);
          if (uHdrOn > 0.0) sky = mix(sky, hdrSky(normalize(vec3(R.x, max(R.y, 0.004), R.z))), uHdrOn);
          sky = mix(shoreRefl, sky, smoothstep(0.0, 0.13, R.y));
          if (uUseRefl > 0.5) {
            vec4 rp = uReflMat * vec4(vW, 1.0);
            vec2 ruv = rp.xy / rp.w + N.xz * 0.045 * (1.0 - smoothstep(40.0, 400.0, dist) * 0.7);
            sky = texture2D(uRefl, clamp(ruv, 0.001, 0.999)).rgb;
          }
          float sdot = max(dot(R, uSunDir), 0.0);
          float spec = pow(sdot, 900.0) * 14.0 + pow(sdot, 120.0) * 1.2 + pow(sdot, 18.0) * 0.08;
          // sun glitter: tiny facets from the fine ripples catch the sun in sparkling specks along the sun's path
          { vec3 Ng = normalize(vec3(0.0, 1.0, 0.0) + vec3(-g2.x, 0.0, -g2.y) * 0.35 * rough);
            vec3 Rg = reflect(-V, Ng); float gl = pow(max(dot(Rg, uSunDir), 0.0), 2600.0);
            spec += gl * 24.0 * smoothstep(0.02, 0.2, uSunDir.y) * (1.0 - smoothstep(60.0, 400.0, dist)); }
          vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 6.0, depth));
          body *= 0.85 + 0.15 * max(dot(N, uSunDir), 0.0);
          // light glowing through the thin tops of ripples when looking toward a low sun
          float sss = pow(max(dot(-V, normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + vec3(0.0, -0.25, 0.0))), 0.0), 4.0) * clamp(length(g) * 3.0, 0.0, 1.0);
          body += uSunCol * mix(uShallow, vec3(0.2, 0.42, 0.3), 0.5) * sss * 0.9 * (1.0 - smoothstep(0.25, 0.7, uSunDir.y)) * fadeFine;
          float cs = rlCloudShade(vW, uTime); spec *= cs * cs; body *= 0.8 + 0.2 * cs;
          vec3 col = mix(body, sky, fres) + uSunCol * spec;
          float edge = 1.0 - smoothstep(0.0, 0.18, depth);
          float foam = edge * smoothstep(0.55, 0.8, n2(vW.xz * 7.0 + uTime * 0.4) * 0.6 + n2(vW.xz * 2.3 - uTime * 0.2) * 0.4) * fadeFine;
          // small waves lapping in bands along the bank
          float lap = smoothstep(0.82, 1.0, sin(depth * 38.0 - uTime * 1.7 + n2(vW.xz * 0.9) * 6.0) * 0.5 + 0.5) * (1.0 - smoothstep(0.02, 0.14, depth)) * smoothstep(0.0, 0.01, depth);
          foam = max(foam, lap * 0.9 * fadeFine);
          col = mix(col, vec3(0.8) * (0.4 + 0.6 * max(uSunDir.y, 0.0)), foam * 0.3);
          float a = mix(0.38, 0.93, smoothstep(0.25, 5.0, depth));
          a = clamp(max(a, fres + 0.12) + foam*0.3 + spec * 0.2, 0.0, 1.0);
          float f = 1.0 - exp(-pow(dist * uFogDen, 2.0));
          col = mix(col, uFogCol, f);
          gl_FragColor = vec4(col, mix(a, 1.0, f));
        } else {
          vec3 Nd = -N; vec3 I = -V;
          float c = dot(I, -Nd);
          float win = smoothstep(0.62, 0.72, c);
          vec3 sky = mix(uHor, uTop, 0.4) * 1.1 + uSunCol * pow(max(dot(refract(I, Nd, 1.33), uSunDir), 0.0), 60.0) * 2.0;
          vec3 col = mix(uUnderCol * 0.9, sky, win);
          float f = 1.0 - exp(-dist * uUnderDen);
          col = mix(col, uUnderCol, f);
          gl_FragColor = vec4(col, 1.0);
        }
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  water.renderOrder = 5;
  scene.add(water);
  world.water = water; world.waterU = waterU;
  if (LAKE.salt) { // open ocean: carry the water out to the horizon around the playable square
    const F = 9000, h = HALF, q = [[-F, -F, F, -h], [-F, h, F, F], [-F, -h, -h, h], [h, -h, F, h]], P = [];
    for (const [x0, z0, x1, z1] of q) P.push(x0, 0, z0, x0, 0, z1, x1, 0, z0, x1, 0, z0, x0, 0, z1, x1, 0, z1);
    const og = new THREE.BufferGeometry(); og.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); og.computeVertexNormals();
    const outer = new THREE.Mesh(og, water.material); outer.frustumCulled = false; outer.renderOrder = water.renderOrder;
    scene.add(outer); world.waterOuter = outer;
  }

  // ---------- cover ----------
  // Weed beds
  let tries = 0;
  const [EX, EZ] = LAKE.ext, WR = LAKE.weedR || [9, 24], PR = LAKE.padR || [7, 14];
  while (cover.weedBeds.length < LAKE.weeds && tries++ < 6000) {
    const x = rr(-EX, EX), z = rr(-EZ, EZ), d = -heightAt(x, z);
    if (d > 1.2 && d < 4.5) cover.weedBeds.push({ x, z, r: rr(WR[0], WR[1]) });
  }
  // Aquatic plants: three kinds, one per bed. Eelgrass grows as long ribbons; coontail and milfoil as bushy stems
  // drawn on see-through cards. (Visual-only choices use their own random stream so the lake layout never changes.)
  const Rv = rng(LAKE.seed + 4242);
  const plantCard = (kind) => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d'); const Rc = rng(kind === 'coon' ? 11 : 23);
    g.clearRect(0, 0, 128, 256);
    for (let st = 0; st < 3; st++) {
      const x0 = 64 + (st - 1) * 26 + (Rc() - 0.5) * 10, bend = (Rc() - 0.5) * 40;
      const X = (t) => x0 + bend * t * t + Math.sin(t * 6 + st) * 4;
      g.strokeStyle = 'rgba(70,90,40,1)'; g.lineWidth = 2.2; g.beginPath(); for (let t = 0; t <= 1; t += 0.05) g.lineTo(X(t), 256 - t * 248); g.stroke();
      for (let y = 250; y > 6; y -= kind === 'coon' ? 7 : 9) {
        const t = 1 - y / 256, cx = X(t), L = (kind === 'coon' ? 10 + t * 16 : 12 + t * 10) * (0.8 + Rc() * 0.4);
        for (let k = 0; k < (kind === 'coon' ? 7 : 4); k++) {
          const a = (k / (kind === 'coon' ? 7 : 4)) * Math.PI * 2 + y * 0.3, dx = Math.cos(a) * L, dy = Math.sin(a) * L * 0.35 - L * 0.35;
          const l = 22 + Rc() * 18; g.strokeStyle = `hsla(${78 + Rc() * 30},${40 + Rc() * 25}%,${l}%,1)`; g.lineWidth = kind === 'coon' ? 1.4 : 1;
          g.beginPath(); g.moveTo(cx, y); g.quadraticCurveTo(cx + dx * 0.5, y + dy * 0.2, cx + dx, y + dy); g.stroke();
          if (kind === 'mil') for (let f = 0.25; f < 1; f += 0.18) { const px = cx + dx * f, py = y + dy * f; g.beginPath(); g.moveTo(px, py); g.lineTo(px - dy * 0.2, py - 3); g.moveTo(px, py); g.lineTo(px + dy * 0.2, py - 3); g.stroke(); }
        }
      }
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  };
  const cardGeo = (() => { const gs = []; for (let b = 0; b < 3; b++) { const g = new THREE.PlaneGeometry(0.55, 1, 1, 6); g.translate(0, 0.5, 0); g.rotateY(b * Math.PI / 3 + 0.2); gs.push(g); } return mergeGeos(gs); })();
  const ribbonGeo = (() => { // eelgrass: ribbons that lean out and twist as they rise
    const P = [], N = [], C = [], idx = []; let v = 0;
    for (let k = 0; k < 11; k++) {
      const a = Rv() * 6.28, lean = 0.08 + Rv() * 0.22, tw = (Rv() - 0.5) * 3, hh = 0.65 + Rv() * 0.35, ox = Math.cos(a) * Rv() * 0.12, oz = Math.sin(a) * Rv() * 0.12, w = 0.016;
      for (let s = 0; s <= 8; s++) {
        const t = s / 8, cx = ox + Math.cos(a) * lean * t * t, cz = oz + Math.sin(a) * lean * t * t, ang = a + tw * t, ww = w * (1 - t * 0.6);
        for (const sd of [-1, 1]) { P.push(cx + Math.cos(ang + 1.57) * ww * sd, t * hh, cz + Math.sin(ang + 1.57) * ww * sd); N.push(Math.cos(ang), 0.2, Math.sin(ang)); const l = 0.45 + t * 0.55; C.push(l * 0.85, l, l * 0.6); }
        if (s) { const b0 = v + (s - 1) * 2; idx.push(b0, b0 + 1, b0 + 2, b0 + 1, b0 + 3, b0 + 2); }
      }
      v += 18;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(idx); return g;
  })();
  const KINDS = ['eel', 'coon', 'mil'];
  const kindMats = {
    eel: patchUnderwater(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), { sway: true }),
    coon: patchUnderwater(new THREE.MeshStandardMaterial({ map: plantCard('coon'), alphaTest: 0.4, roughness: 0.75, side: THREE.DoubleSide }), { sway: true }),
    mil: patchUnderwater(new THREE.MeshStandardMaterial({ map: plantCard('mil'), alphaTest: 0.4, roughness: 0.75, side: THREE.DoubleSide }), { sway: true }),
  };
  const weedList = [];
  for (const bed of cover.weedBeds) {
    const n = Math.min(500, Math.floor(bed.r * bed.r * 1.1)), kind = KINDS[Math.floor(Rv() * 3)];
    for (let i = 0; i < n && weedList.length < 9000; i++) {
      const a = R() * Math.PI * 2, rad = Math.sqrt(R()) * bed.r, x = bed.x + Math.cos(a) * rad, z = bed.z + Math.sin(a) * rad;
      const by = heightAt(x, z), d = -by;
      if (d < 0.4 || d > 6.5) continue;
      const h = Math.min(Math.max(0.3, d * (0.45 + R() * 0.5)), d - 0.15);
      weedList.push([x, by, z, h, Rv() < 0.82 ? kind : KINDS[Math.floor(Rv() * 3)]]);
    }
  }
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), e3 = new THREE.Euler();
  const plantSets = { eel: [], coon: [], mil: [] };
  weedList.forEach(([x, y, z, h, kind]) => {
    q4.setFromEuler(e3.set(0, R() * 6.28, 0)); s3.set(1 + R(), h, 1 + R());
    m4.compose(v3.set(x, y, z), q4, s3);
    col.setHSL(0.15 + R() * 0.08, 0.3 + R() * 0.15, 0.07 + R() * 0.07);
    const c2 = col.clone(); c2.setHSL(0.2 + (c2.getHSL({}).h - 0.15) * 0.8, 0.35, 0.32 + (c2.getHSL({}).l - 0.07) * 2);
    plantSets[kind].push([m4.clone(), c2]);
  });
  world.plants = [];
  for (const k of KINDS) {
    const L = plantSets[k]; if (!L.length) continue;
    const im = new THREE.InstancedMesh(k === 'eel' ? ribbonGeo : cardGeo, kindMats[k], L.length);
    L.forEach(([M, C], i) => { im.setMatrixAt(i, M); im.setColorAt(i, C); });
    im.userData = { maxDist: 170, noRefl: true };
    scene.add(im); world.plants.push(im);
  }

  // Lily pads
  tries = 0;
  while (cover.padBeds.length < LAKE.pads && tries++ < 3000) {
    const th = R() * Math.PI * 2, sp = shorePoint(th);
    const t = rr(4, 14), x = sp.x + sp.ix * t, z = sp.z + sp.iz * t, d = -heightAt(x, z);
    if (d > 0.3 && d < 1.8) cover.padBeds.push({ x, z, r: rr(PR[0], PR[1]) });
  }
  // lily pads: dished leaves with radial veins, stems running down to the bottom, and a few flowers
  const padGeo = new THREE.CircleGeometry(1, 26, 0.3, Math.PI * 2 - 0.3); padGeo.rotateX(-Math.PI / 2);
  { const p = padGeo.attributes.position; for (let k = 0; k < p.count; k++) { const r = Math.hypot(p.getX(k), p.getZ(k)); p.setY(k, Math.pow(r, 4) * 0.035); } padGeo.computeVertexNormals(); }
  const padTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
    const gr = g.createRadialGradient(128, 128, 10, 128, 128, 128); gr.addColorStop(0, '#6a8a3a'); gr.addColorStop(0.75, '#4a6e2a'); gr.addColorStop(0.95, '#3a5420'); gr.addColorStop(1, '#6a3a2a');
    g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(150,180,90,.45)'; g.lineWidth = 1.6;
    for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; g.beginPath(); g.moveTo(128, 128); g.quadraticCurveTo(128 + Math.cos(a + 0.1) * 60, 128 + Math.sin(a + 0.1) * 60, 128 + Math.cos(a) * 126, 128 + Math.sin(a) * 126); g.stroke(); }
    const Rp = rng(5); for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(${Rp() < 0.5 ? '120,90,40' : '30,40,15'},${0.08 + Rp() * 0.12})`; g.beginPath(); g.arc(Rp() * 256, Rp() * 256, 3 + Rp() * 10, 0, 7); g.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  })();
  const padMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: padTex, roughness: 0.38, side: THREE.DoubleSide, envMapIntensity: 0.8 });
  const padList = [];
  for (const b of cover.padBeds) for (let i = 0; i < 110; i++) {
    const a = R() * 6.28, rad = Math.sqrt(R()) * b.r, x = b.x + Math.cos(a) * rad, z = b.z + Math.sin(a) * rad;
    const d = -heightAt(x, z); if (d < 0.2 || d > 2.4) continue; padList.push([x, z]);
  }
  const pads = new THREE.InstancedMesh(padGeo, padMat, padList.length);
  const stemList = [], flowerList = [];
  padList.forEach(([x, z], i) => {
    const s = rr(0.18, 0.42); q4.setFromEuler(e3.set(0, R() * 6.28, 0));
    m4.compose(v3.set(x, 0.03, z), q4, s3.set(s, 1, s)); pads.setMatrixAt(i, m4);
    col.setHSL(0.24 + R() * 0.06, 0.5, 0.22 + R() * 0.1); const pc = col.clone(); pc.setHSL(0.23 + (Rv() - 0.5) * 0.05, 0.35, 0.55 + Rv() * 0.25); pads.setColorAt(i, pc);
    if (Rv() < 0.75) stemList.push([x, z]);
    if (Rv() < 0.07) flowerList.push([x + (Rv() - 0.5) * s, z + (Rv() - 0.5) * s, Rv() < 0.7]);
  });
  scene.add(pads); world.pads = pads;
  if (stemList.length) { // stems: a slight S-curve from the bottom up to the pad
    const sg = new THREE.CylinderGeometry(0.006, 0.008, 1, 5, 6, true); sg.translate(0, -0.5, 0);
    { const p = sg.attributes.position; for (let k = 0; k < p.count; k++) { const y = p.getY(k); p.setX(k, p.getX(k) + Math.sin(-y * 3.1) * 0.08); } sg.computeVertexNormals(); }
    const stems = new THREE.InstancedMesh(sg, patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x5a6a2a, roughness: 0.7 }), { sway: 'grass' }), stemList.length);
    stemList.forEach(([x, z], i) => { const d = Math.max(0.2, -heightAt(x, z)) + 0.02; q4.setFromEuler(e3.set(0, Rv() * 6.28, 0)); m4.compose(v3.set(x, 0.02, z), q4, s3.set(1, d, 1)); stems.setMatrixAt(i, m4); });
    stems.userData = { maxDist: 90, noRefl: true }; scene.add(stems);
  }
  if (flowerList.length) { // water lilies: two rings of petals around a yellow centre
    const P = [], C = [];
    const petal = (a, tilt, len, wid, col3) => { const g = new THREE.SphereGeometry(1, 8, 6); g.scale(wid, 0.18 * wid, len); g.translate(0, 0, len * 0.9); g.rotateX(-tilt); g.rotateY(a); const gi = g.toNonIndexed(), p = gi.attributes.position; for (let k = 0; k < p.count; k++) { P.push(p.getX(k), p.getY(k), p.getZ(k)); C.push(...col3); } };
    for (let i = 0; i < 9; i++) petal(i / 9 * 6.283, 0.25, 0.5, 0.16, [1, 1, 1]);
    for (let i = 0; i < 8; i++) petal(i / 8 * 6.283 + 0.35, 0.75, 0.38, 0.13, [1, 0.97, 0.95]);
    { const g = new THREE.SphereGeometry(0.12, 10, 6).toNonIndexed(), p = g.attributes.position; for (let k = 0; k < p.count; k++) { P.push(p.getX(k), p.getY(k) + 0.06, p.getZ(k)); C.push(1, 0.78, 0.15); } }
    const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); fg.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); fg.computeVertexNormals();
    const fl = new THREE.InstancedMesh(fg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, emissive: 0x181818 }), flowerList.length);
    flowerList.forEach(([x, z, white], i) => { const sc = 0.09 + Rv() * 0.05; q4.setFromEuler(e3.set(0, Rv() * 6.28, 0)); m4.compose(v3.set(x, 0.04, z), q4, s3.set(sc, sc, sc)); fl.setMatrixAt(i, m4); fl.setColorAt(i, col.set(white ? 0xffffff : 0xffb0c8)); });
    fl.userData = { maxDist: 220 }; scene.add(fl);
  }

  // Laydown logs
  const bark = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x6a5440, roughness: 1 }), { leaf: true });
  const logGeo = (() => {
    const t = new THREE.CylinderGeometry(0.22, 0.32, 1, 8); t.rotateX(Math.PI / 2);
    const gs = [t];
    for (let b = 0; b < 4; b++) {
      const br = new THREE.CylinderGeometry(0.03, 0.08, 0.35, 5);
      br.translate(0, 0.17, 0); br.rotateZ((b % 2 ? 1 : -1) * (0.6 + b * 0.2)); br.rotateX(0.4); br.translate(0, 0.12, -0.3 + b * 0.18);
      gs.push(br);
    }
    return mergeGeos(gs);
  })();
  const logList = [];
  tries = 0;
  while (logList.length < LAKE.logs && tries++ < 4000) {
    const th = R() * 6.28, sp = shorePoint(th), inn = rr(-1, 3);
    const len = rr(6, 13);
    const x0 = sp.x + sp.ix * inn, z0 = sp.z + sp.iz * inn;
    const ang = Math.atan2(sp.iz, sp.ix) + rr(-0.6, 0.6);
    const x1 = x0 + Math.cos(ang) * len, z1 = z0 + Math.sin(ang) * len;
    const y0 = Math.max(heightAt(x0, z0), -0.1) + 0.2, y1 = heightAt(x1, z1) + 0.25;
    if (y1 > -0.3 || y1 < -5) continue;
    logList.push({ x0, z0, y0, x1, z1, y1, len });
  }
  const logs = new THREE.InstancedMesh(logGeo, bark, logList.length);
  logList.forEach((L, i) => {
    const a = new THREE.Vector3(L.x0, L.y0, L.z0), b = new THREE.Vector3(L.x1, L.y1, L.z1);
    const dir = b.clone().sub(a); const len = dir.length(); dir.normalize();
    q4.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    m4.compose(a.clone().add(b).multiplyScalar(0.5), q4, s3.set(1 + R() * 0.5, 1 + R() * 0.5, len)); logs.setMatrixAt(i, m4);
    cover.logs.push(L);
  });
  scene.add(logs); world.logs = logs; world.logList = logList;

  // Flooded timber cove
  {
    cover.timbers = [];
    const list = [];
    for (const [th, inset, rad0] of LAKE.timber) {
      const sp = shorePoint(th);
      const cx = sp.x + sp.ix * inset, cz = sp.z + sp.iz * inset;
      cover.timbers.push({ x: cx, z: cz, r: rad0 });
      const want = list.length + Math.round(140 * (rad0 / 38) ** 2) + 10;
      for (let i = 0; i < 600 && list.length < want; i++) {
        const a = R() * 6.28, rad = Math.sqrt(R()) * rad0, x = cx + Math.cos(a) * rad, z = cz + Math.sin(a) * rad;
        const by = heightAt(x, z); if (by > -0.8 || by < -8) continue;
        const tall = R() < 0.28; const top = tall ? rr(1.5, 6) : rr(by * 0.6, -0.3);
        list.push([x, by, z, top - by, rr(0.15, 0.35)]);
      }
    }
    cover.timber = cover.timbers[0] || null;
    // stump fields: old cut-over flats, stumps just under the surface
    cover.stumpFields = [];
    let tr = 0;
    while (cover.stumpFields.length < LAKE.stumps && tr++ < 2000) {
      const x = rr(-EX, EX), z = rr(-EZ, EZ), d = -heightAt(x, z); if (d < 1.5 || d > 4) continue;
      const r0 = rr(10, 18); cover.stumpFields.push({ x, z, r: r0 });
      for (let i = 0; i < 80; i++) {
        const a = R() * 6.28, rad = Math.sqrt(R()) * r0, sx = x + Math.cos(a) * rad, sz = z + Math.sin(a) * rad;
        const by = heightAt(sx, sz); if (by > -0.8 || by < -6) continue;
        list.push([sx, by, sz, Math.min(-by - 0.35, rr(0.6, 1.8)), rr(0.2, 0.4)]);
      }
    }
    const sg = new THREE.CylinderGeometry(0.7, 1, 1, 7); sg.translate(0, 0.5, 0);
    const snag = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x8a8070, roughness: 1 }), { leaf: true });
    const st = new THREE.InstancedMesh(sg, snag, list.length);
    list.forEach(([x, y, z, h, r], i) => { q4.setFromEuler(e3.set(rr(-0.08, 0.08), 0, rr(-0.08, 0.08))); m4.compose(v3.set(x, y, z), q4, s3.set(r, h, r)); st.setMatrixAt(i, m4); });
    scene.add(st); world.snags = st; world.snagList = list;
  }

  // Brush piles: sunken trees and cut brush dropped in deeper water
  {
    cover.brush = [];
    let tr = 0;
    while (cover.brush.length < LAKE.brush && tr++ < 4000) {
      const x = rr(-EX, EX), z = rr(-EZ, EZ), d = -heightAt(x, z); if (d < 2.5 || d > 9) continue;
      if (cover.brush.some((b) => Math.hypot(b.x - x, b.z - z) < 25)) continue;
      cover.brush.push({ x, z });
    }
    // a sunken tree top: crooked limbs that fork twice, bark-coloured with a little algae toward the tips
    const Rb = rng(LAKE.seed + 5), gs = [];
    const limb = (from, dir, len, r0, depth) => {
      const pts = [from.clone()]; const d = dir.clone();
      for (let k = 1; k <= 4; k++) { d.x += (Rb() - 0.5) * 0.5; d.z += (Rb() - 0.5) * 0.5; d.y += (Rb() - 0.45) * 0.3; d.normalize(); pts.push(pts[k - 1].clone().addScaledVector(d, len / 4)); }
      const tg = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 6, r0, 5);
      const p = tg.attributes.position, uv = tg.attributes.uv, c = new Float32Array(p.count * 3);
      for (let k = 0; k < p.count; k++) { const t = uv.getX(k), cc = pts[0].clone().lerp(pts[4], t); const q = new THREE.Vector3(p.getX(k), p.getY(k), p.getZ(k)).sub(cc).multiplyScalar(1 - t * 0.75).add(cc); p.setXYZ(k, q.x, q.y, q.z); const al = t * 0.5 * (depth + 1) / 3; c[k * 3] = 0.42 - al * 0.15; c[k * 3 + 1] = 0.36 + al * 0.08; c[k * 3 + 2] = 0.28 - al * 0.1; }
      tg.setAttribute('color', new THREE.BufferAttribute(c, 3)); tg.deleteAttribute('uv'); gs.push(tg.toNonIndexed());
      if (depth > 0) for (let k = 0; k < 2 + (Rb() < 0.5 ? 1 : 0); k++) { const at = 1 + Math.floor(Rb() * 3); const nd = d.clone().add(new THREE.Vector3((Rb() - 0.5) * 1.6, Rb() * 0.6, (Rb() - 0.5) * 1.6)).normalize(); limb(pts[at], nd, len * (0.45 + Rb() * 0.25), r0 * 0.55, depth - 1); }
    };
    for (let i = 0; i < 9; i++) { const a = Rb() * 6.28, base = new THREE.Vector3((Rb() - 0.5) * 1.2, 0, (Rb() - 0.5) * 1.2); limb(base, new THREE.Vector3(Math.cos(a) * 0.7, 0.6 + Rb() * 0.5, Math.sin(a) * 0.7), 1.6 + Rb() * 1.8, 0.05 + Rb() * 0.03, 2); }
    const bg = (() => { const g = new THREE.BufferGeometry(); const list = gs; const n = list.reduce((a, g2) => a + g2.attributes.position.count, 0); const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0; for (const g2 of list) { P.set(g2.attributes.position.array, o * 3); Nn.set(g2.attributes.normal.array, o * 3); C.set(g2.attributes.color.array, o * 3); o += g2.attributes.position.count; } g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(Nn, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3)); g.computeVertexNormals(); return g; })();
    const bm = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1 }), { leaf: true });
    const per = 3, bi = new THREE.InstancedMesh(bg, bm, cover.brush.length * per);
    let n = 0;
    for (const B of cover.brush) for (let k = 0; k < per; k++) {
      const x = B.x + rr(-2.5, 2.5), z = B.z + rr(-2.5, 2.5), y = heightAt(x, z) - 0.1, sc = rr(0.8, 1.4);
      q4.setFromEuler(e3.set(rr(-0.3, 0.3), R() * 6.28, rr(-0.3, 0.3))); m4.compose(v3.set(x, y, z), q4, s3.set(sc, Math.min(sc, (-y - 0.4) / 3.2), sc)); bi.setMatrixAt(n++, m4);
    }
    bi.userData = { maxDist: 70, noRefl: true };
    scene.add(bi); world.brush = bi;
  }

  // Rocks
  const rockGeo = (() => { const g = new THREE.IcosahedronGeometry(1, 5); g.deleteAttribute('normal'); g.deleteAttribute('uv'); return mergeVertices(g); })();
  {
    const p = rockGeo.attributes.position, rc = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const n = vnoise(x * 1.8 + 3, z * 1.8 + y * 1.3, 3) * 0.5 + vnoise(x * 4 + 1, z * 4 - y * 3, 8) * 0.18 + vnoise(x * 9, y * 9 + z * 5, 2) * 0.025;
      const sc = 0.72 + n;
      p.setXYZ(k, x * sc, Math.max(-0.35, y * sc * 0.72), z * sc);
    }
    rockGeo.computeVertexNormals();
    const nn = rockGeo.attributes.normal;
    for (let k = 0; k < p.count; k++) { const m = sstep(0.55, 0.85, nn.getY(k)); col.setRGB(1 - m * 0.45, 1 - m * 0.2, 1 - m * 0.55); rc[k * 3] = col.r; rc[k * 3 + 1] = col.g; rc[k * 3 + 2] = col.b; }
    rockGeo.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  }
  const rockMat = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85 }));
  const rockList = [];
  for (const H of humps) for (let i = 0; i < 90; i++) { const a = R() * 6.28, rad = Math.sqrt(R()) * H.r * 0.8; rockList.push([H.x + Math.cos(a) * rad, H.z + Math.sin(a) * rad, rr(0.3, 1.5)]); }
  for (const th of LAKE.rocks) {
    const sp = shorePoint(th); cover.rockAreas.push({ x: sp.x + sp.ix * 12, z: sp.z + sp.iz * 12, r: 22 });
    for (let i = 0; i < 90; i++) { const t = rr(-6, 30), q = shorePoint(th + rr(-0.12, 0.12) * (LAKE.type === 'river' ? 0.06 : 1)); rockList.push([q.x + q.ix * t, q.z + q.iz * t, rr(0.3, 1.8)]); }
  }
  // offshore rock piles (fish magnets out in open water)
  tries = 0; let piles = 0;
  while (piles < LAKE.piles && tries++ < 3000) {
    const x = rr(-EX, EX), z = rr(-EZ, EZ), d = -heightAt(x, z), PD = LAKE.pileDepth || [3, 11]; if (d < PD[0] || d > PD[1]) continue;
    piles++; cover.rockAreas.push({ x, z, r: 9 });
    for (let i = 0; i < 26; i++) { const a = R() * 6.28, rad = Math.sqrt(R()) * 7; rockList.push([x + Math.cos(a) * rad, z + Math.sin(a) * rad, rr(0.4, 1.6)]); }
  }
  for (const H of humps) cover.rockAreas.push({ x: H.x, z: H.z, r: H.r * 0.8 });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockList.length); rocks.castShadow = true; rocks.receiveShadow = true;
  rockList.forEach(([x, z, s], i) => {
    q4.setFromEuler(e3.set(R(), R() * 6, R())); m4.compose(v3.set(x, heightAt(x, z) + s * 0.2, z), q4, s3.set(s, s, s)); rocks.setMatrixAt(i, m4);
    if (LAKE.salt) col.setHSL(R() < 0.5 ? R() * 0.12 : 0.75 + R() * 0.2, 0.25 + R() * 0.3, 0.3 + R() * 0.2); else col.setHSL(0.08, 0.06 + R() * 0.08, 0.2 + R() * 0.12);
    rocks.setColorAt(i, col);
  });
  scene.add(rocks); world.rocks = rocks; world.rockList = rockList;

  // Shipwrecks: old steel hulls lying on the bottom
  cover.wrecks = [];
  {
    const rust = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x6a4a36, roughness: 0.95, metalness: 0.25 }));
    let tr = 0;
    while (cover.wrecks.length < (LAKE.wrecks || 0) && tr++ < 3000) {
      const x = rr(-EX * 0.8, EX * 0.8), z = rr(-EZ * 0.8, EZ * 0.8), d = -heightAt(x, z), PD = LAKE.pileDepth || [3, 11];
      if (d < PD[0] + 4 || d > PD[1] + 20) continue;
      const g = new THREE.Group(), L = rr(24, 40);
      const hull = new THREE.BoxGeometry(6, 4, L, 2, 2, 8); const hp = hull.attributes.position;
      for (let k = 0; k < hp.count; k++) { const zz = hp.getZ(k) / L + 0.5, y = hp.getY(k); let w = 1 - Math.pow(Math.max(0, zz - 0.75) / 0.25, 1.6) * 0.95; if (y < 0) w *= 0.55; hp.setX(k, hp.getX(k) * w); }
      hull.computeVertexNormals();
      g.add(new THREE.Mesh(hull, rust));
      const house = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 7), rust); house.position.set(0, 3.4, -L * 0.18); g.add(house);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 8, 6), rust); mast.position.set(0, 7, L * 0.15); mast.rotation.z = 0.5; g.add(mast);
      g.position.set(x, heightAt(x, z) + 1.4, z); g.rotation.set(rr(-0.06, 0.06), R() * 6.28, rr(0.15, 0.45));
      g.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
      scene.add(g); cover.wrecks.push({ x, z, r: L * 0.6 }); cover.rockAreas.push({ x, z, r: L * 0.6 });
    }
  }
  // Floating weed line offshore (mahi and other pelagics hang under it)
  cover.weedline = [];
  if (LAKE.weedline) {
    const pts = []; for (let i = 0; i <= 40; i++) { const x = -560 + i * 28; pts.push([x, -60 + Math.sin(x / 130) * 70 + Math.sin(x / 47) * 18]); }
    cover.weedline = pts;
    const wg2 = new THREE.IcosahedronGeometry(1, 1); wg2.scale(1, 0.12, 1);
    const wm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const list = []; for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < 40; k++) { const t = R(); list.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t + rr(-3, 3), pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t + rr(-4, 4)]); }
    const wl = new THREE.InstancedMesh(wg2, wm, list.length);
    list.forEach(([x, z], i) => { const sc = rr(0.4, 1.6); q4.setFromEuler(e3.set(0, R() * 6.28, 0)); m4.compose(v3.set(x, 0.02, z), q4, s3.set(sc * rr(1, 2.2), 1, sc)); wl.setMatrixAt(i, m4); col.setHSL(0.1 + R() * 0.04, 0.55, 0.28 + R() * 0.12); wl.setColorAt(i, col); });
    wl.userData = { maxDist: 260 }; scene.add(wl); world.weedline = wl;
  }

  // Docks and cabins
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.9 }); patchUnderwater(wood, { caustics: false });
  // lap siding: a groove every board, as a small repeating normal map
  const sidingN = (() => { const S = 64, d = new Uint8Array(S * S * 4); for (let y = 0; y < S; y++) { const t = y / S, ny = t < 0.12 ? -0.9 : t > 0.88 ? 0.5 : 0.08; for (let x = 0; x < S; x++) { const k = (y * S + x) * 4, l = Math.hypot(ny, 1); d[k] = 128; d[k + 1] = (ny / l * 0.5 + 0.5) * 255; d[k + 2] = 255 / l; d[k + 3] = 255; } }
    const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 13); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; })();
  const wall = new THREE.MeshStandardMaterial({ color: 0x6b4630, roughness: 0.9, normalMap: sidingN, normalScale: new THREE.Vector2(1.2, 1.2) });
  const roof = new THREE.MeshStandardMaterial({ color: 0x2f3236, roughness: 0.8 });
  const cabinLights = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const r = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.2, 'rgba(255,255,255,0.45)'); r.addColorStop(0.55, 'rgba(255,255,255,0.1)'); r.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = r; x.fillRect(0, 0, 64, 64);
    return { win: new THREE.MeshStandardMaterial({ color: 0x1c262e, roughness: 0.15, metalness: 0.3, emissive: 0xffb860, emissiveIntensity: 0 }),
      trim: new THREE.MeshStandardMaterial({ color: 0x3a2a1e, roughness: 0.85 }),
      glowMat: new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), color: 0xffc070, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }), glows: [] };
  })();
  world.cabinLights = cabinLights;
  for (const th of LAKE.docks) {
    const sp = shorePoint(th);
    const g = new THREE.Group(), len = 16;
    // decking laid as separate boards with gaps you can see the water through, on two stringers, with cleats and post caps
    { const boards = [], Rb = rng(Math.round(th * 1000) + 7), bw = 0.14, gap = 0.025;
      for (let z = -3 + bw / 2; z < len - 3 - bw / 2; z += bw + gap) { const b = new THREE.BoxGeometry(1.8 + Rb() * 0.06, 0.05, bw); b.rotateY((Rb() - 0.5) * 0.015); b.translate((Rb() - 0.5) * 0.04, 0.685 + (Rb() - 0.5) * 0.008, z); boards.push(b); }
      for (let x = -3 + bw / 2; x < 3 - bw / 2; x += bw + gap) { const b = new THREE.BoxGeometry(bw, 0.05, 2 + Rb() * 0.05); b.translate(x, 0.685 + (Rb() - 0.5) * 0.008, len - 3.5); boards.push(b); }
      for (const sx of [-0.7, 0.7]) { const st = new THREE.BoxGeometry(0.08, 0.18, len); st.translate(sx, 0.57, len / 2 - 3); boards.push(st); }
      for (let i = 0; i < 5; i++) for (const sx of [-0.85, 0.85]) { const cap = new THREE.SphereGeometry(0.1, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2); cap.translate(sx, 0.8, -3 + i * len / 4); boards.push(cap); }
      const deck = new THREE.Mesh(mergeGeometries(boards.map((x) => x.index ? x.toNonIndexed() : x)), wood); deck.castShadow = true; deck.receiveShadow = true; g.add(deck);
      const clM = new THREE.MeshStandardMaterial({ color: 0x22262a, metalness: 0.6, roughness: 0.4 }), cls = [];
      for (const [cx, cz] of [[-2.7, len - 4.3], [2.0, len - 2.7], [-0.8, 4.0], [0.8, 8.5]]) { const c = new THREE.CapsuleGeometry(0.025, 0.2, 3, 8); c.rotateZ(Math.PI / 2); c.translate(cx, 0.74, cz); cls.push(c.index ? c.toNonIndexed() : c); }
      g.add(new THREE.Mesh(mergeGeometries(cls), clM)); }
    for (let i = 0; i < 5; i++) for (const sx of [-0.85, 0.85]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 6, 6), wood); post.position.set(sx, -2.2, -3 + i * len / 4); g.add(post);
    }

    const cab = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(7, 3.2, 6), wall); body.position.y = 1.6; cab.add(body);
    // gable roof with overhanging eaves, gable-end walls, and a covered front porch facing the water
    { const run = 3.4, rise = 2.3, len = Math.hypot(run, rise), ang = Math.atan2(rise, run);
      for (const sz of [-1, 1]) { const sl = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.14, len), roof); sl.position.set(0, 3.15 + rise / 2, sz * run / 2); sl.rotation.x = sz * ang; cab.add(sl); }
      const ridge = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 7.7, 8), roof); ridge.rotation.z = Math.PI / 2; ridge.position.y = 3.2 + rise + 0.03; cab.add(ridge);
      const tri = new THREE.Shape([new THREE.Vector2(-3, 0), new THREE.Vector2(3, 0), new THREE.Vector2(0, 2.1)]);
      const gab = new THREE.ExtrudeGeometry(tri, { depth: 6.96, bevelEnabled: false }); gab.translate(0, 0, -3.48); gab.rotateY(Math.PI / 2); gab.translate(0, 3.2, 0); cab.add(new THREE.Mesh(gab, wall));
      const pd = new THREE.Mesh(new THREE.BoxGeometry(7, 0.16, 1.8), wood); pd.position.set(0, 0.35, 3.9); cab.add(pd);
      for (const px of [-3.3, 0, 3.3]) { const pp = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 2.6, 8), wood); pp.position.set(px, 1.65, 4.65); cab.add(pp); }
      const pr = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.1, 2.0), roof); pr.position.set(0, 3.0, 4.0); pr.rotation.x = 0.2; cab.add(pr);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.08, 0.08), wood); rail.position.set(0, 1.25, 4.72); cab.add(rail); }
    // windows, door and chimney on the cabin, and a lamp post at the end of the dock; the lights come on after dark
    { const wins = [], tr = (geo, x, y, z, ry = 0) => { geo.rotateY(ry); geo.translate(x, y, z); return geo; };
      wins.push(tr(new THREE.BoxGeometry(1.1, 0.9, 0.06), -2.2, 1.95, 3.02), tr(new THREE.BoxGeometry(1.1, 0.9, 0.06), 2.2, 1.95, 3.02));
      wins.push(tr(new THREE.BoxGeometry(1.0, 0.85, 0.06), 3.52, 1.95, 0.6, Math.PI / 2), tr(new THREE.BoxGeometry(1.0, 0.85, 0.06), -3.52, 1.95, -0.8, Math.PI / 2));
      const wm = new THREE.Mesh(mergeGeometries(wins), cabinLights.win); cab.add(wm);
      const trims = []; for (const x of [-2.2, 2.2]) { trims.push(tr(new THREE.BoxGeometry(1.3, 0.1, 0.1), x, 1.45, 3.04), tr(new THREE.BoxGeometry(1.3, 0.08, 0.1), x, 2.45, 3.04), tr(new THREE.BoxGeometry(0.06, 0.9, 0.08), x, 1.95, 3.06)); }
      trims.push(tr(new THREE.BoxGeometry(1.0, 2.05, 0.08), 0, 1.03, 3.03));
      trims.push(tr(new THREE.BoxGeometry(0.7, 2.2, 0.7), 2.2, 5.0, -1.4));
      cab.add(new THREE.Mesh(mergeGeometries(trims), cabinLights.trim));
      const lp = [tr(new THREE.CylinderGeometry(0.05, 0.06, 1.7, 6), 2.75, 1.55, len - 4.3), tr(new THREE.BoxGeometry(0.22, 0.26, 0.22), 2.75, 2.5, len - 4.3)];
      g.add(new THREE.Mesh(mergeGeometries(lp), cabinLights.trim));
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.16), cabinLights.win); bulb.position.set(2.75, 2.45, len - 4.3); g.add(bulb);
      const gl = new THREE.Sprite(cabinLights.glowMat); gl.position.set(2.75, 2.45, len - 4.3); gl.scale.setScalar(2.2); gl.visible = false; g.add(gl); cabinLights.glows.push(gl); }
    cab.position.set(0, 0, -18); g.add(cab);
    g.position.set(sp.x, 0, sp.z); g.rotation.y = Math.atan2(sp.ix, sp.iz);
    cab.position.y = heightAt(sp.x - sp.ix * 18, sp.z - sp.iz * 18) - 0.3;
    scene.add(g); (world.docks = world.docks || []).push(g);
    const tip = { x: sp.x + sp.ix * (len - 3), z: sp.z + sp.iz * (len - 3) };
    cover.docks.push({ x0: sp.x, z0: sp.z, x1: tip.x, z1: tip.z });
  }

  // Trees
  const Rt = rng(4242);
  function foliageColors(g, cy, dark, light) {
    const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3), ca = new THREE.Color(dark), cb = new THREE.Color(light);
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const v = new V3(x, (y - cy) * 0.6, z); if (v.lengthSq() < 1e-6) v.set(0, 1, 0); v.normalize();
      n.setXYZ(k, v.x, v.y + 0.25, v.z);
      const t = clamp01(0.25 + y * 0.6 + Math.hypot(x, z) * 0.5 + (vnoise(x * 9, z * 9 + y * 7, 5) - 0.5) * 0.5);
      const cc = ca.clone().lerp(cb, t); c[k * 3] = cc.r; c[k * 3 + 1] = cc.g; c[k * 3 + 2] = cc.b;
    }
    n.needsUpdate = true; g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  }
  function pineGeo(seed) {
    const R2 = rng(seed), gs = [];
    const tiers = 7;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers, rad = (1 - t) * 0.42 + 0.05, h = 0.26 - t * 0.06, y = 0.14 + t * 0.78;
      const c = new THREE.ConeGeometry(rad, h, 16, 3, true);
      const p = c.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const x = p.getX(k), yy = p.getY(k), z = p.getZ(k), a = Math.atan2(z, x);
        const jag = 1 + (vnoise(a * 4 + i * 7, i * 3.3, seed) - 0.5) * 0.55 + Math.sin(a * 9 + i) * 0.06;
        const low = yy < -h * 0.3 ? 1 : 0;
        p.setXYZ(k, x * jag, yy - low * Math.hypot(x, z) * 0.25 * jag, z * jag);
      }
      c.rotateY(R2() * 6.28); c.translate((R2() - 0.5) * 0.03, y, (R2() - 0.5) * 0.03);
      c.deleteAttribute('uv'); gs.push(ni(c));
    }
    const g = mergeGeometries(gs); g.computeVertexNormals();
    return foliageColors(g, 0.45, 0x0c1d10, 0x3a5a2a);
  }
  function leafyGeo(seed) {
    const R2 = rng(seed), gs = [];
    for (let i = 0; i < 7; i++) {
      const b = (() => { const g = new THREE.IcosahedronGeometry(1, 3); g.deleteAttribute('normal'); g.deleteAttribute('uv'); return mergeVertices(g); })(), p = b.attributes.position;
      for (let k = 0; k < p.count; k++) { const x = p.getX(k), y = p.getY(k), z = p.getZ(k); const sc = 0.82 + vnoise(x * 3 + i * 5, z * 3 + y * 3, seed) * 0.35; p.setXYZ(k, x * sc, y * sc, z * sc); }
      const r = 0.22 + R2() * 0.16, a = R2() * 6.28, d = i === 0 ? 0 : 0.2 + R2() * 0.15;
      b.scale(r, r * 0.85, r); b.translate(Math.cos(a) * d, 0.6 + (i === 0 ? 0.12 : (R2() - 0.3) * 0.25), Math.sin(a) * d);
      b.deleteAttribute('uv'); gs.push(ni(b));
    }
    const g = mergeGeometries(gs); g.computeVertexNormals();
    return foliageColors(g, 0.6, 0x1b2c12, 0x6a8a3a);
  }
  const foliageMat = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, envMapIntensity: 0.35 }), { leaf: true, caustics: false });
  // leaf-card textures
  const leafTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); const R3 = rng(99);
    for (let i = 0; i < 70; i++) {
      const x = 20 + R3() * 216, y = 20 + R3() * 216, a = R3() * 6.28, L = 16 + R3() * 18;
      const l = 30 + R3() * 35; g.fillStyle = `hsl(${85 + R3() * 30},${45 + R3() * 25}%,${l}%)`;
      g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.ellipse(0, 0, L * 0.5, L * 0.24, 0, 0, 7); g.fill();
      g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1; g.beginPath(); g.moveTo(-L * 0.5, 0); g.lineTo(L * 0.5, 0); g.stroke(); g.restore();
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  })();
  const needleTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d'); const R3 = rng(7);
    g.strokeStyle = '#3a2a1a'; g.lineWidth = 3; g.beginPath(); g.moveTo(64, 256); g.lineTo(64, 6); g.stroke();
    for (let y = 250; y > 8; y -= 3) {
      const w = (y / 256) * 58 + 8;
      for (const sd of [-1, 1]) {
        g.strokeStyle = `hsl(${100 + R3() * 25},${35 + R3() * 25}%,${14 + R3() * 18}%)`; g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(64, y); g.lineTo(64 + sd * w * (0.7 + R3() * 0.3), y - 10 - R3() * 8); g.stroke();
      }
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
  })();
  const cardMat = (map) => patchUnderwater(new THREE.MeshStandardMaterial({ map, color: 0xffffff, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85, envMapIntensity: 0.35 }), { caustics: false });
  const leafCardMat = cardMat(leafTex), needleCardMat = cardMat(needleTex);
  function cardsFrom(list, cy, tint) {
    // list of {p: center, n: outward dir, w, h, droop}
    const pos = [], nor = [], uv = [], colr = [];
    const up = new V3(0, 1, 0), t1 = new V3(), t2 = new V3(), q = new THREE.Quaternion();
    for (const c of list) {
      t1.copy(c.u).normalize(); t2.crossVectors(c.n, t1).normalize();
      const corners = [[-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1]];
      const P = corners.map(([a, b]) => c.p.clone().addScaledVector(t2, a * c.w).addScaledVector(t1, b * c.h));
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const v = P[k]; pos.push(v.x, v.y, v.z);
        const nn = new V3(v.x, (v.y - cy) * 0.7, v.z).normalize(); nor.push(nn.x, nn.y + 0.3, nn.z);
        uv.push(corners[k][0] + 0.5, corners[k][1]);
        const shade = clamp01(0.35 + Math.hypot(v.x, v.z) * 0.9 + (v.y - cy) * 0.4) * tint;
        colr.push(shade, shade, shade);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    return g;
  }
  function pineCards(seed) {
    const R2 = rng(seed + 1), list = [];
    const tiers = 7;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers, rad = ((1 - t) * 0.42 + 0.05) * 1.25, y = 0.14 + t * 0.78;
      const n = 9 + Math.round((1 - t) * 6);
      for (let j = 0; j < n; j++) {
        const a = (j / n) * 6.283 + R2() * 0.5, dir = new V3(Math.cos(a), -0.35 - R2() * 0.25, Math.sin(a)).normalize();
        list.push({ p: new V3(0, y + 0.04, 0), u: dir, n: new V3(0, 1, 0).addScaledVector(dir, -dir.y).normalize(), w: rad * 0.75, h: rad });
      }
    }
    return cardsFrom(list, 0.45, 1);
  }
  function leafyCards(seed) {
    const R2 = rng(seed + 3), list = [];
    for (let i = 0; i < 7; i++) {
      const r = 0.24 + R2() * 0.16, a = R2() * 6.28, d = i === 0 ? 0 : 0.2 + R2() * 0.15;
      const c = new V3(Math.cos(a) * d, 0.6 + (i === 0 ? 0.12 : (R2() - 0.3) * 0.25), Math.sin(a) * d);
      for (let j = 0; j < 22; j++) {
        const n = new V3(R2() - 0.5, R2() - 0.35, R2() - 0.5).normalize();
        const p = c.clone().addScaledVector(n, r * (0.75 + R2() * 0.3));
        const u = new V3(R2() - 0.5, R2() - 0.5, R2() - 0.5).cross(n).normalize();
        list.push({ p: p.addScaledVector(u, -0.12), u, n, w: 0.26, h: 0.26 });
      }
    }
    return cardsFrom(list, 0.6, 1);
  }
  const trunkGeo = new THREE.CylinderGeometry(0.012, 0.03, 1, 7); trunkGeo.translate(0, 0.5, 0);
  const trunkM = new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 1 });
  const treeList = [];
  tries = 0;
  while (treeList.length < 2600 * density && tries++ < 20000) {
    const x = rr(-680, 680), z = rr(-680, 680), y = heightAt(x, z);
    const e = bankDist(x, z);
    if (y < 0.9 || e < 7) continue;
    if (fbm(x * 0.02, z * 0.02, 2, 33) < 0.38 && e < 60) continue;
    treeList.push([x, y, z, e]);
  }
  const variants = [pineGeo(11), pineGeo(23), pineGeo(37)];
  const buckets = [[], [], []];
  treeList.forEach((t, i) => buckets[i % 3].push(t));
  world.trees = [];
  variants.forEach((g, vi) => {
    const list = buckets[vi];
    const m = new THREE.InstancedMesh(g, foliageMat, list.length);
    const tr = new THREE.InstancedMesh(trunkGeo, trunkM, list.length);
    const cd = new THREE.InstancedMesh(pineCards(vi * 13 + 5), needleCardMat, list.length);
    list.forEach(([x, y, z], i) => {
      const h = 9 + Rt() * 15, w = h * (0.32 + Rt() * 0.12);
      q4.setFromEuler(e3.set(0, Rt() * 6.28, 0));
      m4.compose(v3.set(x, y - 0.3, z), q4, s3.set(w * 0.82, h, w * 0.82)); m.setMatrixAt(i, m4);
      m4.compose(v3.set(x, y - 0.3, z), q4, s3.set(w, h, w)); tr.setMatrixAt(i, m4); cd.setMatrixAt(i, m4);
      col.setHSL(0.27 + Rt() * 0.07, 0.3 + Rt() * 0.25, 0.32 + Rt() * 0.2); m.setColorAt(i, col);
      col.setHSL(0.25 + Rt() * 0.08, 0.35, 0.55 + Rt() * 0.3); cd.setColorAt(i, col);
    });
    m.receiveShadow = true; cd.receiveShadow = true;
    scene.add(m, tr, cd); world.trees.push(m, tr, cd);
  });
  const dec = [];
  tries = 0;
  while (dec.length < 750 * density && tries++ < 10000) {
    const x = rr(-500, 500), z = rr(-500, 500), y = heightAt(x, z), e = bankDist(x, z);
    if (y < 0.7 || e < 4 || e > 80) continue; dec.push([x, y, z]);
  }
  {
    const S = 256, a = new Float32Array(S * S);
    const splat = (x, z, r, w) => { const cx = (x + 700) / 1400 * S, cz = (z + 700) / 1400 * S, rr2 = r / 1400 * S; for (let j = Math.floor(cz - rr2); j <= cz + rr2; j++) for (let i = Math.floor(cx - rr2); i <= cx + rr2; i++) { if (i < 0 || j < 0 || i >= S || j >= S) continue; const d = Math.hypot(i - cx, j - cz) / rr2; if (d < 1) a[j * S + i] += w * (1 - d * d); } };
    for (const [x, , z] of treeList) splat(x, z, 9, 0.5);
    for (const [x, , z] of dec) splat(x, z, 10, 0.6);
    const d = new Uint8Array(S * S * 4);
    for (let k = 0; k < S * S; k++) { d[k * 4] = Math.min(255, a[k] * 255); d[k * 4 + 3] = 255; }
    const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    treeAO.value = t;
  }
  world.treeList = treeList; world.decList = dec;
  const leafG = [leafyGeo(5), leafyGeo(9)];
  const dTrunk = (() => { const a = new THREE.CylinderGeometry(0.02, 0.045, 0.62, 7); a.translate(0, 0.31, 0); const b = new THREE.CylinderGeometry(0.008, 0.02, 0.35, 5); b.translate(0, 0.17, 0); b.rotateZ(0.6); b.translate(0, 0.35, 0); const c = b.clone().rotateY(2.4); return mergeGeometries([ni(a), ni(b), ni(c)]); })();
  leafG.forEach((g, vi) => {
    const list = dec.filter((_, i) => i % 2 === vi);
    const m = new THREE.InstancedMesh(g, foliageMat, list.length), tr = new THREE.InstancedMesh(dTrunk, trunkM, list.length);
    const cd = new THREE.InstancedMesh(leafyCards(vi * 7 + 2), leafCardMat, list.length);
    list.forEach(([x, y, z], i) => {
      const s = 7 + Rt() * 8; q4.setFromEuler(e3.set(0, Rt() * 6.28, 0));
      m4.compose(v3.set(x, y - 0.2, z), q4, s3.set(s * 0.95, s * 0.88, s * 0.95)); m.setMatrixAt(i, m4);
      m4.compose(v3.set(x, y - 0.2, z), q4, s3.set(s * 1.1, s, s * 1.1)); tr.setMatrixAt(i, m4); cd.setMatrixAt(i, m4);
      col.setHSL(0.2 + Rt() * 0.1, 0.35 + Rt() * 0.2, 0.28 + Rt() * 0.2); m.setColorAt(i, col);
      col.setHSL(0.2 + Rt() * 0.1, 0.3, 0.6 + Rt() * 0.3); cd.setColorAt(i, col);
    });
    m.receiveShadow = true;
    scene.add(m, tr, cd); world.trees.push(m, tr, cd);
  });

  // Shore grass tufts
  const grassGeo = (() => {
    const gs = [];
    for (let b = 0; b < 9; b++) {
      const g = new THREE.PlaneGeometry(0.05, 1, 1, 4); g.translate(0, 0.5, 0);
      const p = g.attributes.position, lean = (Rt() - 0.5) * 0.5, hh = 0.6 + Rt() * 0.5;
      for (let k = 0; k < p.count; k++) { const y = p.getY(k); p.setXYZ(k, p.getX(k) * (1 - y * 0.85) + lean * y * y, y * hh, 0); }
      g.rotateY(Rt() * 3.14); g.translate((Rt() - 0.5) * 0.25, 0, (Rt() - 0.5) * 0.25);
      g.deleteAttribute('uv'); gs.push(ni(g));
    }
    const g = mergeGeometries(gs); g.computeVertexNormals();
    const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) { const y = p.getY(k); n.setXYZ(k, 0, 1, 0); const t = y; col.setRGB(0.1 + t * 0.35, 0.16 + t * 0.4, 0.05 + t * 0.12); c.set([col.r, col.g, col.b], k * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  })();
  const grassMat = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), { sway: 'grass', caustics: false });
  const grassList = [];
  tries = 0;
  while (grassList.length < 9000 * density && tries++ < 60000) {
    const th = Rt() * 6.283, e = -3 + Math.pow(Rt(), 1.8) * 55;
    const [x, z] = bankXZ(th, e), y = heightAt(x, z);
    if (y < 0.25 || y > 14) continue; grassList.push([x, y, z]);
  }
  const grass = new THREE.InstancedMesh(grassGeo, grassMat, grassList.length);
  grassList.forEach(([x, y, z], i) => {
    const s = 0.5 + Rt() * 0.7; q4.setFromEuler(e3.set(0, Rt() * 6.28, 0)); m4.compose(v3.set(x, y - 0.05, z), q4, s3.set(s * 1.4, s, s * 1.4)); grass.setMatrixAt(i, m4);
    col.setHSL(0.16 + Rt() * 0.1, 0.35, 0.28 + Rt() * 0.2); grass.setColorAt(i, col);
  });
  grass.receiveShadow = true;
  grass.userData = { maxDist: 150, noRefl: true };
  scene.add(grass); world.grass = grass; world.grassList = grassList;

  // Reeds and cattails in the shallows
  const reedGeo = (() => {
    const gs = [];
    for (let b = 0; b < 7; b++) {
      const g = new THREE.CylinderGeometry(0.004, 0.009, 1, 4, 3, true); g.translate(0, 0.5, 0);
      const p = g.attributes.position, lean = (Rt() - 0.5) * 0.25, hh = 0.75 + Rt() * 0.3;
      for (let k = 0; k < p.count; k++) { const y = p.getY(k); p.setXYZ(k, p.getX(k) + lean * y * y, y * hh, p.getZ(k)); }
      const ox = (Rt() - 0.5) * 0.3, oz = (Rt() - 0.5) * 0.3; g.translate(ox, 0, oz);
      g.deleteAttribute('uv'); gs.push(ni(g));
      if (b % 3 === 0) { const h = new THREE.CapsuleGeometry(0.018, 0.09, 3, 6); h.translate(ox + lean * hh * hh, hh - 0.08, oz); h.deleteAttribute('uv'); gs.push(ni(h)); }
    }
    const g = mergeGeometries(gs); g.computeVertexNormals();
    const p = g.attributes.position, c = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) { const y = p.getY(k); const head = Math.hypot(p.getX(k), p.getZ(k)) > 0.012 && y > 0.55; if (head) col.setRGB(0.2, 0.11, 0.05); else col.setRGB(0.12 + y * 0.16, 0.17 + y * 0.2, 0.06 + y * 0.06); c.set([col.r, col.g, col.b], k * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  })();
  const reedMat = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.8 }), { sway: 'grass', caustics: false });
  const reedList = [];
  tries = 0;
  while (reedList.length < 2600 * density && tries++ < 40000) {
    const th = Rt() * 6.283;
    if (vnoise(Math.cos(th) * 6 + 7, Math.sin(th) * 6, 12) < 0.45) continue;
    const e = -Rt() * 14;
    const [x, z] = bankXZ(th, e), y = heightAt(x, z);
    if (y > 0.15 || y < -0.9) continue; reedList.push([x, y, z]);
  }
  const reeds = new THREE.InstancedMesh(reedGeo, reedMat, reedList.length);
  reedList.forEach(([x, y, z], i) => { const s = 1.5 + Rt() * 1.0; q4.setFromEuler(e3.set(0, Rt() * 6.28, 0)); m4.compose(v3.set(x, y, z), q4, s3.set(s, s - y * 0.5, s)); reeds.setMatrixAt(i, m4); });
  reeds.castShadow = true; reeds.userData = { maxDist: 260 };
  scene.add(reeds); world.reeds = reeds; world.reedList = reedList;

  return world;
}

// Habitat score at a point, used for fish placement and the sonar. Cover never moves, so answers are kept on a
// half-metre grid: the fish ask this many times a frame, and on a headset the CPU time matters.
const habCache = new Map();
export function habitatAt(x, z) {
  const ix = Math.round(x * 2), iz = Math.round(z * 2), key = ix * 65536 + iz;
  let h = habCache.get(key);
  if (!h) { if (habCache.size > 250000) habCache.clear(); h = habitatRaw(ix / 2, iz / 2); habCache.set(key, h); }
  return { depth: -heightAt(x, z), weed: h.weed, pad: h.pad, wood: h.wood, rock: h.rock, dock: h.dock };
}
function habitatRaw(x, z) {
  const depth = -heightAt(x, z);
  let weed = 0, pad = 0, wood = 0, rock = 0, dock = 0;
  for (const b of cover.weedBeds) { const d = Math.hypot(x - b.x, z - b.z); if (d < b.r * 1.3) weed = Math.max(weed, 1 - sstep(b.r * 0.6, b.r * 1.3, d)); }
  for (const b of cover.padBeds) { const d = Math.hypot(x - b.x, z - b.z); if (d < b.r * 1.3) pad = Math.max(pad, 1 - sstep(b.r * 0.6, b.r * 1.3, d)); }
  for (const L of cover.logs) { const d = segDist(x, z, L.x0, L.z0, L.x1, L.z1); if (d < 7) wood = Math.max(wood, 1 - d / 7); }
  for (const T of cover.timbers || []) { const d = Math.hypot(x - T.x, z - T.z); if (d < T.r * 1.2) wood = Math.max(wood, 1 - sstep(T.r * 0.7, T.r * 1.2, d)); }
  for (const T of cover.stumpFields || []) { const d = Math.hypot(x - T.x, z - T.z); if (d < T.r * 1.2) wood = Math.max(wood, 0.85 * (1 - sstep(T.r * 0.6, T.r * 1.2, d))); }
  for (const T of cover.brush || []) { const d = Math.hypot(x - T.x, z - T.z); if (d < 9) wood = Math.max(wood, 1 - sstep(2, 9, d)); }
  for (const a of cover.rockAreas) { const d = Math.hypot(x - a.x, z - a.z); rock = Math.max(rock, 1 - sstep(a.r * 0.6, a.r * 1.2, d)); }
  for (const D of cover.docks) { const d = segDist(x, z, D.x0, D.z0, D.x1, D.z1); if (d < 9) dock = Math.max(dock, 1 - d / 9); }
  const W = cover.weedline; if (W && W.length) for (let i = 0; i < W.length - 1; i++) { const d = segDist(x, z, W[i][0], W[i][1], W[i + 1][0], W[i + 1][1]); if (d < 30) weed = Math.max(weed, 1 - d / 30); }
  return { depth, weed, pad, wood, rock, dock };
}
export function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, wx = px - ax, wz = pz - az;
  const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / (vx * vx + vz * vz)));
  return Math.hypot(px - ax - vx * t, pz - az - vz * t);
}

// merge a group's direct mesh children that share a material into one mesh each
export function bakeGroup(grp, skip) {
  const byMat = new Map();
  for (const o of grp.children.slice()) {
    if (!o.isMesh || o.children.length || Array.isArray(o.material) || o.material.vertexColors || o.material.transparent || (skip && skip.has(o))) continue;
    o.updateMatrix(); let g = o.geometry.clone().applyMatrix4(o.matrix); g = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push([g, o.castShadow, o.receiveShadow]); grp.remove(o);
  }
  for (const [m, list] of byMat) { const merged = mergeGeometries(list.map((x) => x[0])); if (!merged) continue; const mesh = new THREE.Mesh(merged, m); mesh.castShadow = list.some((x) => x[1]); mesh.receiveShadow = true; grp.add(mesh); }
}

// ---------- boat + angler ----------
export function buildBoat() {
  const boat = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(-1.02, 2.85);
  shape.quadraticCurveTo(0, 2.95, 1.02, 2.85);
  shape.bezierCurveTo(1.14, 1.2, 1.12, -0.6, 0.85, -1.9);
  shape.quadraticCurveTo(0.45, -3.0, 0, -3.15);
  shape.quadraticCurveTo(-0.45, -3.0, -0.85, -1.9);
  shape.bezierCurveTo(-1.12, -0.6, -1.14, 1.2, -1.02, 2.85);
  // fine noise normal maps: metal-flake under the clear coat, carpet fibres on the deck
  const noiseTex = (S, seed, amp, blur, color) => {
    const Rn = rng(seed), h = new Float32Array(S * S);
    for (let k = 0; k < S * S; k++) h[k] = Rn();
    for (let b = 0; b < blur; b++) { const t = h.slice(); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) h[y * S + x] = (t[y * S + x] * 2 + t[y * S + (x + 1) % S] + t[((y + 1) % S) * S + x]) / 4; }
    const d = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * S + x, dx = (h[y * S + (x + 1) % S] - h[k]) * amp, dy = (h[((y + 1) % S) * S + x] - h[k]) * amp, l = Math.hypot(dx, dy, 1);
      if (color) { const v = 150 + h[k] * 105; d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = v; }
      else { d[k * 4] = (-dx / l * 0.5 + 0.5) * 255; d[k * 4 + 1] = (-dy / l * 0.5 + 0.5) * 255; d[k * 4 + 2] = 255 / l; }
      d[k * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; if (color) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
  };
  const flakeN = noiseTex(256, 31, 6, 0); flakeN.repeat.set(6, 6);
  const carpetN = noiseTex(256, 41, 3, 1); carpetN.repeat.set(3, 3);
  const carpetC = noiseTex(128, 43, 1, 2, true); carpetC.repeat.set(1.5, 1.5);
  const flake = new THREE.MeshPhysicalMaterial({ color: 0x8a0c12, roughness: 0.4, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.08, envMapIntensity: 0.3, normalMap: flakeN, normalScale: new THREE.Vector2(0.25, 0.25) });
  // ---- lofted hull: V bottom with two strakes and a chine, flared topsides, gunwale cap ----
  const zs = -2.86, zb = 3.13, NS = 56;
  const beam = (() => { // half beam along the boat, read from the deck outline
    const bins = new Float32Array(130), BZ0 = -3.0, BD = 0.05;
    for (const p of shape.getSpacedPoints(800)) { const z = -p.y, i = Math.round((z - BZ0) / BD); if (i >= 0 && i < bins.length) bins[i] = Math.max(bins[i], Math.abs(p.x)); }
    for (let i = 1; i < bins.length - 1; i++) if (!bins[i]) bins[i] = (bins[i - 1] + bins[i + 1]) / 2;
    return (z) => { const f = (z - BZ0) / BD, i = Math.max(0, Math.min(bins.length - 2, Math.floor(f))), u = f - i; return (bins[i] * (1 - u) + bins[i + 1] * u) * 1.1; };
  })();
  const section = (u) => {
    const z = zs + (zb - zs) * u, B = Math.max(0.012, beam(z) * (u > 0.985 ? 1 - (u - 0.985) / 0.015 * 0.9 : 1));
    const yk = -0.5 + 0.06 * u + 0.52 * Math.pow(sstep(0.6, 1, u), 1.4), tD = 0.36 + 0.36 * sstep(0.45, 1, u);
    const sheer = 0.4 + 0.06 * sstep(0.7, 1, u), xc = 0.8 * B, yc = Math.min(yk + xc * tD, sheer - 0.1);
    const st = (f) => [xc * f, yk + xc * f * tD];
    const [s1x, s1y] = st(0.36), [s2x, s2y] = st(0.64);
    return { z, pts: [[0, yk], [s1x, s1y], [s1x + 0.014, s1y + 0.002], [s2x, s2y], [s2x + 0.014, s2y + 0.002], [xc, yc], [xc + 0.06 * B, yc + 0.006], [0.93 * B, yc + 0.35 * (sheer - yc)], [0.985 * B, yc + 0.78 * (sheer - yc)], [B, sheer], [0.985 * B, sheer + 0.028], [0.93 * B, sheer + 0.028], [0.91 * B, 0.37]] };
  };
  const hullGeo = (() => {
    const K = 13, P = [], UV = [], I0 = [], I1 = [];
    for (let i = 0; i <= NS; i++) {
      const u = i / NS, S = section(u);
      // port side (x < 0) from the deck edge down to the keel, then starboard keel up to the deck edge
      for (let k = K - 1; k >= 0; k--) { const [x, y] = S.pts[k]; P.push(-x, y, S.z); UV.push(u, (y + 0.6) / 1.12); }
      for (let k = 0; k < K; k++) { const [x, y] = S.pts[k]; P.push(x, y, S.z); UV.push(u, (y + 0.6) / 1.12); }
    }
    const R = 2 * K;
    for (let i = 0; i < NS; i++) for (let k = 0; k < R - 1; k++) {
      if (k === K - 1) continue; // keel seam between the two halves
      const a = i * R + k, b = a + R, list = k < K ? I0 : I1;
      list.push(a, a + 1, b, b, a + 1, b + 1);
    }
    // transom and bow caps (fans), painted with the hull colour
    for (const [i, flip] of [[0, true], [NS, false]]) {
      const S = section(i / NS), c = P.length / 3; let cy = 0; S.pts.forEach(([, y]) => (cy += y)); cy /= S.pts.length;
      P.push(0, cy, S.z); UV.push(i / NS, (cy + 0.6) / 1.12);
      for (let k = 0; k < R - 1; k++) { const a = i * R + k, b = a + 1; (k < K ? I0 : I1).push(...(flip ? [c, b, a] : [c, a, b])); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setIndex([...I0, ...I1]); g.addGroup(0, I0.length, 0); g.addGroup(I0.length, I1.length, 1);
    g.computeVertexNormals(); return g;
  })();
  // hull graphics: metal-flake colour, black bottom, a swoosh with pinstripes and the boat's name near the stern
  const paintHull = (mirrorText) => {
    const c = document.createElement('canvas'); c.width = 2048; c.height = 512; const g = c.getContext('2d');
    const salt = !!LAKE.salt, base = salt ? ['#f4f4ef', '#d8dad6'] : ['#b3141c', '#5a060c'];
    const vy = (y) => (1 - (y + 0.6) / 1.12) * 512; // canvas row for a hull height
    const gr = g.createLinearGradient(0, vy(0.45), 0, vy(-0.1)); gr.addColorStop(0, base[0]); gr.addColorStop(1, base[1]);
    g.fillStyle = gr; g.fillRect(0, 0, 2048, 512);
    // bottom paint below the chine line
    g.fillStyle = salt ? '#13294b' : '#121318'; g.beginPath(); g.moveTo(0, vy(-0.02)); for (let x = 0; x <= 2048; x += 32) { const u = x / 2048; g.lineTo(x, vy(-0.04 + 0.22 * Math.pow(sstep(0.62, 1, u), 1.3))); } g.lineTo(2048, 512); g.lineTo(0, 512); g.fill();
    // swoosh: two bands sweeping up from the bow toward the stern
    const sw = (off, w, col) => { g.fillStyle = col; g.beginPath(); for (let x = 0; x <= 2048; x += 16) { const u = x / 2048; g.lineTo(x, vy(0.02 + off + 0.2 * (1 - u) * (1 - u) + 0.05 * Math.sin(u * 7))); } for (let x = 2048; x >= 0; x -= 16) { const u = x / 2048; g.lineTo(x, vy(0.02 + off + w + 0.2 * (1 - u) * (1 - u) + 0.05 * Math.sin(u * 7) + 0.02 * u)); } g.fill(); };
    sw(0.0, 0.05, salt ? '#13294b' : '#e8e8ec'); sw(0.06, 0.012, '#d8b04a'); sw(-0.02, 0.008, salt ? '#d8b04a' : '#1a1a1e');
    // metal flake sparkle in the paint
    let s = 99; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 6000; i++) { g.fillStyle = `rgba(255,255,255,${0.05 + r() * 0.1})`; g.fillRect(r() * 2048, r() * vy(-0.05), 1.5, 1.5); }
    // a season on the water: a faint tea-coloured scum line just above the bottom paint, and dock rub scuffs along the gunwale amidships
    for (let x = 0; x < 2048; x += 4) { const u = x / 2048, top = -0.04 + 0.22 * Math.pow(sstep(0.62, 1, u), 1.3), y0 = vy(top + 0.02 + 0.045 * (0.5 + 0.5 * Math.sin(u * 37 + Math.sin(u * 11) * 2)));
      const gl = g.createLinearGradient(0, y0, 0, vy(top - 0.005)); gl.addColorStop(0, 'rgba(120,96,40,0)'); gl.addColorStop(1, salt ? 'rgba(140,120,70,.4)' : 'rgba(165,130,60,.5)'); g.fillStyle = gl; g.fillRect(x, y0, 4, vy(top - 0.005) - y0); }
    for (let i = 0; i < 70; i++) { const x = 520 + r() * 900, y = vy(0.36 + r() * 0.1), l = 8 + r() * 46; g.strokeStyle = `rgba(${salt ? '90,90,90' : '235,225,220'},${0.08 + r() * 0.16})`; g.lineWidth = 0.6 + r() * 1.4; g.beginPath(); g.moveTo(x, y); g.lineTo(x + l, y + (r() - 0.5) * 3); g.stroke(); }
    // name near the stern
    g.save(); g.translate(330, vy(0.24)); if (mirrorText) g.scale(-1, 1);
    g.font = 'italic 900 64px "Alfa Slab One", Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 7; g.strokeStyle = salt ? '#ffffff' : '#111114'; g.strokeText("RIPPIN' LIPS", 0, 0);
    g.fillStyle = salt ? '#13294b' : '#f2d26a'; g.fillText("RIPPIN' LIPS", 0, 0);
    g.restore();
    // state registration number up near the bow in block letters, with the small square validation sticker after it
    g.save(); g.translate(1600, vy(0.3)); if (mirrorText) g.scale(-1, 1);
    g.font = 'bold 40px "Arial Narrow", Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 5; g.strokeStyle = salt ? 'rgba(255,255,255,.9)' : 'rgba(10,10,12,.85)'; g.strokeText('SC 4471 BL', 0, 0);
    g.fillStyle = salt ? '#13294b' : '#f4f4f0'; g.fillText('SC 4471 BL', 0, 0);
    const tw = g.measureText('SC 4471 BL').width || 230; g.fillStyle = '#1d6fd1'; g.fillRect(tw / 2 + 12, -15, 30, 30); g.strokeStyle = '#f4f4f0'; g.lineWidth = 2; g.strokeRect(tw / 2 + 12, -15, 30, 30);
    g.fillStyle = '#f4f4f0'; g.font = 'bold 16px Arial, sans-serif'; g.fillText('27', tw / 2 + 27, 1);
    g.restore();
    const t = new THREE.CanvasTexture(c); t.colorSpace = SRGB; t.anisotropy = 8; return t;
  };
  const SRGB = THREE.SRGBColorSpace;
  const hullN = flakeN.clone(); hullN.repeat.set(60, 12); hullN.needsUpdate = true;
  // roughness map laid out like the paint: glossy waxed gelcoat with faint swirl marks, duller bottom paint, a matte scum line,
  // rubbed patches along the gunwale and dried water spots above the waterline; the vinyl lettering stays the glossiest
  const hullRough = (() => {
    const W = 1024, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    const vy = (y) => (1 - (y + 0.6) / 1.12) * H, gy = (v) => `rgb(${v},${v},${v})`;
    let s = 41; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    g.fillStyle = gy(84); g.fillRect(0, 0, W, H);
    for (let i = 0; i < 260; i++) { const x = r() * W, y = r() * vy(0.0), rad = 10 + r() * 40; g.strokeStyle = `rgba(${r() < 0.5 ? '40,40,40' : '150,150,150'},${0.05 + r() * 0.06})`; g.lineWidth = 1 + r() * 2; g.beginPath(); g.arc(x, y, rad, r() * 6, r() * 6 + 1.5 + r() * 2); g.stroke(); }
    g.fillStyle = gy(185); g.beginPath(); g.moveTo(0, vy(-0.02)); for (let x = 0; x <= W; x += 16) { const u = x / W; g.lineTo(x, vy(-0.04 + 0.22 * Math.pow(sstep(0.62, 1, u), 1.3))); } g.lineTo(W, H); g.lineTo(0, H); g.fill();
    for (let x = 0; x < W; x += 2) { const u = x / W, top = -0.04 + 0.22 * Math.pow(sstep(0.62, 1, u), 1.3), y0 = vy(top + 0.02 + 0.045 * (0.5 + 0.5 * Math.sin(u * 37 + Math.sin(u * 11) * 2)));
      const gl = g.createLinearGradient(0, y0, 0, vy(top - 0.005)); gl.addColorStop(0, 'rgba(160,160,160,0)'); gl.addColorStop(1, 'rgba(160,160,160,.85)'); g.fillStyle = gl; g.fillRect(x, y0, 2, vy(top - 0.005) - y0); }
    for (let i = 0; i < 900; i++) { const u = r(), top = -0.04 + 0.22 * Math.pow(sstep(0.62, 1, u), 1.3), y = vy(top + 0.06 + r() * 0.2); g.fillStyle = `rgba(150,150,150,${0.15 + r() * 0.25})`; g.beginPath(); g.arc(u * W, y, 0.8 + r() * 2.2, 0, 6.3); g.fill(); }
    for (let i = 0; i < 26; i++) { const x = 260 + r() * 450, y = vy(0.36 + r() * 0.1); g.fillStyle = `rgba(140,140,140,${0.15 + r() * 0.2})`; g.fillRect(x, y, 10 + r() * 40, 2 + r() * 5); }
    g.fillStyle = 'rgba(46,46,46,.7)'; g.fillRect(165 - 112, vy(0.24) - 15, 224, 30);
    const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
  })();
  const hullMat = (mirror) => new THREE.MeshPhysicalMaterial({ map: paintHull(mirror), roughness: 1, roughnessMap: hullRough, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.16, clearcoatRoughnessMap: hullRough, envMapIntensity: 0.55, normalMap: hullN, normalScale: new THREE.Vector2(0.12, 0.12) });
  const hull = new THREE.Mesh(hullGeo, [hullMat(false), hullMat(true)]); boat.add(hull);
  // carpeted deck with hatch lids, rod locker and livewell outlines
  const deckTex = (() => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 1024; const g = c.getContext('2d');
    g.fillStyle = LAKE.salt ? '#d8d8d2' : '#3b4048'; g.fillRect(0, 0, 512, 1024);
    let s = 5; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 26000; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.03 + r() * 0.05})`; g.fillRect(r() * 512, r() * 1024, 2, 2); }
    // deck x -1.15..1.15 -> 0..512, deck z -3.2 (stern, bottom) .. 2.9 (bow, top) -> 1024..0
    const X = (x) => (x + 1.15) / 2.3 * 512, Z = (z) => (1 - (z + 3.2) / 6.1) * 1024;
    const lid = (x0, z0, x1, z1) => { g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 4; g.strokeRect(X(x0), Z(z1), X(x1) - X(x0), Z(z0) - Z(z1)); g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 2; g.strokeRect(X(x0) + 3, Z(z1) + 3, X(x1) - X(x0) - 6, Z(z0) - Z(z1) - 6); g.fillStyle = '#a8adb3'; g.fillRect((X(x0) + X(x1)) / 2 - 10, Z(z0) - 12, 20, 6); };
    lid(-0.75, 1.0, -0.1, 2.4); lid(0.1, 1.0, 0.75, 2.4); lid(-0.3, 2.45, 0.3, 2.85); // front lockers
    lid(-0.967, -2.606, -0.5, -2.074); lid(0.5, -2.606, 0.967, -2.074); // livewells
    lid(-0.35, -1.95, 0.35, -1.45); lid(-0.9, 0.35, -0.45, 0.85);
    const t = new THREE.CanvasTexture(c); t.colorSpace = SRGB; t.anisotropy = 8; return t;
  })();
  const deckM = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, map: deckTex, normalMap: carpetN, normalScale: new THREE.Vector2(0.6, 0.6) }); deckM.name = 'Deck_carpet';
  const deckG = new THREE.ShapeGeometry(shape, 40).rotateX(-Math.PI / 2);
  { const p = deckG.attributes.position, uv = deckG.attributes.uv; for (let k = 0; k < p.count; k++) uv.setXY(k, (p.getX(k) + 1.15) / 2.3, (p.getZ(k) + 3.2) / 6.1); }
  const deck = new THREE.Mesh(deckG, deckM); deck.position.y = 0.37; deck.scale.set(0.9, 1, 0.94); boat.add(deck);
  const stripeM = new THREE.MeshPhysicalMaterial({ color: 0xd8b04a, roughness: 0.2, metalness: 0.9, clearcoat: 1 });
  // gunwale rub rail
  const railPts = []; for (let i = 0; i <= 80; i++) { const u = i / 80, S = section(u); railPts.push(new THREE.Vector3(S.pts[9][0] + 0.012, S.pts[9][1] - 0.01, S.z)); }
  for (let i = 80; i >= 0; i--) { const u = i / 80, S = section(u); railPts.push(new THREE.Vector3(-S.pts[9][0] - 0.012, S.pts[9][1] - 0.01, S.z)); }
  const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts, false), 240, 0.022, 8, false), new THREE.MeshPhysicalMaterial({ color: 0x0c0c0e, roughness: 0.35, clearcoat: 0.6 }));
  boat.add(rail);
  // worn vinyl: smoother, shinier patches where he sits and grips, duller in the creases
  const wearR = (() => { const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const g = c.getContext('2d'); g.fillStyle = 'rgb(150,150,150)'; g.fillRect(0, 0, N, N);
    let s = 7; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 90; i++) { const x = r() * N, y = r() * N, rad = 8 + r() * 40, v = r() < 0.55 ? 95 : 190, gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(${v},${v},${v},${0.25 + r() * 0.3})`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; })();
  const seatM = new THREE.MeshPhysicalMaterial({ color: 0x23262b, roughness: 0.92, roughnessMap: wearR, clearcoat: 0.3, sheen: 0.4, normalMap: carpetN, normalScale: new THREE.Vector2(0.25, 0.25) }); seatM.name = 'Deck_vinyl';
  const rb = (w, h, d, r, mat, x, y, z) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, r), mat); m.position.set(x, y, z); boat.add(m); return m; };
  // driver and passenger consoles: hull-colour pods with a black dash, gauges and a wrap-around windshield
  const dashM = new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.55 }), gaugeM = new THREE.MeshStandardMaterial({ color: 0xf2f2ea, roughness: 0.3, emissive: 0x222222 }), bezelM = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 1, roughness: 0.2 });
  for (const sx of [1, -1]) {
    // molded console pod: a side profile with a rounded nose and a dash that slopes down toward the driver,
    // extruded with soft bevelled edges and tapered toward the top so it reads as one fibreglass moulding
    const prof = new THREE.Shape();
    prof.moveTo(-0.3, 0.36); prof.lineTo(-0.31, 0.84); prof.quadraticCurveTo(-0.315, 0.97, -0.27, 0.985);
    prof.quadraticCurveTo(-0.06, 1.06, 0.06, 1.085); prof.bezierCurveTo(0.22, 1.11, 0.33, 1.02, 0.33, 0.86);
    prof.bezierCurveTo(0.335, 0.62, 0.31, 0.44, 0.27, 0.36); prof.lineTo(-0.3, 0.36);
    const pg = new THREE.ExtrudeGeometry(prof, { depth: 0.6, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.045, bevelSegments: 5, curveSegments: 18, steps: 1 });
    pg.translate(0, 0, -0.3); pg.rotateY(-Math.PI / 2);
    const pp = pg.attributes.position;
    for (let k = 0; k < pp.count; k++) { const y = pp.getY(k), t = Math.max(0, (y - 0.4) / 0.7); pp.setX(k, pp.getX(k) * (1 - 0.16 * t * t)); }
    pg.computeVertexNormals();
    const pod = new THREE.Mesh(pg, flake); pod.position.set(sx * 0.55, 0, -0.2); boat.add(pod);
    const rub = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 6, 40), stripeM); rub.scale.set(0.37, 0.33, 1); rub.rotation.x = Math.PI / 2; rub.position.set(sx * 0.55, 0.5, -0.21); boat.add(rub); // a pinstripe round the pod
    const dash = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.03, 0.4, 2, 0.012), dashM); dash.position.set(sx * 0.55, 1.03, -0.36); dash.rotation.x = -0.36; boat.add(dash);
    if (sx > 0) for (const gx of [-0.2, 0.2]) {
      // a real dial: white ticks round a black face (the tach gets a red zone), and a red needle that the game swings with revs and speed
      const dc = document.createElement('canvas'); dc.width = dc.height = 128; const dg = dc.getContext('2d');
      dg.fillStyle = '#0d0e10'; dg.fillRect(0, 0, 128, 128); dg.translate(64, 64);
      for (let k = 0; k <= 40; k++) { const a = -2.36 + k / 40 * 4.72, big = k % 5 === 0; dg.strokeStyle = gx < 0 && k > 32 ? '#e0281e' : '#f2f2ea'; dg.lineWidth = big ? 3 : 1.4;
        dg.beginPath(); dg.moveTo(Math.sin(a) * (big ? 40 : 46), -Math.cos(a) * (big ? 40 : 46)); dg.lineTo(Math.sin(a) * 54, -Math.cos(a) * 54); dg.stroke(); }
      if (gx < 0) { dg.strokeStyle = '#e0281e'; dg.lineWidth = 4; dg.beginPath(); dg.arc(0, 0, 57, -Math.PI / 2 + 1.7, -Math.PI / 2 + 2.36); dg.stroke(); }
      dg.fillStyle = '#f2f2ea'; dg.font = 'bold 13px Arial, sans-serif'; dg.textAlign = 'center'; dg.fillText(gx < 0 ? 'RPM' : 'MPH', 0, 26);
      const dtx = new THREE.CanvasTexture(dc); dtx.colorSpace = THREE.SRGBColorSpace;
      const faceM = [gaugeM, new THREE.MeshStandardMaterial({ map: dtx, roughness: 0.3, emissive: 0xffffff, emissiveMap: dtx, emissiveIntensity: 0.18 }), gaugeM];
      const gface = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 20), faceM); gface.position.set(sx * 0.55 + gx, 1.05, -0.4); gface.rotation.x = -0.36; boat.add(gface);
      const piv = new THREE.Group(); piv.position.y = 0.0068; gface.add(piv);
      const nd = new THREE.Mesh(new THREE.BoxGeometry(0.0035, 0.0018, 0.036).translate(0, 0, 0.014), new THREE.MeshBasicMaterial({ color: 0xff3020 })); piv.add(nd);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.004, 10), new THREE.MeshStandardMaterial({ color: 0x222226, metalness: 0.6, roughness: 0.4 })); hub.position.y = 0.0075; gface.add(hub);
      (boat.userData.gauges || (boat.userData.gauges = [])).push(piv); (boat.userData.gaugeMats || (boat.userData.gaugeMats = [])).push(faceM[1]);
      const gb = new THREE.Mesh(new THREE.TorusGeometry(0.047, 0.008, 6, 20), bezelM); gb.position.copy(gface.position); gb.position.y += 0.008; gb.rotation.x = Math.PI / 2 - 0.36; boat.add(gb);
    }
    if (sx < 0) { const gr = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.012, 6, 20, Math.PI), bezelM); gr.position.set(sx * 0.55, 1.06, -0.18); gr.rotation.set(-0.35, 0, 0); boat.add(gr); } // grab rail
  }
  const wsM = new THREE.MeshPhysicalMaterial({ color: 0x405060, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.4, side: THREE.DoubleSide, clearcoat: 1 });
  // rain on the windshields: beads stuck to the acrylic and a few running down in wiggly trails
  wsM.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime; sh.uniforms.uRainK = U.uRainK;
    sh.vertexShader = 'varying vec2 vWs;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWs = uv;');
    sh.fragmentShader = 'uniform float uTime, uRainK;\nvarying vec2 vWs;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (uRainK > 0.02) { vec2 q = vWs * vec2(150.0, 30.0), id = floor(q), f = fract(q) - 0.5; float h = fract(sin(dot(id, vec2(127.1, 311.7))) * 43758.5453);
        float bead = (1.0 - smoothstep(0.18, 0.3, length(f - (vec2(h, fract(h * 9.3)) - 0.5) * 0.4))) * step(fract(h * 5.7), uRainK * 0.55);
        float col = floor(vWs.x * 46.0), hc = fract(sin(col * 91.7) * 4375.85), on = step(hc, uRainK * 0.35);
        float head = fract(-uTime * (0.08 + hc * 0.12) + hc * 7.0), xw = fract(vWs.x * 46.0) - 0.5 - sin(vWs.y * 31.0 + hc * 9.0) * 0.12;
        float trail = on * (1.0 - smoothstep(0.08, 0.16, abs(xw))) * smoothstep(head - 0.35, head, vWs.y) * (1.0 - smoothstep(head, head + 0.02, vWs.y));
        float drop = max(bead, trail * 0.8); totalEmissiveRadiance += vec3(0.25, 0.29, 0.33) * drop; diffuseColor.a = min(1.0, diffuseColor.a + drop * 0.35); }`);
  };
  wsM.customProgramCacheKey = () => 'windshield-rain';
  const ws = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 24, 1, true, -0.95, 1.9), wsM);
  ws.position.set(0.55, 1.2, -0.27); ws.rotation.x = -0.32; boat.add(ws);
  const ws2 = ws.clone(); ws2.position.x = -0.55; boat.add(ws2);
  const scrBezel = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.22, 0.05, 3, 0.02), new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.5 }));
  scrBezel.position.set(0.55, 1.13, -0.38); scrBezel.rotation.x = -0.55; boat.add(scrBezel);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.18), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  screen.position.set(0.55, 1.13, -0.38); screen.rotation.set(-0.55, Math.PI, 0); screen.translateZ(0.027); boat.add(screen);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.015, 8, 24), seatM); wheel.position.set(0.5, 1.15, -0.55); wheel.rotation.x = -0.7; boat.add(wheel);
  { // wheel detail: a centre hub with three spokes; switches, a throttle and a glove box
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.04, 0.03, 18), dashM); hub.rotation.x = Math.PI / 2; wheel.add(hub);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), bezelM); cap.rotation.x = Math.PI / 2; cap.position.z = 0.012; wheel.add(cap);
    for (let k = 0; k < 3; k++) {
      const a = -Math.PI / 2 + k * Math.PI * 2 / 3, sp = new THREE.Mesh(new THREE.CapsuleGeometry(0.008, 0.085, 4, 8), seatM);
      sp.position.set(Math.cos(a) * 0.078, Math.sin(a) * 0.078, 0); sp.rotation.z = a + Math.PI / 2; wheel.add(sp);
    }
    // rocker switch panel on the driver's dash, left of the gauges
    const swM = new THREE.MeshStandardMaterial({ color: 0x1c1d21, roughness: 0.4 }), ledM = new THREE.MeshBasicMaterial({ color: 0x4cff7a });
    const panel = new THREE.Mesh(new RoundedBoxGeometry(0.2, 0.012, 0.07, 2, 0.005), dashM); panel.position.set(0.31, 1.025, -0.47); panel.rotation.x = -0.36; boat.add(panel);
    for (let k = 0; k < 5; k++) {
      const r = new THREE.Mesh(new RoundedBoxGeometry(0.026, 0.016, 0.042, 2, 0.006), swM); r.position.set(0.25 + k * 0.032, 1.033, -0.468); r.rotation.x = -0.36 + (k % 2 ? 0.25 : -0.25); boat.add(r);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.004, 0.006), ledM); led.position.set(0.25 + k * 0.032, 1.044, -0.455); led.rotation.x = -0.36; boat.add(led);
    }
    // throttle and shift binnacle on the outboard side of the driver's pod: a rounded box, a curved lever and a black knob
    const bin = new THREE.Mesh(new RoundedBoxGeometry(0.09, 0.15, 0.16, 3, 0.03), dashM); bin.position.set(0.93, 0.83, -0.42); boat.add(bin);
    const lever = new THREE.Group(); lever.position.set(0.97, 0.86, -0.42); lever.rotation.x = 0.45; boat.add(lever);
    const lc = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.025, 0.07, 0), new THREE.Vector3(0.03, 0.15, 0.01), new THREE.Vector3(0.02, 0.21, 0.03)]);
    lever.add(new THREE.Mesh(new THREE.TubeGeometry(lc, 12, 0.009, 8), bezelM));
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 10), dashM); knob.scale.set(1.25, 0.8, 1); knob.position.set(0.02, 0.22, 0.03); lever.add(knob);
    boat.userData.throttle = lever;
    // glove box door on the passenger pod, facing the seat: a raised moulded lid with a chrome latch
    const gb = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.22, 0.02, 3, 0.008), flake); gb.position.set(-0.55, 0.66, -0.548); gb.scale.z = 1; boat.add(gb);
    const latch = new THREE.Mesh(new RoundedBoxGeometry(0.07, 0.022, 0.016, 2, 0.006), bezelM); latch.position.set(-0.55, 0.74, -0.561); boat.add(latch);
  }
  // bow graph: a second fish finder on a swivel mount by the trolling motor, angled up at the angler on the front deck
  const bowScreen = (() => {
    const g = new THREE.Group(); g.position.set(-0.32, 0.37, 2.42); boat.add(g);
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.45, metalness: 0.3 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.03, 20), dark); base.position.y = 0.015; g.add(base);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.22, 12), dark); arm.position.y = 0.14; g.add(arm);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.026, 14, 10), dark); ball.position.y = 0.26; g.add(ball);
    const head = new THREE.Group(); head.position.y = 0.3; head.rotation.set(0.5, -0.55, 0, 'YXZ'); g.add(head); // screen tilted up and turned toward the deck
    const bz = new THREE.Mesh(new RoundedBoxGeometry(0.27, 0.18, 0.045, 3, 0.018), dark); head.add(bz);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.235, 0.14), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })); scr.position.z = -0.0235; scr.rotation.y = Math.PI; head.add(scr);
    return scr;
  })();
  // the starboard livewell: a hinged lid over a well of water, opened when a keeper goes in
  {
    const W = 0.21, D = 0.25, cx = 0.66, cz = -2.2, r = 0.04;
    const rect = (w, d, rr) => { const sh = new THREE.Shape(); sh.moveTo(-w + rr, -d); sh.lineTo(w - rr, -d); sh.quadraticCurveTo(w, -d, w, -d + rr); sh.lineTo(w, d - rr); sh.quadraticCurveTo(w, d, w - rr, d); sh.lineTo(-w + rr, d); sh.quadraticCurveTo(-w, d, -w, d - rr); sh.lineTo(-w, -d + rr); sh.quadraticCurveTo(-w, -d, -w + rr, -d); return sh; };
    const well = new THREE.Group(); well.position.set(cx, 0.37, cz); boat.add(well);
    const linerS = rect(W, D, r), linerG = new THREE.ShapeGeometry(linerS, 6); linerG.rotateX(-Math.PI / 2); linerG.translate(0, 0.0012, 0);
    const liner = new THREE.Mesh(linerG, new THREE.MeshStandardMaterial({ color: 0xe9ebe8, roughness: 0.35 })); well.add(liner);
    const waterG = new THREE.ShapeGeometry(rect(W - 0.03, D - 0.03, r * 0.7), 6); waterG.rotateX(-Math.PI / 2); waterG.translate(0, 0.0018, 0);
    const waterM = new THREE.MeshPhysicalMaterial({ color: 0x0f3a34, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.05 });
    // the aerator is running: a churn of white bubbles in the back corner and little ripples rolling out across the well
    waterM.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = U.uTime;
      sh.vertexShader = 'varying vec3 vWl;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWl = position;');
      sh.fragmentShader = 'uniform float uTime;\nvarying vec3 vWl;\n' + sh.fragmentShader
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          { vec2 a = vWl.xz - vec2(-0.14, -0.18); float d = length(a); vec2 g = (a / max(d, 1e-3)) * cos(d * 140.0 - uTime * 9.0) * 0.18 * exp(-d * 6.0) + vec2(sin(vWl.z * 90.0 + uTime * 3.0), cos(vWl.x * 80.0 - uTime * 2.6)) * 0.04;
            normal = normalize(normal + (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz); }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          { vec2 a = vWl.xz - vec2(-0.14, -0.18); float d = length(a); vec2 q = vWl.xz * 260.0 + vec2(0.0, uTime * 3.0); vec2 c = fract(q) - 0.5; float h = fract(sin(dot(floor(q), vec2(12.9898, 78.233))) * 43758.5453);
            float bub = (1.0 - smoothstep(0.2, 0.36, length(c))) * step(0.55, fract(h + uTime * 0.7)) * (1.0 - smoothstep(0.02, 0.075, d));
            float foam = (1.0 - smoothstep(0.0, 0.045, d)) * (0.55 + 0.45 * sin(uTime * 13.0 + h * 6.0));
            totalEmissiveRadiance += vec3(0.55, 0.62, 0.6) * max(bub, foam * 0.6); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.82, 0.8), max(bub, foam) * 0.5); }`);
    };
    waterM.customProgramCacheKey = () => 'livewell-aerator';
    const water = new THREE.Mesh(waterG, waterM); well.add(water);
    liner.visible = water.visible = false;
    // the lid hinges on its back edge
    const hinge = new THREE.Group(); hinge.position.set(0, 0.004, -D); well.add(hinge);
    const lg = new THREE.ExtrudeGeometry(rect(W + 0.012, D + 0.012, r), { depth: 0.014, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 6 });
    lg.rotateX(-Math.PI / 2); lg.translate(0, 0, D); lg.computeVertexNormals();
    const lidM = new THREE.MeshStandardMaterial({ color: LAKE.salt ? 0xd8d8d2 : 0x3b4048, roughness: 0.95, normalMap: carpetN, normalScale: new THREE.Vector2(0.5, 0.5) });
    const lidMesh = new THREE.Mesh(lg, lidM); lidMesh.castShadow = true; lidMesh.receiveShadow = true; hinge.add(lidMesh);
    const under = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, D * 2).rotateX(Math.PI / 2).translate(0, -0.001, D), new THREE.MeshStandardMaterial({ color: 0xdedfdc, roughness: 0.5 })); hinge.add(under);
    const latch = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.006, 14), new THREE.MeshStandardMaterial({ color: 0xa8adb3, metalness: 0.8, roughness: 0.3 })); latch.position.set(0, 0.02, 2 * D - 0.05); hinge.add(latch);
    boat.userData.well = { group: well, hinge, liner, water, cx, cz };
  }
  // deck hatches: rod lockers and storage lids picked out with a seam and a flush latch, like a real casting deck
  { const seamM = new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.8 }), hatches = [];
    const rr = (w, d, r) => { const sh = new THREE.Shape(); sh.moveTo(-w + r, -d); sh.lineTo(w - r, -d); sh.quadraticCurveTo(w, -d, w, -d + r); sh.lineTo(w, d - r); sh.quadraticCurveTo(w, d, w - r, d); sh.lineTo(-w + r, d); sh.quadraticCurveTo(-w, d, -w, d - r); sh.lineTo(-w, -d + r); sh.quadraticCurveTo(-w, -d, -w + r, -d); return sh; };
    for (const [x, z, w, d] of [[0, 0.95, 0.42, 0.26], [0.5, 1.35, 0.09, 0.62], [-0.5, 1.35, 0.09, 0.62], [0, -2.62, 0.38, 0.16]]) {
      const outer = rr(w, d, 0.06), inner = rr(w - 0.014, d - 0.014, 0.05); outer.holes.push(inner);
      const g = new THREE.ShapeGeometry(outer, 6); g.rotateX(-Math.PI / 2); g.translate(x, 0.374, z); hatches.push(g);
      const latch = new THREE.CircleGeometry(0.022, 14); latch.rotateX(-Math.PI / 2); latch.translate(x, 0.375, z + (Math.abs(x) > 0.1 ? d - 0.08 : -d + 0.05)); hatches.push(latch);
    }
    const hm = new THREE.Mesh(mergeGeometries(hatches), seamM); hm.receiveShadow = true; boat.add(hm);
    // stainless hardware: barrel hinges on the far edge of every lid, a raised ring round each latch, and pop-up cleats on the gunwales
    const ssM = new THREE.MeshStandardMaterial({ color: 0xd0d4d8, metalness: 1, roughness: 0.22 }), hw = [];
    for (const [x, z, w, d] of [[0, 0.95, 0.42, 0.26], [0.5, 1.35, 0.09, 0.62], [-0.5, 1.35, 0.09, 0.62], [0, -2.62, 0.38, 0.16]]) {
      const side = Math.abs(x) > 0.1, lz = z + (side ? d - 0.08 : -d + 0.05);
      const ringG = new THREE.TorusGeometry(0.024, 0.004, 6, 18); ringG.rotateX(Math.PI / 2); ringG.translate(x, 0.377, lz); hw.push(ringG);
      const hz = z + (side ? -d + 0.01 : d - 0.01), hx = side ? [x] : [x - w * 0.55, x + w * 0.55];
      for (const cx of (side ? [x] : hx)) for (const dz of side ? [0, -0.0] : [0]) {
        const b = new THREE.CapsuleGeometry(0.006, side ? 0.05 : 0.06, 2, 8); b.rotateZ(Math.PI / 2); b.translate(cx, 0.379, hz + dz); hw.push(b);
        const leaf = new THREE.BoxGeometry(side ? 0.06 : 0.07, 0.002, 0.024); leaf.translate(cx, 0.3755, hz + (side ? 0.014 : -0.014)); hw.push(leaf);
      }
    }
    for (const z of [2.25, -2.35]) for (const sx of [-1, 1]) { // pop-up cleats, flush with the gunwale cap
      const x = sx * (beam(z) / 1.1 - 0.1);
      const base = new THREE.CapsuleGeometry(0.012, 0.09, 3, 10); base.rotateX(Math.PI / 2); base.scale(1.2, 0.35, 1); base.translate(x, 0.382, z); hw.push(base);
      const horn = new THREE.CapsuleGeometry(0.007, 0.11, 3, 8); horn.rotateX(Math.PI / 2); horn.translate(x, 0.4, z); hw.push(horn);
      for (const dz of [-0.025, 0.025]) { const post = new THREE.CylinderGeometry(0.006, 0.008, 0.02, 8); post.translate(x, 0.39, z + dz); hw.push(post); }
    }
    const hwM = new THREE.Mesh(mergeGeometries(hw.map((g) => { g = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g; })), ssM); boat.add(hwM); }
  // bucket seats: a soft cushion with a raised front edge, a curved back that wraps round the hips, piping and a pedestal
  const cushG = (() => {
    const sh = new THREE.Shape(), w = 0.23, d = 0.22, r = 0.08;
    sh.moveTo(-w + r, -d); sh.lineTo(w - r, -d); sh.quadraticCurveTo(w, -d, w, -d + r); sh.lineTo(w, d - r); sh.quadraticCurveTo(w, d, w - r, d); sh.lineTo(-w + r, d); sh.quadraticCurveTo(-w, d, -w, d - r); sh.lineTo(-w, -d + r); sh.quadraticCurveTo(-w, -d, -w + r, -d);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.035, bevelSegments: 4, curveSegments: 8, steps: 1 });
    g.rotateX(-Math.PI / 2); const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const x = p.getX(k), y = p.getY(k), z = p.getZ(k); if (y > 0.03) p.setY(k, y - 0.025 * (1 - (x / 0.27) ** 2) * (1 - ((z - 0.02) / 0.27) ** 2) + (z > 0.12 ? (z - 0.12) * 0.25 : 0) + 0.024 * Math.pow(Math.min(1, Math.abs(x) / 0.25), 4)); }
    g.computeVertexNormals(); return g;
  })();
  // seat back: a wrapped shell with rounded shoulders, a lumbar swell, a top that rolls back and side wings that hug the ribs
  const shapeBack = (g, pleat) => {
    g.rotateX(-Math.PI / 2); g.translate(0, 0, 0.37);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), h = p.getY(k), z = p.getZ(k), v = Math.min(1, Math.max(0, h / 0.36)), xn = Math.min(1, Math.abs(x) / 0.4);
      const sm = v * v * (3 - 2 * v), top = sm * sm;
      let hh = h * (1 - 0.24 * xn * xn * top) - 0.05 * Math.pow(xn, 4) * top;
      // radial direction toward the sitter (the arc's centre sits in front of the seat)
      const dx = -x, dz = 0.37 - z, dl = Math.hypot(dx, dz) || 1;
      let push = 0.022 * Math.sin(Math.PI * Math.min(1, v * 1.15)) * (1 - xn * xn) - 0.035 * v * v + 0.025 * Math.max(0, xn - 0.6) / 0.4 * (0.4 + 0.6 * Math.sin(Math.PI * v));
      if (pleat && dl < 0.335) push += 0.0045 * Math.pow(Math.abs(Math.sin(hh * Math.PI / 0.052)), 0.5);
      p.setXYZ(k, x + dx / dl * push, hh, z + dz / dl * push);
    }
    g.computeVertexNormals(); return g;
  };
  const backG = (() => {
    const sh = new THREE.Shape(), R0 = 0.34, R1 = 0.4, a0 = Math.PI / 2 - 0.72, a1 = Math.PI / 2 + 0.72;
    sh.absarc(0, 0, R1, a0, a1, false); sh.absarc(0, 0, R0, a1, a0, true);
    return shapeBack(new THREE.ExtrudeGeometry(sh, { depth: 0.36, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 4, curveSegments: 14, steps: 6 }), false);
  })();
  // pleated insert panel in a lighter grey, stitched into the front of the back
  const insertG = (() => {
    const sh = new THREE.Shape(), R0 = 0.327, R1 = 0.337, a0 = Math.PI / 2 - 0.46, a1 = Math.PI / 2 + 0.46;
    sh.absarc(0, 0, R1, a0, a1, false); sh.absarc(0, 0, R0, a1, a0, true);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.24, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 1, curveSegments: 12, steps: 14 });
    g.translate(0, 0, 0.05); return shapeBack(g, true);
  })();
  const insertM = seatM.clone(); insertM.color.setHex(0x565c66); insertM.roughness = 0.7;
  const pedM = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.25 });
  for (const [x, z] of [[0.55, -1.05], [-0.55, -1.05], [0, -2.25], [0, 1.6]]) {
    const seat = new THREE.Group(); seat.position.set(x, 0, z); if (z < -2) seat.rotation.y = Math.PI; boat.add(seat); // driver and bow seats face forward, the stern seat faces aft
    const c = new THREE.Mesh(cushG, seatM); c.position.y = 0.8; seat.add(c);
    const b = new THREE.Mesh(backG, seatM); b.position.set(0, 0.93, -0.22); b.rotation.x = -0.12; seat.add(b);
    const ins = new THREE.Mesh(insertG, insertM); ins.position.copy(b.position); ins.rotation.copy(b.rotation); seat.add(ins);
    const pipe = new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.008, 5, 36), stripeM); pipe.scale.set(1, 0.95, 1); pipe.rotation.x = Math.PI / 2; pipe.position.y = 0.86; seat.add(pipe);
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.46, 12), pedM); p.position.y = 0.57; seat.add(p);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.03, 20), pedM); foot.position.y = 0.385; seat.add(foot);
  }
  // ---- outboard: tapered cowl, chaps, midsection, anti-cavitation plate, torpedo gearcase, skeg and a three-blade prop ----
  const motor = new THREE.Group();
  const cowlM = new THREE.MeshPhysicalMaterial({ color: 0x0a0a0c, roughness: 0.15, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 });
  const lowerM = new THREE.MeshPhysicalMaterial({ color: 0x15161a, roughness: 0.3, metalness: 0.4, clearcoat: 0.6 });
  const propM = new THREE.MeshPhysicalMaterial({ color: 0xc8ccd2, roughness: 0.12, metalness: 1, clearcoat: 1, side: THREE.DoubleSide });
  {
    // cowling: a sculpted side profile (tall rounded back, top sloping toward the boat), narrowing as it rises
    const cs = new THREE.Shape(); cs.moveTo(0.33, 0.32); cs.lineTo(0.36, 0.55); cs.quadraticCurveTo(0.37, 0.78, 0.23, 0.86); cs.quadraticCurveTo(0.0, 0.96, -0.24, 0.95);
    cs.quadraticCurveTo(-0.4, 0.93, -0.4, 0.74); cs.lineTo(-0.38, 0.42); cs.quadraticCurveTo(-0.37, 0.32, -0.28, 0.32); cs.lineTo(0.33, 0.32);
    // the profile sets the fore-and-aft reach at each height; each level is a rounded super-ellipse so the sides bulge
    // and the top rolls over smoothly, rather than two flat side panels with a bevel round them
    const outline = cs.getSpacedPoints(600), span = (y) => { let lo = 9, hi = -9; for (let i = 0; i < outline.length - 1; i++) { const p0 = outline[i], p1 = outline[i + 1]; if ((p0.y - y) * (p1.y - y) <= 0 && p0.y !== p1.y) { const x = p0.x + (p1.x - p0.x) * (y - p0.y) / (p1.y - p0.y); lo = Math.min(lo, x); hi = Math.max(hi, x); } } return hi > lo ? [lo, hi] : null; };
    const yB = 0.27, yT = 0.995, NL = 30, NA = 44, pad = 0.06, cw = (y) => 0.275 * (1 - 0.22 * Math.pow(Math.max(0, (y - 0.3) / 0.66), 2));
    const cP = [], cI = [], ring = (y, k2) => { // k2 shrinks the ring toward the top
      const sp = span(Math.min(y, 0.945)) || [-0.05, 0.05], zc = (sp[0] + sp[1]) / 2, hz = ((sp[1] - sp[0]) / 2 + pad) * k2, hx = cw(y) * k2;
      for (let j = 0; j < NA; j++) { const th = j / NA * Math.PI * 2, c = Math.cos(th), sn = Math.sin(th), e = 2 / 2.6; cP.push(Math.sign(sn) * Math.pow(Math.abs(sn), e) * hx, y, (zc + Math.sign(c) * Math.pow(Math.abs(c), e) * hz)); }
    };
    for (let l = 0; l <= NL; l++) {
      const u = l / NL, y = yB + (yT - yB) * (1 - Math.pow(1 - u, 1.6)), top = Math.max(0, (y - 0.86) / (yT - 0.86));
      ring(y, Math.sqrt(Math.max(0.0001, 1 - top * top)) * (u < 0.04 ? 0.93 + u * 1.75 : 1));
    }
    for (let l = 0; l < NL; l++) for (let j = 0; j < NA; j++) { const a0 = l * NA + j, a1 = l * NA + (j + 1) % NA; cI.push(a0, a1, a0 + NA, a1, a1 + NA, a0 + NA); }
    { const c0 = cP.length / 3, last = NL * NA; let cx = 0, cz = 0; for (let j = 0; j < NA; j++) { cx += cP[(last + j) * 3]; cz += cP[(last + j) * 3 + 2]; } cP.push(cx / NA, yT + 0.004, cz / NA); for (let j = 0; j < NA; j++) cI.push(last + j, last + (j + 1) % NA, c0); }
    const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(cP, 3)); cg.setIndex(cI); cg.computeVertexNormals();
    const cowl = new THREE.Mesh(cg, cowlM); motor.add(cowl);
    // decal stripes that follow the curve of the hood: ribbons lifted just off the surface along each side
    const ribbon = (y0, h, frac) => {
      const P = [], I = [], vC = new THREE.Vector3(), cnt = (NA / 4) | 0;
      for (const sx of [-1, 1]) for (const yy of [y0 - h / 2, y0 + h / 2]) {
        const sp = span(yy), zc = (sp[0] + sp[1]) / 2, hz = (sp[1] - sp[0]) / 2 + pad, hx = cw(yy) + 0.003;
        for (let j = 0; j <= cnt; j++) { const th = Math.PI / 2 + (j / cnt - 0.5) * Math.PI * frac, c = Math.cos(th), sn = Math.sin(th), e = 2 / 2.6; P.push(sx * Math.pow(Math.abs(sn), e) * hx, yy, (zc + Math.sign(c) * Math.pow(Math.abs(c), e) * (hz + 0.003))); }
      }
      for (let s2 = 0; s2 < 2; s2++) { const o = s2 * 2 * (cnt + 1); for (let j = 0; j < cnt; j++) { const a0 = o + j, b0 = o + cnt + 1 + j; I.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals();
      const m = new THREE.Mesh(g, stripeM.clone()); m.material.side = THREE.DoubleSide; motor.add(m);
    };
    ribbon(0.58, 0.07, 0.62); ribbon(0.48, 0.02, 0.5);
    // lower cowl (chaps) flaring out a little, with a dark parting seam between the two halves
    const ls = new THREE.Shape(); ls.moveTo(0.36, 0.14); ls.lineTo(0.37, 0.3); ls.lineTo(-0.36, 0.3); ls.quadraticCurveTo(-0.4, 0.22, -0.34, 0.14); ls.lineTo(0.36, 0.14);
    const lg2 = new THREE.ExtrudeGeometry(ls, { depth: 0.42, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.03, bevelSegments: 5, curveSegments: 8 }); lg2.translate(0, 0, -0.21); lg2.rotateY(-Math.PI / 2);
    { const lp = lg2.attributes.position; for (let k = 0; k < lp.count; k++) { const t = (lp.getY(k) - 0.1) / 0.24; lp.setX(k, lp.getX(k) * (0.92 + 0.08 * Math.min(1, Math.max(0, t)))); } }
    lg2.computeVertexNormals(); motor.add(new THREE.Mesh(lg2, lowerM));
    const seam = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 6, 48), new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.6 })); seam.rotation.x = Math.PI / 2; seam.scale.set(0.3, 0.41, 1); seam.position.set(0, 0.315, -0.01); motor.add(seam);
    // air intake grille on the back of the hood
    const vs = new THREE.Shape(); vs.moveTo(-0.11, -0.04); vs.lineTo(0.11, -0.04); vs.quadraticCurveTo(0.14, -0.04, 0.14, 0.0); vs.lineTo(0.12, 0.04); vs.lineTo(-0.12, 0.04); vs.lineTo(-0.14, 0); vs.quadraticCurveTo(-0.14, -0.04, -0.11, -0.04);
    const vg = new THREE.ExtrudeGeometry(vs, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2 }); vg.computeVertexNormals();
    const vent = new THREE.Mesh(vg, new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.85 })); vent.position.set(0, 0.84, -0.435); vent.rotation.x = 0.45; vent.rotation.y = Math.PI; motor.add(vent);
    for (let i = -2; i <= 2; i++) { const sl = new THREE.Mesh(new THREE.CapsuleGeometry(0.004, 0.2, 2, 6), lowerM); sl.rotation.z = Math.PI / 2; sl.position.set(0, 0.84 + i * 0.013, -0.452 - i * 0.006); sl.rotation.x = 0.45; motor.add(sl); }
    // (side stripes are the ribbons above)
    // midsection and lower leg: streamlined foil sections, fat and round at the front, tapering to a thin trailing edge
    const foil = (chord, thick, z0) => { const sh = new THREE.Shape(), N = 14, pts = [];
      for (let i = 0; i <= N; i++) { const t = i / N, yt = 5 * thick * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4); pts.push([z0 - t * chord, yt]); }
      sh.moveTo(pts[0][1], pts[0][0]); for (const [z, y] of pts) sh.lineTo(y, z); for (let i = N; i >= 0; i--) sh.lineTo(-pts[i][1], pts[i][0]); return sh; };
    const foilMesh = (chord, thick, z0, y0, h) => { const g = new THREE.ExtrudeGeometry(foil(chord, thick, z0), { depth: h, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 3, curveSegments: 4 }); g.rotateX(Math.PI / 2); g.translate(0, y0 + h, 0); g.computeVertexNormals(); return new THREE.Mesh(g, lowerM); };
    const mid = foilMesh(0.36, 0.17 / 0.36 * 0.36 * 1.2, 0.16, -0.43, 0.6); mid.scale.x = 0.95; motor.add(mid);
    const plate = new THREE.Mesh(new RoundedBoxGeometry(0.38, 0.025, 0.46, 2, 0.01), lowerM); plate.position.set(0, -0.46, -0.04); motor.add(plate);
    const leg = foilMesh(0.3, 0.11, 0.13, -0.7, 0.22); motor.add(leg);
    const gc = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.3, 6, 16), lowerM); gc.rotation.x = Math.PI / 2; gc.position.set(0, -0.72, -0.02); motor.add(gc);
    const skegS = new THREE.Shape([new THREE.Vector2(0.12, 0), new THREE.Vector2(-0.12, 0), new THREE.Vector2(-0.1, -0.16), new THREE.Vector2(0.02, -0.17)]);
    const skeg = new THREE.Mesh(new THREE.ExtrudeGeometry(skegS, { depth: 0.018, bevelEnabled: false }), lowerM); skeg.rotation.y = Math.PI / 2; skeg.position.set(-0.009, -0.76, -0.02); motor.add(skeg);
    const prop = new THREE.Group(); prop.position.set(0, -0.72, -0.24); motor.add(prop); prop.name = 'prop';
    prop.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.1, 14).rotateX(Math.PI / 2), propM));
    for (let i = 0; i < 3; i++) {
      const bg = new THREE.CircleGeometry(0.14, 12, -0.6, 1.2); const bp = bg.attributes.position;
      for (let k = 0; k < bp.count; k++) { const x = bp.getX(k), y = bp.getY(k), r = Math.hypot(x, y); bp.setZ(k, Math.atan2(y, x) * 0.09 * r * 6); }
      bg.computeVertexNormals(); const bl = new THREE.Mesh(bg, propM); bl.rotation.z = i * 2.094; prop.add(bl);
    }
    const bracket = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.34, 0.16, 2, 0.04), lowerM); bracket.position.set(0, 0.1, 0.36); motor.add(bracket);
  }
  bakeGroup(motor); motor.position.set(0, 0, -3.3); boat.add(motor);
  // ---- trolling motor on the bow: control head, composite shaft, torpedo motor and prop under the water ----
  const tm = new THREE.Group(), tmh = new THREE.Group();
  let pedal = null;
  {
    const tmM = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.4, metalness: 0.5 }), tmW = new THREE.MeshStandardMaterial({ color: 0xe8e8e2, roughness: 0.5 });
    const sm = (g) => { g.computeVertexNormals(); return g; };
    // composite shaft with a rubber steering collar and a stow ring
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 1.45, 18), tmW); shaft.position.y = -0.1; tm.add(shaft);
    const collar = new THREE.Mesh(sm(new THREE.LatheGeometry([[0.03, -0.07], [0.04, -0.06], [0.042, 0.05], [0.032, 0.07]].map(([r, y]) => new THREE.Vector2(r, y)), 20)), tmM); collar.position.y = 0.42; tm.add(collar);
    for (const y of [0.37, 0.47]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.006, 6, 20), tmM); r.rotation.x = Math.PI / 2; r.position.y = y; tm.add(r); }
    // control head: a sculpted teardrop cowl with a lit status strip
    const hs = new THREE.Shape(); hs.moveTo(-0.13, 0.0); hs.quadraticCurveTo(-0.14, 0.07, -0.06, 0.09); hs.quadraticCurveTo(0.08, 0.1, 0.14, 0.03); hs.quadraticCurveTo(0.15, -0.02, 0.1, -0.03); hs.lineTo(-0.1, -0.03); hs.quadraticCurveTo(-0.13, -0.025, -0.13, 0.0);
    const hg = new THREE.ExtrudeGeometry(hs, { depth: 0.09, bevelEnabled: true, bevelThickness: 0.022, bevelSize: 0.02, bevelSegments: 5, curveSegments: 10 }); hg.translate(0, 0, -0.045); hg.rotateY(-Math.PI / 2);
    const head = new THREE.Mesh(sm(hg), tmM); head.position.y = 0.64; tm.add(head);
    const led = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.12, 3, 8), new THREE.MeshStandardMaterial({ color: 0x2a6cff, emissive: 0x1f5cff, emissiveIntensity: 1.4 })); led.rotation.x = Math.PI / 2 + 0.25; led.position.set(0, 0.725, 0.0); tm.add(led);
    // deck mount: a molded base plate with two curved pivot arms holding the shaft
    const bs = new THREE.Shape(); bs.moveTo(-0.1, -0.2); bs.lineTo(0.1, -0.2); bs.quadraticCurveTo(0.13, -0.2, 0.13, -0.16); bs.lineTo(0.13, 0.16); bs.quadraticCurveTo(0.13, 0.2, 0.09, 0.2); bs.lineTo(-0.09, 0.2); bs.quadraticCurveTo(-0.13, 0.2, -0.13, 0.16); bs.lineTo(-0.13, -0.16); bs.quadraticCurveTo(-0.13, -0.2, -0.1, -0.2);
    const bpG = new THREE.ExtrudeGeometry(bs, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3, curveSegments: 6 }); bpG.rotateX(-Math.PI / 2);
    const basePl = new THREE.Mesh(sm(bpG), tmM); basePl.position.set(0.1, 0.06, -0.1); tm.add(basePl);
    for (const sx of [-1, 1]) {
      const arm = new THREE.CatmullRomCurve3([new THREE.Vector3(0.1 + sx * 0.07, 0.1, -0.2), new THREE.Vector3(0.08 + sx * 0.06, 0.24, -0.1), new THREE.Vector3(sx * 0.045, 0.34, -0.01), new THREE.Vector3(sx * 0.04, 0.4, 0)]);
      tm.add(new THREE.Mesh(new THREE.TubeGeometry(arm, 16, 0.016, 10), tmM));
    }
    const pivot = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 14), tmW); pivot.rotation.z = Math.PI / 2; pivot.position.set(0.1, 0.1, -0.2); tm.add(pivot);
    // torpedo motor: a smooth lathe body with a rounded nose and tapered tail cone
    const tg = new THREE.LatheGeometry([[0.001, -0.2], [0.024, -0.195], [0.045, -0.16], [0.062, -0.1], [0.068, -0.02], [0.067, 0.08], [0.058, 0.15], [0.038, 0.19], [0.015, 0.205], [0.001, 0.21]].map(([r, y]) => new THREE.Vector2(r, y)), 24);
    tg.rotateX(Math.PI / 2); const pod = new THREE.Mesh(sm(tg), tmM); pod.position.y = -0.84; tm.add(pod);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.067, 0.004, 6, 28), tmW); band.position.set(0, -0.84, 0.06); tm.add(band);
    // skeg: a thin swept foil under the motor
    const ks = new THREE.Shape(); ks.moveTo(0.07, 0); ks.quadraticCurveTo(0.03, -0.06, -0.04, -0.11); ks.lineTo(-0.07, -0.1); ks.quadraticCurveTo(-0.06, -0.04, -0.08, 0); ks.lineTo(0.07, 0);
    const kg = new THREE.ExtrudeGeometry(ks, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 2, curveSegments: 6 }); kg.translate(0, 0, -0.004); kg.rotateY(Math.PI / 2);
    const fin = new THREE.Mesh(sm(kg), tmM); fin.position.set(0, -0.89, 0.0); tm.add(fin);
    // weedless prop: two wide swept blades on a hub
    const tprop = new THREE.Group(); tprop.position.set(0, -0.84, -0.215); tm.add(tprop); tprop.name = 'tprop';
    tprop.add(new THREE.Mesh(sm(new THREE.CylinderGeometry(0.026, 0.016, 0.05, 14).rotateX(Math.PI / 2)), tmM));
    for (let i = 0; i < 2; i++) {
      const bg = new THREE.CircleGeometry(0.115, 14, -0.45, 0.9), bp = bg.attributes.position;
      for (let k = 0; k < bp.count; k++) { const x = bp.getX(k), y = bp.getY(k), r = Math.hypot(x, y), an = Math.atan2(y, x); bp.setZ(k, an * 0.07 * Math.min(1, r * 9)); bp.setY(k, y + r * r * 1.2); }
      const bl = new THREE.Mesh(sm(bg), new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.5, side: THREE.DoubleSide })); bl.rotation.z = i * Math.PI; tprop.add(bl);
    }
    bakeGroup(tm); tm.position.set(-0.58, 0.32, 2.72); tm.rotation.x = 0.05; boat.add(tm); boat.userData.tm = tm;
    // foot pedal: a wedge on a rocker base that tips heel-to-toe as you steer
    const pw = new THREE.Shape(); pw.moveTo(-0.16, 0); pw.lineTo(0.16, 0); pw.quadraticCurveTo(0.17, 0.02, 0.15, 0.03); pw.lineTo(-0.14, 0.075); pw.quadraticCurveTo(-0.17, 0.07, -0.16, 0);
    const pg = new THREE.ExtrudeGeometry(pw, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 3, curveSegments: 6 }); pg.translate(0, 0, -0.09); pg.rotateY(-Math.PI / 2);
    { const pp = pg.attributes.position; for (let k = 0; k < pp.count; k++) { const z = pp.getZ(k), t = Math.min(1, Math.max(0, (z + 0.17) / 0.34)); pp.setX(k, pp.getX(k) * (0.78 + 0.22 * Math.sin(t * Math.PI * 0.5 + 0.35))); } } // narrower at the heel, like a shoe
    pg.computeVertexNormals();
    pedal = new THREE.Mesh(pg, tmM); pedal.position.set(-0.14, 0.39, 2.1); boat.add(pedal); boat.userData.pedal = pedal;
    { // rubber tread ribs across the top, a toe bumper and the momentary button on the side, all riding with the pedal
      const treadM = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.95 }), topY = (z) => 0.03 + (0.15 - z) / 0.29 * 0.045 + 0.011;
      for (let n = 0; n < 7; n++) { const z = -0.11 + n * 0.035, w = 0.13 * (0.8 + 0.2 * (z + 0.17) / 0.34); const r = new THREE.Mesh(new THREE.CapsuleGeometry(0.005, w, 2, 6), treadM); r.rotation.z = Math.PI / 2; r.position.set(0, topY(z), z); pedal.add(r); }
      const bump = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.12, 3, 10), treadM); bump.rotation.z = Math.PI / 2; bump.position.set(0, 0.03, 0.17); pedal.add(bump);
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.012, 14), new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.4 })); btn.rotation.z = Math.PI / 2; btn.position.set(0.1, 0.05, -0.02); pedal.add(btn);
    }
    const pbase = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.03, 20), tmM); pbase.scale.z = 1.5; pbase.position.set(-0.14, 0.375, 2.1); boat.add(pbase);
    const cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.14, 0.39, 2.24), new THREE.Vector3(-0.2, 0.375, 2.4), new THREE.Vector3(-0.38, 0.375, 2.55), new THREE.Vector3(-0.52, 0.4, 2.68)]), 16, 0.007, 6), tmM); boat.add(cable);
  }
  // shallow-water anchors on the transom and navigation lights
  const poleM = new THREE.MeshPhysicalMaterial({ color: 0x0e0f12, roughness: 0.3, metalness: 0.4, clearcoat: 0.8 });
  const anchors = new THREE.Group();
  {
    // each anchor is a tapered, rounded-oval housing on a molded transom bracket, with a gold cap
    const os = new THREE.Shape(); os.absellipse(0, 0, 0.05, 0.065, 0, Math.PI * 2, false, 0);
    const hg = new THREE.ExtrudeGeometry(os, { depth: 1.5, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.012, bevelSegments: 4, curveSegments: 20 });
    hg.rotateX(-Math.PI / 2); const hp = hg.attributes.position; for (let k = 0; k < hp.count; k++) { const t = Math.max(0, Math.min(1, hp.getY(k) / 1.5)), sc = 1 - t * 0.18; hp.setX(k, hp.getX(k) * sc); hp.setZ(k, hp.getZ(k) * sc); }
    hg.computeVertexNormals();
    const brS = new THREE.Shape(); brS.moveTo(-0.1, 0); brS.lineTo(0.12, 0); brS.quadraticCurveTo(0.14, 0.12, 0.08, 0.24); brS.lineTo(-0.05, 0.26); brS.quadraticCurveTo(-0.12, 0.2, -0.1, 0);
    const brG = new THREE.ExtrudeGeometry(brS, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 3, curveSegments: 8 }); brG.translate(0, 0, -0.06); brG.rotateY(Math.PI / 2); brG.computeVertexNormals();
    const capG = new THREE.LatheGeometry([[0.001, 0.05], [0.03, 0.048], [0.048, 0.03], [0.052, 0.0], [0.052, -0.02]].map(([r, y]) => new THREE.Vector2(r, y)), 20); capG.scale(1, 1, 1.25); capG.computeVertexNormals();
    for (const sx of [-1, 1]) {
      const housing = new THREE.Mesh(hg, poleM); housing.position.set(sx * 0.72, 0.18, -3.0); anchors.add(housing);
      const brk = new THREE.Mesh(brG, poleM); brk.position.set(sx * 0.72, 0.18, -2.95); anchors.add(brk);
      const cap = new THREE.Mesh(capG, stripeM); cap.position.set(sx * 0.72, 1.71, -3.0); anchors.add(cap);
      const dec = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.03, 20, 1, true), stripeM); dec.scale.z = 1.25; dec.position.set(sx * 0.72, 1.45, -3.0); anchors.add(dec);
    }
  }
  bakeGroup(anchors); boat.add(anchors);
  const navR = new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0x801008 }), navG = new THREE.MeshStandardMaterial({ color: 0x1aff5a, emissive: 0x08801c });
  for (const [sx, m] of [[1, navG], [-1, navR]]) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8, 0, Math.PI), m); l.rotation.y = sx * Math.PI / 2; l.position.set(sx * 0.012, 0.47, 3.06); boat.add(l); }
  // stern all-round white light on a short pole, and soft glows that switch on after dark
  const navW = new THREE.MeshStandardMaterial({ color: 0xf4f2ea, emissive: 0x3a3a36 });
  { const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.95, 8), poleM); pl.position.set(0.5, 0.87, -2.86); boat.add(pl);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), navW); bulb.position.set(0.5, 1.37, -2.86); boat.add(bulb);
    const cap2 = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10), poleM); cap2.position.set(0.5, 1.41, -2.86); boat.add(cap2); }
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,0.55)'); r.addColorStop(0.5, 'rgba(255,255,255,0.12)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const glows = [];
  for (const [col, x, y, z, sc] of [[0x40ff70, 0.05, 0.47, 3.08, 0.55], [0xff3a2a, -0.05, 0.47, 3.08, 0.55], [0xfff6e0, 0.5, 1.37, -2.86, 0.8]]) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    sp.position.set(x, y, z); sp.scale.setScalar(sc); sp.visible = false; sp.renderOrder = 5; boat.add(sp); glows.push(sp);
  }
  const navLights = { mats: [navR, navG, navW], base: [0x801008, 0x08801c, 0x3a3a36], glows };
  if (LAKE.salt) { // offshore centre console: white gelcoat, twin outboards, T-top, outriggers and rod holders
    flake.color.setHex(0xeeeeea); flake.roughness = 0.25; stripeM.color.setHex(0x13294b); stripeM.metalness = 0.2;
    tm.visible = false; tmh.visible = false; anchors.visible = false;
    const m2 = motor.clone(); motor.position.x = 0.42; m2.position.x = -0.42; boat.add(m2);
    const alu = new THREE.MeshStandardMaterial({ color: 0xd8dde2, metalness: 0.9, roughness: 0.22 });
    const pole = (x0, y0, z0, x1, y1, z1, r) => { const a2 = new THREE.Vector3(x0, y0, z0), b2 = new THREE.Vector3(x1, y1, z1), d = b2.clone().sub(a2); const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 10), alu); m.position.copy(a2).add(b2).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); boat.add(m); return m; };
    for (const x of [-0.05, 1.1]) for (const z of [0.25, -0.75]) pole(x, 0.4, z, x, 2.3, z, 0.03);
    const top = new THREE.Mesh(new RoundedBoxGeometry(1.5, 0.08, 1.5, 3, 0.03), new THREE.MeshStandardMaterial({ color: 0x13294b, roughness: 0.8 })); top.position.set(0.52, 2.35, -0.25); boat.add(top);
    for (const sx of [-1, 1]) { pole(sx * 0.95, 0.45, -0.6, sx * 3.6, 4.6, -1.6, 0.025); pole(sx * 0.95, 0.45, -0.6, sx * 0.9, 1.0, -0.6, 0.04); }
    const rodM = new THREE.MeshStandardMaterial({ color: 0x1a1a1e, roughness: 0.4 }), reelM = new THREE.MeshStandardMaterial({ color: 0xc8a040, metalness: 0.9, roughness: 0.25 });
    for (const [x, z, rx] of [[0.8, -2.2, 0.5], [-0.8, -2.2, 0.5], [0.6, -2.7, 0.4], [-0.6, -2.7, 0.4]]) {
      const r2 = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.02, 2.2, 8), rodM); r2.position.set(x, 1.3, z - 0.5); r2.rotation.set(-rx, 0, Math.sign(x) * 0.25); boat.add(r2);
      const rl = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.09, 16), reelM); rl.position.set(x * 0.98, 0.6, z - 0.15); rl.rotation.z = Math.PI / 2; boat.add(rl);
    }
  }
  // fewer draw calls: bake the boat's fixed single-material parts into one mesh per material
  {
    const keep = new Set([screen, ws, ws2, pedal]), byMat = new Map(); // the pedal moves, so it stays its own mesh
    for (const o of boat.children.slice()) {
      if (!o.isMesh || Array.isArray(o.material) || o.children.length || keep.has(o) || o.material.transparent) continue;
      o.updateMatrix(); let g = o.geometry.clone().applyMatrix4(o.matrix); g = g.index ? g.toNonIndexed() : g;
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      (byMat.get(o.material) || byMat.set(o.material, []).get(o.material)).push(g); boat.remove(o);
    }
    for (const [m, list] of byMat) { const merged = mergeGeometries(list); if (merged) boat.add(new THREE.Mesh(merged, m)); }
  }
  boat.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  ws.castShadow = false; ws2.castShadow = false;

  // angler
  const angler = new THREE.Group();
  // woven-fabric normal map so the clothes read as cloth instead of plastic
  const weave = (() => {
    const S = 128, h = new Float32Array(S * S), d = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const cx = Math.floor(x / 4), cy = Math.floor(y / 4), u = (x % 4) / 4, v = (y % 4) / 4;
      const over = (cx + cy) % 2 === 0;
      h[y * S + x] = (over ? Math.sin(u * Math.PI) : Math.sin(v * Math.PI)) * 0.8 + vnoise(x * 0.3, y * 0.3, 3) * 0.4;
    }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const dx = h[y * S + (x + 1) % S] - h[y * S + (x - 1 + S) % S], dy = h[((y + 1) % S) * S + x] - h[((y - 1 + S) % S) * S + x];
      const l = Math.hypot(dx, dy, 1), k = (y * S + x) * 4;
      d[k] = (-dx / l * 0.5 + 0.5) * 255; d[k + 1] = (-dy / l * 0.5 + 0.5) * 255; d[k + 2] = 255 / l; d[k + 3] = 255;
    }
    const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 10);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
  })();
  const cloth = (c, r = 0.92) => new THREE.MeshStandardMaterial({ color: c, roughness: r, normalMap: weave, normalScale: new THREE.Vector2(0.7, 0.7), envMapIntensity: 0.6 });
  const shirt = cloth(0x46586a), vest = cloth(0x5e5c45), pants = cloth(0x4b4536), capM = cloth(0x33402f, 0.85);
  const skin = new THREE.MeshPhysicalMaterial({ color: 0xb98a6c, roughness: 0.55, sheen: 0.4, sheenColor: new THREE.Color(0x9a3a2a), sheenRoughness: 0.6 });
  const add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz); m.castShadow = true; angler.add(m); return m; };
  const lathe = (pts, seg = 28) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg);
  // The backup fisherman is a jointed figure (hips, spine, neck, shoulders, elbows, knees, ankles) with the same
  // pose hooks as the detailed model, so he casts, fights, kneels to release, sits to drive and walks even when
  // the detailed model can't load on a device.
  const put = (parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => { const m = add(geo, mat, x, y, z, rx, ry, rz, sx, sy, sz); parent.add(m); return m; };
  const joint = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
  const pelvis = joint(angler, 0, 0.95, 0), spine = joint(pelvis, 0, 0, 0);
  put(pelvis, new THREE.SphereGeometry(1, 24, 14), pants, 0, -0.03, 0, 0, 0, 0, 0.175, 0.12, 0.125);
  put(pelvis, new THREE.TorusGeometry(0.21, 0.012, 6, 32), new THREE.MeshStandardMaterial({ color: 0x2a2a24, roughness: 0.8 }), 0, 0.02, 0, Math.PI / 2, 0, 0, 1.1, 0.7, 1); // belt
  const thighG = lathe([[0.001, -0.455], [0.058, -0.445], [0.064, -0.39], [0.078, -0.2], [0.09, -0.06], [0.088, 0.02], [0.001, 0.05]], 18);
  const shinG = lathe([[0.001, -0.445], [0.047, -0.435], [0.05, -0.33], [0.059, -0.17], [0.061, -0.04], [0.058, 0.02], [0.001, 0.045]], 18);
  const shoe = new THREE.SphereGeometry(1, 18, 12); shoe.scale(0.055, 0.042, 0.13); shoe.translate(0, -0.012, 0.045); // rounded boots
  const bootM = new THREE.MeshStandardMaterial({ color: 0x2e241c, roughness: 0.7 });
  const legs = {};
  for (const sd of [1, -1]) {
    const thigh = joint(pelvis, sd * 0.1, -0.02, 0); put(thigh, thighG, pants, 0, 0, 0);
    const shin = joint(thigh, 0, -0.445, 0); put(shin, shinG, pants, 0, 0, 0); put(shin, new THREE.SphereGeometry(0.062, 14, 10), pants, 0, 0.0, 0.004);
    const ankle = joint(shin, 0, -0.445, 0); put(ankle, shoe, bootM, 0, -0.02, 0); put(ankle, new THREE.CylinderGeometry(0.05, 0.056, 0.07, 14), bootM, 0, 0.012, 0);
    legs[sd] = { thigh, shin, ankle };
  }
  // torso and fishing vest
  const torsoG = lathe([[0.001, 0], [0.16, 0.0], [0.165, 0.08], [0.17, 0.2], [0.185, 0.35], [0.2, 0.45], [0.19, 0.52], [0.13, 0.58], [0.06, 0.6], [0.001, 0.6]]);
  put(spine, torsoG, shirt, 0, -0.01, 0, 0, 0, 0, 1.12, 1, 0.68);
  const vestG = lathe([[0.17, 0.02], [0.175, 0.1], [0.182, 0.2], [0.197, 0.35], [0.211, 0.45], [0.2, 0.51], [0.14, 0.55]], 28);
  vestG.deleteAttribute('uv');
  const vm = put(spine, vestG, vest, 0, -0.01, 0, 0, 0, 0, 1.12, 1, 0.7); vm.material = vest.clone(); vm.material.side = THREE.DoubleSide; vm.material.normalMap = null;
  put(spine, new THREE.CylinderGeometry(0.006, 0.006, 0.44, 6), new THREE.MeshStandardMaterial({ color: 0x1c1c18, roughness: 0.6 }), 0, 0.22, 0.142, -0.08);
  for (const sx of [-1, 1]) put(spine, new THREE.SphereGeometry(0.068, 18, 12), shirt, sx * 0.205, 0.47, 0.01, 0, 0, 0, 1, 0.9, 0.95);
  // head on a neck joint so he can look at the lure and the fish
  const neck = joint(spine, 0, 0.55, 0);
  put(neck, lathe([[0.05, -0.0], [0.052, 0.06], [0.06, 0.1]], 16), skin, 0, 0, 0);
  put(neck, new THREE.SphereGeometry(0.118, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), new THREE.MeshStandardMaterial({ color: 0x3a2618, roughness: 1 }), 0, 0.155, -0.012, -0.35);
  put(neck, new THREE.SphereGeometry(0.115, 24, 18), skin, 0, 0.16, 0.01, 0, 0, 0, 0.92, 1.05, 1);
  put(neck, new THREE.SphereGeometry(0.1, 16, 12), new THREE.MeshStandardMaterial({ color: 0x4a3222, roughness: 1 }), 0, 0.1, 0.04, 0, 0, 0, 1, 0.75, 0.9);
  put(neck, new THREE.ConeGeometry(0.018, 0.045, 10), skin, 0, 0.155, 0.12, Math.PI / 2 - 0.3);
  for (const sx of [-1, 1]) put(neck, new THREE.SphereGeometry(0.025, 10, 8), skin, sx * 0.11, 0.16, 0, 0, 0, 0, 0.5, 1, 0.8);
  put(neck, new THREE.TorusGeometry(0.108, 0.02, 8, 24, 1.9), new THREE.MeshPhysicalMaterial({ color: 0x08090a, roughness: 0.05, metalness: 0.7, clearcoat: 1 }), 0, 0.185, 0.005, -Math.PI / 2, 0, Math.PI / 2 - 0.95, 1, 1, 0.6); // wrap-around shades
  put(neck, new THREE.SphereGeometry(0.125, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), capM, 0, 0.21, 0);
  put(neck, new THREE.CylinderGeometry(0.11, 0.11, 0.015, 24, 1, false, -1.3, 2.6), capM, 0, 0.215, 0.09, -0.12, 0, 0, 1, 1, 1.25);
  // arms: shoulder and elbow joints, a curled palm with the thumb wrapped round the grip
  const upper = new THREE.CapsuleGeometry(0.052, 0.2, 6, 14), fore = new THREE.CapsuleGeometry(0.044, 0.18, 6, 14);
  upper.scale(1, 1, 0.9); fore.scale(1, 1, 0.88);
  const palm = new THREE.CapsuleGeometry(0.03, 0.045, 4, 12); palm.scale(1, 1, 0.8);
  const arms = {};
  let handR = null;
  for (const sd of [1, -1]) {
    const sh = joint(spine, sd * 0.215, 0.46, 0); put(sh, upper, shirt, 0, -0.14, 0);
    const el = joint(sh, 0, -0.28, 0); put(el, fore, shirt, 0, -0.13, 0); put(el, new THREE.SphereGeometry(0.047, 12, 9), shirt, 0, 0, 0);
    const wr = joint(el, 0, -0.27, 0); put(wr, palm, skin, 0, -0.045, 0.004);
    put(wr, new THREE.CapsuleGeometry(0.012, 0.03, 3, 8), skin, sd * 0.022, -0.035, 0.02, 0.5, 0, sd * 0.5);
    const grip = joint(wr, 0, -0.05, 0.01);
    arms[sd] = { sh, el, wr, grip };
    if (sd > 0) handR = grip;
  }
  // ---- two-bone reach for arms and legs (segments hang along each joint's local -Y) ----
  const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), DN = new THREE.Vector3(0, -1, 0);
  const _S = new THREE.Vector3(), _D = new THREE.Vector3(), _P = new THREE.Vector3(), _E = new THREE.Vector3(), _v = new THREE.Vector3();
  const aimDown = (o, dirW) => { o.parent.getWorldQuaternion(_q); _q2.setFromUnitVectors(DN, dirW); o.quaternion.copy(_q.invert().multiply(_q2)); o.updateMatrixWorld(true); };
  const reach = (up, lo, T, L1, L2, poleW) => {
    up.getWorldPosition(_S); _D.subVectors(T, _S); let d = _D.length(); if (d < 1e-5) return;
    d = Math.max(Math.abs(L1 - L2) + 0.01, Math.min((L1 + L2) * 0.998, d)); _D.normalize();
    const a = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
    _P.copy(poleW).addScaledVector(_D, -poleW.dot(_D)); if (_P.lengthSq() < 1e-8) _P.set(0, 0, 1); _P.normalize();
    _E.copy(_S).addScaledVector(_D, L1 * Math.cos(a)).addScaledVector(_P, L1 * Math.sin(a));
    aimDown(up, _v.subVectors(_E, _S).normalize());
    const Tc = _S.clone().addScaledVector(_D, d); aimDown(lo, _v.subVectors(Tc, _E).normalize());
  };
  const qa = new THREE.Quaternion(), toW = (x, y, z) => angler.localToWorld(new THREE.Vector3(x, y, z));
  const dirW = (x, y, z) => { angler.getWorldQuaternion(qa); return new THREE.Vector3(x, y, z).normalize().applyQuaternion(qa); };
  const flatFoot = (lg, pitch = 0) => { angler.getWorldQuaternion(qa); qa.multiply(_q2.setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch)); lg.ankle.parent.getWorldQuaternion(_q); lg.ankle.quaternion.copy(_q.invert().multiply(qa)); };
  const armL = (T, pole) => { reach(arms[-1].sh, arms[-1].el, T, 0.28, 0.32, pole || dirW(-0.7, -0.5, -0.5)); };
  const armR = (T, pole) => { reach(arms[1].sh, arms[1].el, T, 0.28, 0.32, pole || dirW(0.7, -0.5, -0.5)); };
  const footDef = { 1: new THREE.Vector3(), [-1]: new THREE.Vector3() };
  let cur = '', modeT = 0, clock = 0, lean = 0, sitK = 0, kneelK = 0, headX = 0, headY = 0;
  const rh = new THREE.Vector3(0.2, 1.02, 0.38), rhT = new THREE.Vector3();
  angler.userData.backup = true;
  angler.userData.handR = handR;
  angler.userData.pose = (mode, power, dt) => {
    const ud = angler.userData; clock += dt; if (mode !== cur) { cur = mode; modeT = 0; } modeT += dt;
    const rk = ud.releaseK || 0, tn = ud.tension || 0, wk = ud.walkK || 0, ph = ud.walkPh || 0, k = Math.min(1, dt * 6);
    sitK += ((mode === 'drive' && !ud.standToDrive ? 1 : 0) * (1 - wk) - sitK) * Math.min(1, dt * 4);
    kneelK += (Math.max(rk, mode === 'catch' && ud.bigCatch ? 0.55 : 0) - kneelK) * Math.min(1, dt * 4);
    let tl = 0.03 + Math.sin(clock * 0.8) * 0.012;
    if (mode === 'charge') tl = -0.14 * power; else if (mode === 'flight') tl = 0.24 * Math.exp(-modeT * 3); else if (mode === 'fight') tl = -0.1 - tn * 0.14 + Math.sin(clock * 1.3) * 0.02;
    else if (mode === 'retrieve' || mode === 'bite') tl = 0.09; else if (mode === 'catch') tl = 0.12;
    tl += kneelK * 1.0 + wk * 0.06;
    const jo = ud.jolt || 0; if (jo > 0) { tl -= 0.22 * jo; ud.jolt = Math.max(0, jo - dt * 3.5); }
    const sn = ud.snap || 0; if (sn > 0) ud.snap = Math.max(0, sn - dt * 5);
    lean += (tl - lean) * k;
    let shake = 0, hop = 0; const rc = ud.react;
    if (rc) { rc.t += dt; const u = rc.t / rc.dur; if (u > 0 && u < 1) { if (rc.kind === 'miss' || rc.kind === 'lost') shake = Math.sin(rc.t * 18) * 0.25 * (1 - u); if (rc.kind === 'cheer') hop = Math.sin(u * Math.PI) * 0.06; } if (rc.t >= rc.dur) ud.react = null; }
    pelvis.position.set(0, 0.95 + hop - kneelK * 0.43 - sitK * 0.4 - (mode === 'fight' ? 0.03 : 0) + wk * Math.abs(Math.sin(ph)) * 0.018, -kneelK * 0.06 - sitK * 0.03);
    pelvis.rotation.set(0, wk * Math.sin(ph) * 0.08, 0);
    spine.rotation.set(lean, (ud.rodSide || 0) * -0.18 - wk * Math.sin(ph) * 0.12, wk * Math.sin(ph) * 0.03);
    // head turns toward what he's watching
    let hy = 0, hx = 0;
    if (ud.look) { angler.updateWorldMatrix(true, false); const v = angler.worldToLocal(ud.look.clone()); v.y -= 1.6 + pelvis.position.y - 0.95; hy = Math.max(-1, Math.min(1, Math.atan2(v.x, v.z))); hx = Math.max(-0.5, Math.min(0.7, Math.atan2(-v.y, Math.hypot(v.x, v.z)))); if (v.z < 0 && Math.abs(hy) > 0.95) hy = Math.sign(hy) * 0.95; }
    headY += (hy + shake - headY) * Math.min(1, dt * 5); headX += (hx - lean * 0.7 - headX) * Math.min(1, dt * 5);
    neck.rotation.set(headX, headY, 0);
    angler.updateWorldMatrix(true, true);
    // legs: planted feet, walking steps, kneeling on one knee, sitting with feet forward
    for (const sd of [1, -1]) {
      const lp = ph + (sd > 0 ? 0 : Math.PI), lg = legs[sd];
      let fx = sd * 0.11, fy = 0.07, fz = sd > 0 ? 0.04 : -0.02;
      fz += Math.sin(lp) * 0.17 * wk; fy += Math.max(0, Math.cos(lp)) * 0.07 * wk;
      if (kneelK > 0.01) { const kx = sd * 0.13, kz = sd > 0 ? 0.3 : -0.36; fx += (kx - fx) * kneelK; fz += (kz - fz) * kneelK; if (sd < 0) fy += 0.06 * kneelK; }
      if (sitK > 0.01) { fz += (0.36 - fz) * sitK; fx += (sd * 0.13 - fx) * sitK; }
      const T = toW(fx, fy, fz); footDef[sd].copy(T);
      reach(lg.thigh, lg.shin, T, 0.445, 0.445, dirW(sd * 0.1, 0, 1));
      flatFoot(lg, sd < 0 ? kneelK * 0.9 : 0);
    }
    // rod hand: low in front while fishing, back over the shoulder to cast, out front on the follow-through
    const drop = 0.95 - pelvis.position.y, fwd = Math.sin(lean) * 0.5;
    if (mode === 'charge') rhT.set(0.2, 1.02, 0.38).lerp(new THREE.Vector3(0.26, 1.6, -0.04), Math.min(1, power * 1.2));
    else if (mode === 'flight') rhT.set(0.26, 1.6, -0.04).lerp(new THREE.Vector3(0.2, 1.22, 0.56), Math.min(1, modeT * 6)).lerp(new THREE.Vector3(0.2, 1.05, 0.42), Math.max(0, Math.min(1, (modeT - 0.6) * 2)));
    else if (mode === 'fight') rhT.set(0.17 + (ud.rodSide || 0) * 0.08, 1.12 + tn * 0.1, 0.3 - tn * 0.04);
    else if (mode === 'retrieve' || mode === 'bite') rhT.set(0.2, 1.0 + (sn > 0 ? 0.05 : 0), 0.38);
    else if (mode === 'drive') rhT.set(0.24, 1.0, 0.28);
    else rhT.set(0.2, 1.03, 0.38);
    rhT.y -= drop * 0.9; rhT.z += fwd;
    rh.lerp(rhT, Math.min(1, dt * (mode === 'flight' || mode === 'charge' ? 18 : 8)));
    armR(toW(rh.x, rh.y, rh.z));
    armL(toW(-0.2, 0.9 - drop, 0.12 + fwd * 0.6), dirW(-0.4, -0.2, -1));
    arms[1].wr.rotation.set(0, 0, 0); arms[-1].wr.rotation.set(0, 0, 0);
  };
  angler.userData.leftHand = (T) => armL(T);
  angler.userData.driveHands = (l, r) => { armL(l, dirW(-0.8, -0.6, -0.2)); armR(r, dirW(0.8, -0.6, -0.2)); };
  angler.userData.holdFish = (mouth, belly) => { armR(mouth, dirW(0.6, -0.9, -0.2)); armL(belly, dirW(-0.6, -0.8, -0.3)); };
  angler.userData.footOn = (sd, target, k = 1) => { const lg = legs[sd === 'l' ? -1 : 1], f = footDef[sd === 'l' ? -1 : 1]; reach(lg.thigh, lg.shin, f.clone().lerp(target, k), 0.445, 0.445, dirW(0.1, 0.2, 1)); flatFoot(lg, -0.25 * k); };
  angler.position.set(0, 0.37, 1.9);
  boat.add(angler);
  const props = []; boat.traverse((o) => {
    if (o.name === 'prop' || o.name === 'tprop') props.push(o);
    // tiny parts (lights, bolts, cleats) add a shadow pass each for no visible shadow
    if (o.isMesh && !angler.children.includes(o) && o.geometry && (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 < 100) o.castShadow = false;
  });
  boat.userData = { angler, motor, handR, screen, bowScreen, props, wheel, navLights, pedal, well: boat.userData.well, gauges: boat.userData.gauges, gaugeMats: boat.userData.gaugeMats, tm: boat.userData.tm };
  return boat;
}
