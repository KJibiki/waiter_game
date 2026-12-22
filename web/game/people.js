// 人の 3D の形(スタッフとお客さん)。前は +z。
// 寸法はメートルで作り、全体を SCALE 倍する(店の物の大きさに合わせる。テーブルの高さ 1.1 ≒ 0.73m)。
// 立っている人は原点が足もと、座っている人(seated)は原点が座面。
// 動かせる関節: userData.armL / armR(肩。rotation.x で前後)、elbowL / elbowR(ひじ)、legL / legR(股)、kneeL / kneeR(ひざ)
import * as THREE from './lib/three.module.js';

const SCALE = 1.5;
export const SKINS = [0xf2cfae, 0xe8b992, 0xd6a077, 0xb57a52, 0xf7dcc4, 0x8d5a3b];
export const SHIRTS = [0x3f6fa8, 0xb8483a, 0x4f8f5a, 0x7d55a0, 0xe0b43a, 0x3d4250, 0xd77892, 0xeeeae0, 0x2f7f86, 0x6a8fc8, 0x9b2f4a];
export const PANTS = [0x2f3e5c, 0x22252b, 0x8a7a62, 0x4b4f57, 0x3b5a86, 0x5a4636];
export const HAIRS = [0x241810, 0x3e2a1a, 0x151515, 0x7a5a32, 0x5c5c5c, 0xa8743a, 0x2a1e16];
const SHOES = [0x2a2420, 0x4a3426, 0xe8e8e8, 0x1d1d22];

// 材質は色ごとに使い回す
const mats = new Map();
function mat(color, rough = 0.8, extra = {}) {
  const k = `${color}|${rough}|${extra.metalness || 0}`;
  if (!mats.has(k)) mats.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, ...extra }));
  return mats.get(k);
}
// 形も使い回す
const G = {
  shoe: new THREE.CapsuleGeometry(0.045, 0.16, 4, 10).rotateX(Math.PI / 2).scale(1.1, 0.75, 1),
  thigh: new THREE.CapsuleGeometry(0.068, 0.3, 4, 12),
  shin: new THREE.CapsuleGeometry(0.056, 0.32, 4, 12),
  pelvis: new THREE.CapsuleGeometry(0.1, 0.1, 4, 14).rotateZ(Math.PI / 2),
  torso: new THREE.CylinderGeometry(0.165, 0.13, 0.46, 20),
  chest: new THREE.SphereGeometry(0.17, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2),
  shoulder: new THREE.SphereGeometry(0.058, 12, 10),
  neck: new THREE.CylinderGeometry(0.045, 0.05, 0.1, 12),
  head: new THREE.SphereGeometry(0.115, 24, 18),
  eye: new THREE.SphereGeometry(0.019, 10, 8),
  pupil: new THREE.SphereGeometry(0.011, 8, 6),
  brow: new THREE.BoxGeometry(0.04, 0.008, 0.01),
  nose: new THREE.ConeGeometry(0.016, 0.04, 8),
  mouth: new THREE.TorusGeometry(0.022, 0.005, 6, 12, Math.PI),
  ear: new THREE.SphereGeometry(0.026, 10, 8),
  hairCap: new THREE.SphereGeometry(0.124, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.6),
  fringe: new THREE.SphereGeometry(0.06, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(1.5, 0.55, 0.9),
  hairBack: new THREE.SphereGeometry(0.126, 20, 12, Math.PI * 0.6, Math.PI * 0.8, Math.PI * 0.3, Math.PI * 0.42), // 後ろ頭と、耳の上
  hairLong: new THREE.CapsuleGeometry(0.1, 0.16, 4, 12),
  bun: new THREE.SphereGeometry(0.055, 12, 10),
  upper: new THREE.CapsuleGeometry(0.042, 0.2, 4, 10),
  fore: new THREE.CapsuleGeometry(0.04, 0.19, 4, 10),
  hand: new THREE.SphereGeometry(0.045, 10, 8),
  collar: new THREE.TorusGeometry(0.06, 0.018, 6, 16),
  button: new THREE.SphereGeometry(0.011, 6, 6),
  apron: new THREE.BoxGeometry(0.3, 0.5, 0.015),
  apronTop: new THREE.BoxGeometry(0.22, 0.2, 0.015),
  toque: new THREE.CylinderGeometry(0.115, 0.105, 0.17, 18),
  toquePuff: new THREE.SphereGeometry(0.14, 16, 12),
  scarfWrap: new THREE.SphereGeometry(0.128, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.5),
  kerchief: new THREE.ConeGeometry(0.05, 0.08, 4),
};

// opts: shirt, skin, hair, pants, shoes, hairStyle('short' | 'long' | 'bun' | 'crop'), hat('chef'), apron(色 or true), scarf(色), seated, sleeves('long' | 'short'), gloves(色)
export function makePerson(opts) {
  const { shirt, skin, hair, seated = false, hat = null, scarf = null } = opts;
  const pants = opts.pants ?? PANTS[0], shoes = opts.shoes ?? SHOES[0];
  const style = opts.hairStyle ?? (opts.bun ? 'bun' : 'short');
  const sleeves = opts.sleeves ?? 'short';
  const apronColor = opts.apron === true ? 0xf4f4f2 : opts.apron || null;
  const mShirt = mat(shirt, 0.85), mSkin = mat(skin, 0.6), mHair = mat(hair, 0.7), mPants = mat(pants, 0.9), mShoe = mat(shoes, 0.5);
  const mHand = opts.gloves ? mat(opts.gloves, 0.4) : mSkin;
  const add = (parent, geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); parent.add(o); return o; };

  const outer = new THREE.Group();
  const g = new THREE.Group(); g.scale.setScalar(SCALE); outer.add(g);
  const HIP = 0.86;
  const body = new THREE.Group(); g.add(body);
  if (seated) body.position.y = 0.1 - HIP; // 腰が座面に乗る

  // 脚: 股 → もも → ひざ → すね → 靴
  const legs = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(sx * 0.09, HIP, 0); body.add(hip);
    add(hip, G.thigh, mPants, 0, -0.2, 0);
    const knee = new THREE.Group(); knee.position.set(0, -0.42, 0); hip.add(knee);
    add(knee, G.shin, mPants, 0, -0.2, 0);
    add(knee, G.shoe, mShoe, 0, -0.41, 0.04);
    if (seated) { hip.rotation.x = -Math.PI / 2; knee.rotation.x = Math.PI / 2; }
    legs.push({ hip, knee });
  }
  add(body, G.pelvis, mPants, 0, HIP + 0.02, 0).scale.set(1, 1, 0.85);

  // 胴体: 上着(胸と肩を丸く)、首、えり
  const torso = add(body, G.torso, mShirt, 0, HIP + 0.3, 0); torso.scale.z = 0.66;
  add(body, G.chest, mShirt, 0, HIP + 0.53, 0).scale.set(1, 0.32, 0.66);
  for (const sx of [-1, 1]) add(body, G.shoulder, mShirt, sx * 0.165, HIP + 0.52, 0);
  add(body, G.neck, mSkin, 0, HIP + 0.6, 0);
  if (!hat && !apronColor) add(body, G.collar, mat(0xffffff, 0.8), 0, HIP + 0.56, 0.005).rotation.x = Math.PI / 2;
  if (apronColor) { // 腰から下の前掛けと、胸当て
    const mA = mat(apronColor, 0.9);
    add(body, G.apron, mA, 0, HIP - 0.13, 0.105);
    if (hat !== 'chef') add(body, G.apronTop, mA, 0, HIP + 0.25, 0.1);
  }
  if (hat === 'chef') { // コックコート: 2列のボタンと、首のスカーフ
    for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) add(body, G.button, mat(0x333333, 0.4), sx * 0.06, HIP + 0.42 - k * 0.09, 0.098);
    add(body, G.kerchief, mat(0xc0392b, 0.8), 0, HIP + 0.53, 0.07).rotation.x = Math.PI;
  }

  // 頭: 顔(目・まゆ・鼻・口・耳)と髪
  const head = new THREE.Group(); head.position.set(0, HIP + 0.76, 0); body.add(head);
  add(head, G.head, mSkin, 0, 0, 0).scale.set(0.92, 1.06, 0.96);
  for (const sx of [-1, 1]) {
    add(head, G.eye, mat(0xffffff, 0.3), sx * 0.04, 0.012, 0.096);
    add(head, G.pupil, mat(0x1e1a18, 0.3), sx * 0.04, 0.012, 0.112);
    const b = add(head, G.brow, mHair, sx * 0.042, 0.045, 0.104); b.rotation.z = sx * -0.12;
    add(head, G.ear, mSkin, sx * 0.105, 0.0, -0.005).scale.set(0.45, 1, 0.75);
  }
  const nose = add(head, G.nose, mat(skin, 0.6), 0, -0.012, 0.116); nose.rotation.x = Math.PI / 2;
  const mouth = add(head, G.mouth, mat(0x9a4a44, 0.6), 0, -0.042, 0.1); mouth.rotation.z = Math.PI;
  if (hat === 'chef') {
    add(head, G.hairCap, mHair, 0, 0.01, -0.01).rotation.x = -0.5;
    add(head, G.toque, mat(0xffffff, 0.9), 0, 0.15, -0.005);
    add(head, G.toquePuff, mat(0xffffff, 0.9), 0, 0.27, -0.005).scale.set(1, 0.65, 1);
  } else if (scarf) {
    add(head, G.scarfWrap, mat(scarf, 0.9), 0, 0.012, -0.012).rotation.x = -0.4;
    add(head, G.bun, mat(scarf, 0.9), 0, 0.04, -0.12);
  } else {
    add(head, G.hairCap, mHair, 0, 0.012, -0.01).rotation.x = -0.5; // 額を出して、後ろへ流す
    add(head, G.fringe, mHair, 0, 0.078, 0.07).rotation.x = -0.35;  // 前髪
    if (style !== 'crop') add(head, G.hairBack, mHair, 0, 0.0, -0.004);
    if (style === 'long') add(head, G.hairLong, mHair, 0, -0.13, -0.06).scale.set(1.1, 1, 0.55);
    if (style === 'bun') add(head, G.bun, mHair, 0, 0.07, -0.11);
  }

  // 腕: 肩 → 上腕 → ひじ → 前腕 → 手
  const arms = [];
  for (const sx of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(sx * 0.2, HIP + 0.5, 0); body.add(sh);
    add(sh, G.upper, mShirt, 0, -0.13, 0);
    const el = new THREE.Group(); el.position.set(0, -0.27, 0); sh.add(el);
    add(el, G.fore, sleeves === 'long' ? mShirt : mSkin, 0, -0.12, 0);
    add(el, G.hand, mHand, 0, -0.27, 0.005).scale.set(0.8, 1.15, 0.6);
    sh.rotation.z = sx * 0.06;
    if (seated) { sh.rotation.x = -0.45; el.rotation.x = -1.0; } else el.rotation.x = -0.15;
    arms.push({ sh, el });
  }

  Object.assign(outer.userData, {
    armL: arms[0].sh, armR: arms[1].sh, elbowL: arms[0].el, elbowR: arms[1].el,
    legL: legs[0].hip, legR: legs[1].hip, kneeL: legs[0].knee, kneeR: legs[1].knee,
  });
  return outer;
}

// お客さん(番号から、服・髪・肌を決める)
export function makeGuest(i, seated = false) {
  const r = (k, n) => Math.abs(Math.floor(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453)) % n;
  const styles = ['short', 'short', 'long', 'bun', 'crop', 'long'];
  return makePerson({
    shirt: SHIRTS[r(1, SHIRTS.length)], skin: SKINS[r(2, SKINS.length)], hair: HAIRS[r(3, HAIRS.length)],
    pants: PANTS[r(4, PANTS.length)], shoes: SHOES[r(5, SHOES.length)], hairStyle: styles[r(6, styles.length)],
    sleeves: r(7, 3) === 0 ? 'long' : 'short', seated,
  });
}

// 歩く動き(phase は歩いた距離など)
export function walkPose(p, phase) {
  const u = p.userData, a = Math.sin(phase);
  u.legL.rotation.x = a * 0.5; u.legR.rotation.x = -a * 0.5;
  u.kneeL.rotation.x = Math.max(0, -a) * 0.7; u.kneeR.rotation.x = Math.max(0, a) * 0.7;
  u.armL.rotation.x = -a * 0.45; u.armR.rotation.x = a * 0.45;
}
