// Esc pause: freezes the simulation and audio, shows the controls and the current objective, and resumes on click
// or Esc. Also pauses when the mouse is released (pointer lock lost) or the window/tab is left, so a chase never
// keeps running while the player is away.
import { input } from '../core/input.js';

const CONTROLS = [
  ['WASD / ARROWS', 'Move · drive'],
  ['SHIFT', 'Sprint'],
  ['E / F / ENTER', 'Interact · enter / exit car'],
  ['SPACE', 'Jump · handbrake drift'],
  ['CLICK + MOUSE', 'Look around'],
  ['C', 'Change car camera'],
  ['R', 'Back onto the road'],
  ['Q', 'Radio station (in car)'],
  ['N', 'Day / night'],
];

export class PauseMenu {
  constructor(game) {
    this.g = game; this.paused = false; this.applied = false; this.started = false;
    this.el = document.createElement('div'); this.el.className = 'pause';
    this.el.innerHTML = `<div class="pause-card"><div class="tier">PAUSED</div>
      <div class="pause-stage"></div><p class="pause-objective"></p>
      <dl>${CONTROLS.map(([key, action]) => `<dt>${key}</dt><dd>${action}</dd>`).join('')}</dl>
      <small>CLICK OR ESC TO RESUME</small></div>`;
    document.body.appendChild(this.el);
    this.el.addEventListener('click', () => {
      this.set(false);
      // Browsers refuse to re-capture the mouse for ~1 s after Esc; the canvas click then takes it.
      document.querySelector('canvas')?.requestPointerLock?.()?.catch?.(() => {});
    });
    // With the mouse captured, one Esc both releases pointer lock (which pauses) and fires keydown; ignore the
    // keydown right after an unlock so the two paths don't cancel out.
    this.unlockedAt = -Infinity;
    addEventListener('keydown', (e) => {
      this.started = true;
      if (e.code !== 'Escape' || e.repeat) return;
      if (performance.now() - this.unlockedAt < 250) return;
      this.set(!this.paused);
    });
    addEventListener('pointerdown', () => { this.started = true; });
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement) { this.unlockedAt = performance.now(); this.set(true); }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.set(true); });
    addEventListener('blur', () => { if (this.started) this.set(true); });
  }

  set(paused) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.el.querySelector('.pause-stage').textContent = this.g.missions.stageName();
      this.el.querySelector('.pause-objective').textContent = this.g.hud.el.text.textContent;
    }
    this.el.classList.toggle('show', paused);
  }

  // Called first in the frame loop. Returns true while paused: the sim is skipped and the caller keeps rendering
  // the last state, so the pause reads over a still city rather than a black canvas.
  update() {
    if (this.applied !== this.paused) {
      this.applied = this.paused;
      const ctx = this.g.audio.ctx;
      if (ctx) (this.paused ? ctx.suspend() : ctx.resume())?.catch?.(() => {}); // may be blocked until a gesture
      input.keys.clear(); // key-ups during the pause would otherwise be missed and stick
    }
    return this.paused;
  }
}
