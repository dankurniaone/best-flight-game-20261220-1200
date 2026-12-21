// Festival balloons: the canyon town flies striped hot-air balloons over
// the river on every sortie, lantern-lit after dark. They are the risk
// line of the course. Graze one close without touching it and the combo
// pays out; clip the envelope and the hull takes the hit and the combo
// dies. They drift across the canyon on the wind, so the safe line and
// the paying line are never quite the same line twice.

import { makeRng, terrainHeight } from './world.js';

// Graze window, metres from envelope centre: inside CLIP is a collision,
// inside GRAZE (and past the balloon) is a paying near miss.
export const BALLOON_CLIP = 18;
export const BALLOON_GRAZE = 46;

// Envelope schemes: main gore, alternate gore, basket band.
export const BALLOON_SCHEMES = [
  { main: [0.85, 0.24, 0.16], alt: [0.97, 0.90, 0.76], band: [0.55, 0.16, 0.12] },
  { main: [0.10, 0.55, 0.58], alt: [0.97, 0.90, 0.76], band: [0.08, 0.34, 0.40] },
  { main: [0.45, 0.28, 0.68], alt: [0.98, 0.72, 0.28], band: [0.30, 0.18, 0.48] },
  { main: [0.96, 0.62, 0.14], alt: [0.80, 0.26, 0.20], band: [0.62, 0.36, 0.10] },
];

// One balloon hangs off the shoulder of most objectives, close enough to
// tempt a graze on the way through, far enough that the plain route
// through the ring or over the circle never touches it.
export function makeBalloons(sortie, seed) {
  const rng = makeRng(seed * 104729 + sortie.id * 7919);
  const balloons = [];
  sortie.objectives.forEach((obj, i) => {
    if (i === sortie.objectives.length - 1 && sortie.objectives.length > 5) return;
    const side = i % 2 === 0 ? 1 : -1;
    const anchorX = obj.x + side * (104 + rng() * 34);
    const anchorY = obj.kind === 'ring' ? obj.y + 16 + rng() * 18 : obj.y + 92 + rng() * 22;
    balloons.push({
      anchorX,
      anchorY,
      anchorZ: obj.z + 190 + rng() * 90,
      x: anchorX, y: anchorY, z: obj.z + 220,
      phase: rng() * Math.PI * 2,
      drift: 26 + rng() * 22, // metres of sideways wander
      scheme: BALLOON_SCHEMES[i % BALLOON_SCHEMES.length],
      radius: 15,
      scored: false, // grazed already, pays once
      popped: false,
      fall: 0,
    });
  });
  return balloons;
}

// Balloons ride the wind: a slow sideways sway across the canyon and a
// gentle bob, burner flaring on the climb. A popped envelope folds and
// sinks to the rocks.
export function driftBalloons(balloons, time, dt) {
  for (const b of balloons) {
    if (b.popped) {
      b.fall += dt;
      b.y = Math.max(terrainHeight(b.x, b.z) + 9, b.y - dt * (7 + b.fall * 5));
      b.x += dt * 3;
      continue;
    }
    b.x = b.anchorX + Math.sin(time * 0.11 + b.phase) * b.drift;
    b.z = b.anchorZ + Math.cos(time * 0.07 + b.phase * 1.7) * 18;
    b.y = b.anchorY + Math.sin(time * 0.32 + b.phase) * 5.5;
  }
}
