// 効果音(外部ファイルは使わず、その場で合成する)
// 部品: 残響(Convolver)・FM の鐘・弦をはじく音(Karplus-Strong)・太鼓・拍子木・金管(のこぎり波を重ねてフィルタ)・シンバル
// createSfx(ctx, getLevel) が、場面ごとの音を返す。音量は getLevel()(0〜1)

const NOTE = (n) => 440 * 2 ** ((n - 69) / 12); // MIDI の番号 → 周波数
const N = { C3: 48, D3: 50, E3: 52, F3: 53, G3: 55, A3: 57, Bb3: 58, B3: 59, C4: 60, D4: 62, Eb4: 63, E4: 64, F4: 65, G4: 67, Ab4: 68, A4: 69, Bb4: 70, B4: 71, C5: 72, D5: 74, E5: 76, F5: 77, G5: 79, A5: 81, C6: 84, E6: 88, G6: 91, C7: 96 };
const f = (name) => NOTE(N[name]);

export function createSfx(ctx, getLevel = () => 1) {
  // 出口: 音量 → まとめて圧縮(大きな音が割れないように) → スピーカー。残響へも少し送る
  const master = ctx.createGain();
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.2;
  master.connect(comp).connect(ctx.destination);
  const rev = ctx.createConvolver(); rev.buffer = impulse(2.4, 2.6);
  const revOut = ctx.createGain(); revOut.gain.value = 0.9; rev.connect(revOut).connect(master);
  const now = () => ctx.currentTime;
  const out = (node, wet = 0.2) => { node.connect(master); if (wet > 0) { const s = ctx.createGain(); s.gain.value = wet; node.connect(s).connect(rev); } };
  const setLevel = () => { master.gain.value = Math.max(0, getLevel()); };

  function impulse(sec, decay) {
    const len = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** decay; }
    return b;
  }
  const noiseBuf = (() => { const len = ctx.sampleRate * 2, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1; return b; })();

  // 音量の形: a 秒で立ち上がり、dur 秒で消える
  function env(g, t, vol, a, dur, curve = 'exp') {
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + a);
    if (curve === 'exp') g.gain.exponentialRampToValueAtTime(0.0001, t + a + dur); else g.gain.linearRampToValueAtTime(0, t + a + dur);
  }
  // 発振器1つ(フィルタ・音程の滑り・ビブラート付き)
  function voice({ t = now(), freq, to = null, glide = 0.1, type = 'sine', vol = 0.2, a = 0.005, dur = 0.3, lp = null, lpTo = null, q = 1, vib = 0, vibRate = 5.5, detune = 0, wet = 0.2, curve = 'exp' }) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.detune.value = detune;
    o.frequency.setValueAtTime(freq, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + glide);
    let node = o;
    if (lp) { const fl = ctx.createBiquadFilter(); fl.type = 'lowpass'; fl.Q.value = q; fl.frequency.setValueAtTime(lp, t); if (lpTo) fl.frequency.exponentialRampToValueAtTime(lpTo, t + a + dur * 0.5); node = node.connect(fl); }
    if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = vibRate; lg.gain.value = vib; l.connect(lg).connect(o.frequency); l.start(t); l.stop(t + a + dur + 0.1); }
    node.connect(g); env(g, t, vol, a, dur, curve); out(g, wet);
    o.start(t); o.stop(t + a + dur + 0.1);
  }
  // 雑音(帯域を絞る・中心を動かす)
  function hiss({ t = now(), dur = 0.2, vol = 0.2, type = 'bandpass', freq = 2000, to = null, q = 1, a = 0.002, wet = 0.15, curve = 'exp' }) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.Q.value = q; fl.frequency.setValueAtTime(freq, t); if (to) fl.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain(); s.connect(fl).connect(g); env(g, t, vol, a, dur, curve); out(g, wet);
    s.start(t, Math.random()); s.stop(t + a + dur + 0.05);
  }
  // FM の鐘(ratio が整数でないほど金属っぽい)
  function bell({ t = now(), freq, ratio = 1.4, index = 2, vol = 0.15, dur = 1.2, wet = 0.35 }) {
    const c = ctx.createOscillator(), m = ctx.createOscillator(), mg = ctx.createGain(), g = ctx.createGain();
    c.frequency.value = freq; m.frequency.value = freq * ratio;
    mg.gain.setValueAtTime(freq * index, t); mg.gain.exponentialRampToValueAtTime(freq * 0.05, t + dur);
    m.connect(mg).connect(c.frequency); c.connect(g); env(g, t, vol, 0.002, dur); out(g, wet);
    c.start(t); m.start(t); c.stop(t + dur + 0.1); m.stop(t + dur + 0.1);
  }
  // 弦をはじく音(琴・木琴のような手ざわり)
  const pluckCache = new Map();
  function pluck({ t = now(), freq, vol = 0.3, dur = 1.2, bright = 0.5, wet = 0.3 }) {
    const key = `${Math.round(freq)}/${bright}`;
    let b = pluckCache.get(key);
    if (!b) {
      const len = Math.floor(ctx.sampleRate * dur), p = Math.round(ctx.sampleRate / freq), d = new Float32Array(len);
      for (let i = 0; i < p; i++) d[i] = Math.random() * 2 - 1;
      const k = 0.5 * (0.996 + 0.003 * bright);
      for (let i = p; i < len; i++) d[i] = k * (d[i - p] + d[i - p + 1 < i ? i - p + 1 : i - p]);
      b = ctx.createBuffer(1, len, ctx.sampleRate); b.copyToChannel(d, 0); pluckCache.set(key, b);
    }
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = vol; s.connect(g); out(g, wet); s.start(t);
  }
  // 太鼓(皮の音: 音程が下がる正弦波 + 当たる音)
  function taiko({ t = now(), freq = 110, vol = 0.6, dur = 0.5, wet = 0.3 }) {
    voice({ t, freq: freq * 1.8, to: freq, glide: 0.06, vol, dur, wet });
    voice({ t, freq: freq * 0.5, to: freq * 0.4, glide: 0.2, vol: vol * 0.6, dur: dur * 1.3, wet });
    hiss({ t, dur: 0.05, vol: vol * 0.4, type: 'lowpass', freq: 1200, wet: 0.1 });
  }
  // マリンバ(木の板: 基音 + 4倍音がすぐ消える。たたく音を少し)
  function marimba(t, freq, vol) {
    voice({ t, freq, type: 'sine', vol, a: 0.003, dur: 0.35, wet: 0.2 });
    voice({ t, freq: freq * 4, type: 'sine', vol: vol * 0.35, a: 0.002, dur: 0.06, wet: 0.1 });
    hiss({ t, dur: 0.015, vol: vol * 0.3, type: 'bandpass', freq: freq * 3, q: 4, wet: 0.05 });
  }
  // 拍子木(カン!)
  function clack({ t = now(), vol = 0.4 }) {
    hiss({ t, dur: 0.05, vol, type: 'bandpass', freq: 2600, q: 8, wet: 0.35 });
    voice({ t, freq: 1850, type: 'sine', vol: vol * 0.5, dur: 0.07, wet: 0.35 });
    voice({ t, freq: 2990, type: 'sine', vol: vol * 0.25, dur: 0.05, wet: 0.35 });
  }
  // 小太鼓・シンバル
  function snare({ t = now(), vol = 0.3 }) { hiss({ t, dur: 0.12, vol, type: 'highpass', freq: 1800, wet: 0.15 }); voice({ t, freq: 220, to: 160, glide: 0.05, type: 'triangle', vol: vol * 0.5, dur: 0.08, wet: 0.1 }); }
  function crash({ t = now(), vol = 0.35, dur = 2.2 }) {
    hiss({ t, dur, vol, type: 'highpass', freq: 5000, wet: 0.4 });
    hiss({ t, dur: dur * 0.6, vol: vol * 0.6, type: 'bandpass', freq: 8000, q: 0.8, wet: 0.4 });
    for (const r of [1, 1.342, 1.783, 2.214]) voice({ t, freq: 420 * r, type: 'square', vol: vol * 0.05, dur: dur * 0.5, lp: 12000, wet: 0.3 });
  }
  // 金管(のこぎり波3つを少しずらして重ね、フィルタを開く)
  function brass({ t = now(), freq, vol = 0.12, dur = 0.4, a = 0.03, vib = 0, wet = 0.3, bright = 3200 }) {
    for (const d of [-9, 0, 8]) voice({ t, freq, type: 'sawtooth', detune: d, vol: vol / 2, a, dur, lp: 500, lpTo: bright, q: 1.5, vib, wet, curve: 'lin' });
  }
  const play = (fn) => (...args) => { setLevel(); fn(...args); };

  return {
    // お盆に置く: 短い「コッ」(前の版と同じ音。残響なし)
    place: play(() => { const t = now(); voice({ t, freq: 1150, type: 'triangle', vol: 0.25, a: 0.001, dur: 0.05, wet: 0 }); voice({ t, freq: 620, type: 'square', vol: 0.06, a: 0.001, dur: 0.06, wet: 0 }); hiss({ t, dur: 0.03, vol: 0.12, type: 'highpass', freq: 3000, a: 0.001, wet: 0 }); }),
    // 渡した: カラン
    serve: play(() => { const t = now(); bell({ t, freq: f('E6'), ratio: 3.5, index: 1.2, vol: 0.09, dur: 0.5 }); bell({ t: t + 0.07, freq: f('A5') * 2, ratio: 3.5, index: 1, vol: 0.07, dur: 0.6 }); }),
    // 割れる: 鈍い音のあと、破片が散らばる
    shatter: play(() => {
      const t = now(); taiko({ t, freq: 70, vol: 0.45, dur: 0.3, wet: 0.1 }); hiss({ t, dur: 0.5, vol: 0.4, type: 'highpass', freq: 2500, wet: 0.25 });
      for (let i = 0; i < 9; i++) bell({ t: t + 0.02 + Math.random() * 0.45, freq: 2200 + Math.random() * 3500, ratio: 1.3 + Math.random(), index: 1.5, vol: 0.07, dur: 0.15 + Math.random() * 0.2, wet: 0.3 });
    }),
    // 物を置いていかれた: ゴトッ、カチャカチャ
    thud: play(() => {
      const t = now(); taiko({ t, freq: 85, vol: 0.55, dur: 0.25, wet: 0.1 }); hiss({ t, dur: 0.12, vol: 0.25, freq: 450, q: 2, wet: 0.1 });
      for (let i = 0; i < 4; i++) bell({ t: t + 0.06 + i * 0.045 + Math.random() * 0.02, freq: 1900 + Math.random() * 1400, ratio: 1.47, index: 0.7, vol: 0.06, dur: 0.1, wet: 0.15 });
    }),
    // 取っていかれた: ヒュッ、ポン
    swoosh: play(() => { const t = now(); hiss({ t, dur: 0.22, vol: 0.3, freq: 500, to: 5000, q: 3, a: 0.04, wet: 0.2 }); voice({ t: t + 0.2, freq: 320, to: 900, glide: 0.06, vol: 0.18, dur: 0.12, wet: 0.2 }); }),
    // 冷めた料理: 気の抜けた、ぴゅ〜〜…ぽすっ
    cold: play(() => { const t = now(); voice({ t, freq: 1500, to: 380, glide: 0.75, type: 'sine', vol: 0.16, a: 0.02, dur: 0.8, vib: 25, vibRate: 7, wet: 0.25, curve: 'lin' }); hiss({ t: t + 0.82, dur: 0.12, vol: 0.2, type: 'lowpass', freq: 500, wet: 0.1 }); voice({ t: t + 0.82, freq: 160, to: 90, glide: 0.1, vol: 0.2, dur: 0.15, wet: 0.1 }); }),
    // 帰っていった: 入口のドアベル(カランコロン)
    doorbell: play(() => { const t = now(); [[f('A5') * 2, 0], [f('E5') * 2, 0.13], [f('A5') * 2, 0.32], [f('E5') * 2, 0.42]].forEach(([fr, d], i) => bell({ t: t + d, freq: fr, ratio: 2.41, index: 2.2, vol: i < 2 ? 0.11 : 0.06, dur: 0.9, wet: 0.4 })); hiss({ t, dur: 0.15, vol: 0.06, freq: 3000, q: 1, wet: 0.2 }); }),
    // 営業開始: 拍子木(カン、カン、カカカカッ)と、太鼓
    open: play(() => { const t = now(); [0, 0.45, 0.8, 0.9, 0.98, 1.04, 1.09].forEach((d, i) => clack({ t: t + d, vol: i < 2 ? 0.45 : 0.3 })); taiko({ t: t + 1.25, freq: 95, vol: 0.6, dur: 0.7 }); }),
    // 画面の操作(カチッではなく、木の打楽器と、店のベル)
    // 選ぶ: マリンバのような木の音が、2つ上がる(ポコポン)
    uiTap: play(() => { const t = now(); marimba(t, f('G4'), 0.22); marimba(t + 0.07, f('D5'), 0.2); }),
    // もどる: 2つ下がる
    uiBack: play(() => { const t = now(); marimba(t, f('D5'), 0.18); marimba(t + 0.07, f('G4'), 0.16); }),
    // カードに乗る: ごく小さく、木の音1つ(高さは i で変える)
    uiHover: (i = 0) => play(() => marimba(now(), NOTE(N.C5 + [0, 2, 4, 7, 9][i % 5]), 0.07))(),
    // ステージを決める: 店のカウンターベル「チーン」と、鉄板の「ジュワッ」
    uiStart: play(() => {
      const t = now();
      bell({ t, freq: 2093, ratio: 2.76, index: 1.2, vol: 0.16, dur: 1.6, wet: 0.35 }); bell({ t, freq: 2093 * 1.5, ratio: 2.76, index: 0.6, vol: 0.05, dur: 1.1, wet: 0.35 });
      hiss({ t: t + 0.05, dur: 0.9, vol: 0.12, type: 'highpass', freq: 3800, a: 0.03, wet: 0.08, curve: 'lin' });
      for (let i = 0; i < 14; i++) hiss({ t: t + 0.06 + Math.random() * 0.7, dur: 0.012, vol: 0.06 + Math.random() * 0.06, type: 'bandpass', freq: 3000 + Math.random() * 4000, q: 3, wet: 0.05 }); // はぜる音
    }),
    // 看板が裏返る: 木の板がくるっと回って、鎖が鳴る
    flip: play(() => { const t = now(); hiss({ t, dur: 0.25, vol: 0.12, freq: 900, to: 2400, q: 2, a: 0.05, wet: 0.1 }); clack({ t: t + 0.32, vol: 0.3 }); for (let i = 0; i < 3; i++) bell({ t: t + 0.05 + i * 0.07, freq: 3200 + i * 450, ratio: 1.41, index: 0.8, vol: 0.03, dur: 0.12, wet: 0.2 }); }),
    // いらっしゃいませ: ドアベルと、琴の上がる音
    welcome: play(() => { const t = now(); bell({ t, freq: f('A5') * 2, ratio: 2.41, index: 2, vol: 0.09, dur: 0.8 }); [N.D4, N.E4, N.G4, N.A4, N.D5].forEach((n, i) => pluck({ t: t + 0.1 + i * 0.07, freq: NOTE(n), vol: 0.22 })); }),
    // ピークタイム: 太鼓の連打と、金管の上がる音
    peak: play(() => {
      const t = now();
      [[0, 1], [0.22, 0.7], [0.44, 1], [0.6, 0.6], [0.7, 0.6], [0.8, 1.1]].forEach(([d, v]) => taiko({ t: t + d, freq: 100, vol: 0.5 * v, dur: 0.45 }));
      [0.11, 0.33, 0.55].forEach((d) => clack({ t: t + d, vol: 0.18 }));
      brass({ t: t + 0.8, freq: f('D4'), vol: 0.1, dur: 0.12 }); brass({ t: t + 0.92, freq: f('G4'), vol: 0.12, dur: 0.12 }); brass({ t: t + 1.04, freq: f('C5'), vol: 0.14, dur: 0.55, vib: 4 }); crash({ t: t + 1.04, vol: 0.2, dur: 1.2 });
    }),
    // ピークタイム終了: 琴の下がる音
    peakEnd: play(() => { const t = now(); [N.D5, N.A4, N.G4, N.E4, N.D4].forEach((n, i) => pluck({ t: t + i * 0.09, freq: NOTE(n), vol: 0.2 })); }),
    // ラストオーダー: 手で振る鐘(カランカラン)
    lastOrder: play(() => { const t = now(); for (let i = 0; i < 8; i++) bell({ t: t + i * 0.11, freq: i % 2 ? 1180 : 1320, ratio: 2.76, index: 1.6, vol: 0.09 * (1 - i / 12), dur: 0.5, wet: 0.35 }); }),
    // 星: きらっ(星ごとに上がる)
    star: play((i) => { const t = now(), base = [N.E5, N.G5, N.C6][i] ?? N.C6; bell({ t, freq: NOTE(base) * 2, ratio: 3.5, index: 1.4, vol: 0.12, dur: 1.2, wet: 0.5 }); pluck({ t, freq: NOTE(base), vol: 0.25 }); hiss({ t, dur: 0.3, vol: 0.05, type: 'highpass', freq: 8000, wet: 0.5 }); }),
    // クリア: 小太鼓のロール → シンバルと金管の和音 → 旋律(金管+鉄琴)と和音の伴奏 → 最後にもう一度シンバルと、きらきら
    fanfare: play(() => {
      const t = now();
      for (let i = 0; i < 26; i++) snare({ t: t + i * 0.035, vol: 0.05 + 0.22 * (i / 26) });
      taiko({ t: t + 0.2, freq: 70, vol: 0.25, dur: 0.6 }); taiko({ t: t + 0.6, freq: 70, vol: 0.35, dur: 0.6 });
      const T0 = t + 0.95;
      crash({ t: T0, vol: 0.4 }); taiko({ t: T0, freq: 80, vol: 0.7, dur: 0.8 });
      for (const n of ['C4', 'E4', 'G4', 'C5']) brass({ t: T0, freq: f(n), vol: 0.09, dur: 0.35, bright: 4200 });
      // 旋律(拍は 0.15 秒)
      const B = 0.15, mel = [['G4', 0, 1], ['G4', 1, 1], ['G4', 2, 1], ['C5', 3, 3], ['E5', 6, 1], ['D5', 7, 1], ['C5', 8, 1], ['D5', 9, 1], ['E5', 10, 1], ['G5', 11, 5], ['A5', 16, 1], ['G5', 17, 1], ['E5', 18, 1], ['C6', 19, 7]];
      const M0 = T0 + 0.45;
      for (const [n, at, len] of mel) { brass({ t: M0 + at * B, freq: f(n), vol: 0.13, dur: len * B * 0.95, vib: len > 2 ? 5 : 0, bright: 4500 }); bell({ t: M0 + at * B, freq: f(n) * 2, ratio: 3.5, index: 1, vol: 0.05, dur: 0.6, wet: 0.4 }); }
      // 伴奏(和音と低音、太鼓)
      const chords = [[0, ['C3', 'E4', 'G4']], [6, ['F3', 'A4', 'C5']], [11, ['G3', 'B4', 'D5']], [16, ['A3', 'C5', 'E5']], [19, ['C3', 'E4', 'G4', 'C5']]];
      for (const [at, ns] of chords) {
        const len = at === 19 ? 8 : 5;
        ns.forEach((n, i) => brass({ t: M0 + at * B, freq: f(n), vol: i ? 0.045 : 0.08, dur: len * B, a: 0.06, bright: i ? 1800 : 900, wet: 0.35 }));
        taiko({ t: M0 + at * B, freq: 75, vol: 0.4, dur: 0.5 });
      }
      for (let k = 0; k < 19; k++) if (k % 2 === 0) hiss({ t: M0 + k * B, dur: 0.05, vol: 0.06, type: 'highpass', freq: 7000, wet: 0.1 }); // 刻み(ハイハット)
      const E = M0 + 19 * B;
      crash({ t: E, vol: 0.4, dur: 2.8 }); taiko({ t: E, freq: 65, vol: 0.8, dur: 1.2 });
      ['C6', 'E6', 'G6', 'C7', 'G6', 'C7'].forEach((n, i) => bell({ t: E + 0.25 + i * 0.07, freq: f(n), ratio: 3.5, index: 1.2, vol: 0.06, dur: 1.4, wet: 0.6 }));
    }),
    // ゲームオーバー: 金管の、ずーん…ずーん…ずぅぅーん と、どら
    gameover: play(() => {
      const t = now();
      bell({ t, freq: 98, ratio: 1.41, index: 3, vol: 0.3, dur: 3.5, wet: 0.5 }); // どら
      [['Eb4', 0.2, 0.32], ['D4', 0.6, 0.32], ['C4', 1.0, 1.3]].forEach(([n, d, len], i) => {
        brass({ t: t + d, freq: f(n), vol: 0.13, dur: len, vib: i === 2 ? 6 : 0, bright: 1400 });
        brass({ t: t + d, freq: f(n) / 2, vol: 0.09, dur: len, bright: 800 });
      });
      taiko({ t: t + 1.0, freq: 55, vol: 0.6, dur: 1.2 });
    }),
  };
}
