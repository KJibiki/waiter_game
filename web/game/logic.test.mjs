import assert from 'node:assert/strict';
import { loadAngle, tilt, mag, Judge, itemMass, ease, MASS, X0 } from './logic.js';

// 右端にお皿2枚: R.x = 2 × 重さ × X0。その分だけ右を上げると G = 0
{
  const R = loadAngle([{ w: itemMass({ kind: 'plates', n: 2 }), x: 1, z: 0 }]);
  assert.equal(R.x, 2 * MASS.plate * X0); assert.equal(R.z, 0);
  const G = tilt(R, { x: R.x, z: 0 });
  assert.equal(mag(G), 0);
  // 何もしないと、右が R.x だけ下がる(20°を超えれば即ゲームオーバー)
  assert.equal(tilt(R, { x: 0, z: 0 }).x, R.x);
}
// 端ほど重い: 中心の半分の位置なら、半分の傾き
{
  const a = loadAngle([{ w: 2, x: 1, z: 0 }]);
  const b = loadAngle([{ w: 2, x: 0.5, z: 0 }]);
  assert.equal(a.x, 2 * b.x);
}
// 前後: 手前(z > 0)の荷重は R.z が正
{
  const R = loadAngle([{ w: 1, x: 0, z: 1 }]);
  assert.equal(R.z, 5);
}
// 即ゲームオーバー: 20° 以上
{
  const j = new Judge();
  assert.equal(j.step({ x: 19.9, z: 0 }, 0.1), null);
  assert.equal(j.step({ x: 20, z: 0 }, 0.1), 'instant');
}
// 瞬間的な最大値でも、即ゲームオーバー
{
  const j = new Judge();
  assert.equal(j.step({ x: 5, z: 0 }, 0.03, 25), 'instant');
}
// 前後左右を合わせた大きさで判定する(14° と 14° → 約19.8°: 危険域、20°未満)
{
  const j = new Judge();
  const G = { x: 14, z: 14 };
  assert.ok(mag(G) > 13 && mag(G) < 20);
  assert.equal(j.step(G, 1.0), null);
  assert.equal(j.step(G, 1.0), 'danger'); // 合計2秒
}
// 危険域は、13° を下回るとリセットされる
{
  const j = new Judge();
  j.step({ x: 15, z: 0 }, 1.5);
  j.step({ x: 12.9, z: 0 }, 0.1);
  assert.equal(j.dangerT, 0);
  assert.equal(j.step({ x: 15, z: 0 }, 1.5), null);
  assert.equal(j.step({ x: 15, z: 0 }, 0.6), 'danger');
}
// ease は 0〜1 に収まる
assert.equal(ease(-1), 0); assert.equal(ease(2), 1); assert.equal(ease(0.5), 0.5);
// ステージごとの閾値(練習のステージは、ゆるい)
{
  const j = new Judge({ danger: 17, dead: 27 });
  assert.equal(j.step({ x: 22, z: 0 }, 0.1), null);
  assert.equal(j.step({ x: 0, z: 27 }, 0.1), 'instant');
  const k = new Judge({ danger: 17, dead: 27 });
  for (let i = 0; i < 25; i++) k.step({ x: 18, z: 0 }, 0.1);
  assert.equal(k.over, 'danger');
}
console.log('logic tests passed');
