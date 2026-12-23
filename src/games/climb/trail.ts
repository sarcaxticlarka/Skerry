import { clamp, fbm, lerp, noise2, rng, smoothstep } from "../../engine/math.ts";
import type { Surface } from "../rally/levels.ts";
import { CELL, DS, SURFACES, type SurfaceProps } from "../rally/road.ts";
import type { TrailLevel } from "./levels.ts";

/** How far from the trail the mountain reaches before it falls into the sea */
const REACH = 118;
const LEAD = 26;

export interface Bend {
  at: number;
  end: number;
  dir: -1 | 1;
  radius: number;
}
/** Something round and solid */
export interface Lump {
  x: number;
  y: number;
  z: number;
  r: number;
  yaw: number;
  /** Metres along the trail, and to its left */
  s: number;
  off: number;
}
export interface Mark {
  s: number;
  off: number;
}

/** A path up (or down) a mountain, and the mountain built to fit it */
export class Trail {
  readonly level: TrailLevel;
  readonly n: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly yaw: Float32Array;
  readonly curve: Float32Array;
  /** Rise per metre, at each sample */
  readonly grade: Float32Array;
  readonly start = LEAD;
  readonly finish: number;
  readonly bends: Bend[] = [];
  /** Metres along at which a fallen trunk lies across */
  readonly logs: number[] = [];
  readonly jumps: number[] = [];
  readonly cairns: number[] = [];
  readonly bottles: Mark[] = [];
  /** Lying on the trail itself: the ones to steer round */
  readonly stones: Lump[] = [];
  /** Beside it */
  readonly rocks: Lump[] = [];
  readonly gx: number;
  readonly gz: number;
  readonly nx: number;
  readonly nz: number;
  readonly height: Float32Array;
  readonly dist: Float32Array;
  readonly along: Float32Array;
  /** 1 to the left of the trail, -1 to the right */
  private readonly hand: Int8Array;
  private readonly lumps = new Map<number, Lump[]>();

  constructor(level: TrailLevel) {
    this.level = level;
    const curve: number[] = [], grade: number[] = [], rocky: [number, number][] = [], drinks: number[] = [], half = level.width / 2;
    const push = (metres: number, k: number, g: number) => {
      for (let i = 0; i < Math.round(metres / DS); i++) {
        curve.push(k);
        grade.push(g);
      }
    };
    push(LEAD, 0, 0);
    for (const part of level.trail.split(" ")) {
      const m = /^(?:S(\d+)|([LR])(\d+)\/(\d+))([+-]\d+)?([JTKBC]*)$/.exec(part);
      if (!m) throw new Error(`Trail ${level.id}: can't read "${part}"`);
      const at = curve.length * DS, g = Number(m[5] ?? 0) / 100;
      let metres = Number(m[1]);
      if (m[1]) push(metres, 0, g);
      else {
        const dir = m[2] === "L" ? 1 : -1, radius = Number(m[4]);
        metres = (Number(m[3]) * Math.PI * radius) / 180;
        this.bends.push({ at, end: at + metres, dir, radius });
        push(metres, dir / radius, g);
      }
      for (const c of m[6]) {
        if (c === "J") this.jumps.push(at + metres * 0.5);
        if (c === "T") this.logs.push(at + metres * 0.5);
        if (c === "K") rocky.push([at + 14, at + metres - 10]);
        if (c === "B") drinks.push(at + metres * 0.65);
        if (c === "C") this.cairns.push(at + metres * 0.5);
      }
    }
    this.finish = curve.length * DS - 8;
    push(LEAD + 24, 0, 0);

    const n = (this.n = curve.length), smooth = (a: number[], reach: number) => Float32Array.from(a, (_, i) => {
      let s = 0;
      for (let k = -reach; k <= reach; k++) s += a[clamp(i + k, 0, n - 1)];
      return s / (reach * 2 + 1);
    });
    this.curve = smooth(curve, 2);
    this.grade = smooth(grade, 5);
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.z = new Float32Array(n);
    this.yaw = new Float32Array(n);
    let low = 0;
    for (let i = 1; i < n; i++) {
      this.yaw[i] = this.yaw[i - 1] + this.curve[i] * DS;
      const mid = (this.yaw[i] + this.yaw[i - 1]) / 2;
      this.x[i] = this.x[i - 1] + Math.sin(mid) * DS;
      this.z[i] = this.z[i - 1] + Math.cos(mid) * DS;
      this.y[i] = this.y[i - 1] + this.grade[i] * DS;
      low = Math.min(low, this.y[i]);
    }
    for (let i = 0; i < n; i++) this.y[i] += level.base - low;
    // A kicker: a short ramp up, and then nothing under you
    for (const at of this.jumps) for (let i = 0; i < n; i++) {
      const d = i * DS - at;
      if (d > -9 && d < 6) this.y[i] += 1.15 * (d <= 0 ? ((d + 9) / 9) ** 1.5 : 1 - smoothstep(0, 6, d));
    }

    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, this.x[i]);
      x1 = Math.max(x1, this.x[i]);
      z0 = Math.min(z0, this.z[i]);
      z1 = Math.max(z1, this.z[i]);
    }
    const pad = REACH + 24;
    this.gx = x0 - pad;
    this.gz = z0 - pad;
    this.nx = Math.ceil((x1 - x0 + pad * 2) / CELL) + 1;
    this.nz = Math.ceil((z1 - z0 + pad * 2) / CELL) + 1;
    const cells = this.nx * this.nz, trailY = new Float32Array(cells);
    this.height = new Float32Array(cells);
    this.dist = new Float32Array(cells).fill(pad);
    this.along = new Float32Array(cells);
    this.hand = new Int8Array(cells);
    const R = Math.ceil(pad / CELL);
    for (let i = 0; i < n - 1; i++) {
      const r = i % 6 ? 12 : R, cx = Math.round((this.x[i] - this.gx) / CELL), cz = Math.round((this.z[i] - this.gz) / CELL);
      const tx = this.x[i + 1] - this.x[i], tz = this.z[i + 1] - this.z[i], len2 = tx * tx + tz * tz;
      for (let iz = Math.max(0, cz - r); iz <= Math.min(this.nz - 1, cz + r); iz++) for (let ix = Math.max(0, cx - r); ix <= Math.min(this.nx - 1, cx + r); ix++) {
        const px = this.gx + ix * CELL - this.x[i], pz = this.gz + iz * CELL - this.z[i], t = clamp((px * tx + pz * tz) / len2, 0, 1), d = Math.hypot(px - tx * t, pz - tz * t), c = iz * this.nx + ix;
        if (d >= this.dist[c]) continue;
        this.dist[c] = d;
        this.hand[c] = px * tz - pz * tx > 0 ? 1 : -1;
        this.along[c] = (i + t) * DS;
        trailY[c] = lerp(this.y[i], this.y[i + 1], t);
      }
    }
    this.raise(trailY, half);
    const r = rng(level.seed);
    for (const [from, to] of rocky) {
      let side = r() < 0.5 ? -1 : 1;
      for (let s = from; s <= to; s += 11 + r() * 4) {
        this.lump(this.stones, s, side * (half * (0.3 + r() * 0.35)), 0.42 + r() * 0.2, r() * 6);
        side = -side;
      }
    }
    for (const s of drinks) this.bottles.push({ s, off: (r() < 0.5 ? -1 : 1) * half * 0.45 });
    for (let s = 6; s < this.finish + 20; s += 5 + r() * 9) {
      const off = (r() < 0.5 ? -1 : 1) * (half + 1.7 + r() * r() * 22), size = 0.4 + r() * 1.1, p = this.beside(s, off);
      // More room beside a bend, where people run wide
      if (this.distAt(p.x, p.z) > half + 0.9 + size + Math.min(2, Math.abs(this.curveAt(s)) * 55) && p.y > 0.6) this.lump(this.rocks, s, off, size, r() * 6);
    }
  }

  /**
   * The mountain. Each point takes its height from all of the trail, the nearest parts most, so the slope between two
   * switchbacks runs evenly from one to the other; further out it breaks into crags and falls to the sea.
   */
  private raise(trailY: Float32Array, half: number): void {
    const { level: l, nx, nz } = this, step = 4, cw = Math.ceil(nx / step) + 1, ch = Math.ceil(nz / step) + 1, coarse = new Float32Array(cw * ch);
    for (let b = 0; b < ch; b++) for (let a = 0; a < cw; a++) {
      const x = this.gx + a * step * CELL, z = this.gz + b * step * CELL;
      let sum = 0, all = 0;
      for (let i = 0; i < this.n; i += 4) {
        const w = 1 / ((this.x[i] - x) ** 2 + (this.z[i] - z) ** 2 + 60) ** 2;
        sum += this.y[i] * w;
        all += w;
      }
      coarse[b * cw + a] = sum / all;
    }
    const lay = l.sides && [this.lay(1), this.lay(-1)];
    for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
      const c = iz * nx + ix, d = this.dist[c], x = this.gx + ix * CELL, z = this.gz + iz * CELL;
      const fa = ix / step, fb = iz / step, a = Math.floor(fa), b = Math.floor(fb), u = fa - a, v = fb - b, k = b * cw + a;
      const smooth = lerp(lerp(coarse[k], coarse[k + 1], u), lerp(coarse[k + cw], coarse[k + cw + 1], u), v);
      const crag = fbm(x * 0.028, z * 0.028, l.seed + 5, 4) * l.crags * smoothstep(half + 5, 40, d);
      if (lay) {
        // What is on this hand here: a cliff, a hillside or a wall of rock, each running into the next
        const side = lay[this.hand[c] > 0 ? 0 : 1], i = clamp(Math.round(this.along[c] / DS), 0, this.n - 1), cliff = side[i * 2], wall = side[i * 2 + 1], far = noise2(x * 0.02, z * 0.02, l.seed + 9);
        const sheer = smoothstep(half + 2.6, 34 + far * 12, d) ** 0.62, gentle = smoothstep(half + 7, REACH - 10 + far * 14, d) ** 1.15;
        const rock = wall * (15 + far * 9) * smoothstep(half + 2.2, half + 7.5, d) * (1 - smoothstep(16, 46, d));
        this.height[c] = lerp(trailY[c], smooth + crag * (1 - cliff * 0.5) + rock - lerp(gentle, sheer, cliff) * (smooth + 14), smoothstep(half + 0.7, half + lerp(8, 4, Math.max(cliff, wall)), d));
        continue;
      }
      // Beyond the trail the ground drops, on some levels right from its edge
      const ridge = l.edge < 10, fall = smoothstep(l.edge, (ridge ? 58 : REACH - 14) + noise2(x * 0.018, z * 0.018, l.seed + 9) * (ridge ? 9 : 20), d);
      const land = smooth + crag - fall ** (ridge ? 0.72 : 1.35) * (smooth + 14);
      this.height[c] = lerp(trailY[c], land, smoothstep(half + 0.9, half + (ridge ? 5 : 11), d));
    }
  }

  /** How much of a cliff and of a wall there is along one side, two numbers a sample */
  private lay(hand: 1 | -1): Float32Array {
    const { sides } = this.level, raw = new Float32Array(this.n * 2), out = new Float32Array(this.n * 2);
    for (let i = 0; i < this.n; i++) {
      let kind = sides![0][hand > 0 ? 1 : 2];
      for (const p of sides!) if ((i * DS) / this.finish >= p[0]) kind = p[hand > 0 ? 1 : 2];
      raw[i * 2] = kind === "drop" ? 1 : 0;
      raw[i * 2 + 1] = kind === "wall" ? 1 : 0;
    }
    for (let i = 0; i < this.n; i++) for (const k of [0, 1]) for (let j = -9; j <= 9; j++) out[i * 2 + k] += raw[clamp(i + j, 0, this.n - 1) * 2 + k] / 19;
    return out;
  }

  private lump(into: Lump[], s: number, off: number, r: number, yaw: number): void {
    const p = this.beside(s, off), it = { x: p.x, y: p.y, z: p.z, r, yaw, s, off }, key = this.key(p.x, p.z), list = this.lumps.get(key);
    into.push(it);
    if (list) list.push(it);
    else this.lumps.set(key, [it]);
  }
  private key(x: number, z: number, a = 0, b = 0): number {
    return (Math.floor((x - this.gx) / 8) + a) * 4096 + Math.floor((z - this.gz) / 8) + b;
  }
  eachLump(x: number, z: number, fn: (r: Lump) => void): void {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const l of this.lumps.get(this.key(x, z, a, b)) ?? []) fn(l);
  }

  private sample(grid: Float32Array, x: number, z: number): number {
    const fx = clamp((x - this.gx) / CELL, 0, this.nx - 1.001), fz = clamp((z - this.gz) / CELL, 0, this.nz - 1.001), ix = Math.floor(fx), iz = Math.floor(fz), u = fx - ix, v = fz - iz, c = iz * this.nx + ix, h10 = grid[c + 1], h01 = grid[c + this.nx];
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
  surfaceNameAt(s: number): Surface {
    let name = this.level.surfaces[0][1];
    for (const [from, kind] of this.level.surfaces) if (s / this.finish >= from) name = kind;
    return name;
  }
  surfaceAt(x: number, z: number, s: number): SurfaceProps {
    return this.distAt(x, z) > this.level.width / 2 + 0.3 ? SURFACES.grass : SURFACES[this.surfaceNameAt(s)];
  }

  /** Nearest place on the trail, looked for only near the last one, so a switchback can't be cut */
  project(x: number, z: number, near: number): number {
    const from = clamp(Math.floor(near / DS) - 8, 0, this.n - 2), to = Math.min(this.n - 2, from + 20);
    let best = Infinity, s = near;
    for (let i = from; i <= to; i++) {
      const tx = this.x[i + 1] - this.x[i], tz = this.z[i + 1] - this.z[i], px = x - this.x[i], pz = z - this.z[i], t = clamp((px * tx + pz * tz) / (tx * tx + tz * tz), 0, 1), d = (px - tx * t) ** 2 + (pz - tz * t) ** 2;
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
  curveAt(s: number): number {
    return this.curve[clamp(Math.round(s / DS), 0, this.n - 1)];
  }
  gradeAt(s: number): number {
    return this.grade[clamp(Math.round(s / DS), 0, this.n - 1)];
  }
  beside(s: number, off: number): { x: number; y: number; z: number; yaw: number } {
    const p = this.at(s), x = p.x + Math.cos(p.yaw) * off, z = p.z - Math.sin(p.yaw) * off;
    return { x, z, y: this.heightAt(x, z), yaw: p.yaw };
  }
}
