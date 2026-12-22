import assert from 'node:assert/strict';
import { findPath, pathLength, orderStops, Walker, STOPS, routeBetween, yawOf, angDiff, TABLES, NODES, WALK_SPEED, setLayout, tableName, guestPath } from './stage.js';

// 道
assert.deepEqual(findPath('K', 'W'), ['K', 'B1', 'B2', 'W']);
assert.deepEqual(findPath('K', 'h2'), ['K', 'B1', 'g1', 'h2']);
assert.ok(pathLength(findPath('K', 'h1')) < pathLength(findPath('K', 'h4')));
for (const a of Object.keys(NODES)) for (const b of Object.keys(NODES)) assert.ok(findPath(a, b), `${a}->${b}`);

// 近い順
const o = orderStops([3, 1, 2]);
assert.deepEqual(o, ['t1', 't2', 't3']);
assert.deepEqual(orderStops([8, 6]), ['t6', 't8']);
assert.equal(TABLES.length, 13); // ボックス席8つ + カウンター席5つ
assert.equal(TABLES.filter((t) => t.kind === 'counter' && t.cap === 1).length, 5);
assert.equal(tableName(12), 'C2'); assert.equal(STOPS.t12.label, 'カウンター2');
// カウンター席: 後ろの通路を順にたどる
assert.deepEqual(findPath('c1', 'c5'), ['c1', 'c2', 'c3', 'c4', 'c5']);
// 肉の日: 2〜4人の席を2つ崩して、5・6人の席を2つ
setLayout('meat');
assert.equal(TABLES.length, 13);
assert.deepEqual(TABLES.filter((t) => t.cap === 6).map((t) => [t.id, t.min]), [[5, 5], [8, 5]]);
assert.equal(TABLES.filter((t) => t.kind === 'booth' && t.cap === 4).length, 6);
for (const t of TABLES) { const p = guestPath(t.id); assert.ok(p.length >= 4 && p[0][1] > 14); } // どの席にも、外から歩いて行ける
setLayout('normal');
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
