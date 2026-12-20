// Rippin' Lips: loads the photo-scanned assets (HDRI skies, ground textures, scanned models, tree sprites).
// Everything is optional: the game starts with its drawn fallbacks and swaps assets in as they arrive.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = new URL('../assets/', import.meta.url).href;
const texLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();
const cache = new Map();
const once = (key, fn) => { if (!cache.has(key)) cache.set(key, fn().catch((e) => { console.warn('asset failed', key, e && e.message); return null; })); return cache.get(key); };

export function loadTex(name, srgb = true, repeat = true) {
  return once('t:' + name, () => texLoader.loadAsync(BASE + name).then((t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8; return t;
  }));
}
export function loadJSON(name) { return once('j:' + name, () => fetch(BASE + name).then((r) => r.json())); }
export function loadGLB(name) { return once('g:' + name, () => gltfLoader.loadAsync(BASE + 'models/' + name + '.gltf.json')); }

// ---------- HDRI skies ----------
export const SKIES = {
  clear: { file: 'kloofendal_43d_clear_puresky', target: 1.0 },
  partly: { file: 'kloofendal_48d_partly_cloudy_puresky', target: 1.0 },
  overcast: { file: 'kloofendal_overcast_puresky', target: 0.85 },
  sunrise: { file: 'belfast_sunset_puresky', target: 0.6 },
  dusk: { file: 'qwantani_dusk_2_puresky', target: 0.55 },
};
const half = THREE.DataUtils.fromHalfFloat;
// The HDR skies ship as two lossless WebP images: RGB mantissas and a shared exponent (Radiance RGBE split in two).
async function pixels(url) {
  const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode();
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}
async function loadRGBE(base) {
  const [rgb, e] = await Promise.all([pixels(base + '_rgb.webp'), pixels(base + '_e.webp')]);
  const W = rgb.width, H = rgb.height, a = rgb.data, b = e.data, out = new Uint16Array(W * H * 4), toH = THREE.DataUtils.toHalfFloat;
  const one = toH(1);
  for (let i = 0, n = W * H; i < n; i++) {
    const k = i * 4, sc = Math.pow(2, b[k] - 128) / 255;
    out[k] = toH(Math.min(a[k] * sc, 65000)); out[k + 1] = toH(Math.min(a[k + 1] * sc, 65000)); out[k + 2] = toH(Math.min(a[k + 2] * sc, 65000)); out[k + 3] = one;
  }
  const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  t.colorSpace = THREE.LinearSRGBColorSpace; t.flipY = true; t.needsUpdate = true;
  return t;
}
function analyse(tex, target) {
  const { data, width: W, height: H } = tex.image;
  const lum = (i) => 0.2126 * half(data[i]) + 0.7152 * half(data[i + 1]) + 0.0722 * half(data[i + 2]);
  let best = -1, bx = 0, by = 0, sum = 0, n = 0;
  const hor = [0, 0, 0, 0], zen = [0, 0, 0, 0];
  for (let r = 0; r < H / 2; r += 2) {
    const el = (0.5 - (r + 0.5) / H) * Math.PI;
    for (let c = 0; c < W; c += 2) {
      const i = (r * W + c) * 4, L = lum(i);
      if (L > best) { best = L; bx = c; by = r; }
      const w = Math.cos(el);
      if (el > 0.09 && el < 1.05 && L < 30) { sum += L * w; n += w; }
      if (el > 0.015 && el < 0.1) { hor[0] += half(data[i]); hor[1] += half(data[i + 1]); hor[2] += half(data[i + 2]); hor[3]++; }
      if (el > 1.0) { zen[0] += half(data[i]) * w; zen[1] += half(data[i + 1]) * w; zen[2] += half(data[i + 2]) * w; zen[3] += w; }
    }
  }
  // refine sun centre with a brightness-weighted centroid around the peak
  let sx = 0, sy = 0, sw = 0;
  for (let r = Math.max(0, by - 12); r < Math.min(H, by + 12); r++) for (let c = bx - 12; c < bx + 12; c++) {
    const cc = (c + W) % W, L = lum((r * W + cc) * 4); if (L > best * 0.3) { sx += c * L; sy += r * L; sw += L; }
  }
  if (sw > 0) { bx = sx / sw; by = sy / sw; }
  const mean = sum / Math.max(1, n), scale = target / Math.max(mean, 1e-4);
  return {
    tex, scale, peak: best * scale,
    sunEl: (0.5 - (by + 0.5) / H) * Math.PI, sunAz: ((bx + 0.5) / W - 0.5) * Math.PI * 2,
    hor: new THREE.Color(hor[0] / hor[3] * scale, hor[1] / hor[3] * scale, hor[2] / hor[3] * scale),
    zen: new THREE.Color(zen[0] / zen[3] * scale, zen[1] / zen[3] * scale, zen[2] / zen[3] * scale),
  };
}
let skyHi = false;
export function setSkyRes(hi) { skyHi = !!hi; }
export function loadSky(key) {
  const s = SKIES[key];
  return once('s:' + key, () => loadRGBE(BASE + 'sky/' + s.file + (skyHi ? '_4k' : '')).then((tex) => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.wrapS = THREE.RepeatWrapping;
    const info = analyse(tex, s.target); info.key = key; return info;
  }));
}

// Cross-fades between HDRI skies as the time of day and weather change.
export class SkyBlend {
  constructor() { this.cur = null; this.next = null; this.mix = 0; this.want = null; this.fade = 6; }
  request(key) {
    if (key === this.want) return; this.want = key;
    loadSky(key).then((info) => {
      if (!info || this.want !== key) return;
      if (!this.cur) { this.cur = info; this.mix = 0; }
      else if (this.cur !== info) { this.next = info; this.mix = 0; }
    });
  }
  update(dt) {
    if (this.next) { this.mix += dt / this.fade; if (this.mix >= 1) { this.cur = this.next; this.next = null; this.mix = 0; } }
  }
  get ready() { return !!this.cur; }
  get b() { return this.next || this.cur; }
  blend(f) { const a = f(this.cur), b = f(this.b); return a + (b - a) * this.mix; }
}

// ---------- tree impostors ----------
// Each tree was rendered offline from 8 directions (colour + normal + sky occlusion).
// In game each tree is one camera-facing card that picks and blends the two nearest views.
export async function loadTrees() {
  const meta = await loadJSON('trees/trees.json');
  const out = {};
  await Promise.all(Object.keys(meta).map(async (k) => {
    const [a, n] = await Promise.all([loadTex('trees/' + k + '_a.webp', true, false), loadTex('trees/' + k + '_n.webp', false, false)]);
    if (!a || !n) return;
    out[k] = { ...meta[k], albedo: a, normal: n };
  }));
  return out;
}
