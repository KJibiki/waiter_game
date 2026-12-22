// 店の中の出来事(画面に依存しない部分)
// 客がサラダを取る → 注文 → シェフが作る(調理器具を使う) → カウンターに出来上がり → ウェイターが運ぶ
// → 客が食べる(鉄板のペレットが冷めたら、キッチンで交換) → 空き皿・サラダ皿が残る → 洗い場へ
// → 洗い場の人が洗う(鉄板・サラダ皿・調理器具) → 鉄板と調理器具はキッチンへ、サラダ皿はサラダバーへ

export const SLOTS = 10; // カウンターに並べられる料理の数
export const T = {
  think: [3, 7],        // 食べ終わってから次の来店(サラダを取る)までの時間(秒)
  cookMeal: [3, 5],     // 料理を作る時間(1皿)
  cookDrink: [1, 2],    // 飲み物を用意する時間(1杯)
  eat: [10, 16],        // 食べている時間(冷めている間は進まない)
  heat: [14, 24],       // ペレットが熱いままの時間(これを過ぎると冷める)
  enter: 5,            // (来店の流れ)入口から席まで歩く時間
  coldPatience: 30,     // 冷めたまま待てる時間。これを過ぎると、冷めた料理を食べさせたことになる
  swap: [3, 5],         // キッチンでペレットを交換する時間
  reorder: [3, 6],      // (来店の流れ)食べ終わってから、もう1品注文するまでの時間
  wash: { p: 2.0, s: 0.35, k: 1.2 }, // 洗う時間(鉄板1枚、サラダ皿1枚、調理器具1つ)
};
export const CLEAN_MAX = 16;      // 洗い場に置いておける洗い済みの鉄板
export const COOK_CLEAN_MAX = 10; // 洗い済みの調理器具
export const SALAD_CLEAN_MAX = 44;
export const BAR_MAX = 48;        // サラダバーに置ける皿
export const COOK_TOTAL = 20;     // 調理器具の数(全部で)
export const BAR_TOTAL = 44;      // サラダ皿の数(全部で)
export const IRON_TOTAL = 34;     // 鉄板の数(全部で。来店の流れでは、1人に1枚。席はボックス8つ + カウンター5つ)
// 各テーブルの人数(サラダ皿はこの数だけ必要)
export const GUESTS = { 1: 3, 2: 2, 3: 4, 4: 3, 5: 2, 6: 4 };
export const BOOTH_SEATS = 4; // (来店の流れ)ボックス席の席数。どのテーブルにも4人まで座れる
export const PATIENCE = 45;  // (来店の流れ)席が空くのを待てる時間(秒)
export const SECOND_ORDER = 0.25; // (来店の流れ)もう1品(飲み物)を頼む割合
const rnd = (rng, [a, b]) => a + rng() * (b - a);

export class Restaurant {
  // opts.flow = true: 来店の流れ(お客さんが来て、席が空いていれば座り、食べ終わったら帰る)。
  //   席に座れるのは、片づいた(汚れた物のない)テーブルだけ。待ちきれないと帰る(walkouts に人数を足す)
  // opts.flow なし: 各テーブルに、同じお客さんが座り続けて、注文を繰り返す(以前の動き)
  constructor(tableIds, rng = Math.random, opts = {}) {
    this.rng = rng; this.t = 0; this.nextId = 1;
    this.flow = !!opts.flow;
    this.T = { ...T, ...(opts.T || {}) }; // 時間の設定(ステージごとに変えられる)
    this.patience = opts.patience ?? PATIENCE;
    // tableIds: テーブルの番号、または { id, min, cap }(座れる組の人数。min〜cap 人)
    this.tables = tableIds.map((spec) => {
      const id = typeof spec === 'object' ? spec.id : spec;
      return {
        id, phase: this.flow ? 'empty' : 'think', timer: rnd(rng, [2, 12]), dirty: { p: 0, c: 0, s: 0 }, order: null, eatKind: null,
        min: spec.min ?? 1, cap: spec.cap ?? (this.flow ? BOOTH_SEATS : GUESTS[id] ?? 3), size: this.flow ? 0 : GUESTS[id] ?? 3,
        inuse: 0, cold: false, heatLeft: 0, coldWait: 0, penalized: false, ordersLeft: 0,
      };
    });
    this.lobby = [];                                               // 入口で席を待っているお客さん [{ n, wait }]
    this.walkouts = 0;                                             // 待ちきれずに帰った人数
    this.visits = 0;                                               // 食べ終わって帰った組
    this.log = [];                                                 // 画面に知らせる出来事({ type: 'walkout' | 'seat' | 'leave', ... })
    this.queue = [];                                              // 作るのを待っている注文
    this.chefs = [{ order: null, left: 0 }, { order: null, left: 0 }];
    this.counter = Array(SLOTS).fill(null);                       // 出来上がった注文
    this.swaps = [];                                              // キッチンでペレットを交換している鉄板
    this.wash = { queue: 0, qS: 0, qK: 0, left: 0, cur: null, clean: 0, cleanS: 0, cleanK: 0 };
    this.stock = opts.stock ?? IRON_TOTAL;                         // キッチンにある、きれいな鉄板
    this.cookClean = COOK_TOTAL; this.cookDirty = 0;               // キッチンの調理器具
    this.bar = BAR_TOTAL;                                          // サラダバーの皿
    this.colds = 0;                                                // 冷めた料理を食べさせた回数
    if (this.flow && opts.prep !== false) { // 開店のとき: 洗い終わった物が洗い場にたまっている。サラダバー・キッチンへ運ぶのが、最初の仕事
      const s = 34, p = 12, k = 8;
      this.bar -= s; this.wash.cleanS = s; this.stock -= p; this.wash.clean = p; this.cookClean -= k; this.wash.cleanK = k;
    }
  }

  // 始まったときの状態: 出来上がった料理が2つ、汚れた鉄板のあるテーブル2つ、洗い済みの鉄板が2枚
  seed() {
    const ids = this.tables.map((t) => t.id).sort(() => this.rng() - 0.5);
    for (const id of ids.slice(0, 2)) {
      const tb = this.byId(id), o = { id: this.nextId++, table: id, kind: 'meal', state: 'ready', at: 0, readyAt: 0 };
      tb.phase = 'wait'; tb.order = o; tb.inuse = tb.size; this.bar -= tb.size;
      this.counter[this.counter.indexOf(null)] = o; this.stock--; this.cookClean--; this.cookDirty++;
    }
    for (const id of ids.slice(2, 4)) { const tb = this.byId(id); tb.dirty.p = 1; tb.dirty.s = tb.size; this.bar -= tb.size; this.stock--; }
    this.wash.clean = 2; this.stock -= 2;
  }

  byId(id) { return this.tables.find((t) => t.id === id); }
  readyCount() { return this.counter.filter(Boolean).length; }
  cookingCount() { return this.chefs.filter((c) => c.order).length + this.queue.length; }
  dirtyOf(t) { return t.dirty.p + t.dirty.c + t.dirty.s; }
  dirtyTables() { return this.tables.filter((t) => this.dirtyOf(t) > 0).sort((a, b) => this.dirtyOf(b) - this.dirtyOf(a)).map((t) => t.id); }
  coldTables() { return this.tables.filter((t) => (t.phase === 'eat' && t.cold) || (t.phase === 'swap' && t.swapN < (t.eatQty || 1))).map((t) => t.id); }
  coldLeft(t) { return t.phase === 'eat' && t.cold ? t.eatQty || 1 : t.phase === 'swap' ? (t.eatQty || 1) - t.swapN : 0; } // テーブルに残っている冷めた鉄板
  saladWaiting() { return this.tables.filter((t) => t.phase === 'salad').length; }
  occupied() { return this.tables.filter((t) => t.phase !== 'empty'); }
  lobbyPeople() { return this.lobby.reduce((a, g) => a + g.n, 0); }

  // ---- 来店の流れ ----
  arrive(n) { this.lobby.push({ n, wait: 0 }); }
  // 片づいた空き席のうち、人数が入る一番小さい席
  freeTableFor(n) {
    return this.tables.filter((t) => t.phase === 'empty' && this.dirtyOf(t) === 0 && t.cap >= n && t.min <= n).sort((a, b) => a.cap - b.cap)[0] || null; // 入れる席のうち、いちばん小さい席
  }
  // 注文: qty 皿(杯)。来店の流れでは、1人に1つ。全部そろったら食べ始める
  placeOrder(tb, kind, qty = 1) {
    tb.orders = [];
    for (let i = 0; i < qty; i++) { const o = { id: this.nextId++, table: tb.id, kind, state: 'queued', at: this.t }; tb.orders.push(o); this.queue.push(o); }
    tb.order = tb.orders[0]; tb.phase = 'wait';
  }
  ordersOf(tb) { return tb.orders || (tb.order ? [tb.order] : []); }
  servedOf(tb) { return tb.phase === 'wait' ? this.ordersOf(tb).filter((o) => o.state === 'served').length : 0; } // 先に届いた分
  // 運んでいる途中でなくなった注文(落とした・ほかのお客さんが取った)を、作り直す
  requeue(tid) {
    const tb = this.byId(tid);
    if (!tb || tb.phase !== 'wait') return false;
    const o = this.ordersOf(tb).find((x) => x.state === 'carried'); if (!o) return false;
    o.state = 'queued'; this.queue.push(o); return true;
  }

  // 数えて、物が増えたり減ったりしないことを確かめるため(ウェイターが運んでいる分は含まない)
  ironTotal() {
    let n = this.stock + this.wash.clean + this.wash.queue;
    for (const t of this.tables) {
      n += t.dirty.p;
      if (t.eatKind === 'meal' && (t.phase === 'eat' || t.phase === 'swap')) n += t.eatQty || 1; // 交換中の鉄板も、テーブルの分に数える
      if (t.phase === 'wait') n += this.ordersOf(t).filter((o) => o.kind === 'meal' && o.state === 'served').length;
    }
    for (const c of this.chefs) if (c.order && c.order.kind === 'meal') n++;
    for (const o of this.counter) if (o && o.kind === 'meal' && !o.swap) n++;
    return n;
  }
  platesTotal() { return this.ironTotal(); }
  cookTotal() {
    let n = this.cookClean + this.cookDirty + this.wash.qK + this.wash.cleanK;
    for (const c of this.chefs) if (c.order && c.order.kind === 'meal') n++;
    return n;
  }
  saladTotal() {
    let n = this.bar + this.wash.qS + this.wash.cleanS;
    for (const t of this.tables) n += t.dirty.s + t.inuse;
    return n;
  }

  update(dt) {
    this.t += dt;
    if (this.flow) {
      // 待っているお客さん: 席が空いていれば座る(来た順。入る席がない組は、後ろの組に先を譲る)。待ちきれなければ帰る
      for (const g of this.lobby) g.wait += dt;
      for (const g of [...this.lobby]) {
        const tb = this.freeTableFor(g.n);
        if (tb) {
          this.lobby.splice(this.lobby.indexOf(g), 1);
          Object.assign(tb, { phase: 'salad', arriveLeft: this.T.enter, size: g.n, ordersLeft: this.rng() < SECOND_ORDER ? 2 : 1, cold: false, penalized: false, eatKind: null });
          this.log.push({ type: 'seat', table: tb.id, n: g.n });
        } else if (g.wait > this.patience) {
          this.lobby.splice(this.lobby.indexOf(g), 1);
          this.walkouts += g.n; this.log.push({ type: 'walkout', n: g.n });
        }
      }
    }
    for (const tb of this.tables) {
      if (tb.arriveLeft > 0) { tb.arriveLeft -= dt; continue; } // 席まで歩いている
      if (tb.phase === 'think') {
        tb.timer -= dt;
        if (tb.timer <= 0) {
          if (this.flow && tb.inuse > 0) this.placeOrder(tb, 'cupWater', tb.size); // もう1品(飲み物。1人1杯)
          else tb.phase = 'salad';
        }
      }
      if (tb.phase === 'salad' && this.bar >= tb.size) { // サラダを取って、注文する
        this.bar -= tb.size; tb.inuse = tb.size;
        this.placeOrder(tb, this.rng() < (this.flow ? 0.8 : 0.7) ? 'meal' : 'cupWater', this.flow ? tb.size : 1);
      } else if (tb.phase === 'eat') {
        const meal = tb.eatKind === 'meal';
        if (meal && !tb.cold) { tb.heatLeft -= dt; if (tb.heatLeft <= 0) { tb.cold = true; tb.coldWait = 0; } }
        if (meal && tb.cold) {
          tb.coldWait += dt;
          if (tb.coldWait > this.T.coldPatience) { // 待ちきれず、冷めたまま食べ始める
            if (!tb.penalized) { tb.penalized = true; this.colds++; }
            tb.cold = false; tb.heatLeft = Infinity;
          }
        } else tb.timer -= dt;
        if (tb.timer <= 0) {
          if (meal) tb.dirty.p += tb.eatQty || 1; else tb.dirty.c += tb.eatQty || 1;
          tb.eatKind = null; tb.cold = false;
          if (this.flow) {
            tb.ordersLeft--;
            if (tb.ordersLeft > 0) { tb.phase = 'think'; tb.timer = rnd(this.rng, this.T.reorder); } // もう1品
            else { // 帰る。サラダ皿は、テーブルに残る
              this.log.push({ type: 'leave', table: tb.id, n: tb.size });
              tb.dirty.s += tb.inuse; tb.inuse = 0; tb.phase = 'empty'; tb.size = 0;
              this.visits++;
            }
          } else {
            tb.dirty.s += tb.inuse; tb.inuse = 0;
            tb.phase = 'think'; tb.timer = rnd(this.rng, this.T.think);
          }
        }
      } else if (tb.phase === 'swap' && !this.flow) { // (来店の流れでは、ウェイターが下げたら、交換を待ってもらえる)
        tb.coldWait += dt;
        if (tb.coldWait > this.T.coldPatience && !tb.penalized) { tb.penalized = true; this.colds++; }
      }
    }
    for (const ch of this.chefs) {
      if (!ch.order) {
        const i = this.queue.findIndex((o) => o.kind !== 'meal' || (this.stock > 0 && this.cookClean > 0)); // 鉄板か調理器具がなければ、料理は作れない
        if (i >= 0) {
          const o = this.queue.splice(i, 1)[0];
          if (o.kind === 'meal') { this.stock--; this.cookClean--; }
          o.state = 'cooking'; ch.order = o; ch.left = rnd(this.rng, o.kind === 'meal' ? this.T.cookMeal : this.T.cookDrink);
        }
      } else if (ch.left > 0) ch.left -= dt;
      if (ch.order && ch.left <= 0) { // カウンターが空いたら、出す
        const free = this.counter.indexOf(null);
        if (free >= 0) {
          ch.order.state = 'ready'; ch.order.readyAt = this.t; this.counter[free] = ch.order;
          if (ch.order.kind === 'meal') this.cookDirty++;
          ch.order = null;
        }
      }
    }
    // ペレットの交換(鉄板をキッチンで受け取ってから、少しして、カウンターに戻る)
    for (const s of this.swaps) s.left -= dt;
    while (this.swaps.length && this.swaps[0].left <= 0) {
      const free = this.counter.indexOf(null); if (free < 0) break;
      const s = this.swaps.shift();
      this.counter[free] = { id: this.nextId++, table: s.table, kind: 'meal', swap: true, state: 'ready', at: this.t, readyAt: this.t };
    }
    // 洗い場: 鉄板 → 調理器具 → サラダ皿 の順に、1つずつ洗う
    const w = this.wash;
    if (!w.cur) {
      if (w.queue > 0 && w.clean < CLEAN_MAX) w.cur = 'p';
      else if (w.qK > 0 && w.cleanK < COOK_CLEAN_MAX) w.cur = 'k';
      else if (w.qS > 0 && w.cleanS < SALAD_CLEAN_MAX) w.cur = 's';
      if (w.cur) w.left = this.T.wash[w.cur];
    }
    if (w.cur) {
      w.left -= dt;
      if (w.left <= 0) {
        if (w.cur === 'p') { w.queue--; w.clean++; } else if (w.cur === 'k') { w.qK--; w.cleanK++; } else { w.qS--; w.cleanS++; }
        w.cur = null; w.left = 0;
      }
    }
  }

  // ---- ウェイターの動作 ----
  takeReady(max) {
    const ready = this.counter.map((o, i) => [o, i]).filter(([o]) => o).sort((a, b) => a[0].readyAt - b[0].readyAt).slice(0, Math.max(0, max));
    return ready.map(([o, i]) => { this.counter[i] = null; o.state = 'carried'; return o; });
  }
  putBack(o) { const i = this.counter.indexOf(null); if (i >= 0) { o.state = 'ready'; this.counter[i] = o; } }
  serve(tid) {
    const tb = this.byId(tid);
    if (tb.phase === 'swap') { // 交換した鉄板を戻す。全部戻ったら、また食べる
      tb.back = (tb.back || 0) + 1;
      if (tb.back >= (tb.eatQty || 1)) { tb.phase = 'eat'; tb.cold = false; tb.heatLeft = rnd(this.rng, this.T.heat); tb.back = 0; tb.swapN = 0; }
      return;
    }
    const list = this.ordersOf(tb);
    const o = list.find((x) => x.state === 'carried') || list.find((x) => x.state !== 'served'); if (!o) return;
    o.state = 'served';
    if (!list.every((x) => x.state === 'served')) return; // まだ全部そろっていない
    tb.eatKind = o.kind; tb.eatQty = list.length; tb.order = null; tb.orders = null; tb.phase = 'eat'; tb.timer = rnd(this.rng, this.T.eat);
    if (tb.eatKind === 'meal') { tb.cold = false; tb.heatLeft = rnd(this.rng, this.T.heat); tb.coldWait = 0; tb.penalized = false; }
  }
  takeDirty(tid, p, c, s = 0) {
    const tb = this.byId(tid);
    tb.dirty.p = Math.max(0, tb.dirty.p - p); tb.dirty.c = Math.max(0, tb.dirty.c - c); tb.dirty.s = Math.max(0, tb.dirty.s - s);
  }
  takeCold(tid) { // 冷めた鉄板を、テーブルから1枚下げる
    const tb = this.byId(tid);
    if (tb.phase === 'eat' && tb.cold) { tb.phase = 'swap'; tb.swapN = 0; tb.back = 0; }
    if (tb.phase !== 'swap' || tb.swapN >= (tb.eatQty || 1)) return false;
    tb.swapN++; return true;
  }
  untakeCold(tid) { const tb = this.byId(tid); if (tb.phase !== 'swap') return; tb.swapN--; if (tb.swapN <= 0 && !tb.back) { tb.phase = 'eat'; tb.swapN = 0; } }
  dropCold(tid) { this.swaps.push({ table: tid, left: rnd(this.rng, this.T.swap) }); } // キッチンで受け取る
  dropDirty(p) { this.wash.queue += p; }  // コップは洗い場で片づける(キッチンには戻さない)
  dropDirtyS(n) { this.wash.qS += n; }
  dropCook(n) { this.wash.qK += n; }
  takeClean(n) { const m = Math.min(n, this.wash.clean); this.wash.clean -= m; return m; }
  takeCleanK(n) { const m = Math.min(n, this.wash.cleanK); this.wash.cleanK -= m; return m; }
  takeCleanS(n) { const m = Math.min(n, this.wash.cleanS); this.wash.cleanS -= m; return m; }
  takeDirtyCook(n) { const m = Math.min(n, this.cookDirty); this.cookDirty -= m; return m; }
  restock(n) { this.stock += n; }
  restockCook(n) { this.cookClean += n; }
  refillBar(n) { this.bar += n; }
}
