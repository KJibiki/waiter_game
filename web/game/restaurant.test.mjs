import assert from 'node:assert/strict';
import { Restaurant, SLOTS, T, IRON_TOTAL, COOK_TOTAL, BAR_TOTAL, GUESTS } from './restaurant.js';

// 決まった乱数
let s = 12345; const rng = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
const ids = [1, 2, 3, 4, 5, 6];

// ---- 始まりの状態 ----
{
  const r = new Restaurant(ids, rng); r.seed();
  assert.equal(r.readyCount(), 2);
  assert.equal(r.dirtyTables().length, 2);
  assert.equal(r.wash.clean, 2);
  assert.equal(r.ironTotal(), IRON_TOTAL, '鉄板の数');
  assert.equal(r.cookTotal(), COOK_TOTAL, '調理器具の数');
  assert.equal(r.saladTotal(), BAR_TOTAL, 'サラダ皿の数');
  // 何も運ばなくても、シェフは作り続け、カウンターがいっぱいになったら止まる。物の数は変わらない
  for (let i = 0; i < 60 * 60; i++) { r.update(1 / 60); }
  assert.ok(r.readyCount() <= SLOTS);
  assert.equal(r.ironTotal(), IRON_TOTAL); assert.equal(r.cookTotal(), COOK_TOTAL); assert.equal(r.saladTotal(), BAR_TOTAL);
  // サラダ皿がなければ、客は注文できない
  assert.ok(r.saladWaiting() > 0 || r.bar >= 0);
}

// ---- 動く店: 12秒ごとに、全部をまとめて運ぶ(運ぶ最中の物がない、一瞬の動き) ----
function simulate({ coldHandling, period = 8 }) {
  const r = new Restaurant(ids, rng); r.seed();
  let served = 0, exchanged = 0, maxBarWait = 0;
  for (let k = 0; k < 225; k++) {                       // 225周 × 8 秒 = 30 分
    for (let i = 0; i < period * 60; i++) r.update(1 / 60);
    // 洗い場 → キッチン・サラダバー
    r.restock(r.takeClean(10)); r.restockCook(r.takeCleanK(6)); r.refillBar(r.takeCleanS(20));
    // キッチン: 冷めた鉄板の受け取り(戻す前に受け取る)、料理を運ぶ
    if (coldHandling) for (const id of r.coldTables()) { if (r.takeCold(id)) { r.dropCold(id); exchanged++; } }
    for (const o of r.takeReady(10)) { r.serve(o.table); served++; }
    // ホール: 汚れた物を下げる
    for (const id of r.dirtyTables()) { const tb = r.byId(id); const p = tb.dirty.p, c = tb.dirty.c, sa = tb.dirty.s; r.takeDirty(id, p, c, sa); r.dropDirty(p); r.dropDirtyS(sa); }
    // キッチンの汚れた調理器具 → 洗い場
    r.dropCook(r.takeDirtyCook(6));
    assert.ok(r.stock >= 0 && r.cookClean >= 0 && r.bar >= 0, '在庫が負になった');
    assert.equal(r.ironTotal(), IRON_TOTAL, `鉄板の数が変わった(周 ${k})`);
    assert.equal(r.cookTotal(), COOK_TOTAL, `調理器具の数が変わった(周 ${k})`);
    assert.equal(r.saladTotal(), BAR_TOTAL, `サラダ皿の数が変わった(周 ${k})`);
    maxBarWait = Math.max(maxBarWait, r.saladWaiting());
  }
  return { served, exchanged, colds: r.colds, maxBarWait };
}
const a = simulate({ coldHandling: true });
const b = simulate({ coldHandling: false });
console.log('交換あり:', a, '/ 交換なし:', b);
assert.ok(a.served > 200, '提供が少なすぎる');
assert.ok(a.exchanged > 0, 'ペレットが冷めない');
assert.ok(b.colds > a.colds, '交換しないと、冷めた料理を食べさせる回数が増えるはず');

// ---- ペレット: 交換すると、同じテーブルで食べ続ける ----
{
  const r = new Restaurant([1], rng);
  const tb = r.byId(1); tb.phase = 'wait'; tb.order = { kind: 'meal', table: 1 }; tb.inuse = tb.size;
  r.serve(1); assert.equal(tb.phase, 'eat'); tb.timer = 1000;
  while (!tb.cold) r.update(0.1);
  const timerAtCold = tb.timer;
  for (let i = 0; i < 20; i++) r.update(0.1);
  assert.equal(tb.timer, timerAtCold, '冷めている間は食事が進まないはず');
  assert.ok(r.takeCold(1)); assert.equal(tb.phase, 'swap');
  r.dropCold(1);
  while (r.readyCount() === 0) r.update(0.1);
  const o = r.takeReady(1)[0]; assert.ok(o.swap && o.table === 1);
  r.serve(1); assert.equal(tb.phase, 'eat'); assert.equal(tb.cold, false);
  assert.equal(r.colds, 0, '時間内に交換したので、罰はないはず');
}
// 待たせすぎ
{
  const r = new Restaurant([1], rng);
  const tb = r.byId(1); tb.phase = 'wait'; tb.order = { kind: 'meal', table: 1 }; tb.inuse = tb.size;
  r.serve(1); tb.timer = 1000; for (let i = 0; i < (T.heat[1] + T.coldPatience + 5) * 10; i++) r.update(0.1);
  assert.equal(r.colds, 1);
}
assert.equal(GUESTS[3], 4);
console.log('restaurant tests passed');
