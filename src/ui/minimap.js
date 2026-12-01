// Rotating minimap: streets + buildings pre-rendered once into an offscreen canvas.
const X0 = -800, Z0 = -1170, W = 1600, H = 2340, S = 0.75; // px per metre in the offscreen map

export class Minimap {
  constructor(ctx, net, footprints) {
    this.ctx = ctx;
    const c = document.createElement('canvas');
    c.width = W * S; c.height = H * S;
    const g = c.getContext('2d');
    g.fillStyle = '#4F7C86'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#5E5873'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#7A7290';
    for (const f of footprints) {
      g.beginPath();
      f.fp.forEach((p, i) => { const x = (p[0] - X0) * S, y = (p[1] - Z0) * S; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.closePath(); g.fill();
    }
    g.strokeStyle = '#EDE3D2'; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const e of net.edges) {
      g.lineWidth = Math.max(2.5, e.width * S * 0.9);
      g.beginPath();
      e.pts.forEach((p, i) => { const x = (p.x - X0) * S, y = (p.z - Z0) * S; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.stroke();
    }
    this.map = c;
    this.range = 140; // metres shown from centre to edge
  }
  draw(cx, cz, yaw, icons) {
    const g = this.ctx, w = g.canvas.width, h = g.canvas.height;
    g.save();
    g.clearRect(0, 0, w, h);
    g.translate(w / 2, h / 2);
    const k = (w / 2) / this.range; // px per metre on screen
    // camera heading up: forward (sin yaw, cos yaw) maps to screen up
    g.rotate(Math.PI + yaw);
    g.scale(k / S, k / S);
    g.translate(-(cx - X0) * S, -(cz - Z0) * S);
    g.drawImage(this.map, 0, 0);
    g.restore();
    const toScreen = (x, z) => {
      const dx = x - cx, dz = z - cz;
      const fx = Math.sin(yaw), fz = Math.cos(yaw);
      const rx = -fz, rz = fx;
      let sx = (dx * rx + dz * rz) * k, sy = -(dx * fx + dz * fz) * k;
      const r = Math.hypot(sx, sy), lim = w / 2 - 10;
      const clipped = r > lim;
      if (clipped) { sx *= lim / r; sy *= lim / r; }
      return [w / 2 + sx, h / 2 + sy, clipped];
    };
    for (const ic of icons) {
      const [x, y, clipped] = toScreen(ic.x, ic.z);
      g.fillStyle = ic.color; g.strokeStyle = '#2A2638'; g.lineWidth = 3;
      g.beginPath();
      const s = ic.size || 8;
      if (ic.shape === 'diamond') { g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s); g.lineTo(x - s, y); g.closePath(); }
      else g.arc(x, y, clipped ? s * 0.8 : s * 0.7, 0, Math.PI * 2);
      g.stroke(); g.fill();
    }
    // player arrow
    g.save(); g.translate(w / 2, h / 2); g.rotate(icons.playerRel || 0);
    g.fillStyle = '#B6F03C'; g.strokeStyle = '#2A2638'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -13); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.stroke(); g.fill();
    g.restore();
  }
}
