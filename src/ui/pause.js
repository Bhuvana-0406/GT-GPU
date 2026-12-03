// Esc pause: freezes the simulation and audio, shows the controls and the current objective, and resumes on click
// or Esc. Also pauses when the mouse is released (pointer lock lost) or the window/tab is left, so a chase never
// keeps running while the player is away.
import { input } from '../core/input.js';
import { MUSIC_CREDITS } from '../systems/audio.js';

const CONTROLS = [
  ['WASD / ARROWS', 'Move · drive'],
  ['SHIFT', 'Sprint'],
  ['E / F / ENTER', 'Interact · enter / exit car'],
  ['SPACE', 'Jump (foot) · handbrake (car)'],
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
      <div class="pause-actions"><button class="resume" type="button">RESUME</button><button class="credits-toggle" type="button" aria-expanded="false">MUSIC CREDITS</button></div>
      <div class="pause-main"><dl>${CONTROLS.map(([key, action]) => `<dt>${key}</dt><dd>${action}</dd>`).join('')}</dl>
      <div class="audio-settings"><label for="master-volume">VOLUME</label><input id="master-volume" type="range" min="0" max="100" value="80"><label class="mute"><input type="checkbox"> MUTE</label></div></div>
      <div class="credits" hidden><p>Radio music · CC0 1.0 · No attribution required; credited with thanks.</p>
        <ul>${MUSIC_CREDITS.map((t) => `<li><a href="${t.source}" target="_blank" rel="noreferrer">${t.title}</a><span>${t.artist} · ${t.station}</span></li>`).join('')}</ul>
        <a class="license" href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noreferrer">CC0 1.0 Universal license</a></div>
      <small>ESC TO RESUME</small></div>`;
    document.body.appendChild(this.el);
    const resume = () => {
      this.set(false);
      // Browsers refuse to re-capture the mouse for ~1 s after Esc; the canvas click then takes it.
      document.querySelector('canvas')?.requestPointerLock?.()?.catch?.(() => {});
    };
    this.el.querySelector('.resume').addEventListener('click', resume);
    this.el.addEventListener('click', (e) => { if (e.target === this.el) resume(); });
    const toggle = this.el.querySelector('.credits-toggle'), credits = this.el.querySelector('.credits'), main = this.el.querySelector('.pause-main');
    toggle.addEventListener('click', () => {
      const show = credits.hidden;
      credits.hidden = !show; main.hidden = show;
      toggle.textContent = show ? 'BACK TO CONTROLS' : 'MUSIC CREDITS';
      toggle.setAttribute('aria-expanded', String(show));
    });
    const volume = this.el.querySelector('#master-volume'), mute = this.el.querySelector('.mute input');
    volume.addEventListener('input', () => this.g.audio.setVolume(Number(volume.value) / 100));
    mute.addEventListener('change', () => this.g.audio.setMuted(mute.checked));
    // With the mouse captured, one Esc both releases pointer lock (which pauses) and fires keydown; ignore the
    // keydown right after an unlock so the two paths don't cancel out.
    this.unlockedAt = -Infinity;
    addEventListener('keydown', (e) => {
      this.started = true;
      if (e.code !== 'Escape' || e.repeat || this.g.intro?.active) return;
      if (performance.now() - this.unlockedAt < 250) return;
      this.set(!this.paused);
    });
    addEventListener('pointerdown', () => { this.started = true; });
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && !this.g.intro?.active) { this.unlockedAt = performance.now(); this.set(true); }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.set(true); });
    addEventListener('blur', () => { if (this.started) this.set(true); });
  }

  set(paused) {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.el.querySelector('.pause-stage').textContent = this.g.missions.stageName();
      const objective = this.g.hud.el.text.cloneNode(true);
      objective.querySelector('.distance')?.remove();
      this.el.querySelector('.pause-objective').textContent = objective.textContent + (this.g.hud.objectiveDistance ? ` · ${this.g.hud.objectiveDistance}` : '');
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
