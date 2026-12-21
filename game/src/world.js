// Ember Canyon Post — the world: a winding river canyon cut into a red-rock
// plateau, an adobe town on a bench above the water, and a dirt strip on the
// mesa top. Everything is placed from a seed so a given seed always builds
// the same canyon, the same cacti and the same town.

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return function next() {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

// Small value-noise field, hash based so it needs no tables.
function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

// The river snakes north. x is east, z is south-positive, y is up, metres.
export function riverX(z) {
  return 430 * Math.sin(z * 0.00042) + 190 * Math.sin(z * 0.00125 + 1.7);
}
export function riverSlope(z) {
  return (riverX(z + 30) - riverX(z - 30)) / 60;
}

export const PLATEAU_Y = 152;

// The mesa-top strip, east of the canyon near the north end of the course.
export const STRIP = (() => {
  const z = -3350;
  return { x: riverX(z) + 640, z, y: PLATEAU_Y, length: 760, width: 46, heading: 0 };
})();

// Adobe town on a bench west of the river, mid-course.
export const TOWN = (() => {
  const z = 260;
  return { x: riverX(z) - 300, z, y: 58 };
})();

export function terrainHeight(x, z) {
  const d = Math.abs(x - riverX(z));
  const wall = smooth(95, 360, d);
  const floor = 1.2 + 2.1 * noise2(x * 0.01, z * 0.01);
  let plateau = PLATEAU_Y
    + 30 * (noise2(x * 0.0011 + 9, z * 0.0011) - 0.5)
    + 14 * (noise2(x * 0.004, z * 0.004 + 4) - 0.5);
  // Distant buttes rise off the plateau away from the canyon.
  const butte = smooth(700, 1500, d) * 90 * Math.max(0, noise2(x * 0.00045 + 31, z * 0.00045) - 0.42) * 2.2;
  plateau += butte;
  let h = mix(floor, plateau, Math.pow(wall, 1.25));
  // Terraced strata ledges on the walls.
  if (wall > 0.04 && wall < 0.97) h += Math.sin(h * 0.42) * 1.6 * wall * (1 - wall) * 4;
  // Flatten the town bench and the strip so buildings and landings sit level.
  const td = Math.hypot(x - TOWN.x, z - TOWN.z);
  h = mix(TOWN.y, h, smooth(120, 300, td));
  const sd = Math.max(Math.abs(x - STRIP.x) - STRIP.width, Math.abs(z - STRIP.z) - STRIP.length / 2);
  h = mix(STRIP.y, h, smooth(30, 260, sd));
  return h;
}

// Rock colours by height band, the strata you see in the walls.
const STRATA = [
  [0.42, 0.20, 0.13], [0.62, 0.30, 0.17], [0.78, 0.42, 0.22], [0.88, 0.58, 0.34],
  [0.72, 0.34, 0.20], [0.92, 0.72, 0.48], [0.80, 0.46, 0.26], [0.66, 0.36, 0.24],
];
export function rockColour(x, y, z, slope) {
  const bandPos = y / 13 + noise2(x * 0.008, z * 0.008) * 1.4;
  const band = Math.abs(Math.floor(bandPos)) % STRATA.length;
  const c = STRATA[band], cNext = STRATA[(band + 1) % STRATA.length];
  const blend = Math.min(1, Math.max(0, (bandPos - Math.floor(bandPos) - 0.72) / 0.28));
  let r = c[0] + (cNext[0] - c[0]) * blend;
  let g = c[1] + (cNext[1] - c[1]) * blend;
  let b = c[2] + (cNext[2] - c[2]) * blend;
  if (y > PLATEAU_Y - 16 && slope < 0.35) {
    // Sandy plateau top, tint drifting smoothly with the noise field.
    // A hard threshold here turned the mesa into a checkerboard.
    const drift = noise2(x * 0.006, z * 0.006);
    const scrub = 0.88 + drift * 0.20;
    r = 0.84 * scrub; g = 0.62 * scrub; b = 0.40 * scrub;
  } else if (y < 9 && slope < 0.3) {
    r = 0.76; g = 0.62; b = 0.42; // pale river sand
  }
  const jitter = 0.96 + 0.08 * noise2(x * 0.06 + 7, z * 0.06);
  // Dark contour seam at each strata boundary and a sun-bleached cap on
  // flat tops, so the walls read as layered rock at screenshot size.
  const seam = (bandPos - Math.floor(bandPos)) < 0.10 && slope > 0.18 ? 0.72 : 1;
  const cap = slope < 0.22 && y > 60 ? 1.07 : 1;
  const scrubDots = y > 55 && slope < 0.4 && noise2(x * 0.11 + 3, z * 0.11) > 0.82 ? 0.86 : 1;
  const k = jitter * seam * cap * scrubDots;
  return [r * k, g * k, b * k];
}

// ---- placed scenery -------------------------------------------------------
export function buildScenery(seed) {
  const rng = makeRng(seed * 7919 + 13);
  const cacti = [], rocks = [], houses = [], mesas = [], clouds = [], scrub = [];
  for (let i = 0; i < 900; i++) {
    const z = 3800 - rng() * 8600;
    const side = rng() < 0.5 ? -1 : 1;
    const x = riverX(z) + side * (180 + rng() * 1500);
    const y = terrainHeight(x, z);
    if (y < 40) continue;
    if (Math.hypot(x - TOWN.x, z - TOWN.z) < 200) continue;
    if (Math.abs(x - STRIP.x) < 90 && Math.abs(z - STRIP.z) < 520) continue;
    cacti.push({ x, y, z, h: 7 + rng() * 8, lean: (rng() - 0.5) * 0.14, arms: rng() });
  }
  for (let i = 0; i < 500; i++) {
    const z = 3800 - rng() * 8600;
    const side = rng() < 0.5 ? -1 : 1;
    const x = riverX(z) + side * (60 + rng() * 1300);
    rocks.push({ x, y: terrainHeight(x, z), z, s: 2 + rng() * 7, rot: rng() * 6.28 });
  }
  for (let i = 0; i < 700; i++) {
    const z = 3800 - rng() * 8600;
    const side = rng() < 0.5 ? -1 : 1;
    const x = riverX(z) + side * (150 + rng() * 1400);
    const y = terrainHeight(x, z);
    if (y < 60) continue;
    scrub.push({ x, y, z, s: 1.6 + rng() * 2.6 });
  }
  // Adobe houses: flat roofs, a church with a bell tower, a water tower.
  for (let i = 0; i < 34; i++) {
    const a = rng() * Math.PI * 2, r = 18 + rng() * 130;
    const x = TOWN.x + Math.cos(a) * r, z = TOWN.z + Math.sin(a) * r * 0.8;
    houses.push({
      x, z, y: terrainHeight(x, z), w: 12 + rng() * 16, d: 10 + rng() * 14,
      h: 6 + rng() * 9, rot: Math.round(rng() * 3) * Math.PI / 2 + (rng() - 0.5) * 0.2,
      tint: rng(),
    });
  }
  for (let i = 0; i < 26; i++) {
    const z = 4200 - rng() * 9800;
    const side = rng() < 0.5 ? -1 : 1;
    const x = riverX(z) + side * (1900 + rng() * 2600);
    mesas.push({ x, z, w: 500 + rng() * 900, h: 190 + rng() * 190, rot: rng() * 6.28 });
  }
  for (let i = 0; i < 46; i++) {
    clouds.push({
      x: (rng() - 0.5) * 9000, z: 4200 - rng() * 9800,
      y: 620 + rng() * 320, s: 150 + rng() * 300, drift: 1.5 + rng() * 2.5,
    });
  }
  return { cacti, rocks, houses, mesas, clouds, scrub };
}

// ---- sorties --------------------------------------------------------------
// Rings hang over the river; heading follows the canyon so each ring faces
// the pilot coming north.
function ringAt(z, y, xOff = 0) {
  const heading = Math.atan2(-riverSlope(z), 1); // face along the river, northbound
  return { kind: 'ring', x: riverX(z) + xOff, y, z, heading, r: 27 };
}
function dropAt(z, xOff, label) {
  const x = riverX(z) + xOff;
  return { kind: 'drop', x, y: terrainHeight(x, z), z, r: 34, label };
}

export const SORTIES = [
  {
    id: 1, name: 'Canyon Rings', time: 'golden', par: 150, wind: 1.2, gusts: 0,
    brief: 'Thread eight gold rings down the canyon before the light goes, then land on the mesa strip.',
    objectives: [
      ringAt(2350, 74), ringAt(1750, 58), ringAt(1150, 86), ringAt(560, 52),
      ringAt(-60, 78), ringAt(-680, 56), ringAt(-1300, 88), ringAt(-1950, 66),
    ],
    thermals: [1500, -350, -1650], devils: [], parcels: 0,
  },
  {
    id: 2, name: 'River Mail', time: 'morning', par: 260, wind: 2.0, gusts: 0.4,
    brief: 'Drop parcels on the painted circles: the town, the ferry landing and three river camps. Press B to let one go.',
    objectives: [
      dropAt(1900, -120, 'Ferry landing'), dropAt(1180, 90, 'Cottonwood camp'),
      { kind: 'drop', x: TOWN.x + 30, y: TOWN.y, z: TOWN.z - 10, r: 36, label: 'Adobe town' },
      dropAt(-420, -95, 'Prospector camp'), dropAt(-1250, 110, 'Ranger station'),
    ],
    thermals: [900, -800], devils: [], parcels: 8,
  },
  {
    id: 3, name: 'Dust Devil Slalom', time: 'midday', par: 165, wind: 5.5, gusts: 1,
    brief: 'Midday thermals spin up dust devils in the canyon. Slalom the rings, ride the lift, mind the gusts.',
    objectives: [
      ringAt(2400, 80, -70), ringAt(1820, 62, 75), ringAt(1240, 92, -80),
      ringAt(660, 58, 70), ringAt(60, 84, -75), ringAt(-540, 60, 80),
      ringAt(-1140, 90, -70), ringAt(-1740, 64, 65), ringAt(-2280, 82, 0),
    ],
    thermals: [2050, 950, -250, -1450], devils: [1500, 320, -850, -2000], parcels: 0,
  },
  {
    id: 4, name: 'Night Lantern Run', time: 'night', par: 170, wind: 1.6, gusts: 0.2,
    brief: 'Lantern rings after dark. Press L for the searchlight, follow the lit rings and land by the PAPI lights.',
    objectives: [
      ringAt(2300, 82), ringAt(1680, 64), ringAt(1060, 90), ringAt(430, 60),
      ringAt(-210, 84), ringAt(-850, 62), ringAt(-1500, 80),
    ],
    thermals: [], devils: [], parcels: 0,
  },
];

// Light and sky per time of day. Colours are linear-ish 0..1 triples the
// renderer multiplies into rock and paint.
export const PALETTES = {
  morning: {
    skyTop: [0.36, 0.58, 0.86], skyMid: [0.72, 0.82, 0.94], skyLow: [0.98, 0.90, 0.74],
    sun: [1.0, 0.93, 0.80], sunDir: [0.72, 0.52, 0.30], ambient: 0.44, sunStrength: 0.95, fog: [0.86, 0.84, 0.76],
    fogFar: 5200, river: [0.13, 0.40, 0.47], stars: 0, lamps: 0,
  },
  midday: {
    skyTop: [0.22, 0.50, 0.90], skyMid: [0.55, 0.74, 0.96], skyLow: [0.92, 0.92, 0.86],
    sun: [1.0, 0.98, 0.92], sunDir: [0.35, 0.92, 0.18], ambient: 0.44, sunStrength: 1.0, fog: [0.84, 0.86, 0.88],
    fogFar: 5600, river: [0.10, 0.42, 0.50], stars: 0, lamps: 0,
  },
  golden: {
    skyTop: [0.24, 0.38, 0.78], skyMid: [0.92, 0.55, 0.38], skyLow: [1.0, 0.74, 0.38],
    sun: [1.0, 0.64, 0.32], sunDir: [-0.58, 0.30, -0.76], ambient: 0.46, sunStrength: 1.0, fog: [0.94, 0.64, 0.42],
    fogFar: 5200, river: [0.13, 0.42, 0.50], stars: 0.08, lamps: 0.45,
  },
  night: {
    skyTop: [0.04, 0.07, 0.20], skyMid: [0.11, 0.15, 0.34], skyLow: [0.30, 0.22, 0.34],
    sun: [0.62, 0.70, 0.95], sunDir: [0.55, 0.62, -0.40], ambient: 0.30, sunStrength: 0.48, fog: [0.10, 0.12, 0.24],
    fogFar: 4600, river: [0.06, 0.16, 0.26], stars: 1, lamps: 1,
  },
};

export const START = { x: riverX(3050), y: 128, z: 3050, heading: 0, speed: 52 };
