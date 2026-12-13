import * as THREE from './lib/three.module.js';
import { X0, DANGER_MIN, DEAD, DANGER_SEC, WEIGHT_RAMP, itemMass, ease, loadAngle, tilt, mag, Judge } from './logic.js';
import { ROOM, NODES, TABLES, STOPS, ZONES, FLOOR_Y, routeBetween, orderStops, Walker, yawOf } from './stage.js';
import { RestaurantView } from './stage3d.js';
import { Restaurant } from './restaurant.js';
import { makeItemMesh } from './props.js';
import { Bgm } from './bgm.js';

const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;

// ---------- 音(外部ファイルは使わず、その場で作る) ----------
let actx = null;
function initAudio() { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); }
function tone(freq, dur, type = 'triangle', vol = 0.2, delay = 0) {
  if (!actx) return;
  const t = actx.currentTime + delay;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur, vol, hp, delay = 0) {
  if (!actx) return;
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
const markerGeoPlate = new THREE.CircleGeometry(0.23, 32), markerGeoCup = new THREE.CircleGeometry(0.115, 32);
const isPlate = (kind) => kind === 'plates' || kind === 'meal';
const markerR = (kind) => (isPlate(kind) ? 0.23 : 0.115);

// ---------- ゲームの状態 ----------
const state = {
  phase: 'ready', // ready, play, falling, over
  t: 0, served: 0, bussed: 0, items: [], judge: new Judge(),
  P: { x: 0, z: 0 }, overAt: 0, gameId: 0,
};
const MARKER_SEC = 1.2, FALL_SEC = 0.8, LEAVE_SEC = 1.0;
const FALL_HEIGHT = 1.6;

function randomPos(kind) {
  const rmax = 0.93 - markerR(kind); // お盆からはみ出さない範囲で、端まで使う
  for (let k = 0; k < 200; k++) {
    const a = Math.random() * Math.PI * 2, r = 0.25 + Math.random() * (rmax - 0.25);
    const x = r * Math.cos(a), z = r * Math.sin(a);
    if (state.items.every((o) => Math.hypot(o.x - x, o.z - z) > markerR(o.kind) + markerR(kind) + 0.06)) return { x, z };
  }
  return null;
}
function spawnItem(spec) {
  const item = { ...spec };
  const pos = randomPos(item.kind); if (!pos) return false;
  Object.assign(item, pos, { state: 'marker', t0: state.t, mass: itemMass(item), w: 0 });
  item.mesh = makeMesh(item); item.mesh.visible = false; tray.add(item.mesh);
  item.mark = new THREE.Mesh(isPlate(item.kind) ? markerGeoPlate : markerGeoCup, new THREE.MeshBasicMaterial({ color: 0xe0301e, transparent: true }));
  item.mark.rotation.x = -Math.PI / 2; item.mark.position.set(pos.x, TRAY_TOP + 0.005, pos.z); tray.add(item.mark);
  state.items.push(item);
  return true;
}

// ---------- ステージの進行 ----------
// 店の中(Restaurant)で、客が注文し、シェフが作り、カウンターに出来上がる。洗い場では洗った皿が溜まる。
// ウェイターは、キッチン → テーブル → 洗い場 → キッチン を歩く:
//   キッチン: 洗った皿を置き、出来上がった料理を載せる
//   テーブル: 料理を渡し、空き皿・コップを載せる(バッシング)
//   洗い場  : 空き皿を下ろし、洗い終わった皿を載せる
const LOAD_MAX = 10;     // 1回に載せる料理の数
const MAX_ITEMS = 10;    // お盆に載せる物の上限
const CLEAN_TAKE = 10;   // 洗い場から持っていく皿の枚数の上限
const MAX_STACK = 5;     // 皿を重ねる枚数の上限
const ITEM_GAP = 0.6;    // 物が1つずつ載る間隔(秒)
const START = STOPS.K;
const walker = new Walker(NODES.K, yawOf(...START.face));
const rest = new Restaurant(TABLES.map((t) => t.id));
const run = { mode: 'turn', at: 'K', to: null, next: [], tasks: [], workT: 0, settleT: 0, loading: false, loadWait: 0 };

function runReset() {
  Object.assign(walker, { x: NODES.K[0], z: NODES.K[1], ry: yawOf(...START.face), v: 0, pts: [] });
  Object.assign(run, { mode: 'turn', at: 'K', to: null, next: [], tasks: [], workT: 0, settleT: 0, loading: false, loadWait: 0 });
  Object.assign(rest, new Restaurant(TABLES.map((t) => t.id))); rest.seed();
}
const trayCount = () => state.items.filter((i) => i.state !== 'leaving').length;
const landed = () => state.items.filter((i) => i.state === 'landed');
function leave(it, after) { if (it.state !== 'landed') return; it.state = 'leaving'; it.leaveT = state.t; playServe(); if (after) after(it); }

function beginWork(name) {
  run.at = name; run.mode = 'work'; run.workT = 0; run.settleT = 0; run.tasks = []; run.loading = false; run.loadWait = 0;
  if (name === 'K') {
    // 洗った皿を置く → 出来上がった料理を載せる
    landed().filter((i) => i.clean).forEach((it, k) => run.tasks.push({ at: 0.3 + k * 0.35, fn: () => leave(it, () => rest.restock(it.n)) }));
    run.tasks.push({ at: 0.3 + landed().filter((i) => i.clean).length * 0.35 + 0.5, fn: () => { run.loading = true; } });
  } else if (name === 'W') {
    const dirty = landed().filter((i) => i.dirty);
    dirty.forEach((it, k) => run.tasks.push({ at: 0.3 + k * 0.35, fn: () => leave(it, () => { if (it.kind === 'plates') { rest.dropDirty(it.n); state.bussed += it.n; } else state.bussed++; }) }));
    // 洗い終わった皿を、上限まで載せる
    run.tasks.push({ at: 0.3 + dirty.length * 0.35 + 1.2, fn: () => {
      let n = Math.min(CLEAN_TAKE, rest.wash.clean), k = 0;
      while (n > 0 && trayCount() + k < MAX_ITEMS) {
        const m = Math.min(MAX_STACK, n); rest.takeClean(m); n -= m;
        run.tasks.push({ at: run.workT + 0.1 + k * ITEM_GAP, fn: () => { if (!spawnItem({ kind: 'plates', n: m, clean: true })) rest.wash.clean += m; } }); k++;
      }
    } });
  } else {
    const tid = STOPS[name].table, tb = rest.byId(tid);
    run.tasks.push({ at: 0.3, fn: () => landed().filter((i) => i.table === tid).forEach((it) => leave(it, () => { rest.serve(tid); state.served++; })) });
    // 空き皿・コップを載せる
    run.tasks.push({ at: 1.5, fn: () => {
      let p = tb.dirty.p, c = tb.dirty.c, k = 0;
      while ((p > 0 || c > 0) && trayCount() + k < MAX_ITEMS) {
        const spec = p > 0 ? { kind: 'plates', n: Math.min(MAX_STACK, p), dirty: true } : { kind: 'cupEmpty', dirty: true };
        const used = spec.kind === 'plates' ? [spec.n, 0] : [0, 1];
        run.tasks.push({ at: run.workT + 0.1 + k * ITEM_GAP, fn: () => { if (spawnItem(spec)) rest.takeDirty(tid, used[0], used[1]); } });
        p -= used[0]; c -= used[1]; k++;
      }
    } });
  }
}

// キッチンで、運べる料理があるか(なければ、できるのを待つ)
function tryLoad(dt) {
  const ready = rest.readyCount(), other = rest.dirtyTables().length > 0 || rest.wash.clean > 0;
  if (!ready && !other) return;                         // 運ぶ物がなにもない: 料理ができるまで待つ
  if (ready > 0 && ready < LOAD_MAX && rest.cookingCount() > 0 && run.loadWait < 1.0) { run.loadWait += dt; return; } // もう少しでできる料理を、少し待つ
  run.loading = false;
  const list = rest.takeReady(Math.min(LOAD_MAX, MAX_ITEMS - trayCount()));
  list.forEach((o, i) => run.tasks.push({ at: run.workT + 0.1 + i * ITEM_GAP, fn: () => { if (!spawnItem({ kind: o.kind, table: o.table })) rest.putBack(o); } }));
}
const settled = () => state.items.every((i) => i.state === 'landed' && state.t - i.landT >= WEIGHT_RAMP);

function updateRun(dt) {
  if (run.mode === 'turn') {
    if (walker.turnTo(yawOf(...STOPS[run.at].face), dt)) beginWork(run.at);
  } else if (run.mode === 'work') {
    run.workT += dt;
    while (run.tasks.length && run.workT >= run.tasks[0].at) run.tasks.shift().fn();
    if (run.loading && !run.tasks.length) tryLoad(dt);
    if (!run.tasks.length && !run.loading && settled()) { run.settleT += dt; if (run.settleT >= 0.6) depart(); } else run.settleT = 0;
  } else if (run.mode === 'walk') {
    if (walker.update(dt)) { run.mode = 'turn'; run.at = run.to; }
  }
}
function depart() {
  if (run.at === 'K') { // 次に回るテーブル: 料理を渡すテーブルと、空き皿のあるテーブル
    const carried = [...new Set(landed().filter((i) => i.table).map((i) => i.table))];
    const extra = rest.dirtyTables().filter((id) => !carried.includes(id)).slice(0, Math.max(0, 6 - carried.length));
    run.next = [...orderStops([...carried, ...extra]), 'W', 'K'];
  }
  const to = run.next.shift();
  run.to = to; run.mode = 'walk';
  walker.go(routeBetween(run.at, to));
}

// ---------- 入力 ----------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { setP(0, 0); e.preventDefault(); return; }
  if (e.code.startsWith('Arrow')) { keys.add(e.code); e.preventDefault(); }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
const STICK_MAX = 45; // スティックを端まで倒したときの板の傾き(°)
function setP(x, z) { state.P.x = Math.max(-STICK_MAX, Math.min(STICK_MAX, x)); state.P.z = Math.max(-STICK_MAX, Math.min(STICK_MAX, z)); updateKnob(); }
const stickEl = $('stick'), knobEl = $('knob');
let stickActive = false, stickVec = { x: 0, y: 0 };
function updateKnob() {
  const r = stickEl.clientWidth / 2 - 28;
  knobEl.style.transform = `translate(${(state.P.x / STICK_MAX) * r}px, ${(state.P.z / STICK_MAX) * r}px)`;
}
function stickFromPointer(e) {
  const rc = stickEl.getBoundingClientRect(), r = rc.width / 2 - 28;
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
$('showgauge').addEventListener('change', (e) => { $('gaugebox').style.display = e.target.checked ? '' : 'none'; });

function reset() {
  for (const it of state.items) { it.mesh.parent && it.mesh.parent.remove(it.mesh); it.mark && it.mark.parent && it.mark.parent.remove(it.mark); }
  state.gameId++; state.items = []; state.t = 0; state.served = 0; state.bussed = 0; state.judge = new Judge(); state.phase = 'play'; runReset(); rig.position.set(NODES.K[0], 0, NODES.K[1]); rig.rotation.y = walker.ry;
  setP(0, 0); $('center').classList.add('hidden');
}
const bgm = new Bgm();
$('bgmon').addEventListener('change', (e) => { bgm.setOn(e.target.checked); });
$('bgmvol').addEventListener('input', (e) => { bgm.setVolume(e.target.value / 100); });
$('start').addEventListener('click', () => { initAudio(); reset(); bgm.running = true; bgm.start(actx); });

// ---------- 更新 ----------
function updateItems(dt) {
  for (const it of state.items) {
    const age = state.t - it.t0;
    if (it.state === 'marker') {
      it.mark.material.opacity = 0.35 + 0.65 * Math.abs(Math.sin(age * Math.PI * 3));
      if (age >= MARKER_SEC) { it.state = 'falling'; it.t1 = state.t; it.mesh.visible = true; }
    }
    if (it.state === 'falling') {
      const k = Math.min(1, (state.t - it.t1) / FALL_SEC);
      it.mesh.position.set(it.x, TRAY_TOP + (1 - k * k) * FALL_HEIGHT, it.z);
      if (k >= 1) { it.state = 'landed'; it.landT = state.t; it.mark.visible = false; playPlace(); }
    }
    if (it.state === 'landed') {
      it.mesh.position.set(it.x, TRAY_TOP, it.z);
      it.w = it.mass * ease((state.t - it.landT) / WEIGHT_RAMP);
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

function startFalling(G) {
  bgm.running = false; bgm.stop();
  state.phase = 'falling'; state.overAt = state.t; state.broke = false;
  const gid = state.gameId;
  for (const it of state.items) {
    if (it.mark) it.mark.visible = false;
    if (it.state === 'marker' || it.state === 'falling' || it.state === 'gone') { it.mesh.visible = false; it.slide = null; continue; }
    // お盆の面(お盆の座標)の上を、傾きに沿って滑る。縁を越えたら、そのまま落ちる
    it.slide = { vx: 0, vz: 0, free: false };
    it.spin = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(3);
  }
  state.slideG = { x: G.x, z: G.z };
  setTimeout(() => { if (gid === state.gameId && !state.broke) { state.broke = true; playBreak(); } }, 2200);
  setTimeout(() => {
    if (gid !== state.gameId) return;
    state.phase = 'over';
    $('title').textContent = 'ゲームオーバー';
    $('msg').innerHTML = `${state.judge.over === 'instant' ? 'お盆が大きく傾いて、お皿が落ちました。' : '危険な傾きが2秒続いて、お皿が落ちました。'}<br>生き残った時間: ${state.t.toFixed(1)} 秒 / 提供 ${state.served} / 下膳 ${state.bussed}`;
    $('start').textContent = 'もう一度';
    $('center').classList.remove('hidden');
  }, 2600);
}

function updateFalling(dt) {
  const G = state.slideG;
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

  // キーボード
  const sp = 40 * dt;
  if (state.phase === 'play') {
    readGamepad();
    if (keys.has('ArrowRight')) setP(state.P.x + sp, state.P.z);
    if (keys.has('ArrowLeft')) setP(state.P.x - sp, state.P.z);
    if (keys.has('ArrowDown')) setP(state.P.x, state.P.z + sp);
    if (keys.has('ArrowUp')) setP(state.P.x, state.P.z - sp);
  }

  let G = { x: 0, z: 0 }, R = { x: 0, z: 0 };
  if (state.phase === 'play') {
    state.t += dt;
    rest.update(dt);
    updateRun(dt);
    updateItems(dt);
  }
  R = loadAngle(state.items.filter((i) => i.state === 'landed' || i.state === 'leaving'));
  if (window.__autoBalance && state.phase === 'play') setP(R.x, R.z); // テスト用: 荷重を自動で打ち消す
  G = tilt(R, state.P);
  if (state.phase === 'play') {
    const over = state.judge.step(G, dt);
    if (over) startFalling(G);
  }

  rig.position.set(walker.x, 0, walker.z); rig.rotation.y = walker.ry;
  view.sync(rest, state.t);

  // お盆の傾き(右が下がる = 左右の傾きが正、手前が下がる = 前後の傾きが正)
  const vx = Math.max(-70, Math.min(70, G.x)), vz = Math.max(-70, Math.min(70, G.z));
  if (state.phase !== 'falling' && state.phase !== 'over') tray.rotation.set(vz * DEG, 0, -vx * DEG);

  // 落下中の物
  if (state.phase === 'falling' || state.phase === 'over') updateFalling(dt);

  renderer.render(scene, camera);
  drawHud(R, G);
  last = now;
  requestAnimationFrame(frame);
}

// ---------- 画面の表示(2D) ----------
function drawHud(R, G) {
  const m = mag(G);
  $('time').textContent = `${state.t.toFixed(1)} 秒`;
  $('served').textContent = `提供 ${state.served} / 下膳 ${state.bussed}`;
  $('pxv').textContent = `${state.P.x.toFixed(1)}°`; $('pzv').textContent = `${state.P.z.toFixed(1)}°`;
  const fill = $('barfill'), fill2 = $('barfill2');
  fill2.style.width = `${Math.min(100, (m / DEAD) * 100)}%`;
  fill2.style.background = m >= DEAD ? 'var(--ng)' : m >= DANGER_MIN ? 'var(--warn)' : 'var(--ok)';
  $('gtext').textContent = `傾き ${m.toFixed(1)}°`;
  $('dtext').textContent = state.judge.dangerT > 0 ? `危険! ${(DANGER_SEC - state.judge.dangerT).toFixed(1)} 秒` : '';
  $('hudbar').classList.toggle('danger', state.judge.dangerT > 0);
  fill.style.width = `${Math.min(100, (m / DEAD) * 100)}%`;
  fill.style.background = m >= DEAD ? 'var(--ng)' : m >= DANGER_MIN ? 'var(--warn)' : 'var(--ok)';
  $('status').innerHTML =
    `傾き |G| = ${m.toFixed(1)}° (左右 ${G.x.toFixed(1)}° / 前後 ${G.z.toFixed(1)}°)<br>` +
    `危険域の時間 ${state.judge.dangerT.toFixed(1)} / ${DANGER_SEC} 秒<br>` +
    `荷重による傾き R = (${R.x.toFixed(1)}°, ${R.z.toFixed(1)}°)`;

  // 目標ゲージ: 赤 = R(合わせる位置)、青 = P(いまの板)。輪は R を中心にした 13° と 20°
  const lv = $('level').getContext('2d');
  const s = 480 / 72, c = 240; // キャンバスは 480px。±36° を表示
  lv.clearRect(0, 0, 480, 480);
  lv.strokeStyle = '#ddd'; lv.lineWidth = 1; lv.beginPath(); lv.moveTo(c, 0); lv.lineTo(c, 480); lv.moveTo(0, c); lv.lineTo(480, c); lv.stroke();
  const rx = c + R.x * s, rz = c + R.z * s;
  [[DEAD, '#c2352b'], [DANGER_MIN, '#e29a1b']].forEach(([deg, col]) => { lv.strokeStyle = col; lv.lineWidth = 3; lv.beginPath(); lv.arc(rx, rz, deg * s, 0, Math.PI * 2); lv.stroke(); });
  lv.fillStyle = '#d33'; lv.beginPath(); lv.arc(rx, rz, 9, 0, Math.PI * 2); lv.fill();
  lv.fillStyle = '#26c'; lv.beginPath(); lv.arc(c + state.P.x * s, c + state.P.z * s, 9, 0, Math.PI * 2); lv.fill();
  lv.fillStyle = '#888'; lv.font = '32px sans-serif'; lv.fillText('右', 440, c - 10); lv.fillText('左', 6, c - 10); lv.fillText('奥', c + 10, 34); lv.fillText('手前', c + 10, 470);

  // 上から見た図: 何がどこに置かれるか
  const mp = $('map').getContext('2d'), k = 210;
  mp.clearRect(0, 0, 480, 480);
  mp.fillStyle = '#e9d3b0'; mp.beginPath(); mp.arc(c, c, k, 0, Math.PI * 2); mp.fill();
  mp.strokeStyle = '#8a5a2b'; mp.lineWidth = 4; mp.stroke();
  mp.fillStyle = '#888'; mp.font = '32px sans-serif'; mp.fillText('奥', c - 16, 34); mp.fillText('手前', c - 32, 470); mp.fillText('左', 6, c + 10); mp.fillText('右', 440, c + 10);
  mp.fillStyle = '#e0b48f'; mp.beginPath(); mp.arc(c, c, 16, 0, Math.PI * 2); mp.fill();
  for (const it of state.items) {
    const x = c + it.x * k, y = c + it.z * k;
    if (it.state === 'marker') {
      mp.fillStyle = `rgba(224,48,30,${0.3 + 0.7 * Math.abs(Math.sin((state.t - it.t0) * Math.PI * 3))})`;
      mp.beginPath(); mp.arc(x, y, isPlate(it.kind) ? 34 : 18, 0, Math.PI * 2); mp.fill(); continue;
    }
    if (it.kind === 'meal') {
      mp.fillStyle = '#fff'; mp.strokeStyle = '#a5541f'; mp.lineWidth = 5; mp.beginPath(); mp.arc(x, y, 34, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#6b3a22'; mp.beginPath(); mp.arc(x - 6, y, 16, 0, Math.PI * 2); mp.fill();
      mp.fillStyle = '#222'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`T${it.table}`, x, y + 48); mp.textAlign = 'start';
    } else if (it.kind === 'plates') {
      mp.fillStyle = '#fff'; mp.strokeStyle = '#555'; mp.lineWidth = 3; mp.beginPath(); mp.arc(x, y, 34, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#222'; mp.font = 'bold 26px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n}`, x, y + 9); mp.textAlign = 'start';
    } else {
      mp.fillStyle = it.kind === 'cupWater' ? '#3b8fd6' : '#fff'; mp.strokeStyle = '#555'; mp.lineWidth = 3;
      mp.beginPath(); mp.arc(x, y, 18, 0, Math.PI * 2); mp.fill(); mp.stroke();
      if (it.table) { mp.fillStyle = '#222'; mp.font = 'bold 24px sans-serif'; mp.textAlign = 'center'; mp.fillText(`T${it.table}`, x, y + 40); mp.textAlign = 'start'; }
    }
  }
  drawRestaurantMap();
}

// 店内の地図(右上): 自分の位置、行き先、運んでいる注文のテーブル
function drawRestaurantMap() {
  const cv = $('rmap'), g = cv.getContext('2d'), sc = cv.width / (ROOM.x1 - ROOM.x0);
  const X = (x) => (x - ROOM.x0) * sc, Z = (z) => (z - ROOM.z0) * sc;
  g.clearRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#f6efdc'; g.fillRect(0, 0, cv.width, cv.height);
  const zr = (c, z) => { g.fillStyle = c; g.fillRect(X(z.x0), Z(z.z0), (z.x1 - z.x0) * sc, (z.z1 - z.z0) * sc); };
  zr('#f0d36a99', ZONES.kitchen); zr('#7fc0e499', ZONES.wash); zr('#c9835a55', ZONES.hall);
  g.fillStyle = '#7a5a3a'; g.fillRect(X(-13), Z(-8), 9 * sc, 1.2 * sc); g.fillRect(X(-2), Z(-8), 9 * sc, 1.2 * sc); // カウンター
  g.fillStyle = '#b8412e'; g.fillRect(X(-1.7), Z(13.4), 3.4 * sc, 0.6 * sc); // 入口
  g.fillStyle = '#555'; g.font = `bold ${1.9 * sc}px sans-serif`; g.textAlign = 'center';
  g.fillText('キッチン', X(-11), Z(-11)); g.fillText('洗い場', X(3), Z(-11)); g.fillText('入口', X(0), Z(12.6));
  const carriedTables = new Set(state.items.filter((i) => i.table).map((i) => i.table));
  const target = run.mode === 'walk' ? run.to : null;
  for (const t of TABLES) {
    const tb = rest.byId(t.id), carried = carriedTables.has(t.id), isTarget = target === 't' + t.id;
    g.fillStyle = carried ? '#e0a23a' : tb.phase === 'wait' ? '#f3d9a0' : '#b98552'; g.strokeStyle = isTarget ? '#c2352b' : '#6f4a2a'; g.lineWidth = isTarget ? 3 : 1;
    g.fillRect(X(t.x) - 2.2 * sc, Z(t.z) - 1.3 * sc, 4.4 * sc, 2.6 * sc); g.strokeRect(X(t.x) - 2.2 * sc, Z(t.z) - 1.3 * sc, 4.4 * sc, 2.6 * sc);
    g.fillStyle = '#2b2118'; g.font = `bold ${2.4 * sc}px sans-serif`; g.fillText(String(t.id), X(t.x), Z(t.z) + 0.85 * sc);
    const dirty = tb.dirty.p + tb.dirty.c;
    if (dirty > 0) { g.fillStyle = '#c2352b'; g.beginPath(); g.arc(X(t.x) + 2.0 * sc, Z(t.z) - 1.1 * sc, 1.1 * sc, 0, Math.PI * 2); g.fill(); g.fillStyle = '#fff'; g.font = `bold ${1.5 * sc}px sans-serif`; g.fillText(String(dirty), X(t.x) + 2.0 * sc, Z(t.z) - 0.6 * sc); }
    g.font = `bold ${1.9 * sc}px sans-serif`;
  }
  g.fillStyle = '#2b2118'; g.font = `bold ${1.6 * sc}px sans-serif`;
  g.fillText(`料理 ${rest.readyCount()}`, X(-8.5), Z(-4.4)); g.fillText(`洗済 ${rest.wash.clean}`, X(4), Z(-4.4));
  g.font = `bold ${1.9 * sc}px sans-serif`;
  // 行き先(点滅)
  const dest = run.mode === 'walk' ? run.to : (run.next && run.next[0]);
  if (dest) {
    const n = NODES[STOPS[dest].node];
    g.strokeStyle = `rgba(194,53,43,${0.4 + 0.6 * Math.abs(Math.sin(state.t * 4))})`; g.lineWidth = 3;
    g.beginPath(); g.arc(X(n[0]), Z(n[1]), 2.2 * sc, 0, Math.PI * 2); g.stroke();
  }
  // 自分(三角形が進む向き)
  g.save(); g.translate(X(walker.x), Z(walker.z)); g.rotate(-walker.ry);
  g.fillStyle = '#26c'; g.beginPath(); g.moveTo(0, -2.2 * sc); g.lineTo(1.5 * sc, 1.6 * sc); g.lineTo(-1.5 * sc, 1.6 * sc); g.closePath(); g.fill();
  g.restore(); g.textAlign = 'start';
  // 次の行き先の文字
  const seq = [run.mode === 'walk' ? run.to : null, ...run.next].filter(Boolean);
  const label = run.mode === 'work' ? `${STOPS[run.at].label}で作業中` : `行き先: ${seq.slice(0, 3).map((n) => STOPS[n].label).join(' → ')}`;
  if ($('route').textContent !== label) $('route').textContent = label;
}

window.__game = { state, reset, setP, run, walker, rig, rest, camera };
window.__bgm = bgm; // テスト用
requestAnimationFrame(frame);
