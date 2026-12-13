// 店内の 3D(床、壁、キッチン、洗い場、ボックス席、人)と、店の状態(Restaurant)に合わせた見た目の更新
import * as THREE from './lib/three.module.js';
import { ROOM, TABLES, FLOOR_Y, KITCHEN, WASH, COUNTER_TOP, BOOTH } from './stage.js';
import { makeItemMesh } from './props.js';
import { SLOTS } from './restaurant.js';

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
    zone(0xf0d36a, 8, 12, -16, -8); zone(0x7fc0e4, 8, 12, 16, -8); zone(0xc9835a, 21, 11.5, 0, 6.5);
    decal(7, 2.2, -16, -11.8, textTexture('キッチン', 512, 160));
    decal(7, 2.2, 16, -11.8, textTexture('洗い場', 512, 160));
    decal(7, 2.2, 0, 12.6, textTexture('ホール', 512, 160));

    // 壁
    const wall = std(0xe9dcc0), base = std(0x8a6a4a);
    const H = 8, cy = FLOOR_Y + H / 2;
    box(W + 0.8, H, 0.4, wall, 0, cy, ROOM.z0 - 0.2); box(W + 0.8, H, 0.4, wall, 0, cy, ROOM.z1 + 0.2);
    box(0.4, H, D, wall, ROOM.x0 - 0.2, cy, 0); box(0.4, H, D, wall, ROOM.x1 + 0.2, cy, 0);
    box(W, 0.5, 0.1, base, 0, FLOOR_Y + 0.25, ROOM.z0 + 0.05); box(W, 0.5, 0.1, base, 0, FLOOR_Y + 0.25, ROOM.z1 - 0.05);
    box(0.1, 0.5, D, base, ROOM.x0 + 0.05, FLOOR_Y + 0.25, 0); box(0.1, 0.5, D, base, ROOM.x1 - 0.05, FLOOR_Y + 0.25, 0);

    // カウンター(キッチン・洗い場)
    const counterMat = std(0x7a5a3a), steel = std(0xb8bec4, { roughness: 0.4, metalness: 0.5 }), CH = 1.3;
    for (const x of [KITCHEN.counterX, WASH.counterX]) {
      box(1.2, CH, 9, counterMat, x, FLOOR_Y + CH / 2, -8.5);
      box(1.25, 0.06, 9.05, steel, x, FLOOR_Y + CH + 0.03, -8.5);
    }
    // キッチンの奥: コンロと、料理を温める明かり
    for (const z of [KITCHEN.chefs[0].z, KITCHEN.chefs[1].z]) {
      box(0.8, CH, 2.4, steel, -19.6, FLOOR_Y + CH / 2, z);
      for (const dz of [-0.5, 0.5]) cyl(0.22, 0.22, 0.04, std(0x222222), -19.6, FLOOR_Y + CH + 0.02, z + dz, 20);
    }
    box(0.9, 0.12, 8.6, new THREE.MeshBasicMaterial({ color: 0xffcf70 }), KITCHEN.counterX, COUNTER_TOP + 1.7, -8.5);
    // 洗い場: シンク
    box(1.0, 0.08, 3.4, std(0x5aa9d6, { roughness: 0.3 }), WASH.counterX, COUNTER_TOP + 0.04, WASH.sinkZ);

    // カウンターに出る料理(出来上がり)
    this.slots = KITCHEN.slotsZ.slice(0, SLOTS).map((z) => {
      const g = new THREE.Group(); g.position.set(KITCHEN.counterX, COUNTER_TOP + 0.06, z);
      const meal = makeItemMesh({ kind: 'meal' }), cup = makeItemMesh({ kind: 'cupWater' });
      meal.scale.setScalar(1.6); cup.scale.setScalar(1.8); g.add(meal, cup); meal.visible = cup.visible = false; root.add(g);
      return { meal, cup };
    });
    // 洗い場: 洗う前の皿の山(シンク)と、洗い済みの皿(カウンター)
    this.sinkPlates = [];
    for (let i = 0; i < 6; i++) { const p = makeItemMesh({ kind: 'plates', n: 1, dirty: true }); p.scale.setScalar(1.5); p.position.set(WASH.counterX + (i % 2 ? 0.2 : -0.2), COUNTER_TOP + 0.1 + Math.floor(i / 2) * 0.07, WASH.sinkZ - 0.6 + (i % 2) * 0.1); root.add(p); p.visible = false; this.sinkPlates.push(p); }
    this.cleanSpots = WASH.cleanZ.map((z) => {
      const g = new THREE.Group(); g.position.set(WASH.counterX, COUNTER_TOP + 0.06, z); root.add(g);
      const ps = [0, 1].map((k) => { const p = makeItemMesh({ kind: 'plates', n: 1 }); p.scale.setScalar(1.5); p.position.y = k * 0.07; g.add(p); p.visible = false; return p; });
      return ps;
    });

    // 人: シェフ2人、洗い場の人
    const apronWhite = 0xf2f2f2;
    this.chefs = KITCHEN.chefs.map((c, i) => {
      const p = makePerson({ shirt: apronWhite, skin: SKINS[i], hair: HAIRS[i], hat: 'chef', apron: true });
      p.position.set(c.x, FLOOR_Y, c.z); p.rotation.y = Math.PI / 2; root.add(p); return p;
    });
    this.washer = makePerson({ shirt: 0xc86a8a, skin: SKINS[1], hair: 0x7a7a82, apron: true, bun: true, scarf: 0x6a5ab0 });
    this.washer.position.set(WASH.lady.x, FLOOR_Y, WASH.lady.z); this.washer.rotation.y = -Math.PI / 2; root.add(this.washer);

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
      let guests = seats.filter(() => Math.random() < 0.65);
      if (guests.length < 2) guests = seats.slice(0, 2 + Math.floor(Math.random() * 2));
      for (const [sx, z] of guests) {
        const p = makePerson({ shirt: SHIRTS[Math.floor(Math.random() * SHIRTS.length)], skin: SKINS[Math.floor(Math.random() * SKINS.length)], hair: HAIRS[Math.floor(Math.random() * HAIRS.length)], seated: true, bun: Math.random() < 0.15 });
        p.position.set(sx * BOOTH.benchX, seatH, z); p.rotation.y = -sx * Math.PI / 2; g.add(p);
      }
      // テーブルの上: 食べている料理と、汚れた皿・コップ
      const ty = topY - FLOOR_Y;
      const eatMeal = makeItemMesh({ kind: 'meal' }), eatCup = makeItemMesh({ kind: 'cupWater' });
      eatMeal.scale.setScalar(1.7); eatCup.scale.setScalar(1.8); eatMeal.position.set(0.0, ty, -0.3); eatCup.position.set(0.0, ty, -0.3); eatMeal.visible = eatCup.visible = false; g.add(eatMeal, eatCup);
      const dirtyP = [[-0.35, -0.9], [0.35, -0.9], [-0.35, 0.9], [0.35, 0.9]].map(([x, z]) => { const p = makeItemMesh({ kind: 'plates', n: 1, dirty: true }); p.scale.setScalar(1.7); p.position.set(x, ty, z); p.visible = false; g.add(p); return p; });
      const dirtyC = [[0.0, 0.9], [0.0, -0.95]].map(([x, z]) => { const c = makeItemMesh({ kind: 'cupEmpty' }); c.scale.setScalar(1.8); c.position.set(x, ty, z); c.visible = false; g.add(c); return c; });
      // 注文を待っているしるし(テーブルの上のベル。点滅する)
      const bellMat = new THREE.MeshBasicMaterial({ color: 0xff9a1e });
      const bell = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), bellMat); bell.position.set(0.5, ty + 0.0, 0.0); bell.visible = false; g.add(bell);
      const sp = bell;
      this.tables[t.id] = { eatMeal, eatCup, dirtyP, dirtyC, bubble: sp };
    }
  }

  sync(rest, t) {
    rest.counter.forEach((o, i) => { const s = this.slots[i]; s.meal.visible = !!o && o.kind === 'meal'; s.cup.visible = !!o && o.kind === 'cupWater'; });
    rest.chefs.forEach((c, i) => {
      const p = this.chefs[i], cooking = c.order && c.left > 0;
      p.userData.armR.rotation.x = cooking ? -1.1 + Math.sin(t * 8 + i * 2) * 0.45 : -0.15;
      p.userData.armL.rotation.x = cooking ? -0.9 + Math.sin(t * 6 + i) * 0.25 : -0.1;
      p.position.y = FLOOR_Y + (cooking ? Math.abs(Math.sin(t * 8 + i * 2)) * 0.04 : 0);
    });
    const washing = rest.wash.queue > 0 && rest.wash.clean < 8;
    this.washer.userData.armR.rotation.x = washing ? -0.9 + Math.sin(t * 9) * 0.35 : -0.1;
    this.washer.userData.armL.rotation.x = washing ? -0.8 + Math.sin(t * 9 + 1.5) * 0.3 : -0.1;
    this.sinkPlates.forEach((p, i) => { p.visible = i < rest.wash.queue; });
    this.cleanSpots.forEach((ps, j) => ps.forEach((p, k) => { p.visible = j * 2 + k < rest.wash.clean; }));
    for (const tb of rest.tables) {
      const v = this.tables[tb.id];
      v.eatMeal.visible = tb.phase === 'eat' && tb.eatKind === 'meal'; v.eatCup.visible = tb.phase === 'eat' && tb.eatKind === 'cupWater';
      v.dirtyP.forEach((p, i) => { p.visible = i < tb.dirty.p; }); v.dirtyC.forEach((c, i) => { c.visible = i < tb.dirty.c; });
      v.bubble.visible = tb.phase === 'wait';
      if (v.bubble.visible) v.bubble.material.color.setHex(Math.sin(t * 6 + tb.id) > 0 ? 0xff9a1e : 0xffe08a);
    }
  }
}
