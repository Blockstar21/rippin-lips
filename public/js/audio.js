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
    this.drag = this.loop(this.white, 'bandpass', 3800, 0);
    this.drag.f.Q.value = 6;
    this.reelT = 0; this.birdT = 3;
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
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + dur + 0.05);
  }
  tone(f0, f1, dur, gain, type = 'sine') {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  splash(size = 1) { this.burst(0.25 + size * 0.35, 'lowpass', 2500 * size + 800, 0.5 * Math.min(1.5, size), 0.7, 0.2); this.tone(500, 120, 0.12, 0.15 * size); }
  whoosh() { this.burst(0.5, 'bandpass', 900, 0.35, 1.5, 3); }
  pop() { this.tone(900, 200, 0.08, 0.3); this.burst(0.12, 'highpass', 1500, 0.25); }
  bite() { this.tone(140, 60, 0.18, 0.6, 'triangle'); }
  snap() { this.tone(2400, 300, 0.12, 0.5, 'square'); this.burst(0.2, 'highpass', 3000, 0.4); }
  click() { this.burst(0.018, 'highpass', 4500, 0.18, 2); }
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
    this.drag.g.gain.setTargetAtTime(s.drag * 0.3, this.ctx.currentTime, 0.04);
    this.drag.f.frequency.setTargetAtTime(2500 + s.drag * 3000, this.ctx.currentTime, 0.05);
    if (s.reel > 0) { this.reelT -= dt; if (this.reelT <= 0) { this.click(); this.reelT = 0.09 / s.reel; } }
    this.birdT -= dt;
    if (this.birdT < 0 && !s.under && s.daylight > 0.2) {
      this.birdT = 4 + Math.random() * 10;
      const base = 1800 + Math.random() * 1600, n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) setTimeout(() => this.tone(base, base * (0.7 + Math.random() * 0.6), 0.09, 0.04), i * 140);
    }
  }
}
