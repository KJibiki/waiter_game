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
const matCorn = new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.6 });
const matCarrot = new THREE.MeshStandardMaterial({ color: 0xe8741c, roughness: 0.6 });
const matVeg = new THREE.MeshStandardMaterial({ color: 0x4f9a3c, roughness: 0.8 });
const matWater = new THREE.MeshStandardMaterial({ color: 0x3b8fd6, roughness: 0.1 });
const plateGeo = new THREE.CylinderGeometry(0.2, 0.17, 0.035, 32);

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
    const pellet = new THREE.Mesh(new THREE.SphereGeometry(0.045, 16, 12), matPellet.clone()); pellet.position.set(0.15, 0.09, -0.06); g.add(pellet);
    g.userData.pellet = pellet;       // 冷めたら色を変える(ペレット交換)ため
    const corn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 12), matCorn); corn.rotation.z = Math.PI / 2; corn.position.set(0.1, 0.082, 0.09); g.add(corn);
    const bro = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), matVeg); bro.position.set(0.17, 0.088, 0.04); g.add(bro);
    const car = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.025, 0.04), matCarrot); car.position.set(0.04, 0.076, 0.11); g.add(car);
  } else if (item.kind === 'plates') {
    for (let i = 0; i < item.n; i++) {
      const p = new THREE.Mesh(plateGeo, item.dirty ? matDirty : matPlate);
      p.position.y = 0.0175 + i * 0.04; g.add(p);
    }
  } else {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.2, 24), matCup); c.position.y = 0.1; g.add(c);
    if (item.kind === 'cupWater') { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, 0.14, 24), matWater); w.position.y = 0.08; g.add(w); }
  }
  return g;
}
