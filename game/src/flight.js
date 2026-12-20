// Flight model and the autopilot that play-tests every sortie headlessly.
// The model is arcade-honest: throttle sets thrust against drag, pitch trades
// speed for height, bank turns the nose, and slow flight stalls.

import { terrainHeight, riverX, STRIP, START } from './world.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function newPlane() {
  return {
    x: START.x, y: START.y, z: START.z,
    heading: START.heading, pitch: 0, roll: 0,
    speed: START.speed, throttle: 0.72, vy: 0,
    gear: false, brake: false, fuel: 100, g: 1, hull: 100,
    stalled: false, onGround: false, crashed: false, landed: false,
    touchdownVs: 0, propAngle: 0, shake: 0,
  };
}

export function forwardOf(p) {
  const cp = Math.cos(p.pitch);
  return [Math.sin(p.heading) * cp, Math.sin(p.pitch), -Math.cos(p.heading) * cp];
}

// ctl: {pitch:-1..1 (pull positive), roll:-1..1, rudder:-1..1, throttleDelta, brake}
export function stepPlane(p, ctl, dt, env) {
  if (p.crashed || p.landed) return;
  p.throttle = clamp(p.throttle + (ctl.throttleDelta || 0) * dt, 0, 1);
  const authority = clamp(p.speed / 34, 0.25, 1.15);
  p.pitch = clamp(p.pitch + (ctl.pitch || 0) * 0.85 * authority * dt, -0.85, 0.75);
  p.roll += ((ctl.roll || 0) * 1.05 - p.roll) * Math.min(1, dt * 3.2);
  // Banked lift turns the aircraft; rudder adds a little direct yaw.
  const turnRate = (9.81 * Math.tan(clamp(p.roll, -1.1, 1.1))) / Math.max(18, p.speed);
  p.heading = wrapPi(p.heading + (turnRate + (ctl.rudder || 0) * 0.16 * authority) * dt);

  const stallSpeed = 23;
  p.stalled = p.speed < stallSpeed && !p.onGround;
  if (p.stalled) {
    p.pitch = clamp(p.pitch - dt * 0.9, -0.85, 0.75); // nose drops
    p.shake = Math.min(1, p.shake + dt * 3);
  } else {
    p.shake = Math.max(0, p.shake - dt * 2.5);
  }

  // Hull damage is a decision, not a decoration: dust devils, over-G turns
  // and ground scrapes bend the airframe, and a bent engine caps thrust so
  // the pilot must choose between the next ring and getting home.
  if (env.damageRate) p.hull = clamp(p.hull - env.damageRate * dt, 0, 100);
  if (Math.abs(p.g) > 3.6) p.hull = clamp(p.hull - (Math.abs(p.g) - 3.6) * 2.4 * dt, 0, 100);
  const engineHealth = p.hull < 35 ? 0.55 + p.hull / 100 : 1;
  const thrust = p.throttle * 17.0 * engineHealth * (p.fuel > 0 ? 1 : 0);
  const drag = 0.0034 * p.speed * p.speed + (p.gear ? 1.6 : 0) + (p.brake ? 4.2 : 0)
    + Math.abs(Math.sin(p.roll)) * 0.9;
  const gravityAlongPath = -9.81 * Math.sin(p.pitch) * 0.82;
  p.speed = clamp(p.speed + (thrust - drag + gravityAlongPath) * dt, 0, 118);
  p.fuel = Math.max(0, p.fuel - dt * (0.10 + p.throttle * 0.30));
  p.g = 1 / Math.max(0.35, Math.cos(p.roll)) + (ctl.pitch || 0) * p.speed * 0.012;

  const f = forwardOf(p);
  const liftSink = p.stalled ? -7.5 : 0;
  p.vy = f[1] * p.speed + liftSink + (env.lift || 0);
  p.x += (f[0] * p.speed + (env.windX || 0)) * dt;
  p.z += (f[2] * p.speed + (env.windZ || 0)) * dt;
  p.y += p.vy * dt;
  p.propAngle += dt * (6 + p.throttle * 55);

  const ground = terrainHeight(p.x, p.z);
  const onStrip = Math.abs(p.x - STRIP.x) < STRIP.width / 2 + 6
    && Math.abs(p.z - STRIP.z) < STRIP.length / 2;
  if (p.y <= ground + 1.6) {
    p.y = ground + 1.6;
    const gentle = p.vy > -4.2 && Math.abs(p.roll) < 0.36 && Math.abs(wrapPi(p.heading)) < 0.6;
    if (onStrip && p.gear && gentle && p.speed < 62) {
      p.landed = true; p.onGround = true; p.touchdownVs = p.vy;
    } else if (onStrip && p.gear && p.vy > -7 && p.speed < 70) {
      p.landed = true; p.onGround = true; p.touchdownVs = p.vy; // firm arrival
    } else if (p.gear && gentle && p.speed < 56 && ground > 118) {
      // Rough-field landing on the plateau: bent gear, mail intact.
      p.landed = true; p.onGround = true; p.touchdownVs = p.vy;
    } else {
      p.crashed = true; p.onGround = true; p.touchdownVs = p.vy;
    }
    p.speed = 0;
  }
}

// Ring pass test: the plane crosses the ring's plane inside its radius.
export function ringCrossing(prev, now, ring) {
  const nx = Math.sin(ring.heading), nz = -Math.cos(ring.heading);
  const dPrev = (prev.x - ring.x) * nx + (prev.z - ring.z) * nz;
  const dNow = (now.x - ring.x) * nx + (now.z - ring.z) * nz;
  if (dPrev === 0 || Math.sign(dPrev) === Math.sign(dNow)) return -1;
  const t = Math.abs(dPrev) / (Math.abs(dPrev) + Math.abs(dNow));
  const cx = prev.x + (now.x - prev.x) * t;
  const cy = prev.y + (now.y - prev.y) * t;
  const cz = prev.z + (now.z - prev.z) * t;
  const off = Math.hypot(cx - ring.x, cy - ring.y, cz - ring.z);
  return off <= ring.r ? off : -1;
}

// Parcels: thrown with the plane's velocity, drag slows them, a small
// parachute opens after a second so a good drop drifts onto the circle.
export function newParcel(p) {
  const f = forwardOf(p);
  return {
    x: p.x, y: p.y - 1.5, z: p.z,
    vx: f[0] * p.speed, vy: f[1] * p.speed - 1, vz: f[2] * p.speed,
    age: 0, landed: false, scored: false,
  };
}
export function stepParcel(parcel, dt, windX, windZ) {
  if (parcel.landed) return;
  parcel.age += dt;
  const chute = parcel.age > 1.0;
  const dragK = chute ? 0.85 : 0.06;
  parcel.vx += ((windX || 0) - parcel.vx) * dragK * dt;
  parcel.vz += ((windZ || 0) - parcel.vz) * dragK * dt;
  const terminal = chute ? -6.5 : -55;
  parcel.vy += (-9.81 - (parcel.vy - terminal) * (chute ? 1.6 : 0.02)) * dt;
  parcel.x += parcel.vx * dt;
  parcel.y += parcel.vy * dt;
  parcel.z += parcel.vz * dt;
  const ground = terrainHeight(parcel.x, parcel.z);
  if (parcel.y <= ground + 0.6) { parcel.y = ground + 0.6; parcel.landed = true; }
}

// The rival pace plane flies the objective line at a steady pace so the
// player always has somebody to beat. It is scenery with a stopwatch.
export function rivalPose(sortie, t) {
  const pts = [{ x: START.x, y: START.y, z: START.z },
    ...sortie.objectives.map((o) => ({ x: o.x, y: o.kind === 'ring' ? o.y : o.y + 70, z: o.z })),
    { x: STRIP.x, y: STRIP.y + 40, z: STRIP.z + STRIP.length / 2 }];
  const total = sortie.par;
  const frac = clamp(t / total, 0, 1);
  // Arc-length walk over the polyline.
  const segs = [];
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    segs.push(l); len += l;
  }
  let want = frac * len;
  for (let i = 0; i < segs.length; i++) {
    if (want <= segs[i] || i === segs.length - 1) {
      const k = segs[i] > 0 ? clamp(want / segs[i], 0, 1) : 0;
      const a = pts[i], b = pts[i + 1];
      return {
        x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k + Math.sin(t * 0.7) * 2,
        z: a.z + (b.z - a.z) * k,
        heading: Math.atan2(b.x - a.x, -(b.z - a.z)),
        pitch: Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z)),
        roll: clamp(wrapPi(Math.atan2(b.x - a.x, -(b.z - a.z))) * 0.2, -0.5, 0.5),
        done: frac >= 1,
      };
    }
    want -= segs[i];
  }
  return { x: STRIP.x, y: STRIP.y + 40, z: STRIP.z, heading: 0, pitch: 0, roll: 0, done: true };
}

// ---- autopilot -------------------------------------------------------------
// Steers to a target point with bank-to-turn and pitch-to-height, slows for
// the strip, and lines up on final. Used by ?test=all and the attract mode.
export class Autopilot {
  constructor() { this.phase = 'course'; }
  control(p, target, opts = {}) {
    const dx = target.x - p.x, dz = target.z - p.z;
    const dist = Math.hypot(dx, dz);
    const wantHeading = Math.atan2(dx, -dz);
    const herr = wrapPi(wantHeading - p.heading);
    // Ask for a turn rate, then convert it to the bank that produces it.
    // Saturating the roll stick instead is how the plane ends up in a wall.
    const wantTurn = clamp(herr * 0.62, -0.34, 0.34);
    const rollCmd = clamp(Math.atan((wantTurn * Math.max(24, p.speed)) / 9.81) / 1.05, -1, 1);
    const dy = target.y - p.y;
    const wantPitch = clamp(Math.atan2(dy, Math.max(90, dist)) * 1.2, -0.42, 0.38);
    const pitchCmd = clamp((wantPitch - p.pitch) * 2.8, -1, 1);
    const wantSpeed = opts.speed ?? (dist < 500 ? 46 : 62);
    const throttleDelta = clamp((wantSpeed - p.speed) * 0.06, -0.7, 0.7);
    return { pitch: pitchCmd, roll: rollCmd, rudder: clamp(herr * 0.35, -0.5, 0.5), throttleDelta, dist, herr };
  }
  // Final approach: fly to a gate south of the strip, line up, then descend
  // on a glidepath to a touchdown point a little past the threshold. If the
  // approach goes wrong, go around and try again instead of circling low.
  landing(p) {
    const thresholdZ = STRIP.z + STRIP.length / 2;
    const gate = { x: STRIP.x, y: STRIP.y + 118, z: thresholdZ + 1150 };
    if (this.phase === 'final' && p.z < STRIP.z - 120 && !p.landed) this.phase = 'course';
    if (this.phase === 'course') {
      const toGate = Math.hypot(gate.x - p.x, gate.z - p.z);
      const aligned = Math.abs(p.x - STRIP.x) < 150 && Math.abs(wrapPi(p.heading)) < 0.55 && p.z > thresholdZ + 300;
      if (toGate > 300 || !aligned) {
        return { ...this.control(p, gate, { speed: 50 }), aim: gate };
      }
      this.phase = 'final';
    }
    p.gear = true;
    const touchdown = { x: STRIP.x, y: STRIP.y, z: thresholdZ - 230 };
    // Aim ahead of the nose once close, so passing the touchdown point does
    // not flip the steering around at flare height.
    const aimZ = Math.min(touchdown.z, p.z - 420);
    const ctl = this.control(p, { x: touchdown.x, y: p.y, z: aimZ }, { speed: 34 });
    // Vertical speed follows height above the strip: brisk up high, a
    // whisper at the flare.
    const height = p.y - STRIP.y;
    ctl.roll = clamp(ctl.roll, -0.5, 0.5); // no steep banks at flare height
    const wantVy = height > 30 ? -3.6 : clamp(-height * 0.17, -3.2, -0.85);
    const wantPitch = Math.asin(clamp(wantVy / Math.max(24, p.speed), -0.3, 0.3));
    ctl.pitch = clamp((wantPitch - p.pitch) * 3.0, -1, 1);
    if (height < 14) ctl.brake = false;
    return { ...ctl, aim: touchdown };
  }
}

export { clamp, wrapPi, riverX };
