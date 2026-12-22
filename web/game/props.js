// お皿・コップ・料理の 3D の形(お盆の上、カウンター、テーブルで共通)
import * as THREE from './lib/three.module.js';

export const matPlate = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.3 });
export const matDirty = new THREE.MeshStandardMaterial({ color: 0xe8dcc8, roughness: 0.4 });
const matCup = new THREE.MeshStandardMaterial({ color: 0xbfd9e8, roughness: 0.2, transparent: true, opacity: 0.75 });
const matSteak = new THREE.MeshStandardMaterial({ color: 0x7b3b1e, roughness: 0.75 });
const matWood = new THREE.MeshStandardMaterial({ color: 0x8a5428, roughness: 0.85 });
const matIron = new THREE.MeshStandardMaterial({ color: 0x1c1c1f, roughness: 0.45, metalness: 0.6 });
const matMark = new THREE.MeshStandardMaterial({ color: 0x2e1408, roughness: 0.9 });
export const matPellet = new THREE.MeshStandardMaterial({ color: 0xc95a1c, emissive: 0xff4a00, emissiveIntensity: 0.9, roughness: 0.6 });
const matPelletHotShared = matPellet;
const matCorn = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 });
const matCarrot = new THREE.MeshStandardMaterial({ color: 0xe8741c, roughness: 0.6 });
const matVeg = new THREE.MeshStandardMaterial({ color: 0x4f9a3c, roughness: 0.8 });
const matWater = new THREE.MeshStandardMaterial({ color: 0x3b8fd6, roughness: 0.1 });
const plateGeo = new THREE.CylinderGeometry(0.2, 0.17, 0.035, 32);
// フライパン
const panGeo = new THREE.CylinderGeometry(0.17, 0.13, 0.05, 32, 1, true);
const panFaceGeo = new THREE.CircleGeometry(0.155, 32);
const panRodGeo = new THREE.CylinderGeometry(0.014, 0.018, 0.16, 10);
const panGripGeo = new THREE.CylinderGeometry(0.024, 0.02, 0.16, 12);
const matPan = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.35, metalness: 0.7, side: THREE.DoubleSide });
const matPanDirty = new THREE.MeshStandardMaterial({ color: 0x6f6a62, roughness: 0.6, metalness: 0.5, side: THREE.DoubleSide });
const matPanFace = new THREE.MeshStandardMaterial({ color: 0x2c2d31, roughness: 0.45, metalness: 0.3 });
const matPanFaceDirty = new THREE.MeshStandardMaterial({ color: 0x3a2e24, roughness: 0.7 });
const matGrease = new THREE.MeshStandardMaterial({ color: 0x6b4a1e, roughness: 0.4 });
const matGrip = new THREE.MeshStandardMaterial({ color: 0x5a3a1e, roughness: 0.8 });
const saladGeo = new THREE.CylinderGeometry(0.14, 0.11, 0.025, 28);
const matSalad = new THREE.MeshStandardMaterial({ color: 0xcfe9c4, roughness: 0.35 });
const matSaladDirty = new THREE.MeshStandardMaterial({ color: 0xa9b894, roughness: 0.5 });
const matWoodDirty = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.9 });
const matIronDirty = new THREE.MeshStandardMaterial({ color: 0x2a2724, roughness: 0.7, metalness: 0.3 });
const matPelletCold = new THREE.MeshStandardMaterial({ color: 0x4a4744, roughness: 0.8 });
export const setPelletHot = (g, hot) => { const p = g.userData.pellet; if (p) p.material = hot ? matPelletHotShared : matPelletCold; };

export function makeItemMesh(item) {
  const g = new THREE.Group();
  if (item.kind === 'meal') {
    // ステーキ屋の鉄板: 木の台 + 黒い鉄板 + ステーキ(焼き目つき) + 付け合わせ + 熱したペレット
    const oval = (m) => { m.scale.set(1.3, 1, 0.95); return m; };
    const board = oval(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 32), matWood)); board.position.y = 0.015; g.add(board);
    const iron = oval(new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.17, 0.028, 32), matIron)); iron.position.y = 0.044; g.add(iron);
    const rim = oval(new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.011, 8, 40), matIron)); rim.rotation.x = Math.PI / 2; rim.position.y = 0.058; g.add(rim);
    const steak = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.1, 0.045, 24), matSteak);
    steak.scale.set(1.25, 1, 0.85); steak.position.set(-0.07, 0.0805, 0); g.add(steak);
    for (let i = -1; i <= 1; i++) {   // 焼き目
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.004, 0.012), matMark);
      m.position.set(-0.07, 0.1045, i * 0.04); m.rotation.y = 0.5; g.add(m);
    }
    const pellet = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), item.cold ? matPelletCold : matPellet); pellet.position.set(0.15, 0.09, -0.06); g.add(pellet);
    g.userData.pellet = pellet;       // 冷めたら色を変える(ペレット交換)ため
    const corn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 12), matCorn); corn.rotation.z = Math.PI / 2; corn.position.set(0.1, 0.082, 0.09); g.add(corn);
    const bro = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), matVeg); bro.position.set(0.17, 0.088, 0.04); g.add(bro);
    const car = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.025, 0.04), matCarrot); car.position.set(0.04, 0.076, 0.11); g.add(car);
  } else if (item.kind === 'plates') {
    // 鉄板だけ(料理が載っていない)。重ねる
    for (let i = 0; i < item.n; i++) {
      const bd = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.03, 32), item.dirty ? matWoodDirty : matWood); bd.scale.set(1.3, 1, 0.95); bd.position.y = 0.015 + i * 0.06; g.add(bd);
      const ir = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.17, 0.028, 32), item.dirty ? matIronDirty : matIron); ir.scale.set(1.3, 1, 0.95); ir.position.y = 0.044 + i * 0.06; g.add(ir);
    }
  } else if (item.kind === 'salad') {
    // サラダバー用の小さな皿
    for (let i = 0; i < item.n; i++) {
      const p = new THREE.Mesh(saladGeo, item.dirty ? matSaladDirty : matSalad); p.position.y = 0.014 + i * 0.03; g.add(p);
    }
  } else if (item.kind === 'cook') {
    // 調理器具: キッチンで使ったフライパン(浅い本体と、長い持ち手)。洗い場で洗って、キッチンに戻す(お客さんには出さない)
    for (let i = 0; i < (item.n || 1); i++) {   // 入れ子にして重ねる(持ち手は同じ向き)
      const y0 = i * 0.035;
      const body = new THREE.Mesh(panGeo, item.dirty ? matPanDirty : matPan); body.position.y = 0.025 + y0; g.add(body);
      const face = new THREE.Mesh(panFaceGeo, item.dirty ? matPanFaceDirty : matPanFace); face.rotation.x = -Math.PI / 2; face.position.y = 0.052 + y0; g.add(face);
      if (item.dirty) for (const [dx, dz, r] of [[0.04, 0.03, 0.035], [-0.05, -0.02, 0.025], [0.0, -0.06, 0.02]]) { // こげ・油よごれ
        const sp = new THREE.Mesh(new THREE.CircleGeometry(r, 12), matGrease); sp.rotation.x = -Math.PI / 2; sp.position.set(dx, 0.054 + y0, dz); g.add(sp);
      }
      const rod = new THREE.Mesh(panRodGeo, matIron); rod.rotation.z = -(Math.PI / 2 - 0.18); rod.position.set(0.24, 0.06 + y0, 0); g.add(rod); // 持ち手は、外へ向かって少し上がる
      const grip = new THREE.Mesh(panGripGeo, matGrip); grip.rotation.z = -(Math.PI / 2 - 0.18); grip.position.set(0.4, 0.09 + y0, 0); g.add(grip);
    }
  } else {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.2, 24), matCup); c.position.y = 0.1; g.add(c);
    if (item.kind === 'cupWater') { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, 0.14, 24), matWater); w.position.y = 0.08; g.add(w); }
  }
  return g;
}
