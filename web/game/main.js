import * as THREE from './lib/three.module.js';
import { MASS, X0, DANGER_MIN, DEAD, DANGER_SEC, WEIGHT_RAMP, itemMass, ease, loadAngle, tilt, mag, Judge } from './logic.js';
import { WALK_SPEED, WALK_ACC, ROOM, NODES, TABLES, STOPS, ZONES, FLOOR_Y, SALAD, BAR_SEAT, routeBetween, orderStops, placeOf, findPath, pathPoints, Walker, yawOf, setLayout, layoutName, tableName } from './stage.js';
import { RestaurantView } from './stage3d.js';
import { Restaurant } from './restaurant.js';
import { Business, STAGES, PHASE_LABEL, TILT, LOSS_LABEL, countLoss, scoreOf, fmtClock, fmtLeft } from './business.js';
import { makeItemMesh } from './props.js';
import { Bgm } from './bgm.js';
import { MenuBgm } from './menubgm.js';
import * as fx from './fx.js';
import { createSfx } from './sfx.js';
import * as lines from './lines.js';
import { TrayController, SimTray, applyAxis, applyZero, calibStats, peakTilt, CALIB_SEC, CALIB_TRIES } from './tray.js';

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;

// ---------- 音(外部ファイルは使わず、その場で合成する。sfx.js) ----------
let actx = null, sfxEngine = null;
function initAudio() { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); }
let sfxLevel = 0.8; // 効果音の音量(設定)
const sfx = new Proxy({}, { get: (_, name) => (...args) => { if (!actx || sfxLevel <= 0) return; sfxEngine ||= createSfx(actx, () => sfxLevel); sfxEngine[name](...args); } });
const playPlace = () => sfx.place(), playBreak = () => sfx.shatter(), playServe = () => sfx.serve();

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
const trayDisk = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.06, 64), new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.7 })); tray.add(trayDisk);
// ピークタイムは、お盆が大きくなる(一度に多く運べるが、端に置いた物の重さが効いて、支えるのが難しい)
const TRAY_BIG = 1.35;
let trayS = 1, trayGoal = 1;           // いまのお盆の半径(倍率)と、目指す半径
const maxItems = () => (trayGoal > 1 ? 14 : 10); // お盆に載せる物の上限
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
  t: 0, served: 0, bussed: 0, loss: { meal: 0, clean: 0, dirty: 0, pts: 0 }, items: [], judge: new Judge(), rStat: { n: 0, sum: 0, max: 0, over13: 0, over20: 0 },
  P: { x: 0, z: 0 }, overAt: 0, gameId: 0,
};
const MARKER_SEC = 1.2, FALL_SEC = 0.8, LEAVE_SEC = 1.0;
const FALL_HEIGHT = 1.6;

// 置く場所: 停止点ごとに「寄せる向き」(run.biasA)を決め、その向きの、端に近いところに置く。
// 物が同じ側にたまるので、お盆を大きく傾けて支える必要がある。空きがなければ、向きを広げ、最後はどこでも
// ただし、載せ終わったときの荷重の傾きが、ステージの上限(rcap)を超える場所は避ける(支えきれなくなるため)。
function randomPos(kind, mass) {
  const rmax = 0.93 * Math.min(trayS, trayGoal) - markerR(kind); // お盆からはみ出さない範囲で、端まで使う
  const free = (x, z) => state.items.every((o) => o.onto || Math.hypot(o.x - x, o.z - z) > markerR(o.kind) + markerR(kind) + 0.06);
  // いま載っている物と、これから載る物(しるし・落下中)を、全部の重さで数えた傾き
  const now = loadAngle(state.items.filter((o) => o.state !== 'leaving' && o.state !== 'gone').map((o) => ({ w: o.mass, x: o.x, z: o.z })));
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
  return bestR <= cap + 6 ? best : null; // それでも支えきれない傾きになるなら、載せない(その場に残す)
}
const massK = () => biz.s.mass ?? 1; // ステージの重さの倍率
// 汚れた鉄板・サラダ皿は、お盆にある同じ物の山に重ねていく(重さが1か所にたまる)
const STACK_LIMIT = { plates: 4, salad: 10 };
const stackH = (it) => (it.kind === 'plates' ? 0.06 : it.kind === 'salad' ? 0.03 : 0) * it.n;
function stackTarget(spec) {
  if (!spec.dirty || !STACK_LIMIT[spec.kind]) return null;
  // 重ねたあとの荷重の傾きが、ステージの上限を超える山には重ねない
  const now = loadAngle(state.items.filter((o) => o.state !== 'leaving' && o.state !== 'gone').map((o) => ({ w: o.mass, x: o.x, z: o.z })));
  const m = itemMass(spec) * massK(), cap = biz.s.rcap ?? 32;
  return state.items.find((o) => !o.onto && o.kind === spec.kind && o.dirty && ['marker', 'falling', 'landed'].includes(o.state)
    && o.n + (o.pend || 0) + spec.n <= STACK_LIMIT[spec.kind] && Math.hypot(now.x + X0 * m * o.x, now.z + X0 * m * o.z) <= cap) || null;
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
const CLEAN_TAKE = 6;    // 洗い場から持っていく鉄板の枚数の上限
const CLEAN_STACK = 3;   // 洗った鉄板は、3枚ずつ重ねて運ぶ(重いので)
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
const lim = () => biz.s.tilt ?? TILT; // このステージの傾きの閾値 { danger, dead }
const newRestaurant = () => new Restaurant(TABLES.map((t) => ({ id: t.id, min: t.min, cap: t.cap })), Math.random, { flow: true, patience: Infinity, T: { ...STAGES[stageIdx].rest, heat: [1e9, 1e9] } }); // 料理は冷めない・お客さんは帰らない
const rest = newRestaurant();
const newRun = () => ({ lostLoad: false, biasA: 0, mode: 'turn', at: 'K', to: null, dest: null, legs: [], tasks: [], workT: 0, settleT: 0, step: 'drop', chooseT: 0, pref: null, loading: false, loadWait: 0, msg: '', msgT: 0 });
const run = newRun();

function runReset() {
  Object.assign(walker, { x: NODES.K[0], z: NODES.K[1], ry: yawOf(...START.face), v: 0, pts: [] });
  Object.assign(run, newRun());
  biz = new Business(STAGES[stageIdx]);
  const lay = STAGES[stageIdx].layout || 'box10';
  if (lay !== layoutName) { setLayout(lay); view.buildTables(); } // ステージごとに、席の並びが変わる
  Object.assign(rest, newRestaurant()); // 開店のとき、店は空っぽ(お客さんは、これから来る)
  view.clearGuests();
}
const trayItems = () => state.items.filter((i) => i.state !== 'leaving' && !i.onto);
const trayCount = () => trayItems().length;
const landed = () => state.items.filter((i) => i.state === 'landed');
function leave(it, after, sec) { if (it.state !== 'landed') return; it.state = 'leaving'; it.leaveT = state.t; it.leaveSec = sec; playServe(); if (after) after(it); }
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

// 降ろす順番: 降ろすたびに、残った荷重の傾きが小さくなる物から(途中で急に傾かないように)
function balancedOrder(list) {
  const left = [...list], out = [];
  let tx = 0, tz = 0;
  for (const o of state.items) if (o.state === 'landed') { tx += o.mass * o.x; tz += o.mass * o.z; }
  while (left.length) {
    let bi = 0, bv = Infinity;
    left.forEach((it, i) => { const v = Math.hypot(tx - it.mass * it.x, tz - it.mass * it.z); if (v < bv) { bv = v; bi = i; } });
    const it = left.splice(bi, 1)[0]; tx -= it.mass * it.x; tz -= it.mass * it.z; out.push(it);
  }
  return out;
}

function beginWork(name) {
  run.biasA = Math.random() * Math.PI * 2; // この場所で置く物を寄せる向き
  Object.assign(run, { at: name, mode: 'work', step: 'drop', workT: 0, settleT: 0, tasks: [], loading: false, loadWait: 0 });
  const L = landed();
  const dropAll = (list, fn) => balancedOrder(list).forEach((it, k) => run.tasks.push({ at: 0.3 + k * 0.35, fn: () => leave(it, fn) }));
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
      let k = 0, slots = maxItems() - trayCount();
      const add = (spec, take, undo) => {
        if (slots <= 0) return; slots--;
        run.tasks.push({ at: run.workT + 0.1 + k * ITEM_GAP, fn: () => { if (take()) { if (!spawnItem(spec)) undo && undo(); } } }); k++;
      };
      for (let k = rest.coldLeft(tb); k > 0; k--) add({ kind: 'meal', cold: true, table: tid }, () => rest.takeCold(tid), () => rest.untakeCold(tid)); // 冷めた鉄板(人数分)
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
  if (here === 'K') { sc.H += 2 * Math.min(rest.readyCount(), maxItems()); sc.W += 1.5 * Math.min(rest.cookDirty, COOK_TAKE); sc.K = 0; }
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
  if (run.dest === 'H' && ready > 0 && ready < maxItems() && rest.cookingCount() > 0 && run.loadWait < 1.0) { run.loadWait += dt; return; } // もう少しでできる料理を、少し待つ
  run.loading = false;
  let slots = maxItems() - trayCount(), k = 0;
  for (const o of rest.takeReady(Math.min(maxItems(), slots))) { scheduleSpawn({ kind: o.kind, table: o.table, swap: o.swap }, () => rest.putBack(o), k++); slots--; }
  for (let left = COOK_TAKE; left > 0 && slots > 0 && rest.cookDirty > 0;) { const m = rest.takeDirtyCook(Math.min(COOK_STACK, left)); left -= m; scheduleSpawn({ kind: 'cook', n: m, dirty: true }, () => { rest.cookDirty += m; }, k++); slots--; }
}
// 洗い場: 洗ったサラダ皿(サラダバーへ)、洗った調理器具・鉄板(キッチンへ)
function loadW() {
  let slots = maxItems() - trayCount(), k = 0;
  const stacks = (avail, take, spec, back, cap, per = MAX_STACK) => {
    let n = Math.min(cap, avail());
    while (n > 0 && slots > 0) { const m = Math.min(per, n); take(m); n -= m; slots--; scheduleSpawn({ ...spec, n: m }, () => back(m), k++); }
  };
  stacks(() => rest.wash.cleanS, (m) => rest.takeCleanS(m), { kind: 'salad', clean: true }, (m) => { rest.wash.cleanS += m; }, 15);
  for (let left = COOK_TAKE; left > 0 && slots > 0 && rest.wash.cleanK > 0;) { const m = rest.takeCleanK(Math.min(COOK_STACK, left)); left -= m; slots--; scheduleSpawn({ kind: 'cook', n: m, clean: true }, () => { rest.wash.cleanK += m; }, k++); }
  stacks(() => rest.wash.clean, (m) => rest.takeClean(m), { kind: 'plates', clean: true }, (m) => { rest.wash.clean += m; }, CLEAN_TAKE, CLEAN_STACK);
}
// 載せ終わった(全部が落ちきって、少し経った)。重さは、歩き出してからも WEIGHT_RAMP かけて加わり続ける
const SETTLE_SEC = 0.6;
const settled = () => state.items.every((i) => i.state === 'landed' && state.t - i.addT >= SETTLE_SEC);

function goTo(stop) { run.to = stop; run.mode = 'walk'; walker.go(routeBetween(run.at, stop)); }
function depart() {
  // 積んでいる途中で落として、何も残らなかった: そのまま行っても意味がないので、行き先を選び直す
  if (run.lostLoad) { run.lostLoad = false; if (trayCount() === 0) { run.step = 'choose'; run.chooseT = 0; run.pref = null; return; } }
  const d = run.dest;
  if (d === 'H') {
    const plan = hallPlan(run.at);
    if (!plan.length) { run.step = 'choose'; run.chooseT = 0; run.pref = null; say('ホールには、運ぶ物も片づける物もありません'); return; }
    run.legs = plan; goTo(run.legs.shift());
  } else goTo(d);
}

// ---- 途中で落としたとき ----
// 運んでいた物がなくなったので、元の行き先へ手ぶらで向かうのはやめて、行き先を選び直す
//   歩いている途中: いま向かっている通路の点から、新しい行き先へ
//   積んでいる途中: 積み終わって何も残っていなければ、その場で選び直す(depart)
//   降ろしている途中(ホールを回っている): 残りの回り先を、片づけだけで作り直す
function pickAfterDrop() {
  const w = rest.wash, ready = rest.readyCount();
  const sc = {
    K: 2.7 * ready + 0.5 * rest.cookDirty,                                                  // 作り直した料理・出来上がった料理を取りに行く
    H: rest.dirtyTables().length + (rest.lobby.length ? 2.5 * blockedTables().length : 0), // 片づけに行く
    W: 0.3 * (w.clean + 1.5 * w.cleanK) + (w.cleanS > 0 ? 2 : 0),                         // 洗い終わった物を取りに行く
  };
  let best = 'K', bs = 0;
  for (const k of ['K', 'H', 'W']) if (sc[k] > bs) { bs = sc[k]; best = k; }
  return best;
}
const PLACE_NAME = { K: 'キッチン', H: 'ホール', W: '洗い場' };
function rerouteAfterDrop() {
  if (run.mode === 'work') {
    if (run.step === 'load') run.lostLoad = true;
    else if (run.step === 'drop' && run.legs.length) run.legs = hallPlan(run.at).filter((st) => st !== run.at);
    return;
  }
  // 歩いている途中、または着いて向きを変えているところ: いま向かっている通路の点から出直す
  const nxt = run.mode === 'walk' && walker.pts.length ? walker.pts[0] : [walker.x, walker.z];
  const near = Object.keys(NODES).reduce((b, k) => (Math.hypot(NODES[k][0] - nxt[0], NODES[k][1] - nxt[1]) < Math.hypot(NODES[b][0] - nxt[0], NODES[b][1] - nxt[1]) ? k : b));
  let d = pickAfterDrop(), legs = [];
  if (d === 'H') { legs = hallPlan(run.at); if (!legs.length) d = 'K'; }
  run.dest = d; run.legs = legs; run.lostLoad = false;
  const stop = d === 'H' ? run.legs.shift() : d;
  run.to = stop; run.mode = 'walk';
  walker.go([[walker.x, walker.z], ...pathPoints(findPath(near, STOPS[stop].node))]);
  say(`落としたので、行き先を変えます: ${PLACE_NAME[d]}へ`);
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
    if (walker.update(dt, WALK_SPEED * (hurrying() ? HURRY : 1), WALK_ACC * (hurrying() ? HURRY : 1))) { run.mode = 'turn'; run.at = run.to; }
  }
}

// ---------- 入力 ----------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { hurryKey = true; e.preventDefault(); return; } // 押している間だけ早歩き
  if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) { setP(0, 0); return; } // 傾きを 0 に戻す
  if (e.code.startsWith('Arrow')) { keys.add(e.code); e.preventDefault(); }
  if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.code === 'KeyK') pickDest('K'); else if (e.code === 'KeyH') pickDest('H'); else if (e.code === 'KeyJ') pickDest('W');
    else if (e.code === 'KeyM') toggleMap();
  }
});
for (const b of document.querySelectorAll('#dest button')) b.addEventListener('click', () => pickDest(b.dataset.p));
function toggleMap() { $('rmapbox').classList.toggle('big'); }
$('rmapbox').addEventListener('click', toggleMap);
window.addEventListener('keyup', (e) => { keys.delete(e.code); if (e.code === 'Space') hurryKey = false; });
window.addEventListener('blur', () => { hurryKey = false; keys.clear(); });
// 早歩き: スペース(またはゲームパッドの A・RB)を押している間だけ、歩く速さが HURRY 倍
const HURRY = 1.3;
let hurryKey = false, hurryPad = false;
const hurrying = () => hurryKey || hurryPad || !!window.__hurry;
const STICK_MAX = 80; // スティックを端まで倒したときの板の傾き(°)。物を渡して片側だけ残ると、荷重の傾きが 70° 近くになることがあるので、それより大きく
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
  hurryPad = false;
  for (const p of pads) {
    if (!p) continue;
    if (p.buttons[0]?.pressed || p.buttons[5]?.pressed) hurryPad = true; // A・RB で早歩き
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
// ステージごとの最高の記録 { id: { stars, score } }
const BEST_KEY = 'waiter.best';
let best = {};
try { best = JSON.parse(localStorage.getItem(BEST_KEY) || '{}'); } catch { best = {}; }
const saveBest = () => { try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); } catch { /* 無視 */ } };

function setManualRoute(on) { manualRoute = on; $('manualroute').checked = on; if (!on) run.pref = null; }
// 表示の切り替え(目標ゲージ、お盆の上、画面のスティック、店内マップ、数値)
function applyView() {
  $('gaugebox').classList.toggle('hidden', !settings.showGauge);
  $('mapbox').classList.toggle('hidden', !settings.showMap);
  $('rmapbox').classList.toggle('hidden', !settings.showRmap);
  $('debug').classList.toggle('hidden', !settings.showDebug);
  const stickOn = settings.showStick && (inputMode !== 'tray' || MOCK);
  $('stick').classList.toggle('hidden', !stickOn); $('stickval').classList.toggle('hidden', !stickOn);
  $('stickhelp').classList.toggle('hidden', inputMode === 'tray');
}
const bgm = new Bgm();
// タイトル・ステージ選択・遊び方の BGM(プレイ中とは別の曲)。ブラウザは、最初にクリックかキーを押すまで音を出せない
const menuBgm = new MenuBgm(); menuBgm.wanted = true; // 最初はタイトル画面
function menuMusic(want) {
  menuBgm.wanted = want;
  if (want && actx && actx.state !== 'closed' && settings.bgmOn) menuBgm.start(actx); else if (!want) menuBgm.stop();
}
const firstGesture = () => { initAudio(); if (menuBgm.wanted) menuMusic(true); };
window.addEventListener('pointerdown', firstGesture, { capture: true });
window.addEventListener('keydown', firstGesture, { capture: true });
function applySound() {
  sfxLevel = settings.sfxOn ? settings.sfxVol / 100 : 0;
  bgm.setVolume(settings.bgmVol / 100); menuBgm.setVolume(settings.bgmVol / 100);
  if (bgm.on !== settings.bgmOn) bgm.setOn(settings.bgmOn);
  if (menuBgm.on !== settings.bgmOn) menuBgm.setOn(settings.bgmOn, actx);
}
// ボタンの音: 進む = ポコポン、もどる = ポンポコ、ゲームが始まる = カウンターベルと鉄板の音
const BACK_BTNS = new Set(['btn-stage-back', 'btn-howto-back', 'btn-title', 'btn-stages', 'btn-close', 'btn-quit']);
const START_BTNS = new Set(['btn-next', 'btn-retry']);
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.classList.contains('stage-card') || START_BTNS.has(b.id)) sfx.uiStart();
  else if (BACK_BTNS.has(b.id)) sfx.uiBack();
  else sfx.uiTap();
}, true);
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
  state.gameId++; state.t = 0; state.served = 0; state.bussed = 0; state.loss = { meal: 0, clean: 0, dirty: 0, pts: 0 }; state.judge = new Judge(lim()); state.graceT = 0; state.phase = 'play'; runReset(); rig.position.set(NODES.K[0], 0, NODES.K[1]); rig.rotation.y = walker.ry;
  setP(0, 0);
  fx.clearFx(); fx.stopConfetti(); state.peakOn = false; trayS = trayGoal = 1; clearTimeout(resultTimer);
  fx.sign('open', `${STAGES[stageIdx].name}  ${STAGES[stageIdx].clock.join('〜')}`, { onFlip: () => sfx.flip() }); sfx.open();
}
function clearTray() {
  for (const it of state.items) { it.mesh.parent && it.mesh.parent.remove(it.mesh); it.mark && it.mark.parent && it.mark.parent.remove(it.mark); }
  state.items = []; state.slideG = null;
}

// ---------- 画面(タイトル → ステージ選択 → ゲーム → 結果)----------
const SCREENS = ['title', 'stage', 'howto', 'result'];
function showScreen(name) {
  for (const n of SCREENS) $(`screen-${n}`).classList.toggle('hidden', n !== name);
  menuMusic(['title', 'stage', 'howto'].includes(name));
  $('hud').classList.toggle('hidden', state.phase === 'ready');
  if (name === 'stage') buildStages();
}
function selectStage(i) { stageIdx = Math.max(0, Math.min(STAGES.length - 1, i)); }
function buildStages() {
  $('stage-list').innerHTML = STAGES.map((st, i) => {
    const L = st.limits, min = Math.round((st.open + st.business + st.closing) / 60);
    return `<button class="stage-card" data-i="${i}">${cleared.includes(st.id) ? '<span class="star">クリア</span>' : ''}
      <div class="no">STAGE ${st.id}${st.tutorial ? '・練習' : ''}</div><h3>${st.name}</h3>
      <div class="meta">${st.clock[0]}〜${st.clock[1]}・${min}分</div>
      <div class="lim"><span>落下制限 ${L.drop}回</span>${st.foodOut ? '<span class="ng">料理を落としたら即アウト</span>' : ''}</div>
      ${best[st.id] ? `<div class="stars">${'★'.repeat(best[st.id].stars)}<i>${'★'.repeat(3 - best[st.id].stars)}</i><small>ベスト ${best[st.id].score.toLocaleString()}</small></div>` : ''}</button>`;
  }).join('');
  for (const b of document.querySelectorAll('.stage-card')) {
    b.addEventListener('click', () => startStage(Number(b.dataset.i)));
    b.addEventListener('mouseenter', () => sfx.uiHover(Number(b.dataset.i)));
  }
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
  state.gameId++; clearTray(); state.phase = 'ready'; paused = false; fx.clearFx(); clearTimeout(resultTimer);
  showScreen('title');
}
// 結果の画面
// スコア: 提供 100・下膳 40・クリア 1000、失敗で減る。星(クリアのとき): 失敗の多さ(上限に対する割合の合計)で 1〜3
function rating(clear) { return scoreOf({ served: state.served, bussed: state.bussed, clear, loss: state.loss }); }
let resultTimer = 0;
function showResult(clear, title, msg, first = false) {
  const { score, stars } = rating(clear), id = biz.s.id, old = best[id] || { stars: 0, score: 0 };
  const record = clear && score > old.score;
  if (clear) { best[id] = { stars: Math.max(old.stars, stars), score: Math.max(old.score, score) }; saveBest(); }
  $('result-badge').textContent = clear ? ['🎉', '😊', '🎉', '🏆'][stars] : '💥';
  $('result-title').textContent = title;
  $('result-msg').innerHTML = msg;
  $('result-ribbon').classList.toggle('hidden', !(clear && first)); $('result-ribbon').textContent = '初クリア!';
  $('result-stars').classList.toggle('hidden', !clear);
  $('result-stars').querySelectorAll('span').forEach((e) => e.classList.remove('on'));
  $('result-pts').textContent = '0';
  $('result-best').textContent = record && old.score ? `🎊 自己ベスト更新!(前回 ${old.score.toLocaleString()})` : clear && old.score ? `ベスト ${old.score.toLocaleString()}` : '';
  const Ls = state.loss;
  $('result-stats').innerHTML = [['提供', state.served, ''], ['下膳', state.bussed, ''], ['来店', biz.arrived, ' 組'], ['落とした', biz.drops, ' 回'],
    [`落とした${LOSS_LABEL.meal}`, Ls.meal, ''], [`落とした${LOSS_LABEL.clean}・${LOSS_LABEL.dirty}`, Ls.clean + Ls.dirty, '']]
    .map(([k, v, u]) => `<div><b data-v="${v}" data-u="${u}">0${u}</b><span>${k}</span></div>`).join('');
  const panel = document.querySelector('#screen-result .panel'); panel.classList.remove('clear', 'over'); void panel.offsetWidth; panel.classList.add(clear ? 'clear' : 'over');
  const next = clear && stageIdx + 1 < STAGES.length;
  $('btn-next').classList.toggle('hidden', !next);
  $('btn-retry').classList.toggle('sub', next);
  return { score, stars };
}
// 終わりの演出: 判子 → 少しして結果の画面(星を1つずつ、数を数え上げる)
function finishGame(clear, title, msg, first = false) {
  const { score, stars } = showResult(clear, title, msg, first), gid = state.gameId;
  fx.clearFx();
  if (clear) { fx.sign('close', lines.pick(lines.CLEAR_SUB), { hold: 1.2, onFlip: () => { sfx.flip(); fx.confetti(120, 'sides'); } }); sfx.fanfare(); }
  else { fx.stamp('ゲームオーバー', 'bad', lines.pick(lines.OVER_SUB[biz.overReason()] || lines.OVER_SUB.drop)); sfx.gameover(); }
  clearTimeout(resultTimer);
  resultTimer = setTimeout(() => {
    if (gid !== state.gameId) return;
    fx.clearFx(); showScreen('result');
    if (clear) fx.confetti(180, 'top');
    const st = $('result-stars').querySelectorAll('span');
    for (let i = 0; i < stars; i++) setTimeout(() => { if (gid !== state.gameId) return; st[i].classList.add('on'); sfx.star(i); }, 350 + i * 380);
    setTimeout(() => { fx.countUp($('result-pts'), score, 1100, (v) => v.toLocaleString()); }, 300);
    for (const b of $('result-stats').querySelectorAll('b')) fx.countUp(b, +b.dataset.v, 800, (v) => `${v}${b.dataset.u}`);
  }, clear ? 3100 : 1900);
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
$('resetprog').addEventListener('click', () => { cleared = []; saveCleared(); best = {}; saveBest(); $('resetprog').textContent = '消しました'; });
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
      const k = (state.t - it.leaveT) / (it.leaveSec ?? LEAVE_SEC);
      it.w = it.mass * (1 - ease(k));
      it.mesh.position.set(it.x, TRAY_TOP + ease(k) * 1.2, it.z);
      if (k >= 1) { it.state = 'gone'; it.mesh.parent.remove(it.mesh); }
    }
  }
  state.items = state.items.filter((i) => i.state !== 'gone');
}

// 閉店まで、ゲームオーバーにならなかった
function endClear() {
  bgm.running = false; bgm.stop();
  state.phase = 'over';
  const first = !cleared.includes(biz.s.id);
  if (first) { cleared.push(biz.s.id); saveCleared(); }
  finishGame(true, `${biz.s.name} クリア!`, `${fmtClock(biz.clock())} に閉店しました。お疲れさまでした。`, first);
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
// お盆の大きさ: ピークの間は大きく。終わったら、はみ出す物がなくなってから元に戻す
function updateTraySize(dt) {
  const want = state.phase === 'play' && inPeak() ? TRAY_BIG : 1;
  if (want > trayGoal) { trayGoal = want; fx.floatText('お盆が大きくなった! 一度にたくさん運べる', '#ffd36b'); }
  else if (want < trayGoal) {
    const live = state.items.filter((i) => i.state !== 'gone');
    if (live.length <= 10 && live.every((i) => Math.hypot(i.x, i.z) + markerR(i.kind) <= 0.93)) { trayGoal = want; if (state.phase === 'play') fx.floatText('お盆が元の大きさに戻った', '#cfe8ff'); }
  }
  trayS += (trayGoal - trayS) * Math.min(1, dt * 5);
  if (Math.abs(trayGoal - trayS) < 1e-3) trayS = trayGoal;
  trayDisk.scale.set(trayS, 1, trayS); rim.scale.set(trayS, trayS, 1);
  const h = $('mapbox').querySelector('h4'), t = trayGoal > 1 ? 'お盆の上(大きいお盆・14 個まで)' : 'お盆の上';
  if (h.textContent !== t) h.textContent = t;
}
function startFalling(G) {
  // 落とした物を数える(種類ごとにスコアが減る)。料理を載せていたか
  const lost = countLoss(state.items.filter((i) => ['marker', 'falling', 'landed'].includes(i.state)));
  for (const k of ['meal', 'clean', 'dirty', 'pts']) state.loss[k] += lost[k];
  biz.drop(lost.meal > 0);
  const why = biz.overReason(), final = !!why;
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
  fx.shake(0.18, 0.7); fx.flash('#c2352b', true);
  const lostText = ['meal', 'clean', 'dirty'].filter((k) => lost[k]).map((k) => `${LOSS_LABEL[k]} ${lost[k]}`).join('・');
  if (!final) fx.banner('💥', lines.pick(lines.DROP), `${lines.pick(lines.DROP_SUB)}<br>${lostText || '何も載っていなかった'}  −${lost.pts}点(落とした ${biz.drops}/${biz.s.limits.drop})`, 'bad', 2.8);
  setTimeout(() => { if (gid === state.gameId && !state.broke) { state.broke = true; playBreak(); } }, 1500);
  setTimeout(() => {
    if (gid !== state.gameId) return;
    if (final) {
      state.phase = 'over';
      const msg = why === 'food' ? `${how}、料理を載せたまま落としました。${biz.s.name}は、料理を1回でも落とすとゲームオーバーです。`
        : `${how}、お皿を落としました(${biz.drops} 回目。${biz.s.limits.drop} 回でゲームオーバー)。`;
      finishGame(false, 'ゲームオーバー', `${msg}<br>営業の残り ${fmtLeft(biz.left)}`);
      return;
    }
    // 続ける: 落ちた物を片づけ、少しの間(立て直し)は傾きで落ちない
    for (const it of state.items) { it.mesh.parent && it.mesh.parent.remove(it.mesh); it.mark && it.mark.parent && it.mark.parent.remove(it.mark); }
    state.items = []; state.judge = new Judge(lim()); state.slideG = null; state.graceT = GRACE_SEC; state.phase = 'play';
    rerouteAfterDrop();
    fx.floatText(lost.meal ? `作り直しだ… −${lost.pts}` : `−${lost.pts}`, '#ffb3a8');
  }, final ? 2600 : 2000);
}
const GRACE_SEC = 1.5; // 落としたあと、傾きで落ちない時間(秒)

// ---- 突発イベント ----
// ホールにいる(テーブルにいる、ホールを歩いている)ときだけ起きる
const inHall = () => placeOf(run.mode === 'walk' ? run.to : run.at) === 'H';
// 突発イベント
//  put: お客さんが、テーブルの片づけ物を、まとめてお盆に載せてくる(鉄板を何枚も、など。急に重くなる)
//  grab: お盆に載っている、自分のテーブルの料理を、全部いっぺんに取っていく(急に軽くなる)。
//        自分の料理がなければ、ほかのテーブルの料理を1つ取る(作り直し)
const W_EST = { p: MASS.plate, s: MASS.salad, c: MASS.cupEmpty };
const GRAB_MAX = 15; // 「取る」で、急に変わる傾きの上限(°)
function tryEvent(type) {
  if (!inHall()) return false;
  if (type === 'put') {
    const occ = rest.occupied(); if (!occ.length) return false;
    const weight = (t) => t.dirty.p * W_EST.p + t.dirty.s * W_EST.s + t.dirty.c * W_EST.c;
    const src = rest.tables.filter((t) => t.dirty.p >= 2 || (t.dirty.p >= 1 && rest.dirtyOf(t) >= 3) || rest.dirtyOf(t) >= 4).sort((a, b) => weight(b) - weight(a));
    if (!src.length) return false;
    const tb = src[0], room = maxItems() - trayCount();
    const parts = [];
    if (tb.dirty.p) parts.push(['plates', Math.min(4, tb.dirty.p)]);
    if (tb.dirty.s) parts.push(['salad', Math.min(MAX_STACK + 3, tb.dirty.s)]);
    for (let k = 0; k < Math.min(2, tb.dirty.c); k++) parts.push(['cupEmpty', 1]);
    if (room < Math.min(2, parts.length)) return false;
    const got = { plates: 0, salad: 0, cupEmpty: 0 };
    for (const [kind, n] of parts.slice(0, room)) {
      const take = kind === 'plates' ? [n, 0, 0] : kind === 'salad' ? [0, 0, n] : [0, 1, 0];
      rest.takeDirty(tb.id, ...take);
      if (spawnItem({ kind, n, dirty: true, stray: true }, { markSec: 0.4, color: 0x8a3cc8 })) got[kind] += n;
      else { tb.dirty.p += take[0]; tb.dirty.c += take[1]; tb.dirty.s += take[2]; }
    }
    const what = [got.plates && `鉄板${got.plates}枚`, got.salad && `サラダ皿${got.salad}枚`, got.cupEmpty && `コップ${got.cupEmpty}つ`].filter(Boolean);
    if (!what.length) return false;
    const g = tb.phase === 'empty' ? { icon: '🚶', quote: lines.pick(lines.PASSERBY), who: '通りがかりの人' } : lines.guestLine('put');
    const from = tb.phase === 'empty' ? `${g.who}が ${tableName(tb.id)} の` : `${tableName(tb.id)} の${g.who}が `;
    fx.banner(g.icon, `「${g.quote}」`, `${from}${what.join('・')} をお盆に載せてきた`, 'event'); fx.flash('#a040e0'); fx.shake(0.06, 0.35); sfx.thud();
    fx.floatText(`+${what.join(' +')}`, '#e8c2ff', 0.5, 0.6, 24);
    return true;
  }
  const cand = landed().filter((i) => i.table && !i.cold && !i.swap);
  if (!cand.length) return false;
  // 自分のテーブルの料理が載っている: 全部いっぺんに取る(多いテーブルほど選ばれやすい)
  const byT = {};
  for (const it of cand) if (rest.byId(it.table).phase === 'wait') (byT[it.table] ||= []).push(it);
  const own = Object.entries(byT).sort((a, b) => b[1].length - a[1].length);
  if (own.length && (own[0][1].length >= 2 || Math.random() < 0.5)) {
    const [tid, all] = own[0];
    // いっぺんに抜ける重さで、傾きが急に変わりすぎない分だけ(支えきれる範囲。最大 GRAB_MAX°)
    const its = []; let dx = 0, dz = 0;
    for (const it of all) { const nx = dx + X0 * it.w * it.x, nz = dz + X0 * it.w * it.z; if (its.length && Math.hypot(nx, nz) > GRAB_MAX) continue; its.push(it); dx = nx; dz = nz; }
    if (Math.hypot(dx, dz) > GRAB_MAX) return false;
    for (const it of its) leave(it, () => { rest.serve(+tid); state.served++; }, 0.25); // ほぼ一瞬で、重さが抜ける
    const meals = its.filter((i) => i.kind === 'meal').length, cups = its.length - meals;
    const took = [meals && `料理${meals}皿`, cups && `飲み物${cups}杯`].filter(Boolean);
    const g = lines.guestLine('grab');
    fx.banner(g.icon, `「${g.quote}」`, `${tableName(+tid)} の${g.who}が ${took.join('・')} を持っていった`, 'event'); fx.flash('#a040e0'); sfx.swoosh();
    fx.floatText(`−${took.join(' −')}`, '#ffe08a', 0.5, 0.6, 24);
    return true;
  }
  const takers = rest.tables.filter((t) => t.phase === 'wait' || t.phase === 'eat');
  if (!takers.length) return false;
  const it = pick(cand), tb = pick(takers.filter((t) => t.id !== it.table).length ? takers.filter((t) => t.id !== it.table) : takers), what = it.kind === 'meal' ? '料理' : '飲み物';
  if (tb.id === it.table) {
    leave(it, () => { rest.serve(tb.id); state.served++; });
    const g = lines.guestLine('grab'); fx.banner(g.icon, `「${g.quote}」`, `${tableName(tb.id)} の${g.who}が 自分の${what}を持っていった`, 'event'); fx.flash('#a040e0'); sfx.swoosh(); fx.floatText(`−${what}`, '#ffe08a');
  } else {
    leave(it, () => { if (it.kind === 'meal') tb.dirty.p++; else tb.dirty.c++; rest.requeue(it.table); });
    const g = lines.guestLine('steal'); fx.banner(g.icon, `「${g.quote}」`, `${tableName(tb.id)} の${g.who}が ${tableName(it.table)} の${what}を持っていった(作り直し)`, 'event'); fx.flash('#a040e0'); sfx.swoosh(); fx.floatText(`−${what}(作り直し)`, '#ff9a8a');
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
      const out = Math.hypot(it.x, it.z) > trayS + 0.1;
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

  const sh = fx.shakeOffset(); camera.position.set(sh.x, 3.6 + sh.y, 3.9);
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
        if (p === 'business') { fx.banner('🙇', 'いらっしゃいませー!', 'お客さんが増えてきた', 'info', 2); sfx.welcome(); }
        else if (p === 'closing') { fx.banner('🔔', 'ラストオーダー', lines.pick(lines.LAST_SUB), 'bad', 2.6); fx.flash('#c2352b'); sfx.lastOrder(); }
      }
      if (inPeak() !== !!state.peakOn) { // 混む時間の始まりと終わり
        state.peakOn = inPeak();
        if (state.peakOn) { fx.cutin('ピークタイム', lines.pick(lines.PEAK_SUB), 'peak', 2.2); fx.flash('#f0a830'); sfx.peak(); }
        else if (biz.phase === 'business') { fx.banner('😮‍💨', 'ピークタイム終了', lines.pick(lines.PEAK_END_SUB), 'info', 1.8); sfx.peakEnd(); }
      }
      rest.update(dt); updateRun(dt); updateItems(dt);
      const ev = biz.dueEvent(); if (ev && tryEvent(ev)) biz.fired();
      const evs = rest.log.splice(0); view.guests(evs, rest);
    }
  }
  updateTraySize(dt);
  R = loadAngle(state.items.filter((i) => i.state === 'landed' || i.state === 'leaving'));
  if (window.__autoBalance && state.phase === 'play') setP(R.x, R.z); // テスト用: 荷重を自動で打ち消す
  const trayPk = inputMode === 'tray' ? updateTrayP() : null;
  G = tilt(R, state.P);
  if (state.phase === 'play') {
    // お盆のときは、30ms の間の最小・最大から、一瞬の傾きも判定に使う
    if (!frozen && state.graceT > 0) state.graceT -= dt; // 落としたあとの立て直し
    // お盆に何も載っていなければ、傾けても落とす物がないので、判定しない
    const empty = !state.items.some((i) => i.state === 'landed' || i.state === 'falling');
    if (empty) state.judge.dangerT = 0;
    const over = frozen || empty || state.graceT > 0 ? false : state.judge.step(G, dt, trayPk ? peakTilt(R, trayPk) : undefined);
    if (over) startFalling(G);
    else if (biz.phase === 'closed') endClear();
    if (!frozen) { // 難しさの目安: 荷重による傾き |R| の記録
      const m = mag(R), st = state.rStat;
      st.n++; st.sum += m; if (m > st.max) st.max = m; if (m >= DANGER_MIN) st.over13 += dt; if (m >= DEAD) st.over20 += dt; // 記録は、ふだんの閾値で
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
    drops: biz.drops, lostPts: state.loss.pts, avgR: +(st.sum / Math.max(1, st.n)).toFixed(1), maxR: +st.max.toFixed(1), over13s: +st.over13.toFixed(1), over20s: +st.over20.toFixed(1),
    result: state.phase === 'over' ? $('result-title').textContent : '' };
};

// ---------- 画面の表示(2D) ----------
function drawHud(R, G) {
  const m = mag(G);
  drawStatus();
  $('alert').classList.toggle('hidden', performance.now() - alertT > 3500);
  drawDest();
  $('pxv').textContent = `${state.P.x.toFixed(1)}°`; $('pzv').textContent = `${state.P.z.toFixed(1)}°`;
  const fill2 = $('barfill2');
  const Lt = lim();
  fill2.style.width = `${Math.min(100, (m / Lt.dead) * 100)}%`;
  fill2.style.background = m >= Lt.dead ? 'var(--ng)' : m >= Lt.danger ? 'var(--warn)' : 'var(--ok)';
  $('gtext').textContent = `傾き ${m.toFixed(1)}°`;
  $('dtext').textContent = state.judge.dangerT > 0 ? `危険! ${(DANGER_SEC - state.judge.dangerT).toFixed(1)} 秒` : '';
  $('hudbar').classList.toggle('danger', state.judge.dangerT > 0);
  if (settings.showDebug) $('debug').innerHTML =
    `傾き |G| = ${m.toFixed(1)}° (左右 ${G.x.toFixed(1)}° / 前後 ${G.z.toFixed(1)}°)<br>` +
    `危険域の時間 ${state.judge.dangerT.toFixed(1)} / ${DANGER_SEC} 秒<br>` +
    `荷重による傾き R = (${R.x.toFixed(1)}°, ${R.z.toFixed(1)}°)`;

  // 目標ゲージ: 赤 = R(合わせる位置)、青 = P(いまの板)。輪は R を中心にした、危険域と即ゲームオーバーの角度(ふだんは 13° と 20°)
  if (settings.showGauge) drawGauge(R);
  if (settings.showMap) drawTrayMap();
  if (settings.showRmap) drawRestaurantMap();
}
// 左上: 営業の状況(店の時刻・営業の段階・1日の進み具合・失敗の残り・提供の数)
const hudPrev = { key: '', drops: 0, lost: 0, served: 0, bussed: 0, wait: 0 };
const setText = (el, v) => { if (el.textContent !== v) el.textContent = v; };
const replay = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
const inPeak = () => { const s = biz.s, k = (biz.t - s.open) / s.business; return biz.phase === 'business' && k >= s.peak[0] && k < s.peak[1]; };
function lifeRow(id, n, lim) {
  const el = $(id), box = el.querySelector('.pips');
  if (box.childElementCount !== lim) box.innerHTML = '<i></i>'.repeat(lim);
  [...box.children].forEach((p, i) => p.classList.toggle('on', i < n));
  el.classList.toggle('near', n > 0 && n >= lim - Math.max(1, Math.round(lim / 4)));
}
function drawStatus() {
  const s = biz.s, L = s.limits;
  if (hudPrev.key !== `${s.id}/${state.gameId}`) { // ステージが変わった: 名前と、1日の帯の割合
    hudPrev.key = `${s.id}/${state.gameId}`; Object.assign(hudPrev, { drops: 0, lost: 0, served: 0, bussed: 0, wait: 0 });
    setText($('st-no'), `STAGE ${s.id}${s.tutorial ? '・練習' : ''}`); setText($('st-name'), s.name);
    $('lv-food').classList.toggle('hidden', !s.foodOut);
    const segs = document.querySelectorAll('#st-day .sg'), tot = biz.total;
    [s.open, s.business, s.closing].forEach((v, i) => { segs[i].style.width = `${(v / tot) * 100}%`; });
    $('st-peak').style.left = `${s.peak[0] * 100}%`; $('st-peak').style.width = `${(s.peak[1] - s.peak[0]) * 100}%`;
  }
  const min = biz.clock(), peak = inPeak();
  setText($('st-time'), fmtClock(min)); setText($('st-left'), fmtLeft(biz.left));
  setText($('st-icon'), min < 15 * 60 ? '☀️' : min < 17 * 60 ? '🌤️' : min < 18.5 * 60 ? '🌇' : '🌙');
  const ph = $('st-phase'), cls = peak ? 'peak' : biz.phase;
  if (ph.className !== cls) { ph.className = cls; ph.textContent = peak ? '🔥 ピークタイム' : PHASE_LABEL[biz.phase]; }
  $('status').classList.toggle('last', biz.left <= 30 && biz.phase !== 'closed');
  $('st-now').style.width = `${Math.min(100, (biz.t / biz.total) * 100)}%`;
  lifeRow('lv-drop', biz.drops, L.drop);
  if (biz.drops > hudPrev.drops) replay($('lv-drop'), 'hit');
  // スコア(いまの点。クリアの 1000 点は含まない)
  const pts = scoreOf({ served: state.served, bussed: state.bussed, clear: false, loss: state.loss }).score;
  setText($('st-score'), pts.toLocaleString()); setText($('st-lost'), state.loss.pts ? `落として −${state.loss.pts.toLocaleString()}` : '');
  if (state.loss.pts > hudPrev.lost) replay($('st-scorebox'), 'hit');
  const chip = (id, v, prev) => { const b = $(id).querySelector('b'); setText(b, String(v)); if (v > prev) replay($(id), 'bump'); };
  chip('sc-served', state.served, hudPrev.served); chip('sc-bussed', state.bussed, hudPrev.bussed);
  const wait = rest.lobby.length; chip('sc-wait', wait, hudPrev.wait); $('sc-wait').classList.toggle('alert', wait > 0);
  Object.assign(hudPrev, { drops: biz.drops, lost: state.loss.pts, served: state.served, bussed: state.bussed, wait });
}

function drawGauge(R) {
  const lv = $('level').getContext('2d'), c = 240;
  const s = 480 / 160; // キャンバスは 480px。±80° を表示(スティックの端まで)
  lv.clearRect(0, 0, 480, 480);
  lv.strokeStyle = '#ddd'; lv.lineWidth = 1; lv.beginPath(); lv.moveTo(c, 0); lv.lineTo(c, 480); lv.moveTo(0, c); lv.lineTo(480, c); lv.stroke();
  const rx = c + R.x * s, rz = c + R.z * s;
  [[lim().dead, '#c2352b'], [lim().danger, '#e29a1b']].forEach(([deg, col]) => { lv.strokeStyle = col; lv.lineWidth = 3; lv.beginPath(); lv.arc(rx, rz, deg * s, 0, Math.PI * 2); lv.stroke(); });
  lv.fillStyle = '#d33'; lv.beginPath(); lv.arc(rx, rz, 9, 0, Math.PI * 2); lv.fill();
  lv.fillStyle = '#26c'; lv.beginPath(); lv.arc(c + state.P.x * s, c + state.P.z * s, 9, 0, Math.PI * 2); lv.fill();
  lv.fillStyle = '#888'; lv.font = '32px sans-serif'; lv.fillText('右', 440, c - 10); lv.fillText('左', 6, c - 10); lv.fillText('奥', c + 10, 34); lv.fillText('手前', c + 10, 470);

  // 上から見た図: 何がどこに置かれるか
}
// 使った物の汚れ(お盆の上の図)
function grime(mp, x, y, col) {
  mp.fillStyle = col;
  for (const [dx, dy, r] of [[-12, -8, 9], [10, 6, 7], [14, -10, 5], [-4, 12, 5]]) { mp.beginPath(); mp.arc(x + dx, y + dy, r, 0, Math.PI * 2); mp.fill(); }
}
function drawTrayMap() {
  const mp = $('map').getContext('2d'), k = 210 / trayS, c = 240;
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
      mp.fillStyle = '#222'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`${tableName(it.table)}${it.cold ? ' 冷' : ''}`, x, y + 56); mp.textAlign = 'start';
    } else if (it.kind === 'plates') {
      mp.fillStyle = it.dirty ? '#6b5a44' : '#3a3a3e'; mp.strokeStyle = '#a5541f'; mp.lineWidth = 4; mp.beginPath(); mp.ellipse(x, y, 38, 28, 0, 0, Math.PI * 2); mp.fill(); mp.stroke();
      if (it.dirty) grime(mp, x, y, '#7a3416');
      mp.fillStyle = '#fff'; mp.font = 'bold 26px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n}`, x, y + 9); mp.textAlign = 'start';
    } else if (it.kind === 'salad') {
      mp.fillStyle = it.dirty ? '#e6dcc2' : '#ffffff'; mp.strokeStyle = '#3f7d36'; mp.lineWidth = 3; mp.beginPath(); mp.arc(x, y, 28, 0, Math.PI * 2); mp.fill(); mp.stroke();
      if (it.dirty) grime(mp, x, y, '#e8862e');
      mp.fillStyle = '#1f4a1a'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n}`, x, y + 8); mp.textAlign = 'start';
    } else if (it.kind === 'cook') {
      mp.fillStyle = it.dirty ? '#8a8580' : '#b8bec4'; mp.strokeStyle = '#444'; mp.lineWidth = 4; mp.beginPath(); mp.arc(x, y, 32, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#5a3a1e'; mp.fillRect(x + 30, y - 5, 34, 10); // フライパンの持ち手
      mp.fillStyle = '#fff'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n || 1}`, x, y + 8); mp.textAlign = 'start';
    } else {
      mp.fillStyle = it.kind === 'cupWater' ? '#3b8fd6' : '#fff'; mp.strokeStyle = '#555'; mp.lineWidth = 3;
      mp.beginPath(); mp.arc(x, y, 18, 0, Math.PI * 2); mp.fill(); mp.stroke();
      if (it.kind === 'cupEmpty') { mp.strokeStyle = '#d8342a'; mp.lineWidth = 4; mp.beginPath(); mp.moveTo(x + 4, y); mp.lineTo(x + 22, y - 18); mp.stroke(); } // ストロー
      if (it.table) { mp.fillStyle = '#222'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(tableName(it.table), x, y + 40); mp.textAlign = 'start'; }
    }
  }
}

// 店内の地図(右上): 自分の位置と道のり、行き先、各テーブルの状態(色・お客さん・片づけ物)
const MAPV = { x0: -20.2, x1: 20.2, z0: -11.6, z1: 14.9 }; // 地図に出す範囲(m)
const TCOL = { empty: '#ece4d3', think: '#d7ecc9', salad: '#7ccf5a', wait: '#f4b740', eat: '#9a6a44', cold: '#5fc6ea' };
function rrect(g, x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }
function drawRestaurantMap() {
  const cv = $('rmap'), dpr = Math.min(2, window.devicePixelRatio || 1), cw = cv.clientWidth || 314;
  const W = Math.round(cw * dpr), H = Math.round(W * (MAPV.z1 - MAPV.z0) / (MAPV.x1 - MAPV.x0));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d'), sc = W / (MAPV.x1 - MAPV.x0), ui = W / 314; // ui: 文字の大きさの倍率
  const X = (x) => (x - MAPV.x0) * sc, Z = (z) => (z - MAPV.z0) * sc, F = (px, w = 800) => `${w} ${px * ui * 1.35}px "Hiragino Maru Gothic ProN", sans-serif`;
  const pulse = Math.abs(Math.sin(state.t * 4));
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); g.textAlign = 'center'; g.textBaseline = 'middle';
  // 床と壁
  g.fillStyle = '#4a3624'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#f7efdd'; rrect(g, X(-14), Z(-11.2), 30 * sc, 24.6 * sc, 6 * ui); g.fill();
  g.strokeStyle = '#ecdfc4'; g.lineWidth = 1;
  for (let x = -14; x <= 16; x += 2) { g.beginPath(); g.moveTo(X(x), Z(-6.6)); g.lineTo(X(x), Z(13.4)); g.stroke(); }
  for (let z = -6; z <= 13.4; z += 2) { g.beginPath(); g.moveTo(X(-14), Z(z)); g.lineTo(X(16), Z(z)); g.stroke(); }
  // キッチンと洗い場(奥)
  g.fillStyle = '#fbe3a0'; g.fillRect(X(-14), Z(-11.2), 11 * sc, 4.4 * sc);
  g.fillStyle = '#c4e3f3'; g.fillRect(X(-3), Z(-11.2), 12 * sc, 4.4 * sc);
  g.fillStyle = '#7a5a3a'; rrect(g, X(-13), Z(-8), 9 * sc, 1.2 * sc, 2 * ui); g.fill(); rrect(g, X(-2), Z(-8), 9 * sc, 1.2 * sc, 2 * ui); g.fill();
  g.fillStyle = '#6a4a1a'; g.font = F(11); g.fillText('🍳 キッチン', X(-8.5), Z(-9.7)); g.fillStyle = '#1f4a6a'; g.fillText('🧽 洗い場', X(2.5), Z(-9.7));
  // サラダバー・窓ぎわのカウンター・レジ・入口
  g.fillStyle = rest.bar < 4 ? `rgba(124,207,90,${0.55 + 0.45 * pulse})` : '#a8d49a'; rrect(g, X(SALAD.x - SALAD.w / 2), Z(SALAD.z - SALAD.d / 2), SALAD.w * sc, SALAD.d * sc, 2 * ui); g.fill();
  g.fillStyle = '#1f4a1a'; g.font = F(8.5); g.fillText(`🥗 サラダ ${rest.bar}`, X(SALAD.x), Z(SALAD.z));
  g.fillStyle = '#9a6a44'; rrect(g, X(3.3), Z(BAR_SEAT.counterZ - BAR_SEAT.counterD / 2), 8.6 * sc, BAR_SEAT.counterD * sc, 2 * ui); g.fill();
  g.fillStyle = '#5a3f28'; rrect(g, X(13.6), Z(11.4), 2.6 * sc, 1.4 * sc, 2 * ui); g.fill(); g.fillStyle = '#fff'; g.font = F(7); g.fillText('レジ', X(14.9), Z(12.1));
  g.fillStyle = '#c8501e'; g.fillRect(X(-1.7), Z(13.1), 3.4 * sc, 0.9 * sc); g.fillStyle = '#fff'; g.font = F(7.5); g.fillText('入口', X(0), Z(13.55));
  // 店の外で待っている人(入口の右)
  const waitN = rest.lobbyPeople();
  for (let i = 0; i < Math.min(waitN, 12); i++) { g.fillStyle = '#ff8a5c'; g.beginPath(); g.arc(X(2.6 + i * 1.0), Z(14.15), 0.42 * sc, 0, Math.PI * 2); g.fill(); }
  if (rest.lobby.length) { g.fillStyle = '#ffd0b8'; g.font = F(8.5); g.textAlign = 'left'; g.fillText(`外で待ち ${rest.lobby.length}組`, X(2.2 + Math.min(waitN, 12) * 1.0), Z(14.15)); g.textAlign = 'center'; }
  // 歩いているお客さん
  for (const w of view.walkers) if (w.m.visible && w.m.position.z < 15) { g.fillStyle = w.sad ? '#8a8a8a' : '#a46ad8'; g.beginPath(); g.arc(X(w.m.position.x), Z(w.m.position.z), 0.42 * sc, 0, Math.PI * 2); g.fill(); }
  // 道のり(点線)と、このあと回る場所
  const route = [[walker.x, walker.z], ...walker.pts];
  if (route.length > 1) {
    g.strokeStyle = '#2266cc'; g.lineWidth = 2.2 * ui; g.setLineDash([4 * ui, 4 * ui]); g.lineDashOffset = -state.t * 20 * ui;
    g.beginPath(); route.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z)))); g.stroke(); g.setLineDash([]);
  }
  const legs = run.mode === 'walk' && run.legs ? run.legs : [];
  legs.forEach((id, i) => { const n = NODES[STOPS[id].node]; g.fillStyle = '#2266ccbb'; g.beginPath(); g.arc(X(n[0]), Z(n[1]), 1.0 * sc, 0, Math.PI * 2); g.fill(); g.fillStyle = '#fff'; g.font = F(8); g.fillText(String(i + 2), X(n[0]), Z(n[1]) + 0.5 * ui); });
  // テーブル
  const carriedTables = new Set(state.items.filter((i) => i.table && !i.cold).map((i) => i.table));
  const target = run.mode === 'walk' ? run.to : null;
  for (const t of TABLES) {
    const tb = rest.byId(t.id), bar = t.kind === 'counter', dirty = rest.dirtyOf(tb);
    const st = (tb.phase === 'eat' && tb.cold) || tb.phase === 'swap' ? 'cold' : tb.phase;
    const hw = bar ? 0.62 : 0.85, hl = bar ? 0.5 : t.len / 2;
    const x = X(t.x), z = Z(t.z);
    if (!bar) { g.fillStyle = '#c9a77c'; for (const sx of [-1, 1]) { rrect(g, X(t.x + sx * 1.58) - 0.28 * sc, z - hl * sc, 0.56 * sc, 2 * hl * sc, 2 * ui); g.fill(); } } // 長椅子
    else { g.fillStyle = '#c9a77c'; g.beginPath(); g.arc(x, Z(BAR_SEAT.z), 0.42 * sc, 0, Math.PI * 2); g.fill(); } // 丸椅子
    if (carriedTables.has(t.id)) { g.save(); g.shadowColor = '#ff9d00'; g.shadowBlur = 10 * ui; g.strokeStyle = '#ff9d00'; g.lineWidth = 3 * ui; rrect(g, x - (hw + 0.35) * sc, z - (hl + 0.35) * sc, 2 * (hw + 0.35) * sc, 2 * (hl + 0.35) * sc, 4 * ui); g.stroke(); g.restore(); }
    g.fillStyle = st === 'wait' ? `rgb(244,${170 + 30 * pulse},${50 + 30 * pulse})` : TCOL[st] || TCOL.think;
    g.strokeStyle = '#6f4a2a'; g.lineWidth = 1.2 * ui; rrect(g, x - hw * sc, z - hl * sc, 2 * hw * sc, 2 * hl * sc, 3 * ui); g.fill(); g.stroke();
    // お客さん(座っている人数)
    if (tb.phase !== 'empty' && tb.size) {
      g.fillStyle = '#3b2a1c';
      if (bar) { g.beginPath(); g.arc(x, Z(BAR_SEAT.z), 0.3 * sc, 0, Math.PI * 2); g.fill(); }
      else {
        const per = Math.ceil(tb.size / 2);
        for (let k = 0; k < tb.size; k++) { const side = k % 2 ? 1 : -1, j = k >> 1, zz = t.z + (per === 1 ? 0 : (j / (per - 1) - 0.5) * (t.len - 0.9)); g.beginPath(); g.arc(X(t.x + side * 1.58), Z(zz), 0.32 * sc, 0, Math.PI * 2); g.fill(); }
      }
    }
    // 名前と、料理の届いた数
    g.fillStyle = st === 'eat' ? '#fff' : '#2b2118'; g.font = F(bar ? 9 : 11);
    g.fillText(bar ? t.name.slice(1) : String(t.id), x, z - (bar ? 0 : 0.35 * sc));
    if (!bar && st === 'wait') { const os = rest.ordersOf(tb), sv = os.filter((o) => o.state === 'served').length; g.font = F(8.5); g.fillText(`${sv}/${os.length}`, x, z + 0.65 * sc); }
    else if (!bar && st === 'cold') { g.font = F(9); g.fillText('🧊', x, z + 0.7 * sc); }
    // 片づけ物(赤い丸に数)
    if (dirty > 0) { const bx = x + hw * sc, bz = z - hl * sc, r = (bar ? 0.62 : 0.85) * sc; g.fillStyle = '#d8382c'; g.beginPath(); g.arc(bx, bz, r, 0, Math.PI * 2); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.2 * ui; g.stroke(); g.fillStyle = '#fff'; g.font = F(bar ? 6.5 : 8); g.fillText(String(dirty), bx, bz + 0.3 * ui); }
    if (target === 't' + t.id) { g.strokeStyle = `rgba(216,56,44,${0.35 + 0.65 * pulse})`; g.lineWidth = 3 * ui; g.beginPath(); g.arc(x, z, (Math.max(hw, hl) + 0.9 + pulse * 0.4) * sc, 0, Math.PI * 2); g.stroke(); }
  }
  // 行き先(テーブル以外)
  if (target && !target.startsWith('t')) { const n = NODES[STOPS[target].node]; g.strokeStyle = `rgba(216,56,44,${0.35 + 0.65 * pulse})`; g.lineWidth = 3 * ui; g.beginPath(); g.arc(X(n[0]), Z(n[1]), (1.6 + pulse * 0.5) * sc, 0, Math.PI * 2); g.stroke(); }
  // 自分(進む向きの矢印)
  g.save(); g.translate(X(walker.x), Z(walker.z)); g.rotate(-walker.ry);
  g.fillStyle = '#2266cc33'; g.beginPath(); g.arc(0, 0, 2.2 * sc, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#2266cc'; g.strokeStyle = '#fff'; g.lineWidth = 2 * ui; g.beginPath(); g.moveTo(0, -1.9 * sc); g.lineTo(1.3 * sc, 1.3 * sc); g.lineTo(0, 0.6 * sc); g.lineTo(-1.3 * sc, 1.3 * sc); g.closePath(); g.fill(); g.stroke();
  g.restore(); g.textAlign = 'start'; g.textBaseline = 'alphabetic';
  setText($('rmap-kit'), `🍳 料理 ${rest.readyCount()}・汚れ器具 ${rest.cookDirty}`);
  setText($('rmap-wash'), `🧽 洗済 鉄板${rest.wash.clean} 器具${rest.wash.cleanK} 皿${rest.wash.cleanS}`);
  // 文字: いまの状態
  let label;
  if (run.msg && state.t - run.msgT < 2.5) label = run.msg;
  else if (run.mode === 'walk') label = `${hurrying() ? '🏃 早歩きで ' : ''}${STOPS[run.to].label} へ向かっています${run.legs.length ? `(あと ${run.legs.length} か所)` : ''}`;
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
window.__game = { state, sfx, menuBgm, reset, setP, run, walker, rig, rest, camera, tryEvent, selectStage, startStage, toTitle, openSettings, closeSettings, settings, get biz() { return biz; }, get paused() { return paused; } };
window.__bgm = bgm; // テスト用
requestAnimationFrame(frame);
