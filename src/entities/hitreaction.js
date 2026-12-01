// Cartoon hit reaction shared by pedestrians and mission characters: a kinematic flight (no ragdoll physics to blow
// up) — launched, backflip and spin through the air, splat against a wall if one is in the way, one bounce, lie flat,
// get back up. Also the sideways dive people make to get out of a car's path.

// Launch velocity for a person struck by a car moving at (lvx, lvz) m/s, speed sp: far more than the car's own
// speed, a random sideways kick so they leave the car's path, and a high arc. At 15 m/s: ~2.3 s airborne, ~45 m.
export function launchVelocity(lvx, lvz, sp) {
  const l = Math.hypot(lvx, lvz) || 1, fx = lvx / l, fz = lvz / l;
  const fwd = Math.max(sp * 1.4, 9), side = (Math.random() < 0.5 ? -1 : 1) * sp * (0.2 + Math.random() * 0.25);
  return { vx: fx * fwd - fz * side, vy: Math.min(14, 5 + sp * 0.4), vz: fz * fwd + fx * side, spin: 8 + sp * 0.4 };
}

export class HitReaction {
  /**
   * Args:
   *   v: {vx, vy, vz} launch velocity (m/s); spin: backflip rate (rad/s, negative leans forward for a dive);
   *   downT: seconds lying down before getting up; dive: a dive (face-down, no flip, no twist).
   */
  constructor(v, spin, downT, dive = false) {
    this.vx = v.vx; this.vy = v.vy; this.vz = v.vz;
    this.spin = spin; this.downT = downT; this.dive = dive;
    this.phase = 'air'; this.t = 0; this.bounced = false; this.tumble = 0;
    this.twist = dive ? 0 : (Math.random() - 0.5) * 9; // spin about the vertical too, for a cartwheeling tumble
    this.splat = false;
  }

  /**
   * Advances the flight one step. pos {x, y, z} (feet) is updated in place. groundAt(x, z, nearY) returns the ground
   * height or null; blocked(x, z) is true inside a building. Returns the yaw change this step (twist).
   */
  step(dt, pos, groundAt, blocked) {
    this.t += dt;
    if (this.phase !== 'air') {
      if (this.phase === 'down' && this.t > this.downT) { this.phase = 'up'; this.t = 0; }
      else if (this.phase === 'up' && this.t > 0.45) this.phase = 'done';
      return 0;
    }
    if (!this.origin) this.origin = { x: pos.x, z: pos.z };
    this.vy -= 9.81 * dt;
    let nx = pos.x + this.vx * dt, nz = pos.z + this.vz * dt;
    // cartoon splat: hitting a building stops them dead against it, then they slide down the wall
    if (blocked(nx, nz)) { this.vx = 0; this.vz = 0; this.splat = true; nx = pos.x; nz = pos.z; this.vy = Math.min(this.vy, 0); }
    let ny = pos.y + this.vy * dt;
    this.tumble -= this.spin * dt;
    if (this.dive) this.tumble = Math.min(this.tumble, Math.PI / 2); // lean into a dive, no flip
    const gy = groundAt(nx, nz, pos.y);
    // safety: no ground found under them for 4 s (off the map, a gap in the ground mesh) ends the flight where they
    // are, so nobody falls through the world
    if (gy === null && this.t > 4) { this.phase = 'down'; this.t = 0; this.dist = Math.hypot(nx - this.origin.x, nz - this.origin.z); }
    if (gy !== null && ny <= gy && this.vy < 0) {
      ny = gy;
      if (!this.bounced && this.vy < -3) { this.bounced = true; this.vy *= -0.35; this.vx *= 0.5; this.vz *= 0.5; } // one bounce
      else { this.phase = 'down'; this.t = 0; this.dist = Math.hypot(nx - this.origin.x, nz - this.origin.z); }
    }
    pos.x = nx; pos.y = ny; pos.z = nz;
    this.peakY = Math.max(this.peakY ?? ny, ny); this.originY ??= ny;
    return this.twist * dt;
  }

  get done() { return this.phase === 'done'; }

  // Body pitch for the pose: tumbling in the air, flat while down (face-down after a dive, on the back after a
  // launch), swinging back upright while getting up.
  pitch() {
    const flat = this.dive ? Math.PI / 2 : -Math.PI / 2;
    if (this.phase === 'air') return this.splat ? flat * 0.5 : this.tumble;
    if (this.phase === 'down') return flat;
    return this.phase === 'up' ? flat * (1 - Math.min(1, this.t / 0.45)) : 0;
  }
}
