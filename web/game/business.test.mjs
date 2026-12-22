import assert from 'node:assert/strict';
import { Business, STAGES, LOSS_PTS, countLoss, scoreOf, fmtClock, fmtLeft } from './business.js';
import { Restaurant, IRON_TOTAL, COOK_TOTAL, BAR_TOTAL } from './restaurant.js';

let s = 777; const rng = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
const ids = [1, 2, 3, 4, 5, 6];

// ---- 営業の段階と時刻 ----
{
  const st = STAGES[0], b = new Business(st, rng);
  const rest = { arrive() {} };
  assert.equal(b.phase, 'open');
  assert.equal(fmtClock(b.clock()), '11:00');
  const seen = [];
  for (let i = 0; i < (b.total + 1) * 10; i++) seen.push(...b.update(0.1, rest));
  assert.deepEqual(seen, ['business', 'closing', 'closed']);
  assert.equal(fmtClock(b.clock()), '14:00');
  assert.equal(b.left, 0);
  assert.equal(fmtLeft(61.2), '1:02');
}

// ---- お客さんは、閉店(ラストオーダー)のあとは来ない。混む時間は間隔が短い ----
{
  const st = STAGES[1], b = new Business(st, rng);
  const at = [];
  const rest = { arrive(n) { assert.ok(n >= 1 && n <= 4); at.push(b.t); } };
  while (b.phase !== 'closed') b.update(0.05, rest);
  assert.ok(at.length >= 8, `来店が少ない: ${at.length}`);
  assert.ok(at.every((t) => t < st.open + st.business + 0.06), '閉店のあとに来た');
  assert.ok(b.intervalAt(st.open + st.business * 0.5) < b.intervalAt(st.open + 1));
}

// ---- 突発イベント: 営業中だけ、間隔をあけて起きる ----
{
  const b = new Business(STAGES[2], rng), rest = { arrive() {} };
  let n = 0;
  while (b.phase !== 'closed') {
    b.update(0.1, rest);
    const e = b.dueEvent();
    if (e) { assert.equal(b.phase, 'business'); assert.ok(e === 'put' || e === 'grab'); b.fired(); n++; }
  }
  assert.ok(n >= 5, `イベントが少ない: ${n}`);
}

// ---- 来店の流れ: 片づいた席にだけ座る。片づけないと、待ちきれずに帰る ----
// 混んだ日(片づけの差がはっきり出る)
const BUSY = { ...STAGES[1], interval: { open: 20, business: 16, peak: 13 } };
function day({ bus }) {
  const r = new Restaurant(ids, rng, { flow: true, patience: 45 }), b = new Business(BUSY, rng);
  let served = 0;
  for (let k = 0; b.phase !== 'closed'; k++) {
    b.update(1 / 30, r); r.update(1 / 30);
    if (k % 240 === 0) { // 8 秒ごとに、全部をまとめて運ぶ
      r.restock(r.takeClean(10)); r.restockCook(r.takeCleanK(6)); r.refillBar(r.takeCleanS(20));
      for (const id of r.coldTables()) if (r.takeCold(id)) r.dropCold(id);
      for (const o of r.takeReady(10)) { r.serve(o.table); served++; }
      if (bus) for (const id of r.dirtyTables()) { const tb = r.byId(id); const p = tb.dirty.p, c = tb.dirty.c, sa = tb.dirty.s; r.takeDirty(id, p, c, sa); r.dropDirty(p); r.dropDirtyS(sa); }
      r.dropCook(r.takeDirtyCook(6));
      assert.equal(r.ironTotal(), IRON_TOTAL); assert.equal(r.cookTotal(), COOK_TOTAL); assert.equal(r.saladTotal(), BAR_TOTAL);
      for (const t of r.tables) if (t.phase !== 'empty') assert.ok(t.size >= 1 && t.size <= t.cap, '席に入りきらない');
    }
  }
  return { served, visits: r.visits, walkouts: r.walkouts };
}
const good = day({ bus: true }), bad = day({ bus: false });
console.log('片づける:', good, '/ 片づけない:', bad);
assert.ok(good.visits > 10, '帰ったお客さんが少ない');
assert.ok(bad.walkouts > good.walkouts + 10, '片づけないと、帰る人が増えるはず');
assert.ok(bad.visits <= 6, '片づけないと、席は1回しか使えないはず');

// ---- 作り直し: 運ぶ途中でなくなった注文は、もう一度作る ----
{
  const r = new Restaurant([1], rng, { flow: true, T: { enter: 0 } });
  r.arrive(1); r.update(0.1); const tb = r.byId(1);
  assert.equal(tb.phase, 'wait'); // サラダを取って、注文した
  while (!r.readyCount()) r.update(0.1);
  const [o] = r.takeReady(1);
  assert.ok(r.requeue(o.table));
  assert.equal(r.cookingCount(), 1);
  if (o.kind === 'meal') r.dropDirty(1); // 落とした鉄板は、洗い場へ
  for (let i = 0; i < 200; i++) r.update(0.1);
  assert.equal(r.readyCount(), 1);
  assert.equal(r.ironTotal(), IRON_TOTAL);
}
// ---- 1人に1皿: 3人の組は3皿を頼み、全部そろってから食べる。冷めたら3枚とも交換する ----
{
  const r = new Restaurant([1], () => 0.1, { flow: true, T: { enter: 0 } });
  r.arrive(3); r.update(0.1); const tb = r.byId(1);
  assert.equal(r.ordersOf(tb).length, 3); assert.ok(r.ordersOf(tb).every((o) => o.kind === 'meal'));
  for (let i = 0; i < 400 && r.readyCount() < 3; i++) r.update(0.1);
  const os = r.takeReady(3); assert.equal(os.length, 3);
  r.serve(1); r.serve(1); assert.equal(tb.phase, 'wait'); assert.equal(r.servedOf(tb), 2);
  assert.equal(r.ironTotal(), IRON_TOTAL - 1); // 1枚は運んでいる途中
  r.serve(1); assert.equal(tb.phase, 'eat'); assert.equal(tb.eatQty, 3);
  tb.cold = true; tb.timer = 1000;
  assert.ok(r.takeCold(1) && r.takeCold(1) && r.takeCold(1)); assert.ok(!r.takeCold(1));
  for (let k = 0; k < 3; k++) r.dropCold(1);
  for (let i = 0; i < 100 && r.readyCount() < 3; i++) r.update(0.1);
  for (const o of r.takeReady(3)) { assert.ok(o.swap); r.serve(1); }
  assert.equal(tb.phase, 'eat'); assert.equal(tb.cold, false);
  tb.timer = 0; r.update(0.1); assert.equal(tb.dirty.p, 3);
}

// ---- 組の人数: 1人(カウンター)・2〜4人(ボックス)・5・6人(大きな席)。ボックスの人数の割合はステージごと ----
{
  const count = (st, n = 4000) => { const b = new Business(st, rng), c = {}; for (let i = 0; i < n; i++) { const k = b.groupSize(); c[k] = (c[k] || 0) + 1; } return c; };
  const c1 = count(STAGES[0]);
  assert.ok(!c1[5] && !c1[6] && c1[1] > 0);
  const box1 = c1[2] + c1[3] + c1[4];
  assert.ok(Math.abs(c1[3] / box1 - 0.4) < 0.05 && Math.abs(c1[4] / box1 - 0.3) < 0.05);
  const c5 = count(STAGES[4]), box5 = c5[2] + c5[3] + c5[4];
  assert.ok(Math.abs(c5[4] / box5 - 0.8) < 0.05 && c5[2] / box5 < 0.1);
  assert.ok(c5[5] > 0 && c5[6] > 0 && !c5[7]);
  assert.ok(STAGES[0].tutorial && STAGES[0].tilt.dead > 20 && STAGES[0].tilt.danger > 13);
  // ステージ2〜5: 傾きの判定が、少しずつ厳しくなる
  for (let i = 2; i < 5; i++) assert.ok(STAGES[i].tilt.danger < STAGES[i - 1].tilt.danger && STAGES[i].tilt.dead < STAGES[i - 1].tilt.dead);
  assert.deepEqual(STAGES.map((st) => st.layout), ['box10', 'box10', 'box10', 'big2', 'big4']);
}
{
  const specs = [{ id: 1, min: 2, cap: 4 }, { id: 5, min: 5, cap: 6 }, { id: 11, min: 1, cap: 1 }];
  const r = new Restaurant(specs, rng, { flow: true, T: { enter: 0 } });
  assert.equal(r.freeTableFor(1).id, 11);   // 1人は、カウンター席から
  assert.equal(r.freeTableFor(3).id, 1);
  assert.equal(r.freeTableFor(4).id, 1);    // 4人は、大きな席には座らない
  assert.equal(r.freeTableFor(6).id, 5);
  r.arrive(6); r.update(0.1);
  assert.equal(r.byId(5).size, 6);
  r.update(0.1); assert.equal(r.byId(5).phase, 'wait'); assert.equal(r.ordersOf(r.byId(5)).length, 6); // 1人に1皿で、6皿(飲み物なら6杯)
}
// ---- 落とした物: 料理・洗った物・使った物で、減る点が違う ----
{
  const c = countLoss([{ kind: 'meal', table: 3 }, { kind: 'cupWater', table: 3 }, { kind: 'plates', n: 3, clean: true }, { kind: 'salad', n: 4, dirty: true }, { kind: 'cupEmpty', dirty: true }, { kind: 'cook', n: 2, dirty: true }]);
  assert.deepEqual([c.meal, c.clean, c.dirty], [2, 3, 7]);
  assert.equal(c.pts, 2 * LOSS_PTS.meal + 3 * LOSS_PTS.clean + 7 * LOSS_PTS.dirty);
  const none = { meal: 0, clean: 0, dirty: 0, pts: 0 };
  assert.deepEqual(scoreOf({ served: 10, bussed: 5, clear: true, loss: none }), { score: 1000 + 1000 + 200, stars: 3 });
  assert.equal(scoreOf({ served: 10, bussed: 5, clear: true, loss: { meal: 0, clean: 3, dirty: 0, pts: 180 } }).stars, 2);
  assert.equal(scoreOf({ served: 10, bussed: 5, clear: true, loss: c }).stars, 1);
  assert.equal(scoreOf({ served: 1, bussed: 0, clear: false, loss: c }).score, 0); // 0 より下がらない
}
// ---- ゲームオーバーは、落とした回数だけ。肉の日は、料理を載せたまま落としたら1回で ----
{
  assert.ok(STAGES.every((st) => Object.keys(st.limits).join() === 'drop'));
  const b = new Business(STAGES[1], rng);
  b.drop(true); assert.equal(b.overReason(), null);
  for (let i = 1; i < STAGES[1].limits.drop; i++) b.drop(false);
  assert.equal(b.overReason(), 'drop');
  const m = new Business(STAGES[4], rng);
  m.drop(false); assert.equal(m.overReason(), null);
  m.drop(true); assert.equal(m.overReason(), 'food');
}
// ---- ピーク: 始まりに何組かが押し寄せ、ピークの間は来る間隔が短い ----
{
  const st = STAGES[3], b = new Business(st, rng), seen = { n: 0 };
  const fake = { arrive() { seen.n++; } };
  while (b.t < b.peakAt - 0.5) b.update(0.5, fake);
  const before = seen.n;
  b.update(0.5, fake);
  assert.ok(seen.n - before >= 1);
  while (b.t < b.peakAt + st.rush * 2.5) b.update(0.5, fake);
  assert.ok(seen.n - before >= st.rush);
  assert.ok(b.intervalAt(b.peakAt + 5) <= st.interval.business / 3);
}
console.log('business tests passed');
