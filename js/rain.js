// Rain, built offline from the physics of rain on a lake and a boat, then played back as seamless stereo loops.
// No tonal "pings": real rain heard from a boat is mostly a dense fizz of tiny impact clicks (each drop hitting water
// is a ~1 ms broadband tick), a soft hiss bed from the thousands of far drops, the odd small "plip" where a drop
// traps a bubble, wet taps on the boat close by, and in a storm a low roar of heavy rain across the whole lake.
// Every layer is rendered so its end runs straight into its start (events wrap around, filters are run to their
// steady state over a second pass), so the loops have no seam and no click, and the layers have different lengths
// so the mix never audibly repeats. Left and right are decorrelated so it surrounds you instead of sitting in mono.

function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// RBJ biquad coefficients
function biq(type, f, q, sr) {
  const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2; const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
  else { b0 = al; b1 = 0; b2 = -al; } // band-pass, 0 dB peak
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
// filter a looping signal: a warm-up pass over the whole loop first, so the state at the end of the real pass
// matches the start and the loop point stays seamless
function filt(x, type, f, q, sr) {
  const [b0, b1, b2, a1, a2] = biq(type, f, q, sr); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const n = x.length;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
    const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; if (pass) x[i] = y;
  }
  return x;
}
function rms(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length) || 1; }
// level each layer to the same loudness, then round off the very rare huge peaks (a soft knee at 6x the level) so a big drop can't clip
function norm(chs, target) { const r = Math.max(...chs.map(rms)), k = 6 * target; for (const c of chs) for (let i = 0; i < c.length; i++) { const v = c[i] * target / r; c[i] = Math.abs(v) < k * 0.6 ? v : Math.sign(v) * (k * 0.6 + k * 0.4 * Math.tanh((Math.abs(v) - k * 0.6) / (k * 0.4))); } return chs; }
// slow swells that fit a whole number of times into the loop, so they never jump at the seam
function swell(n, sr, depth, r) { const T = n / sr, k1 = Math.max(1, Math.round(T / 4.5)), k2 = Math.max(2, Math.round(T / 1.7)), p1 = r() * 6.28, p2 = r() * 6.28;
  const g = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i / n; g[i] = 1 + depth * (0.65 * Math.sin(6.2832 * k1 * t + p1) + 0.35 * Math.sin(6.2832 * k2 * t + p2)); } return g; }

// pink noise (Paul Kellet's filter), decorrelated per channel with some shared component for a natural width
function pinkPair(n, r, share = 0.35) {
  const mk = () => { const o = new Float32Array(n); let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) { const w = r() * 2 - 1; b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898; o[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926; } return o; };
  const c = mk(), L = mk(), R = mk(); for (let i = 0; i < n; i++) { L[i] = L[i] * (1 - share) + c[i] * share; R[i] = R[i] * (1 - share) + c[i] * share; } return [L, R];
}
// scatter short events across a stereo loop, wrapping around the end
function scatter(n, count, r, make) {
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let k = 0; k < count; k++) { const st = Math.floor(r() * n), ev = make(), pan = r(), gl = Math.cos(pan * 1.5708), gr = Math.sin(pan * 1.5708);
    for (let i = 0; i < ev.length; i++) { const j = (st + i) % n; L[j] += ev[i] * gl; R[j] += ev[i] * gr; } }
  return [L, R];
}

export const RAIN_SR = 32000;
// a generator so the game can build one layer per tick and never stall a frame for long; renderRain() runs it all at once
export function* rainLayers(seed = 20261224) {
  const sr = RAIN_SR, r = rng(seed), out = {};
  // 1. the hiss bed: far rain on the lake, a soft broadband wash rolled off below 300 Hz and above about 7 kHz
  { const n = Math.floor(sr * 6.1), [L, R] = pinkPair(n, r); const sw = swell(n, sr, 0.14, r);
    for (const c of [L, R]) { filt(c, 'hp', 280, 0.6, sr); filt(c, 'hp', 280, 0.6, sr); filt(c, 'lp', 6800, 0.6, sr); for (let i = 0; i < n; i++) c[i] *= sw[i]; }
    out.bed = norm([L, R], 0.2); yield ['bed', out.bed]; }
  // impact tick: ~0.3-1.6 ms of noise with a 0.1 ms rise and fast decay; most are tiny, a few are bigger (power law)
  const tick = (big) => { const N = Math.floor(sr * (0.0003 + r() * (big ? 0.0016 : 0.0009))), a = Math.pow(r(), big ? 2.2 : 3.2), e = new Float32Array(N), att = 3;
    for (let i = 0; i < N; i++) e[i] = (r() * 2 - 1) * a * (i < att ? (i + 1) / (att + 1) : 1) * Math.exp(-i / (N * 0.3)); return e; };
  // a drop that traps a little bubble: a few ms of a soft damped tone that rises slightly as the bubble collapses (rare and quiet)
  const plip = () => { const f = 1600 + r() * 2600, N = Math.floor(sr * (0.004 + r() * 0.006)), a = 0.25 * Math.pow(r(), 1.5), e = new Float32Array(N), ph = r() * 6.28;
    for (let i = 0; i < N; i++) { const t = i / sr, env = Math.min(1, i / 12) * Math.exp(-i / (N * 0.25)); e[i] = Math.sin(ph + 6.2832 * f * t * (1 + t * 40)) * env * a; } return e; };
  // 2. the fizz: drops on the water near the boat, a dense crackle of ticks, sparse enough in light rain to hear single drops
  { const n = Math.floor(sr * 7.3); const [L, R] = scatter(n, Math.floor(7.3 * 1100), r, () => tick(true)), [l2, r2] = scatter(n, Math.floor(7.3 * 14), r, plip);
    for (let i = 0; i < n; i++) { L[i] += l2[i]; R[i] += r2[i]; }
    for (const c of [L, R]) { filt(c, 'hp', 900, 0.7, sr); filt(c, 'lp', 7500, 0.7, sr); filt(c, 'lp', 11000, 0.7, sr); }
    out.fizz = norm([L, R], 0.2); yield ['fizz', out.fizz]; }
  // 3. heavy rain's dense layer: many more, smaller ticks that blur into a sizzle
  { const n = Math.floor(sr * 5.7); const [L, R] = scatter(n, Math.floor(5.7 * 5200), r, () => tick(false));
    for (const c of [L, R]) { filt(c, 'hp', 1300, 0.7, sr); filt(c, 'lp', 7000, 0.7, sr); filt(c, 'lp', 10000, 0.7, sr); }
    out.dense = norm([L, R], 0.2); yield ['dense', out.dense]; }
  // 4. on the boat: wet taps on the deck, console and cap close by, each a few ms of mid-band noise, some with a soft low knock
  { const n = Math.floor(sr * 8.9);
    const tap = () => { const N = Math.floor(sr * (0.002 + r() * 0.004)), a = 0.3 + 0.7 * Math.pow(r(), 1.8), e = new Float32Array(N); let lp = 0, fc = 0.25 + r() * 0.35;
      for (let i = 0; i < N; i++) { lp += ((r() * 2 - 1) - lp) * fc; e[i] = lp * a * Math.min(1, i / 6) * Math.exp(-i / (N * 0.3)); } return e; };
    const knock = () => { const N = Math.floor(sr * (0.008 + r() * 0.012)), a = 0.5 * r(), e = new Float32Array(N); let lp = 0;
      for (let i = 0; i < N; i++) { lp += ((r() * 2 - 1) - lp) * 0.06; e[i] = lp * a * Math.min(1, i / 20) * Math.exp(-i / (N * 0.3)); } return e; };
    const [L, R] = scatter(n, Math.floor(8.9 * 34), r, tap), [l2, r2] = scatter(n, Math.floor(8.9 * 9), r, knock);
    for (const c of [L, R]) { filt(c, 'hp', 650, 0.7, sr); filt(c, 'lp', 4200, 0.7, sr); }
    for (const c of [l2, r2]) { filt(c, 'lp', 420, 0.7, sr); filt(c, 'hp', 90, 0.7, sr); }
    for (let i = 0; i < n; i++) { L[i] += l2[i] * 3; R[i] += r2[i] * 3; }
    out.boat = norm([L, R], 0.2); yield ['boat', out.boat]; }
  // 5. the storm roar: a downpour across the whole lake, a deep wide rumble under everything
  { const n = Math.floor(sr * 5.3), [L, R] = pinkPair(n, r, 0.2), sw = swell(n, sr, 0.22, r);
    for (const c of [L, R]) { filt(c, 'lp', 520, 0.6, sr); filt(c, 'lp', 520, 0.6, sr); filt(c, 'hp', 55, 0.7, sr); for (let i = 0; i < n; i++) c[i] *= sw[i]; }
    out.roar = norm([L, R], 0.2); yield ['roar', out.roar]; }
}
export function renderRain(seed) { const out = {}; for (const [k, v] of rainLayers(seed)) out[k] = v; return out; }
// how much of each layer for a rain strength: 1 is steady rain, 1.3 is a thunderstorm
export function rainMix(k) {
  const s = Math.max(0, Math.min(1, (k - 1) / 0.3));
  return { bed: 0.75 + 0.35 * s, fizz: 0.85 - 0.25 * s, dense: 0.3 + 0.7 * s, boat: 0.55 + 0.45 * s, roar: 0.08 + 0.8 * s };
}
