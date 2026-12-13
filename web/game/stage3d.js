// 店内の 3D(床、壁、テーブル、キッチン、洗い場)
import * as THREE from './lib/three.module.js';
import { ROOM, TABLES, FLOOR_Y } from './stage.js';

const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });

function textTexture(text, w, h, { font = 'bold 120px sans-serif', color = '#5a4630', bg = null } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.fillStyle = color; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 6);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export function buildRestaurant(scene) {
  const root = new THREE.Group(); scene.add(root);
  const add = (m) => { root.add(m); return m; };
  const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return add(m); };
  const cyl = (rt, rb, h, mat, x, y, z, seg = 32) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat); m.position.set(x, y, z); return add(m); };
  const decal = (w, d, x, z, tex, extra = {}) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, ...extra }));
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

  // 場所ごとの色
  const zone = (color, w, d, x, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false })); m.rotation.x = -Math.PI / 2; m.position.set(x, FLOOR_Y + 0.01, z); add(m); };
  zone(0xf0d36a, 8, 12, -16, -8);   // キッチン
  zone(0x7fc0e4, 8, 12, 16, -8);    // 洗い場
  zone(0xc9835a, 21, 11.5, 0, 6.5); // ホール
  decal(7, 2.2, -16, -11.5, textTexture('キッチン', 512, 160));
  decal(7, 2.2, 16, -11.5, textTexture('洗い場', 512, 160));
  decal(7, 2.2, 0, 12.6, textTexture('ホール', 512, 160));

  // 壁
  const wall = std(0xe9dcc0), base = std(0x8a6a4a);
  const H = 8, cy = FLOOR_Y + H / 2;
  box(W + 0.8, H, 0.4, wall, 0, cy, ROOM.z0 - 0.2); box(W + 0.8, H, 0.4, wall, 0, cy, ROOM.z1 + 0.2);
  box(0.4, H, D, wall, ROOM.x0 - 0.2, cy, 0); box(0.4, H, D, wall, ROOM.x1 + 0.2, cy, 0);
  box(W, 0.5, 0.1, base, 0, FLOOR_Y + 0.25, ROOM.z0 + 0.05); box(W, 0.5, 0.1, base, 0, FLOOR_Y + 0.25, ROOM.z1 - 0.05);
  box(0.1, 0.5, D, base, ROOM.x0 + 0.05, FLOOR_Y + 0.25, 0); box(0.1, 0.5, D, base, ROOM.x1 - 0.05, FLOOR_Y + 0.25, 0);

  // カウンター(キッチン・洗い場)
  const counterMat = std(0x7a5a3a), steel = std(0xb8bec4, { roughness: 0.4, metalness: 0.5 });
  const CH = 1.3;
  for (const [x, top] of [[-19, 'kitchen'], [19, 'wash']]) {
    box(2, CH, 9, counterMat, x, FLOOR_Y + CH / 2, -8.5);
    box(2.05, 0.06, 9.05, steel, x, FLOOR_Y + CH + 0.03, -8.5);
    if (top === 'kitchen') {
      // できあがった料理(ステーキの皿)が並ぶ
      for (let i = 0; i < 4; i++) {
        cyl(0.4, 0.34, 0.07, std(0xfafafa, { roughness: 0.3 }), x + 0.1, FLOOR_Y + CH + 0.1, -11.4 + i * 1.8);
        cyl(0.22, 0.22, 0.09, std(0x6b3a22), x + 0.1, FLOOR_Y + CH + 0.18, -11.4 + i * 1.8);
      }
      box(0.1, 2.2, 8, new THREE.MeshBasicMaterial({ color: 0xffe08a }), -19.95, FLOOR_Y + CH + 1.5, -8.5); // 受け渡しの窓の明かり
    } else {
      box(1.4, 0.08, 4, std(0x5aa9d6, { roughness: 0.3 }), x, FLOOR_Y + CH + 0.09, -9.5);   // シンク
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) cyl(0.38, 0.34, 0.05, std(0xf2f2f2), x - 0.1, FLOOR_Y + CH + 0.1 + j * 0.05, -6.6 + i * 0.9 - 0.2);
    }
  }

  // テーブルと椅子
  const topMat = std(0xb98552), legMat = std(0x6f4a2a), chairMat = std(0x8a3b2a);
  const topY = -0.5;
  for (const t of TABLES) {
    cyl(1.5, 1.5, 0.1, topMat, t.x, topY - 0.05, t.z, 48);
    cyl(0.18, 0.18, topY - FLOOR_Y - 0.1, legMat, t.x, FLOOR_Y + (topY - FLOOR_Y - 0.1) / 2, t.z, 16);
    cyl(0.7, 0.7, 0.06, legMat, t.x, FLOOR_Y + 0.03, t.z, 24);
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshBasicMaterial({ map: textTexture(String(t.id), 128, 128, { font: 'bold 100px sans-serif', color: '#4a2f16', bg: '#f0d9b0' }) }));
    lab.rotation.x = -Math.PI / 2; lab.position.set(t.x, topY + 0.01, t.z); add(lab);
    const far = t.face[1] < 0 ? -1 : 1; // 通路と反対側
    for (const [dx, dz] of [[-2.3, 0], [2.3, 0], [0, -far * 2.3]]) {
      const cx = t.x + dx, cz = t.z + dz;
      cyl(0.5, 0.5, 0.08, chairMat, cx, FLOOR_Y + 0.62, cz, 20);
      cyl(0.06, 0.06, 0.6, legMat, cx, FLOOR_Y + 0.3, cz, 8);
    }
  }
  return root;
}
