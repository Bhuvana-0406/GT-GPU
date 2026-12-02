// Street chatter: now and then a person says a short line in a speech bubble over their head, in the game's
// tech-satire voice. Rare on purpose, so it stays funny:
//  - reactions (bumped on foot, a car near-miss, getting up after a car launch): a chance each time, at most one
//    reaction line every 6 s;
//  - overheard / passing lines (the founder walking within 3.5 m of someone, or driving slowly past them): at most
//    one every 22 s on foot and 30 s in a car, and nobody says a passing line twice within 90 s.
// Bubbles are two pooled DOM elements projected over the speaker's head: no draw calls, meshes or textures.
import * as THREE from 'three';
import { emoteClip } from '../entities/avatar.js';

const LINES = {
  bump: [
    'Watch it, I\'m mid-standup.',
    'Excuse you. I\'m on a call with my AI co-founder.',
    'Rude. I\'m literally pre-seed.',
    'Careful, I\'m carrying a whole context window.',
    'Bro, this is a walking one-on-one.',
    'My smart ring just logged that as a stress event.',
    'Did you just disrupt me?',
    'Personal space is a feature, not a bug.',
    'There goes my flow state. That was billable.',
    'Hey! I blocked out this walk as deep work!',
    'Ow. That\'s going in my newsletter.',
    'Sorry! Wait, why am I sorry? I\'m a founder too.',
    'Do you mind? I\'m walking at 10x.',
    'Wow. Zero situational awareness. Are you a chatbot?',
  ],
  dodge: [
    'Whoa! Even the robotaxis brake!',
    'Is anybody even driving that thing?!',
    'I\'m too pre-revenue to die!',
    'My heart rate just hit Series B.',
    'Watch it! I haven\'t vested yet!',
    'Saw my whole cap table flash before my eyes.',
    'Slow down! This isn\'t demo day!',
    'Okay, that was a very aggressive go-to-market.',
    'I just signed a lease! I can\'t die now!',
    'Hey! Sidewalks are for scooters and pitch decks!',
    'Near-death experience. Great, now I have a keynote.',
    'Whoa! My health plan is a token!',
  ],
  hit: [
    'I\'m okay! Logging it as a learning.',
    'That\'s a pivot. That\'s a full pivot.',
    'Nothing broken. Except my valuation.',
    'Flew further than my last funding round.',
    'I\'ve been laid off softer than that.',
    'Tell my standing desk I loved it.',
    'Hard fail on user safety. Filing a ticket.',
    'I need an incident report and a burrito.',
    'Ten out of ten. Would not iterate.',
    'Blameless postmortem? Really? Blameless?',
    'Somewhere a robotaxi is laughing at me.',
    'I\'m fine! Putting it on my resume.',
  ],
  passFoot: [
    '...so it\'s an agent that books meetings with other agents.',
    'Rent went up again. Landlord says it\'s priced for AI.',
    'Nineteen-dollar burrito. It had a QR code in it.',
    'We\'re not a wrapper. We\'re a thin, beautiful layer.',
    'Return to office? My office is this crosswalk.',
    'The fog\'s late today. Must be on a four-day week.',
    'My dog has more compute than my startup.',
    'I asked the chatbot for a co-founder. It suggested itself.',
    'We raised at a billion. On vibes. Strong vibes.',
    'My roommate\'s a bot. Pays rent, never does dishes.',
    'I\'ve been prompt-engineering my wedding vows.',
    'Tokens are the new rent. Rent is also still rent.',
    'Our moat is nobody understands the pitch deck.',
    'We pivoted from dog walking to dog walking, but agentic.',
    'Saw a robotaxi wait at a stop sign for forty minutes. Mood.',
    'I\'m not unemployed. I\'m in stealth.',
    'My therapist is a language model. She\'s booked out too.',
    'Another data center where the taqueria used to be.',
    'Hey, aren\'t you the founder with no compute? Bless.',
    'Nice hoodie. Startup, or cry for help?',
    'You look like you need a GPU. Or a nap.',
    'Every robotaxi here has better posture than me.',
  ],
  passCar: [
    'A human driving a car? So retro.',
    'Look, a manual driver! Somebody get a photo.',
    'Bold to drive yourself in this economy.',
    'That car has no spinning hat. Suspicious.',
    'Nice ride. Leased against your seed round?',
    'Honk if you\'re pre-revenue!',
    'Who even drives anymore? Sensors, people!',
  ],
};
// mission cast (matched on the start of their name tag): bumped, and getting up after a car strike
const CAST_LINES = [
  { re: /^Vance/, bump: ['Careful. My time is billed at two and twenty.', 'Bump me again and it\'s a down round.', 'That\'s a board seat you just cost me.'],
    hit: ['I\'m marking you down to zero.', 'That was a liquidation event.'] },
  { re: /^@/, bump: ['Don\'t dox me by standing that close.', 'I was never here. Neither were you.'],
    hit: ['Screenshotted. Thread incoming.', 'Logging off. Forever. After this.'] },
  { re: /^Blaze/, bump: ['Bro! Mind the vibes!', 'Unplanned collab. I respect it.'],
    hit: ['CONTENT! That\'s CONTENT!', 'Somebody clip that! Vertical!'] },
  { re: /^Priya/, bump: ['Love the energy. Open to new roles?', 'Bumping into talent is literally my job.'],
    hit: ['Okay, not a culture fit.', 'I\'ll still send you a calendar invite.'] },
  { re: /^Dr\. Ada/, bump: ['See? Unaligned. Everything is unaligned.', 'A near miss. I\'m adding it to the paper.'],
    hit: ['I predicted exactly this in a preprint.', 'My p(doom) just went up.'] },
];

// how often each reaction speaks (the rest just react with their body)
const CHANCE = { bump: 0.4, dodge: 0.5, hit: 0.6 };
const REACT_GAP = 6, FOOT_GAP = 22, CAR_GAP = 30, REPEAT_GAP = 90, SHOW_T = 3.2;

const CSS = `.chatb { position: fixed; left: 0; top: 0; max-width: 260px; padding: 6px 11px 7px; background: rgba(255,244,224,.94);
  color: #2A2638; font: 600 17px/1.18 Rajdhani, sans-serif; border-radius: 10px; box-shadow: 0 3px 0 rgba(42,38,56,.45);
  pointer-events: none; z-index: 9; opacity: 0; transition: opacity .25s; white-space: normal; text-align: center; }
.chatb::after { content: ''; position: absolute; left: 50%; bottom: -8px; margin-left: -8px; border: 8px solid transparent;
  border-bottom: 0; border-top-color: rgba(255,244,224,.94); }`;

const _v = new THREE.Vector3();

export class Chatter {
  constructor(game) {
    this.g = game;
    this.decks = {};
    this.reactT = 0; this.passT = 8; this.scanT = 0;
    this.saidAt = new WeakMap();
    this.stats = { lines: 0, bump: 0, dodge: 0, hit: 0, passFoot: 0, passCar: 0, cast: 0, last: '' };
    this.clock = 0;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.bubbles = [0, 1].map(() => { const el = document.createElement('div'); el.className = 'chatb'; document.body.appendChild(el); return { el, who: null, t: 0, h: 2 }; });
  }

  // a line from a kind's shuffled deck: every line once before any repeats
  pick(key, lines) {
    let d = this.decks[key];
    if (!d || !d.length) {
      d = this.decks[key] = [...lines];
      for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    }
    return d.pop();
  }

  /**
   * A reaction line, maybe. who: a Ped or NPC; kind: 'bump' | 'dodge' | 'hit'. Rate-limited and by chance, so most
   * bumps and near-misses pass in silence. Returns whether they spoke.
   */
  react(who, kind) {
    if (this.reactT > 0 || this.g.mode === 'talk' || Math.random() > CHANCE[kind]) return false;
    const cast = who.def && CAST_LINES.find((c) => c.re.test(who.def.name));
    if (who.def && !cast) return false;
    const text = cast ? this.pick(`${kind}:${cast.re}`, cast[kind === 'hit' ? 'hit' : 'bump']) : this.pick(kind, LINES[kind]);
    if (!this.show(who, text)) return false;
    this.reactT = REACT_GAP;
    this.stats[cast ? 'cast' : kind]++;
    return true;
  }

  show(who, text) {
    const pos = who.group.position;
    if (!this.onScreen(pos, 2)) return false;
    const b = this.bubbles.find((x) => !x.who) || this.bubbles.reduce((a, x) => (x.t < a.t ? x : a));
    b.who = who; b.t = SHOW_T; b.h = who.def ? 2.7 : 2.15;
    b.el.textContent = text;
    b.el.style.opacity = '1';
    this.place(b);
    this.saidAt.set(who, this.clock);
    this.stats.lines++; this.stats.last = text;
    this.g.audio?.play('blip', 0.22, 1.25 + Math.random() * 0.3);
    return true;
  }

  // in front of the camera, inside the frame, within 30 m
  onScreen(pos, h) {
    const cam = this.g.camera;
    if (cam.position.distanceTo(pos) > 30) return false;
    _v.set(pos.x, pos.y + h, pos.z).project(cam);
    return _v.z < 1 && Math.abs(_v.x) < 0.9 && Math.abs(_v.y) < 0.9;
  }

  place(b) {
    const p = b.who.group.position;
    _v.set(p.x, p.y + b.h, p.z).project(this.g.camera);
    const w = b.el.offsetWidth, hh = b.el.offsetHeight;
    const x = (_v.x * 0.5 + 0.5) * window.innerWidth - w / 2, y = (-_v.y * 0.5 + 0.5) * window.innerHeight - hh - 10;
    b.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    b.el.style.visibility = _v.z < 1 ? 'visible' : 'hidden';
  }

  // passing lines: someone near the founder (on foot), or beside the player's car rolling slowly past
  scan() {
    const g = this.g, car = g.player.car;
    if (g.mode === 'talk') return;
    const at = car ? car.curP : g.founder.cur;
    if (car) { const sp = Math.abs(car.speed); if (sp < 2 || sp > 13) return; }
    else if (g.founder.reacting) return;
    const reach = car ? 6 : 3.5;
    let best = null, bd = reach;
    for (const p of g.peds.list) {
      if (!p.group.visible || p.reacting || p.pauseT > 0 || !p.avatar.root.visible) continue;
      const d = Math.hypot(p.cur.x - at.x, p.cur.z - at.z);
      if (d >= bd || this.clock - (this.saidAt.get(p) ?? -1e9) < REPEAT_GAP) continue;
      best = p; bd = d;
    }
    if (!best || Math.random() > 0.15) return;
    const kind = car ? 'passCar' : 'passFoot';
    if (!this.show(best, this.pick(kind, LINES[kind]))) return;
    this.stats[kind]++; this.passT = car ? CAR_GAP : FOOT_GAP;
    // someone standing talks with their hands (a walker's legs belong to the walk cycle, so they just say it)
    if (best.loiter) best.avatar.emote(emoteClip('chat', best.sex), 2.6);
  }

  update(dt) {
    this.clock += dt;
    this.reactT -= dt; this.passT -= dt; this.scanT -= dt;
    if (this.passT <= 0 && this.scanT <= 0) { this.scanT = 0.4; this.scan(); }
    for (const b of this.bubbles) {
      if (!b.who) continue;
      b.t -= dt;
      if (b.t <= 0 || !b.who.group.visible || this.g.mode === 'talk') { b.who = null; b.el.style.opacity = '0'; continue; }
      this.place(b);
    }
  }
}
