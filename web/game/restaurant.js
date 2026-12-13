// 店の中の出来事(画面に依存しない部分)
// 客が注文 → シェフが作る → カウンターに出来上がり → ウェイターが運ぶ → 客が食べる → 空き皿が残る
// → ウェイターが洗い場へ → 洗い場の人が洗う → 洗った皿をキッチンへ → シェフが皿を使う

export const SLOTS = 6; // カウンターに並べられる料理の数
export const T = {
  think: [3, 7],       // 食べ終わってから次の注文までの時間(秒)
  cookMeal: [4, 7],    // 料理を作る時間
  cookDrink: [2, 4],   // 飲み物を用意する時間
  eat: [10, 16],       // 食べている時間
  wash: 2.5,           // 皿を1枚洗う時間
};
export const CLEAN_MAX = 10; // 洗い場に置いておける洗い済みの皿
const rnd = (rng, [a, b]) => a + rng() * (b - a);

export class Restaurant {
  constructor(tableIds, rng = Math.random, opts = {}) {
    this.rng = rng; this.t = 0; this.nextId = 1;
    this.tables = tableIds.map((id) => ({ id, phase: 'think', timer: rnd(rng, [2, 12]), dirty: { p: 0, c: 0 }, order: null, eatKind: null }));
    this.queue = [];                                              // 作るのを待っている注文
    this.chefs = [{ order: null, left: 0 }, { order: null, left: 0 }];
    this.counter = Array(SLOTS).fill(null);                       // 出来上がった注文
    this.wash = { queue: 0, left: 0, clean: 0 };
    this.stock = opts.stock ?? 10;                                 // キッチンにある、きれいな皿
  }

  // 始まったときの状態: 出来上がった料理が2つ、汚れた皿のあるテーブル2つ、洗い済みの皿が2枚
  seed() {
    const ids = this.tables.map((t) => t.id).sort(() => this.rng() - 0.5);
    for (const id of ids.slice(0, 2)) {
      const tb = this.byId(id), o = { id: this.nextId++, table: id, kind: 'meal', state: 'ready', at: 0, readyAt: 0 };
      tb.phase = 'wait'; tb.order = o; this.counter[this.counter.indexOf(null)] = o; this.stock--;
    }
    for (const id of ids.slice(2, 4)) { const tb = this.byId(id); tb.dirty.p = 1; this.stock--; }
    this.wash.clean = 2; this.stock -= 2;
  }

  byId(id) { return this.tables.find((t) => t.id === id); }
  readyCount() { return this.counter.filter(Boolean).length; }
  cookingCount() { return this.chefs.filter((c) => c.order).length + this.queue.length; }
  dirtyTables() { return this.tables.filter((t) => t.dirty.p + t.dirty.c > 0).sort((a, b) => b.dirty.p + b.dirty.c - (a.dirty.p + a.dirty.c)).map((t) => t.id); }
  platesTotal() { // 数えて、皿が増えたり減ったりしないことを確かめるため
    let n = this.stock + this.wash.clean + this.wash.queue;
    for (const t of this.tables) n += t.dirty.p;
    for (const c of this.chefs) if (c.order && c.order.kind === 'meal') n++;
    for (const o of this.counter) if (o && o.kind === 'meal') n++;
    for (const t of this.tables) if (t.eatKind === 'meal') n++;
    return n;
  }

  update(dt) {
    this.t += dt;
    for (const tb of this.tables) {
      tb.timer -= dt;
      if (tb.phase === 'think' && tb.timer <= 0) {
        const o = { id: this.nextId++, table: tb.id, kind: this.rng() < 0.7 ? 'meal' : 'cupWater', state: 'queued', at: this.t };
        tb.order = o; tb.phase = 'wait'; this.queue.push(o);
      } else if (tb.phase === 'eat' && tb.timer <= 0) {
        if (tb.eatKind === 'meal') tb.dirty.p++; else tb.dirty.c++;
        tb.phase = 'think'; tb.timer = rnd(this.rng, T.think); tb.eatKind = null;
      }
    }
    for (const ch of this.chefs) {
      if (!ch.order) {
        const i = this.queue.findIndex((o) => o.kind !== 'meal' || this.stock > 0); // 皿がなければ、料理は作れない
        if (i >= 0) {
          const o = this.queue.splice(i, 1)[0];
          if (o.kind === 'meal') this.stock--;
          o.state = 'cooking'; ch.order = o; ch.left = rnd(this.rng, o.kind === 'meal' ? T.cookMeal : T.cookDrink);
        }
      } else if (ch.left > 0) ch.left -= dt;
      if (ch.order && ch.left <= 0) { // カウンターが空いたら、出す
        const free = this.counter.indexOf(null);
        if (free >= 0) { ch.order.state = 'ready'; ch.order.readyAt = this.t; this.counter[free] = ch.order; ch.order = null; }
      }
    }
    const w = this.wash;
    if (w.queue > 0 && w.clean < CLEAN_MAX) {
      if (w.left <= 0) w.left = T.wash;
      w.left -= dt;
      if (w.left <= 0) { w.queue--; w.clean++; w.left = 0; }
    }
  }

  // ---- ウェイターの動作 ----
  takeReady(max) {
    const ready = this.counter.map((o, i) => [o, i]).filter(([o]) => o).sort((a, b) => a[0].readyAt - b[0].readyAt).slice(0, Math.max(0, max));
    return ready.map(([o, i]) => { this.counter[i] = null; o.state = 'carried'; return o; });
  }
  putBack(o) { const i = this.counter.indexOf(null); if (i >= 0) { o.state = 'ready'; this.counter[i] = o; } }
  serve(tid) {
    const tb = this.byId(tid); if (!tb.order) return;
    tb.eatKind = tb.order.kind; tb.order = null; tb.phase = 'eat'; tb.timer = rnd(this.rng, T.eat);
  }
  takeDirty(tid, p, c) { const tb = this.byId(tid); tb.dirty.p = Math.max(0, tb.dirty.p - p); tb.dirty.c = Math.max(0, tb.dirty.c - c); }
  dropDirty(p) { this.wash.queue += p; } // コップは洗い場で片づける(キッチンには戻さない)
  takeClean(n) { const m = Math.min(n, this.wash.clean); this.wash.clean -= m; return m; }
  restock(n) { this.stock += n; }
}
