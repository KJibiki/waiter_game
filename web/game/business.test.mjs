import assert from 'node:assert/strict';
import { Business, STAGES, fmtClock, fmtLeft } from './business.js';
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
  r.arrive(2); r.update(0.1); const tb = r.byId(1);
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
console.log('business tests passed');
