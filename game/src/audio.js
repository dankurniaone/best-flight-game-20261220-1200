// All sound is synthesised with WebAudio: a puttering engine, wind over the
// canopy, ring chimes, a parcel whistle and a stall horn. Nothing is loaded.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engine = null;
    this.wind = null;
  }
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(this.ctx.destination);
    this.startEngine();
    this.startWind();
  }
  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.85;
  }
  startEngine() {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 62;
    const sub = ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 31;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 2.2;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    osc.connect(filter); sub.connect(filter);
    filter.connect(gain); gain.connect(this.master);
    osc.start(); sub.start();
    // Putter: amplitude wobble at firing rate.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 24;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain); lfoGain.connect(gain.gain);
    lfo.start();
    this.engine = { osc, sub, filter, gain, lfo };
  }
  startWind() {
    const ctx = this.ctx;
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28;
      data[i] = last * 1.6;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 700;
    filter.Q.value = 0.6;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter); filter.connect(gain); gain.connect(this.master);
    src.start();
    this.wind = { filter, gain };
  }
  update(plane, flying) {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    const rpm = flying ? 0.25 + plane.throttle * 0.75 : 0;
    const freq = 48 + rpm * 74 + plane.speed * 0.12;
    this.engine.osc.frequency.setTargetAtTime(freq, t, 0.08);
    this.engine.sub.frequency.setTargetAtTime(freq / 2, t, 0.08);
    this.engine.lfo.frequency.setTargetAtTime(14 + rpm * 30, t, 0.1);
    this.engine.filter.frequency.setTargetAtTime(300 + rpm * 900, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(flying && plane.fuel > 0 ? 0.05 + plane.throttle * 0.075 : 0, t, 0.12);
    this.wind.gain.gain.setTargetAtTime(flying ? Math.min(0.16, plane.speed * 0.0016) : 0.015, t, 0.15);
    this.wind.filter.frequency.setTargetAtTime(420 + plane.speed * 9, t, 0.2);
  }
  tone(freq, dur, type = 'sine', gain = 0.16, slideTo = null, delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }
  noiseBurst(dur, gain = 0.2, freq = 500) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(filter); filter.connect(g); g.connect(this.master);
    src.start();
  }
  ring(centre) {
    this.tone(centre ? 1318 : 1046, 0.5, 'sine', 0.18);
    this.tone(centre ? 1975 : 1568, 0.65, 'sine', 0.13, null, 0.07);
    if (centre) this.tone(2637, 0.8, 'sine', 0.09, null, 0.14);
  }
  drop() { this.tone(1500, 0.9, 'sine', 0.07, 620); }
  parcelScore(good) {
    if (good) { this.tone(880, 0.35, 'triangle', 0.16); this.tone(1174, 0.5, 'triangle', 0.14, null, 0.1); }
    else this.tone(392, 0.4, 'triangle', 0.12, 330);
  }
  stallHorn() { this.tone(740, 0.16, 'square', 0.045); }
  thud(hard) {
    this.noiseBurst(hard ? 0.7 : 0.35, hard ? 0.4 : 0.2, hard ? 300 : 520);
    this.tone(hard ? 58 : 82, hard ? 0.8 : 0.45, 'sine', 0.3, 40);
  }
  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.55, 'triangle', 0.15, null, i * 0.13));
  }
  click() { this.tone(660, 0.07, 'triangle', 0.08); }
}
