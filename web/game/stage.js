// 店内の配置と、ウェイターの歩き方(画面に依存しない部分)
// 座標: x は右が正、z は手前が正(3D の世界と同じ)。長さの単位は、お盆の半径 = 1。

export const FLOOR_Y = -1.6;
export const ROOM = { x0: -20, x1: 20, z0: -14, z1: 14 };

// 間取り(上から見て、奥 = z が小さい側)
//   奥の壁ぎわ: キッチン(左)と洗い場(右)が、1本のカウンターに並ぶ
//   カウンターの前の通路 → ボックス席(2列×4。まん中の通路ではさむ) → 手前の通路 → 入口(手前のまん中)
//   入口の左にサラダバー、右に窓ぎわのカウンター席(5席。窓の外を向いて座る)
// 通路の交点(席の並びによって変わる。setLayout で作り直す)
//   B1…: 奥の通路から、ボックス席の間を通って、まん中の通路へ抜ける道(席の列の間)
//   h1…: まん中の通路で、各列のボックス席の前に立つ場所。g1…: 席の間の道との交点
//   hl / hr: 壁ぎわの大きな席(5・6人)の前。f1…: 手前の通路。c1〜c5: カウンター席の後ろ
const CX = [4.2, 5.9, 7.6, 9.3, 11.0];       // カウンター席(x)
const SIDE_X = 16.3;                          // 壁ぎわの大きな席(x の大きさ)
// 席の並び(ステージごと)
//   box10: 2〜4人のボックス席10(5列 × 2)
//   big2 : 2〜4人のボックス席8(4列 × 2)+ 5・6人の席2(左右の壁ぎわ、奥)
//   big4 : 2〜4人のボックス席8(4列 × 2)+ 5・6人の席4(左右の壁ぎわ、奥と手前)
// どの並びにも、カウンター席5(1人)
export const LAYOUTS = {
  box10: { cols: [-12, -6, 0, 6, 12], side: [] },
  big2: { cols: [-10.5, -3.5, 3.5, 10.5], side: [[-1, 'back'], [1, 'back']] },
  big4: { cols: [-10.5, -3.5, 3.5, 10.5], side: [[-1, 'back'], [1, 'back'], [-1, 'front'], [1, 'front']] },
};
export const NODES = {};
const EDGES = [];
const lanesOf = (cols) => cols.slice(1).map((x, i) => (x + cols[i]) / 2);
function buildGraph(L) {
  for (const k of Object.keys(NODES)) delete NODES[k];
  EDGES.length = 0;
  const lanes = lanesOf(L.cols), chain = (names) => { const o = names.slice().sort((a, b) => NODES[a][0] - NODES[b][0]); for (let i = 1; i < o.length; i++) EDGES.push([o[i - 1], o[i]]); };
  Object.assign(NODES, { K: [-8, -5.4], W: [0.5, -5.4], SB: [-5.5, 9.6] });
  L.cols.forEach((x, i) => { NODES['h' + (i + 1)] = [x, 2]; });
  lanes.forEach((x, i) => { NODES['B' + (i + 1)] = [x, -5.4]; NODES['g' + (i + 1)] = [x, 2]; NODES['f' + (i + 1)] = [x, 8]; EDGES.push(['B' + (i + 1), 'g' + (i + 1)], ['g' + (i + 1), 'f' + (i + 1)]); });
  CX.forEach((x, i) => { NODES['c' + (i + 1)] = [x, 9.7]; });
  const mid = [...L.cols.map((_, i) => 'h' + (i + 1)), ...lanes.map((_, i) => 'g' + (i + 1))];
  if (L.side.some(([sx]) => sx < 0)) { NODES.hl = [-SIDE_X, 2]; mid.push('hl'); }
  if (L.side.some(([sx]) => sx > 0)) { NODES.hr = [SIDE_X, 2]; mid.push('hr'); }
  chain(['K', 'W', ...lanes.map((_, i) => 'B' + (i + 1))]);   // 奥の通路
  chain(mid);                                                    // まん中の通路
  chain(lanes.map((_, i) => 'f' + (i + 1)));                    // 手前の通路
  chain(CX.map((_, i) => 'c' + (i + 1)));                       // カウンター席の後ろ
  const fs = lanes.map((x, i) => ['f' + (i + 1), x]);
  for (const [n, x] of fs) if (x >= -10 && x <= 0) EDGES.push([n, 'SB']);                 // サラダバーへ
  const f0 = fs.filter(([, x]) => x >= 0).sort((a, b) => a[1] - b[1])[0]; EDGES.push([f0[0], 'c1']); // 入口の右から、カウンター席へ
  const fr = fs.at(-1), cn = CX.map((x, i) => ['c' + (i + 1), Math.abs(x - fr[1])]).sort((a, b) => a[1] - b[1])[0][0];
  if (fr[0] !== f0[0]) EDGES.push([fr[0], cn]);
  for (const k of Object.keys(adj)) delete adj[k];
  for (const [a, b] of EDGES) {
    const d = Math.hypot(NODES[a][0] - NODES[b][0], NODES[a][1] - NODES[b][1]);
    (adj[a] ||= []).push([b, d]); (adj[b] ||= []).push([a, d]);
  }
}
const adj = {};

// サラダバーは入口の近く(左手前)。カウンターに向かって、手前(+z)を向いて立つ
export const SALAD = { x: -5.5, z: 11.4, w: 4.4, d: 1.2 };

// ボックス席: テーブルを2つの長椅子ではさむ。通路側(手前/奥)が開いている
export const BOOTH = { tableW: 1.6, tableL: 2.6, benchX: 1.3, backX: 1.85, seatTop: FLOOR_Y + 0.6 };
export const BIG_L = 3.8; // 5・6人のボックス席(長椅子に3人ずつ)の長さ
// 窓ぎわのカウンター席: 椅子の位置(z)と、カウンターの奥行きのまん中
export const BAR_SEAT = { z: 11.3, counterZ: 12.35, counterD: 0.9 };

// 席: kind: 'booth'(ボックス席)/ 'counter'(カウンター席)。min〜cap 人の組が座る
//   ボックス席: 奥の列は、まん中の通路から奥を向き、手前の列は手前を向いて立つ。2〜4人(1人では座らない)
//   大きな席(5・6人): 長椅子に3人ずつ。左右の壁ぎわ
//   カウンター席5つ(番号 21〜25。C1〜C5 と呼ぶ): 1人のお客さん。後ろの通路から、窓のほうを向いて立つ
export const TABLES = [];
function buildTables(L) {
  const out = []; let id = 1;
  L.cols.forEach((x, i) => out.push({ id: id++, kind: 'booth', x, z: -0.3, len: BOOTH.tableL, stop: 'h' + (i + 1), face: [0, -1], min: 2, cap: 4 }));
  L.cols.forEach((x, i) => out.push({ id: id++, kind: 'booth', x, z: 3.0 + BOOTH.tableL / 2, len: BOOTH.tableL, stop: 'h' + (i + 1), face: [0, 1], min: 2, cap: 4 }));
  for (const [sx, row] of L.side) {
    const back = row === 'back';
    out.push({ id: id++, kind: 'booth', x: sx * SIDE_X, z: back ? 1.0 - BIG_L / 2 : 3.0 + BIG_L / 2, len: BIG_L, stop: sx < 0 ? 'hl' : 'hr', face: [0, back ? -1 : 1], min: 5, cap: 6, big: true });
  }
  CX.forEach((x, i) => out.push({ id: 21 + i, kind: 'counter', x, z: BAR_SEAT.z, len: 0.6, stop: 'c' + (i + 1), face: [0, 1], min: 1, cap: 1 }));
  for (const t of out) { t.name = t.kind === 'counter' ? `C${t.id - 20}` : `T${t.id}`; t.label = t.kind === 'counter' ? `カウンター${t.id - 20}` : `テーブル${t.id}`; }
  return out;
}
export let layoutName = null;
// 席の並びを変える(ステージを始めるとき)。通路・TABLES・STOPS を、その場で書き換える
export function setLayout(layout = 'box10') {
  const L = LAYOUTS[layout] || LAYOUTS.box10;
  layoutName = layout;
  buildGraph(L);
  TABLES.splice(0, TABLES.length, ...buildTables(L));
  for (const k of Object.keys(STOPS)) if (STOPS[k].table) delete STOPS[k];
  for (const t of TABLES) STOPS['t' + t.id] = { name: 't' + t.id, label: t.label, node: t.stop, face: t.face, table: t.id };
}
export const tableName = (id) => TABLES.find((t) => t.id === id)?.name ?? `T${id}`; // 画面に出す短い名前(T3、C2)

// カウンターは、奥の壁ぎわに1本(z = -7.4)。向こう側に、シェフと洗い場の人が立つ
export const COUNTER_Z = -7.4;
export const KITCHEN = { slotsX: [-12.4, -11.6, -10.8, -10.0, -9.2, -8.4, -7.6, -6.8, -6.0, -5.2], chefs: [{ x: -9.5, z: -9.6 }, { x: -6.5, z: -9.6 }], x0: -13, x1: -4 };
export const WASH = { lady: { x: 0.5, z: -9.6 }, sinkX: 0.5, cleanX: [2, 3, 4, 5, 6], x0: -2, x1: 7 };
export const COUNTER_TOP = FLOOR_Y + 1.3; // カウンターの天板の高さ
// 床の色分けと、地図で使う場所
export const ZONES = {
  kitchen: { x0: -19, x1: -3, z0: -14, z1: -8 },
  wash: { x0: -3, x1: 9, z0: -14, z1: -8 },
  hall: { x0: -19, x1: 19, z0: -3.4, z1: 8.6 },
};

// お客さんの歩く道: 店の外(入口の前) → 入口 → 手前の通路 → 席の間の道 → 席の前。サラダバー・カウンター席・ボックス席をよけて歩く
export const DOOR = { x: 0, z: 14 };
export const OUTSIDE = { z: 15.4 }; // 店の外で並ぶ列(入口の右側)
export function guestPath(tableId) {
  const t = TABLES.find((o) => o.id === tableId);
  if (t.kind === 'counter') return [[0, OUTSIDE.z], [0, 12.6], [1.2, 10.4], [t.x, 10.4], [t.x, t.z - 0.5]];
  const lanes = Object.keys(NODES).filter((k) => /^g\d+$/.test(k)).map((k) => NODES[k][0]);
  const lane = lanes.reduce((b, x) => (Math.abs(x - t.x) < Math.abs(b - t.x) ? x : b), lanes[0]); // いちばん近い、席の間の道
  const near = t.z + (t.face[1] > 0 ? -1 : 1) * (t.len / 2 + 0.3);
  return [[0, OUTSIDE.z], [0, 12.6], [0, 8], [lane, 8], [lane, 2], [t.x, 2], [t.x, near]];
}

// 立ち止まる場所
export const STOPS = {
  K: { name: 'K', label: 'キッチン', node: 'K', face: [0, -1] },
  W: { name: 'W', label: '洗い場', node: 'W', face: [0, -1] },
  S: { name: 'S', label: 'サラダバー', node: 'SB', face: [0, 1] },
};
// 停止点が、どの場所(キッチン K / ホール H / 洗い場 W)か
export const placeOf = (stop) => (stop === 'K' ? 'K' : stop === 'W' ? 'W' : 'H');
setLayout('box10');

// ---- 最短の道 ----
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
