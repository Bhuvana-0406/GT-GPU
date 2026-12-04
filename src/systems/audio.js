// Web Audio: unlocked on first input. RPM-pitched engine (crossfaded loops), slip squeal, crash/siren/pickup SFX,
// footsteps, city ambience, switchable CC0 radio that ducks under dialogue. ±6% pitch on repeated samples.
import { loadAudioBuffer } from '../core/assets.js';

const A = 'audio-opengameart/', F = 'audio-freesound/', K = 'kenney-media/';
const ENGINE = [{ f: A + 'car-engine-loops/loop_0.wav', rpm: 900 }, { f: A + 'car-engine-loops/loop_2_0.wav', rpm: 2600 }, { f: A + 'car-engine-loops/loop_4_0.wav', rpm: 4800 }];
const STATIONS = [
  { name: 'SYNTH 101.3', tracks: [
    { title: 'City Lights at Night', artist: 'Ondrosik', file: 'music-cc0/city-lights-at-night/city-lights-at-night.mp3', source: 'https://freemusicarchive.org/music/Ondrosik/burnout/city-lights-at-night/' },
    { title: 'High Technologic Beat Explosion', artist: 'Loyalty Freak Music', file: 'music-cc0/high-technologic-beat-explosion/high-technologic-beat-explosion.mp3', source: 'https://freemusicarchive.org/music/Loyalty_Freak_Music/ROBOT_DANCE_/Loyalty_Freak_Music_-_ROBOT_DANCE__-_02_High_Technologic_Beat_Explosion/' },
  ] },
  { name: 'LOFI FOG FM', tracks: [
    { title: 'Foggy Headed', artist: 'HoliznaCC0', file: 'music-cc0/foggy-headed/foggy-headed.mp3', source: 'https://freemusicarchive.org/music/holiznacc0/lo-fi-and-chill/foggy-headed/' },
    { title: 'Dreamers', artist: 'HoliznaCC0', file: 'music-cc0/dreamers/dreamers.mp3', source: 'https://freemusicarchive.org/music/holiznacc0/forager/dreamers/' },
  ] },
  { name: 'CHASE RADIO', tracks: [
    { title: '50 Over the Speed Limit', artist: 'HoliznaCC0', file: 'music-cc0/50-over-the-speed-limit/50-over-the-speed-limit.mp3', source: 'https://freemusicarchive.org/music/holiznacc0/power-pop/50-over-the-speed-limit/' },
    { title: 'City in the Rearview', artist: 'HoliznaCC0', file: 'music-cc0/city-in-the-rearview/city-in-the-rearview.mp3', source: 'https://freemusicarchive.org/music/holiznacc0/we-drove-all-night/city-in-the-rearview/' },
  ] },
  { name: 'HOOPTIE HITS', tracks: [
    { title: 'Hooptie with the Windows Down', artist: 'HoliznaCC0', file: 'music-cc0/hooptie-with-the-windows-down/hooptie-with-the-windows-down.mp3', source: 'https://freemusicarchive.org/music/holiznacc0/city-slacker/hooptie-with-the-windows-down/' },
    { title: 'Funky Pop', artist: 'HoliznaCC0', file: 'music-cc0/funky-pop/funky-pop.mp3', source: 'https://freemusicarchive.org/music/holiznacc0/power-pop/funky-pop/' },
  ] },
  { name: 'RADIO OFF', tracks: [] },
];

// The pause menu exposes these same track records as durable credits; all are CC0 1.0.
export const MUSIC_CREDITS = STATIONS.flatMap((station) => station.tracks.map((track) => ({ ...track, station: station.name })));

export class AudioSys {
  constructor() { this.ctx = null; this.ready = false; this.buf = {}; this.station = 0; this.duck = 1; this.stepT = 0; this.volume = 0.8; this.muted = false; }
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = this.ctx = new C();
    this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : this.volume; this.master.connect(ctx.destination);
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
    if (this.radioSrc) { try { this.radioSrc.stop(); } catch { /* already stopped */ } this.radioSrc = null; }
    const st = STATIONS[this.station];
    if (!st.tracks.length) return { station: st.name, title: '', artist: '' };
    const track = st.tracks[Math.floor(Math.random() * st.tracks.length)];
    const my = this.station;
    loadAudioBuffer(this.ctx, track.file).then((b) => {
      if (!b || my !== this.station) return;
      const s = this.ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(this.music); s.start(0, Math.random() * Math.max(1, b.duration - 30));
      this.radioSrc = s;
    });
    return { station: st.name, title: track.title, artist: track.artist };
  }
  setVolume(value) {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }
  setMuted(muted) {
    this.muted = muted;
    this.setVolume(this.volume ?? 0.8);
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
