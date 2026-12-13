// お皿・コップ・料理の 3D の形(お盆の上、カウンター、テーブルで共通)
import * as THREE from './lib/three.module.js';

export const matPlate = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.3 });
export const matDirty = new THREE.MeshStandardMaterial({ color: 0xe8dcc8, roughness: 0.4 });
const matCup = new THREE.MeshStandardMaterial({ color: 0xbfd9e8, roughness: 0.2, transparent: true, opacity: 0.75 });
const matSteak = new THREE.MeshStandardMaterial({ color: 0x6b3a22, roughness: 0.8 });
const matVeg = new THREE.MeshStandardMaterial({ color: 0x4f9a3c, roughness: 0.8 });
const matWater = new THREE.MeshStandardMaterial({ color: 0x3b8fd6, roughness: 0.1 });
const plateGeo = new THREE.CylinderGeometry(0.2, 0.17, 0.035, 32);

export function makeItemMesh(item) {
  const g = new THREE.Group();
  if (item.kind === 'meal') {
    const p = new THREE.Mesh(plateGeo, matPlate); p.position.y = 0.0175; g.add(p);
    const s = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 20), matSteak); s.position.set(-0.03, 0.06, 0); g.add(s);
    const v = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12), matVeg); v.position.set(0.1, 0.05, 0.05); g.add(v);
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
