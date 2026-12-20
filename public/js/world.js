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
};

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
    sh.uniforms.uTime = U.uTime; sh.uniforms.uTint = U.uTint; sh.uniforms.uAbove = U.uAbove; sh.uniforms.uCaustic = U.uCaustic;
    if (opts.swim) { sh.uniforms.uAmp = opts.swim.amp; sh.uniforms.uFreq = opts.swim.freq; }
    if (opts.ao) sh.uniforms.uTreeAO = opts.ao;
    if (opts.splat) Object.assign(sh.uniforms, opts.splat);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec3 vWPos;\n' + (opts.swim ? 'uniform float uAmp; uniform float uFreq;\n' : '') + (opts.splat ? 'attribute vec4 splat; varying vec4 vSplat;\n' : ''));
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
      transformed.x += sin(uTime * uFreq + ph - position.z * 7.0) * uAmp * tail * tail;`;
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
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform vec3 uTint; uniform float uAbove; uniform float uCaustic;\nvarying vec3 vWPos;\n' + (opts.ao ? 'uniform sampler2D uTreeAO;\n' : '') + CAUSTIC_GLSL + NOISE_GLSL + (opts.splat ? SPLAT_GLSL : '') + '\n');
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
        roughnessFactor = mix(roughnessFactor, 0.5, smoothstep(0.45, 0.0, vWPos.y) * smoothstep(-0.5, 0.05, vWPos.y));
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
    uCloud: { value: 0.3 }, uCloudCol: { value: new THREE.Color(1, 1, 1) }, uTime: U.uTime,
    uHdrA: { value: null }, uHdrB: { value: null }, uHdrMix: { value: 0 }, uHdrRot: { value: new THREE.Vector2() },
    uHdrScale: { value: new THREE.Vector2(1, 1) }, uHdrOn: { value: 0 }, uHdrMax: { value: 60000 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 uTop, uHor, uSunDir, uSunCol, uCloudCol; uniform float uCloud, uTime;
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
          gl_FragColor = vec4(hdrSky(normalize(dh)), 1.0);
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
    uRain: { value: 0 }, uRefl: { value: null }, uReflMat: { value: new THREE.Matrix4() }, uUseRefl: { value: 0 }, uFogDen: { value: 0.0011 },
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
        vec2 g = g1 * 0.11 + g2 * 0.075 * (0.3 + 0.7 * fadeFine) + g3 * 0.05;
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
          vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 6.0, depth));
          body *= 0.85 + 0.15 * max(dot(N, uSunDir), 0.0);
          vec3 col = mix(body, sky, fres) + uSunCol * spec;
          float edge = 1.0 - smoothstep(0.0, 0.18, depth);
          float foam = edge * smoothstep(0.55, 0.8, n2(vW.xz * 7.0 + uTime * 0.4) * 0.6 + n2(vW.xz * 2.3 - uTime * 0.2) * 0.4) * fadeFine;
          col = mix(col, vec3(0.75) * (0.4 + 0.6 * max(uSunDir.y, 0.0)), foam * 0.1);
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
  const bladeGeo = (() => {
    const gs = [];
    for (let b = 0; b < 3; b++) {
      const g = new THREE.PlaneGeometry(0.1, 1, 1, 6); g.translate(0, 0.5, 0);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) { const y = p.getY(k); p.setX(k, p.getX(k) * (1 - y * 0.75) + Math.sin(y * 3 + b) * 0.06); }
      g.rotateY(b * Math.PI / 3); g.computeVertexNormals(); gs.push(g);
    }
    return mergeGeos(gs);
  })();
  const weedMat = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), { sway: true, leaf: true });
  const weedList = [];
  for (const bed of cover.weedBeds) {
    const n = Math.min(500, Math.floor(bed.r * bed.r * 1.1));
    for (let i = 0; i < n && weedList.length < 9000; i++) {
      const a = R() * Math.PI * 2, rad = Math.sqrt(R()) * bed.r, x = bed.x + Math.cos(a) * rad, z = bed.z + Math.sin(a) * rad;
      const by = heightAt(x, z), d = -by;
      if (d < 0.4 || d > 6.5) continue;
      const h = Math.min(Math.max(0.3, d * (0.45 + R() * 0.5)), d - 0.15);
      weedList.push([x, by, z, h]);
    }
  }
  const weeds = new THREE.InstancedMesh(bladeGeo, weedMat, weedList.length);
  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), e3 = new THREE.Euler();
  weedList.forEach(([x, y, z, h], i) => {
    q4.setFromEuler(e3.set(0, R() * 6.28, 0)); s3.set(1 + R(), h, 1 + R());
    m4.compose(v3.set(x, y, z), q4, s3); weeds.setMatrixAt(i, m4);
    col.setHSL(0.15 + R() * 0.08, 0.3 + R() * 0.15, 0.07 + R() * 0.07); weeds.setColorAt(i, col);
  });
  weeds.userData = { maxDist: 170, noRefl: true };
  scene.add(weeds);

  // Lily pads
  tries = 0;
  while (cover.padBeds.length < LAKE.pads && tries++ < 3000) {
    const th = R() * Math.PI * 2, sp = shorePoint(th);
    const t = rr(4, 14), x = sp.x + sp.ix * t, z = sp.z + sp.iz * t, d = -heightAt(x, z);
    if (d > 0.3 && d < 1.8) cover.padBeds.push({ x, z, r: rr(PR[0], PR[1]) });
  }
  const padGeo = new THREE.CircleGeometry(1, 14, 0.35, Math.PI * 2 - 0.35); padGeo.rotateX(-Math.PI / 2);
  const padMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, side: THREE.DoubleSide });
  const padList = [];
  for (const b of cover.padBeds) for (let i = 0; i < 110; i++) {
    const a = R() * 6.28, rad = Math.sqrt(R()) * b.r, x = b.x + Math.cos(a) * rad, z = b.z + Math.sin(a) * rad;
    const d = -heightAt(x, z); if (d < 0.2 || d > 2.4) continue; padList.push([x, z]);
  }
  const pads = new THREE.InstancedMesh(padGeo, padMat, padList.length);
  padList.forEach(([x, z], i) => {
    const s = rr(0.18, 0.42); q4.setFromEuler(e3.set(0, R() * 6.28, 0));
    m4.compose(v3.set(x, 0.03, z), q4, s3.set(s, 1, s)); pads.setMatrixAt(i, m4);
    col.setHSL(0.24 + R() * 0.06, 0.5, 0.22 + R() * 0.1); pads.setColorAt(i, col);
  });
  scene.add(pads); world.pads = pads;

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
    const Rb = rng(LAKE.seed + 5), gs = [];
    for (let i = 0; i < 16; i++) {
      const l = 1.2 + Rb() * 2.6, c = new THREE.CylinderGeometry(0.025, 0.07, l, 5); c.translate(0, l / 2, 0);
      c.rotateZ((Rb() - 0.5) * 2.4); c.rotateY(Rb() * 6.28); c.translate((Rb() - 0.5) * 1.6, 0, (Rb() - 0.5) * 1.6);
      gs.push(c);
      for (let k = 0; k < 2; k++) { const t = new THREE.CylinderGeometry(0.01, 0.025, l * 0.45, 4); t.translate(0, l * 0.22, 0); t.rotateZ((Rb() - 0.5) * 2.8); t.rotateY(Rb() * 6.28); t.translate((Rb() - 0.5) * 1.8, Rb() * l * 0.5, (Rb() - 0.5) * 1.8); gs.push(t); }
    }
    const bg = mergeGeos(gs);
    const bm = patchUnderwater(new THREE.MeshStandardMaterial({ color: 0x4a3c2c, roughness: 1 }), { leaf: true });
    const per = 3, bi = new THREE.InstancedMesh(bg, bm, cover.brush.length * per);
    let n = 0;
    for (const B of cover.brush) for (let k = 0; k < per; k++) {
      const x = B.x + rr(-2.5, 2.5), z = B.z + rr(-2.5, 2.5), y = heightAt(x, z) - 0.1, sc = rr(0.8, 1.4);
      q4.setFromEuler(e3.set(rr(-0.3, 0.3), R() * 6.28, rr(-0.3, 0.3))); m4.compose(v3.set(x, y, z), q4, s3.set(sc, Math.min(sc, (-y - 0.4) / 3.2), sc)); bi.setMatrixAt(n++, m4);
    }
    bi.userData = { maxDist: 160, noRefl: true };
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
  const wall = new THREE.MeshStandardMaterial({ color: 0x6b4630, roughness: 0.9 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x2f3236, roughness: 0.8 });
  for (const th of LAKE.docks) {
    const sp = shorePoint(th);
    const g = new THREE.Group(), len = 16;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.12, len), wood); deck.position.set(0, 0.65, len / 2 - 3); g.add(deck);
    for (let i = 0; i < 5; i++) for (const sx of [-0.85, 0.85]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 6, 6), wood); post.position.set(sx, -2.2, -3 + i * len / 4); g.add(post);
    }
    const tee = new THREE.Mesh(new THREE.BoxGeometry(6, 0.12, 2), wood); tee.position.set(0, 0.65, len - 3.5); g.add(tee);
    const cab = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(7, 3.2, 6), wall); body.position.y = 1.6; cab.add(body);
    const rf = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.4, 4), roof); rf.position.y = 4.4; rf.rotation.y = Math.PI / 4; rf.scale.set(1, 1, 0.85); cab.add(rf);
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

// Habitat score at a point, used for fish placement and the sonar.
export function habitatAt(x, z) {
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
  const hullG = new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: true, bevelThickness: 0.16, bevelSize: 0.13, bevelSegments: 6, curveSegments: 40 });
  hullG.rotateX(-Math.PI / 2);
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
  const hull = new THREE.Mesh(hullG, flake); hull.position.y = -0.3; boat.add(hull);
  // lower V hull
  const vG = new THREE.ExtrudeGeometry(shape, { depth: 0.28, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 5, curveSegments: 40 }).rotateX(-Math.PI / 2);
  const vp = vG.attributes.position;
  for (let k = 0; k < vp.count; k++) { const y = vp.getY(k); if (y < 0.12) { vp.setX(k, vp.getX(k) * (0.35 + y * 3)); } }
  vG.computeVertexNormals();
  const keel = new THREE.Mesh(vG, new THREE.MeshPhysicalMaterial({ color: 0x15171c, roughness: 0.25, metalness: 0.3, clearcoat: 0.8 }));
  keel.position.y = -0.62; keel.scale.set(0.97, 1, 0.98); boat.add(keel);
  const deckM = new THREE.MeshStandardMaterial({ color: 0x3d4248, roughness: 1, map: carpetC, normalMap: carpetN, normalScale: new THREE.Vector2(0.8, 0.8) });
  const deck = new THREE.Mesh(new THREE.ShapeGeometry(shape, 40).rotateX(-Math.PI / 2), deckM); deck.position.y = 0.37; deck.scale.set(0.9, 1, 0.94); boat.add(deck);
  const stripeM = new THREE.MeshPhysicalMaterial({ color: 0xd8b04a, roughness: 0.2, metalness: 0.9, clearcoat: 1 });
  const stripe = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: false, curveSegments: 40 }).rotateX(-Math.PI / 2), stripeM);
  stripe.position.y = -0.02; stripe.scale.set(1.13, 1, 1.045); boat.add(stripe);
  // gunwale rub rail
  const railPts = shape.getSpacedPoints(120).map((p) => new THREE.Vector3(p.x * 1.1, 0.36, -p.y * 1.04));
  const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts, true), 200, 0.03, 8, true), new THREE.MeshPhysicalMaterial({ color: 0x0c0c0e, roughness: 0.4, clearcoat: 0.6 }));
  boat.add(rail);
  const seatM = new THREE.MeshPhysicalMaterial({ color: 0x23262b, roughness: 0.55, clearcoat: 0.3, sheen: 0.4, normalMap: carpetN, normalScale: new THREE.Vector2(0.25, 0.25) });
  const rb = (w, h, d, r, mat, x, y, z) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, r), mat); m.position.set(x, y, z); boat.add(m); return m; };
  rb(0.72, 0.78, 0.6, 0.12, flake, 0.55, 0.72, -0.2);
  const ws = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.32, 24, 1, true, -0.9, 1.8), new THREE.MeshPhysicalMaterial({ color: 0x405060, roughness: 0.05, metalness: 0, transmission: 0.6, transparent: true, opacity: 0.45, side: THREE.DoubleSide }));
  ws.position.set(0.55, 1.22, -0.25); ws.rotation.x = -0.25; boat.add(ws);
  const scrBezel = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.22, 0.05, 3, 0.02), new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.5 }));
  scrBezel.position.set(0.55, 1.13, -0.38); scrBezel.rotation.x = -0.55; boat.add(scrBezel);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.18), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
  screen.position.set(0.55, 1.13, -0.38); screen.rotation.set(-0.55, Math.PI, 0); screen.translateZ(0.027); boat.add(screen);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.015, 8, 24), seatM); wheel.position.set(0.5, 1.15, -0.55); wheel.rotation.x = -0.7; boat.add(wheel);
  for (const [x, z] of [[0.55, -1.05], [-0.55, -1.05], [0, -2.25], [0, 1.6]]) {
    rb(0.52, 0.13, 0.5, 0.06, seatM, x, 0.86, z);
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.5, 12), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.9, roughness: 0.25 })); p.position.set(x, 0.6, z); boat.add(p);
    rb(0.5, 0.42, 0.1, 0.05, seatM, x, 1.12, z - 0.24 * Math.sign(z || 1));
  }
  const motor = new THREE.Group();
  const cowlM = new THREE.MeshPhysicalMaterial({ color: 0x0a0a0c, roughness: 0.15, metalness: 0.3, clearcoat: 1, clearcoatRoughness: 0.03 });
  const cowl = new THREE.Mesh(new RoundedBoxGeometry(0.56, 0.78, 0.66, 5, 0.18), cowlM); cowl.position.y = 0.58; motor.add(cowl);
  const decal = new THREE.Mesh(new RoundedBoxGeometry(0.565, 0.08, 0.5, 3, 0.03), stripeM); decal.position.set(0, 0.5, 0.02); motor.add(decal);
  const shaft = new THREE.Mesh(new RoundedBoxGeometry(0.16, 1.25, 0.28, 3, 0.06), cowlM); shaft.position.y = -0.32; motor.add(shaft);
  const fin = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.05, 0.5, 2, 0.02), cowlM); fin.position.set(0, -0.72, 0.05); motor.add(fin);
  motor.position.set(0, 0, -3.3); boat.add(motor);
  const tmM = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.4, metalness: 0.5 });
  const tm = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.7, 10), tmM); tm.position.set(-0.6, 0.2, 2.78); tm.rotation.x = 0.12; boat.add(tm);
  const tmh = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.25, 4, 10), tmM); tmh.rotation.x = Math.PI / 2; tmh.position.set(-0.6, -0.62, 2.88); boat.add(tmh);
  if (LAKE.salt) { // offshore centre console: white gelcoat, twin outboards, T-top, outriggers and rod holders
    flake.color.setHex(0xeeeeea); flake.roughness = 0.25; stripeM.color.setHex(0x13294b); stripeM.metalness = 0.2;
    tm.visible = false; tmh.visible = false;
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
  boat.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  ws.castShadow = false;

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
  // legs: tapered, slight knee bend
  const legG = lathe([[0.001, 0], [0.05, 0.02], [0.055, 0.12], [0.058, 0.45], [0.07, 0.5], [0.075, 0.6], [0.088, 0.85], [0.095, 0.95], [0.001, 0.97]], 18);
  add(legG, pants, 0.1, 0.02, 0, 0.04, 0, 0.02); add(legG, pants, -0.1, 0.02, 0, -0.03, 0, -0.02);
  const shoe = new RoundedBoxGeometry(0.1, 0.07, 0.26, 3, 0.03);
  const bootM = new THREE.MeshStandardMaterial({ color: 0x2e241c, roughness: 0.7 });
  add(shoe, bootM, 0.1, 0.035, 0.05); add(shoe, bootM, -0.1, 0.035, 0.03);
  // torso and fishing vest
  const torsoG = lathe([[0.001, 0], [0.16, 0.0], [0.165, 0.08], [0.17, 0.2], [0.185, 0.35], [0.2, 0.45], [0.19, 0.52], [0.13, 0.58], [0.06, 0.6], [0.001, 0.6]]);
  add(torsoG, shirt, 0, 0.94, 0, 0, 0, 0, 1.12, 1, 0.68);
  const vestG = lathe([[0.17, 0.02], [0.175, 0.1], [0.182, 0.2], [0.197, 0.35], [0.211, 0.45], [0.2, 0.51], [0.14, 0.55]], 28);
  vestG.deleteAttribute('uv');
  const vm = add(vestG, vest, 0, 0.94, 0, 0, 0, 0, 1.12, 1, 0.7); vm.material = vest.clone(); vm.material.side = THREE.DoubleSide; vm.material.normalMap = null;
  const pocket = new RoundedBoxGeometry(0.1, 0.09, 0.03, 2, 0.012);
  for (const [x, y] of [[0.09, 1.08], [-0.09, 1.08], [0.1, 1.2], [-0.1, 1.2]]) add(pocket, vest, x, y, 0.135, -0.05);
  add(new RoundedBoxGeometry(0.26, 0.22, 0.05, 2, 0.02), vest, 0, 1.17, -0.15, 0.08);
  add(new THREE.TorusGeometry(0.21, 0.012, 6, 32), new THREE.MeshStandardMaterial({ color: 0x2a2a24, roughness: 0.8 }), 0, 0.97, 0, Math.PI / 2, 0, 0, 1.1, 0.7, 1);
  // head
  add(new THREE.SphereGeometry(0.118, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.62), new THREE.MeshStandardMaterial({ color: 0x3a2618, roughness: 1 }), 0, 1.655, -0.012, -0.35);
  add(lathe([[0.05, 0], [0.052, 0.06], [0.06, 0.1]], 16), skin, 0, 1.5, 0);
  add(new THREE.SphereGeometry(0.115, 24, 18), skin, 0, 1.66, 0.01, 0, 0, 0, 0.92, 1.05, 1);
  add(new THREE.SphereGeometry(0.1, 16, 12), new THREE.MeshStandardMaterial({ color: 0x4a3222, roughness: 1 }), 0, 1.6, 0.04, 0, 0, 0, 1, 0.75, 0.9);
  add(new THREE.ConeGeometry(0.018, 0.045, 10), skin, 0, 1.655, 0.12, Math.PI / 2 - 0.3);
  add(new THREE.SphereGeometry(0.025, 10, 8), skin, 0.11, 1.66, 0, 0, 0, 0, 0.5, 1, 0.8); add(new THREE.SphereGeometry(0.025, 10, 8), skin, -0.11, 1.66, 0, 0, 0, 0, 0.5, 1, 0.8);
  add(new RoundedBoxGeometry(0.2, 0.045, 0.04, 3, 0.015), new THREE.MeshPhysicalMaterial({ color: 0x08090a, roughness: 0.05, metalness: 0.7, clearcoat: 1 }), 0, 1.685, 0.105);
  add(new THREE.SphereGeometry(0.125, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), capM, 0, 1.71, 0);
  add(new THREE.CylinderGeometry(0.11, 0.11, 0.015, 24, 1, false, -1.3, 2.6), capM, 0, 1.715, 0.09, -0.12, 0, 0, 1, 1, 1.25);
  const upper = new THREE.CapsuleGeometry(0.052, 0.26, 6, 14), fore = new THREE.CapsuleGeometry(0.044, 0.24, 6, 14);
  upper.scale(1, 1, 0.9); fore.scale(1, 1, 0.88);
  add(upper, shirt, 0.22, 1.3, 0.06, -0.5, 0, -0.15); add(fore, shirt, 0.25, 1.15, 0.26, -1.4, 0, 0);
  add(upper, shirt, -0.22, 1.3, 0.06, -0.4, 0, 0.15); add(fore, shirt, -0.16, 1.15, 0.25, -1.3, 0, 0.5);
  const handR = add(new THREE.SphereGeometry(0.045, 12, 10), skin, 0.25, 1.13, 0.4); add(new THREE.SphereGeometry(0.045, 12, 10), skin, -0.08, 1.12, 0.38);
  angler.position.set(0, 0.37, 1.9);
  boat.add(angler);
  boat.userData = { angler, motor, handR, screen };
  return boat;
}
