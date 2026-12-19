import assert from 'node:assert/strict';
import { parsePacket, encodePacket, anglesFromAccel, applyAxis, calibStats, applyZero, peakTilt, LinkStats, SimTray, CALIB_MOVE_DEG } from './tray.js';
import { tilt, mag } from './logic.js';

const near = (a, b, eps = 0.02, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} ≠ ${b}`);

// ---- parsePacket: Arduino と同じ並び(リトルエンディアン、0.01°単位) ----
{
  // Arduino 側のテストで確かめたバイト列(seq=65535, x=-12.34, z=5.67, minX=-20, maxX=1, minZ=0, maxZ=9)
  const bytes = [0xff, 0xff, 0x2e, 0xfb, 0x37, 0x02, 0x30, 0xf8, 0x64, 0x00, 0x00, 0x00, 0x84, 0x03];
  const p = parsePacket(new DataView(new Uint8Array(bytes).buffer));
  assert.deepEqual(p, { seq: 65535, x: -12.34, z: 5.67, minX: -20, maxX: 1, minZ: 0, maxZ: 9 });
}
{
  const v = { seq: 42, x: 10.5, z: -3.25, minX: -1, maxX: 45, minZ: -60, maxZ: 0.01 };
  assert.deepEqual(parsePacket(encodePacket(v)), v);
  assert.throws(() => parsePacket(new DataView(new ArrayBuffer(8))));
}

// ---- anglesFromAccel: 仕様書 §2.1 の表 ----
for (const [a, x, z] of [
  [[0, 0, 1], 0, 0],
  [[0.1736, 0, 0.9848], 10, 0],
  [[-0.1736, 0, 0.9848], -10, 0],
  [[0, 0.3420, 0.9397], 0, 20],
  [[0, -0.3420, 0.9397], 0, -20],
  [[0.1736, 0.3420, 0.9231], 10, 20],
]) {
  const r = anglesFromAccel(...a);
  near(r.x, x, 0.05, `P.x ${a}`); near(r.z, z, 0.05, `P.z ${a}`);
}

// ---- applyAxis: 入れ替え・反転 ----
{
  const v = { x: 3, z: -5, minX: 1, maxX: 4, minZ: -6, maxZ: -2, seq: 7 };
  assert.deepEqual(applyAxis(v, {}), v);
  assert.deepEqual(applyAxis(v, { flipX: true }), { ...v, x: -3, minX: -4, maxX: -1 });
  assert.deepEqual(applyAxis(v, { flipZ: true }), { ...v, z: 5, minZ: 2, maxZ: 6 });
  assert.deepEqual(applyAxis(v, { swap: true }), { ...v, x: -5, z: 3, minX: -6, maxX: -2, minZ: 1, maxZ: 4 });
  // 入れ替えてから反転
  assert.deepEqual(applyAxis(v, { swap: true, flipX: true }), { ...v, x: 5, z: 3, minX: 2, maxX: 6, minZ: 1, maxZ: 4 });
  // 最小 ≤ 最大 が保たれる
  for (const cfg of [{ flipX: true }, { flipZ: true }, { swap: true, flipX: true, flipZ: true }]) {
    const o = applyAxis(v, cfg);
    assert.ok(o.minX <= o.x && o.x <= o.maxX && o.minZ <= o.z && o.z <= o.maxZ, JSON.stringify(cfg));
  }
}

// ---- ゼロ点補正 ----
{
  const s = calibStats([{ x: 1, z: -1 }, { x: 2, z: -0.5 }, { x: 3, z: 0 }]);
  near(s.x, 2, 1e-9); near(s.z, -0.5, 1e-9);
  assert.equal(s.rangeX, 2); assert.equal(s.moved, true);   // 2° > 1.5°
  const still = calibStats([{ x: 5, z: 1 }, { x: 5 + CALIB_MOVE_DEG, z: 1 }]);
  assert.equal(still.moved, false);                         // ちょうど 1.5° はやり直さない
  assert.equal(calibStats([{ x: 0, z: 0 }, { x: 0, z: 1.6 }]).moved, true); // 前後だけ動いた
  assert.equal(calibStats([]).moved, true);                 // 何も届かなければ、やり直し
}
{
  const p = applyZero({ x: 11, z: -4, minX: 9, maxX: 70, minZ: -5, maxZ: -3 }, { x: 1, z: -1 }, 60);
  assert.deepEqual(p, { x: 10, z: -3, minX: 8, maxX: 60, minZ: -4, maxZ: -2 });
}

// ---- 一瞬の傾き: 4つの角の最大 ----
{
  const R = { x: 5, z: 0 };
  const P = { minX: 5, maxX: 5, minZ: 0, maxZ: 0 };
  assert.equal(peakTilt(R, P), 0);
  // 30ms の間に、一瞬だけ左右が −20° まで振れた
  const P2 = { minX: -20, maxX: 5, minZ: -1, maxZ: 1 };
  near(peakTilt(R, P2), mag(tilt(R, { x: -20, z: 1 })), 1e-9);
  assert.ok(peakTilt(R, P2) >= 25);
}

// ---- 受信の集計 ----
{
  const st = new LinkStats();
  let t = 0;
  for (let s = 0; s < 34; s++) { st.feed(s, t); t += 30; }
  st.feed(40, t + 70); // 34〜39 の6つが欠けた、100ms あいた
  const g = st.get(t + 70);
  assert.equal(g.lost, 6);
  near(g.lossPct, 6 / 41 * 100, 1e-9);
  assert.equal(g.maxGapMs, 100);
  assert.ok(g.rate >= 30 && g.rate <= 35, `rate ${g.rate}`);
  // seq の一周(65535 → 0)は欠けではない
  const w = new LinkStats(); w.feed(65535, 0); w.feed(0, 30);
  assert.equal(w.get(30).lost, 0);
}

// ---- SimTray: 同じ形のインターフェースで、パケットが届く ----
{
  const sim = new SimTray({ connectMs: 10, noise: 0 });
  const states = [];
  sim.on('state', (s) => states.push(s));
  let n = 0;
  sim.on('data', () => n++);
  sim.setTarget(10, -5);
  await sim.connect();
  assert.equal(sim.state, 'connected');
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(n >= 5, `受信 ${n}`);
  const L = sim.latest;
  near(L.x, 10 + sim.offset.x, 0.3, 'sim x'); near(L.z, -5 + sim.offset.z, 0.3, 'sim z');
  assert.ok(L.minX <= L.x && L.x <= L.maxX);
  // 通知が止まると lost、戻ると connected
  sim.drop(500);
  await new Promise((r) => setTimeout(r, 420));
  assert.equal(sim.state, 'lost');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sim.state, 'connected');
  await sim.sendCommand(0x02);
  assert.deepEqual(sim.commands, [0x02]);
  sim.disconnect();
  assert.equal(sim.state, 'idle');
  assert.deepEqual(states, ['connecting', 'connected', 'lost', 'connected', 'idle']);
}

console.log('tray.test.mjs: ok');
