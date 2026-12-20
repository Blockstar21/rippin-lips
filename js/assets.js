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
// The models ship as one .gltf.json with the mesh data and textures packed inside as base64. Some browsers won't
// fetch data: links from inside a page, so unpack them here and hand the loader a single in-memory .glb instead.
function packGLB(json) {
  const bin = [], push = (u8) => { const off = bin.reduce((n, b) => n + b.length, 0); bin.push(u8); const pad = (4 - (u8.length % 4)) % 4; if (pad) bin.push(new Uint8Array(pad)); return off; };
  const decode = (uri) => { const s = atob(uri.slice(uri.indexOf(',') + 1)), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; };
  const bufOff = (json.buffers || []).map((b) => { if (!b.uri || !b.uri.startsWith('data:')) throw new Error('external buffer'); return push(decode(b.uri)); });
  for (const bv of json.bufferViews || []) { bv.byteOffset = (bv.byteOffset || 0) + bufOff[bv.buffer]; bv.buffer = 0; }
  for (const im of json.images || []) if (im.uri && im.uri.startsWith('data:')) { const mt = im.uri.slice(5, im.uri.indexOf(';')), u8 = decode(im.uri), off = push(u8); json.bufferViews.push({ buffer: 0, byteOffset: off, byteLength: u8.length }); im.bufferView = json.bufferViews.length - 1; im.mimeType = im.mimeType || mt; delete im.uri; }
  const total = bin.reduce((n, b) => n + b.length, 0); json.buffers = [{ byteLength: total }];
  let js = new TextEncoder().encode(JSON.stringify(json)); const jp = (4 - (js.length % 4)) % 4; if (jp) { const t = new Uint8Array(js.length + jp).fill(0x20); t.set(js); js = t; }
  const out = new Uint8Array(12 + 8 + js.length + 8 + total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4E4F534A, true); out.set(js, 20);
  let o = 20 + js.length; dv.setUint32(o, total, true); dv.setUint32(o + 4, 0x004E4942, true); o += 8; for (const b of bin) { out.set(b, o); o += b.length; }
  return out.buffer;
}
// Load results, so the title screen can say whether the detailed models arrived on this device.
export const assetStatus = {};
// Textures come straight from the packed bytes with createImageBitmap, with no blob: or data: links, which some
// phone browsers block inside the game frame. A texture that can't be decoded is skipped; the model still loads.
class PackedTextures {
  constructor(parser) { this.parser = parser; this.name = 'RL_packed_textures'; }
  loadTexture(index) {
    const parser = this.parser, json = parser.json, def = json.textures[index];
    const ext = def.extensions || {}, src = ext.EXT_texture_webp ? ext.EXT_texture_webp.source : def.source;
    const img = json.images && json.images[src]; if (!img || img.bufferView === undefined) return null;
    const key = 'rlTex' + index; if (parser.cache.get(key)) return parser.cache.get(key);
    const p = parser.getDependency('bufferView', img.bufferView).then((buf) => {
      const blob = new Blob([buf], { type: img.mimeType || 'image/webp' });
      if (typeof createImageBitmap !== 'function') throw new Error('no createImageBitmap');
      return createImageBitmap(blob, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).catch(() => createImageBitmap(blob));
    }).then((bmp) => {
      const t = new THREE.Texture(bmp); t.flipY = false; t.name = img.name || def.name || '';
      const sm = (json.samplers || [])[def.sampler] || {};
      t.magFilter = sm.magFilter === 9728 ? THREE.NearestFilter : THREE.LinearFilter;
      t.minFilter = sm.minFilter === 9728 ? THREE.NearestFilter : sm.minFilter === 9729 ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
      const wr = (v) => v === 33071 ? THREE.ClampToEdgeWrapping : v === 33648 ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
      t.wrapS = wr(sm.wrapS); t.wrapT = wr(sm.wrapT); t.needsUpdate = true;
      parser.associations.set(t, { textures: index }); return t;
    }).catch((e) => { (assetStatus.texSkipped = assetStatus.texSkipped || []).push(index + ':' + (e && e.message)); return null; });
    parser.cache.add(key, p); return p;
  }
}
const packedLoader = new GLTFLoader().register((parser) => new PackedTextures(parser));
function stripWebpExt(j) {
  for (const t of j.textures || []) if (t.extensions && t.extensions.EXT_texture_webp) { t.source = t.extensions.EXT_texture_webp.source; delete t.extensions.EXT_texture_webp; }
  for (const k of ['extensionsUsed', 'extensionsRequired']) if (j[k]) j[k] = j[k].filter((e) => e !== 'EXT_texture_webp');
  return j;
}
export function loadGLB(name) {
  const url = BASE + 'models/' + name + '.gltf.json', st = assetStatus[name] = { state: 'loading', tries: [] };
  const fail = (how) => (e) => { st.tries.push(how + ': ' + ((e && e.message) || e || 'error')); throw e; };
  return once('g:' + name, () => fetch(url).then((r) => { if (!r.ok) throw new Error('download ' + r.status); return r.json(); }).catch(fail('download'))
    .then((j) => packedLoader.parseAsync(packGLB(stripWebpExt(j)), BASE + 'models/').catch(fail('packed')))
    .catch(() => gltfLoader.loadAsync(url).catch(fail('plain')))
    .then((g) => { st.state = 'ok'; return g; }, (e) => { st.state = 'failed'; throw e; }));
}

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
// half-float bits of v/255 for v = 0..255; scaling by 2^k then only moves the exponent field
const HALF_LUT = (() => { const t = new Uint16Array(256); for (let v = 0; v < 256; v++) t[v] = THREE.DataUtils.toHalfFloat(v / 255); return t; })();
async function loadRGBE(base) {
  const [rgb, e] = await Promise.all([pixels(base + '_rgb.webp'), pixels(base + '_e.webp')]);
  const W = rgb.width, H = rgb.height, a = rgb.data, b = e.data, out = new Uint16Array(W * H * 4), toH = THREE.DataUtils.toHalfFloat;
  const one = toH(1);
  // fast path: shift the exponent of a table value instead of converting every channel (about 10x quicker on big skies)
  const ch = (v, s, sc) => {
    if (v === 0) return 0;
    const h = HALF_LUT[v], ex = ((h >> 10) & 31) + s;
    return ex >= 1 && ex <= 30 ? (h & 0x83ff) | (ex << 10) : toH(Math.min(v * sc, 65000));
  };
  for (let i = 0, n = W * H; i < n; i++) {
    const k = i * 4, s = b[k] - 128, sc = Math.pow(2, s) / 255;
    out[k] = ch(a[k], s, sc); out[k + 1] = ch(a[k + 1], s, sc); out[k + 2] = ch(a[k + 2], s, sc); out[k + 3] = one;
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
  if (!meta) return {};
  const out = {};
  await Promise.all(Object.keys(meta).map(async (k) => {
    const [a, n] = await Promise.all([loadTex('trees/' + k + '_a.webp', true, false), loadTex('trees/' + k + '_n.webp', false, false)]);
    if (!a || !n) return;
    out[k] = { ...meta[k], albedo: a, normal: n };
  }));
  return out;
}
