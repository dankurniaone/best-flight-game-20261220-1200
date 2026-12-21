// Software 3D renderer on a 2D canvas: painter-sorted polygons, a heightfield
// canyon, and every building, cactus and ring built from flat-shaded quads.
// No libraries, no images, nothing fetched — the whole scene is arithmetic.

import { terrainHeight, riverX, rockColour, STRIP, TOWN, noise2 } from './world.js';
import { forwardOf } from './flight.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const mix = (a, b, t) => a + (b - a) * t;
const mixC = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const css = (c, a = 1) => `rgba(${Math.round(clamp(c[0], 0, 1) * 255)},${Math.round(clamp(c[1], 0, 1) * 255)},${Math.round(clamp(c[2], 0, 1) * 255)},${a})`;

function basis(heading, pitch, roll) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const F = [Math.sin(heading) * cp, sp, -Math.cos(heading) * cp];
  // Right before roll, then rotate right/up around the forward axis.
  let R = [Math.cos(heading), 0, Math.sin(heading)];
  let U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const R2 = [R[0] * cr + U[0] * sr, R[1] * cr + U[1] * sr, R[2] * cr + U[2] * sr];
  const U2 = [U[0] * cr - R[0] * sr, U[1] * cr - R[1] * sr, U[2] * cr - R[2] * sr];
  return { F, R: R2, U: U2 };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.camPos = null;
    this.polys = [];
    this.glows = [];
    this.resize();
  }
  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.dpr = dpr;
    this.focal = (this.h / 2) / Math.tan((62 * Math.PI / 180) / 2);
  }

  // Queue a world-space polygon. col is an rgb triple; opts: alpha, unlit.
  poly(pts, col, opts = {}) {
    this.polys.push({ pts, col, alpha: opts.alpha ?? 1, unlit: !!opts.unlit, bias: opts.bias ?? 0, depth: 0 });
  }
  glow(x, y, z, radius, col, alpha) {
    this.glows.push({ x, y, z, radius, col, alpha });
  }

  draw(s) {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const pal = s.palette;
    const plane = s.plane;
    // Camera placement.
    let cam, camBasis;
    if (s.view === 'cockpit') {
      const b = basis(plane.heading, plane.pitch, plane.roll * 0.92);
      cam = [plane.x + b.F[0] * 1.2 + b.U[0] * 1.1, plane.y + b.F[1] * 1.2 + b.U[1] * 1.1, plane.z + b.F[2] * 1.2 + b.U[2] * 1.1];
      camBasis = b;
      this.camPos = cam;
    } else if (s.view === 'orbit') {
      const a = s.time * 0.05;
      cam = [TOWN.x + Math.cos(a) * 540, 252, TOWN.z + Math.sin(a) * 540];
      const look = [riverX(TOWN.z - 260), 66, TOWN.z - 260];
      camBasis = lookBasis(cam, look);
      this.camPos = cam;
    } else {
      const b = basis(plane.heading, plane.pitch * 0.55, plane.roll * 0.55);
      // Three-quarter chase: off the right shoulder and a touch low, so the
      // fuselage, canopy and wing dihedral read as a built aircraft instead
      // of a flat table seen from directly behind.
      const want = [
        plane.x - b.F[0] * 31 + b.U[0] * 7.4 + b.R[0] * 6.4,
        plane.y - b.F[1] * 31 + b.U[1] * 7.4 + b.R[1] * 6.4,
        plane.z - b.F[2] * 31 + b.U[2] * 7.4 + b.R[2] * 6.4,
      ];
      if (!this.camPos || s.snapCamera) this.camPos = want;
      else {
        const k = 1 - Math.exp(-s.dt * 4.5);
        this.camPos = this.camPos.map((v, i) => v + (want[i] - v) * k);
      }
      cam = this.camPos;
      const look = [plane.x + b.F[0] * 115, plane.y + b.F[1] * 115 + 2, plane.z + b.F[2] * 115];
      camBasis = lookBasis(cam, look, plane.roll * 0.35);
    }
    // Stall shake and gust buffet.
    if (plane.shake > 0.02 && s.view !== 'orbit') {
      const sh = plane.shake * 0.35;
      cam = [cam[0] + Math.sin(s.time * 47) * sh, cam[1] + Math.cos(s.time * 53) * sh, cam[2]];
    }
    this.cam = cam; this.basis = camBasis; this.pal = pal; this.s = s;

    this.drawSky(s);
    this.polys.length = 0;
    this.glows.length = 0;
    this.buildTerrain(s);
    this.buildRiver(s);
    this.buildScenery(s);
    this.buildStrip(s);
    this.buildObjectives(s);
    this.buildBalloons(s);
    this.buildEffects(s);
    if (s.rival && s.view !== 'orbit') this.buildPlane(s.rival, rivalScheme, false, s.time * 40);
    if (s.view === 'chase') {
      this.buildPlaneShadow(plane);
      this.buildPlane(plane, playerScheme, plane.gear, plane.propAngle);
    }
    for (const parcel of s.parcels) this.buildParcel(parcel);
    this.flush();
    this.drawGlows();
    if (s.searchlight && pal.lamps > 0.3) this.drawSearchlight(s);
  }

  project(p) {
    const d = [p[0] - this.cam[0], p[1] - this.cam[1], p[2] - this.cam[2]];
    const { F, R, U } = this.basis;
    const cz = d[0] * F[0] + d[1] * F[1] + d[2] * F[2];
    const cx = d[0] * R[0] + d[1] * R[1] + d[2] * R[2];
    const cy = d[0] * U[0] + d[1] * U[1] + d[2] * U[2];
    return { x: this.w / 2 + (cx / cz) * this.focal, y: this.h / 2 - (cy / cz) * this.focal, z: cz };
  }
  // Screen position of a world point, for HUD markers. Null when behind.
  marker(x, y, z) {
    const p = this.project([x, y, z]);
    if (p.z < 4) return null;
    return p;
  }

  flush() {
    const { ctx, pal } = this;
    const { F } = this.basis;
    const sun = pal.sunDir;
    const sunLen = Math.hypot(...sun);
    const sd = [sun[0] / sunLen, sun[1] / sunLen, sun[2] / sunLen];
    const drawn = [];
    for (const poly of this.polys) {
      // Clip against the near plane, keep the visible remainder.
      let pts = poly.pts;
      const clipped = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const da = (a[0] - this.cam[0]) * F[0] + (a[1] - this.cam[1]) * F[1] + (a[2] - this.cam[2]) * F[2];
        const db = (b[0] - this.cam[0]) * F[0] + (b[1] - this.cam[1]) * F[1] + (b[2] - this.cam[2]) * F[2];
        if (da > 1.2) clipped.push(a);
        if ((da > 1.2) !== (db > 1.2)) {
          const t = (1.2 - da) / (db - da);
          clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
        }
      }
      if (clipped.length < 3) continue;
      let depth = 0;
      const screen = clipped.map((p) => {
        const q = this.project(p);
        depth += q.z;
        return q;
      });
      depth /= clipped.length;
      if (depth > pal.fogFar * 1.6) continue;
      // Face normal for lambert shading.
      const [a, b, c] = clipped;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      let col = poly.col;
      if (!poly.unlit) {
        // Face the normal toward the camera, then lambert against the sun.
        if (nx * (this.cam[0] - a[0]) + ny * (this.cam[1] - a[1]) + nz * (this.cam[2] - a[2]) < 0) {
          nx = -nx; ny = -ny; nz = -nz;
        }
        const diff = Math.max(0, nx * sd[0] + ny * sd[1] + nz * sd[2]);
        const light = pal.ambient + diff * (1 - pal.ambient) * (pal.sunStrength ?? 1);
        col = [0, 1, 2].map((i) => clamp(col[i] * light * (0.72 + 0.5 * pal.sun[i]), 0, 1));
      }
      const fogT = clamp((depth - 700) / (pal.fogFar - 700), 0, 1);
      if (fogT > 0) col = mixC(col, pal.fog, fogT * fogT * 0.92);
      drawn.push({ screen, col, alpha: poly.alpha, depth: depth + poly.bias });
    }
    drawn.sort((p, q) => q.depth - p.depth);
    for (const d of drawn) {
      ctx.beginPath();
      ctx.moveTo(d.screen[0].x, d.screen[0].y);
      for (let i = 1; i < d.screen.length; i++) ctx.lineTo(d.screen[i].x, d.screen[i].y);
      ctx.closePath();
      ctx.fillStyle = css(d.col, d.alpha);
      ctx.fill();
      if (d.alpha >= 1 && d.depth < 900) {
        ctx.strokeStyle = css(d.col, 0.55);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }

  drawGlows() {
    const { ctx } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const g of this.glows) {
      const p = this.project([g.x, g.y, g.z]);
      if (p.z < 4) continue;
      const r = (g.radius / p.z) * this.focal;
      if (r < 0.6 || r > 900) continue;
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      grad.addColorStop(0, css(g.col, g.alpha));
      grad.addColorStop(1, css(g.col, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawSky(s) {
    const { ctx, pal } = this;
    const bands = 48;
    for (let i = 0; i < bands; i++) {
      const t0 = i / bands, t1 = (i + 1) / bands;
      const colAt = (t) => t < 0.55 ? mixC(pal.skyTop, pal.skyMid, t / 0.55) : mixC(pal.skyMid, pal.skyLow, (t - 0.55) / 0.45);
      ctx.fillStyle = css(colAt((t0 + t1) / 2));
      ctx.fillRect(0, t0 * this.h, this.w, (t1 - t0) * this.h + 1);
    }
    // Stars pinned to the sky dome.
    if (pal.stars > 0.02) {
      ctx.fillStyle = `rgba(255,250,235,${0.85 * pal.stars})`;
      for (let i = 0; i < 340; i++) {
        const az = noise2(i * 3.1, 7) * Math.PI * 2;
        const el = 0.06 + noise2(i * 1.7, 13) * 1.25;
        const dir = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
        const p = this.project([this.cam[0] + dir[0] * 6000, this.cam[1] + dir[1] * 6000, this.cam[2] + dir[2] * 6000]);
        if (p.z <= 0 || p.x < 0 || p.x > this.w || p.y < 0 || p.y > this.h * 0.75) continue;
        const tw = 0.6 + 0.4 * Math.sin(s.time * 2 + i);
        ctx.globalAlpha = tw * pal.stars;
        ctx.fillRect(p.x, p.y, i % 17 === 0 ? 2.4 : 1.4, i % 17 === 0 ? 2.4 : 1.4);
      }
      ctx.globalAlpha = 1;
    }
    // Sun (or moon) disc with a halo.
    const sd = pal.sunDir;
    const sl = Math.hypot(...sd);
    const sp = this.project([this.cam[0] + sd[0] / sl * 6000, this.cam[1] + sd[1] / sl * 6000, this.cam[2] + sd[2] / sl * 6000]);
    if (sp.z > 0) {
      const night = pal.stars > 0.5;
      const R = night ? 26 : 54;
      const halo = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, R * 5);
      halo.addColorStop(0, css(pal.sun, night ? 0.35 : 0.75));
      halo.addColorStop(1, css(pal.sun, 0));
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(sp.x, sp.y, R * 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = css(night ? [0.92, 0.94, 1] : [1, 0.9, 0.72]);
      ctx.beginPath(); ctx.arc(sp.x, sp.y, R, 0, Math.PI * 2); ctx.fill();
      if (night) { // crescent shadow
        ctx.fillStyle = css(pal.skyMid);
        ctx.beginPath(); ctx.arc(sp.x + R * 0.45, sp.y - R * 0.2, R * 0.86, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  buildTerrain(s) {
    const cell = 46, half = 1560;
    const cx = Math.round(this.cam[0] / cell) * cell;
    const cz = Math.round(this.cam[2] / cell) * cell;
    const n = Math.ceil(half / cell);
    // Height cache for this frame's grid corners.
    const heights = new Map();
    const H = (x, z) => {
      const key = x * 100000 + z;
      let v = heights.get(key);
      if (v === undefined) { v = terrainHeight(x, z); heights.set(key, v); }
      return v;
    };
    for (let iz = -n; iz < n; iz++) {
      for (let ix = -n; ix < n; ix++) {
        const x0 = cx + ix * cell, z0 = cz + iz * cell;
        const x1 = x0 + cell, z1 = z0 + cell;
        const mx = x0 + cell / 2, mz = z0 + cell / 2;
        const dx = mx - this.cam[0], dz = mz - this.cam[2];
        const dist2 = dx * dx + dz * dz;
        if (dist2 > half * half * 1.35) continue;
        const h00 = H(x0, z0), h10 = H(x1, z0), h11 = H(x1, z1), h01 = H(x0, z1);
        const my = (h00 + h10 + h11 + h01) / 4;
        const slope = Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00)) / cell;
        const col = rockColour(mx, my, mz, slope);
        this.poly([[x0, h00, z0], [x1, h10, z0], [x1, h11, z1], [x0, h01, z1]], col);
      }
    }
    // Far apron so the horizon never shows a hole: one huge ring quad strip
    // is overkill; a single disc at plateau height under everything works
    // because the canyon grid covers the middle.
    const R = 9000, cy = 118;
    const apron = [];
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * Math.PI * 2, a1 = ((i + 1) / 24) * Math.PI * 2;
      apron.push([
        [this.cam[0] + Math.cos(a0) * 1500, cy, this.cam[2] + Math.sin(a0) * 1500],
        [this.cam[0] + Math.cos(a1) * 1500, cy, this.cam[2] + Math.sin(a1) * 1500],
        [this.cam[0] + Math.cos(a1) * R, cy + 60, this.cam[2] + Math.sin(a1) * R],
        [this.cam[0] + Math.cos(a0) * R, cy + 60, this.cam[2] + Math.sin(a0) * R],
      ]);
    }
    for (const q of apron) this.poly(q, mixC([0.70, 0.42, 0.27], this.pal.fog, 0.58));
  }

  buildRiver(s) {
    const zTop = Math.round((this.cam[2] + 1100) / 40) * 40;
    for (let z = zTop; z > this.cam[2] - 2800; z -= 40) {
      const x0 = riverX(z), x1 = riverX(z - 40);
      const w = 15;
      // Cottonwood-green banks under the water ribbon, so the river reads
      // as a living line through the rock, not a blue stripe on sand.
      this.poly([[x0 - w - 8, 3.2, z], [x0 + w + 8, 3.2, z], [x1 + w + 8, 3.2, z - 40], [x1 - w - 8, 3.2, z - 40]],
        this.pal.lamps > 0.5 ? [0.08, 0.15, 0.10] : [0.30, 0.44, 0.25], { unlit: true, bias: -60 });
      const sparkle = 0.94 + 0.12 * Math.sin(z * 0.05 + s.time * 2.2) * Math.sin(z * 0.017 - s.time);
      const col = this.pal.river.map((v) => clamp(v * sparkle + (this.pal.lamps > 0.5 ? 0.04 : 0.10), 0, 1));
      this.poly([[x0 - w, 3.6, z], [x0 + w, 3.6, z], [x1 + w, 3.6, z - 40], [x1 - w, 3.6, z - 40]], col, { unlit: true, bias: -70 });
      // Sun glitter lane down the middle at golden hour.
      if (this.pal.sun[1] < 0.8 && this.pal.stars < 0.5) {
        this.poly([[x0 - 3, 3.9, z], [x0 + 4, 3.9, z], [x1 + 4, 3.9, z - 40], [x1 - 3, 3.9, z - 40]],
          [1, 0.62, 0.3], { unlit: true, alpha: 0.20, bias: -80 });
      }
    }
  }

  box(cx, cy, cz, w, h, d, rot, col, roofCol) {
    const c = Math.cos(rot), sn = Math.sin(rot);
    const corner = (lx, ly, lz) => [cx + lx * c - lz * sn, cy + ly, cz + lx * sn + lz * c];
    const hw = w / 2, hd = d / 2;
    const faces = [
      [corner(-hw, 0, -hd), corner(hw, 0, -hd), corner(hw, h, -hd), corner(-hw, h, -hd)],
      [corner(hw, 0, hd), corner(-hw, 0, hd), corner(-hw, h, hd), corner(hw, h, hd)],
      [corner(-hw, 0, hd), corner(-hw, 0, -hd), corner(-hw, h, -hd), corner(-hw, h, hd)],
      [corner(hw, 0, -hd), corner(hw, 0, hd), corner(hw, h, hd), corner(hw, h, -hd)],
    ];
    for (const f of faces) this.poly(f, col);
    this.poly([corner(-hw - 0.6, h, -hd - 0.6), corner(hw + 0.6, h, -hd - 0.6),
      corner(hw + 0.6, h, hd + 0.6), corner(-hw - 0.6, h, hd + 0.6)], roofCol || col);
    return corner;
  }

  buildScenery(s) {
    const sc = s.scenery, pal = this.pal;
    const near = (x, z, r) => Math.hypot(x - this.cam[0], z - this.cam[2]) < r;
    // Distant mesas with strata stripes.
    for (const m of sc.mesas) {
      if (!near(m.x, m.z, 9500)) continue;
      const bands = 5;
      for (let i = 0; i < bands; i++) {
        const y0 = 60 + (m.h * i) / bands, y1 = 60 + (m.h * (i + 1)) / bands;
        const shrink = 1 - i * 0.09;
        const col = rockColour(m.x, y0 + 40, m.z, 0.8);
        this.box(m.x, y0, m.z, m.w * shrink, y1 - y0 + 1, m.w * 0.62 * shrink, m.rot, col, col);
      }
    }
    // Clouds: flat-bottomed puff clusters.
    for (const cloud of sc.clouds) {
      const x = cloud.x + ((s.time * cloud.drift) % 400);
      if (!near(x, cloud.z, 8000)) continue;
      const tint = pal.stars > 0.5 ? [0.10, 0.12, 0.22] : mixC([1, 1, 1], pal.skyLow, 0.22);
      const shade = pal.stars > 0.5 ? [0.06, 0.08, 0.16] : mixC(pal.skyMid, [0.55, 0.42, 0.48], 0.45);
      for (let i = 0; i < 5; i++) {
        const ox = (i - 2) * cloud.s * 0.36;
        const oy = Math.sin(i * 2.1) * cloud.s * 0.06 + (i % 2) * cloud.s * 0.05;
        const w = cloud.s * (0.58 - Math.abs(i - 2) * 0.11);
        // Shaded belly first, lit crown above it: volume, not paper ovals.
        this.ellipse([x + ox, cloud.y + oy - w * 0.16, cloud.z], w, w * 0.30, shade, pal.stars > 0.5 ? 0.20 : 0.55);
        this.ellipse([x + ox, cloud.y + oy + w * 0.10, cloud.z], w * 0.92, w * 0.30, tint, pal.stars > 0.5 ? 0.22 : 0.78);
      }
    }
    // Adobe town.
    for (const house of sc.houses) {
      if (!near(house.x, house.z, 3200)) continue;
      const wall = house.tint > 0.78
        ? [0.94, 0.90, 0.82] // whitewashed
        : mixC([0.86, 0.66, 0.46], [0.96, 0.82, 0.62], house.tint);
      const roofs = [[0.62, 0.28, 0.16], [0.16, 0.42, 0.44], [0.50, 0.30, 0.18], [0.72, 0.44, 0.22]];
      const corner = this.box(house.x, house.y - 0.5, house.z, house.w, house.h, house.d, house.rot,
        wall, roofs[Math.floor(house.tint * 13) % roofs.length]);
      // Dark door and window holes by day, so houses read at a distance.
      if (pal.lamps <= 0.05) {
        const a = corner(-1.1, 0, house.d / 2 + 0.08), b = corner(1.1, 0, house.d / 2 + 0.08);
        const c2 = corner(1.1, 3.6, house.d / 2 + 0.08), d2 = corner(-1.1, 3.6, house.d / 2 + 0.08);
        this.poly([a, b, c2, d2], [0.20, 0.13, 0.09], { unlit: true, alpha: 0.9 });
      }
      if (pal.lamps > 0.05) {
        // Lit windows on the two long walls.
        const wins = Math.max(2, Math.floor(house.w / 5));
        for (let i = 0; i < wins; i++) {
          if (noise2(house.x + i * 7, house.z) < 0.35) continue;
          const lx = -house.w / 2 + (i + 0.5) * (house.w / wins);
          for (const side of [-1, 1]) {
            const a = corner(lx - 0.8, house.h * 0.42, side * (house.d / 2 + 0.08));
            const b = corner(lx + 0.8, house.h * 0.42, side * (house.d / 2 + 0.08));
            const c2 = corner(lx + 0.8, house.h * 0.42 + 1.7, side * (house.d / 2 + 0.08));
            const d2 = corner(lx - 0.8, house.h * 0.42 + 1.7, side * (house.d / 2 + 0.08));
            this.poly([a, b, c2, d2], [1, 0.72, 0.34], { unlit: true, alpha: 0.25 + 0.75 * pal.lamps });
          }
        }
        this.glow(house.x, house.y + house.h * 0.6, house.z, 7, [1, 0.66, 0.3], 0.16 * pal.lamps);
      }
    }
    this.buildFieldsAndRoad(s);
    this.buildChurch(s);
    this.buildWaterTower(s);
    this.buildWindmill(TOWN.x + 150, TOWN.z + 120, s);
    this.buildWindmill(STRIP.x + 70, STRIP.z + 300, s);
    // Saguaro cacti as crossed billboards with arms.
    const cactusCol = [0.20, 0.42, 0.26];
    for (const c of sc.cacti) {
      if (!near(c.x, c.z, 2400)) continue;
      const az = Math.atan2(this.cam[0] - c.x, this.cam[2] - c.z);
      const rx = Math.cos(az), rz = -Math.sin(az);
      const w = c.h * 0.085;
      const top = c.h, leanX = c.lean * c.h;
      this.poly([[c.x - rx * w, c.y, c.z - rz * w], [c.x + rx * w, c.y, c.z + rz * w],
        [c.x + rx * w + leanX, c.y + top, c.z + rz * w], [c.x - rx * w + leanX, c.y + top, c.z - rz * w]], cactusCol);
      if (c.arms > 0.25) {
        const ay = c.y + top * 0.55, aw = w * 0.75;
        for (const side of [-1, 1]) {
          if (side < 0 && c.arms < 0.6) continue;
          const ex = c.x + rx * side * c.h * 0.24, ez = c.z + rz * side * c.h * 0.24;
          this.poly([[c.x + rx * side * w * 0.5, ay, c.z + rz * side * w * 0.5],
            [ex, ay, ez], [ex, ay + top * 0.3, ez], [c.x + rx * side * w * 0.5, ay + top * 0.3, c.z + rz * side * w * 0.5]], cactusCol);
          this.poly([[ex - rx * aw, ay + top * 0.12, ez - rz * aw], [ex + rx * aw, ay + top * 0.12, ez + rz * aw],
            [ex + rx * aw, ay + top * 0.42, ez + rz * aw], [ex - rx * aw, ay + top * 0.42, ez - rz * aw]], cactusCol);
        }
      }
    }
    for (const r of sc.rocks) {
      if (!near(r.x, r.z, 1800)) continue;
      this.box(r.x, r.y - r.s * 0.3, r.z, r.s, r.s * 0.75, r.s * 0.8, r.rot,
        rockColour(r.x, r.y + 30, r.z, 0.7), rockColour(r.x, r.y + 44, r.z, 0.7));
    }
    for (const b of sc.scrub) {
      if (!near(b.x, b.z, 1500)) continue;
      this.ellipse([b.x, b.y + b.s * 0.4, b.z], b.s, b.s * 0.55, [0.30, 0.38, 0.20], 0.95);
    }
  }

  ellipse(center, rx, ry, col, alpha) {
    // Billboard ellipse facing the camera.
    const { R, U } = this.basis;
    const pts = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      pts.push([
        center[0] + R[0] * Math.cos(a) * rx + U[0] * Math.sin(a) * ry,
        center[1] + R[1] * Math.cos(a) * rx + U[1] * Math.sin(a) * ry,
        center[2] + R[2] * Math.cos(a) * rx + U[2] * Math.sin(a) * ry,
      ]);
    }
    this.poly(pts, col, { alpha, unlit: true });
  }

  // Irrigated fields on the town bench, a dirt road following the river and
  // a timber bridge: the marks that say people live in this canyon.
  buildFieldsAndRoad(s) {
    const night = this.pal.lamps > 0.5;
    const fieldCols = night
      ? [[0.10, 0.18, 0.10], [0.14, 0.16, 0.08], [0.08, 0.14, 0.12]]
      : [[0.42, 0.52, 0.30], [0.54, 0.56, 0.34], [0.38, 0.48, 0.34], [0.62, 0.54, 0.36]];
    for (let i = 0; i < 6; i++) {
      const fx = TOWN.x - 265 + (i % 2) * 104, fz = TOWN.z - 150 + Math.floor(i / 2) * 118;
      if (Math.hypot(fx - this.cam[0], fz - this.cam[2]) > 3600) continue;
      // Corners follow the bench height: a flat slab floats over a slope.
      const cornerAt = (dx, dz) => [fx + dx, terrainHeight(fx + dx, fz + dz) + 0.6, fz + dz];
      this.poly([cornerAt(-46, -50), cornerAt(46, -50), cornerAt(46, 50), cornerAt(-46, 50)],
        fieldCols[i % fieldCols.length], { unlit: true, alpha: 0.90, bias: -40 });
      for (let row = -2; row <= 2; row++) { // crop rows
        this.poly([cornerAt(-46, row * 19 - 2), cornerAt(46, row * 19 - 2),
          cornerAt(46, row * 19 + 2), cornerAt(-46, row * 19 + 2)],
          night ? [0.16, 0.22, 0.12] : [0.20, 0.40, 0.18], { unlit: true, alpha: 0.5, bias: -45 });
      }
    }
    // Dirt road hugging the east bank.
    const zTop = Math.round((this.cam[2] + 900) / 60) * 60;
    for (let z = zTop; z > this.cam[2] - 2600; z -= 60) {
      const x0 = riverX(z) + 58, x1 = riverX(z - 60) + 58;
      const y0 = terrainHeight(x0, z) + 0.6, y1 = terrainHeight(x1, z - 60) + 0.6;
      if (y0 > 90 || y1 > 90) continue;
      this.poly([[x0 - 3.2, y0, z], [x0 + 3.2, y0, z], [x1 + 3.2, y1, z - 60], [x1 - 3.2, y1, z - 60]],
        night ? [0.22, 0.18, 0.14] : [0.74, 0.60, 0.42], { unlit: true, alpha: 0.62, bias: -35 });
    }
    // Timber bridge across the river by the town.
    const bz = TOWN.z + 210, bx = riverX(bz);
    if (Math.hypot(bx - this.cam[0], bz - this.cam[2]) < 3600) {
      const deck = [0.48, 0.32, 0.20];
      this.box(bx, 23, bz, 170, 2.4, 11, 0, deck, deck);
      for (const side of [-1, 1]) this.box(bx, 26.8, bz + side * 5, 170, 1.1, 0.9, 0, deck, deck);
      for (const px of [-58, -20, 20, 58]) this.box(bx + px, 0, bz, 3.6, 24, 8, 0, [0.38, 0.26, 0.17]);
      if (night) for (const px of [-66, 0, 66]) this.glow(bx + px, 29, bz, 4, [1, 0.72, 0.35], 0.55);
    }
  }

  buildChurch(s) {
    const x = TOWN.x - 20, z = TOWN.z + 30, y = terrainHeight(x, z);
    if (Math.hypot(x - this.cam[0], z - this.cam[2]) > 3400) return;
    const wall = [0.90, 0.78, 0.60];
    this.box(x, y - 0.5, z, 20, 13, 30, 0.12, wall, [0.62, 0.30, 0.18]);
    this.box(x, y + 12.5, z - 13, 9, 17, 9, 0.12, wall, [0.62, 0.30, 0.18]); // bell tower
    this.box(x, y + 29, z - 13, 1.2, 6, 1.2, 0, [0.4, 0.26, 0.16]);
    this.box(x, y + 32.4, z - 13, 4.4, 1.1, 1.1, 0, [0.4, 0.26, 0.16]);
    if (this.pal.lamps > 0.05) {
      this.glow(x, y + 22, z - 13, 9, [1, 0.7, 0.35], 0.35 * this.pal.lamps);
      this.poly([[x - 2.2, y + 19, z - 17.6], [x + 2.2, y + 19, z - 17.6], [x + 2.2, y + 25, z - 17.6], [x - 2.2, y + 25, z - 17.6]],
        [1, 0.74, 0.38], { unlit: true, alpha: this.pal.lamps });
    }
  }

  buildWaterTower(s) {
    const x = TOWN.x + 95, z = TOWN.z - 70, y = terrainHeight(x, z);
    if (Math.hypot(x - this.cam[0], z - this.cam[2]) > 3400) return;
    const legCol = [0.36, 0.28, 0.22];
    for (const [lx, lz] of [[-6, -6], [6, -6], [6, 6], [-6, 6]]) {
      this.box(x + lx * 0.8, y, z + lz * 0.8, 1.1, 30, 1.1, 0, legCol);
    }
    const tank = [0.62, 0.34, 0.22];
    const seg = 10;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      this.poly([
        [x + Math.cos(a0) * 10, y + 30, z + Math.sin(a0) * 10],
        [x + Math.cos(a1) * 10, y + 30, z + Math.sin(a1) * 10],
        [x + Math.cos(a1) * 10, y + 44, z + Math.sin(a1) * 10],
        [x + Math.cos(a0) * 10, y + 44, z + Math.sin(a0) * 10]], tank);
      this.poly([
        [x + Math.cos(a0) * 10.6, y + 44, z + Math.sin(a0) * 10.6],
        [x + Math.cos(a1) * 10.6, y + 44, z + Math.sin(a1) * 10.6],
        [x, y + 51, z]], [0.45, 0.26, 0.18]);
    }
    if (this.pal.lamps > 0.05) this.glow(x, y + 52, z, 3.4, [1, 0.3, 0.25], 0.5 * this.pal.lamps * (0.6 + 0.4 * Math.sin(s.time * 2.4)));
  }

  buildWindmill(x, z, s) {
    const y = terrainHeight(x, z);
    if (Math.hypot(x - this.cam[0], z - this.cam[2]) > 3000) return;
    const steel = [0.55, 0.56, 0.58];
    for (const [lx, lz] of [[-4, -4], [4, -4], [4, 4], [-4, 4]]) {
      this.box(x + lx * 0.55, y, z + lz * 0.55, 0.7, 26, 0.7, 0, steel);
    }
    const hubY = y + 28, blades = 12, spin = s.time * (1.2 + s.sortie.wind * 0.35);
    for (let i = 0; i < blades; i++) {
      const a = spin + (i / blades) * Math.PI * 2;
      const bx = Math.cos(a), by = Math.sin(a);
      this.poly([
        [x + bx * 1.2 - by * 0.9, hubY + by * 1.2 + bx * 0.9, z - 1.5],
        [x + bx * 1.2 + by * 0.9, hubY + by * 1.2 - bx * 0.9, z - 1.5],
        [x + bx * 7.5 + by * 1.5, hubY + by * 7.5 - bx * 1.5, z - 1.5],
        [x + bx * 7.5 - by * 1.5, hubY + by * 7.5 + bx * 1.5, z - 1.5]], [0.78, 0.78, 0.80]);
    }
    this.box(x, hubY - 2.2, z + 6, 0.4, 4.4, 7, 0, [0.70, 0.30, 0.20]); // tail vane
  }

  buildStrip(s) {
    const { x, z, y, length, width } = STRIP;
    if (Math.hypot(x - this.cam[0], z - this.cam[2]) > 5200) return;
    const pal = this.pal;
    // Dirt strip with a lighter graded shoulder.
    this.poly([[x - width / 2 - 9, y + 0.25, z - length / 2 - 14], [x + width / 2 + 9, y + 0.25, z - length / 2 - 14],
      [x + width / 2 + 9, y + 0.25, z + length / 2 + 14], [x - width / 2 - 9, y + 0.25, z + length / 2 + 14]],
      [0.66, 0.50, 0.34], { unlit: pal.lamps > 0.5 });
    this.poly([[x - width / 2, y + 0.45, z - length / 2], [x + width / 2, y + 0.45, z - length / 2],
      [x + width / 2, y + 0.45, z + length / 2], [x - width / 2, y + 0.45, z + length / 2]],
      [0.42, 0.33, 0.26], { unlit: pal.lamps > 0.5, bias: -50 });
    const paint = [0.94, 0.92, 0.86];
    for (let i = 0; i < 6; i++) { // threshold bars, south end
      const bx = x - width / 2 + 5 + i * ((width - 10) / 5);
      this.poly([[bx - 1.6, y + 0.6, z + length / 2 - 34], [bx + 1.6, y + 0.6, z + length / 2 - 34],
        [bx + 1.6, y + 0.6, z + length / 2 - 8], [bx - 1.6, y + 0.6, z + length / 2 - 8]], paint, { unlit: true, alpha: 0.9 });
    }
    for (const side of [-1, 1]) { // solid edge lines
      this.poly([[x + side * (width / 2 - 2.4), y + 0.58, z - length / 2 + 6],
        [x + side * (width / 2 - 0.8), y + 0.58, z - length / 2 + 6],
        [x + side * (width / 2 - 0.8), y + 0.58, z + length / 2 - 6],
        [x + side * (width / 2 - 2.4), y + 0.58, z + length / 2 - 6]], paint, { unlit: true, alpha: 0.85 });
    }
    for (const side of [-1, 1]) { // touchdown zone marks
      for (let i = 0; i < 3; i++) {
        const tz = z + length / 2 - 120 - i * 46;
        this.poly([[x + side * 8 - 1.8, y + 0.6, tz], [x + side * 8 + 1.8, y + 0.6, tz],
          [x + side * 8 + 1.8, y + 0.6, tz - 24], [x + side * 8 - 1.8, y + 0.6, tz - 24]],
          paint, { unlit: true, alpha: 0.9 });
      }
    }
    for (let d = -length / 2 + 60; d < length / 2 - 50; d += 64) { // centreline dashes
      this.poly([[x - 1.1, y + 0.6, z + d], [x + 1.1, y + 0.6, z + d],
        [x + 1.1, y + 0.6, z + d + 30], [x - 1.1, y + 0.6, z + d + 30]], paint, { unlit: true, alpha: 0.75 });
    }
    // Edge lights and the approach row running south off the mesa.
    const lampA = 0.25 + 0.75 * pal.lamps;
    for (let d = -length / 2; d <= length / 2; d += 76) {
      for (const side of [-1, 1]) {
        this.glow(x + side * (width / 2 + 3), y + 1.4, z + d, 1.8, [1, 0.8, 0.45], 0.6 * lampA);
      }
    }
    for (let i = 1; i <= 7; i++) {
      const az = z + length / 2 + i * 62;
      const ay = Math.max(terrainHeight(x, az), y - i * 9);
      this.glow(x, ay + 2, az, 2.8, [1, 0.95, 0.85], (0.35 + 0.65 * pal.lamps) * (0.7 + 0.3 * Math.sin(s.time * 6 - i * 1.4)));
    }
    // PAPI: four boxes left of the threshold, red below glide, white above.
    const plane = s.plane;
    const glide = Math.atan2(plane.y - y, Math.max(40, plane.z - (z + length / 2)));
    const whites = clamp(Math.round((glide - 0.035) / 0.022) + 2, 0, 4);
    for (let i = 0; i < 4; i++) {
      const px = x - width / 2 - 12 - i * 7, pz = z + length / 2 - 60;
      this.box(px, y, pz, 3.4, 1.6, 2.2, 0, [0.25, 0.25, 0.27]);
      const isWhite = i < whites;
      this.glow(px, y + 1.6, pz + 2, 2.6, isWhite ? [1, 0.98, 0.92] : [1, 0.22, 0.16], 0.85 * lampA);
    }
    // Hangar and fuel drums beside the strip.
    this.box(x + width / 2 + 42, y, z - 120, 44, 15, 34, 0, [0.58, 0.42, 0.30], [0.42, 0.28, 0.20]);
    this.box(x + width / 2 + 42, y + 15, z - 120, 46, 3, 20, 0, [0.50, 0.34, 0.24]);
    for (let i = 0; i < 5; i++) {
      this.box(x + width / 2 + 16 + (i % 3) * 4, y, z - 70 + Math.floor(i / 3) * 4.5, 2.6, 3.6, 2.6, 0,
        i % 2 ? [0.66, 0.24, 0.16] : [0.30, 0.42, 0.48]);
    }
    // Windsock, swinging with the sortie wind.
    const sx = x - width / 2 - 26, sz = z + length / 2 - 150;
    this.box(sx, y, sz, 0.8, 13, 0.8, 0, [0.8, 0.8, 0.82]);
    const sway = Math.sin(s.time * 1.7) * 0.3;
    this.poly([[sx, y + 13, sz], [sx + 9, y + 11.6 + sway, sz + 3], [sx + 9, y + 10.4 + sway, sz + 3], [sx, y + 11.4, sz]],
      [0.95, 0.45, 0.16], { unlit: true });
  }

  // The mail ribbon: a dotted gold line from the nose to the next
  // objective only, so the route reads in one glance and the beads never
  // pile up inside the ring beyond it. It is a guide, not a rail: leave
  // it for a balloon graze or a thermal and it re-threads from where
  // you are.
  buildRibbon(s) {
    if (s.view === 'orbit' || !s.objectives.length) return;
    const start = s.objectiveState.indexOf('next');
    if (start === -1) return;
    const p = s.plane;
    const o = s.objectives[start];
    const pts = [[p.x, p.y, p.z], [o.x, o.kind === 'ring' ? o.y : o.y + 85, o.z]];
    const { R, U } = this.basis;
    let travelled = 0;
    for (let seg = 0; seg < pts.length - 1; seg++) {
      const a = pts[seg], b = pts[seg + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const steps = Math.max(2, Math.floor(len / 14));
      for (let i = seg === 0 ? 2 : 0; i <= steps; i++) {
        const t = i / steps;
        travelled += len / steps;
        // Bow the ribbon up and sideways: from the chase camera a straight
        // line to the ring collapses into the ring, an arc stays readable.
        const bow = Math.sin(t * Math.PI);
        const x = a[0] + (b[0] - a[0]) * t + bow * 9;
        const y = a[1] + (b[1] - a[1]) * t + bow * 16;
        const z = a[2] + (b[2] - a[2]) * t;
        // Beads pulse in a stream running toward the objective, fading
        // out at both ends so they never blob inside the ring or loom
        // over the camera.
        const stream = 0.65 + 0.35 * Math.sin(travelled * 0.22 - s.time * 7);
        const ends = clamp(Math.min(t, 1 - t) * 7, 0, 1);
        const fade = 0.9 * stream * ends;
        const camDist = Math.hypot(x - this.cam[0], y - this.cam[1], z - this.cam[2]);
        if (camDist < 58 || fade < 0.04) continue;
        const r = clamp(camDist * 0.009, 1.7, 3.1);
        this.poly([
          [x + R[0] * r, y + R[1] * r, z + R[2] * r],
          [x + U[0] * r, y + U[1] * r, z + U[2] * r],
          [x - R[0] * r, y - R[1] * r, z - R[2] * r],
          [x - U[0] * r, y - U[1] * r, z - U[2] * r],
        ], [1, 0.78, 0.28], { unlit: true, alpha: fade, bias: -30 });
      }
    }
  }

  buildObjectives(s) {
    const pal = this.pal;
    this.buildRibbon(s);
    s.objectives.forEach((obj, i) => {
      const state = s.objectiveState[i]; // 'done' | 'next' | 'todo'
      if (obj.kind === 'ring') this.buildRing(obj, state, s);
      else this.buildDropTarget(obj, state, s);
    });
    // Landing marker once the course is clear.
    if (s.objectiveState.every((v) => v === 'done') && !s.plane.landed) {
      const pulse = 0.6 + 0.4 * Math.sin(s.time * 4);
      this.glow(STRIP.x, STRIP.y + 26, STRIP.z + STRIP.length / 2 - 90, 34, [0.45, 1, 0.55], 0.45 * pulse);
    }
  }

  buildRing(ring, state, s) {
    const dist = Math.hypot(ring.x - this.cam[0], ring.z - this.cam[2]);
    if (dist > 4600) return;
    const pal = this.pal;
    const nx = Math.sin(ring.heading), nz = -Math.cos(ring.heading);
    const rx = Math.cos(ring.heading), rz = Math.sin(ring.heading);
    let col, alpha = 1;
    if (state === 'done') { col = [0.35, 0.75, 0.42]; alpha = 0.45; }
    else if (state === 'next') col = [1, 0.72, 0.18];
    else col = [0.92, 0.62, 0.30];
    if (pal.lamps > 0.5 && state !== 'done') col = [1, 0.80, 0.34];
    const pulse = state === 'next' ? 1 + Math.sin(s.time * 5) * 0.035 : 1;
    const R = ring.r * pulse, tube = state === 'next' ? 2.6 : 2.0;
    const seg = 30;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const pt = (a, r) => [ring.x + rx * Math.cos(a) * r, ring.y + Math.sin(a) * r, ring.z + rz * Math.cos(a) * r];
      this.poly([pt(a0, R - tube), pt(a1, R - tube), pt(a1, R + tube), pt(a0, R + tube)], col,
        { unlit: true, alpha });
      // Lantern bulbs around the ring after dark, chevrons by day on the next.
      if (pal.lamps > 0.3 && i % 3 === 0 && state !== 'done') {
        const p = pt(a0, R);
        this.glow(p[0], p[1], p[2], 2.6, [1, 0.72, 0.30], 0.8 * pal.lamps);
      }
    }
    if (state === 'next') {
      // Beacon shaft so the next ring reads from a long way off. Tapered
      // and faint: a solid pole through the ring reads as a rendering bug.
      const beamA = (pal.lamps > 0.5 ? 0.16 : 0.05) + 0.02 * Math.sin(s.time * 5);
      this.poly([[ring.x - 5, ring.y + ring.r, ring.z], [ring.x + 5, ring.y + ring.r, ring.z],
        [ring.x + 1.2, ring.y + 150, ring.z], [ring.x - 1.2, ring.y + 150, ring.z]],
        [1, 0.78, 0.30], { unlit: true, alpha: beamA });
      this.glow(ring.x, ring.y, ring.z, ring.r * 1.35, [1, 0.72, 0.25], 0.13);
      // Floating chevron pointing through the ring.
      const bob = Math.sin(s.time * 3.2) * 2;
      const tip = [ring.x + nx * 16, ring.y + ring.r + 12 + bob, ring.z + nz * 16];
      this.poly([[ring.x - rx * 9, ring.y + ring.r + 20 + bob, ring.z - rz * 9],
        [ring.x + rx * 9, ring.y + ring.r + 20 + bob, ring.z + rz * 9], tip],
        [1, 0.85, 0.35], { unlit: true, alpha: 0.95 });
    }
  }

  buildDropTarget(obj, state, s) {
    const dist = Math.hypot(obj.x - this.cam[0], obj.z - this.cam[2]);
    if (dist > 4200) return;
    const y = obj.y + 0.7;
    const ringCol = state === 'done' ? [0.4, 0.8, 0.45] : state === 'next' ? [1, 0.5, 0.22] : [0.95, 0.9, 0.82];
    for (const [r0, r1] of [[obj.r - 3, obj.r], [obj.r * 0.55, obj.r * 0.55 + 2.4], [0, 5]]) {
      const seg = 26;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        this.poly([
          [obj.x + Math.cos(a0) * r0, y, obj.z + Math.sin(a0) * r0],
          [obj.x + Math.cos(a1) * r0, y, obj.z + Math.sin(a1) * r0],
          [obj.x + Math.cos(a1) * r1, y, obj.z + Math.sin(a1) * r1],
          [obj.x + Math.cos(a0) * r1, y, obj.z + Math.sin(a0) * r1]],
          ringCol, { unlit: true, alpha: state === 'todo' ? 0.65 : 0.95, bias: -50 });
      }
    }
    // Flag pole with a waving banner.
    this.box(obj.x + obj.r * 0.8, obj.y, obj.z, 0.5, 15, 0.5, 0, [0.85, 0.85, 0.85]);
    const wave = Math.sin(s.time * 6 + obj.z) * 1.2;
    this.poly([[obj.x + obj.r * 0.8, obj.y + 15, obj.z],
      [obj.x + obj.r * 0.8 + 8, obj.y + 13.8 + wave, obj.z + 1],
      [obj.x + obj.r * 0.8 + 8, obj.y + 11.6 + wave, obj.z + 1],
      [obj.x + obj.r * 0.8, obj.y + 12.2, obj.z]], ringCol, { unlit: true });
    if (state === 'next') {
      this.poly([[obj.x - 2.4, y, obj.z], [obj.x + 2.4, y, obj.z], [obj.x + 2.4, y + 150, obj.z], [obj.x - 2.4, y + 150, obj.z]],
        [1, 0.55, 0.25], { unlit: true, alpha: 0.055 + 0.02 * Math.sin(s.time * 5) });
      this.glow(obj.x, y + 8, obj.z, 30, [1, 0.55, 0.25], 0.16);
    }
  }

  // Festival balloons: striped gored envelopes with a basket slung below
  // and the burner flaring. Grazed ones carry a green pennant so the
  // pilot can see which envelopes have already paid.
  buildBalloons(s) {
    for (const b of s.balloons || []) {
      if (Math.hypot(b.x - this.cam[0], b.z - this.cam[2]) > 4200) continue;
      const squash = b.popped ? Math.max(0.35, 1 - b.fall * 0.22) : 1;
      const R = b.radius, H = b.radius * 1.18 * squash;
      const rings = 6, gores = 14;
      const pt = (ring, gore) => {
        const v = ring / rings; // 0 bottom throat, 1 crown
        const prof = Math.sin(Math.PI * (0.16 + v * 0.78));
        const a = (gore / gores) * Math.PI * 2;
        return [
          b.x + Math.cos(a) * R * prof,
          b.y - H * 0.72 + v * H * 1.55,
          b.z + Math.sin(a) * R * prof,
        ];
      };
      for (let ring = 0; ring < rings; ring++) {
        for (let gore = 0; gore < gores; gore++) {
          const col = ring === 0 ? b.scheme.band : gore % 2 ? b.scheme.main : b.scheme.alt;
          this.poly([pt(ring, gore), pt(ring, gore + 1), pt(ring + 1, gore + 1), pt(ring + 1, gore)],
            col, { unlit: this.pal.lamps > 0.5, alpha: b.popped ? 0.82 : 1 });
        }
      }
      // Crown cap, ropes and basket.
      this.poly([pt(rings, 0), pt(rings, 4), pt(rings, 7), pt(rings, 10)],
        b.scheme.band, { unlit: this.pal.lamps > 0.5 });
      const basketY = b.y - H * 0.72 - 9;
      for (const [lx, lz] of [[-3.4, -3.4], [3.4, -3.4], [3.4, 3.4], [-3.4, 3.4]]) {
        this.poly([
          [b.x + lx * 1.7, b.y - H * 0.62, b.z + lz * 1.7],
          [b.x + lx * 1.7 + 0.5, b.y - H * 0.62, b.z + lz * 1.7],
          [b.x + lx, basketY + 4.6, b.z + lz],
          [b.x + lx - 0.5, basketY + 4.6, b.z + lz],
        ], [0.28, 0.20, 0.14], { unlit: true });
      }
      this.box(b.x, basketY, b.z, 7.6, 5.2, 7.6, 0.2, [0.52, 0.36, 0.20], [0.62, 0.44, 0.26]);
      // Burner flame on the climb, lantern glow after dark.
      const flare = 0.55 + 0.45 * Math.sin(s.time * 2.6 + b.phase * 3);
      if (!b.popped) {
        this.glow(b.x, basketY + 8, b.z, 4.2, [1, 0.62, 0.22],
          (0.22 + 0.5 * this.pal.lamps) * flare);
        if (this.pal.lamps > 0.3) this.glow(b.x, b.y, b.z, R * 1.5, [1, 0.72, 0.34], 0.13 * this.pal.lamps);
      }
      if (b.scored && !b.popped) {
        const wave = Math.sin(s.time * 7 + b.phase) * 1.4;
        this.poly([
          [b.x, b.y + H * 0.86, b.z],
          [b.x + 13, b.y + H * 0.80 + wave, b.z],
          [b.x, b.y + H * 0.70, b.z],
        ], [0.42, 0.90, 0.48], { unlit: true });
      }
    }
  }

  buildEffects(s) {
    const pal = this.pal;
    // Thermals: rising translucent puffs over sunlit rock.
    for (const th of s.thermals) {
      if (Math.hypot(th.x - this.cam[0], th.z - this.cam[2]) > 3000) continue;
      for (let i = 0; i < 7; i++) {
        const hFrac = ((s.time * 0.09 + i / 7) % 1);
        const a = s.time * 1.4 + i * 2.4 + hFrac * 5;
        const r = 12 + hFrac * 26;
        this.ellipse([th.x + Math.cos(a) * r * 0.5, th.y + hFrac * 190, th.z + Math.sin(a) * r * 0.5],
          r, r * 0.36, [1, 0.92, 0.78], 0.10 * (1 - hFrac) + 0.03);
      }
    }
    // Dust devils: a leaning column of stacked translucent bands, billboarded
    // around the vertical axis so it always faces the pilot.
    for (const devil of s.devils) {
      if (Math.hypot(devil.x - this.cam[0], devil.z - this.cam[2]) > 3400) continue;
      const az = Math.atan2(this.cam[0] - devil.x, this.cam[2] - devil.z);
      const rx = Math.cos(az), rz = -Math.sin(az);
      const bands = 14;
      for (let i = 0; i < bands; i++) {
        const h0 = i / bands, h1 = (i + 1) / bands;
        const cx0 = devil.x + Math.sin(s.time * 2.6 + i * 1.1) * 5 * h0 + h0 * 30;
        const cx1 = devil.x + Math.sin(s.time * 2.6 + (i + 1) * 1.1) * 5 * h1 + h1 * 30;
        const w0 = 6 + h0 * 26, w1 = 6 + h1 * 26;
        const y0 = devil.y + h0 * 205, y1 = devil.y + h1 * 205;
        this.poly([
          [cx0 - rx * w0, y0, devil.z - rz * w0],
          [cx0 + rx * w0, y0, devil.z + rz * w0],
          [cx1 + rx * w1, y1, devil.z + rz * w1],
          [cx1 - rx * w1, y1, devil.z - rz * w1],
        ], [0.92, 0.68, 0.42], { unlit: true, alpha: 0.52 - h0 * 0.28, bias: -20 });
        this.poly([
          [cx0 - rx * w0 * 0.45, y0, devil.z - rz * w0 * 0.45],
          [cx0 + rx * w0 * 0.45, y0, devil.z + rz * w0 * 0.45],
          [cx1 + rx * w1 * 0.45, y1, devil.z + rz * w1 * 0.45],
          [cx1 - rx * w1 * 0.45, y1, devil.z - rz * w1 * 0.45],
        ], [0.70, 0.47, 0.27], { unlit: true, alpha: 0.48 - h0 * 0.24, bias: -25 });
      }
      this.ellipse([devil.x, devil.y + 3, devil.z], 40, 9, [0.85, 0.64, 0.40], 0.65);
      this.glow(devil.x, devil.y + 60, devil.z, 46, [0.95, 0.72, 0.42], 0.16);
    }
    // Birds circling the thermals, two triangles each.
    for (const bird of s.birds) {
      if (Math.hypot(bird.x - this.cam[0], bird.z - this.cam[2]) > 1600) continue;
      const flap = Math.sin(s.time * 9 + bird.phase) * 1.1;
      const hx = Math.sin(bird.heading), hz = -Math.cos(bird.heading);
      const rx = Math.cos(bird.heading), rz = Math.sin(bird.heading);
      const col = pal.lamps > 0.5 ? [0.08, 0.08, 0.12] : [0.16, 0.13, 0.12];
      for (const side of [-1, 1]) {
        this.poly([
          [bird.x + hx * 1.6, bird.y, bird.z + hz * 1.6],
          [bird.x - hx * 1.4, bird.y + 0.2, bird.z - hz * 1.4],
          [bird.x + rx * side * 3.6 - hx * 0.6, bird.y + flap, bird.z + rz * side * 3.6 - hz * 0.6],
        ], col, { unlit: true });
      }
    }
    // Dust kicked up when the plane skims the ground.
    for (const puff of s.dust) {
      this.ellipse([puff.x, puff.y, puff.z], puff.r, puff.r * 0.5, [0.84, 0.68, 0.48], puff.alpha);
    }
    // Ring-burst sparks.
    for (const spark of s.sparks) {
      this.glow(spark.x, spark.y, spark.z, 7, [1, 0.8, 0.35], spark.alpha);
    }
  }

  buildParcel(parcel) {
    const s = 3.8;
    this.box(parcel.x, parcel.y - s / 2, parcel.z, s, s, s, parcel.age * 1.3, [0.76, 0.56, 0.32], [0.84, 0.30, 0.16]);
    if (!parcel.landed && parcel.age > 1.0) {
      // Red-and-cream parachute canopy, gored panels so it reads at range.
      const seg = 12;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        this.poly([
          [parcel.x + Math.cos(a0) * 9.6, parcel.y + 9.4, parcel.z + Math.sin(a0) * 9.6],
          [parcel.x + Math.cos(a1) * 9.6, parcel.y + 9.4, parcel.z + Math.sin(a1) * 9.6],
          [parcel.x, parcel.y + 14.2, parcel.z],
        ], i % 2 ? [0.94, 0.90, 0.80] : [0.82, 0.26, 0.14], { unlit: true, alpha: 0.97 });
        this.poly([
          [parcel.x + Math.cos(a0) * 9.6, parcel.y + 9.4, parcel.z + Math.sin(a0) * 9.6],
          [parcel.x, parcel.y + 1.2, parcel.z],
          [parcel.x + Math.cos(a0) * 0.4, parcel.y + 1.2, parcel.z + Math.sin(a0) * 0.4],
        ], [0.30, 0.24, 0.18], { unlit: true, alpha: 0.5 });
      }
    }
  }

  // Soft contact shadow racing over the canyon floor: the cheapest way to
  // make altitude and speed readable from the chase camera.
  buildPlaneShadow(p) {
    const gy = terrainHeight(p.x, p.z);
    const agl = p.y - gy;
    if (agl > 260) return;
    const a = clamp(0.42 - agl / 700, 0.08, 0.42);
    const hx = Math.sin(p.heading), hz = -Math.cos(p.heading);
    const rx = Math.cos(p.heading), rz = Math.sin(p.heading);
    const pts = [];
    for (let i = 0; i < 14; i++) {
      const t = (i / 14) * Math.PI * 2;
      const lx = Math.cos(t) * 10.5, lz = Math.sin(t) * 5.2;
      const wx = p.x + rx * lx + hx * lz, wz = p.z + rz * lx + hz * lz;
      pts.push([wx, terrainHeight(wx, wz) + 0.8, wz]);
    }
    this.poly(pts, [0.12, 0.07, 0.05], { alpha: a, unlit: true, bias: -30 });
  }

  // Twin-boom mail plane. Local axes: x right, y up, z forward.
  buildPlane(p, scheme, gearDown, propAngle) {
    const b = basis(p.heading, p.pitch, p.roll);
    const P = (lx, ly, lz) => [
      p.x + b.R[0] * lx + b.U[0] * ly + b.F[0] * lz,
      p.y + b.R[1] * lx + b.U[1] * ly + b.F[1] * lz,
      p.z + b.R[2] * lx + b.U[2] * ly + b.F[2] * lz,
    ];
    const quad = (a, bb, c, d, col, opts) => this.poly([P(...a), P(...bb), P(...c), P(...d)], col, opts);
    const { body, accent, dark } = scheme;
    // Central pod, tapered nose to tail.
    const sections = [
      [5.6, 0.55, 0.75], [3.6, 1.05, 1.25], [0.6, 1.2, 1.4], [-2.6, 1.05, 1.2], [-4.6, 0.7, 0.85],
    ]; // z, halfWidth, halfHeight
    for (let i = 0; i < sections.length - 1; i++) {
      const [z0, w0, h0] = sections[i], [z1, w1, h1] = sections[i + 1];
      quad([-w0, h0, z0], [w0, h0, z0], [w1, h1, z1], [-w1, h1, z1], body); // top
      quad([w0, -h0, z0], [-w0, -h0, z0], [-w1, -h1, z1], [w1, -h1, z1], accent); // belly stripe
      quad([-w0, -h0, z0], [-w0, h0, z0], [-w1, h1, z1], [-w1, -h1, z1], body);
      quad([w0, h0, z0], [w0, -h0, z0], [w1, -h1, z1], [w1, h1, z1], body);
    }
    quad([-0.55, -0.75, 5.6], [0.55, -0.75, 5.6], [0.55, 0.75, 5.6], [-0.55, 0.75, 5.6], accent); // nose cap
    // Canopy glass.
    quad([-0.78, 1.05, 3.3], [0.78, 1.05, 3.3], [0.66, 1.95, 1.2], [-0.66, 1.95, 1.2], dark, { unlit: true });
    quad([-0.78, 1.05, 3.3], [-0.66, 1.95, 1.2], [-0.7, 1.7, -0.4], [-0.85, 1.1, -0.4], dark, { unlit: true });
    quad([0.78, 1.05, 3.3], [0.85, 1.1, -0.4], [0.7, 1.7, -0.4], [0.66, 1.95, 1.2], dark, { unlit: true });
    // High wing with dihedral, tapered tips, red tip bands and roundels.
    // Built in three panels per side so the wing bends up like a real one
    // instead of lying flat as a single slab.
    const wingY = 1.55, span = 8.6, chord = 1.55;
    const wingPt = (side, t, lead) => {
      const x = side * span * t;
      const y = wingY + Math.pow(t, 1.6) * 1.15;
      const c = chord * (1 - t * 0.34);
      return [x, y, 0.9 + (lead ? c : -c)];
    };
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const t0 = i / 3, t1 = (i + 1) / 3;
        quad(wingPt(side, t0, true), wingPt(side, t1, true), wingPt(side, t1, false), wingPt(side, t0, false), body);
        const up = (pt) => [pt[0], pt[1] + 0.17, pt[2]];
        quad(up(wingPt(side, t0, true)), up(wingPt(side, t1, true)), up(wingPt(side, t1, false)), up(wingPt(side, t0, false)),
          i === 0 ? body : accent);
        // Leading-edge spar line.
        quad(up(wingPt(side, t0, true)), up(wingPt(side, t1, true)),
          [wingPt(side, t1, true)[0], wingPt(side, t1, true)[1] + 0.17, wingPt(side, t1, true)[2] - 0.34],
          [wingPt(side, t0, true)[0], wingPt(side, t0, true)[1] + 0.17, wingPt(side, t0, true)[2] - 0.34], accent);
      }
      // Roundel on the upper wing: cream disc, red centre.
      const rc = wingPt(side, 0.52, true);
      const discPts = (r) => {
        const pts = [];
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2;
          pts.push([rc[0] + Math.cos(a) * r, rc[1] + 0.24 + Math.abs(Math.cos(a)) * r * 0.10, 0.9 + Math.sin(a) * r * 0.82]);
        }
        return pts;
      };
      this.poly(discPts(1.05).map((pt) => P(...pt)), [0.96, 0.92, 0.82], { unlit: true });
      this.poly(discPts(0.55).map((pt) => P(pt[0], pt[1] + 0.05, pt[2])), accent, { unlit: true });
      // Lift struts from the pod up to the wing.
      quad([side * 0.9, -0.9, 2.0], [side * 1.25, -0.9, 2.0],
        [side * 4.4, wingY + 0.35, 1.6], [side * 4.05, wingY + 0.35, 1.6], accent);
      quad([side * 0.9, -0.9, -0.2], [side * 1.25, -0.9, -0.2],
        [side * 4.4, wingY + 0.35, 0.2], [side * 4.05, wingY + 0.35, 0.2], accent);
    }
    // Cream cheatline and exhaust stain along the pod.
    for (const side of [-1, 1]) {
      quad([side * 1.22, 0.18, 3.4], [side * 1.22, 0.52, 3.4], [side * 0.92, 0.42, -3.2], [side * 0.92, 0.10, -3.2], accent, { unlit: true });
    }
    // Twin booms to the tail.
    for (const side of [-1, 1]) {
      const bx = side * 3.1;
      quad([bx - 0.34, wingY - 0.2, -0.4], [bx + 0.34, wingY - 0.2, -0.4], [bx + 0.26, 1.15, -7.6], [bx - 0.26, 1.15, -7.6], body);
      quad([bx - 0.34, wingY - 0.85, -0.4], [bx - 0.34, wingY - 0.2, -0.4], [bx - 0.26, 1.15, -7.6], [bx - 0.26, 0.6, -7.6], accent);
      quad([bx + 0.34, wingY - 0.2, -0.4], [bx + 0.34, wingY - 0.85, -0.4], [bx + 0.26, 0.6, -7.6], [bx + 0.26, 1.15, -7.6], accent);
      // Fin with accent flash.
      quad([bx, 0.9, -6.4], [bx, 0.9, -7.9], [bx, 3.1, -7.9], [bx, 2.7, -6.9], accent);
      quad([bx, 1.9, -7.0], [bx, 1.9, -7.9], [bx, 3.1, -7.9], [bx, 2.7, -6.9], body);
    }
    // Tailplane between the booms, narrower than the wing and striped.
    quad([-3.15, 1.05, -6.8], [3.15, 1.05, -6.8], [2.85, 1.05, -8.0], [-2.85, 1.05, -8.0], body);
    quad([-3.15, 1.22, -6.8], [3.15, 1.22, -6.8], [2.85, 1.22, -8.0], [-2.85, 1.22, -8.0], accent);
    quad([-0.5, 1.28, -6.8], [0.5, 1.28, -6.8], [0.45, 1.28, -8.0], [-0.45, 1.28, -8.0], body, { unlit: true });
    // Pusher prop: translucent disc plus two blades.
    const disc = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      disc.push(P(Math.cos(a) * 2.5, 0.25 + Math.sin(a) * 2.5, -4.95));
    }
    this.poly(disc, [0.82, 0.78, 0.72], { alpha: 0.20, unlit: true });
    const discRim = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      discRim.push(P(Math.cos(a) * 2.62, 0.25 + Math.sin(a) * 2.62, -4.95));
    }
    this.poly(discRim, [0.95, 0.88, 0.72], { alpha: 0.10, unlit: true });
    for (const k of [0, Math.PI]) {
      const a = propAngle + k;
      quad([Math.cos(a) * 0.3 - Math.sin(a) * 0.22, 0.25 + Math.sin(a) * 0.3 + Math.cos(a) * 0.22, -5.0],
        [Math.cos(a) * 0.3 + Math.sin(a) * 0.22, 0.25 + Math.sin(a) * 0.3 - Math.cos(a) * 0.22, -5.0],
        [Math.cos(a) * 2.5 + Math.sin(a) * 0.34, 0.25 + Math.sin(a) * 2.5 - Math.cos(a) * 0.34, -5.0],
        [Math.cos(a) * 2.5 - Math.sin(a) * 0.34, 0.25 + Math.sin(a) * 2.5 + Math.cos(a) * 0.34, -5.0],
        [0.18, 0.14, 0.12], { unlit: true });
    }
    // Mail sacks slung under the pod.
    quad([-0.85, -1.55, 1.6], [0.85, -1.55, 1.6], [0.85, -1.55, -1.4], [-0.85, -1.55, -1.4], [0.66, 0.50, 0.30]);
    quad([-0.85, -1.0, 1.6], [0.85, -1.0, 1.6], [0.85, -1.55, 1.6], [-0.85, -1.55, 1.6], [0.60, 0.45, 0.27]);
    if (gearDown) {
      for (const side of [-1, 1]) {
        quad([side * 1.5, -1.2, 1.9], [side * 1.85, -1.2, 1.9], [side * 1.85, -2.9, 1.9], [side * 1.5, -2.9, 1.9], [0.3, 0.3, 0.32]);
        const wheel = [];
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          wheel.push(P(side * 1.68, -3.25 + Math.sin(a) * 0.62, 1.9 + Math.cos(a) * 0.62));
        }
        this.poly(wheel, [0.10, 0.10, 0.11], { unlit: true });
      }
      quad([-0.16, -1.0, 4.3], [0.16, -1.0, 4.3], [0.16, -2.7, 4.3], [-0.16, -2.7, 4.3], [0.3, 0.3, 0.32]);
      const nose = [];
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        nose.push(P(0, -3.05 + Math.sin(a) * 0.5, 4.3 + Math.cos(a) * 0.5));
      }
      this.poly(nose, [0.10, 0.10, 0.11], { unlit: true });
    }
    // Navigation lights.
    if (this.pal.lamps > 0.2) {
      const l = P(-span, wingY, 0.9), r = P(span, wingY, 0.9), t = P(0, 1.2, -8.0);
      this.glow(l[0], l[1], l[2], 0.5, [1, 0.2, 0.15], 0.55);
      this.glow(r[0], r[1], r[2], 0.5, [0.25, 1, 0.4], 0.55);
      this.glow(t[0], t[1], t[2], 0.45, [1, 1, 0.95], 0.5 * (0.5 + 0.5 * Math.sin(this.s.time * 4)));
    }
  }

  drawSearchlight(s) {
    const { ctx } = this;
    const p = s.plane;
    const f = forwardOf(p);
    const groundY = terrainHeight(p.x + f[0] * 260, p.z + f[2] * 260);
    const hit = [p.x + f[0] * 260, Math.max(groundY, p.y - 190), p.z + f[2] * 260];
    const src = this.project([p.x, p.y - 1, p.z]);
    const dst = this.project(hit);
    if (src.z < 0 || dst.z < 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createLinearGradient(src.x, src.y, dst.x, dst.y);
    grad.addColorStop(0, 'rgba(255,240,200,0.30)');
    grad.addColorStop(1, 'rgba(255,240,200,0.02)');
    ctx.fillStyle = grad;
    const spread = clamp(9000 / dst.z, 26, 150);
    ctx.beginPath();
    ctx.moveTo(src.x, src.y);
    ctx.lineTo(dst.x - spread, dst.y + spread * 0.4);
    ctx.lineTo(dst.x + spread, dst.y + spread * 0.4);
    ctx.closePath();
    ctx.fill();
    const pool = ctx.createRadialGradient(dst.x, dst.y, 0, dst.x, dst.y, spread);
    pool.addColorStop(0, 'rgba(255,236,190,0.32)');
    pool.addColorStop(1, 'rgba(255,236,190,0)');
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.ellipse(dst.x, dst.y, spread, spread * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function lookBasis(cam, look, roll = 0) {
  let F = [look[0] - cam[0], look[1] - cam[1], look[2] - cam[2]];
  const fl = Math.hypot(...F) || 1;
  F = F.map((v) => v / fl);
  let R = [F[2] * 0 - 1 * F[2] * -1, 0, 0]; // placeholder, computed properly below
  // R = normalize(cross(F, worldUp)) with worldUp = (0,1,0) gives (F.z*... )
  R = [-F[2], 0, F[0]];
  const rl = Math.hypot(R[0], R[2]) || 1;
  R = [R[0] / rl, 0, R[2] / rl];
  // cross(F,R) check handedness: want R to the right when looking along F.
  // Looking north (F=(0,0,-1)): R should be (1,0,0). -F.z=1 good.
  let U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
  if (roll) {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const R2 = [R[0] * cr + U[0] * sr, R[1] * cr + U[1] * sr, R[2] * cr + U[2] * sr];
    const U2 = [U[0] * cr - R[0] * sr, U[1] * cr - R[1] * sr, U[2] * cr - R[2] * sr];
    R = R2; U = U2;
  }
  return { F, R, U };
}

const playerScheme = { body: [0.98, 0.88, 0.68], accent: [0.82, 0.16, 0.08], dark: [0.08, 0.16, 0.28] };
const rivalScheme = { body: [0.85, 0.90, 0.90], accent: [0.10, 0.45, 0.52], dark: [0.08, 0.16, 0.24] };
