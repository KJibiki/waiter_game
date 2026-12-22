// ゲームの計算(画面に依存しない部分)
// 座標: x は右が正、z は手前が正。角度は度(°)。
//   R: 荷重による傾き(荷重のある側が下がる向きが正)
//   P: 現実の板の傾き(荷重のある側を上げる向きが正)
//   G: ゲーム上のお盆の傾き = R - P

export const X0 = 5;          // 端にある重さ1の物が作る傾き(°)。お皿1枚(重さ3)が端にあれば15°
export const DANGER_MIN = 13; // 危険域の下限(°)
export const DEAD = 20;       // 即ゲームオーバーの角度(°)
export const DANGER_SEC = 2;  // 危険域に耐えられる時間(秒)
export const WEIGHT_RAMP = 1.5; // 物が載ってから、重さが加わりきるまでの時間(秒)

// 重さ(仮置き)。放置すると、中央値で15秒ほどでゲームオーバーになる重さにした
export const MASS = { plate: 3, meal: 3.6, cupEmpty: 0.8, cupWater: 1.8, salad: 0.6, cook: 2.2 };

export function itemMass(item) {
  if (item.kind === 'plates') return MASS.plate * item.n;
  if (item.kind === 'meal') return MASS.meal;
  if (item.kind === 'salad') return MASS.salad * item.n;
  if (item.kind === 'cook') return MASS.cook * (item.n || 1);
  return item.kind === 'cupWater' ? MASS.cupWater : MASS.cupEmpty;
}

export function ease(t) {
  t = Math.min(1, Math.max(0, t));
  return t * t * (3 - 2 * t);
}

// items: [{ w: 現在の重さ, x, z }]  x, z は中心 0、端 ±1
export function loadAngle(items) {
  let tx = 0, tz = 0;
  for (const it of items) { tx += it.w * it.x; tz += it.w * it.z; }
  return { x: X0 * tx, z: X0 * tz };
}

export function tilt(R, P) { return { x: R.x - P.x, z: R.z - P.z }; }
export function mag(v) { return Math.hypot(v.x, v.z); }

export class Judge {
  // lim: ステージごとの傾きの閾値 { danger: 危険域の下限, dead: 即ゲームオーバー }(省略時は DANGER_MIN / DEAD)
  constructor(lim = {}) { this.dangerT = 0; this.over = null; this.danger = lim.danger ?? DANGER_MIN; this.dead = lim.dead ?? DEAD; }
  // G: ゲーム上のお盆の傾き。Gmax: 直近の最大の傾きの大きさ(省略時は G の大きさ)
  step(G, dt, Gmax) {
    if (this.over) return this.over;
    const m = mag(G);
    const peak = Gmax === undefined ? m : Math.max(m, Gmax);
    if (peak >= this.dead) { this.over = 'instant'; return this.over; }
    if (m >= this.danger) {
      this.dangerT += dt;
      if (this.dangerT >= DANGER_SEC) this.over = 'danger';
    } else {
      this.dangerT = 0;
    }
    return this.over;
  }
}
