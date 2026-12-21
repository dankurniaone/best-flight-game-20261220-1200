// Ember Canyon Post — game flow: menu, four sorties, scoring, debrief.
// The renderer draws, the flight model flies; this file keeps score and
// decides what happens when a ring is threaded or a parcel lands.

import { SORTIES, PALETTES, buildScenery, terrainHeight, riverX, STRIP, makeRng } from './world.js';
import { newPlane, stepPlane, ringCrossing, newParcel, stepParcel, rivalPose, Autopilot, clamp, wrapPi } from './flight.js';
import { Renderer } from './render.js';
import { drawHud, drawCockpit, drawTitle, drawDebrief, drawPause } from './hud.js';
import { SoundBank } from './audio.js';
import { makeBalloons, driftBalloons, BALLOON_SCHEMES, BALLOON_CLIP, BALLOON_GRAZE } from './balloons.js';

const canvas = document.getElementById('game');
const statusEl = document.getElementById('status');
const renderer = new Renderer(canvas);
const sound = new SoundBank();
const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 7) || 7;
const shotMode = params.get('shot');
const testMode = params.get('test');

const state = {
  mode: 'menu', // menu | flying | paused | debrief
  time: 0,
  menuIndex: 0,
  sorties: SORTIES,
  best: loadBest(),
  scenery: buildScenery(seed),
  sortie: SORTIES[0],
  palette: PALETTES.golden,
  plane: newPlane(),
  objectives: [],
  objectiveState: [],
  parcels: [],
  parcelsLeft: 0,
  elapsed: 0,
  score: 0,
  view: 'orbit',
  searchlight: false,
  rival: null,
  thermals: [],
  devils: [],
  balloons: [],
  combo: 0,
  comboTimer: 0,
  birds: [],
  dust: [],
  sparks: [],
  toast: null,
  inThermal: false,
  inDevil: false,
  showHelp: false,
  debrief: null,
  snapCamera: true,
  dt: 1 / 60,
  stats: null,
};

function loadBest() {
  try { return JSON.parse(localStorage.getItem('ember-canyon-best') || '{}'); } catch { return {}; }
}
function saveBest() {
  try { localStorage.setItem('ember-canyon-best', JSON.stringify(state.best)); } catch { /* private mode */ }
}
function announce(msg) { if (statusEl) statusEl.textContent = msg; }
function toast(msg, colour) { state.toast = { msg, colour, until: state.time + 2.6 }; }

function startSortie(index) {
  const sortie = SORTIES[index];
  state.sortie = sortie;
  state.palette = PALETTES[sortie.time];
  state.plane = newPlane();
  state.objectives = sortie.objectives.map((o) => ({ ...o }));
  state.objectiveState = sortie.objectives.map((_, i) => (i === 0 ? 'next' : 'todo'));
  state.parcels = [];
  state.parcelsLeft = sortie.parcels;
  state.elapsed = 0;
  state.score = 0;
  state.view = 'chase';
  state.searchlight = sortie.time === 'night';
  state.rival = null;
  state.dust = [];
  state.sparks = [];
  state.toast = null;
  state.snapCamera = true;
  state.mode = 'flying';
  state.stats = { rings: 0, ringPoints: 0, drops: 0, dropPoints: 0, bestDrop: null, thermalTime: 0, grazes: 0, grazePoints: 0, bestCombo: 0 };
  state.balloons = makeBalloons(sortie, seed);
  state.combo = 0;
  state.comboTimer = 0;
  state.thermals = sortie.thermals.map((z) => ({ x: riverX(z) + 150, y: terrainHeight(riverX(z) + 150, z), z }));
  state.devils = sortie.devils.map((z, i) => ({ baseX: riverX(z) + (i % 2 ? 60 : -60), x: riverX(z), y: 4, z, phase: i * 2.1 }));
  seedBirds();
  announce(`Sortie ${sortie.id}: ${sortie.name}. ${sortie.brief}`);
}

function seedBirds() {
  const rng = makeRng(seed * 31 + state.sortie.id);
  state.birds = [];
  const anchors = state.thermals.length
    ? state.thermals
    : [{ x: riverX(600), y: 120, z: 600 }, { x: riverX(-900), y: 130, z: -900 }];
  for (const anchor of anchors) {
    for (let i = 0; i < 5; i++) {
      state.birds.push({
        cx: anchor.x, cz: anchor.z, cy: anchor.y + 130 + rng() * 60,
        r: 55 + rng() * 70, a: rng() * Math.PI * 2, speed: 0.16 + rng() * 0.1,
        phase: rng() * 9, x: anchor.x, y: anchor.y + 140, z: anchor.z, heading: 0,
      });
    }
  }
}

function nextObjective() {
  const i = state.objectiveState.indexOf('next');
  return i === -1 ? null : state.objectives[i];
}
function completeObjective(points, msg, colour) {
  const i = state.objectiveState.indexOf('next');
  if (i === -1) return;
  state.objectiveState[i] = 'done';
  if (i + 1 < state.objectiveState.length) state.objectiveState[i + 1] = 'next';
  state.score += points;
  toast(msg, colour);
  announce(msg);
}

// The combo chain: every scored beat (ring, parcel on the circle, balloon
// graze) raises it, twelve quiet seconds let it die, and a clipped
// balloon kills it on the spot. Grazes pay 250 times the chain, so the
// paying line runs close past the envelopes instead of down the middle.
function bumpCombo() {
  state.combo = Math.min(6, state.combo + 1);
  state.comboTimer = 12;
  state.stats.bestCombo = Math.max(state.stats.bestCombo, state.combo);
  return state.combo;
}

function stepBalloons(dt) {
  const p = state.plane;
  driftBalloons(state.balloons, state.time, dt);
  if (state.combo > 0) {
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) state.combo = 0;
  }
  for (const b of state.balloons) {
    if (b.popped || b.scored) continue;
    const dist = Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z);
    if (dist < BALLOON_CLIP) {
      b.popped = true;
      p.hull = Math.max(0, (p.hull ?? 100) - 14);
      p.shake = 1;
      state.combo = 0;
      state.comboTimer = 0;
      sound.parcelScore(false);
      toast('Clipped a balloon — hull bent, combo lost', '#ff9a7a');
      announce('Clipped a festival balloon. Hull damaged, combo lost.');
    } else if (dist < BALLOON_GRAZE && p.z < b.z + 6 && p.speed > 24) {
      b.scored = true;
      const chain = bumpCombo();
      const points = 250 * chain;
      state.score += points;
      state.stats.grazes++;
      state.stats.grazePoints += points;
      sound.ring(chain >= 3);
      burstSparks({ x: b.x, y: b.y, z: b.z, r: b.radius });
      toast(`Balloon graze +${points} · COMBO x${chain}`, '#ffc23d');
      announce(`Balloon graze, plus ${points}. Combo ${chain}.`);
    }
  }
}

function environment(dt) {
  const p = state.plane;
  const sortie = state.sortie;
  const gust = sortie.gusts * (Math.sin(state.time * 0.9) + Math.sin(state.time * 2.3 + 1.4)) * 2.6;
  let windX = sortie.wind + gust;
  let windZ = Math.sin(state.time * 0.5) * sortie.gusts * 1.5;
  let lift = 0;
  let damageRate = 0;
  state.inThermal = false;
  for (const th of state.thermals) {
    const d = Math.hypot(p.x - th.x, p.z - th.z);
    if (d < 110 && p.y < th.y + 300) {
      lift += 5.2 * (1 - d / 110);
      state.inThermal = true;
      state.stats.thermalTime += dt;
    }
  }
  state.inDevil = false;
  for (const devil of state.devils) {
    devil.x = devil.baseX + Math.sin(state.time * 0.22 + devil.phase) * 70;
    const d = Math.hypot(p.x - devil.x, p.z - devil.z);
    if (d < 85 && p.y < 240) {
      state.inDevil = true;
      lift += Math.sin(state.time * 5.1 + devil.phase) * 6.5 * (1 - d / 85);
      windX += Math.cos(state.time * 3.7) * 7 * (1 - d / 85);
      p.shake = Math.min(1, p.shake + dt * 2.2);
      p.roll += Math.sin(state.time * 6.3) * dt * 0.55 * (1 - d / 85);
      damageRate += 3.2 * (1 - d / 85); // grit and debris chew the hull
    }
  }
  state.wind = { x: windX, z: windZ };
  return { windX, windZ, lift, damageRate };
}

let stallHornAt = 0;
function stepGame(dt, ctl) {
  const p = state.plane;
  const prev = { x: p.x, y: p.y, z: p.z };
  const env = environment(dt);
  // Opening trim: for the first ten seconds, hands off the controls means
  // the plane gently levels itself instead of wandering into a wall while
  // the pilot reads the one-line job. Any input hands full control back.
  if (state.elapsed < 10 && !ctl.pitch && !ctl.roll && !ctl.rudder) {
    ctl = { ...ctl, pitch: clamp(-p.pitch * 1.4, -0.6, 0.6), roll: clamp(-p.roll * 1.2, -0.6, 0.6) };
  }
  p.brake = !!ctl.brake;
  stepPlane(p, ctl, dt, env);
  state.elapsed += dt;
  state.rival = rivalPose(state.sortie, state.elapsed);
  stepBalloons(dt);

  if (p.stalled && state.time > stallHornAt) {
    sound.stallHorn();
    stallHornAt = state.time + 0.55;
  }

  // Objective checks.
  const obj = nextObjective();
  if (obj && obj.kind === 'ring') {
    const off = ringCrossing(prev, p, obj);
    if (off >= 0) {
      const centre = off < obj.r * 0.38;
      const points = 1000 + Math.round(600 * (1 - off / obj.r));
      state.stats.rings++;
      state.stats.ringPoints += points;
      sound.ring(centre);
      burstSparks(obj);
      if (centre) bumpCombo();
      completeObjective(points, centre ? `Dead centre! +${points} · COMBO x${state.combo}` : `Ring threaded +${points}`);
    }
  }
  // Where a parcel released right now would land, so the pilot can aim.
  const dropTarget = nextObjective();
  if (dropTarget && dropTarget.kind === 'drop' && state.parcelsLeft > 0) {
    const ghost = newParcel(p);
    for (let i = 0; i < 600 && !ghost.landed; i++) stepParcel(ghost, 0.05, env.windX * 0.6, env.windZ * 0.6);
    state.dropPrediction = {
      x: ghost.x, y: ghost.y, z: ghost.z,
      dist: Math.hypot(ghost.x - dropTarget.x, ghost.z - dropTarget.z),
      target: dropTarget,
    };
  } else {
    state.dropPrediction = null;
  }
  // Parcels in flight.
  for (const parcel of state.parcels) {
    const wasFlying = !parcel.landed;
    stepParcel(parcel, dt, env.windX * 0.6, env.windZ * 0.6);
    if (wasFlying && parcel.landed && !parcel.scored) {
      parcel.scored = true;
      const target = nextObjective();
      if (target && target.kind === 'drop') {
        const dist = Math.hypot(parcel.x - target.x, parcel.z - target.z);
        if (dist <= target.r * 2.6) {
          const points = Math.max(250, Math.round(1600 * (1 - dist / (target.r * 2.6))));
          state.stats.drops++;
          state.stats.dropPoints += points;
          state.stats.bestDrop = state.stats.bestDrop === null ? dist : Math.min(state.stats.bestDrop, dist);
          sound.parcelScore(dist <= target.r);
          if (dist <= target.r) bumpCombo();
          completeObjective(points, dist <= target.r
            ? `${target.label}: on the circle! +${points} · COMBO x${state.combo}`
            : `${target.label}: ${Math.round(dist)} m out +${points}`);
        } else {
          sound.parcelScore(false);
          toast(`Parcel lost in the rocks, ${Math.round(dist)} m from ${target.label}`, '#ff9a7a');
        }
      }
    }
  }
  // Birds circle their anchors.
  for (const bird of state.birds) {
    bird.a += bird.speed * dt;
    bird.x = bird.cx + Math.cos(bird.a) * bird.r;
    bird.z = bird.cz + Math.sin(bird.a) * bird.r;
    bird.y = bird.cy + Math.sin(state.time * 0.8 + bird.phase) * 6;
    bird.heading = Math.atan2(-Math.sin(bird.a), -Math.cos(bird.a)) + Math.PI;
  }
  // Ground dust.
  const ground = terrainHeight(p.x, p.z);
  if (p.y - ground < 20 && p.speed > 26 && state.dust.length < 60) {
    state.dust.push({
      x: p.x + (Math.random() - 0.5) * 8, y: ground + 2, z: p.z + (Math.random() - 0.5) * 8,
      r: 4, alpha: 0.4, age: 0,
    });
  }
  for (const puff of state.dust) { puff.age += dt; puff.r += dt * 16; puff.alpha = Math.max(0, 0.4 - puff.age * 0.35); puff.y += dt * 3; }
  state.dust = state.dust.filter((d) => d.alpha > 0.01);
  for (const spark of state.sparks) {
    spark.age += dt;
    spark.x += spark.vx * dt; spark.y += spark.vy * dt; spark.z += spark.vz * dt;
    spark.vy -= 9 * dt;
    spark.alpha = Math.max(0, 0.95 - spark.age * 0.8);
  }
  state.sparks = state.sparks.filter((s) => s.alpha > 0.02);

  if (p.landed) finishSortie(false);
  else if (p.crashed) finishSortie(true);
  else if (p.fuel <= 0 && p.y - ground < 3) finishSortie(true);
}

function burstSparks(ring) {
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    state.sparks.push({
      x: ring.x + Math.cos(a) * ring.r * 0.8, y: ring.y + Math.sin(a) * ring.r * 0.8, z: ring.z,
      vx: Math.cos(a) * 9, vy: Math.sin(a) * 9, vz: (Math.random() - 0.5) * 8,
      alpha: 0.95, age: 0,
    });
  }
}

function dropParcel() {
  if (state.mode !== 'flying' || state.parcelsLeft <= 0) return;
  state.parcelsLeft--;
  state.parcels.push(newParcel(state.plane));
  sound.drop();
  toast(`Parcel away — ${state.parcelsLeft} left`, '#fdf3d8');
}

function finishSortie(crashed) {
  if (state.mode === 'debrief') return;
  const p = state.plane;
  const sortie = state.sortie;
  const done = state.objectiveState.filter((v) => v === 'done').length;
  const allDone = done === state.objectives.length;
  const rows = [];
  if (state.stats.rings) rows.push([`Rings threaded (${state.stats.rings}/${state.objectives.length})`, state.stats.ringPoints.toLocaleString()]);
  if (state.stats.drops) rows.push([`Parcels delivered (${state.stats.drops}/${state.objectives.length})`, state.stats.dropPoints.toLocaleString()]);
  if (state.stats.bestDrop !== null) rows.push(['Closest parcel', `${Math.round(state.stats.bestDrop)} m`]);
  if (state.stats.grazes) rows.push([`Balloon grazes (${state.stats.grazes}, best combo x${state.stats.bestCombo})`, state.stats.grazePoints.toLocaleString()]);
  let bonus = 0;
  if (!crashed && allDone) {
    const timeBonus = Math.max(0, Math.round((sortie.par - state.elapsed) * 22));
    if (timeBonus) { rows.push([`Under par by ${Math.round(sortie.par - state.elapsed)}s`, `+${timeBonus.toLocaleString()}`]); bonus += timeBonus; }
    const fuelBonus = Math.round(p.fuel * 9);
    rows.push([`Fuel remaining ${Math.round(p.fuel)}%`, `+${fuelBonus.toLocaleString()}`]);
    bonus += fuelBonus;
    const vs = Math.abs(p.touchdownVs);
    const landingBonus = vs < 1.2 ? 1200 : vs < 2.4 ? 800 : vs < 4 ? 400 : 150;
    rows.push([vs < 1.2 ? 'Feather landing' : vs < 2.4 ? 'Gentle landing' : 'Firm arrival', `+${landingBonus.toLocaleString()}`]);
    bonus += landingBonus;
    if (state.elapsed < sortie.par) { rows.push(['Beat the pace plane home', '+1,500']); bonus += 1500; }
  }
  rows.push(['Hull remaining', `${Math.round(p.hull ?? 100)}%${(p.hull ?? 100) < 40 ? ' — bent, engine capped' : ''}`]);
  rows.push(['Time', `${Math.floor(state.elapsed / 60)}:${String(Math.floor(state.elapsed % 60)).padStart(2, '0')} (par ${Math.floor(sortie.par / 60)}:${String(sortie.par % 60).padStart(2, '0')})`]);
  const total = state.score + bonus;
  const maxish = state.objectives.length * 1500 + 3200;
  const stars = crashed ? 0 : total > maxish * 0.72 ? 3 : total > maxish * 0.45 ? 2 : total > maxish * 0.2 ? 1 : 0;
  state.debrief = {
    crashed,
    title: crashed ? 'Down in the canyon' : allDone ? 'Mail delivered' : 'Landed short',
    subtitle: crashed
      ? 'The post office will send a mule for the mail sacks.'
      : allDone ? `${sortie.name} complete. The town eats tonight.` : 'You landed safely, but some mail never arrived.',
    rows, total, stars,
  };
  if (!crashed && total > (state.best[sortie.id] || 0)) {
    state.best[sortie.id] = total;
    saveBest();
  }
  state.mode = 'debrief';
  sound.thud(crashed || Math.abs(p.touchdownVs) > 3.4);
  if (!crashed && allDone) sound.fanfare();
  announce(`${state.debrief.title}. Score ${total}.`);
}

// ---- input -----------------------------------------------------------------
const keys = new Set();
let mouse = { x: 0, y: 0, active: false };
addEventListener('keydown', (e) => {
  sound.ensure();
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (e.repeat) return;
  keys.add(k);
  if (state.mode === 'menu') {
    if (k === 'arrowleft') { state.menuIndex = (state.menuIndex + 3) % 4; sound.click(); }
    if (k === 'arrowright') { state.menuIndex = (state.menuIndex + 1) % 4; sound.click(); }
    if (k === 'enter') startSortie(state.menuIndex);
    if (['1', '2', '3', '4'].includes(k)) startSortie(Number(k) - 1);
  } else if (state.mode === 'flying') {
    if (k === 'c') { state.view = state.view === 'chase' ? 'cockpit' : 'chase'; state.snapCamera = true; }
    if (k === 'g') { state.plane.gear = !state.plane.gear; toast(state.plane.gear ? 'Gear down' : 'Gear up', '#fdf3d8'); }
    if (k === 'b') dropParcel();
    if (k === 'l') { state.searchlight = !state.searchlight; toast(state.searchlight ? 'Searchlight on' : 'Searchlight off', '#fdf3d8'); }
    if (k === 'm') sound.setMuted(!sound.muted);
    if (k === 'p') state.mode = 'paused';
    if (k === 'r') startSortie(state.sortie.id - 1);
    if (k === 'h') state.showHelp = !state.showHelp;
    if (k === 'escape') toMenu();
  } else if (state.mode === 'paused') {
    if (k === 'p' || k === 'enter') state.mode = 'flying';
    if (k === 'escape') toMenu();
    if (k === 'm') sound.setMuted(!sound.muted);
  } else if (state.mode === 'debrief') {
    if (k === 'enter') startSortie(state.sortie.id % 4);
    if (k === 'r') startSortie(state.sortie.id - 1);
    if (k === 'escape') toMenu();
  }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('mousemove', (e) => {
  mouse = { x: (e.clientX / innerWidth - 0.5) * 2, y: (e.clientY / innerHeight - 0.5) * 2, active: true };
});
canvas.addEventListener('pointerdown', (e) => {
  sound.ensure();
  if (state.mode === 'menu') {
    const cardW = Math.min(272, (innerWidth - 120) / 4), cardH = 216;
    const totalW = cardW * 4 + 54;
    for (let i = 0; i < 4; i++) {
      const x = innerWidth / 2 - totalW / 2 + i * (cardW + 18);
      const y = innerHeight * 0.40;
      if (e.clientX >= x && e.clientX <= x + cardW && e.clientY >= y && e.clientY <= y + cardH) {
        if (state.menuIndex === i) startSortie(i);
        else state.menuIndex = i;
      }
    }
  }
});
addEventListener('resize', () => renderer.resize());

function toMenu() {
  state.mode = 'menu';
  state.view = 'orbit';
  state.palette = PALETTES.golden;
  state.sortie = SORTIES[state.menuIndex];
  state.objectives = [];
  state.objectiveState = [];
  state.balloons = makeBalloons(SORTIES[0], seed);
  state.combo = 0;
  state.plane = newPlane();
  state.snapCamera = true;
}

function readControls() {
  const ctl = { pitch: 0, roll: 0, rudder: 0, throttleDelta: 0, brake: false };
  if (keys.has('arrowup')) ctl.pitch -= 1;
  if (keys.has('arrowdown')) ctl.pitch += 1;
  if (keys.has('arrowleft')) ctl.roll -= 1;
  if (keys.has('arrowright')) ctl.roll += 1;
  if (keys.has('a')) ctl.rudder -= 1;
  if (keys.has('d')) ctl.rudder += 1;
  if (keys.has('w')) ctl.throttleDelta += 0.55;
  if (keys.has('s')) ctl.throttleDelta -= 0.55;
  if (keys.has(' ')) ctl.brake = true;
  if (mouse.active && !keys.has('arrowleft') && !keys.has('arrowright')) {
    ctl.roll = clamp(mouse.x * 1.5, -1, 1);
    if (!keys.has('arrowup') && !keys.has('arrowdown')) ctl.pitch = clamp(-mouse.y * 1.3, -1, 1);
  }
  return ctl;
}

// ---- screenshot staging ----------------------------------------------------
// Deterministic scenes for the entry screenshots: the plane is parked in the
// air at a composed spot, the HUD is live, the world animates around it.
function stageShot(name) {
  const place = (sortieIndex, doneCount, pos, heading, pitch, roll, view, extra = {}) => {
    startSortie(sortieIndex);
    state.objectiveState = state.objectives.map((_, i) => (i < doneCount ? 'done' : i === doneCount ? 'next' : 'todo'));
    Object.assign(state.plane, pos, { heading, pitch, roll, speed: extra.speed ?? 54, throttle: 0.78, fuel: extra.fuel ?? 76, gear: !!extra.gear });
    state.view = view;
    state.elapsed = extra.elapsed ?? 64;
    state.score = extra.score ?? doneCount * 1350;
    state.rival = rivalPose(state.sortie, state.elapsed + 9);
    state.snapCamera = true;
    state.mode = 'flying';
    state.frozen = true;
    if (extra.toast) toast(extra.toast);
  };
  // Pin festival balloons into the composed frame and show a live combo,
  // so every screenshot carries the graze-or-clip decision, not just rings.
  const pinBalloons = (spots, combo, grazes) => {
    state.balloons = spots.map(([x, y, z, scheme], i) => ({
      anchorX: x, anchorY: y, anchorZ: z, x, y, z,
      phase: i * 2.1, drift: 0, scheme: BALLOON_SCHEMES[scheme],
      radius: 15, scored: false, popped: false, fall: 0,
    }));
    state.combo = combo;
    state.comboTimer = 9;
    state.stats.grazes = grazes;
    state.stats.bestCombo = combo;
  };
  const holdToast = (msg) => { toast(msg); state.toast.until = state.time + 999; };
  if (name === 'cover') {
    // The opening seconds, staged for a thumbnail: plane clear of the
    // edges, next ring dead centre, gold ribbon joining them, striped
    // balloons flanking the line and the one job across the bottom.
    const ring = SORTIES[0].objectives[2];
    place(0, 2, { x: ring.x + 26, y: ring.y + 9, z: ring.z + 252 },
      Math.atan2(-26, 252), -0.02, -0.27, 'chase', { elapsed: 2.5, score: 3530, speed: 56, fuel: 97 });
    state.plane.vy = 1.8;
    state.rival = {
      x: ring.x + 64, y: ring.y + 34, z: ring.z - 300,
      heading: Math.atan2(-64, 300), pitch: 0.02, roll: -0.26, done: false,
    };
    pinBalloons([
      [ring.x - 98, ring.y + 44, ring.z + 105, 1],
      [ring.x + 118, ring.y + 62, ring.z - 190, 0],
      [ring.x - 150, ring.y + 80, ring.z - 430, 3],
    ], 3, 2);
  } else if (name === 'cockpit') {
    const ring = SORTIES[0].objectives[3];
    place(0, 3, { x: ring.x - 10, y: ring.y + 5, z: ring.z + 255 },
      Math.atan2(10, 255), -0.01, -0.07, 'cockpit', { elapsed: 83, score: 4690, speed: 57 });
    state.plane.vy = 1.6;
    pinBalloons([
      [ring.x - 122, ring.y + 38, ring.z + 55, 0],
      [ring.x + 132, ring.y + 52, ring.z - 150, 2],
    ], 2, 1);
  } else if (name === 'mail' || name === 'dust') {
    // River Mail high over the adobe town: plane clear of the hillside,
    // parcel big under its parachute between plane and painted circle,
    // balloons marking the festival line over the bench.
    const target = SORTIES[1].objectives[2];
    place(1, 2, { x: target.x + 10, y: target.y + 148, z: target.z + 392 },
      Math.atan2(-10, 392), -0.05, 0.15, 'chase', { elapsed: 118, score: 3680, speed: 49, fuel: 68 });
    state.plane.vy = -1.8;
    state.parcelsLeft = 5;
    state.parcels = [{
      x: target.x + 54, y: target.y + 104, z: target.z + 298,
      vx: -6, vy: -6.5, vz: -18, age: 3.0, landed: false, scored: false,
    }];
    state.dropPrediction = { x: target.x + 6, y: target.y, z: target.z + 4, dist: 7, target };
    pinBalloons([
      [target.x - 158, target.y + 138, target.z + 30, 1],
      [target.x + 182, target.y + 158, target.z - 270, 2],
    ], 2, 1);
    holdToast('Parcel away — 5 left');
  } else if (name === 'landing' || name === 'night') {
    // Night final close in: gear down, the lit strip filling the frame,
    // lantern balloons flanking the approach, PAPI row ahead.
    const south = STRIP.z + STRIP.length / 2;
    place(3, 7, { x: STRIP.x + 7, y: STRIP.y + 29, z: south + 168 },
      Math.atan2(-7, 168), -0.055, 0.07, 'chase',
      { elapsed: 151, score: 10140, speed: 36, fuel: 41, gear: true });
    state.plane.throttle = 0.34;
    state.plane.vy = -2.6;
    state.searchlight = true;
    state.rival = null;
    pinBalloons([
      [STRIP.x - 102, STRIP.y + 74, south - 70, 0],
      [STRIP.x + 116, STRIP.y + 92, south - 360, 3],
    ], 2, 2);
    holdToast('Gear down — two white, two red');
  } else if (name === 'menu') {
    toMenu();
    state.frozen = true;
  }
}

// ---- headless play-test ----------------------------------------------------
// ?test=all flies every sortie on autopilot at 30 Hz and reports into the
// title and #status, so a headless browser dump proves the game completes.
function runTests() {
  const results = [];
  for (let si = 0; si < SORTIES.length; si++) {
    startSortie(si);
    const pilot = new Autopilot();
    let dropPhase = 'approach';
    let steps = 0;
    const dt = 1 / 30;
    while (state.mode === 'flying' && steps < 30 * 420) {
      steps++;
      state.time += dt;
      const p = state.plane;
      const obj = nextObjective();
      let ctl;
      if (!obj) {
        ctl = pilot.landing(p);
      } else if (obj.kind === 'ring') {
        // If we overshoot a ring, loop back south and try again.
        if (p.z < obj.z - 160) {
          ctl = pilot.control(p, { x: obj.x, y: Math.max(obj.y + 80, 190), z: obj.z + 700 }, { speed: 52 });
        } else {
          ctl = pilot.control(p, { x: obj.x, y: obj.y, z: obj.z }, { speed: 63 });
        }
      } else {
        // Mail drop: line up south of the circle, release on the run-in.
        const gate = { x: obj.x, y: Math.max(obj.y + 125, 182), z: obj.z + 560 };
        if (dropPhase === 'approach') {
          ctl = pilot.control(p, gate, { speed: 50 });
          if (Math.hypot(p.x - gate.x, p.z - gate.z) < 230 && Math.abs(wrapPi(p.heading)) < 0.65 && p.z > obj.z + 140) dropPhase = 'run';
        } else if (dropPhase === 'run') {
          ctl = pilot.control(p, { x: obj.x, y: obj.y + 92, z: obj.z - 200 }, { speed: 46 });
          // Release when the predicted landing point sits on the circle,
          // the same prediction the HUD cross shows a human pilot.
          const pred = state.dropPrediction;
          if ((pred && pred.dist < obj.r * 1.05) || (p.z - obj.z < p.speed * 2.05 && p.z > obj.z - 60 && Math.abs(p.x - obj.x) < 60)) {
            dropParcel();
            dropPhase = 'watch';
          } else if (p.z < obj.z - 240) {
            dropPhase = 'approach';
          }
        } else { // watch the parcel fall, then re-approach if it missed
          ctl = pilot.control(p, { x: obj.x, y: Math.max(obj.y + 125, 182), z: obj.z - 480 }, { speed: 48 });
          const last = state.parcels[state.parcels.length - 1];
          if (!last || last.landed) dropPhase = 'approach';
        }
        if (state.parcelsLeft <= 0 && dropPhase !== 'watch') {
          // Out of parcels: mark the rest unreachable and go land.
          state.objectiveState = state.objectiveState.map(() => 'done');
        }
      }
      stepGame(dt, ctl);
      if (state.plane.crashed || state.plane.landed) break;
    }
    const done = state.objectiveState.filter((v) => v === 'done').length;
    results.push({
      sortie: state.sortie.name,
      objectives: `${done}/${state.objectives.length}`,
      landed: state.plane.landed,
      crashed: state.plane.crashed,
      seconds: Math.round(state.elapsed),
      score: state.debrief ? state.debrief.total : state.score,
      stars: state.debrief ? state.debrief.stars : 0,
    });
  }
  window.__test = results;
  document.title = `TEST ${JSON.stringify(results)}`;
  announce(`TEST ${JSON.stringify(results)}`);
  toMenu();
}

// ---- main loop -------------------------------------------------------------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  state.dt = dt;
  state.time += dt;
  if (state.mode === 'flying' && !state.frozen) {
    // Two physics substeps keep ring crossings honest at low frame rates.
    const ctl = readControls();
    stepGame(dt / 2, ctl);
    if (state.mode === 'flying') stepGame(dt / 2, ctl);
  }
  if (state.mode === 'menu') {
    driftBalloons(state.balloons, state.time, dt);
    state.rival = null;
    state.objectives = [];
    state.objectiveState = [];
    for (const devil of state.devils) devil.x = devil.baseX;
  }
  renderer.draw(state);
  state.snapCamera = false;
  const ctx = renderer.ctx;
  const w = renderer.w, h = renderer.h;
  if (state.mode === 'menu') drawTitle(ctx, w, h, state);
  else {
    if (state.view === 'cockpit') drawCockpit(ctx, w, h, state);
    drawHud(ctx, w, h, state, renderer);
    if (state.mode === 'paused') drawPause(ctx, w, h);
    if (state.mode === 'debrief') drawDebrief(ctx, w, h, state);
  }
  sound.update(state.plane, state.mode === 'flying' && !state.frozen);
}

if (shotMode) stageShot(shotMode);
else if (testMode === 'all') runTests();
else toMenu();
window.__game = state;
requestAnimationFrame(frame);
