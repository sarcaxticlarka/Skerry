import { clamp, fbm, lerp, noise2, rng, smoothstep } from "../../engine/math.ts";
import type { StageLevel, Surface } from "./levels.ts";

/** Metres between road samples */
export const DS = 2;
/** Metres between terrain grid points */
export const CELL = 2;
/** How far from the road the island reaches */
const REACH = 86;
/** Road before the start line and after the finish */
const LEAD = 40;

export interface SurfaceProps {
  grip: number;
  /** Slip angle (rad) and slip ratio at which grip peaks: loose ground wants more slide */
  peakAngle: number;
  peakSlip: number;
  /** Grip lost when sliding far past the peak */
  falloff: number;
  /** Rolling drag, N per N of load */
  drag: number;
  bump: number;
}
export const SURFACES: Record<Surface | "grass", SurfaceProps> = {
  tarmac: { grip: 1.08, peakAngle: 0.13, peakSlip: 0.11, falloff: 0.2, drag: 0.012, bump: 0 },
  gravel: { grip: 0.8, peakAngle: 0.24, peakSlip: 0.22, falloff: 0.06, drag: 0.03, bump: 0.02 },
  sand: { grip: 0.7, peakAngle: 0.27, peakSlip: 0.28, falloff: 0.04, drag: 0.075, bump: 0.012 },
  snow: { grip: 0.46, peakAngle: 0.26, peakSlip: 0.2, falloff: 0.08, drag: 0.03, bump: 0.008 },
  grass: { grip: 0.58, peakAngle: 0.26, peakSlip: 0.26, falloff: 0.06, drag: 0.085, bump: 0.05 },
};

export interface Note {
  /** Metres along the road where the corner begins */
  at: number;
  dir: -1 | 1 | 0;
  /** 1 is a hairpin, 6 nearly flat; 0 for a jump */
  severity: number;
  /** Distance at which it ends */
  end: number;
}
export interface Rock {
  x: number;
  y: number;
  z: number;
  r: number;
  yaw: number;
}

/** Everything about a stage that both the physics and the picture need */
export class Road {
  readonly level: StageLevel;
  readonly n: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly yaw: Float32Array;
  readonly curve: Float32Array;
  readonly start = LEAD;
  readonly finish: number;
  readonly notes: Note[] = [];
  readonly rocks: Rock[] = [];
  /** Terrain grid */
  readonly gx: number;
  readonly gz: number;
  readonly nx: number;
  readonly nz: number;
  readonly height: Float32Array;
  /** Distance from the middle of the road, and how far along it, per grid point */
  readonly dist: Float32Array;
  readonly along: Float32Array;
  private readonly rockGrid = new Map<number, Rock[]>();

  constructor(level: StageLevel) {
    this.level = level;
    const curve: number[] = [], jumps: number[] = [];
    const push = (metres: number, k: number) => {
      for (let i = 0; i < Math.round(metres / DS); i++) curve.push(k);
    };
    push(LEAD, 0);
    for (const part of level.road.split(" ")) {
      const m = /^(?:S(\d+)(J?)|([LR])(\d+)\/(\d+))$/.exec(part);
      if (!m) throw new Error(`Stage ${level.id}: can't read "${part}"`);
      if (m[1]) {
        if (m[2]) jumps.push(curve.length * DS + Number(m[1]) * 0.45);
        push(Number(m[1]), 0);
      } else {
        const dir = m[3] === "L" ? 1 : -1, r = Number(m[5]), arc = (Number(m[4]) * Math.PI * r) / 180;
        const at = curve.length * DS;
        this.notes.push({ at, dir, end: at + arc, severity: clamp(Math.round((r - 22) / 7), 1, 6) });
        push(arc, dir / r);
      }
    }
    for (const at of jumps) this.notes.push({ at: at - 14, dir: 0, severity: 0, end: at + 8 });
    this.notes.sort((a, b) => a.at - b.at);
    this.finish = curve.length * DS - 10;
    push(LEAD + 30, 0);

    // Corners wind on and off over about 14 m, as a real road does
    const n = (this.n = curve.length);
    this.curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = -3; k <= 3; k++) s += curve[clamp(i + k, 0, n - 1)];
      this.curve[i] = s / 7;
    }
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    this.yaw = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      this.yaw[i] = this.yaw[i - 1] + this.curve[i] * DS;
      const mid = (this.yaw[i] + this.yaw[i - 1]) / 2;
      this.x[i] = this.x[i - 1] + Math.sin(mid) * DS;
      this.z[i] = this.z[i - 1] + Math.cos(mid) * DS;
    }

    // The road follows the land, smoothed, then jumps are built on top
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) raw[i] = this.land(this.x[i], this.z[i]);
    for (let i = 0; i < n; i++) {
      let s = 0, w = 0;
      for (let k = -14; k <= 14; k++) {
        const g = 1 - Math.abs(k) / 15;
        s += raw[clamp(i + k, 0, n - 1)] * g;
        w += g;
      }
      this.y[i] = Math.max(1.6, s / w);
    }
    for (const at of jumps) {
      for (let i = 0; i < n; i++) {
        const d = i * DS - at;
        // A long ramp up and a shorter drop
        if (d > -24 && d < 18) this.y[i] += 1.9 * (d < 0 ? ((d + 24) / 24) ** 1.6 : 1 - smoothstep(0, 18, d));
      }
    }

    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, this.x[i]);
      x1 = Math.max(x1, this.x[i]);
      z0 = Math.min(z0, this.z[i]);
      z1 = Math.max(z1, this.z[i]);
    }
    const pad = REACH + 10;
    this.gx = x0 - pad;
    this.gz = z0 - pad;
    this.nx = Math.ceil((x1 - x0 + pad * 2) / CELL) + 1;
    this.nz = Math.ceil((z1 - z0 + pad * 2) / CELL) + 1;
    const cells = this.nx * this.nz;
    this.height = new Float32Array(cells);
    this.dist = new Float32Array(cells).fill(REACH + 10);
    this.along = new Float32Array(cells);
    const roadY = new Float32Array(cells);
    const R = Math.ceil(REACH / CELL);
    // Far out only the distance matters, so a coarse pass over every fourth sample finds the neighbourhood first
    for (let i = 0; i < n - 1; i++) {
      const near = i % 4 !== 0;
      const r = near ? 14 : R;
      const cx = Math.round((this.x[i] - this.gx) / CELL), cz = Math.round((this.z[i] - this.gz) / CELL);
      const tx = this.x[i + 1] - this.x[i], tz = this.z[i + 1] - this.z[i], len2 = tx * tx + tz * tz;
      for (let a = -r; a <= r; a++) {
        for (let b = -r; b <= r; b++) {
          const ix = cx + a, iz = cz + b;
          if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) continue;
          const px = this.gx + ix * CELL - this.x[i], pz = this.gz + iz * CELL - this.z[i];
          const t = clamp((px * tx + pz * tz) / len2, 0, 1);
          const d = Math.hypot(px - tx * t, pz - tz * t), c = iz * this.nx + ix;
          if (d < this.dist[c]) {
            this.dist[c] = d;
            this.along[c] = (i + t) * DS;
            roadY[c] = lerp(this.y[i], this.y[i + 1], t);
          }
        }
      }
    }
    const half = level.width / 2;
    for (let iz = 0; iz < this.nz; iz++) {
      for (let ix = 0; ix < this.nx; ix++) {
        const c = iz * this.nx + ix, d = this.dist[c];
        const wx = this.gx + ix * CELL, wz = this.gz + iz * CELL;
        const land = this.land(wx, wz) + smoothstep(16, 48, d) * (fbm(wx * 0.03, wz * 0.03, level.seed + 5, 3) + 0.25) * level.hills * 0.9;
        let h = lerp(roadY[c], land, smoothstep(half + 1.5, half + 20, d));
        const shore = REACH - 26 + noise2(wx * 0.02, wz * 0.02, level.seed + 9) * 22;
        h -= smoothstep(shore - 24, shore + 14, d) * (16 + h);
        this.height[c] = h;
      }
    }
    this.placeRocks(rng(level.seed));
  }

  private land(x: number, z: number): number {
    const l = this.level;
    return l.hills * 0.75 + 2.2 + fbm(x * 0.0075, z * 0.0075, l.seed, 3) * l.hills;
  }

  private placeRocks(rand: () => number): void {
    const half = this.level.width / 2;
    for (let i = 10; i < this.n - 10; i++) {
      if (rand() > 0.16) continue;
      const side = rand() < 0.5 ? -1 : 1, off = half + 4.5 + rand() * rand() * 26, r = 0.55 + rand() * 1.1;
      const x = this.x[i] + Math.cos(this.yaw[i]) * off * side, z = this.z[i] - Math.sin(this.yaw[i]) * off * side;
      // The road may double back: never drop a rock on another part of it
      if (this.distAt(x, z) < half + 3.2 + r) continue;
      const y = this.heightAt(x, z);
      if (y < 0.4) continue;
      const rock = { x, y, z, r, yaw: rand() * 6.28 };
      this.rocks.push(rock);
      const key = this.rockKey(x, z), list = this.rockGrid.get(key);
      if (list) list.push(rock);
      else this.rockGrid.set(key, [rock]);
    }
  }

  private rockKey(x: number, z: number, dx = 0, dz = 0): number {
    return (Math.floor((x - this.gx) / 8) + dx) * 4096 + Math.floor((z - this.gz) / 8) + dz;
  }

  /** Calls back for every rock in the 3 x 3 buckets round a point */
  eachRock(x: number, z: number, fn: (r: Rock) => void): void {
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const list = this.rockGrid.get(this.rockKey(x, z, a, b));
        if (list) for (let i = 0; i < list.length; i++) fn(list[i]);
      }
    }
  }

  private sample(grid: Float32Array, x: number, z: number): number {
    const fx = clamp((x - this.gx) / CELL, 0, this.nx - 1.001), fz = clamp((z - this.gz) / CELL, 0, this.nz - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz, c = iz * this.nx + ix;
    // The same two triangles per cell as the drawn mesh, so wheels touch what you see
    const h10 = grid[c + 1], h01 = grid[c + this.nx];
    if (u + v <= 1) return grid[c] + (h10 - grid[c]) * u + (h01 - grid[c]) * v;
    const h11 = grid[c + this.nx + 1];
    return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  }
  heightAt(x: number, z: number): number {
    return this.sample(this.height, x, z);
  }
  distAt(x: number, z: number): number {
    return this.sample(this.dist, x, z);
  }

  surfaceAt(x: number, z: number, s: number): SurfaceProps {
    return this.distAt(x, z) > this.level.width / 2 + 0.4 ? SURFACES.grass : SURFACES[this.surfaceNameAt(s)];
  }
  surfaceNameAt(s: number): Surface {
    const f = s / this.finish;
    let name = this.level.surfaces[0][1];
    for (const [from, kind] of this.level.surfaces) if (f >= from) name = kind;
    return name;
  }

  /** Nearest road position to a point, searching only near where the car already was: corners can't be skipped */
  project(x: number, z: number, near: number): number {
    const from = clamp(Math.floor(near / DS) - 12, 0, this.n - 2), to = Math.min(this.n - 2, from + 30);
    let best = Infinity, s = near;
    for (let i = from; i <= to; i++) {
      const tx = this.x[i + 1] - this.x[i], tz = this.z[i + 1] - this.z[i];
      const px = x - this.x[i], pz = z - this.z[i];
      const t = clamp((px * tx + pz * tz) / (tx * tx + tz * tz), 0, 1);
      const d = (px - tx * t) ** 2 + (pz - tz * t) ** 2;
      if (d < best) {
        best = d;
        s = (i + t) * DS;
      }
    }
    return s;
  }

  at(s: number): { x: number; y: number; z: number; yaw: number } {
    const f = clamp(s / DS, 0, this.n - 1.001), i = Math.floor(f), t = f - i;
    return { x: lerp(this.x[i], this.x[i + 1], t), y: lerp(this.y[i], this.y[i + 1], t), z: lerp(this.z[i], this.z[i + 1], t), yaw: lerp(this.yaw[i], this.yaw[i + 1], t) };
  }
}
