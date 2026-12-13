// BGM(外部ファイルを使わず、その場で作る)。電子音で、低音が強く、にぎやかな曲。
// 曲は、この試作のために作った原曲。既存の曲のメロディーは使っていない。
// audio/bgm.mp3 を置くと、そちらを代わりに流す(使う音源の利用条件は、自分で確認すること)。
//
// 構成(16小節 = 約25秒で1周)
//   前半8小節(A): C | Am | F | G | C | Am | Dm | G
//   後半8小節(B): F | G | Em | Am | Dm | G | C | G  (もりあがる。アルペジオと手拍子が入る)
// 重ねている音: 低音(ノコギリ波 + 低いサイン波)、主旋律(2本を少しずらして厚くする)、
//   ハモり(主旋律の下の和音の音)、パッド(のばす和音)、アルペジオ、ドラム。
//   キックのたびに、ほかの音の音量が下がる(ポンプ効果)。

const BPM = 152, STEP = 60 / BPM / 4;         // 16分音符の長さ(秒)
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

const ROOTS = [36, 33, 41, 43, 36, 33, 38, 43, 41, 43, 40, 33, 38, 43, 36, 43];
const CHORDS = [[60, 64, 67], [57, 60, 64], [60, 65, 69], [59, 62, 67], [60, 64, 67], [57, 60, 64], [62, 65, 69], [59, 62, 67],
  [60, 65, 69], [59, 62, 67], [59, 64, 67], [57, 60, 64], [62, 65, 69], [59, 62, 67], [60, 64, 67], [59, 62, 67]];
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
  // ここから後半(B)
  [[0, 81, 2], [2, 84, 2], [4, 81, 1], [5, 79, 1], [6, 77, 2], [8, 79, 2], [10, 81, 2], [12, 84, 4]],
  [[0, 83, 2], [2, 86, 2], [4, 83, 1], [5, 81, 1], [6, 79, 2], [8, 81, 2], [10, 83, 2], [12, 86, 4]],
  [[0, 79, 2], [2, 83, 2], [4, 88, 2], [6, 86, 2], [8, 83, 2], [10, 79, 2], [12, 76, 2], [14, 79, 2]],
  [[0, 81, 2], [2, 84, 2], [4, 88, 2], [6, 84, 2], [8, 81, 2], [10, 84, 1], [11, 88, 1], [12, 91, 4]],
  [[0, 86, 2], [2, 81, 2], [4, 77, 2], [6, 81, 2], [8, 86, 2], [10, 84, 2], [12, 81, 2], [14, 77, 2]],
  [[0, 83, 2], [2, 79, 2], [4, 74, 2], [6, 79, 2], [8, 83, 2], [10, 86, 2], [12, 83, 1], [13, 86, 1], [14, 91, 2]],
  [[0, 88, 2], [2, 84, 2], [4, 79, 2], [6, 84, 2], [8, 88, 2], [10, 91, 2], [12, 88, 4]],
  [[4, 86, 2], [6, 83, 2], [8, 86, 4], [12, 79, 2], [14, 83, 2]],
];
// 低音(16分ごと。数字はルートからの音程、null は休み)
const BASS_A = [0, null, 12, 0, 0, null, 12, 7, 0, null, 12, 0, 7, null, 12, 5];
const BASS_B = [0, 0, 12, 0, 0, 0, 12, 7, 0, 0, 12, 0, 7, 7, 12, 5];

// 主旋律の下に、和音の音でハモりを作る(3〜9半音下で、和音に含まれる音のうち、いちばん近いもの)
function harmony(note, chord) {
  const pcs = chord.map((m) => m % 12);
  for (let d = 3; d <= 9; d++) if (pcs.includes((note - d) % 12)) return note - d;
  return note - 5;
}

export class Bgm {
  constructor() { this.timer = null; this.step = 0; this.next = 0; this.volume = 0.6; this.on = true; this.audio = null; this.notes = 0; this.running = false; }

  // 音の通り道: 旋律・低音 → 音量が下がる回路(ポンプ) → 全体 → 圧縮 → 出力。ドラムは、ポンプを通らない
  prepare(ctx) {
    this.ctx = ctx;
    this.out = ctx.createGain(); this.out.gain.value = this.volume * 0.5; this.out.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.12;
    comp.connect(this.out);
    this.mix = ctx.createGain(); this.mix.connect(comp);
    this.duck = ctx.createGain(); this.duck.connect(this.mix);
    this.drum = ctx.createGain(); this.drum.connect(this.mix);
    this.bass = ctx.createGain(); this.bass.gain.value = 1;
    const sh = ctx.createWaveShaper(), cv = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; cv[i] = Math.tanh(x * 3.2); }
    sh.curve = cv; sh.oversample = '2x';
    this.bass.connect(sh); sh.connect(this.duck);
    const len = Math.floor(ctx.sampleRate * 0.6); this.nbuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.nbuf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  async start(ctx) {
    this.stop(true);
    if (!this.on) return;
    if (this.fileOk === undefined) { try { this.fileOk = (await fetch('audio/bgm.mp3', { method: 'HEAD' })).ok; } catch { this.fileOk = false; } }
    if (this.fileOk) {
      this.audio = this.audio || Object.assign(new Audio('audio/bgm.mp3'), { loop: true });
      this.audio.volume = this.volume; this.audio.currentTime = 0; this.audio.play().catch(() => {});
      this.ctx = ctx; return;
    }
    this.prepare(ctx);
    this.step = 0; this.next = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 30);
  }

  stop(now = false) {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.audio) this.audio.pause();
    if (this.out) { const o = this.out; this.out = null; if (now) o.disconnect(); else { o.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25); setTimeout(() => o.disconnect(), 1500); } }
  }

  setVolume(v) { this.volume = v; if (this.out) this.out.gain.value = v * 0.5; if (this.audio) this.audio.volume = v; }
  setOn(on) { this.on = on; if (!on) this.stop(); else if (this.ctx && !this.timer && this.running) this.start(this.ctx); }

  schedule() {
    const c = this.ctx;
    while (this.next < c.currentTime + 0.2) { this.play(this.step, this.next); this.step = (this.step + 1) % 256; this.next += STEP; }
  }

  // 1つの16分音符ぶんの演奏(step: 0〜255)
  play(step, t) {
    if (!this.out) return;
    const bar = Math.floor(step / 16), s = step % 16, B = bar >= 8;
    const chord = CHORDS[bar], root = ROOTS[bar];

    // 低音: ノコギリ波(1オクターブ上。小さなスピーカーでも聞こえる)と、低いサイン波
    const iv = (B ? BASS_B : BASS_A)[s];
    if (iv !== null) {
      const bn = root + 12 + (iv >= 12 ? iv - 12 : iv);   // 130Hz前後(ノートPCのスピーカーでも出る高さ)
      this.voice('sawtooth', [mtof(bn), mtof(bn) * 1.005], t, STEP * 1.05, 0.34, 900 + (s % 4 === 2 ? 1400 : 0), 0.003, this.bass);
      this.voice('square', [mtof(bn - 12)], t, STEP * 1.2, 0.22, 500, 0.003, this.bass);
      this.voice('sine', [mtof(bn - 12)], t, STEP * 1.6, 0.3, 300, 0.003, 0);
    }
    // パッド(のばす和音)
    if (s === 0) for (const m of chord) this.voice('sawtooth', [mtof(m - 12), mtof(m - 12) * 1.004], t, STEP * 15, 0.03, 1800, 0.25, 0);
    // アルペジオ(後半と、前半の終わりの4小節)
    if (B || bar >= 4) { const arp = [0, 1, 2, 1][s % 4]; this.voice('square', [mtof(chord[arp] + 12)], t, STEP * 0.8, B ? 0.07 : 0.045, 3500, 0.002, 0); }
    // 主旋律(2本を少しずらして厚くする)、ハモり、1オクターブ下
    for (const [p, m, l] of MELODY[bar]) if (p === s) {
      const d = STEP * l * 0.92;
      this.voice('sawtooth', [mtof(m), mtof(m) * 1.007], t, d, 0.08, 4200, 0.008, 0);
      this.voice('square', [mtof(harmony(m, chord))], t, d, 0.05, 2800, 0.01, 0);
      this.voice('square', [mtof(m - 12)], t, d, 0.03, 1800, 0.01, 0);
    }
    // ドラム
    if (s % 4 === 0 || (s === 10 && bar % 2 === 1) || (B && s === 14)) this.kick(t);
    if (s === 4 || s === 12) { this.snare(t, 0.22); if (B) this.clap(t); }
    if (s % 2 === 0) this.hat(t, 0.035, 7500, s % 4 === 0 ? 0.05 : 0.03);
    if (s % 4 === 2) this.hat(t, B ? 0.14 : 0.07, 6500, B ? 0.06 : 0.045); // 裏拍の「シャッ」
    if (B && s % 2 === 1) this.hat(t, 0.02, 9000, 0.02);
    if (s === 0 && (bar === 0 || bar === 8)) this.crash(t);
    if ((bar === 7 || bar === 15) && s >= 12) this.snare(t, 0.12 + (s - 12) * 0.04); // 小節の終わりのフィル
    if (bar === 15 && s === 15) this.crash(t + STEP);
  }

  // 音を1つ出す。freqs: 同時に鳴らす周波数(2つなら、少しずれて厚くなる)
  voice(type, freqs, t, dur, vol, lp, atk, dest) {
    const c = this.ctx, g = c.createGain(), fl = c.createBiquadFilter();
    fl.type = 'lowpass'; fl.frequency.value = lp; fl.Q.value = 0.7;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + Math.max(0.002, atk));
    g.gain.setValueAtTime(vol, t + Math.max(0.003, dur * 0.7)); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    for (const f of freqs) { const o = c.createOscillator(); o.type = type; o.frequency.value = f; o.connect(fl); o.start(t); o.stop(t + dur + 0.03); }
    fl.connect(g).connect(dest || this.duck); this.notes++;
  }
  kick(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.1);
    g.gain.setValueAtTime(1.0, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    this.noiseHit(t, 0.012, 2500, 0.2);
    o.connect(g).connect(this.drum); o.start(t); o.stop(t + 0.25);
    // ポンプ効果: 旋律・低音の音量を、いったん下げて、すぐに戻す
    const dg = this.duck.gain; dg.cancelScheduledValues(t); dg.setValueAtTime(0.35, t); dg.linearRampToValueAtTime(1, t + 0.18);
  }
  snare(t, vol) {
    this.noiseHit(t, 0.16, 1400, vol);
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    g.gain.setValueAtTime(vol * 0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(g).connect(this.drum); o.start(t); o.stop(t + 0.12);
  }
  clap(t) { for (const d of [0, 0.012, 0.024]) this.noiseHit(t + d, 0.07, 1800, 0.07); }
  hat(t, dur, hp, vol) { this.noiseHit(t, dur, hp, vol); }
  crash(t) { this.noiseHit(t, 0.9, 5000, 0.09); }
  noiseHit(t, dur, hp, vol) {
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
    s.buffer = this.nbuf; f.type = 'highpass'; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(this.drum); s.start(t); s.stop(t + dur + 0.02);
  }
}
