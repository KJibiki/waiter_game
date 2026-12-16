import assert from 'node:assert/strict';
import { findPath, pathLength, orderStops, Walker, STOPS, routeBetween, yawOf, angDiff, TABLES, NODES, WALK_SPEED } from './stage.js';

// 道
assert.deepEqual(findPath('K', 'W'), ['K', 'CL', 'W']);
assert.deepEqual(findPath('K', 'a3'), ['K', 'CL', 'a2', 'a3']);
assert.ok(pathLength(findPath('K', 'a1')) < pathLength(findPath('K', 'a5')));
for (const a of Object.keys(NODES)) for (const b of Object.keys(NODES)) assert.ok(findPath(a, b), `${a}->${b}`);

// 近い順
const o = orderStops([3, 1, 2]);
assert.deepEqual(o, ['t1', 't2', 't3']);
assert.deepEqual(orderStops([6, 4]), ['t4', 't6']);
assert.equal(TABLES.length, 6);
// サラダバー
assert.deepEqual(findPath('a2', 'SB'), ['a2', 'b2', 'SB']);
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
