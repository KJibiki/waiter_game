import assert from 'node:assert/strict';
import { findPath, pathLength, orderStops, Walker, STOPS, routeBetween, yawOf, angDiff, TABLES, NODES, WALK_SPEED, setLayout, tableName, guestPath } from './stage.js';

// 道
assert.deepEqual(findPath('K', 'W'), ['K', 'B2', 'W']);
assert.deepEqual(findPath('K', 'h2'), ['K', 'B1', 'g1', 'h2']);
assert.ok(pathLength(findPath('K', 'h1')) < pathLength(findPath('K', 'h4')));
for (const a of Object.keys(NODES)) for (const b of Object.keys(NODES)) assert.ok(findPath(a, b), `${a}->${b}`);

// 近い順
const o = orderStops([3, 1, 2]);
assert.deepEqual(o, ['t1', 't2', 't3']);
assert.deepEqual(orderStops([8, 6]), ['t6', 't8']);
assert.equal(TABLES.length, 15); // ボックス席10 + カウンター席5
assert.equal(TABLES.filter((t) => t.kind === 'counter' && t.cap === 1).length, 5);
assert.ok(TABLES.filter((t) => t.kind === 'booth').every((t) => t.min === 2 && t.cap === 4)); // ボックス席に1人では座らない
assert.equal(tableName(22), 'C2'); assert.equal(STOPS.t22.label, 'カウンター2');
// カウンター席: 後ろの通路を順にたどる
assert.deepEqual(findPath('c1', 'c5'), ['c1', 'c2', 'c3', 'c4', 'c5']);
// ステージ4・5: ボックス席8 + 5・6人の席(2 / 4)
for (const [lay, big] of [['big2', 2], ['big4', 4]]) {
  setLayout(lay);
  assert.equal(TABLES.filter((t) => t.kind === 'booth' && t.cap === 4).length, 8);
  assert.equal(TABLES.filter((t) => t.min === 5 && t.cap === 6).length, big);
  for (const t of TABLES) { const p = guestPath(t.id); assert.ok(p.length >= 4 && p[0][1] > 14); } // どの席にも、外から歩いて行ける
  for (const a of Object.keys(NODES)) for (const b of Object.keys(NODES)) assert.ok(findPath(a, b), `${lay} ${a}->${b}`);
  // 席どうしが重ならない
  const bo = TABLES.filter((t) => t.kind === 'booth');
  for (const a of bo) for (const b of bo) if (a !== b) assert.ok(Math.abs(a.x - b.x) >= 3.7 || Math.abs(a.z - b.z) >= (a.len + b.len) / 2, `${a.name} と ${b.name}`);
}
setLayout('box10');
for (const t of TABLES) { const p = guestPath(t.id); assert.ok(p.length >= 4 && p[0][1] > 14); }
assert.ok(TABLES.every((t) => t.cap <= 4));
// サラダバー
assert.deepEqual(findPath('h1', 'SB'), ['h1', 'g1', 'f1', 'SB']);
assert.deepEqual(orderStops([1, 'S']), ['t1', 'S']);
assert.equal(orderStops([2, 'S'], 'K').at(-1), 'S');

// 向き
assert.ok(Math.abs(angDiff(yawOf(-1, 0), Math.PI / 2)) < 1e-9);
assert.ok(Math.abs(angDiff(yawOf(0, -1), 0)) < 1e-9);

// 歩く: すべての組み合わせで、着く。急に止まらず、遅すぎも速すぎもしない
const names = Object.keys(STOPS);
let maxT = 0;
for (const a of names) for (const b of names) {
  if (a === b) continue;
  const w = new Walker(NODES[STOPS[a].node], yawOf(...STOPS[a].face));
  w.go(routeBetween(a, b));
  let t = 0, prev = [w.x, w.z], maxStep = 0;
  while (!w.update(1 / 60)) {
    t += 1 / 60; maxStep = Math.max(maxStep, Math.hypot(w.x - prev[0], w.z - prev[1])); prev = [w.x, w.z];
    assert.ok(t < 30, `${a}->${b} が着かない`);
  }
  const end = NODES[STOPS[b].node];
  assert.ok(Math.hypot(w.x - end[0], w.z - end[1]) < 1e-9);
  assert.ok(maxStep <= (WALK_SPEED + 0.1) / 60 + 1e-9, '速すぎる');
  maxT = Math.max(maxT, t);
}
console.log('最も長い移動の時間(秒):', maxT.toFixed(1));
assert.ok(maxT < 10);
console.log('キッチン→洗い場の長さ:', pathLength(findPath('K', 'W')).toFixed(1));

// 着いたあと、向きを合わせられる
const w = new Walker(NODES.K, yawOf(-1, 0)); w.go(routeBetween('K', 't4'));
while (!w.update(1 / 60));
let n = 0; while (!w.turnTo(yawOf(...STOPS.t4.face), 1 / 60)) assert.ok(++n < 300);
console.log('stage tests passed');
