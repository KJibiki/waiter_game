// BGM(外部ファイルを使わず、その場で作る。にぎやかで、はずむ感じの曲)
// 曲は、この試作のために作った原曲。既存の曲のメロディーは使っていない。
// audio/bgm.mp3 を置くと、そちらを代わりに流す(使う音源の利用条件は、自分で確認すること)。

const BPM = 152, STEP = 60 / BPM / 4;         // 16分音符の長さ(秒)
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// 8小節の繰り返し: C | Am | F | G | C | Am | Dm | G
const ROOTS = [36, 33, 41, 43, 36, 33, 38, 43];
const CHORDS = [[60, 64, 67], [57, 60, 64], [60, 65, 69], [59, 62, 67], [60, 64, 67], [57, 60, 64], [62, 65, 69], [59, 62, 67]];
// メロディー: [小節内の位置(16分), 音の高さ(MIDI), 長さ(16分)]
const MELODY = [
  [[0, 76, 2], [2, 79, 1], [3, 76, 1], [4, 72, 2], [6, 74, 2], [8, 76, 2], [10, 79, 2], [12, 81, 1], [13, 79, 1], [14, 76, 2]],
  [[0, 81, 2], [2, 79, 1], [3, 76, 1], [4, 72, 2], [6, 76, 2], [8, 74, 2], [10, 72, 2], [12, 69, 2], [14, 72, 2]],
  [[0, 77, 2], [2, 81, 2], [4, 84, 1], [5, 81, 1], [6, 77, 2], [8, 79, 2], [10, 77, 1], [11, 76, 1], [12, 72, 4]],
  [[0, 74, 2], [2, 79, 2], [4, 83, 2], [6, 79, 2], [8, 74, 2], [10, 71, 2], [12, 74, 2], [14, 79, 2]],
  [[0, 84, 2], [2, 79, 1], [3, 84, 1], [4, 88, 2], [6, 84, 2], [8, 79, 2], [10, 76, 2], [12, 79, 1], [13, 84, 1], [14, 79, 2]],
  [[0, 81, 2], [2, 84, 2], [4, 81, 1], [5, 79, 1], [6, 76, 2], [8, 72, 2], [10, 76, 2], [12, 81, 4]],
  [[0, 77, 2], [2, 74, 1], [3, 77, 1], [4, 81, 2], [6, 77, 2], [8, 74, 2], [10, 77, 2], [12, 81, 1], [13, 84, 1], [14, 81, 2]],
  [[0, 83, 2], [2, 79, 1], [3, 74, 1], [4, 79, 2], [6, 83, 2], [8, 86, 2], [10, 83, 2], [12, 79, 2], [14, 83, 2]],
];
const BASS = [[0, 0], [2, 0], [4, 7], [6, 0], [8, 0], [10, 7], [12, 12], [14, 7]]; // [位置, ルートからの音程]

export class Bgm {
  constructor() { this.timer = null; this.step = 0; this.next = 0; this.volume = 0.4; this.on = true; this.audio = null; this.notes = 0; }

  async start(ctx) {
    this.stop(true);
    this.ctx = ctx;
    if (!this.on) return;
    if (this.fileOk === undefined) { try { this.fileOk = (await fetch('audio/bgm.mp3', { method: 'HEAD' })).ok; } catch { this.fileOk = false; } }
    if (this.fileOk) {
      this.audio = this.audio || Object.assign(new Audio('audio/bgm.mp3'), { loop: true });
      this.audio.volume = this.volume; this.audio.currentTime = 0; this.audio.play().catch(() => {});
      return;
    }
    this.out = ctx.createGain(); this.out.gain.value = this.volume * 0.5; this.out.connect(ctx.destination);
    const len = Math.floor(ctx.sampleRate * 0.5); this.nbuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.nbuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.step = 0; this.next = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 30);
  }

  stop(now = false) {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.audio) { this.audio.pause(); }
    if (this.out) { const o = this.out; this.out = null; if (now) o.disconnect(); else { o.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25); setTimeout(() => o.disconnect(), 1500); } }
  }

  setVolume(v) { this.volume = v; if (this.out) this.out.gain.value = v * 0.5; if (this.audio) this.audio.volume = v; }
  setOn(on) { this.on = on; if (!on) this.stop(); else if (this.ctx && !this.timer && this.running) this.start(this.ctx); }

  schedule() {
    const c = this.ctx;
    while (this.next < c.currentTime + 0.2) { this.play(this.step, this.next); this.step = (this.step + 1) % 128; this.next += STEP; }
  }

  play(step, t) {
    if (!this.out) return;
    const bar = Math.floor(step / 16), s = step % 16;
    for (const [p, m, l] of MELODY[bar]) if (p === s) this.osc('square', mtof(m), t, STEP * l * 0.9, 0.07, 3200);
    for (const [p, iv] of BASS) if (p === s) this.osc('triangle', mtof(ROOTS[bar] + iv), t, STEP * 1.8, 0.32, 900);
    if (s % 4 === 2) for (const m of CHORDS[bar]) this.osc('square', mtof(m), t, STEP * 0.9, 0.025, 2400);
    if (s % 4 === 0 || (s === 14 && bar % 4 === 3)) this.kick(t);
    if (s === 4 || s === 12) this.hit(t, 0.25, 1500, 0.14);
    if (s % 2 === 0) this.hit(t, s % 8 === 6 ? 0.09 : 0.04, 7000, s % 8 === 6 ? 0.1 : 0.05);
  }

  osc(type, f, t, dur, vol, lp) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain(), fl = c.createBiquadFilter();
    o.type = type; o.frequency.value = f; fl.type = 'lowpass'; fl.frequency.value = lp;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(fl).connect(g).connect(this.out); o.start(t); o.stop(t + dur + 0.02); this.notes++;
  }
  kick(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.55, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g).connect(this.out); o.start(t); o.stop(t + 0.2);
  }
  hit(t, dur, hp, vol) {
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
    s.buffer = this.nbuf; f.type = 'highpass'; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.out); s.start(t); s.stop(t + dur + 0.02);
  }
}
