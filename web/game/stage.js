// 店内の配置と、ウェイターの歩き方(画面に依存しない部分)
// 座標: x は右が正、z は手前が正(3D の世界と同じ)。長さの単位は、お盆の半径 = 1。

export const FLOOR_Y = -1.6;
export const ROOM = { x0: -20, x1: 20, z0: -14, z1: 14 };

// 間取り(上から見て、奥 = z が小さい側)
//   奥の壁ぎわ: キッチン(左)と洗い場(右)が、1本のカウンターに並ぶ
//   カウンターの前の通路 → ボックス席(2列、まん中の通路ではさむ) → 入口(手前)
// 通路の交点
export const NODES = {
  K: [-8, -5.4], CL: [-3, -5.4], W: [0.5, -5.4], CR: [3, -5.4],
  a1: [-6, 2], a2: [-3, 2], a3: [0, 2], a4: [3, 2], a5: [6, 2],
  b2: [-3, 7.2], SB: [-5.5, 9.6], // 手前の通路と、サラダバーの前
};
const EDGES = [['K', 'CL'], ['CL', 'W'], ['W', 'CR'], ['CL', 'a2'], ['CR', 'a4'],
  ['a1', 'a2'], ['a2', 'a3'], ['a3', 'a4'], ['a4', 'a5'], ['a2', 'b2'], ['b2', 'SB']];

// サラダバーは入口の近く(左手前)。カウンターに向かって、手前(+z)を向いて立つ
export const SALAD = { x: -5.5, z: 11.4, w: 4.4, d: 1.2 };

// ボックス席6つ。奥の列(1〜3)は手前の通路から奥を向き、手前の列(4〜6)は奥を向いて立つ
export const TABLES = [
  { id: 1, x: -6, z: -0.3, stop: 'a1', face: [0, -1] },
  { id: 2, x: 0, z: -0.3, stop: 'a3', face: [0, -1] },
  { id: 3, x: 6, z: -0.3, stop: 'a5', face: [0, -1] },
  { id: 4, x: -6, z: 4.3, stop: 'a1', face: [0, 1] },
  { id: 5, x: 0, z: 4.3, stop: 'a3', face: [0, 1] },
  { id: 6, x: 6, z: 4.3, stop: 'a5', face: [0, 1] },
];

// カウンターは、奥の壁ぎわに1本(z = -7.4)。向こう側に、シェフと洗い場の人が立つ
export const COUNTER_Z = -7.4;
export const KITCHEN = { slotsX: [-10.5, -9.5, -8.5, -7.5, -6.5, -5.5], chefs: [{ x: -9.5, z: -9.6 }, { x: -6.5, z: -9.6 }], x0: -13, x1: -4 };
export const WASH = { lady: { x: 0.5, z: -9.6 }, sinkX: 0.5, cleanX: [2, 3, 4, 5, 6], x0: -2, x1: 7 };
export const COUNTER_TOP = FLOOR_Y + 1.3; // カウンターの天板の高さ
// ボックス席: テーブルを2つの長椅子ではさむ。通路側(手前/奥)が開いている
export const BOOTH = { tableW: 1.6, tableL: 2.6, benchX: 1.3, backX: 1.85, seatTop: FLOOR_Y + 0.6 };
// 床の色分けと、地図で使う場所
export const ZONES = {
  kitchen: { x0: -19, x1: -3, z0: -14, z1: -8 },
  wash: { x0: -3, x1: 9, z0: -14, z1: -8 },
  hall: { x0: -10.5, x1: 10.5, z0: -3.4, z1: 7.2 },
};

// お客さんの歩く道: 店の外(入口の前) → 入口 → 席の横の通路 → 席の前。サラダバーとボックス席をよけて歩く
export const DOOR = { x: 0, z: 14 };
export const OUTSIDE = { z: 15.4 }; // 店の外で並ぶ列(入口の右側)
export function guestPath(tableId) {
  const t = TABLES.find((o) => o.id === tableId);
  const side = t.x < 0 ? -3 : t.x > 0 ? 3 : (tableId % 2 ? -3 : 3);
  return [[0, OUTSIDE.z], [0, 12.6], [side, 7.2], [side, 2], [t.x, 2], [t.x, t.z + (t.face[1] > 0 ? -1.6 : 1.6)]];
}

// 立ち止まる場所
export const STOPS = {
  K: { name: 'K', label: 'キッチン', node: 'K', face: [0, -1] },
  W: { name: 'W', label: '洗い場', node: 'W', face: [0, -1] },
  S: { name: 'S', label: 'サラダバー', node: 'SB', face: [0, 1] },
};
// 停止点が、どの場所(キッチン K / ホール H / 洗い場 W)か
export const placeOf = (stop) => (stop === 'K' ? 'K' : stop === 'W' ? 'W' : 'H');
for (const t of TABLES) STOPS['t' + t.id] = { name: 't' + t.id, label: `テーブル${t.id}`, node: t.stop, face: t.face, table: t.id };

// ---- 最短の道 ----
const adj = {};
for (const [a, b] of EDGES) {
  const d = Math.hypot(NODES[a][0] - NODES[b][0], NODES[a][1] - NODES[b][1]);
  (adj[a] ||= []).push([b, d]); (adj[b] ||= []).push([a, d]);
}
export function findPath(from, to) {
  const dist = { [from]: 0 }, prev = {}, todo = new Set(Object.keys(NODES));
  while (todo.size) {
    let u = null;
    for (const n of todo) if (dist[n] !== undefined && (u === null || dist[n] < dist[u])) u = n;
    if (u === null || u === to) break;
    todo.delete(u);
    for (const [v, d] of adj[u]) if (dist[v] === undefined || dist[u] + d < dist[v]) { dist[v] = dist[u] + d; prev[v] = u; }
  }
  const path = [to]; while (path[0] !== from) { if (!prev[path[0]]) return null; path.unshift(prev[path[0]]); }
  return path;
}
export const pathPoints = (names) => names.map((n) => NODES[n]);
export function pathLength(names) {
  let s = 0; for (let i = 1; i < names.length; i++) s += Math.hypot(NODES[names[i]][0] - NODES[names[i - 1]][0], NODES[names[i]][1] - NODES[names[i - 1]][1]);
  return s;
}
// 行き先(stop の名前)から、道の点の列を作る
export const routeBetween = (fromStop, toStop) => pathPoints(findPath(STOPS[fromStop].node, STOPS[toStop].node));

// テーブルの番号の集まりを、近い順に回る並びにする(キッチンから出発)
export function orderStops(ids, from = 'K') { // ids: テーブルの番号、または 'S'(サラダバー)
  const left = ids.map((i) => (typeof i === 'number' ? 't' + i : i)), out = []; let cur = from;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((s, i) => { const d = pathLength(findPath(STOPS[cur].node, STOPS[s].node)); if (d < bd) { bd = d; bi = i; } });
    cur = left.splice(bi, 1)[0]; out.push(cur);
  }
  return out;
}

// ---- 歩く ----
export const WALK_SPEED = 9; // 1 秒に進む長さ
export const WALK_ACC = 16;
const TAU = Math.PI * 2;
export const yawOf = (dx, dz) => Math.atan2(-dx, -dz); // 世界で (dx,dz) の向きを向く、y 軸まわりの回転
export const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

export class Walker {
  constructor(p, ry) { this.x = p[0]; this.z = p[1]; this.ry = ry; this.v = 0; this.pts = []; }
  go(points) { this.pts = points.slice(1).map((p) => p.slice()); }
  get moving() { return this.pts.length > 0; }
  remaining() {
    let r = 0, x = this.x, z = this.z;
    for (const p of this.pts) { r += Math.hypot(p[0] - x, p[1] - z); x = p[0]; z = p[1]; }
    return r;
  }
  // 向きを ry に合わせる。合ったら true
  turnTo(ry, dt, rate = 4) {
    const d = angDiff(this.ry, ry);
    this.ry += Math.sign(d) * Math.min(Math.abs(d), rate * dt);
    return Math.abs(angDiff(this.ry, ry)) < 0.02;
  }
  // 着いたら true
  update(dt, speed = WALK_SPEED, acc = WALK_ACC) {
    if (!this.pts.length) { this.v = 0; return true; }
    let t = this.pts[0], dx = t[0] - this.x, dz = t[1] - this.z, d = Math.hypot(dx, dz);
    const want = yawOf(dx, dz);
    if (d > 1e-6) this.turnTo(want, dt, 5);
    const cap = speed * (0.4 + 0.6 * Math.max(0, Math.cos(angDiff(this.ry, want))));
    const vmax = Math.min(cap, Math.sqrt(2 * acc * this.remaining()) + 0.3);
    this.v += Math.sign(vmax - this.v) * Math.min(Math.abs(vmax - this.v), acc * 1.5 * dt);
    let step = this.v * dt;
    while (step > 0 && this.pts.length) {
      t = this.pts[0]; dx = t[0] - this.x; dz = t[1] - this.z; d = Math.hypot(dx, dz);
      if (step >= d) { this.x = t[0]; this.z = t[1]; step -= d; this.pts.shift(); }
      else { this.x += (dx / d) * step; this.z += (dz / d) * step; step = 0; }
    }
    if (!this.pts.length) { this.v = 0; return true; }
    return false;
  }
}
