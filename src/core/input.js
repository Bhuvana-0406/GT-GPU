// Keyboard + mouse input. Mouse look uses raw movementX/Y (never scaled by dt).
// Movement resolves through the remappable keymap in core/settings.js; every other verb keeps
// reading input.down(code) / input.hit(code) directly.
import { settings } from './settings.js';

export const input = {
  keys: new Set(), pressed: new Set(), mouseDX: 0, mouseDY: 0, locked: false, sim: new Set(),
  down(code) { return this.keys.has(code) || this.sim.has(code); },
  hit(code) { return this.pressed.has(code); },
  endFrame() { this.pressed.clear(); this.mouseDX = 0; this.mouseDY = 0; },
  listeners: [],
  onKey(fn) { this.listeners.push(fn); },
};

// The settings store owns the keymap; let its action helpers read this input source.
settings.bindInput(input);

export function initInput(canvas) {
  window.addEventListener('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    if (!e.repeat) { input.pressed.add(e.code); for (const fn of input.listeners) fn(e.code); }
    input.keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => input.keys.delete(e.code));
  window.addEventListener('blur', () => input.keys.clear());
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === canvas || !e.isTrusted) {
      input.mouseDX += e.movementX || 0;
      input.mouseDY += e.movementY || 0;
    }
  });
  canvas.addEventListener('click', () => {
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ }
    }
  });
  document.addEventListener('pointerlockchange', () => { input.locked = document.pointerLockElement === canvas; });
}

// Normalized WASD/arrow move vector (length <= 1). x = right, y = forward.
// actionDown adds the fixed arrow aliases and reads input.sim as well as real keys.
export function moveVector(out) {
  let x = 0, y = 0;
  if (settings.actionDown('forward')) y += 1;
  if (settings.actionDown('back')) y -= 1;
  if (settings.actionDown('right')) x += 1;
  if (settings.actionDown('left')) x -= 1;
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  out.x = x; out.y = y;
  return out;
}
