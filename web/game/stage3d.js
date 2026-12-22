// 店内の 3D(床、壁、キッチン、洗い場、ボックス席、人)と、店の状態(Restaurant)に合わせた見た目の更新
import * as THREE from './lib/three.module.js';
import { ROOM, TABLES, FLOOR_Y, KITCHEN, WASH, COUNTER_Z, COUNTER_TOP, BOOTH, ZONES, SALAD, OUTSIDE, guestPath } from './stage.js';
import { makeItemMesh, setPelletHot } from './props.js';
import { SLOTS, CLEAN_MAX } from './restaurant.js';

const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });

function textTexture(text, w, h, { font = 'bold 120px sans-serif', color = '#5a4630', bg = null } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.fillStyle = color; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 6);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ---- 人(簡単な形): 前は +z。seated なら、原点が座面 ----
const SKINS = [0xf0c8a0, 0xe5b48a, 0xd39b73, 0xf6d6b8];
const SHIRTS = [0x4a7fb5, 0xc2543b, 0x5a9a5a, 0x8a5aa8, 0xd4a030, 0x4a4a5a, 0xd0708a];
const HAIRS = [0x2a1d12, 0x4a3020, 0x1b1b1b, 0x8a6a3a, 0x6a6a6a];
function makePerson({ shirt, skin, hair, hat = null, apron = false, seated = false, bun = false, scarf = null }) {
  const g = new THREE.Group();
  const shirtM = std(shirt), skinM = std(skin, { roughness: 0.7 });
  const baseY = seated ? 0 : 0.9;
  if (!seated) for (const sx of [-0.17, 0.17]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.9, 0.3), std(0x35384a)); l.position.set(sx, 0.45, 0); g.add(l); }
  else for (const sx of [-0.17, 0.17]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.9), std(0x35384a)); l.position.set(sx, 0.12, 0.45); g.add(l); }
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.33, 0.5, 6, 14), shirtM); torso.position.y = baseY + 0.58; g.add(torso);
  if (apron) { const a = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.7, 0.08), std(0xf4f4f4)); a.position.set(0, baseY + 0.5, 0.3); g.add(a); }
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 16), skinM); head.position.y = baseY + 1.45; g.add(head);
  const hairM = new THREE.Mesh(new THREE.SphereGeometry(0.31, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.62), std(hair)); hairM.position.set(0, baseY + 1.47, -0.03); g.add(hairM);
  for (const sx of [-0.1, 0.1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), std(0x1a1a1a)); e.position.set(sx, baseY + 1.47, 0.27); g.add(e); }
  if (bun) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 12), std(hair)); b.position.set(0, baseY + 1.82, -0.12); g.add(b); }
  if (scarf) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.325, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), std(scarf)); s.position.set(0, baseY + 1.5, -0.02); g.add(s); }
  if (hat === 'chef') {
    const h1 = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.25, 0.3, 20), std(0xffffff)); h1.position.y = baseY + 1.88; g.add(h1);
    const h2 = new THREE.Mesh(new THREE.SphereGeometry(0.31, 16, 12), std(0xffffff)); h2.position.y = baseY + 2.1; h2.scale.y = 0.7; g.add(h2);
  }
  // 腕(右腕は動かせる)
  const arms = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group(); pivot.position.set(sx * 0.42, baseY + 0.98, 0);
    const a = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.7, 10), shirtM); a.position.y = -0.33; pivot.add(a);
    const hnd = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), skinM); hnd.position.y = -0.7; pivot.add(hnd);
    if (seated) pivot.rotation.x = -0.9;
    g.add(pivot); arms.push(pivot);
  }
  g.userData.armL = arms[0]; g.userData.armR = arms[1];
  return g;
}

// 折れ線の道に沿って d だけ進んだ点と、その向き。道の終わりを越えたら null
const pathLen = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };
function pointAt(pts, d) {
  for (let i = 1; i < pts.length; i++) {
    const [x0, z0] = pts[i - 1], [x1, z1] = pts[i], L = Math.hypot(x1 - x0, z1 - z0);
    if (d <= L) { const k = L ? d / L : 0; return { x: x0 + (x1 - x0) * k, z: z0 + (z1 - z0) * k, dx: x1 - x0, dz: z1 - z0 }; }
    d -= L;
  }
  return null;
}

export class RestaurantView {
  constructor(scene) {
    this.root = new THREE.Group(); scene.add(this.root);
    const root = this.root;
    const add = (m) => { root.add(m); return m; };
    const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return add(m); };
    const cyl = (rt, rb, h, mat, x, y, z, seg = 32) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat); m.position.set(x, y, z); return add(m); };
    const decal = (w, d, x, z, tex) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, FLOOR_Y + 0.02, z); return add(m);
    };

    // 床: 市松模様のタイル(歩いているのが分かるように)
    const W = ROOM.x1 - ROOM.x0, D = ROOM.z1 - ROOM.z0;
    const tc = document.createElement('canvas'); tc.width = tc.height = 128;
    const tg = tc.getContext('2d'); tg.fillStyle = '#d8c4a0'; tg.fillRect(0, 0, 128, 128);
    tg.fillStyle = '#cdb68e'; tg.fillRect(0, 0, 64, 64); tg.fillRect(64, 64, 64, 64);
    const tt = new THREE.CanvasTexture(tc); tt.colorSpace = THREE.SRGBColorSpace; tt.wrapS = tt.wrapT = THREE.RepeatWrapping; tt.repeat.set(W / 4, D / 4); tt.anisotropy = 4;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: tt, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, FLOOR_Y, 0); add(floor);
    const zone = (color, w, d, x, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.set(x, FLOOR_Y + 0.01, z); add(m); };
    const Zr = (c, z) => zone(c, z.x1 - z.x0, z.z1 - z.z0, (z.x0 + z.x1) / 2, (z.z0 + z.z1) / 2);
    Zr(0xf0d36a, ZONES.kitchen); Zr(0x7fc0e4, ZONES.wash); Zr(0xc9835a, ZONES.hall);
    decal(5, 1.6, -8, -3.6, textTexture('キッチン', 512, 160));
    decal(5, 1.6, 0.5, -3.6, textTexture('洗い場', 512, 160));
    decal(5, 1.6, 0, 9.0, textTexture('ホール', 512, 160));
    decal(4, 2, 0, 12.2, textTexture('入口', 384, 192, { bg: '#b8412e', color: '#ffffff' }));
    decal(4.4, 1.2, SALAD.x, 8.3, textTexture('サラダバー', 512, 150, { color: '#2f6b2a' }));

    // 壁
    const wall = std(0xe9dcc0), base = std(0x8a6a4a);
    const H = 8, cy = FLOOR_Y + H / 2;
    box(W + 0.8, H, 0.4, wall, 0, cy, ROOM.z0 - 0.2);
    // 手前の壁: 入口(ガラス戸)と、その右の大きな窓。外で並んでいるお客さんが見える
    const zf = ROOM.z1 + 0.2, glass = new THREE.MeshStandardMaterial({ color: 0xcfe8f5, roughness: 0.1, transparent: true, opacity: 0.25, depthWrite: false });
    box(ROOM.x1 + 0.4 - 15, H, 0.4, wall, (15 + ROOM.x1 + 0.4) / 2, cy, zf);             // 窓の右
    box(-1.7 - (ROOM.x0 - 0.4), H, 0.4, wall, (ROOM.x0 - 0.4 - 1.7) / 2, cy, zf);        // 入口の左
    box(16.7, H - 4.4, 0.4, wall, (-1.7 + 15) / 2, FLOOR_Y + 4.4 + (H - 4.4) / 2, zf);   // 入口と窓の上
    box(13, 0.9, 0.4, wall, (2 + 15) / 2, FLOOR_Y + 0.45, zf);                           // 窓の下
    box(0.3, 4.4, 0.4, wall, 1.85, FLOOR_Y + 2.2, zf);                                   // 入口と窓の間の柱
    box(13, 3.5, 0.06, glass, (2 + 15) / 2, FLOOR_Y + 0.9 + 1.75, zf);                   // 窓ガラス
    box(0.4, H, D, wall, ROOM.x0 - 0.2, cy, 0); box(0.4, H, D, wall, ROOM.x1 + 0.2, cy, 0);
    box(W, 0.5, 0.1, base, 0, FLOOR_Y + 0.25, ROOM.z0 + 0.05); for (const sx of [-1, 1]) box(ROOM.x1 - 1.7, 0.5, 0.1, base, sx * (ROOM.x1 + 1.7) / 2, FLOOR_Y + 0.25, ROOM.z1 - 0.05); // 入口はあける
    box(0.1, 0.5, D, base, ROOM.x0 + 0.05, FLOOR_Y + 0.25, 0); box(0.1, 0.5, D, base, ROOM.x1 - 0.05, FLOOR_Y + 0.25, 0);

    // 奥の壁ぎわの、1本のカウンター(左がキッチン、右が洗い場)
    const counterMat = std(0x7a5a3a), steel = std(0xb8bec4, { roughness: 0.4, metalness: 0.5 }), CH = 1.3;
    for (const [x0, x1] of [[KITCHEN.x0, KITCHEN.x1], [WASH.x0, WASH.x1]]) {
      box(x1 - x0, CH, 1.2, counterMat, (x0 + x1) / 2, FLOOR_Y + CH / 2, COUNTER_Z);
      box(x1 - x0 + 0.05, 0.06, 1.25, steel, (x0 + x1) / 2, FLOOR_Y + CH + 0.03, COUNTER_Z);
    }
    box(0.3, 4.6, 6.2, std(0xd9ccb0), -3, FLOOR_Y + 2.3, -10.9); // キッチンと洗い場の仕切り
    // キッチンの奥: コンロ(奥の壁ぎわ)と、料理を温める明かり
    for (const c of KITCHEN.chefs) {
      box(2.6, CH, 0.9, steel, c.x, FLOOR_Y + CH / 2, -13.2);
      for (const dx of [-0.6, 0.6]) cyl(0.25, 0.25, 0.04, std(0x222222), c.x + dx, FLOOR_Y + CH + 0.02, -13.2, 20);
    }
    box(9.5, 0.12, 0.9, new THREE.MeshBasicMaterial({ color: 0xffcf70 }), (KITCHEN.x0 + KITCHEN.x1) / 2, COUNTER_TOP + 1.7, COUNTER_Z);
    // 洗い場: シンク(カウンターの上)と、奥の洗い台
    box(2.2, 0.08, 0.9, std(0x5aa9d6, { roughness: 0.3 }), WASH.sinkX, COUNTER_TOP + 0.04, COUNTER_Z);
    box(3.4, CH, 0.9, steel, WASH.lady.x + 1.5, FLOOR_Y + CH / 2, -13.2);

    // 手前の入口・レジ・待合の椅子・植木・窓
    for (const sx of [-1, 1]) box(0.3, 4.4, 0.34, std(0x8a5a2b), sx * 1.55, FLOOR_Y + 2.2, ROOM.z1 + 0.2); // 入口の枠
    box(3.4, 0.3, 0.34, std(0x8a5a2b), 0, FLOOR_Y + 4.25, ROOM.z1 + 0.2);
    box(2.8, 4.1, 0.06, new THREE.MeshStandardMaterial({ color: 0xbfe0f0, roughness: 0.1, transparent: true, opacity: 0.3, depthWrite: false }), 0, FLOOR_Y + 2.05, ROOM.z1 + 0.2); // ガラス戸
    box(5, CH, 1.3, counterMat, 12.5, FLOOR_Y + CH / 2, 11.2); box(5.05, 0.06, 1.35, steel, 12.5, FLOOR_Y + CH + 0.03, 11.2);
    box(0.9, 0.5, 0.6, std(0x333a44), 13.5, COUNTER_TOP + 0.3, 11.2);
    box(4, 0.5, 1.0, std(0x6e2f22), -12, FLOOR_Y + 0.25, 12.8); box(4, 0.9, 0.2, std(0x6e2f22), -12, FLOOR_Y + 0.85, 13.4);
    for (const px of [-15.5, 15.5, -18, 18]) { cyl(0.45, 0.35, 0.8, std(0x9a6a44), px, FLOOR_Y + 0.4, 12.6, 16); const f = new THREE.Mesh(new THREE.SphereGeometry(0.8, 14, 12), std(0x3f8a45)); f.position.set(px, FLOOR_Y + 1.5, 12.6); add(f); }
    for (const z of [1, 8]) for (const sx of [-1, 1]) box(0.1, 2.4, 5, new THREE.MeshBasicMaterial({ color: 0xcfe8f5 }), sx * (ROOM.x1 - 0.1), FLOOR_Y + 3.0, z);

    // カウンターに出る料理(出来上がり)
    this.slots = KITCHEN.slotsX.slice(0, SLOTS).map((x) => {
      const g = new THREE.Group(); g.position.set(x, COUNTER_TOP + 0.06, COUNTER_Z);
      const meal = makeItemMesh({ kind: 'meal' }), cup = makeItemMesh({ kind: 'cupWater' });
      meal.scale.setScalar(1.6); cup.scale.setScalar(1.8); g.add(meal, cup); meal.visible = cup.visible = false; root.add(g);
      return { meal, cup };
    });
    // 洗い場: 洗う前の皿の山(シンク)と、洗い済みの皿(カウンター)
    this.sinkPlates = [];
    for (let i = 0; i < 10; i++) { const p = makeItemMesh({ kind: 'plates', n: 1, dirty: true }); p.scale.setScalar(1.5); p.position.set(WASH.sinkX + (i % 2 ? 0.45 : -0.45), COUNTER_TOP + 0.1 + Math.floor(i / 2) * 0.07, COUNTER_Z + (i % 2) * 0.05); root.add(p); p.visible = false; this.sinkPlates.push(p); }
    this.cleanSpots = WASH.cleanX.map((x) => {
      const g = new THREE.Group(); g.position.set(x, COUNTER_TOP + 0.06, COUNTER_Z); root.add(g);
      const ps = [0, 1].map((k) => { const p = makeItemMesh({ kind: 'plates', n: 1 }); p.scale.setScalar(1.5); p.position.y = k * 0.07; g.add(p); p.visible = false; return p; });
      return ps;
    });

    // サラダバー(入口の近く): カウンター、皿の山、野菜の鉢
    {
      const sx = SALAD.x, sz = SALAD.z, topY = FLOOR_Y + 1.1;
      box(SALAD.w, 1.1, SALAD.d, std(0x5b8a4a), sx, FLOOR_Y + 0.55, sz); box(SALAD.w + 0.06, 0.06, SALAD.d + 0.06, steel, sx, topY + 0.03, sz);
      box(SALAD.w, 0.9, 0.06, new THREE.MeshStandardMaterial({ color: 0xcfe8f5, transparent: true, opacity: 0.35, roughness: 0.1 }), sx, topY + 0.55, sz - 0.2);
      const bowlMat = std(0xffffff), foods = [0x5aa845, 0xd6402e, 0xf2c230, 0x8cbf4a, 0xe8741c, 0x9a5ab0];
      foods.forEach((c, i) => {
        const bx = sx - SALAD.w / 2 + 0.55 + i * 0.7, bz = sz + 0.22;
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.2, 0.14, 20), bowlMat); bowl.position.set(bx, topY + 0.13, bz); add(bowl);
        const food = new THREE.Mesh(new THREE.SphereGeometry(0.23, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), std(c)); food.position.set(bx, topY + 0.19, bz); add(food);
      });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.8), new THREE.MeshBasicMaterial({ map: textTexture('サラダバー', 512, 160, { color: '#ffffff', bg: '#3f7d36' }) }));
      sign.position.set(sx, topY + 1.95, sz - 0.1); sign.rotation.y = 0; add(sign);
      this.barStacks = [];
      for (let i = 0; i < 6; i++) {
        const g = new THREE.Group(); g.position.set(sx - SALAD.w / 2 + 0.55 + i * 0.7, topY + 0.06, sz - 0.3); root.add(g);
        const ps = []; for (let k = 0; k < 6; k++) { const p = makeItemMesh({ kind: 'salad', n: 1 }); p.scale.setScalar(1.4); p.position.y = k * 0.042; p.visible = false; g.add(p); ps.push(p); }
        this.barStacks.push(ps);
      }
    }
    // キッチン: 使い終わった調理器具の山(カウンターの端)
    this.cookDirty = [0, 1, 2, 3, 4, 5].map((i) => { const p = makeItemMesh({ kind: 'cook', dirty: true }); p.scale.setScalar(1.25); p.position.set(-4.8 + (i % 2) * 0.5, COUNTER_TOP + 0.06, COUNTER_Z + (Math.floor(i / 2) - 1) * 0.36); p.visible = false; root.add(p); return p; });
    // 洗い場: 洗う前の調理器具、洗い終わった調理器具、洗う前のサラダ皿、洗い済みのサラダ皿
    this.cookQ = [0, 1, 2, 3, 4, 5].map((i) => { const p = makeItemMesh({ kind: 'cook', dirty: true }); p.scale.setScalar(1.1); p.position.set(-1.8 + (i % 2) * 0.38, COUNTER_TOP + 0.06, COUNTER_Z + (Math.floor(i / 2) - 1) * 0.34); p.visible = false; root.add(p); return p; });
    this.cookClean = [0, 1, 2].map((i) => { const p = makeItemMesh({ kind: 'cook' }); p.scale.setScalar(1.1); p.position.set(-1.0, COUNTER_TOP + 0.06, COUNTER_Z + (i - 1) * 0.34); p.visible = false; root.add(p); return p; });
    const saladStack = (x, z, dirty) => Array.from({ length: 14 }, (_, k) => { const p = makeItemMesh({ kind: 'salad', n: 1, dirty }); p.scale.setScalar(1.4); p.position.set(x, COUNTER_TOP + 0.04 + k * 0.042, z); p.visible = false; root.add(p); return p; });
    this.saladQ = saladStack(0.5, COUNTER_Z, true);
    this.saladClean = saladStack(6.6, COUNTER_Z, false);

    // 人: シェフ2人、洗い場の人
    const apronWhite = 0xf2f2f2;
    this.chefs = KITCHEN.chefs.map((c, i) => {
      const p = makePerson({ shirt: apronWhite, skin: SKINS[i], hair: HAIRS[i], hat: 'chef', apron: true });
      p.position.set(c.x, FLOOR_Y, c.z); p.rotation.y = 0; root.add(p); return p;
    });
    this.washer = makePerson({ shirt: 0xc86a8a, skin: SKINS[1], hair: 0x7a7a82, apron: true, bun: true, scarf: 0x6a5ab0 });
    this.washer.position.set(WASH.lady.x, FLOOR_Y, WASH.lady.z); this.washer.rotation.y = 0; root.add(this.washer);
    // 店の外: 歩道。席が空くのを待つお客さんは、入口の右側に1列で並ぶ(入口のほうを向く)
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.x1 - ROOM.x0 + 12, 7), std(0xa9a49a, { roughness: 1 }));
    walk.rotation.x = -Math.PI / 2; walk.position.set(0, FLOOR_Y - 0.01, ROOM.z1 + 3.6); add(walk);
    this.makeGuest = (i) => makePerson({ shirt: SHIRTS[(i * 3 + 1) % SHIRTS.length], skin: SKINS[i % SKINS.length], hair: HAIRS[(i * 2) % HAIRS.length], bun: i % 4 === 1 });
    this.lobby = [];
    for (let i = 0; i < 16; i++) {
      const w = this.makeGuest(i);
      w.position.set(1.6 + i * 0.85, FLOOR_Y, OUTSIDE.z + (i % 2) * 0.25); w.rotation.y = -Math.PI / 2; root.add(w); this.lobby.push(w);
    }
    // 歩いているお客さん(入ってくる人・帰る人)。使い回す
    this.walkers = []; this.walkPool = []; this.guestN = 0;

    // ボックス席: テーブルを2つの長椅子ではさむ。お客さんと、テーブルの上の皿
    const topMat = std(0xb98552), legMat = std(0x6f4a2a), benchMat = std(0x8a3b2a), backMat = std(0x6e2f22);
    const topY = -0.5;
    this.tables = {};
    for (const t of TABLES) {
      const g = new THREE.Group(); g.position.set(t.x, FLOOR_Y, t.z); root.add(g);
      const top = new THREE.Mesh(new THREE.BoxGeometry(BOOTH.tableW, 0.1, BOOTH.tableL), topMat); top.position.y = topY - FLOOR_Y - 0.05; g.add(top);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, topY - FLOOR_Y - 0.1, 12), legMat); leg.position.y = (topY - FLOOR_Y - 0.1) / 2; g.add(leg);
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: textTexture(String(t.id), 128, 128, { font: 'bold 100px sans-serif', color: '#4a2f16', bg: '#f0d9b0' }) }));
      lab.rotation.x = -Math.PI / 2; lab.position.set(0, topY - FLOOR_Y + 0.01, 0); g.add(lab);
      const seatH = BOOTH.seatTop - FLOOR_Y;
      for (const sx of [-1, 1]) {
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.85, seatH - 0.06, BOOTH.tableL), std(0x4a2218)); base.position.set(sx * BOOTH.benchX, (seatH - 0.06) / 2, 0); g.add(base);
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, BOOTH.tableL), benchMat); seat.position.set(sx * BOOTH.benchX, seatH - 0.06, 0); g.add(seat);
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.95, BOOTH.tableL), backMat); back.position.set(sx * BOOTH.backX, seatH + 0.45, 0); g.add(back);
      }
      // お客さん(2〜4人)
      const seats = [];
      for (const sx of [-1, 1]) for (const z of [-0.65, 0.65]) seats.push([sx, z]);
      const people = [0, 3, 1, 2].map((i) => seats[i]).map(([sx, z]) => {
        const p = makePerson({ shirt: SHIRTS[Math.floor(Math.random() * SHIRTS.length)], skin: SKINS[Math.floor(Math.random() * SKINS.length)], hair: HAIRS[Math.floor(Math.random() * HAIRS.length)], seated: true, bun: Math.random() < 0.15 });
        p.position.set(sx * BOOTH.benchX, seatH, z); p.rotation.y = -sx * Math.PI / 2; g.add(p);
        return p;
      });
      // テーブルの上: 食べている料理と、汚れた皿・コップ
      const ty = topY - FLOOR_Y;
      const eatMeal = makeItemMesh({ kind: 'meal' }), eatCup = makeItemMesh({ kind: 'cupWater' });
      eatMeal.scale.setScalar(1.7); eatCup.scale.setScalar(1.8); eatMeal.position.set(0.0, ty, -0.3); eatCup.position.set(0.0, ty, -0.3); eatMeal.visible = eatCup.visible = false; g.add(eatMeal, eatCup);
      const dirtyP = [0, 1].flatMap((lv) => [[-0.35, -0.9], [0.35, -0.9], [-0.35, 0.9], [0.35, 0.9]].map(([x, z]) => { const p = makeItemMesh({ kind: 'plates', n: 1, dirty: true }); p.scale.setScalar(1.7); p.position.set(x, ty + lv * 0.07, z); p.visible = false; g.add(p); return p; }));
      const dirtyC = [[0.0, 0.9], [0.0, -0.95]].map(([x, z]) => { const c = makeItemMesh({ kind: 'cupEmpty' }); c.scale.setScalar(1.8); c.position.set(x, ty, z); c.visible = false; g.add(c); return c; });
      // 注文を待っているしるし(テーブルの上のベル。点滅する)
      const bellMat = new THREE.MeshBasicMaterial({ color: 0xff9a1e });
      const bell = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), bellMat); bell.position.set(0.5, ty + 0.0, 0.0); bell.visible = false; g.add(bell);
      const sp = bell;
      const spots = [[-0.55, -0.45], [0.55, -0.45], [-0.55, 0.45], [0.55, 0.45]];
      const saladIn = spots.map(([x, z]) => { const p = makeItemMesh({ kind: 'salad', n: 1 }); p.scale.setScalar(1.6); p.position.set(x, ty, z); p.visible = false; g.add(p); return p; });
      const saladDirty = spots.map(([x, z]) => { const p = makeItemMesh({ kind: 'salad', n: 1, dirty: true }); p.scale.setScalar(1.6); p.position.set(x, ty, z); p.visible = false; g.add(p); return p; });
      this.tables[t.id] = { eatMeal, eatCup, dirtyP, dirtyC, saladIn, saladDirty, bubble: sp, people };
    }
  }

  clearGuests() { for (const w of this.walkers) { w.m.visible = false; this.walkPool.push(w.m); } this.walkers = []; }
  // お客さんの出来事(restaurant.js の log): 来店 = 外の列から席へ歩く、帰る = 席から外へ、待ちきれない = 列から去る
  guests(evs, rest) {
    const speed = 3.4;
    for (const e of evs) {
      let pts;
      if (e.type === 'seat') pts = guestPath(e.table);
      else if (e.type === 'leave') pts = guestPath(e.table).reverse().concat([[-6, OUTSIDE.z + 1.4], [-24, OUTSIDE.z + 1.4]]);
      else if (e.type === 'walkout') pts = [[1.6, OUTSIDE.z], [4, OUTSIDE.z + 1.6], [26, OUTSIDE.z + 1.6]];
      else continue;
      for (let k = 0; k < e.n; k++) {
        const m = this.walkPool.pop() || (() => { const g = this.makeGuest(this.guestN++); this.root.add(g); return g; })();
        m.visible = true;
        this.walkers.push({ m, pts, d: -k * 0.9, speed: e.type === 'seat' ? Math.max(speed, pathLen(pts) / Math.max(1, rest.T.enter - 0.6)) : speed, sad: e.type === 'walkout' });
      }
    }
  }

  sync(rest, t, dt = 0) {
    for (const w of [...this.walkers]) {
      w.d += w.speed * dt;
      const p = pointAt(w.pts, Math.max(0, w.d));
      if (!p) { w.m.visible = false; this.walkers.splice(this.walkers.indexOf(w), 1); this.walkPool.push(w.m); continue; }
      w.m.visible = w.d >= 0;
      w.m.position.set(p.x, FLOOR_Y + Math.abs(Math.sin(w.d * 3)) * 0.06, p.z); w.m.rotation.y = Math.atan2(p.dx, p.dz);
      w.m.userData.armL.rotation.x = Math.sin(w.d * 3) * 0.4; w.m.userData.armR.rotation.x = -Math.sin(w.d * 3) * 0.4;
    }
    rest.counter.forEach((o, i) => { const s = this.slots[i]; s.meal.visible = !!o && o.kind === 'meal'; s.cup.visible = !!o && o.kind === 'cupWater'; });
    rest.chefs.forEach((c, i) => {
      const p = this.chefs[i], cooking = c.order && c.left > 0;
      p.userData.armR.rotation.x = cooking ? -1.1 + Math.sin(t * 8 + i * 2) * 0.45 : -0.15;
      p.userData.armL.rotation.x = cooking ? -0.9 + Math.sin(t * 6 + i) * 0.25 : -0.1;
      p.position.y = FLOOR_Y + (cooking ? Math.abs(Math.sin(t * 8 + i * 2)) * 0.04 : 0);
    });
    const w = rest.wash, washing = !!w.cur;
    this.washer.userData.armR.rotation.x = washing ? -0.9 + Math.sin(t * 9) * 0.35 : -0.1;
    this.washer.userData.armL.rotation.x = washing ? -0.8 + Math.sin(t * 9 + 1.5) * 0.3 : -0.1;
    this.sinkPlates.forEach((p, i) => { p.visible = i < w.queue; });
    this.cleanSpots.forEach((ps, j) => ps.forEach((p, k) => { p.visible = j * 2 + k < w.clean; }));
    this.cookDirty.forEach((p, i) => { p.visible = i < rest.cookDirty; });
    this.cookQ.forEach((p, i) => { p.visible = i < w.qK; });
    this.cookClean.forEach((p, i) => { p.visible = i < w.cleanK; });
    this.saladQ.forEach((p, i) => { p.visible = i < w.qS; });
    this.saladClean.forEach((p, i) => { p.visible = i < w.cleanS; });
    let left = rest.bar;
    for (const st of this.barStacks) { const n = Math.min(6, left); left -= n; st.forEach((p, k) => { p.visible = k < n; }); }
    const waiting = rest.lobbyPeople ? rest.lobbyPeople() : 0;
    this.lobby.forEach((p, i) => { p.visible = i < waiting; });
    for (const tb of rest.tables) {
      const v = this.tables[tb.id];
      const n = tb.phase === 'empty' || tb.arriveLeft > 0 ? 0 : tb.size; // 席まで歩いている間は、まだ座っていない
      v.people.forEach((p, i) => { p.visible = i < n; });
      v.eatMeal.visible = tb.phase === 'eat' && tb.eatKind === 'meal'; v.eatCup.visible = tb.phase === 'eat' && tb.eatKind === 'cupWater';
      if (v.eatMeal.visible) setPelletHot(v.eatMeal, !tb.cold);
      v.dirtyP.forEach((p, i) => { p.visible = i < tb.dirty.p; }); v.dirtyC.forEach((c, i) => { c.visible = i < tb.dirty.c; });
      const sIn = ['wait', 'eat', 'swap'].includes(tb.phase) ? tb.inuse : 0;
      v.saladIn.forEach((p, i) => { p.visible = i < sIn; }); v.saladDirty.forEach((p, i) => { p.visible = i < tb.dirty.s; });
      // しるし(ベル): 注文待ち = 橙、冷めた = 水色、サラダ皿待ち = 緑
      const sig = tb.phase === 'wait' ? 0xff9a1e : (tb.phase === 'eat' && tb.cold) || tb.phase === 'swap' ? 0x3fc4e8 : tb.phase === 'salad' ? 0x6ad04a : null;
      v.bubble.visible = sig !== null;
      if (sig !== null) v.bubble.material.color.setHex(Math.sin(t * 6 + tb.id) > 0 ? sig : 0xffffff);
    }
  }
}
