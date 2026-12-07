import * as THREE from './lib/three.module.js';
import { X0, DANGER_MIN, DEAD, DANGER_SEC, WEIGHT_RAMP, itemMass, ease, loadAngle, tilt, mag, Judge } from './logic.js';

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
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 60);
camera.position.set(0, 3.6, 3.9); camera.lookAt(0, 0, 0);
scene.add(new THREE.AmbientLight(0xffffff, 1.0));
const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(2.5, 5, 3); scene.add(sun);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: 0xcdb48c, roughness: 1 }));
floor.rotation.x = -Math.PI / 2; floor.position.y = -1.6; scene.add(floor);

const tray = new THREE.Group(); scene.add(tray);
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
const matPlate = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.3 });
const matCup = new THREE.MeshStandardMaterial({ color: 0xbfd9e8, roughness: 0.2, transparent: true, opacity: 0.75 });
const matWater = new THREE.MeshStandardMaterial({ color: 0x3b8fd6, roughness: 0.1 });
function makeMesh(item) {
  const g = new THREE.Group();
  if (item.kind === 'plates') {
    for (let i = 0; i < item.n; i++) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.035, 32), matPlate);
      p.position.y = 0.0175 + i * 0.04; g.add(p);
    }
  } else {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.2, 24), matCup); c.position.y = 0.1; g.add(c);
    if (item.kind === 'cupWater') { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, 0.14, 24), matWater); w.position.y = 0.08; g.add(w); }
  }
  return g;
}
const markerGeoPlate = new THREE.CircleGeometry(0.23, 32), markerGeoCup = new THREE.CircleGeometry(0.115, 32);
const markerR = (kind) => (kind === 'plates' ? 0.23 : 0.115);

// ---------- ゲームの状態 ----------
const state = {
  phase: 'ready', // ready, play, falling, over
  t: 0, served: 0, items: [], nextEvent: 1.5, judge: new Judge(),
  P: { x: 0, z: 0 }, overAt: 0, gameId: 0,
};
const MARKER_SEC = 1.2, FALL_SEC = 0.8, LEAVE_SEC = 1.0;
const FALL_HEIGHT = 1.6;

function randomPos(kind) {
  const rmax = 0.93 - markerR(kind); // お盆からはみ出さない範囲で、端まで使う
  for (let k = 0; k < 20; k++) {
    const a = Math.random() * Math.PI * 2, r = 0.3 + Math.random() * (rmax - 0.3);
    const x = r * Math.cos(a), z = r * Math.sin(a);
    if (state.items.every((o) => Math.hypot(o.x - x, o.z - z) > 0.42)) return { x, z };
  }
  return null;
}
function spawn() {
  const r = Math.random();
  const item = r < 0.5 ? { kind: 'plates', n: 1 + Math.floor(Math.random() * 3) } : r < 0.75 ? { kind: 'cupEmpty' } : { kind: 'cupWater' };
  const pos = randomPos(item.kind); if (!pos) return;
  Object.assign(item, pos, { state: 'marker', t0: state.t, mass: itemMass(item), w: 0 });
  item.mesh = makeMesh(item); item.mesh.visible = false; tray.add(item.mesh);
  item.mark = new THREE.Mesh(item.kind === 'plates' ? markerGeoPlate : markerGeoCup, new THREE.MeshBasicMaterial({ color: 0xe0301e, transparent: true }));
  item.mark.rotation.x = -Math.PI / 2; item.mark.position.set(pos.x, TRAY_TOP + 0.005, pos.z); tray.add(item.mark);
  state.items.push(item);
}
function serveOne() {
  const landed = state.items.filter((i) => i.state === 'landed' && state.t - i.landT > WEIGHT_RAMP);
  if (!landed.length) return;
  const it = landed[0]; it.state = 'leaving'; it.leaveT = state.t; playServe();
}
function scheduleEvent() {
  const active = state.items.filter((i) => i.state !== 'leaving').length;
  const level = Math.min(1, state.t / 90);                 // 時間とともに、少しずつ忙しくなる
  if (active < 2 || (active < 6 && Math.random() < 0.65 + 0.2 * level)) spawn(); else serveOne();
  state.nextEvent = state.t + (5.0 - 2.0 * level) * (0.8 + Math.random() * 0.4);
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
  state.gameId++; state.items = []; state.t = 0; state.served = 0; state.nextEvent = 1.5; state.judge = new Judge(); state.phase = 'play';
  setP(0, 0); $('center').classList.add('hidden');
}
$('start').addEventListener('click', () => { initAudio(); reset(); });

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
      if (k >= 1) { it.state = 'gone'; it.mesh.parent.remove(it.mesh); state.served++; }
    }
  }
  state.items = state.items.filter((i) => i.state !== 'gone');
}

const FLOOR_Y = -1.6;
function startFalling(G) {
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
    $('msg').innerHTML = `${state.judge.over === 'instant' ? 'お盆が大きく傾いて、お皿が落ちました。' : '危険な傾きが2秒続いて、お皿が落ちました。'}<br>生き残った時間: ${state.t.toFixed(1)} 秒 / 運んだ数: ${state.served}`;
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
        const v = new THREE.Vector3(s.vx, 0, s.vz).applyQuaternion(tray.quaternion);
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
  const dt = Math.min(0.05, (now - last) / 1000); last = now;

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
    if (state.t >= state.nextEvent) scheduleEvent();
    updateItems(dt);
  }
  R = loadAngle(state.items.filter((i) => i.state === 'landed' || i.state === 'leaving'));
  G = tilt(R, state.P);
  if (state.phase === 'play') {
    const over = state.judge.step(G, dt);
    if (over) startFalling(G);
  }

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
  $('served').textContent = `運んだ数 ${state.served}`;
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
      mp.beginPath(); mp.arc(x, y, it.kind === 'plates' ? 34 : 18, 0, Math.PI * 2); mp.fill(); continue;
    }
    if (it.kind === 'plates') {
      mp.fillStyle = '#fff'; mp.strokeStyle = '#555'; mp.lineWidth = 3; mp.beginPath(); mp.arc(x, y, 34, 0, Math.PI * 2); mp.fill(); mp.stroke();
      mp.fillStyle = '#222'; mp.font = 'bold 26px sans-serif'; mp.textAlign = 'center'; mp.fillText(`×${it.n}`, x, y + 9); mp.textAlign = 'start';
    } else {
      mp.fillStyle = it.kind === 'cupWater' ? '#3b8fd6' : '#fff'; mp.strokeStyle = '#555'; mp.lineWidth = 3;
      mp.beginPath(); mp.arc(x, y, 18, 0, Math.PI * 2); mp.fill(); mp.stroke();
    }
  }
}

window.__game = { state, reset, setP }; // テスト用
requestAnimationFrame(frame);
