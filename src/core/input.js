// Keyboard + mouse input. Mouse look uses raw movementX/Y (never scaled by dt).
export const input = {
  keys: new Set(), pressed: new Set(), mouseDX: 0, mouseDY: 0, locked: false, sim: new Set(),
  down(code) { return this.keys.has(code) || this.sim.has(code); },
  hit(code) { return this.pressed.has(code); },
  endFrame() { this.pressed.clear(); this.mouseDX = 0; this.mouseDY = 0; },
  listeners: [],
  onKey(fn) { this.listeners.push(fn); },
};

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
      try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
    }
  });
  document.addEventListener('pointerlockchange', () => { input.locked = document.pointerLockElement === canvas; });
}

// Normalized WASD/arrow move vector (length <= 1). x = right, y = forward.
export function moveVector(out) {
  let x = 0, y = 0;
  if (input.down('KeyW') || input.down('ArrowUp')) y += 1;
  if (input.down('KeyS') || input.down('ArrowDown')) y -= 1;
  if (input.down('KeyD') || input.down('ArrowRight')) x += 1;
  if (input.down('KeyA') || input.down('ArrowLeft')) x -= 1;
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  out.x = x; out.y = y;
  return out;
}
