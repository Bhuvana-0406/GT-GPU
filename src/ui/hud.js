// Edge HUD (<= 15% of the screen): objective top-left, cash/heat top-right, minimap bottom-left,
// fading prompts, dialogue subtitles, capture gauge, off-screen objective arrows.
import * as THREE from 'three';

const $ = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; };
const _v = new THREE.Vector3();

export class HUD {
  constructor() {
    this.root = $(`<div id="hud">
      <div id="obj"><div class="stage"></div><div class="text"></div><div class="sub"></div></div>
      <div id="stats"><div class="cash num">$0</div><div class="gpus num"></div><div class="heat"></div><div class="pstate"></div></div>
      <div id="mini"><canvas width="344" height="344"></canvas></div>
      <div id="nav"><div class="street"><span class="hd"></span><span class="nm"></span></div><div class="trip num"></div></div>
      <div id="drift" class="num"></div>
      <div id="prompt"></div><div id="toast"></div>
      <div id="dlg"><div class="who"></div><div class="line"></div><div class="opts"></div></div>
      <div id="gaugeLbl">GETTING CAUGHT</div><div id="gauge"><div></div></div>
      <div id="speedo" class="num"></div><div id="radio"></div><div id="flash"></div>
      <div id="title"><div class="t">GRAND THEFT <span>GPU</span></div><div class="k">WASD move · Mouse look · E interact · Esc pause · Click to capture mouse</div></div>
    </div>`);
    document.body.appendChild(this.root);
    const q = (s) => this.root.querySelector(s);
    this.el = { stage: q('#obj .stage'), text: q('#obj .text'), sub: q('#obj .sub'), cash: q('#stats .cash'), gpus: q('#stats .gpus'), heat: q('#stats .heat'), pstate: q('#stats .pstate'),
      prompt: q('#prompt'), toast: q('#toast'), dlg: q('#dlg'), who: q('#dlg .who'), line: q('#dlg .line'), opts: q('#dlg .opts'),
      gauge: q('#gauge'), gaugeBar: q('#gauge div'), gaugeLbl: q('#gaugeLbl'), speedo: q('#speedo'), radio: q('#radio'), flash: q('#flash'), title: q('#title'), titleHint: q('#title .k'), mini: q('#mini canvas'),
      navHd: q('#nav .hd'), navNm: q('#nav .nm'), trip: q('#nav .trip'), drift: q('#drift') };
    this.mctx = this.el.mini.getContext('2d');
    this.promptT = 0; this.toastT = 0; this.cache = {};
    this.arrows = [];
    this.titleT = 6;
    this._shown = new WeakMap();
    // Everything that starts hidden starts truly hidden, not merely transparent (see setShown).
    for (const el of [this.el.prompt, this.el.toast, this.el.dlg, this.el.gauge, this.el.gaugeLbl,
      this.el.speedo, this.el.radio, this.el.drift]) this.setShown(el, false);
  }
  set(key, el, val, prop = 'textContent') { if (this.cache[key] !== val) { this.cache[key] = val; el[prop] = val; } }
  /**
   * Toggle a HUD node between its visible and off state. Opacity alone is not "hidden": the node keeps
   * painting (and compositing), stays in the accessibility tree and still exposes its stale text. The
   * `.off` class adds visibility:hidden + pointer-events:none, and aria-hidden marks it for assistive
   * tech. Opacity is still set so the existing fade-in transition runs when it comes back.
   */
  setShown(el, on) {
    if (this._shown.get(el) === on) return;
    this._shown.set(el, on);
    el.style.opacity = on ? 1 : 0;
    el.classList.toggle('off', !on);
    el.setAttribute('aria-hidden', on ? 'false' : 'true');
  }
  objective(stage, text, sub = '', distance = '') {
    this.set('st', this.el.stage, stage);
    this.objectiveDistance = distance;
    this.set('ot', this.el.text, `${text}${distance ? `<span class="distance">${distance}</span>` : ''}`, 'innerHTML');
    this.set('os', this.el.sub, sub, 'innerHTML');
  }
  stats(cash, gpus, heat, flashing) {
    this.set('cash', this.el.cash, '$' + Math.round(cash).toLocaleString('en-US'));
    this.set('gpus', this.el.gpus, gpus > 0 ? `GPUs ${gpus}` : '');
    const h = Math.max(0, Math.min(5, Math.ceil(heat)));
    let s = ''; for (let i = 0; i < 5; i++) s += `<span class="${i < h ? 'on' : 'off'}">★</span>`;
    this.set('heat', this.el.heat, s, 'innerHTML');
    this.el.heat.classList.toggle('flash', !!flashing && h > 0);
  }
  pursuit(text, color) { this.set('ps', this.el.pstate, text); if (this.cache.psc !== color) { this.cache.psc = color; this.el.pstate.style.color = color; } }
  prompt(html, t = 0.15) { this.set('pr', this.el.prompt, html, 'innerHTML'); this.promptT = t; }
  toast(big, small = '', t = 2.6) { this.set('to', this.el.toast, `${big}${small ? `<span class="small">${small}</span>` : ''}`, 'innerHTML'); this.toastT = t; }
  dialogue(who, line, opts = '') {
    if (!who) {
      this.setShown(this.el.dlg, false);
      // Drop the stale line so neither the DOM nor a screen reader can still surface a finished conversation.
      this.set('dw', this.el.who, ''); this.set('dl', this.el.line, ''); this.set('do', this.el.opts, '');
      return;
    }
    this.set('dw', this.el.who, who); this.set('dl', this.el.line, line, 'innerHTML'); this.set('do', this.el.opts, opts, 'innerHTML');
    this.setShown(this.el.dlg, true);
  }
  gauge(v) {
    const on = v > 0.04;
    this.setShown(this.el.gauge, on); this.setShown(this.el.gaugeLbl, on);
    this.el.gaugeBar.style.width = (v * 100).toFixed(1) + '%';
  }
  speedo(kmh) {
    if (kmh === null) { this.setShown(this.el.speedo, false); return; }
    this.setShown(this.el.speedo, true);
    this.set('sp', this.el.speedo, `${String(Math.round(kmh)).padStart(3, ' ')}<small>MPH</small>`, 'innerHTML');
  }
  // wayfinding chrome beside the minimap: heading + street, then a quiet trip line
  nav(heading, street, trip) { this.set('nh', this.el.navHd, heading); this.set('nn', this.el.navNm, street); this.set('nt', this.el.trip, trip); }
  // feet drifted in the current slide; null hides it
  drift(ft) {
    const on = ft !== null && ft >= 3;
    this.setShown(this.el.drift, on);
    if (on) this.set('dr', this.el.drift, `DRIFT <b>${Math.round(ft)}</b><small>FT</small>`, 'innerHTML');
  }
  radio(track) {
    this.set('rd', this.el.radio, `<span class="station">${track.station}</span>${track.title ? `<span class="track">${track.title}</span><span class="artist">${track.artist} · CC0</span>` : ''}`, 'innerHTML');
    this.setShown(this.el.radio, true); this.radioT = 4;
  }
  barrierFlash() { this.el.flash.style.opacity = 1; this.flashT = 0.35; }
  update(dt) {
    this.promptT -= dt; this.toastT -= dt; this.titleT -= dt;
    this.setShown(this.el.prompt, this.promptT > 0);
    this.setShown(this.el.toast, this.toastT > 0);
    this.setShown(this.el.title, this.titleT > 0);
    // The capture hint is only true while the mouse is free. Once pointer lock is held it is stale text.
    if (this.titleT > 0) this.set('th', this.el.titleHint, `WASD move · Mouse look · E interact · Esc pause${document.pointerLockElement ? '' : ' · Click to capture mouse'}`);
    if (this.radioT !== undefined && (this.radioT -= dt) < 0) this.setShown(this.el.radio, false);
    if (this.flashT !== undefined && (this.flashT -= dt) < 0) this.el.flash.style.opacity = 0;
  }
  hideTitle() { this.titleT = Math.min(this.titleT, 0.5); }

  // off-screen arrow pointing to a world target (objective); hidden when on screen
  arrow(i, cam, pos, color = '#B6F03C') {
    if (!this.arrows[i]) { const a = document.createElement('div'); a.className = 'arrow'; this.root.appendChild(a); this.arrows[i] = a; }
    const a = this.arrows[i];
    if (!pos) { a.style.display = 'none'; return; }
    const v = _v.set(pos.x, pos.y, pos.z).project(cam);
    const behind = v.z > 1;
    if (!behind && Math.abs(v.x) < 0.92 && Math.abs(v.y) < 0.88) { a.style.display = 'none'; return; }
    let x = v.x, y = v.y;
    if (behind) { x = -x; y = -y; }
    const ang = Math.atan2(x, y);
    const r = 0.86, k = r / Math.max(Math.abs(Math.sin(ang)), Math.abs(Math.cos(ang)));
    const sx = (Math.sin(ang) * k * 0.5 + 0.5) * window.innerWidth, sy = (-Math.cos(ang) * k * 0.5 + 0.5) * window.innerHeight;
    a.style.display = 'block';
    a.style.borderBottomColor = color;
    a.style.left = sx - 9 + 'px'; a.style.top = sy - 8 + 'px';
    a.style.transform = `rotate(${ang}rad)`;
  }
}
