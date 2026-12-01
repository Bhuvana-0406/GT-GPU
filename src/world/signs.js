// Parody startup storefront signs drawn into one canvas atlas (display font from google-fonts/).
import * as THREE from 'three';

export const SIGN_NAMES = [
  'GPUTOPIA', 'HALLUCINATE LABS', 'TENSOR TACOS', 'SEED ROUND CAFE', 'PIVOT PIZZA', 'BURN RATE BAR', 'LATENCY LOUNGE',
  'DEEP FRIED LEARNING', 'AGENTIC BAGELS', 'MOAT & CO', 'DISRUPT DONUTS', 'TOKEN TAILOR', 'VECTOR VINTAGE', 'UNICORN LAUNDRY',
  'PROMPT & CIRCUMSTANCE', 'SERIES Z SUSHI', 'RUNWAY RAMEN', 'OVERFIT GYM', 'GRADIENT GELATO', 'STEALTH MODE', 'CHURN & BREW',
  'ZERO SHOT ESPRESSO', 'ALIGNMENT YOGA', 'FOUNDER FUEL', 'EXIT STRATEGY', 'VAPORWARE VAPES', 'B2B BURRITOS', 'CAP TABLE',
  'BLITZSCALE BBQ', 'NAPKIN MATH', 'SYNERGY SALON', 'FOGGY BOTTOM BOOKS',
];
const COLORS = [
  ['#FF5A5F', '#FFF4E0'], ['#3EE6FF', '#1D1B3A'], ['#9B6BFF', '#FFF4E0'], ['#F2C14E', '#2A2638'], ['#2E9C7A', '#FFF4E0'],
  ['#1D1B3A', '#FFB04A'], ['#E87FA1', '#2A2638'], ['#FFF4E0', '#C0362C'],
];

export function makeSignAtlas() {
  const W = 1024, H = 1024, cols = 4, rows = 8, cw = W / cols, ch = H / rows;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const cells = [];
  SIGN_NAMES.forEach((name, i) => {
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    const [bg, fg] = COLORS[i % COLORS.length];
    g.fillStyle = bg; g.fillRect(x + 2, y + 2, cw - 4, ch - 4);
    g.strokeStyle = fg; g.lineWidth = 5; g.strokeRect(x + 9, y + 9, cw - 18, ch - 18);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    let size = 64;
    g.font = `${size}px "Bebas Neue", Impact, sans-serif`;
    while (g.measureText(name).width > cw - 34 && size > 20) { size -= 2; g.font = `${size}px "Bebas Neue", Impact, sans-serif`; }
    g.fillText(name, x + cw / 2, y + ch / 2 + 4);
    cells.push({ u0: x / W, u1: (x + cw) / W, v0: 1 - (y + ch) / H, v1: 1 - y / H });
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, cells };
}
