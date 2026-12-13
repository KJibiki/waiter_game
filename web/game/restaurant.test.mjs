import assert from 'node:assert/strict';
import { Restaurant, SLOTS, T } from './restaurant.js';

// 決まった乱数
let s = 12345; const rng = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;

const r = new Restaurant([1, 2, 3, 4, 5, 6], rng); r.seed();
const total0 = r.platesTotal();
assert.equal(r.readyCount(), 2);
assert.equal(r.dirtyTables().length, 2);
assert.equal(r.wash.clean, 2);

// 何も運ばなくても、シェフは作り続け、カウンターがいっぱいになったら止まる
for (let i = 0; i < 60 * 60; i++) r.update(1 / 60);
assert.ok(r.readyCount() <= SLOTS);
assert.equal(r.platesTotal(), total0, '皿の数が変わった');

// ウェイターのやる気のある動き: 1周ごとに、できる分だけ運ぶ
function trip() {
  const list = r.takeReady(3);
  for (const o of list) { r.serve(o.table); }
  for (const id of r.dirtyTables().slice(0, 2)) { const tb = r.byId(id); const p = Math.min(tb.dirty.p, 2); r.takeDirty(id, p, tb.dirty.c); carried += p; }
  r.dropDirty(carried); carried = 0;
  r.restock(r.takeClean(4));
  return list.length;
}
let carried = 0, served = 0;
const r2 = new Restaurant([1, 2, 3, 4, 5, 6], rng); r2.seed();
const tot = r2.platesTotal();
Object.assign(r, r2); // 以降は r2 の状態で動かす
for (let k = 0; k < 40; k++) {              // 40周 = 約 30 分
  for (let i = 0; i < 45 * 60; i++) r.update(1 / 60);
  served += trip();
  assert.ok(r.stock >= 0, '皿のストックが負になった');
  assert.equal(r.platesTotal() + carried, tot, '皿の数が変わった');
}
console.log('40周で提供した数:', served, '/ 最終 ストック', r.stock, '洗い済み', r.wash.clean, '作成待ち', r.queue.length);
assert.ok(served > 40);
console.log('restaurant tests passed');
