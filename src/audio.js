// Procedural WebAudio Synthesizer for Doraemon's 4D Gadgets & Forest Ambience

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.copterOsc = null;
    this.copterGain = null;
    this.shrinkOsc = null;
    this.shrinkGain = null;
    this.bgmTimer = null;
    this.noteIdx = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.42;
    this.master.connect(this.ctx.destination);

    this._setupContinuousLoops();
    this._startGentleBGM();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0.0 : 0.42, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  _setupContinuousLoops() {
    const t = this.ctx.currentTime;

    // Take-Copter soft whirring rotor loop
    this.copterOsc = this.ctx.createOscillator();
    this.copterLfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    this.copterGain = this.ctx.createGain();

    this.copterOsc.type = 'triangle';
    this.copterOsc.frequency.setValueAtTime(92, t);
    this.copterLfo.frequency.setValueAtTime(17, t);
    lfoGain.gain.setValueAtTime(28, t);
    this.copterGain.gain.setValueAtTime(0.0, t);

    this.copterLfo.connect(lfoGain);
    lfoGain.connect(this.copterOsc.frequency);
    this.copterOsc.connect(this.copterGain);
    this.copterGain.connect(this.master);
    this.copterOsc.start(t);
    this.copterLfo.start(t);

    // Small Light classic futuristic warble loop
    this.shrinkOsc = this.ctx.createOscillator();
    this.shrinkLfo = this.ctx.createOscillator();
    const sLfoGain = this.ctx.createGain();
    this.shrinkGain = this.ctx.createGain();

    this.shrinkOsc.type = 'sine';
    this.shrinkOsc.frequency.setValueAtTime(680, t);
    this.shrinkLfo.frequency.setValueAtTime(9.5, t);
    sLfoGain.gain.setValueAtTime(145, t);
    this.shrinkGain.gain.setValueAtTime(0.0, t);

    this.shrinkLfo.connect(sLfoGain);
    sLfoGain.connect(this.shrinkOsc.frequency);
    this.shrinkOsc.connect(this.shrinkGain);
    this.shrinkGain.connect(this.master);
    this.shrinkOsc.start(t);
    this.shrinkLfo.start(t);
  }

  setCopterActive(active, speedRatio = 0) {
    if (!this.ctx || !this.copterGain) return;
    const t = this.ctx.currentTime;
    this.copterGain.gain.setTargetAtTime(active ? 0.14 : 0.0, t, 0.08);
    if (active) {
      this.copterOsc.frequency.setTargetAtTime(95 + speedRatio * 38, t, 0.1);
    }
  }

  setShrinkBeamActive(active) {
    if (!this.ctx || !this.shrinkGain) return;
    this.shrinkGain.gain.setTargetAtTime(active ? 0.13 : 0.0, this.ctx.currentTime, 0.05);
  }

  playAirCannon() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;

    // Sub punch
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.28);
    gain.gain.setValueAtTime(0.55, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.30);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.31);

    // Compressed air whoosh burst
    const bufSize = Math.floor(this.ctx.sampleRate * 0.22);
    const buffer = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufSize);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.exponentialRampToValueAtTime(260, t + 0.22);
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.35, t);
    nGain.gain.exponentialRampToValueAtTime(0.01, t + 0.22);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.master);
    noise.start(t);
  }

  playBarrierPulse() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    [392, 523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t + i * 0.03);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.25, t + 0.45);
      g.gain.setValueAtTime(0.16, t + i * 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.48);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t + i * 0.03);
      osc.stop(t + 0.5);
    });
  }

  playJump() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, t);
    osc.frequency.exponentialRampToValueAtTime(520, t + 0.16);
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.19);
  }

  playHit(isShrunk = false) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    const base = isShrunk ? 540 : 180;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.45, t + 0.14);
    g.gain.setValueAtTime(0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.16);
  }

  playPickup(type = 'dorayaki') {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const notes = type === 'crystal' ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t + idx * 0.065);
      g.gain.setValueAtTime(0.2, t + idx * 0.065);
      g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.065 + 0.25);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t + idx * 0.065);
      osc.stop(t + idx * 0.065 + 0.26);
    });
  }

  playDoorWarp() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const notes = [330, 440, 554.37, 659.25, 880, 1108.7];
    notes.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t + idx * 0.055);
      g.gain.setValueAtTime(0.18, t + idx * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, t + idx * 0.055 + 0.35);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t + idx * 0.055);
      osc.stop(t + idx * 0.055 + 0.36);
    });
  }

  _startGentleBGM() {
    if (this.bgmTimer) return;
    // Cheerful whimsical woodland marimba/celesta pentatonic motif
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 880.0, 783.99, 659.25, 587.33];
    this.bgmTimer = setInterval(() => {
      if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
      if (Math.random() < 0.22) return; // natural breathing rests
      const freq = scale[this.noteIdx % scale.length];
      this.noteIdx += Math.random() < 0.7 ? 1 : 2;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * 0.5, t);
      g.gain.setValueAtTime(0.045, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.65);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t);
      osc.stop(t + 0.68);
    }, 460);
  }
}
