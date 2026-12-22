import * as THREE from './lib/three.module.js';
import { X0, DANGER_MIN, DEAD, DANGER_SEC, WEIGHT_RAMP, itemMass, ease, loadAngle, tilt, mag, Judge } from './logic.js';
import { ROOM, NODES, TABLES, STOPS, ZONES, FLOOR_Y, SALAD, routeBetween, orderStops, placeOf, Walker, yawOf } from './stage.js';
import { RestaurantView } from './stage3d.js';
import { Restaurant } from './restaurant.js';
import { Business, STAGES, PHASE_LABEL, fmtClock, fmtLeft } from './business.js';
import { makeItemMesh } from './props.js';
import { Bgm } from './bgm.js';
import { TrayController, SimTray, applyAxis, applyZero, calibStats, peakTilt, CALIB_SEC, CALIB_TRIES } from './tray.js';

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;

// ---------- 音(外部ファイルは使わず、その場で作る) ----------
let actx = null;
function initAudio() { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); }
let sfxLevel = 0.8; // 効果音の音量(設定)
function tone(freq, dur, type = 'triangle', vol = 0.2, delay = 0) {
  if (!actx || sfxLevel <= 0) return;
  vol *= sfxLevel;
  const t = actx.currentTime + delay;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol, hp, delay = 0) {
  if (!actx || sfxLevel <= 0) return;
  vol *= sfxLevel;
  const t = actx.currentTime + delay;
  const buf = actx.createBuffer(1, Math.max(1, Math.floor(actx.sampleRate * dur)), actx.sampleRate);
  const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = actx.createBufferSource(); s.buffer = buf;
  const f = actx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
  const g = actx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(actx.destination); s.start(t);
}
const playPlace = () => { tone(1150, 0.05, 'triangle', 0.25); tone(620, 0.06, 'square', 0.06); noise(0.03, 0.12, 3000); };
const playBreak = () => { noise(0.4, 0.45, 2200); [2600, 3300, 1900, 2900].forEach((f, i) => tone(f, 0.18, 'sine', 0.12, i * 0.05)); };
const playServe = () => { tone(660, 0.12, 'sine', 0.15); tone(880, 0.18, 'sine', 0.15, 0.1); };

// ---------- 3D の準備 ----------
const canvas = $('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf2ead8);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
const rig = new THREE.Group(); scene.add(rig);        // ウェイター(お盆とカメラ)。店内を歩く
camera.position.set(0, 3.6, 3.9); camera.lookAt(0, 0, -0.8); rig.add(camera);
scene.add(new THREE.AmbientLight(0xffffff, 1.0));
const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(2.5, 5, 3); scene.add(sun);
const view = new RestaurantView(scene);

const tray = new THREE.Group(); rig.add(tray);
const TRAY_TOP = 0.03;
tray.add(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.06, 64), new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.7 })));
const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.03, 12, 64), new THREE.MeshStandardMaterial({ color: 0x6f4520 }));
rim.rotation.x = Math.PI / 2; rim.position.y = 0.04; tray.add(rim);
const hand = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.3, 24), new THREE.MeshStandardMaterial({ color: 0xe0b48f }));
hand.position.y = -0.18; tray.add(hand);

function resize() {
  const r = $('stage').getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / r.height; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize); resize();

// ---------- 物の見た目 ----------
const makeMesh = makeItemMesh;
const RADIUS = { meal: 0.23, plates: 0.23, salad: 0.17, cook: 0.2, cupEmpty: 0.115, cupWater: 0.115 };
const markerR = (kind) => RADIUS[kind] ?? 0.115;
const markerGeos = {};
const markerGeo = (kind) => (markerGeos[kind] ||= new THREE.CircleGeometry(markerR(kind), 32));

// ---------- ゲームの状態 ----------
const state = {
  phase: 'ready', // ready, play, falling, over
  t: 0, served: 0, bussed: 0, items: [], judge: new Judge(), rStat: { n: 0, sum: 0, max: 0, over13: 0, over20: 0 },
  P: { x: 0, z: 0 }, overAt: 0, gameId: 0,
};
const MARKER_SEC = 1.2, FALL_SEC = 0.8, LEAVE_SEC = 1.0;
const FALL_HEIGHT = 1.6;

// 置く場所: 停止点ごとに「寄せる向き」(run.biasA)を決め、その向きの、端に近いところに置く。
// 物が同じ側にたまるので、お盆を大きく傾けて支える必要がある。空きがなければ、向きを広げ、最後はどこでも
// ただし、載せ終わったときの荷重の傾きが、ステージの上限(rcap)を超える場所は避ける(支えきれなくなるため)。
function randomPos(kind, mass) {
  const rmax = 0.93 - markerR(kind); // お盆からはみ出さない範囲で、端まで使う
  const free = (x, z) => state.items.every((o) => o.onto || Math.hypot(o.x - x, o.z - z) > markerR(o.kind) + markerR(kind) + 0.06);
  // いま載っている物と、これから載る物(しるし・落下中)を、全部の重さで数えた傾き
  const now = loadAngle(state.items.filter((o) => o.state !== 'leaving' && o.state !== 'gone').map((o) => ({ w: o.onto ? o.mass : o.mass, x: o.x, z: o.z })));
  const cap = biz.s.rcap ?? 32;
  const ok = (x, z) => Math.hypot(now.x + X0 * mass * x, now.z + X0 * mass * z) <= cap;
  for (const [base, spread, rmin] of [[run.biasA, 0.8, 0.6], [run.biasA, 1.5, 0.5], [Math.atan2(-now.z, -now.x), 1.2, 0.3], [0, Math.PI, 0.2]]) {
    for (let k = 0; k < 120; k++) {
      const a = base + (Math.random() * 2 - 1) * spread;
      const r = rmax - Math.random() ** 2 * (rmax - rmin); // 端に寄せる
      const x = r * Math.cos(a), z = r * Math.sin(a);
      if (free(x, z) && ok(x, z)) return { x, z };
    }
  }
  let best = null, bestR = Infinity; // どうしても上限に収まらないときは、空いているところのうち、傾きがいちばん小さくなる場所
  for (let k = 0; k < 300; k++) {
    const a = Math.random() * Math.PI * 2, r = 0.2 + Math.random() * (rmax - 0.2), x = r * Math.cos(a), z = r * Math.sin(a);
    if (!free(x, z)) continue;
    const m = Math.hypot(now.x + X0 * mass * x, now.z + X0 * mass * z);
    if (m < bestR) { bestR = m; best = { x, z }; }
  }
  return best;
}
const massK = () => biz.s.mass ?? 1; // ステージの重さの倍率
// 汚れた鉄板・サラダ皿は、お盆にある同じ物の山に重ねていく(重さが1か所にたまる)
const STACK_LIMIT = { plates: 6, salad: 10 };
const stackH = (it) => (it.kind === 'plates' ? 0.06 : it.kind === 'salad' ? 0.03 : 0) * it.n;
function stackTarget(spec) {
  if (!spec.dirty || !STACK_LIMIT[spec.kind]) return null;
  return state.items.find((o) => !o.onto && o.kind === spec.kind && o.dirty && ['marker', 'falling', 'landed'].includes(o.state)
    && o.n + (o.pend || 0) + spec.n <= STACK_LIMIT[spec.kind]) || null;
}
// opt.markSec: しるしを出しておく時間(突発イベントは短い)、opt.color: しるしの色
function spawnItem(spec, opt = {}) {
  const item = { ...spec };
  const onto = stackTarget(item);
  const pos = onto ? { x: onto.x, z: onto.z } : randomPos(item.kind, itemMass(item) * massK()); if (!pos) return false;
  if (onto) { item.onto = onto; onto.pend = (onto.pend || 0) + item.n; }
  Object.assign(item, pos, { state: 'marker', t0: state.t, mass: itemMass(item) * massK(), w: 0, w0: 0, markSec: opt.markSec ?? MARKER_SEC });
  item.mesh = makeMesh(item); item.mesh.visible = false; tray.add(item.mesh);
  item.mark = new THREE.Mesh(onto ? new THREE.RingGeometry(markerR(item.kind) * 0.75, markerR(item.kind) * 1.05, 32) : markerGeo(item.kind),
    new THREE.MeshBasicMaterial({ color: opt.color ?? 0xe0301e, transparent: true }));
  item.mark.rotation.x = -Math.PI / 2; item.mark.position.set(pos.x, TRAY_TOP + 0.005 + (onto ? stackH(onto) + 0.01 : 0), pos.z); tray.add(item.mark);
  state.items.push(item);
  return true;
}
// 重ねる物が落ちきった: 山の枚数と重さを増やす(重さは WEIGHT_RAMP かけて加わる)
function mergeInto(it) {
  const o = it.onto;
  it.state = 'gone'; it.mesh.parent && it.mesh.parent.remove(it.mesh);
  o.pend = Math.max(0, (o.pend || 0) - it.n);
  o.n += it.n; o.mass = itemMass(o) * massK(); o.w0 = o.w; o.addT = state.t;
  const m = makeMesh(o); m.position.copy(o.mesh.position); tray.remove(o.mesh); o.mesh = m; tray.add(m);
}

// ---------- ステージの進行 ----------
// 店の中(Restaurant)で、客がサラダを取って注文し、シェフが(調理器具を使って)作り、カウンターに出来上がる。
// ウェイターは、キッチン(K)・ホール(H)・洗い場(J)を、好きな順に回る。次の行き先は、k / h / j で選ぶ
// (選ばなければ、AUTO_SEC 秒で、運ぶ物の多いところが自動で選ばれる)。
//   キッチン: 洗った鉄板・調理器具と、冷めた鉄板を置く → 出来上がった料理と、汚れた調理器具を載せる
//   ホール  : テーブルで料理を渡し、汚れた鉄板・コップ・サラダ皿と、冷めた鉄板を載せる。サラダバーに、洗ったサラダ皿を置く
//   洗い場  : 汚れた鉄板・サラダ皿・調理器具を下ろす → 洗い終わった物を載せる
const LOAD_MAX = 10;     // 1回に載せる料理の数
const MAX_ITEMS = 10;    // お盆に載せる物の上限
const CLEAN_TAKE = 10;   // 洗い場から持っていく鉄板の枚数の上限
const COOK_TAKE = 6;     // 調理器具を1回に運ぶ数の上限
const COOK_STACK = 3;    // 調理器具は、入れ子にして3つまで重ねられる
const MAX_STACK = 5;     // 鉄板・サラダ皿を重ねる枚数の上限
const ITEM_GAP = 0.45;   // 物が1つずつ載る間隔(秒)
const AUTO_SEC = 1.0;    // テスト用の自動決定(window.__autoChoose)で、決まるまでの時間(秒)
const AUTO_ROUTE_SEC = 0.3; // 行き先を自動で決めるとき、決まるまでの時間(秒)
// 行き先の選び方: false = 自動(既定。時間は止めない)/ true = 自分で選ぶ(K / H / J、選ぶ間は時間が止まる)
let manualRoute = false;
const START = STOPS.K;
const walker = new Walker(NODES.K, yawOf(...START.face));
// 営業(ステージ): 開店 → 営業 → 閉店。お客さんは入口から来て、片づいた席に座り、食べ終わったら帰る
let stageIdx = 0;
let biz = new Business(STAGES[stageIdx]);
const newRestaurant = () => new Restaurant(TABLES.map((t) => t.id), Math.random, { flow: true, patience: STAGES[stageIdx].patience, T: STAGES[stageIdx].rest });
const rest = newRestaurant();
const newRun = () => ({ biasA: 0, mode: 'turn', at: 'K', to: null, dest: null, legs: [], tasks: [], workT: 0, settleT: 0, step: 'drop', chooseT: 0, pref: null, loading: false, loadWait: 0, msg: '', msgT: 0 });
const run = newRun();

function runReset() {
  Object.assign(walker, { x: NODES.K[0], z: NODES.K[1], ry: yawOf(...START.face), v: 0, pts: [] });
  Object.assign(run, newRun());
  biz = new Business(STAGES[stageIdx]);
  Object.assign(rest, newRestaurant()); // 開店のとき、店は空っぽ(お客さんは、これから来る)
  view.clearGuests();
}
const trayItems = () => state.items.filter((i) => i.state !== 'leaving' && !i.onto);
const trayCount = () => trayItems().length;
const landed = () => state.items.filter((i) => i.state === 'landed');
function leave(it, after) { if (it.state !== 'landed') return; it.state = 'leaving'; it.leaveT = state.t; playServe(); if (after) after(it); }
const say = (m) => { run.msg = m; run.msgT = state.t; };
// 画面の上に、目立つ知らせを出す(突発イベント・お客さんが帰った・営業の段階)
let alertT = -1e9;
function alertMsg(m, kind = 'warn') {
  const el = $('alert'); el.textContent = m; el.className = kind; alertT = performance.now();
}
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// お盆の物が、どこへ行くものか
const toH = (i) => (i.table && !i.cold) || (i.kind === 'salad' && i.clean);
const toW = (i) => !!i.dirty;
const toK = (i) => !!i.cold || (i.clean && (i.kind === 'plates' || i.kind === 'cook'));

function beginWork(name) {
  run.biasA = Math.random() * Math.PI * 2; // この場所で置く物を寄せる向き
  Object.assign(run, { at: name, mode: 'work', step: 'drop', workT: 0, settleT: 0, tasks: [], loading: false, loadWait: 0 });
  const L = landed();
  const dropAll = (list, fn) => list.forEach((it, k) => run.tasks.push({ at: 0.3 + k * 0.35, fn: () => leave(it, fn) }));
  if (name === 'K') {
    dropAll(L.filter(toK), (it) => { if (it.cold) rest.dropCold(it.table); else if (it.kind === 'cook') rest.restockCook(it.n || 1); else rest.restock(it.n); });
  } else if (name === 'W') {
    dropAll(L.filter(toW), (it) => {
      if (it.kind === 'plates') { rest.dropDirty(it.n); state.bussed += it.n; }
      else if (it.kind === 'salad') { rest.dropDirtyS(it.n); state.bussed += it.n; }
      else if (it.kind === 'cook') rest.dropCook(it.n || 1);
      else state.bussed++;
    });
  } else if (name === 'S') {
    dropAll(L.filter((i) => i.kind === 'salad' && i.clean), (it) => rest.refillBar(it.n));
  } else {
    const tid = STOPS[name].table, tb = rest.byId(tid);
    run.tasks.push({ at: 0.3, fn: () => landed().filter((i) => i.table === tid && !i.cold).forEach((it) => leave(it, () => { rest.serve(tid); if (!it.swap) state.served++; })) });
    // 汚れた鉄板・コップ・サラダ皿と、冷めた鉄板を載せる
    run.tasks.push({ at: 1.5, fn: () => {
      let k = 0, slots = MAX_ITEMS - trayCount();
      const add = (spec, take, undo) => {
        if (slots <= 0) return; slots--;
        run.tasks.push({ at: run.workT + 0.1 + k * ITEM_GAP, fn: () => { if (take()) { if (!spawnItem(spec)) undo && undo(); } } }); k++;
      };
      if (tb.phase === 'eat' && tb.cold) add({ kind: 'meal', cold: true, table: tid }, () => rest.takeCold(tid), () => { tb.phase = 'eat'; });
      let p = tb.dirty.p, s = tb.dirty.s, c = tb.dirty.c;
      while (p > 0) { const n = Math.min(MAX_STACK, p); add({ kind: 'plates', n, dirty: true }, () => { rest.takeDirty(tid, n, 0, 0); return true; }, () => { tb.dirty.p += n; }); p -= n; }
      while (s > 0) { const n = Math.min(MAX_STACK, s); add({ kind: 'salad', n, dirty: true }, () => { rest.takeDirty(tid, 0, 0, n); return true; }, () => { tb.dirty.s += n; }); s -= n; }
      while (c > 0) { add({ kind: 'cupEmpty', dirty: true }, () => { rest.takeDirty(tid, 0, 1, 0); return true; }, () => { tb.dirty.c++; }); c--; }
    } });
  }
}

// ---- 行き先の選択 ----
// ホールを回る順番: 料理を渡すテーブル、片づけ・鉄板の交換が必要なテーブル、サラダ皿を置くサラダバー
function hallPlan(from) {
  const L = trayItems();
  const carried = [...new Set(L.filter((i) => i.table && !i.cold).map((i) => i.table))];
  const salad = L.some((i) => i.kind === 'salad' && i.clean);
  const extra = [...new Set([...rest.coldTables(), ...blockedTables(), ...rest.dirtyTables()])].filter((id) => !carried.includes(id));
  const room = Math.max(0, 7 - carried.length - (salad ? 1 : 0));
  return orderStops([...carried, ...extra.slice(0, room), ...(salad ? ['S'] : [])], from);
}
// お客さんが帰って、汚れたまま空いている席(片づけないと、次のお客さんが座れない)
const blockedTables = () => rest.tables.filter((t) => t.phase === 'empty' && rest.dirtyOf(t) > 0).map((t) => t.id);
function feasible(d) {
  const here = placeOf(run.at);
  if (d === here) return false;
  if (d !== 'H') return true;
  if (hallPlan(run.at).length > 0) return true;
  return (here === 'K' && rest.readyCount() > 0) || (here === 'W' && rest.wash.cleanS > 0);
}
function autoPick() {
  const here = placeOf(run.at), L = trayItems(), w = rest.wash;
  const n = (f) => L.filter(f).length;
  const sc = { K: 3 * n(toK), H: 3 * n(toH) + rest.dirtyTables().length + 4 * rest.coldTables().length, W: 3 * n(toW) }; // 冷めた鉄板は、早めに下げに行く
  sc.K += 0.7 * rest.readyCount();
  if (rest.lobby.length) sc.H += 2.5 * blockedTables().length; // 入口で待っているお客さんがいる: 席を片づけに行く
  sc.W += 0.3 * (w.clean + 1.5 * w.cleanK + 0.5 * w.cleanS) + 0.5 * rest.cookDirty;
  if (here === 'K') { sc.H += 2 * Math.min(rest.readyCount(), LOAD_MAX); sc.W += 1.5 * Math.min(rest.cookDirty, COOK_TAKE); sc.K = 0; }
  if (here === 'W') { sc.H += w.cleanS > 0 ? (rest.bar < 10 || rest.saladWaiting() > 0 ? 4 : 2) : 0; sc.K += (w.clean > 0 ? (rest.stock < 4 ? 3 : 1) : 0) + (w.cleanK > 0 ? (rest.cookClean < 3 ? 3 : 1) : 0); sc.W = 0; }
  delete sc[here]; if (!feasible('H')) delete sc.H;
  let best = null, bs = 0;
  for (const k of ['K', 'H', 'W']) if (sc[k] !== undefined && sc[k] > bs) { bs = sc[k]; best = k; }
  return best;
}
function chooseTick(dt) {
  run.chooseT += dt;
  let d = run.pref;
  if (d && !feasible(d)) { say(d === 'H' ? 'ホールには、運ぶ物も片づける物もありません' : 'いまいる場所です'); run.pref = null; d = null; }
  if (!d && !manualRoute && run.chooseT >= AUTO_ROUTE_SEC) d = autoPick(); // 自動: 運ぶ物の多いところへ
  if (!d && window.__autoChoose && run.chooseT >= AUTO_SEC) d = autoPick(); // テスト用(自分で選ぶときも、自動で決める)
  if (d) { run.pref = null; startLoad(d); }
}
function pickDest(d) { // k / h / j キー、またはボタン
  if (state.phase !== 'play' || !manualRoute) return;
  run.pref = d;
  if (run.mode === 'work' && run.step === 'choose' && !feasible(d)) { say(d === 'H' ? 'ホールには、運ぶ物も片づける物もありません' : 'いまいる場所です'); run.pref = null; }
}

// ---- 積み込み ----
function startLoad(dest) {
  run.biasA = Math.random() * Math.PI * 2;
  run.dest = dest; run.step = 'load'; run.loadWait = 0; run.settleT = 0;
  run.loading = run.at === 'K';
  if (run.at === 'W') loadW();
}
function scheduleSpawn(spec, undo, k) { run.tasks.push({ at: run.workT + 0.1 + k * ITEM_GAP, fn: () => { if (!spawnItem(spec)) undo(); } }); }
// キッチン: 出来上がった料理と、汚れた調理器具
function loadK(dt) {
  const ready = rest.readyCount();
  if (run.dest === 'H' && ready > 0 && ready < LOAD_MAX && rest.cookingCount() > 0 && run.loadWait < 1.0) { run.loadWait += dt; return; } // もう少しでできる料理を、少し待つ
  run.loading = false;
  let slots = MAX_ITEMS - trayCount(), k = 0;
  for (const o of rest.takeReady(Math.min(LOAD_MAX, slots))) { scheduleSpawn({ kind: o.kind, table: o.table, swap: o.swap }, () => rest.putBack(o), k++); slots--; }
  for (let left = COOK_TAKE; left > 0 && slots > 0 && rest.cookDirty > 0;) { const m = rest.takeDirtyCook(Math.min(COOK_STACK, left)); left -= m; scheduleSpawn({ kind: 'cook', n: m, dirty: true }, () => { rest.cookDirty += m; }, k++); slots--; }
}
// 洗い場: 洗ったサラダ皿(サラダバーへ)、洗った調理器具・鉄板(キッチンへ)
function loadW() {
  let slots = MAX_ITEMS - trayCount(), k = 0;
  const stacks = (avail, take, spec, back, cap) => {
    let n = Math.min(cap, avail());
    while (n > 0 && slots > 0) { const m = Math.min(MAX_STACK, n); take(m); n -= m; slots--; scheduleSpawn({ ...spec, n: m }, () => back(m), k++); }
  };
  stacks(() => rest.wash.cleanS, (m) => rest.takeCleanS(m), { kind: 'salad', clean: true }, (m) => { rest.wash.cleanS += m; }, 15);
  for (let left = COOK_TAKE; left > 0 && slots > 0 && rest.wash.cleanK > 0;) { const m = rest.takeCleanK(Math.min(COOK_STACK, left)); left -= m; slots--; scheduleSpawn({ kind: 'cook', n: m, clean: true }, () => { rest.wash.cleanK += m; }, k++); }
  stacks(() => rest.wash.clean, (m) => rest.takeClean(m), { kind: 'plates', clean: true }, (m) => { rest.wash.clean += m; }, CLEAN_TAKE);
}
// 載せ終わった(全部が落ちきって、少し経った)。重さは、歩き出してからも WEIGHT_RAMP かけて加わり続ける
const SETTLE_SEC = 0.6;
const settled = () => state.items.every((i) => i.state === 'landed' && state.t - i.addT >= SETTLE_SEC);

function goTo(stop) { run.to = stop; run.mode = 'walk'; walker.go(routeBetween(run.at, stop)); }
function depart() {
  const d = run.dest;
  if (d === 'H') {
    const plan = hallPlan(run.at);
    if (!plan.length) { run.step = 'choose'; run.chooseT = 0; run.pref = null; say('ホールには、運ぶ物も片づける物もありません'); return; }
    run.legs = plan; goTo(run.legs.shift());
  } else goTo(d);
}

function updateRun(dt) {
  if (run.mode === 'turn') {
    if (walker.turnTo(yawOf(...STOPS[run.at].face), dt)) beginWork(run.at);
  } else if (run.mode === 'work') {
    run.workT += dt;
    while (run.tasks.length && run.workT >= run.tasks[0].at) run.tasks.shift().fn();
    const idle = !run.tasks.length && settled();
    if (run.step === 'drop') {
      if (idle) { run.settleT += dt; if (run.settleT >= 0.5) { if (run.legs.length) goTo(run.legs.shift()); else { run.step = 'choose'; run.chooseT = 0; } } } else run.settleT = 0;
    } else if (run.step === 'choose') {
      chooseTick(dt);
    } else { // load
      if (run.loading && !run.tasks.length) loadK(dt);
      if (idle && !run.loading) { run.settleT += dt; if (run.settleT >= 0.6) depart(); } else run.settleT = 0;
    }
  } else if (run.mode === 'walk') {
    if (walker.update(dt)) { run.mode = 'turn'; run.at = run.to; }
  }
}

// ---------- 入力 ----------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { setP(0, 0); e.preventDefault(); return; }
  if (e.code.startsWith('Arrow')) { keys.add(e.code); e.preventDefault(); }
  if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.code === 'KeyK') pickDest('K'); else if (e.code === 'KeyH') pickDest('H'); else if (e.code === 'KeyJ') pickDest('W');
  }
});
for (const b of document.querySelectorAll('#dest button')) b.addEventListener('click', () => pickDest(b.dataset.p));
window.addEventListener('keyup', (e) => keys.delete(e.code));
const STICK_MAX = 45; // スティックを端まで倒したときの板の傾き(°)
const TRAY_MAX = 60;  // お盆(BLE)のときの上限。現実の板は、ゲーム上より大きく傾くため
// 入力: 'stick'(スティック・キーボード・ゲームパッド)/ 'tray'(お盆、BLE)
let inputMode = 'stick';
// スティック・キーボード・ゲームパッドの値。お盆のときは P に入れない(?mock=tray のときは、模擬のお盆を動かす)
const manual = { x: 0, z: 0 };
function setP(x, z) {
  manual.x = Math.max(-STICK_MAX, Math.min(STICK_MAX, x)); manual.z = Math.max(-STICK_MAX, Math.min(STICK_MAX, z));
  if (inputMode !== 'tray') { state.P.x = manual.x; state.P.z = manual.z; }
  updateKnob();
}
const stickEl = $('stick'), knobEl = $('knob');
let stickActive = false, stickVec = { x: 0, y: 0 };
function updateKnob() {
  const r = stickEl.clientWidth / 2 - 31;
  knobEl.style.transform = `translate(${(manual.x / STICK_MAX) * r}px, ${(manual.z / STICK_MAX) * r}px)`;
}
function stickFromPointer(e) {
  const rc = stickEl.getBoundingClientRect(), r = rc.width / 2 - 31;
  let dx = (e.clientX - (rc.left + rc.width / 2)) / r, dy = (e.clientY - (rc.top + rc.height / 2)) / r;
  const len = Math.hypot(dx, dy); if (len > 1) { dx /= len; dy /= len; }
  setP(dx * STICK_MAX, dy * STICK_MAX);
}
stickEl.addEventListener('pointerdown', (e) => { stickActive = true; stickEl.setPointerCapture(e.pointerId); stickFromPointer(e); });
stickEl.addEventListener('pointermove', (e) => { if (stickActive) stickFromPointer(e); });
const stickEnd = () => { if (stickActive) { stickActive = false; setP(0, 0); } };
stickEl.addEventListener('pointerup', stickEnd); stickEl.addEventListener('pointercancel', stickEnd);
let padActive = false;
function readGamepad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) {
    if (!p) continue;
    let ax = p.axes[0] || 0, ay = p.axes[1] || 0;
    if (Math.hypot(ax, ay) < 0.1) { if (padActive) { padActive = false; setP(0, 0); } continue; }
    const len = Math.hypot(ax, ay); if (len > 1) { ax /= len; ay /= len; }
    padActive = true; setP(ax * STICK_MAX, ay * STICK_MAX); return;
  }
}
// ---------- 設定(ブラウザに保存する)----------
const SET_KEY = 'waiter.settings', PROG_KEY = 'waiter.cleared';
const settings = { inputMode: 'stick', autoConnect: true, showGauge: true, showMap: true, showStick: true, showRmap: true, showDebug: false, bgmOn: true, bgmVol: 60, sfxOn: true, sfxVol: 80, manualRoute: false };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SET_KEY) || '{}')); } catch { /* 壊れていたら既定値 */ }
const saveSettings = () => { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch { /* 保存できなくても続ける */ } };
let cleared = [];
try { cleared = JSON.parse(localStorage.getItem(PROG_KEY) || '[]'); } catch { cleared = []; }
const saveCleared = () => { try { localStorage.setItem(PROG_KEY, JSON.stringify(cleared)); } catch { /* 無視 */ } };

function setManualRoute(on) { manualRoute = on; $('manualroute').checked = on; if (!on) run.pref = null; }
// 表示の切り替え(目標ゲージ、お盆の上、画面のスティック、店内マップ、数値)
function applyView() {
  $('gaugebox').classList.toggle('hidden', !settings.showGauge);
  $('mapbox').classList.toggle('hidden', !settings.showMap);
  $('rmap').classList.toggle('hidden', !settings.showRmap);
  $('debug').classList.toggle('hidden', !settings.showDebug);
  const stickOn = settings.showStick && (inputMode !== 'tray' || MOCK);
  $('stick').classList.toggle('hidden', !stickOn); $('stickval').classList.toggle('hidden', !stickOn);
  $('stickhelp').classList.toggle('hidden', inputMode === 'tray');
}
const bgm = new Bgm();
function applySound() {
  sfxLevel = settings.sfxOn ? settings.sfxVol / 100 : 0;
  bgm.setVolume(settings.bgmVol / 100);
  if (bgm.on !== settings.bgmOn) bgm.setOn(settings.bgmOn);
}
const SWITCHES = [['showgauge', 'showGauge', applyView], ['showmap', 'showMap', applyView], ['showstick', 'showStick', applyView], ['showrmap', 'showRmap', applyView],
  ['showdebug', 'showDebug', applyView], ['bgmon', 'bgmOn', applySound], ['sfxon', 'sfxOn', applySound], ['manualroute', 'manualRoute', () => setManualRoute(settings.manualRoute)]];
for (const [id, key, fn] of SWITCHES) {
  const el = $(id); el.checked = !!settings[key];
  el.addEventListener('change', () => { settings[key] = el.checked; saveSettings(); fn(); });
}
for (const [id, key] of [['bgmvol', 'bgmVol'], ['sfxvol', 'sfxVol']]) {
  const el = $(id); el.value = settings[key];
  el.addEventListener('input', () => { settings[key] = Number(el.value); saveSettings(); applySound(); });
}
$('sfxvol').addEventListener('change', () => { initAudio(); playPlace(); }); // 音量の確かめ
setManualRoute(settings.manualRoute);

function reset() {
  clearTray();
  state.rStat = { n: 0, sum: 0, max: 0, over13: 0, over20: 0 };
  state.gameId++; state.t = 0; state.served = 0; state.bussed = 0; state.judge = new Judge(); state.graceT = 0; state.phase = 'play'; runReset(); rig.position.set(NODES.K[0], 0, NODES.K[1]); rig.rotation.y = walker.ry;
  setP(0, 0);
  alertMsg(`${STAGES[stageIdx].name}: 開店しました! いらっしゃいませ`, 'info'); playServe();
}
function clearTray() {
  for (const it of state.items) { it.mesh.parent && it.mesh.parent.remove(it.mesh); it.mark && it.mark.parent && it.mark.parent.remove(it.mark); }
  state.items = []; state.slideG = null;
}

// ---------- 画面(タイトル → ステージ選択 → ゲーム → 結果)----------
const SCREENS = ['title', 'stage', 'howto', 'result'];
function showScreen(name) {
  for (const n of SCREENS) $(`screen-${n}`).classList.toggle('hidden', n !== name);
  $('hud').classList.toggle('hidden', state.phase === 'ready');
  if (name === 'stage') buildStages();
}
function selectStage(i) { stageIdx = Math.max(0, Math.min(STAGES.length - 1, i)); }
const EVENT_LABEL = (every) => (every >= 50 ? '少なめ' : every >= 35 ? 'ふつう' : '多め');
function buildStages() {
  $('stage-list').innerHTML = STAGES.map((st, i) => {
    const L = st.limits, min = Math.round((st.open + st.business + st.closing) / 60);
    return `<button class="stage-card" data-i="${i}">${cleared.includes(st.id) ? '<span class="star">クリア</span>' : ''}
      <div class="no">STAGE ${st.id}</div><h3>${st.name}</h3>
      <div class="meta">${st.clock[0]}〜${st.clock[1]}(${min}分)<br>突発イベント: ${EVENT_LABEL(st.event.every)}</div>
      <div class="lim"><span>落とす ${L.drop}回</span><span>冷め ${L.cold}回</span><span>帰宅 ${L.walkout}人</span></div></button>`;
  }).join('');
  for (const b of document.querySelectorAll('.stage-card')) b.addEventListener('click', () => startStage(Number(b.dataset.i)));
  updateStageWarn();
}
const updateStageWarn = () => $('stage-warn').classList.toggle('hidden', !(inputMode === 'tray' && trayDev.state !== 'connected'));
function startStage(i) {
  initAudio(); selectStage(i);
  if (inputMode === 'tray') {
    if (trayDev.state !== 'connected') { showScreen('stage'); return; }
    needCalib = true; // ゲームの開始のとき、ゼロ点補正をしてから始める
  }
  reset(); showScreen(null); applySound(); bgm.running = true; bgm.start(actx);
}
function toTitle() {
  bgm.running = false; bgm.stop();
  state.gameId++; clearTray(); state.phase = 'ready'; paused = false;
  showScreen('title');
}
// 結果の画面
function showResult(clear, title, msg) {
  $('result-badge').textContent = clear ? '🎉' : '💥';
  $('result-title').textContent = title;
  $('result-msg').innerHTML = msg;
  $('result-stats').innerHTML = [['提供', state.served], ['下膳', state.bussed], ['来店', `${biz.arrived} 組`], ['帰宅', `${rest.walkouts} 人`], ['落とした', `${biz.drops} 回`], ['冷めた料理', `${rest.colds} 回`]]
    .map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('');
  const next = clear && stageIdx + 1 < STAGES.length;
  $('btn-next').classList.toggle('hidden', !next);
  $('btn-retry').classList.toggle('sub', next);
  showScreen('result');
}
$('btn-start').addEventListener('click', () => { initAudio(); showScreen('stage'); });
$('btn-options').addEventListener('click', () => openSettings());
$('btn-stage-back').addEventListener('click', () => showScreen('title'));
$('btn-howto').addEventListener('click', () => showScreen('howto'));
$('btn-howto-back').addEventListener('click', () => showScreen('stage'));
$('btn-next').addEventListener('click', () => startStage(stageIdx + 1));
$('btn-retry').addEventListener('click', () => startStage(stageIdx));
$('btn-stages').addEventListener('click', () => { toTitle(); showScreen('stage'); });
$('btn-title').addEventListener('click', toTitle);
$('warn-settings').addEventListener('click', () => openSettings('input'));
$('warn-stick').addEventListener('click', () => { setInputMode('stick'); updateStageWarn(); });

// ---------- 設定の画面(歯車)。ゲーム中に開くと一時停止 ----------
let paused = false;
function selectTab(tab) {
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('hidden', t.dataset.tab !== tab);
}
for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => selectTab(b.dataset.tab));
function openSettings(tab = 'input') {
  selectTab(tab);
  const inGame = state.phase === 'play' || state.phase === 'falling';
  if (state.phase === 'play' && !paused) { paused = true; bgm.stop(); }
  $('paused').classList.toggle('hidden', !paused);
  $('btn-quit').classList.toggle('hidden', !inGame);
  $('settings').classList.remove('hidden');
}
function closeSettings() {
  $('settings').classList.add('hidden');
  if (paused) { paused = false; if (bgm.running && settings.bgmOn) bgm.start(actx); }
  updateStageWarn();
}
const settingsOpen = () => !$('settings').classList.contains('hidden');
$('gear').addEventListener('click', () => openSettings());
$('btn-close').addEventListener('click', closeSettings);
$('btn-quit').addEventListener('click', () => { closeSettings(); toTitle(); });
$('resetprog').addEventListener('click', () => { cleared = []; saveCleared(); $('resetprog').textContent = '消しました'; });
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Escape') return;
  if (settingsOpen()) closeSettings();
  else if (state.phase === 'play' || state.phase === 'falling') openSettings();
});

// ---------- 更新 ----------
function updateItems(dt) {
  for (const it of state.items) {
    const age = state.t - it.t0;
    if (it.state === 'marker') {
      it.mark.material.opacity = 0.35 + 0.65 * Math.abs(Math.sin(age * Math.PI * 3));
      if (age >= it.markSec) { it.state = 'falling'; it.t1 = state.t; it.mesh.visible = true; }
    }
    if (it.state === 'falling') {
      const k = Math.min(1, (state.t - it.t1) / FALL_SEC);
      const base = it.onto ? stackH(it.onto) : 0;
      it.mesh.position.set(it.x, TRAY_TOP + base + (1 - k * k) * FALL_HEIGHT, it.z);
      if (k >= 1) {
        it.mark.visible = false; playPlace();
        if (it.onto && it.onto.state === 'landed') { mergeInto(it); continue; }
        it.onto = null; it.state = 'landed'; it.landT = state.t; it.addT = state.t; it.w0 = 0;
      }
    }
    if (it.state === 'landed') {
      it.mesh.position.set(it.x, TRAY_TOP, it.z);
      it.w = it.w0 + (it.mass - it.w0) * ease((state.t - it.addT) / WEIGHT_RAMP);
    }
    if (it.state === 'leaving') {
      const k = (state.t - it.leaveT) / LEAVE_SEC;
      it.w = it.mass * (1 - ease(k));
      it.mesh.position.set(it.x, TRAY_TOP + ease(k) * 1.2, it.z);
      if (k >= 1) { it.state = 'gone'; it.mesh.parent.remove(it.mesh); }
    }
  }
  state.items = state.items.filter((i) => i.state !== 'gone');
}

// ゲームオーバー(皿を落とした以外: 冷めた料理・帰宅)
function endGame(reason) {
  bgm.running = false; bgm.stop();
  state.phase = 'over'; playBreak();
  const L = biz.s.limits;
  const why = reason === 'cold' ? `冷めた料理を ${L.cold} 回、お客さんに食べさせてしまいました。ペレットが冷めたら、キッチンで交換しましょう。`
    : `席が空かずに、${rest.walkouts} 人のお客さんが帰ってしまいました(${L.walkout} 人まで)。食べ終わったテーブルは、早めに片づけましょう。`;
  showResult(false, 'ゲームオーバー', `${why}<br>営業の残り ${fmtLeft(biz.left)}`);
}
// 閉店まで、ゲームオーバーにならなかった
function endClear() {
  bgm.running = false; bgm.stop();
  state.phase = 'over'; playServe(); tone(1320, 0.3, 'sine', 0.15, 0.25);
  if (!cleared.includes(biz.s.id)) { cleared.push(biz.s.id); saveCleared(); }
  showResult(true, `${biz.s.name} クリア!`, `${fmtClock(biz.clock())} に閉店しました。お疲れさまでした。`);
}

// 落とした物の後始末: 料理は作り直し、割れた・汚れた物は洗い場へ(店の数は変わらない)
function loseItem(it) {
  if (it.kind === 'meal' && it.table) { if (it.cold || it.swap) rest.dropCold(it.table); else { rest.dropDirty(1); rest.requeue(it.table); } }
  else if (it.kind === 'cupWater' && it.table) rest.requeue(it.table);
  else if (it.kind === 'plates') rest.dropDirty(it.n);
  else if (it.kind === 'salad') rest.dropDirtyS(it.n);
  else if (it.kind === 'cook') rest.dropCook(it.n || 1);
}

// お盆の物が落ちる。規定の回数に達したらゲームオーバー、そうでなければ、お盆を空にして続ける
function startFalling(G) {
  biz.drop();
  const final = biz.overReason(rest) === 'drop';
  if (final) { bgm.running = false; bgm.stop(); }
  state.phase = 'falling'; state.overAt = state.t; state.broke = false;
  const gid = state.gameId;
  for (const it of state.items) {
    if (it.mark) it.mark.visible = false;
    if (it.state !== 'leaving') loseItem(it);
    if (it.state === 'marker' || it.state === 'falling' || it.state === 'gone' || it.state === 'leaving') { it.mesh.visible = false; it.slide = null; continue; }
    // お盆の面(お盆の座標)の上を、傾きに沿って滑る。縁を越えたら、そのまま落ちる
    it.slide = { vx: 0, vz: 0, free: false };
    it.spin = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(3);
  }
  state.slideG = { x: G.x, z: G.z };
  const how = state.judge.over === 'instant' ? 'お盆が大きく傾いて' : '危険な傾きが2秒続いて';
  setTimeout(() => { if (gid === state.gameId && !state.broke) { state.broke = true; playBreak(); } }, 1500);
  setTimeout(() => {
    if (gid !== state.gameId) return;
    if (final) {
      state.phase = 'over';
      showResult(false, 'ゲームオーバー', `${how}、お皿を落としました(${biz.drops} 回目。${biz.s.limits.drop} 回でゲームオーバー)。<br>営業の残り ${fmtLeft(biz.left)}`);
      return;
    }
    // 続ける: 落ちた物を片づけ、少しの間(立て直し)は傾きで落ちない
    for (const it of state.items) { it.mesh.parent && it.mesh.parent.remove(it.mesh); it.mark && it.mark.parent && it.mark.parent.remove(it.mark); }
    state.items = []; state.judge = new Judge(); state.slideG = null; state.graceT = GRACE_SEC; state.phase = 'play';
    alertMsg(`${how}、お皿を落としました(${biz.drops}/${biz.s.limits.drop})。料理は作り直しです`, 'bad');
  }, final ? 2600 : 2000);
}
const GRACE_SEC = 1.5; // 落としたあと、傾きで落ちない時間(秒)

// ---- 突発イベント ----
// ホールにいる(テーブルにいる、ホールを歩いている)ときだけ起きる
const inHall = () => placeOf(run.mode === 'walk' ? run.to : run.at) === 'H';
function tryEvent(type) {
  if (!inHall()) return false;
  if (type === 'put') { // お客さんが、空いた食器を勝手にお盆に載せてくる(汚れ物。洗い場へ)
    if (trayCount() >= MAX_ITEMS) return false;
    const occ = rest.occupied(); if (!occ.length) return false;
    const src = rest.tables.filter((t) => t.dirty.s > 0);
    let spec, undo = () => {}, who;
    if (src.length && Math.random() < 0.6) {
      const tb = pick(src), n = Math.min(2, tb.dirty.s); who = tb.id;
      rest.takeDirty(tb.id, 0, 0, n); undo = () => { tb.dirty.s += n; };
      spec = { kind: 'salad', n, dirty: true };
    } else { who = pick(occ).id; spec = { kind: 'cupEmpty', dirty: true }; }
    if (!spawnItem({ ...spec, stray: true }, { markSec: 0.5, color: 0x8a3cc8 })) { undo(); return false; }
    alertMsg(`T${who} のお客さんが、空いた${spec.kind === 'salad' ? 'サラダ皿' : 'コップ'}を勝手にお盆に載せてきた!`);
    return true;
  }
  // お客さんが、お盆から料理・飲み物を勝手に取っていく(ほかのテーブルの物なら、作り直し)
  const cand = landed().filter((i) => i.table && !i.cold && !i.swap);
  const takers = rest.tables.filter((t) => t.phase === 'wait' || t.phase === 'eat');
  if (!cand.length || !takers.length) return false;
  const it = pick(cand), tb = pick(takers), what = it.kind === 'meal' ? '料理' : '飲み物';
  if (tb.id === it.table) {
    leave(it, () => { rest.serve(tb.id); state.served++; });
    alertMsg(`T${tb.id} のお客さんが、待ちきれずに自分の${what}をお盆から取っていった!`);
  } else {
    leave(it, () => { if (it.kind === 'meal') tb.dirty.p++; else tb.dirty.c++; rest.requeue(it.table); });
    alertMsg(`T${tb.id} のお客さんが、T${it.table} の${what}を勝手に取っていった!(作り直し)`);
  }
  return true;
}

function updateFalling(dt) {
  const G = state.slideG; if (!G) return; // 冷めた料理で終わったときは、落とす物がない
  const ax = 9.8 * 1.6 * Math.sin(G.x * DEG), az = 9.8 * 1.6 * Math.sin(G.z * DEG);
  for (const it of state.items) {
    const s = it.slide; if (!s) continue;
    if (!s.free) {
      s.vx += ax * dt; s.vz += az * dt;
      it.x += s.vx * dt; it.z += s.vz * dt;
      it.mesh.position.set(it.x, TRAY_TOP, it.z); // お盆の面に沿う(お盆の子のまま)
      const out = Math.hypot(it.x, it.z) > 1.0 + 0.1;
      if (out) {
        // 縁を越えた: 世界の座標に移して、滑っていた速さのまま落ちる
        const v = new THREE.Vector3(s.vx, 0, s.vz).applyQuaternion(tray.getWorldQuaternion(new THREE.Quaternion()));
        scene.attach(it.mesh);
        s.free = true; s.v = v;
      }
    } else {
      s.v.y -= 9.8 * 2 * dt;
      it.mesh.position.addScaledVector(s.v, dt);
      it.mesh.rotation.x += it.spin.x * dt; it.mesh.rotation.z += it.spin.z * dt;
      if (it.mesh.position.y <= FLOOR_Y + 0.02) {
        it.mesh.position.y = FLOOR_Y + 0.02; s.v.set(0, 0, 0); it.spin.set(0, 0, 0);
        if (!state.broke) { state.broke = true; playBreak(); }
      }
    }
  }
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000) * (window.__timeScale || 1); last = now;
  const { R, G } = step(dt);
  rig.position.set(walker.x, 0, walker.z); rig.rotation.y = walker.ry;
  view.sync(rest, state.t, dt);

  // お盆の傾き(右が下がる = 左右の傾きが正、手前が下がる = 前後の傾きが正)
  const vx = Math.max(-70, Math.min(70, G.x)), vz = Math.max(-70, Math.min(70, G.z));
  if (state.phase !== 'falling' && state.phase !== 'over') tray.rotation.set(vz * DEG, 0, -vx * DEG);

  // 落下中の物
  if (state.phase === 'falling' || state.phase === 'over') updateFalling(dt);

  renderer.render(scene, camera);
  drawHud(R, G);
  drawTray(now);
  last = now;
  requestAnimationFrame(frame);
}

// ゲームの1歩(画面の描画は含まない)。テスト用の __sim からも呼ぶ
function step(dt) {
  // キーボード
  const sp = 40 * dt;
  if (state.phase === 'play' && !paused) {
    readGamepad();
    if (keys.has('ArrowRight')) setP(manual.x + sp, manual.z);
    if (keys.has('ArrowLeft')) setP(manual.x - sp, manual.z);
    if (keys.has('ArrowDown')) setP(manual.x, manual.z + sp);
    if (keys.has('ArrowUp')) setP(manual.x, manual.z - sp);
  }

  let G = { x: 0, z: 0 }, R = { x: 0, z: 0 };
  // お盆: 接続が切れた・ゼロ点補正の間は、ゲームの時間を止める(行き先を選ぶ間と同じ)
  if (inputMode === 'tray' && state.phase === 'play' && !paused && needCalib && !calib.active && trayDev.state === 'connected') calibrate();
  const trayHold = inputMode === 'tray' && state.phase === 'play' && (calib.active || needCalib || trayDev.state !== 'connected');
  const frozen = state.phase === 'play' && (paused || trayHold || (manualRoute && run.mode === 'work' && run.step === 'choose'));
  if (state.phase === 'ready') walker.ry += dt * 0.12; // タイトル: ゆっくり店内を見回す
  if (state.phase === 'play') {
    if (frozen) { if (!trayHold && !paused) chooseTick(dt); } // 行き先を選ぶ間・一時停止の間は、ゲームの時間を止める
    else {
      state.t += dt;
      for (const p of biz.update(dt, rest)) {
        if (p === 'business') alertMsg('営業中: お客さんが増えてきました', 'info');
        else if (p === 'closing') alertMsg('ラストオーダー! もう新しいお客さんは来ません', 'info');
      }
      rest.update(dt); updateRun(dt); updateItems(dt);
      const ev = biz.dueEvent(); if (ev && tryEvent(ev)) biz.fired();
      const evs = rest.log.splice(0); view.guests(evs, rest);
      for (const e of evs) if (e.type === 'walkout') alertMsg(`席が空かず、${e.n} 人のお客さんが帰ってしまいました(帰宅 ${rest.walkouts}/${biz.s.limits.walkout} 人)`, 'bad');
    }
  }
  R = loadAngle(state.items.filter((i) => i.state === 'landed' || i.state === 'leaving'));
  if (window.__autoBalance && state.phase === 'play') setP(R.x, R.z); // テスト用: 荷重を自動で打ち消す
  const trayPk = inputMode === 'tray' ? updateTrayP() : null;
  G = tilt(R, state.P);
  if (state.phase === 'play') {
    // お盆のときは、30ms の間の最小・最大から、一瞬の傾きも判定に使う
    if (!frozen && state.graceT > 0) state.graceT -= dt; // 落としたあとの立て直し
    const over = frozen || state.graceT > 0 ? false : state.judge.step(G, dt, trayPk ? peakTilt(R, trayPk) : undefined);
    const why = biz.overReason(rest);
    if (over) startFalling(G);
    else if (why === 'cold' || why === 'walkout') endGame(why);
    else if (biz.phase === 'closed') endClear();
    if (!frozen) { // 難しさの目安: 荷重による傾き |R| の記録
      const m = mag(R), st = state.rStat;
      st.n++; st.sum += m; if (m > st.max) st.max = m; if (m >= DANGER_MIN) st.over13 += dt; if (m >= DEAD) st.over20 += dt;
    }
  }
  return { R, G };
}

// テスト用: 画面を描かずに、ゲームを sec 秒ぶん進める(自動プレイの調整用)。
// 例: __game.startStage(0); window.__autoBalance = true; __sim(400)
window.__sim = (sec, dt = 1 / 30) => {
  const n = Math.round(sec / dt);
  for (let i = 0; i < n && state.phase === 'play'; i++) step(dt);
  view.sync(rest, state.t, dt);
  const st = state.rStat;
  return { t: +biz.t.toFixed(1), phase: state.phase, biz: biz.phase, served: state.served, bussed: state.bussed, arrived: biz.arrived, visits: rest.visits,
    walkouts: rest.walkouts, colds: rest.colds, drops: biz.drops, avgR: +(st.sum / Math.max(1, st.n)).toFixed(1), maxR: +st.max.toFixed(1), over13s: +st.over13.toFixed(1), over20s: +st.over20.toFixed(1),
    result: state.phase === 'over' ? $('result-title').textContent : '' };
};

// ---------- 画面の表示(2D) ----------
function drawHud(R, G) {
  const m = mag(G);
  const L = biz.s.limits;
  const tm = `${fmtClock(biz.clock())} ${PHASE_LABEL[biz.phase]}・残り ${fmtLeft(biz.left)}`;
  if ($('time').textContent !== tm) $('time').textContent = tm;
  $('time').classList.toggle('last', biz.left <= 30);
  const cnt = (n, lim, u = '') => `<b class="${n >= lim - 1 ? 'near' : ''}">${n}/${lim}${u}</b>`;
  const sv = `落とした ${cnt(biz.drops, L.drop)} ・ 冷め ${cnt(rest.colds, L.cold)} ・ 帰宅 ${cnt(rest.walkouts, L.walkout, '人')}<br><small>提供 ${state.served} ・ 下膳 ${state.bussed} ・ 待ち ${rest.lobby.length} 組</small>`;
  if ($('served').innerHTML !== sv) $('served').innerHTML = sv;
  $('alert').classList.toggle('hidden', performance.now() - alertT > 3500);
  drawDest();
  $('pxv').textContent = `${state.P.x.toFixed(1)}°`; $('pzv').textContent = `${state.P.z.toFixed(1)}°`;
  const fill2 = $('barfill2');
  fill2.style.width = `${Math.min(100, (m / DEAD) * 100)}%`;
  fill2.style.background = m >= DEAD ? 'var(--ng)' : m >= DANGER_MIN ? 'var(--warn)' : 'var(--ok)';
  $('gtext').textContent = `傾き ${m.toFixed(1)}°`;
  $('dtext').textContent = state.judge.dangerT > 0 ? `危険! ${(DANGER_SEC - state.judge.dangerT).toFixed(1)} 秒` : '';
  $('hudbar').classList.toggle('danger', state.judge.dangerT > 0);
  if (settings.showDebug) $('debug').innerHTML =
    `傾き |G| = ${m.toFixed(1)}° (左右 ${G.x.toFixed(1)}° / 前後 ${G.z.toFixed(1)}°)<br>` +
    `危険域の時間 ${state.judge.dangerT.toFixed(1)} / ${DANGER_SEC} 秒<br>` +
    `荷重による傾き R = (${R.x.toFixed(1)}°, ${R.z.toFixed(1)}°)`;

  // 目標ゲージ: 赤 = R(合わせる位置)、青 = P(いまの板)。輪は R を中心にした 13° と 20°
  if (settings.showGauge) drawGauge(R);
  if (settings.showMap) drawTrayMap();
  if (settings.showRmap) drawRestaurantMap();
}
function drawGauge(R) {
  const lv = $('level').getContext('2d'), c = 240;
  const s = 480 / 72; // キャンバスは 480px。±36° を表示
  lv.clearRect(0, 0, 480, 480);
  lv.strokeStyle = '#ddd'; lv.lineWidth = 1; lv.beginPath(); lv.moveTo(c, 0); lv.lineTo(c, 480); lv.moveTo(0, c); lv.lineTo(480, c); lv.stroke();
  const rx = c + R.x * s, rz = c + R.z * s;
  [[DEAD, '#c2352b'], [DANGER_MIN, '#e29a1b']].forEach(([deg, col]) => { lv.strokeStyle = col; lv.lineWidth = 3; lv.beginPath(); lv.arc(rx, rz, deg * s, 0, Math.PI * 2); lv.stroke(); });
  lv.fillStyle = '#d33'; lv.beginPath(); lv.arc(rx, rz, 9, 0, Math.PI * 2); lv.fill();
  lv.fillStyle = '#26c'; lv.beginPath(); lv.arc(c + state.P.x * s, c + state.P.z * s, 9, 0, Math.PI * 2); lv.fill();
  lv.fillStyle = '#888'; lv.font = '32px sans-serif'; lv.fillText('右', 440, c - 10); lv.fillText('左', 6, c - 10); lv.fillText('奥', c + 10, 34); lv.fillText('手前', c + 10, 470);

  // 上から見た図: 何がどこに置かれるか
}
function drawTrayMap() {
  const mp = $('map').getContext('2d'), k = 210, c = 240;
  mp.clearRect(0, 0, 480, 480);
  mp.fillStyle = '#e9d3b0'; mp.beginPath(); mp.arc(c, c, k, 0, Math.PI * 2); mp.fill();
  mp.strokeStyle = '#8a5a2b'; mp.lineWidth = 4; mp.stroke();
  mp.fillStyle = '#888'; mp.font = '32px sans-serif'; mp.fillText('奥', c - 16, 34); mp.fillText('手前', c - 32, 470); mp.fillText('左', 6, c + 10); mp.fillText('右', 440, c + 10);
  mp.fillStyle = '#e0b48f'; mp.beginPath(); mp.arc(c, c, 16, 0, Math.PI * 2); mp.fill();
  for (const it of state.items) {
    const x = c + it.x * k, y = c + it.z * k;
    if (it.state === 'marker') {
      mp.fillStyle = `rgba(224,48,30,${0.3 + 0.7 * Math.abs(Math.sin((state.t - it.t0) * Math.PI * 3))})`;
      mp.beginPath(); mp.arc(x, y, markerR(it.kind) * k, 0, Math.PI * 2); mp.fill(); continue;
    }
    if (it.kind === 'meal') {
      mp.fillStyle = '#2a2a2e'; mp.strokeStyle = it.cold ? '#3fc4e8' : '#a5541f'; mp.lineWidth = 5; mp.beginPath(); mp.ellipse(x, y, 40, 30, 0, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#7b3b1e'; mp.beginPath(); mp.ellipse(x - 8, y, 18, 13, 0, 0, Math.PI * 2); mp.fill();
      mp.fillStyle = it.cold ? '#5a5755' : '#ff6a1a'; mp.beginPath(); mp.arc(x + 20, y - 6, 8, 0, Math.PI * 2); mp.fill();
      mp.fillStyle = '#222'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`T${it.table}${it.cold ? ' 冷' : ''}`, x, y + 56); mp.textAlign = 'start';
    } else if (it.kind === 'plates') {
      mp.fillStyle = it.dirty ? '#6b5a44' : '#3a3a3e'; mp.strokeStyle = '#a5541f'; mp.lineWidth = 4; mp.beginPath(); mp.ellipse(x, y, 38, 28, 0, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#fff'; mp.font = 'bold 26px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n}`, x, y + 9); mp.textAlign = 'start';
    } else if (it.kind === 'salad') {
      mp.fillStyle = it.dirty ? '#a9b894' : '#cfe9c4'; mp.strokeStyle = '#3f7d36'; mp.lineWidth = 3; mp.beginPath(); mp.arc(x, y, 28, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#1f4a1a'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n}`, x, y + 8); mp.textAlign = 'start';
    } else if (it.kind === 'cook') {
      mp.fillStyle = it.dirty ? '#8a8580' : '#b8bec4'; mp.strokeStyle = '#444'; mp.lineWidth = 4; mp.beginPath(); mp.arc(x, y, 32, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#5a3a1e'; mp.fillRect(x + 30, y - 5, 34, 10); // フライパンの持ち手
      mp.fillStyle = '#fff'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n || 1}`, x, y + 8); mp.textAlign = 'start';
    } else {
      mp.fillStyle = it.kind === 'cupWater' ? '#3b8fd6' : '#fff'; mp.strokeStyle = '#555'; mp.lineWidth = 3;
      mp.beginPath(); mp.arc(x, y, 18, 0, Math.PI * 2); mp.fill(); mp.stroke();
      if (it.table) { mp.fillStyle = '#222'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`T${it.table}`, x, y + 40); mp.textAlign = 'start'; }
    }
  }
}

// 店内の地図(右上): 自分の位置、行き先、各テーブルの状態
function drawRestaurantMap() {
  const cv = $('rmap'), g = cv.getContext('2d'), sc = cv.width / (ROOM.x1 - ROOM.x0);
  const X = (x) => (x - ROOM.x0) * sc, Z = (z) => (z - ROOM.z0) * sc;
  g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#f6efdc'; g.fillRect(0, 0, cv.width, cv.height);
  const zr = (c, z) => { g.fillStyle = c; g.fillRect(X(z.x0), Z(z.z0), (z.x1 - z.x0) * sc, (z.z1 - z.z0) * sc); };
  zr('#f0d36a99', ZONES.kitchen); zr('#7fc0e499', ZONES.wash); zr('#c9835a55', ZONES.hall);
  g.fillStyle = '#7a5a3a'; g.fillRect(X(-13), Z(-8), 9 * sc, 1.2 * sc); g.fillRect(X(-2), Z(-8), 9 * sc, 1.2 * sc); // カウンター
  g.fillStyle = '#a8d49a'; g.strokeStyle = '#3f7d36'; g.lineWidth = 1.5; // サラダバー(明るい緑に、濃い字)
  g.fillRect(X(SALAD.x - SALAD.w / 2), Z(SALAD.z - SALAD.d / 2), SALAD.w * sc, SALAD.d * sc); g.strokeRect(X(SALAD.x - SALAD.w / 2), Z(SALAD.z - SALAD.d / 2), SALAD.w * sc, SALAD.d * sc);
  g.fillStyle = '#b8412e'; g.fillRect(X(-1.7), Z(13.4), 3.4 * sc, 0.6 * sc); // 入口
  // 店の外(入口の右)で待っている人: 地図の下の端に点で並べる
  const waitN = rest.lobbyPeople();
  for (let i = 0; i < Math.min(waitN, 16); i++) { g.fillStyle = '#b8412e'; g.beginPath(); g.arc(X(2.4 + i * 1.0), Z(13.7), 0.4 * sc, 0, Math.PI * 2); g.fill(); }
  if (rest.lobby.length) { g.fillStyle = '#b8412e'; g.font = `bold ${1.4 * sc}px sans-serif`; g.textAlign = 'left'; g.fillText(`外で待ち ${rest.lobby.length}組`, X(2.2), Z(12.6)); }
  // 歩いているお客さん(入ってくる人・帰る人)
  g.fillStyle = '#7a4fb0';
  for (const w of view.walkers) if (w.m.visible && w.m.position.z < ROOM.z1) { g.beginPath(); g.arc(X(w.m.position.x), Z(w.m.position.z), 0.4 * sc, 0, Math.PI * 2); g.fill(); }
  g.fillStyle = '#555'; g.font = `bold ${1.9 * sc}px sans-serif`; g.textAlign = 'center';
  g.fillText('キッチン', X(-11), Z(-11)); g.fillText('洗い場', X(3), Z(-11));
  g.textAlign = 'center'; g.fillStyle = '#1f4a1a'; g.font = `bold ${1.3 * sc}px sans-serif`; g.fillText(`サラダ ${rest.bar}`, X(SALAD.x), Z(SALAD.z) + 0.45 * sc);
  const carriedTables = new Set(state.items.filter((i) => i.table && !i.cold).map((i) => i.table));
  const target = run.mode === 'walk' ? run.to : null;
  for (const t of TABLES) {
    const tb = rest.byId(t.id), carried = carriedTables.has(t.id), isTarget = target === 't' + t.id;
    g.fillStyle = carried ? '#e0a23a' : tb.phase === 'wait' ? '#f3d9a0' : tb.phase === 'empty' ? '#e6dccb' : '#b98552'; g.strokeStyle = isTarget ? '#c2352b' : '#6f4a2a'; g.lineWidth = isTarget ? 3 : 1;
    g.fillRect(X(t.x) - 2.2 * sc, Z(t.z) - 1.3 * sc, 4.4 * sc, 2.6 * sc); g.strokeRect(X(t.x) - 2.2 * sc, Z(t.z) - 1.3 * sc, 4.4 * sc, 2.6 * sc);
    g.fillStyle = '#2b2118'; g.font = `bold ${2.4 * sc}px sans-serif`; g.fillText(String(t.id), X(t.x), Z(t.z) + 0.85 * sc);
    const dirty = rest.dirtyOf(tb);
    if (dirty > 0) { g.fillStyle = '#c2352b'; g.beginPath(); g.arc(X(t.x) + 2.0 * sc, Z(t.z) - 1.1 * sc, 1.1 * sc, 0, Math.PI * 2); g.fill(); g.fillStyle = '#fff'; g.font = `bold ${1.5 * sc}px sans-serif`; g.fillText(String(dirty), X(t.x) + 2.0 * sc, Z(t.z) - 0.6 * sc); }
    const sig = tb.phase === 'eat' && tb.cold || tb.phase === 'swap' ? '#3fc4e8' : tb.phase === 'salad' ? '#6ad04a' : null; // 冷めた = 水色、サラダ皿待ち = 緑
    if (sig) { g.fillStyle = sig; g.beginPath(); g.arc(X(t.x) - 1.9 * sc, Z(t.z) - 1.0 * sc, 1.0 * sc, 0, Math.PI * 2); g.fill(); }
  }
  g.fillStyle = '#2b2118'; g.font = `bold ${1.5 * sc}px sans-serif`;
  g.fillText(`料理${rest.readyCount()} 器具${rest.cookDirty}`, X(-8.5), Z(-4.2)); g.fillText(`洗済 鉄${rest.wash.clean} 器${rest.wash.cleanK} サ${rest.wash.cleanS}`, X(3), Z(-4.2));
  // 行き先(点滅)
  const dest = run.mode === 'walk' ? run.to : null;
  if (dest) {
    const n = NODES[STOPS[dest].node];
    g.strokeStyle = `rgba(194,53,43,${0.4 + 0.6 * Math.abs(Math.sin(state.t * 4))})`; g.lineWidth = 3;
    g.beginPath(); g.arc(X(n[0]), Z(n[1]), 2.2 * sc, 0, Math.PI * 2); g.stroke();
  }
  // 自分(三角形が進む向き)
  g.save(); g.translate(X(walker.x), Z(walker.z)); g.rotate(-walker.ry);
  g.fillStyle = '#26c'; g.beginPath(); g.moveTo(0, -2.2 * sc); g.lineTo(1.5 * sc, 1.6 * sc); g.lineTo(-1.5 * sc, 1.6 * sc); g.closePath(); g.fill();
  g.restore(); g.textAlign = 'start';
  // 文字: いまの状態
  let label;
  if (run.msg && state.t - run.msgT < 2.5) label = run.msg;
  else if (run.mode === 'walk') label = `${STOPS[run.to].label} へ向かっています${run.legs.length ? `(あと ${run.legs.length} か所)` : ''}`;
  else if (run.mode === 'work' && run.step === 'load') label = `${PLACE[run.dest]} へ行く準備中`;
  else label = `${STOPS[run.at].label}で作業中${run.pref ? ` / 次は ${PLACE[run.pref]}` : ''}`;
  if ($('route').textContent !== label) $('route').textContent = label;
}

// 行き先ボタンの表示(いまいる場所、予約中、各場所でやること)
const PLACE = { K: 'キッチン', H: 'ホール', W: '洗い場' };
function drawDest() {
  const here = placeOf(run.at), choosing = run.mode === 'work' && run.step === 'choose';
  const badge = {
    K: `料理 ${rest.readyCount()}${rest.cookDirty ? ` / 器具 ${rest.cookDirty}` : ''}`,
    H: `片づけ ${rest.dirtyTables().length}${rest.coldTables().length ? ` / 冷め ${rest.coldTables().length}` : ''}${rest.saladWaiting() ? ` / サラダ待ち ${rest.saladWaiting()}` : ''}`,
    W: `洗済 ${rest.wash.clean + rest.wash.cleanK + rest.wash.cleanS}`,
  };
  $('dest').style.display = manualRoute ? '' : 'none';
  const pr = $('prompt');
  const txt = choosing && manualRoute ? '⏸ 時間が止まっています。次の行き先を選んでください(K / H / J)' : '';
  if (pr.textContent !== txt) pr.textContent = txt; pr.style.display = txt ? '' : 'none';
  for (const b of document.querySelectorAll('#dest button')) {
    const p = b.dataset.p;
    b.classList.toggle('sel', run.pref === p); b.classList.toggle('here', here === p && run.mode !== 'walk');
    b.classList.toggle('pulse', choosing && here !== p && run.pref !== p);
    const bd = b.querySelector('.bdg'); if (bd.textContent !== badge[p]) bd.textContent = badge[p];
  }
}

// ---------- お盆(BLE)----------
// ?mock=tray を付けて開くと、ハードなしの模擬(SimTray)。スティック・キーボードで、模擬のお盆を傾ける
const MOCK = new URLSearchParams(location.search).get('mock') === 'tray';
const trayDev = MOCK ? new SimTray() : new TrayController();
const AXIS_KEY = 'tray.axis';
let axisCfg = { swap: false, flipX: false, flipZ: false };
try { axisCfg = { ...axisCfg, ...JSON.parse(localStorage.getItem(AXIS_KEY) || '{}') }; } catch { /* 壊れていたら既定値 */ }
const calib = { active: false, msg: '', sub: '', prog: 0, zero: { x: 0, z: 0 }, done: false, note: '', noteT: 0 };
let needCalib = true;
let trayView = null; // 表示用: 生(軸の補正後)と、補正後の P

// 毎フレーム: 最新の値 → 軸の補正 → ゼロ点を引く → P。最小・最大(補正後)を返す
function updateTrayP() {
  if (MOCK) trayDev.setTarget(manual.x, manual.z);
  const L = trayDev.latest;
  if (!L) { trayView = null; return null; }
  const raw = applyAxis(L, axisCfg);
  const p = applyZero(raw, calib.zero, TRAY_MAX);
  state.P.x = p.x; state.P.z = p.z;
  trayView = { raw, p };
  return trayDev.state === 'connected' ? p : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 2秒間の値を集める。途中で接続が切れたら null
function collectLevel() {
  return new Promise((resolve) => {
    const samples = [], t0 = performance.now();
    let done = false;
    const offD = trayDev.on('data', (p) => { const v = applyAxis(p, axisCfg); samples.push({ x: v.x, z: v.z }); });
    const offS = trayDev.on('state', (s) => { if (s !== 'connected') finish(null); });
    const timer = setInterval(() => {
      calib.prog = Math.min(1, (performance.now() - t0) / (CALIB_SEC * 1000));
      if (calib.prog >= 1) finish(samples);
    }, 30);
    function finish(v) { if (done) return; done = true; clearInterval(timer); offD(); offS(); resolve(v); }
  });
}
// ゼロ点補正(§4.2): 水平に構えた2秒間の平均。1.5° を超えて動いたら、やり直し(3回目は、その値で続ける)
async function calibrate() {
  if (calib.active || trayDev.state !== 'connected') return false;
  calib.active = true; needCalib = false;
  try {
    for (let i = 1; ; i++) {
      calib.msg = 'お盆を水平に構えて、動かさないでください';
      calib.sub = i > 1 ? `${i} 回目` : ''; calib.prog = 0;
      const s = await collectLevel();
      if (!s) { needCalib = true; return false; }
      const r = calibStats(s);
      if (!r.moved || i >= CALIB_TRIES) {
        calib.zero = { x: r.x, z: r.z }; calib.done = true;
        calib.note = r.moved ? '少し動いていましたが、この値で続けます' : 'ゼロ点補正ができました';
        calib.noteT = performance.now();
        return true;
      }
      calib.msg = '動きました。もう一度';
      calib.sub = `ゆれの幅: 左右 ${r.rangeX.toFixed(1)}° / 前後 ${r.rangeZ.toFixed(1)}°(1.5° 以内に)`;
      calib.prog = 0;
      await sleep(1200);
      if (trayDev.state !== 'connected') { needCalib = true; return false; }
    }
  } finally { calib.active = false; }
}

function setInputMode(m) {
  inputMode = m;
  if (!MOCK) { settings.inputMode = m; saveSettings(); } // 模擬(?mock=tray)のときは保存しない
  for (const r of document.querySelectorAll('input[name=inmode]')) r.checked = r.value === m;
  $('traybox').classList.toggle('hidden', m !== 'tray');
  if (m === 'tray') {
    needCalib = true;
    if (!MOCK && !TrayController.supported) $('trayerr').textContent = 'このブラウザでは Web Bluetooth が使えません。Chrome で、localhost か HTTPS から開いてください。';
    if (settings.autoConnect) trayDev.startAuto();
  } else {
    trayDev.stopAuto();
    state.P.x = manual.x; state.P.z = manual.z;
  }
  applyView(); updateStageWarn();
}
for (const r of document.querySelectorAll('input[name=inmode]')) r.addEventListener('change', () => { if (r.checked) setInputMode(r.value); });

// ゼロ点は取り付けで決まるので、一瞬の途絶(lost)では取り直さない。切断(idle)のあとだけ取り直す
trayDev.on('state', (s) => { if (s === 'idle') needCalib = true; });

// 自動で接続する: 前に選んだお盆(Chrome が覚えている)に、選択画面なしでつなぐ
const canAuto = MOCK || TrayController.canAuto;
const autoEl = $('autoconn');
autoEl.checked = settings.autoConnect && canAuto; autoEl.disabled = !canAuto;
if (!canAuto) $('autohint').textContent = 'このブラウザでは使えません。Chrome のアドレス欄に chrome://flags と入れ、「Use the new permissions backend for Web Bluetooth」を Enabled にすると、次から自動でつながります';
autoEl.addEventListener('change', () => {
  settings.autoConnect = autoEl.checked; saveSettings();
  if (autoEl.checked && inputMode === 'tray') trayDev.startAuto(); else trayDev.stopAuto();
});

$('trayconn').addEventListener('click', async () => {
  $('trayerr').textContent = '';
  if (trayDev.state === 'connected' || trayDev.state === 'lost') { trayDev.stopAuto(); trayDev.disconnect(); return; } // 自分で切ったら、自動ではつながない
  try {
    await trayDev.connect();
    if (settings.autoConnect && canAuto) trayDev.startAuto(); // 次に切れたときは、自動でつなぎ直す
  } catch (e) { if (e.name !== 'NotFoundError') $('trayerr').textContent = `接続できませんでした: ${e.message}`; } // NotFoundError = 選択画面を閉じた
});
$('traycal').addEventListener('click', () => {
  if (state.phase === 'play') needCalib = true; // ゲーム中: 時間を止めて、補正してから再開
  else calibrate();
});
for (const b of document.querySelectorAll('#traybox [data-cmd]')) {
  b.addEventListener('click', async () => {
    try { await trayDev.sendCommand(Number(b.dataset.cmd)); $('trayerr').textContent = ''; }
    catch (e) { $('trayerr').textContent = `命令を送れませんでした: ${e.message}`; }
  });
}
for (const [id, k] of [['axswap', 'swap'], ['axflipx', 'flipX'], ['axflipz', 'flipZ']]) {
  const el = $(id); el.checked = !!axisCfg[k];
  el.addEventListener('change', () => { axisCfg[k] = el.checked; localStorage.setItem(AXIS_KEY, JSON.stringify(axisCfg)); needCalib = true; });
}
if (MOCK) $('traylabel').textContent = 'お盆(模擬)';

const STATE_LABEL = { idle: '未接続', connecting: '接続中…', connected: '接続済み', lost: '値が届かない(復帰待ち)' };
const trayLabel = () => (trayDev.state === 'idle' && trayDev.searching ? 'お盆を探しています…' : STATE_LABEL[trayDev.state]);
let trayUiT = 0;
function drawTray(t) {
  // 画面の上に出す案内: ゼロ点補正、接続が切れたとき
  const ov = $('trayov');
  let msg = '', sub = '', bar = false;
  if (calib.active) { msg = calib.msg; sub = calib.sub; bar = true; }
  else if (inputMode === 'tray' && state.phase === 'play' && !paused) {
    if (trayDev.state === 'lost') {
      msg = 'お盆から値が届きません。復帰を待っています…';
      sub = 'センサーが止まったときは、お盆が自動で電源を入れ直します。戻ったら、そのまま再開します';
    }
    else if (trayDev.state === 'idle') {
      msg = trayDev.searching ? 'お盆を探しています…' : 'お盆との接続が切れました';
      sub = trayDev.searching ? 'お盆の電源が入っているか確かめてください。見つかったら自動でつなぎ、ゼロ点補正をしてから再開します'
        : '右上の歯車 → 操作 →「お盆を探す」で、つなぎ直してください';
    }
    else if (trayDev.state === 'connecting') msg = '接続しています…';
    else if (needCalib) msg = 'ゼロ点補正の準備中…';
  }
  ov.classList.toggle('hidden', !msg);
  if (msg) {
    if ($('trayovmsg').textContent !== msg) $('trayovmsg').textContent = msg;
    if ($('trayovsub').textContent !== sub) $('trayovsub').textContent = sub;
    $('calbar').classList.toggle('hidden', !bar);
    $('calfill').style.width = `${(calib.prog * 100).toFixed(0)}%`;
  }

  // 設定の画面・タイトルの表示(10回/秒)
  if (t - trayUiT < 100) return;
  trayUiT = t;
  const s = trayDev.state, searching = s === 'idle' && trayDev.searching;
  const ts = $('title-status');
  const tsHtml = inputMode === 'tray'
    ? `お盆コントローラー <span class="pill ${searching ? 'searching' : s}">${trayLabel()}</span>`
    : 'スティック・キーボードで遊びます';
  if (ts.innerHTML !== tsHtml) ts.innerHTML = tsHtml;
  if (!$('screen-stage').classList.contains('hidden')) updateStageWarn();
  if (inputMode !== 'tray' || !settingsOpen()) return;
  const st = $('traystate');
  st.textContent = trayLabel(); st.className = `pill ${searching ? 'searching' : s}`;
  $('trayconn').textContent = s === 'connected' || s === 'lost' ? '切断' : 'お盆を探す';
  $('trayconn').disabled = s === 'connecting';
  $('traycal').disabled = s !== 'connected' || calib.active;
  const g = trayDev.stats;
  $('traystats').textContent = s === 'idle' ? '受信 - 回/秒 ・ 欠け - ・ 最大間隔 - ms'
    : `受信 ${g.rate} 回/秒 ・ 欠け ${g.lossPct.toFixed(1)}% ・ 最大間隔 ${g.maxGapMs.toFixed(0)} ms`;
  const f = (v) => (v >= 0 ? '+' : '') + v.toFixed(1);
  const note = calib.note && t - calib.noteT < 3000 ? `<br><b>${calib.note}</b>` : '';
  $('traynums').innerHTML = trayView
    ? `生の角度(軸の補正後): 左右 ${f(trayView.raw.x)}° / 前後 ${f(trayView.raw.z)}°<br>` +
      `ゼロ点: 左右 ${f(calib.zero.x)}° / 前後 ${f(calib.zero.z)}°${calib.done ? '' : '(未補正)'}<br>` +
      `補正後の P: 左右 ${f(trayView.p.x)}° / 前後 ${f(trayView.p.z)}°<br>` +
      `直近の最小〜最大: 左右 ${f(trayView.p.minX)}〜${f(trayView.p.maxX)}° / 前後 ${f(trayView.p.minZ)}〜${f(trayView.p.maxZ)}°${note}`
    : 'まだ値を受け取っていません';
}
// 起動: 保存した入力に戻す(お盆なら、自動接続を始める)
setInputMode(MOCK ? 'tray' : settings.inputMode);
applySound();

window.__tray = { tray: trayDev, calib, axisCfg, calibrate, setInputMode, get mode() { return inputMode; }, get needCalib() { return needCalib; } };
if (MOCK) window.__simTray = trayDev; // テスト用: drop(ms) / spike(x, z, ms) / setTarget(x, z)
window.__game = { state, reset, setP, run, walker, rig, rest, camera, tryEvent, selectStage, startStage, toTitle, openSettings, closeSettings, settings, get biz() { return biz; }, get paused() { return paused; } };
window.__bgm = bgm; // テスト用
requestAnimationFrame(frame);
