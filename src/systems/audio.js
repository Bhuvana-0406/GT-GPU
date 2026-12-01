// Web Audio: unlocked on first input. RPM-pitched engine (crossfaded loops), slip squeal, crash/siren/pickup SFX,
// footsteps, city ambience, switchable CC0 radio that ducks under dialogue. ±6% pitch on repeated samples.
import { loadAudioBuffer } from '../core/assets.js';

const A = 'audio-opengameart/', F = 'audio-freesound/', K = 'kenney-media/';
const ENGINE = [{ f: A + 'car-engine-loops/loop_0.wav', rpm: 900 }, { f: A + 'car-engine-loops/loop_2_0.wav', rpm: 2600 }, { f: A + 'car-engine-loops/loop_4_0.wav', rpm: 4800 }];
export const STATIONS = [
  { name: 'SYNTH 101.3', files: ['music-cc0/city-lights-at-night/city-lights-at-night.mp3', 'music-cc0/high-technologic-beat-explosion/high-technologic-beat-explosion.mp3'] },
  { name: 'LOFI FOG FM', files: ['music-cc0/foggy-headed/foggy-headed.mp3', 'music-cc0/dreamers/dreamers.mp3'] },
  { name: 'CHASE RADIO', files: ['music-cc0/50-over-the-speed-limit/50-over-the-speed-limit.mp3', 'music-cc0/city-in-the-rearview/city-in-the-rearview.mp3'] },
  { name: 'HOOPTIE HITS', files: ['music-cc0/hooptie-with-the-windows-down/hooptie-with-the-windows-down.mp3', 'music-cc0/funky-pop/funky-pop.mp3'] },
  { name: 'RADIO OFF', files: [] },
];

export class AudioSys {
  constructor() { this.ctx = null; this.ready = false; this.buf = {}; this.station = 0; this.duck = 1; this.stepT = 0; }
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = this.ctx = new C();
    this.master = ctx.createGain(); this.master.gain.value = 0.8; this.master.connect(ctx.destination);
    this.sfx = ctx.createGain(); this.sfx.connect(this.master);
    this.music = ctx.createGain(); this.music.gain.value = 0; this.music.connect(this.master);
    this.load();
  }
  async load() {
    const ctx = this.ctx;
    const L = (k, p) => loadAudioBuffer(ctx, p).then((b) => { this.buf[k] = b; });
    await Promise.all([
      ...ENGINE.map((e, i) => L('eng' + i, e.f)),
      L('squeal', A + 'tire-squeal-loop/tires_squal_loop.wav'), L('amb', F + 'city-traffic/city-traffic.mp3'),
      L('siren', F + 'police-siren/police-siren.mp3'), L('crash', F + 'crash-short/crash-short.mp3'), L('bigcrash', F + 'car-crash/car-crash.mp3'),
      L('horn', F + 'car-horn/car-horn.mp3'), L('start', A + 'car-engine-start/generic_car_startengine.wav'), L('alarm', A + 'alarm/alarm_0.wav'),
      L('chime', K + 'interface-sounds/confirmation_002.ogg'), L('pop', K + 'interface-sounds/drop_002.ogg'), L('blip', K + 'interface-sounds/click_002.ogg'),
      L('cash', K + 'interface-sounds/confirmation_004.ogg'), L('err', K + 'interface-sounds/error_004.ogg'), L('metal', K + 'impact-sounds/impactMetal_heavy_001.ogg'),
      ...[0, 1, 2, 3, 4].map((i) => L('step' + i, K + `impact-sounds/footstep_concrete_00${i}.ogg`)),
    ]);
    // looping beds
    this.eng = ENGINE.map((e, i) => this.loop('eng' + i, 0));
    this.squeal = this.loop('squeal', 0);
    this.amb = this.loop('amb', 0.22);
    this.siren = this.loop('siren', 0);
    this.ready = true;
  }
  loop(k, vol) {
    if (!this.buf[k]) return null;
    const s = this.ctx.createBufferSource(); s.buffer = this.buf[k]; s.loop = true;
    const g = this.ctx.createGain(); g.gain.value = vol;
    s.connect(g); g.connect(this.sfx); s.start();
    return { s, g };
  }
  play(k, vol = 1, rate = 1) {
    if (!this.ctx || !this.buf[k]) return;
    const s = this.ctx.createBufferSource(); s.buffer = this.buf[k];
    s.playbackRate.value = rate * (0.94 + Math.random() * 0.12);
    const g = this.ctx.createGain(); g.gain.value = vol;
    s.connect(g); g.connect(this.sfx); s.start();
  }
  setRadio(i) {
    if (!this.ctx) return;
    this.station = i % STATIONS.length;
    if (this.radioSrc) { try { this.radioSrc.stop(); } catch (e) { /* */ } this.radioSrc = null; }
    const st = STATIONS[this.station];
    if (!st.files.length) return st.name;
    const f = st.files[Math.floor(Math.random() * st.files.length)];
    const my = this.station;
    loadAudioBuffer(this.ctx, f).then((b) => {
      if (!b || my !== this.station) return;
      const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(this.music); s.start(0, Math.random() * Math.max(1, b.duration - 30));
      this.radioSrc = s;
    });
    return st.name;
  }
  // per frame
  update(dt, st) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const set = (n, v) => n && n.g.gain.setTargetAtTime(v, t, 0.08);
    if (st.driving) {
      const rpm = 900 + Math.min(1, Math.abs(st.speed) / 40) * 4200 + st.throttle * 500;
      for (let i = 0; i < ENGINE.length; i++) {
        const e = ENGINE[i];
        const d = Math.abs(Math.log2(rpm / e.rpm));
        set(this.eng[i], Math.max(0, 1 - d) * 0.32);
        if (this.eng[i]) this.eng[i].s.playbackRate.setTargetAtTime(rpm / e.rpm, t, 0.05);
      }
      set(this.squeal, Math.min(0.5, Math.max(0, (st.slip - 0.25) * 1.3)) * (Math.abs(st.speed) > 5 ? 1 : 0));
    } else { for (const e of this.eng) set(e, 0); set(this.squeal, 0); }
    set(this.siren, st.heat > 0 ? Math.min(0.32, 0.12 + st.nearPursuer * 0.25) : 0);
    this.duck += ((st.dialogue ? 0.25 : 1) - this.duck) * Math.min(1, dt * 6);
    this.music.gain.setTargetAtTime(st.driving ? 0.38 * this.duck : 0, t, 0.3);
    set(this.amb, 0.2 * (st.driving ? 0.5 : 1) * this.duck);
    // footsteps on foot
    if (!st.driving && st.footSpeed > 0.5) {
      this.stepT -= dt * (st.footSpeed / 1.4) * 1.8;
      if (this.stepT <= 0) { this.stepT = 1; this.play('step' + Math.floor(Math.random() * 5), 0.25); }
    }
  }
}
