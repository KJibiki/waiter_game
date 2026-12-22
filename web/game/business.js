// 営業の進行(画面に依存しない部分)
// 1日の営業: 開店 → 営業(途中にピーク)→ 閉店(ラストオーダー。新しいお客さんは来ない)
// 残り時間が 0 になるまで、ゲームオーバーにならなければクリア。
// ゲームオーバー: 皿を落とした回数が、ステージの上限に達したとき(肉の日は、料理を載せたまま落としたら1回でアウト)
// 料理が冷める・お客さんが帰る、はない(行き先は自動で選ぶので、時間で減点しない)。落とした物の種類で、スコアが減る

// 時間は秒(現実の時間)。clock は画面に出す店の時刻(始まり、終わり)
// mass: 物の重さの倍率 / rcap: 載せる物で生まれる傾きの上限(°。これを超える場所には置かない)
// groups: 1組の人数と、その割合 / tilt: 傾きの閾値(°。danger = 危険域の下限、dead = 即ゲームオーバー)
// layout: 席の並び('normal' = ボックス席(2〜4人)8つ + カウンター席5つ、'meat' = ボックス席の2つを5・6人の席にする)
// rest: 店の時間の設定(restaurant.js の T を上書き。eat = 食べる時間)/ foodOut: 料理を載せたまま落としたら、1回でゲームオーバー
export const STAGES = [
  {
    id: 1, name: '平日のランチ', clock: ['11:00', '14:00'], tutorial: true, // 練習: 2人までの組だけ。傾きの閾値がゆるい
    groups: [[1, 0.4], [2, 0.6]], tilt: { danger: 17, dead: 27 },
    open: 30, business: 170, closing: 40,                // 合計 4 分
    interval: { open: 26, business: 22, peak: 7 }, rush: 5, // お客さん(1組)が来る間隔の平均(秒)。rush: ピークの始まりに、続けて来る組の数
    peak: [0.35, 0.7],                                   // 営業の中で、混む時間(割合)
    limits: { drop: 3 },
    event: { every: 60, put: 0.5 },                      // 突発イベントの間隔の平均(秒)と、「置く」の割合(残りは「取る」)
    mass: 1.0, rcap: 28,
    rest: { eat: [14, 22] },
  },
  {
    id: 2, name: '平日のディナー', clock: ['17:00', '21:00'],
    open: 30, business: 190, closing: 40,                // 約 4.5 分
    interval: { open: 25, business: 21, peak: 6 }, rush: 6,
    peak: [0.3, 0.7],
    limits: { drop: 3 },
    event: { every: 45, put: 0.5 },
    mass: 1.05, rcap: 30,
    rest: { eat: [14, 22] },
  },
  {
    id: 3, name: '休日のランチ', clock: ['11:00', '15:00'],
    open: 30, business: 220, closing: 50,                // 5 分
    interval: { open: 28, business: 24, peak: 5.5 }, rush: 7,
    peak: [0.3, 0.7],
    limits: { drop: 2 },
    event: { every: 38, put: 0.5 },
    mass: 1.1, rcap: 32,
    rest: { eat: [15, 23] },
  },
  {
    id: 4, name: '休日のディナー', clock: ['17:00', '22:00'],
    open: 30, business: 250, closing: 50,                // 5.5 分
    interval: { open: 28, business: 24, peak: 5 }, rush: 7,
    peak: [0.25, 0.75],
    limits: { drop: 2 },
    event: { every: 30, put: 0.45 },
    mass: 1.15, rcap: 33,
    rest: { eat: [15, 23] },
  },
  {
    id: 5, name: '肉の日', clock: ['11:00', '21:00'], layout: 'meat', foodOut: true, // 5・6人の組が来る(大きな席が2つ)。料理を落としたら即アウト
    groups: [[1, 0.12], [2, 0.3], [3, 0.2], [4, 0.16], [5, 0.12], [6, 0.1]],
    open: 30, business: 280, closing: 50,                // 6 分
    interval: { open: 28, business: 24, peak: 6 }, rush: 7,
    peak: [0.2, 0.8],
    limits: { drop: 2 },
    event: { every: 22, put: 0.45 },
    mass: 1.2, rcap: 34,
    rest: { eat: [15, 23] },
  },
];

export const PHASE_LABEL = { open: '開店', business: '営業中', closing: 'ラストオーダー', closed: '閉店' };
export const GROUP_W = [[1, 0.2], [2, 0.45], [3, 0.25], [4, 0.1]]; // 1組の人数と、その割合(ステージに groups がなければ)
export const TILT = { danger: 13, dead: 20 }; // 傾きの閾値(ステージに tilt がなければ)

// 落とした物の種類と、減るスコア(1皿・1枚・1つあたり)
//  meal = 料理(運んでいる料理・飲み物)/ clean = 洗った物(鉄板・サラダ皿・調理器具)/ dirty = 使った物(汚れた鉄板・サラダ皿・コップ・調理器具)
export const LOSS_PTS = { meal: 300, clean: 60, dirty: 30 };
export const LOSS_LABEL = { meal: '料理', clean: '洗った物', dirty: '使った物' };
export function lossKind(it) {
  if (it.table && (it.kind === 'meal' || it.kind === 'cupWater')) return 'meal';
  return it.clean ? 'clean' : 'dirty';
}
// 落とした物を数える: { meal, clean, dirty, pts }
export function countLoss(items) {
  const c = { meal: 0, clean: 0, dirty: 0, pts: 0 };
  for (const it of items) { const k = lossKind(it), n = it.kind === 'meal' || it.kind === 'cupWater' || it.kind === 'cupEmpty' ? 1 : it.n || 1; c[k] += n; c.pts += n * LOSS_PTS[k]; }
  return c;
}
// スコア: 提供 100・下膳 40・クリア 1000 から、落とした物の分を引く。星(クリアのとき): 落とさなければ3、料理は落とさなければ2、それ以外は1
export function scoreOf({ served, bussed, clear, loss }) {
  const score = Math.max(0, served * 100 + bussed * 40 + (clear ? 1000 : 0) - loss.pts);
  const any = loss.meal + loss.clean + loss.dirty > 0;
  return { score, stars: clear ? (!any ? 3 : loss.meal === 0 ? 2 : 1) : 0 };
}

const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
export const fmtClock = (min) => `${Math.floor(min / 60)}:${String(Math.floor(min % 60)).padStart(2, '0')}`;
export const fmtLeft = (sec) => { const s = Math.max(0, Math.ceil(sec)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export class Business {
  constructor(stage, rng = Math.random) {
    this.s = stage; this.rng = rng;
    this.t = 0; this.phase = 'open';
    this.drops = 0;                       // 皿を落とした回数
    this.foodDrops = 0;                   // 料理を載せたまま落とした回数
    this.arrived = 0;                     // 来たお客さん(組)
    this.nextArrive = 2;                  // 最初のお客さんは、開店してすぐ
    this.nextEvent = stage.open + this.gap(stage.event.every);
    // ピークの始まりに、何組かが続けて押し寄せる(満席にする)
    this.peakAt = stage.open + stage.business * (stage.peak?.[0] ?? 1);
    this.rushLeft = stage.rush ?? 0; this.nextRush = this.peakAt;
  }
  get total() { return this.s.open + this.s.business + this.s.closing; }
  get left() { return Math.max(0, this.total - this.t); }
  // 店の時刻(分)
  clock() { const [a, b] = this.s.clock.map(toMin); return a + (b - a) * Math.min(1, this.t / this.total); }
  phaseAt(t) {
    const { open, business, closing } = this.s;
    if (t < open) return 'open';
    if (t < open + business) return 'business';
    if (t < open + business + closing) return 'closing';
    return 'closed';
  }
  // いまの時刻での、お客さんが来る間隔の平均(閉店の間は来ない)
  intervalAt(t) {
    const p = this.phaseAt(t), iv = this.s.interval;
    if (p === 'open') return iv.open;
    if (p !== 'business') return Infinity;
    const k = (t - this.s.open) / this.s.business;
    return k >= this.s.peak[0] && k < this.s.peak[1] ? iv.peak : iv.business;
  }
  gap(mean) { return mean * (0.6 + 0.8 * this.rng()); }
  inPeak(t = this.t) { const k = (t - this.s.open) / this.s.business; return this.phaseAt(t) === 'business' && k >= this.s.peak[0] && k < this.s.peak[1]; }
  groupSize() {
    // ピークは、1人のお客さんも多い(カウンター席まで埋まる)
    if (this.inPeak() && this.rng() < (this.s.peakSolo ?? 0.35)) return 1;
    let r = this.rng();
    for (const [n, w] of this.s.groups || GROUP_W) { if (r < w) return n; r -= w; }
    return 2;
  }

  // 時間を進める。rest.arrive(n) でお客さんを来させる。出来事(段階の変わり目)を返す
  update(dt, rest) {
    const out = [];
    if (this.phase === 'closed') return out;
    this.t += dt;
    const p = this.phaseAt(this.t);
    if (p !== this.phase) { this.phase = p; out.push(p); }
    if (p === 'closed') return out;
    while (this.t >= this.nextArrive) {
      const iv = this.intervalAt(this.nextArrive);
      if (iv === Infinity) { this.nextArrive = Infinity; break; }
      rest.arrive(this.groupSize()); this.arrived++;
      this.nextArrive += this.arrived === 1 ? 6 : this.gap(iv); // 開店すぐは、2組が続けて来る
    }
    while (this.rushLeft > 0 && this.t >= this.nextRush) { rest.arrive(this.groupSize()); this.arrived++; this.rushLeft--; this.nextRush += 2.5; }
    return out;
  }

  // 突発イベント: 時間になったら種類を返す('put' = お盆に勝手に置く / 'grab' = お盆から勝手に取る)
  // 起こせたら fired()、起こせなかったら(場所が合わないなど)何もしないで、次のフレームでまた聞く
  dueEvent() {
    if (this.phase !== 'business' || this.t < this.nextEvent) return null;
    if (!this.pending) this.pending = this.rng() < this.s.event.put ? 'put' : 'grab';
    return this.pending;
  }
  fired() { this.pending = null; this.nextEvent = this.t + this.gap(this.s.event.every); }

  drop(food = false) { this.drops++; if (food) this.foodDrops++; }
  // ゲームオーバーの理由(なければ null)
  overReason() {
    if (this.s.foodOut && this.foodDrops > 0) return 'food';
    if (this.drops >= this.s.limits.drop) return 'drop';
    return null;
  }
}
