// Small synthesized sound kit (no audio files needed).
export class Sfx {
  constructor() { this.ctx = null; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.gain.value = 0.8;
    this.muffle = c.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 18000;
    this.master.connect(this.muffle).connect(c.destination);
    const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    let b = 0; for (let i = 0; i < len; i++) { b = (b + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = b * 3.5; }
    this.brown = buf;
    const wb = c.createBuffer(1, len, c.sampleRate), wd = wb.getChannelData(0);
    for (let i = 0; i < len; i++) wd[i] = Math.random() * 2 - 1;
    this.white = wb;
    // ambient lapping water + wind
    this.amb = this.loop(this.brown, 'lowpass', 500, 0.25);
    this.wind = this.loop(this.white, 'bandpass', 700, 0.0);
    this.motorOsc = c.createOscillator(); this.motorOsc.type = 'sawtooth'; this.motorOsc.frequency.value = 40;
    this.motorF = c.createBiquadFilter(); this.motorF.type = 'lowpass'; this.motorF.frequency.value = 300;
    this.motorG = c.createGain(); this.motorG.gain.value = 0;
    this.motorOsc.connect(this.motorF).connect(this.motorG).connect(this.master); this.motorOsc.start();
    // a second, detuned cylinder note so the outboard throbs instead of buzzing
    this.motorOsc2 = c.createOscillator(); this.motorOsc2.type = 'square'; this.motorOsc2.frequency.value = 20; this.motorOsc2.connect(this.motorF); this.motorOsc2.start();
    // the trolling motor's electric whine, rain on the water, and the hull slapping chop at speed
    this.trollOsc = c.createOscillator(); this.trollOsc.type = 'sine'; this.trollOsc.frequency.value = 820;
    this.trollG = c.createGain(); this.trollG.gain.value = 0; this.trollOsc.connect(this.trollG).connect(this.master); this.trollOsc.start();
    this.rain = this.makeRain();
    this.slapT = 0;
    this.drag = this.loop(this.white, 'bandpass', 3800, 0);
    this.drag.f.Q.value = 6;
    this.reelT = 0; this.birdT = 3; this.ratchetT = 0; this.critT = 0; this.frogT = 6;
    // the line singing under heavy strain
    this.strainOsc = c.createOscillator(); this.strainOsc.type = 'triangle'; this.strainOsc.frequency.value = 620;
    this.strainG = c.createGain(); this.strainG.gain.value = 0;
    this.strainOsc.connect(this.strainG).connect(this.master); this.strainOsc.start();
  }
  // night chorus: cricket trills and the odd bullfrog
  cricket() { if (!this.ctx) return; const f = 4200 + Math.random() * 600; for (let i = 0; i < 3; i++) setTimeout(() => this.tone(f, f * 0.98, 0.045, 0.012), i * 55); }
  frog() { this.tone(160 + Math.random() * 40, 95, 0.35, 0.12, 'triangle'); setTimeout(() => this.tone(140, 85, 0.3, 0.09, 'triangle'), 380); }
  // Rain: a soft broadband wash that drifts in level, a dense bed of small drops on the water, and a quieter patter
  // of bigger drops on the boat. The drop beds are pre-rendered with every drop given a soft onset, and they wrap
  // around their own ends, so nothing clicks and the loop never has a seam. Two copies play at slightly different
  // speeds so the pattern never audibly repeats.
  makeRain() {
    const c = this.ctx, sr = c.sampleRate, out = c.createGain(); out.gain.value = 0; out.connect(this.master);
    const drops = (secs, perSec, f0, f1, dur0, dur1, amp, noisy) => {
      const len = Math.floor(sr * secs), b = c.createBuffer(1, len, sr), d = b.getChannelData(0), n = Math.floor(secs * perSec);
      for (let k = 0; k < n; k++) {
        const st = Math.floor(Math.random() * len), f = f0 * Math.pow(f1 / f0, Math.random()), du = dur0 + Math.random() * (dur1 - dur0), N = Math.floor(du * sr);
        const a = amp * Math.pow(Math.random(), 1.6), att = Math.max(8, Math.floor(0.0015 * sr)), ph0 = Math.random() * 6.28;
        let lp = 0;
        for (let i = 0; i < N; i++) {
          const env = (i < att ? (i / att) * (i / att) : 1) * Math.exp(-i / (N * 0.28));
          // a falling chirp like a drop hitting water, or filtered noise for a tap on the hull
          const v = noisy ? (lp += ((Math.random() * 2 - 1) - lp) * (f / sr * 6)) : Math.sin(ph0 + 2 * Math.PI * f * (1 - i / N * 0.35) * i / sr);
          d[(st + i) % len] += v * env * a;
        }
      }
      return b;
    };
    const play = (buf, rate, type, freq, q, gain) => {
      const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.value = gain; s.connect(f).connect(g).connect(out); s.start(0, Math.random() * buf.duration); return g;
    };
    // the wash: broadband noise, rolled off at both ends so it's a hush rather than a hiss
    const wash = c.createBufferSource(); wash.buffer = this.white; wash.loop = true;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200;
    const wg = c.createGain(); wg.gain.value = 0.5; wash.connect(hp).connect(lp).connect(wg).connect(out); wash.start();
    // slow swells in the wash as the shower thickens and thins
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 0.07; lg.gain.value = 0.12; lfo.connect(lg).connect(wg.gain); lfo.start();
    const water = drops(5.3, 260, 1400, 4200, 0.006, 0.02, 0.22, false);
    play(water, 1.0, 'lowpass', 6000, 0.5, 0.55); play(water, 0.93, 'lowpass', 5200, 0.5, 0.4);
    const hull = drops(4.1, 26, 500, 1400, 0.012, 0.035, 0.35, true);
    play(hull, 1.0, 'bandpass', 900, 0.6, 0.28);
    return { g: out };
  }
  loop(buf, type, freq, gain) {
    const c = this.ctx, s = c.createBufferSource(); s.buffer = buf; s.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = c.createGain(); g.gain.value = gain;
    s.connect(f).connect(g).connect(this.master); s.start();
    return { s, f, g };
  }
  burst(dur, type, freq, gain, q = 1, sweep = 0) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(); s.buffer = this.white;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + Math.min(0.006, dur * 0.2)); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  tone(f0, f1, dur, gain, type = 'sine') {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + Math.min(0.008, dur * 0.25)); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  splash(size = 1) { this.burst(0.25 + size * 0.35, 'lowpass', 2500 * size + 800, 0.5 * Math.min(1.5, size), 0.7, 0.2); this.tone(500, 120, 0.12, 0.15 * size); }
  whoosh() { this.burst(0.5, 'bandpass', 900, 0.35, 1.5, 3); }
  pop() { this.tone(900, 200, 0.08, 0.3); this.burst(0.12, 'highpass', 1500, 0.25); }
  bite() { this.tone(140, 60, 0.18, 0.6, 'triangle'); }
  snap() { this.tone(2400, 300, 0.12, 0.5, 'square'); this.burst(0.2, 'highpass', 3000, 0.4); }
  click() { this.burst(0.018, 'highpass', 4500, 0.18, 2); }
  // a far crack then a long low roll: closer strikes are louder and sharper
  thunder(near = 0.6) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, dur = 3 + (1 - near) * 2.5;
    const roll = (t0, peak, freq, len) => {
      const s = c.createBufferSource(); s.buffer = this.white; s.loop = true;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t + t0); f.frequency.exponentialRampToValueAtTime(Math.max(50, freq * 0.4), t + t0 + len);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t + t0); g.gain.linearRampToValueAtTime(peak, t + t0 + 0.12 + (1 - near) * 0.4); g.gain.exponentialRampToValueAtTime(0.0008, t + t0 + len);
      s.connect(f).connect(g).connect(this.master); s.start(t + t0, Math.random()); s.stop(t + t0 + len + 0.1);
    };
    roll(0, 0.35 + near * 0.45, 260 + near * 500, dur);
    roll(0.6 + Math.random() * 0.8, 0.25 + near * 0.2, 160, dur * 0.8);
    if (near > 0.75) this.burst(0.35, 'highpass', 1800, 0.25 * near, 0.7, 0.3);
  }
  // a wailing loon across the water: a rising note that holds and wavers, then falls away
  loon() {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(560, t); o.frequency.linearRampToValueAtTime(880, t + 0.5); o.frequency.setValueAtTime(880, t + 1.3); o.frequency.linearRampToValueAtTime(720, t + 2.1);
    lfo.frequency.value = 5.5; lg.gain.value = 9; lfo.connect(lg).connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.03, t + 0.35); g.gain.setValueAtTime(0.03, t + 1.6); g.gain.exponentialRampToValueAtTime(0.0005, t + 2.3);
    o.connect(g).connect(this.master); o.start(t); lfo.start(t); o.stop(t + 2.4); lfo.stop(t + 2.4);
  }
  gull() { const n = 2 + Math.floor(Math.random() * 3), f = 1500 + Math.random() * 400; for (let i = 0; i < n; i++) setTimeout(() => { this.tone(f * 1.15, f * 0.8, 0.22, 0.03, 'triangle'); }, i * 260); }
  owl() { this.tone(390, 360, 0.35, 0.035); setTimeout(() => this.tone(380, 350, 0.22, 0.03), 700); setTimeout(() => this.tone(380, 345, 0.45, 0.032), 1000); }
  fishAlarm() { this.tone(2700, 2700, 0.05, 0.05, 'square'); setTimeout(() => this.tone(2700, 2700, 0.05, 0.05, 'square'), 110); }
  ding() { this.tone(880, 880, 0.3, 0.25); setTimeout(() => this.tone(1320, 1320, 0.4, 0.2), 120); }
  update(dt, s) {
    if (!this.ctx) return;
    const k = 0.1;
    this.muffle.frequency.setTargetAtTime(s.under ? 700 : 18000, this.ctx.currentTime, k);
    this.wind.g.gain.setTargetAtTime(s.under ? 0 : s.wind * 0.012, this.ctx.currentTime, 0.5);
    this.amb.g.gain.setTargetAtTime(s.under ? 0.5 : 0.22, this.ctx.currentTime, 0.3);
    this.motorG.gain.setTargetAtTime(s.motor > 0.02 ? 0.05 + s.motor * 0.12 : 0, this.ctx.currentTime, 0.15);
    this.motorOsc.frequency.setTargetAtTime(35 + s.motor * 90, this.ctx.currentTime, 0.2);
    this.motorF.frequency.setTargetAtTime(250 + s.motor * 900, this.ctx.currentTime, 0.2);
    this.motorOsc2.frequency.setTargetAtTime((35 + s.motor * 90) * 0.503, this.ctx.currentTime, 0.2);
    this.trollG.gain.setTargetAtTime(s.under ? 0 : (s.troll || 0) * 0.02, this.ctx.currentTime, 0.2);
    this.trollOsc.frequency.setTargetAtTime(700 + (s.troll || 0) * 260, this.ctx.currentTime, 0.3);
    this.rain.g.gain.setTargetAtTime(s.under ? (s.rain || 0) * 0.025 : (s.rain || 0) * 0.16, this.ctx.currentTime, 1.6);
    if ((s.speed || 0) > 4 && !s.under) { this.slapT -= dt * (s.speed / 10) * (0.6 + (s.chop || 0) * 8); if (this.slapT <= 0) { this.slapT = 0.35 + Math.random() * 0.5; this.burst(0.09, 'lowpass', 220, 0.18 + Math.min(0.2, s.speed * 0.008), 1.2); } }
    this.drag.g.gain.setTargetAtTime(s.drag * 0.3, this.ctx.currentTime, 0.04);
    this.drag.f.frequency.setTargetAtTime(2500 + s.drag * 3000, this.ctx.currentTime, 0.05);
    if (s.reel > 0) { this.reelT -= dt; if (this.reelT <= 0) { this.click(); this.reelT = 0.09 / s.reel; } }
    // drag ratchet clicks while line peels off, faster the harder it runs
    if (s.drag > 0.05) { this.ratchetT -= dt; if (this.ratchetT <= 0) { this.burst(0.012, 'bandpass', 3200, 0.12 + s.drag * 0.1, 3); this.ratchetT = 0.07 - s.drag * 0.05; } }
    const st = Math.max(0, ((s.strain || 0) - 0.72) / 0.28);
    this.strainG.gain.setTargetAtTime(s.under ? 0 : st * st * 0.05, this.ctx.currentTime, 0.06);
    this.strainOsc.frequency.setTargetAtTime(560 + st * 260 + Math.sin(this.ctx.currentTime * 23) * 12, this.ctx.currentTime, 0.05);
    const night = Math.max(0, 1 - (s.daylight || 0) * 2.2);
    if (night > 0.05 && !s.under) {
      this.critT -= dt; if (this.critT <= 0) { this.critT = 0.25 + Math.random() * 0.6 / night; this.cricket(); }
      if (!s.salt) { this.frogT -= dt; if (this.frogT <= 0) { this.frogT = 5 + Math.random() * 12; this.frog(); } }
    }
    // wildlife by time of day: loons at dawn and dusk and owls at night on fresh water, gulls over salt water by day
    if (!s.under) {
      this.wildT = (this.wildT ?? 8) - dt;
      if (this.wildT <= 0) {
        const dl = s.daylight || 0;
        if (s.salt) { this.wildT = 9 + Math.random() * 14; if (dl > 0.2) this.gull(); }
        else if (dl > 0.08 && dl < 0.6) { this.wildT = 25 + Math.random() * 35; this.loon(); }
        else if (dl <= 0.08) { this.wildT = 20 + Math.random() * 30; this.owl(); }
        else this.wildT = 15;
      }
    }
    this.birdT -= dt;
    if (this.birdT < 0 && !s.under && s.daylight > 0.2) {
      this.birdT = 4 + Math.random() * 10;
      const base = 1800 + Math.random() * 1600, n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) setTimeout(() => this.tone(base, base * (0.7 + Math.random() * 0.6), 0.09, 0.04), i * 140);
    }
  }
}
