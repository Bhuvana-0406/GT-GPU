// Soft contact-shadow blob parented under every founder, pedestrian and vehicle.
import * as THREE from 'three';

let tex = null;
function blobTex() {
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.55, 'rgba(255,255,255,0.65)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  tex = new THREE.CanvasTexture(c);
  return tex;
}
let mat = null;
export function blobMaterial() {
  if (!mat) mat = new THREE.MeshBasicMaterial({ color: 0x2A2638, alphaMap: blobTex(), transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  return mat;
}
const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
export function makeContactShadow(w, l) {
  const m = new THREE.Mesh(geo, blobMaterial());
  m.scale.set(w, 1, l);
  m.position.y = 0.03;
  m.renderOrder = 1;
  m.userData.contactShadow = true;
  return m;
}
