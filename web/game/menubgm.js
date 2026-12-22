// タイトル・ステージ選択の BGM(その場で合成する。外部ファイルは使わない)
// プレイ中の BGM(速い電子音)とは毛色を変えて、夜のステーキ屋で流れていそうな、ゆったりしたボサノバ。
// 曲は、この試作のために作った原曲。
//
// 構成(8小節 × 2 = 約40秒で1周。BPM 96、8分音符で刻む)
//   A: Fmaj7 | Dm7 | Gm7 | C7 | Am7 | D7 | Gm7 | C7
//   B: Bbmaj7 | Bbm6 | Am7 | D7 | Gm7 | C7 | Fmaj7 | C7
// 重ねている音: エレピ(FM の柔らかい音。トレモロ付き)、ナイロン弦のギター(はじく音でボサノバのリズム)、
//   ウッドベース(1拍目と3拍目の手前)、ブラシ(サッ・サッ)とシェイカー、ビブラフォンの旋律

const BPM = 96, STEP = 60 / BPM / 2;           // 8分音符の長さ(秒)
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// [ルート(ベース), 和音の構成音(MIDI)]
const CH = [
  [41, [57, 60, 64, 65]], [38, [57, 60, 62, 65]], [43, [58, 62, 65, 67]], [36, [58, 60, 64, 67]],
  [45, [55, 60, 64, 67]], [38, [54, 57, 60, 62]], [43, [58, 62, 65, 67]], [36, [58, 61, 64, 67]],
  [46, [57, 58, 62, 65]], [46, [55, 58, 61, 65]], [45, [55, 60, 64, 67]], [38, [54, 57, 60, 62]],
  [43, [58, 62, 65, 69]], [36, [58, 60, 64, 67]], [41, [57, 60, 64, 65]], [36, [58, 60, 64, 67]],
];
// ビブラフォンの旋律: 小節ごとに [8分の位置(0〜7), 音の高さ, 長さ(8分)]
const MEL = [
  [[0, 81, 3], [3, 79, 1], [4, 77, 2], [6, 76, 2]],
  [[0, 74, 2], [2, 77, 1], [3, 81, 3], [7, 79, 1]],
  [[0, 77, 3], [3, 74, 2], [5, 70, 1], [6, 74, 2]],
  [[0, 72, 6], [7, 76, 1]],
  [[0, 79, 3], [3, 76, 1], [4, 72, 2], [6, 76, 2]],
  [[0, 78, 2], [2, 74, 1], [3, 72, 3], [6, 69, 2]],
  [[0, 70, 2], [2, 74, 2], [4, 77, 2], [6, 81, 2]],
  [[0, 79, 4], [5, 76, 1], [6, 72, 2]],
  [[0, 77, 3], [3, 81, 1], [4, 84, 2], [6, 81, 2]],
  [[0, 79, 3], [3, 77, 1], [4, 73, 4]],
  [[0, 76, 2], [2, 79, 1], [3, 84, 3], [6, 83, 1], [7, 81, 1]],
  [[0, 78, 4], [5, 74, 1], [6, 72, 2]],
  [[0, 74, 2], [2, 77, 2], [4, 81, 2], [6, 79, 1], [7, 77, 1]],
  [[0, 76, 3], [3, 72, 1], [4, 70, 4]],
  [[0, 69, 2], [2, 72, 1], [3, 76, 3], [6, 77, 2]],
  [[0, 76, 4]],
];
// ボサノバのギター(8分の位置。2小節で1つの型)
const GUIT = [[0, 3, 5], [2, 4, 6]];
// ベース: 1拍目にルート、3拍目の手前(8分の3つ目)に5度、4拍目にルート
const BASS = [[0, 0, 3], [3, 7, 1], [4, 7, 2], [6, 0, 2]];

export class MenuBgm {
  constructor() { this.timer = null; this.volume = 0.6; this.on = true; this.playing = false; }

  prepare(ctx) {
    this.ctx = ctx;
    this.out = ctx.createGain(); this.out.gain.setValueAtTime(0.0001, ctx.currentTime);
    this.out.gain.exponentialRampToValueAtTime(this.volume * 0.55 + 0.0001, ctx.currentTime + 1.2); // ふわっと始める
    this.out.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3; comp.connect(this.out);
    this.mix = ctx.createGain(); this.mix.connect(comp);
    // 部屋の残響
    const len = Math.floor(ctx.sampleRate * 2.2), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
    this.rev = ctx.createConvolver(); this.rev.buffer = b;
    const rg = ctx.createGain(); rg.gain.value = 0.35; this.rev.connect(rg).connect(this.mix);
    const nl = ctx.sampleRate, nb = ctx.createBuffer(1, nl, ctx.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nl; i++) nd[i] = Math.random() * 2 - 1;
    this.nbuf = nb; this.pl = new Map();
  }

  start(ctx) {
    if (!this.on || this.playing) return;
    this.playing = true;
    this.prepare(ctx);
    this.step = 0; this.next = ctx.currentTime + 0.15;
    this.timer = setInterval(() => this.schedule(), 40);
  }
  stop() {
    this.playing = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.out) { const o = this.out, c = this.ctx; this.out = null; o.gain.cancelScheduledValues(c.currentTime); o.gain.setTargetAtTime(0, c.currentTime, 0.3); setTimeout(() => o.disconnect(), 2000); }
  }
  setVolume(v) { this.volume = v; if (this.out) this.out.gain.setTargetAtTime(v * 0.55 + 0.0001, this.ctx.currentTime, 0.1); }
  setOn(on, ctx) { this.on = on; if (!on) this.stop(); else if (ctx && this.wanted) this.start(ctx); }

  schedule() {
    const c = this.ctx;
    while (this.next < c.currentTime + 0.25) { this.play(this.step, this.next); this.step = (this.step + 1) % 128; this.next += STEP * (this.step % 2 ? 1.08 : 0.92); } // 少し跳ねる
  }

  play(step, t) {
    if (!this.out) return;
    const bar = Math.floor(step / 8), s = step % 8, [root, chord] = CH[bar];
    // エレピ: 小節の頭と、4拍目の裏で、和音をやわらかく
    if (s === 0 || (s === 7 && bar % 2 === 1)) chord.forEach((m, i) => this.epiano(mtof(m), t + i * 0.012, s === 0 ? STEP * 6.5 : STEP * 1.5, 0.05));
    // ギター(ボサノバの刻み): 和音の上の3音を、2小節で1つの型で
    if (GUIT[bar % 2].includes(s)) { chord.slice(1).forEach((m, i) => this.pluck(mtof(m), t + i * 0.008, 0.07)); }
    // ベース
    for (const [p, iv, l] of BASS) if (p === s) this.bass(mtof(root + iv - (root + iv > 45 ? 12 : 0)), t, STEP * l * 0.95);
    // ブラシ: 2拍目と4拍目に「サッ」、8分ずっと小さなシェイカー
    if (s === 2 || s === 6) this.noise(t, 0.22, 'bandpass', 2500, 0.08, 0.02);
    this.noise(t, 0.05, 'highpass', 7000, s % 2 ? 0.022 : 0.035, 0.002);
    if (s === 0) this.noise(t, 0.08, 'lowpass', 180, 0.12, 0.003); // 柔らかい足元のバスドラ
    // ビブラフォンの旋律
    for (const [p, m, l] of MEL[bar]) if (p === s) this.vibe(mtof(m), t, STEP * l + 0.6);
  }

  // エレピ: FM(1:1 に近い比)で、柔らかいベルのような音。トレモロで揺らす
  epiano(f, t, dur, vol) {
    const c = this.ctx, car = c.createOscillator(), mod = c.createOscillator(), mg = c.createGain(), g = c.createGain(), trem = c.createOscillator(), tg = c.createGain();
    car.frequency.value = f; mod.frequency.value = f * 1.0; mg.gain.setValueAtTime(f * 1.2, t); mg.gain.exponentialRampToValueAtTime(f * 0.15, t + 0.6);
    mod.connect(mg).connect(car.frequency);
    trem.frequency.value = 4.8; tg.gain.value = vol * 0.25; trem.connect(tg).connect(g.gain);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    car.connect(g); this.send(g, 0.4);
    for (const o of [car, mod, trem]) { o.start(t); o.stop(t + dur + 0.05); }
  }
  // ビブラフォン: サイン波 + 4倍音、ゆっくりした揺れ
  vibe(f, t, dur) {
    const c = this.ctx, g = c.createGain(), o1 = c.createOscillator(), o2 = c.createOscillator(), g2 = c.createGain(), trem = c.createOscillator(), tg = c.createGain();
    o1.frequency.value = f; o2.frequency.value = f * 4; g2.gain.setValueAtTime(0.25, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o2.connect(g2).connect(g); o1.connect(g);
    trem.frequency.value = 5.5; tg.gain.value = 0.025; trem.connect(tg).connect(g.gain);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.1, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    this.send(g, 0.5);
    for (const o of [o1, o2, trem]) { o.start(t); o.stop(t + dur + 0.05); }
  }
  // ウッドベース: 低いサイン波 + 少し三角波、指で弾いたように頭を強く
  bass(f, t, dur) {
    const c = this.ctx, g = c.createGain(), o = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter();
    o.frequency.value = f; o2.type = 'triangle'; o2.frequency.value = f; lp.type = 'lowpass'; lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(250, t + 0.15);
    o.connect(g); o2.connect(lp).connect(g);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.32, t + 0.008); g.gain.exponentialRampToValueAtTime(0.12, t + 0.12); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    this.send(g, 0.05);
    for (const x of [o, o2]) { x.start(t); x.stop(t + dur + 0.05); }
  }
  // ナイロン弦(はじく音を作って、使い回す)
  pluck(f, t, vol) {
    const c = this.ctx, key = Math.round(f);
    let b = this.pl.get(key);
    if (!b) {
      const len = Math.floor(c.sampleRate * 0.9), p = Math.max(2, Math.round(c.sampleRate / f)), d = new Float32Array(len);
      for (let i = 0; i < p; i++) d[i] = Math.random() * 2 - 1;
      for (let i = p; i < len; i++) d[i] = 0.497 * (d[i - p] + d[i - p + 1 < i ? i - p + 1 : i - p]);
      b = c.createBuffer(1, len, c.sampleRate); b.copyToChannel(d, 0); this.pl.set(key, b);
    }
    const s = c.createBufferSource(), g = c.createGain(), lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 2600; s.buffer = b; g.gain.value = vol;
    s.connect(lp).connect(g); this.send(g, 0.3); s.start(t);
  }
  noise(t, dur, type, freq, vol, atk) {
    const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.nbuf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + atk); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    s.connect(f).connect(g); this.send(g, 0.15); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05);
  }
  send(node, wet) { node.connect(this.mix); if (wet > 0) { const w = this.ctx.createGain(); w.gain.value = wet; node.connect(w).connect(this.rev); } }
}
