import { clamp, lerp, noise2, rng, TAU, wrapAngle } from "../../engine/math.ts";

/**
 * A closed circuit from a few numbers. Corners are the points of a loose polygon, rounded to a chosen radius, so a lap
 * has real straights and corners with a character of their own. The ends of each arc are then eased, as on a real road,
 * so the steering never has to jump. The same spec always makes the same circuit, on every device in a room.
 */
export interface CircuitSpec {
  seed: number;
  /** Lap length in metres, roughly */
  length: number;
  corners: number;
  /** 0 fast sweepers .. 1 hairpins */
  twist: number;
  /** Half the road's width, m */
  half: number;
  /** Height of the hills, m */
  hills: number;
  /** Walls right beside the road, as in a town */
  walls?: boolean;
}

export const STEP = 4;
/** Room between two pieces of the same circuit, centre to centre */
const APART = 46;

export interface Corner {
  from: number;
  apex: number;
  to: number;
  /** 1 left, -1 right */
  dir: number;
  radius: number;
}

export class Track {
  readonly spec: CircuitSpec;
  readonly n: number;
  readonly length: number;
  /** Real spacing of the points, close to STEP */
  readonly ds: number;
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  readonly yaw: Float64Array;
  /** Curvature, 1/m, + left */
  readonly k: Float64Array;
  /** Distance to the wall on each side */
  readonly wallL: Float64Array;
  readonly wallR: Float64Array;
  /** Climb per metre, and how fast it changes (a crest is negative) */
  readonly grade: Float64Array;
  readonly crest: Float64Array;
  /** The quick way round: offset to the left of the middle, and its curvature */
  readonly line: Float64Array;
  readonly lineK: Float64Array;
  readonly corners: Corner[];

  constructor(spec: CircuitSpec) {
    this.spec = spec;
    const pts = layOut(spec), n = (this.n = pts.length / 2);
    this.x = new Float64Array(n);
    this.z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.x[i] = pts[i * 2];
      this.z[i] = pts[i * 2 + 1];
    }
    let len = 0;
    for (let i = 0; i < n; i++) len += Math.hypot(this.x[(i + 1) % n] - this.x[i], this.z[(i + 1) % n] - this.z[i]);
    this.length = len;
    this.ds = len / n;
    this.y = Float64Array.from({ length: n }, (_, i) => this.ground(this.x[i], this.z[i]));
    this.yaw = new Float64Array(n);
    this.k = new Float64Array(n);
    this.grade = new Float64Array(n);
    this.crest = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = this.i(i - 1), b = this.i(i + 1);
      this.yaw[i] = Math.atan2(this.x[b] - this.x[a], this.z[b] - this.z[a]);
      this.grade[i] = (this.y[b] - this.y[a]) / (2 * this.ds);
      this.crest[i] = (this.y[b] - 2 * this.y[i] + this.y[a]) / this.ds ** 2;
    }
    for (let i = 0; i < n; i++) this.k[i] = wrapAngle(this.yaw[this.i(i + 1)] - this.yaw[this.i(i - 1)]) / (2 * this.ds);
    this.wallL = new Float64Array(n);
    this.wallR = new Float64Array(n);
    this.placeWalls();
    this.line = this.findLine();
    this.lineK = this.curvatureOf(this.line);
    this.corners = this.findCorners();
  }

  /** Any index, wrapped onto the lap */
  i(i: number): number {
    return ((i % this.n) + this.n) % this.n;
  }

  /** The land is one smooth surface and the road lies on it, so nearby parts of the lap always agree */
  ground(x: number, z: number): number {
    const { hills, seed } = this.spec;
    return hills ? (noise2(x / 330, z / 330, seed) * 0.75 + noise2(x / 145, z / 145, seed + 3) * 0.25) * hills : 0;
  }

  /** Values between two points */
  at(a: Float64Array, s: number): number {
    const f = s / this.ds, i = Math.floor(f);
    return lerp(a[this.i(i)], a[this.i(i + 1)], f - i);
  }

  place(s: number, lat: number): { x: number; z: number; yaw: number } {
    const f = s / this.ds, i = Math.floor(f), t = f - i, a = this.i(i), b = this.i(i + 1);
    const yaw = this.yaw[a] + wrapAngle(this.yaw[b] - this.yaw[a]) * t;
    return { x: lerp(this.x[a], this.x[b], t) + Math.cos(yaw) * lat, z: lerp(this.z[a], this.z[b], t) - Math.sin(yaw) * lat, yaw };
  }

  /** Where a point is along the lap (out[0]) and to the left of the middle (out[1]), searching from a known place */
  locate(x: number, z: number, near: number, out: Float64Array): void {
    let i = this.i(Math.round(near / this.ds)), best = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
    for (let go = 0; go < 40; go++) {
      const a = this.i(i - 1), b = this.i(i + 1);
      const da = (this.x[a] - x) ** 2 + (this.z[a] - z) ** 2, db = (this.x[b] - x) ** 2 + (this.z[b] - z) ** 2;
      if (da < best && da <= db) (best = da), (i = a);
      else if (db < best) (best = db), (i = b);
      else break;
    }
    const sn = Math.sin(this.yaw[i]), cs = Math.cos(this.yaw[i]), dx = x - this.x[i], dz = z - this.z[i];
    const along = dx * sn + dz * cs, lat = dx * cs - dz * sn;
    // Inside a bend the metres are shorter
    const s = i * this.ds + clamp(along / Math.max(0.35, 1 - lat * this.k[i]), -this.ds, this.ds);
    out[0] = ((s % this.length) + this.length) % this.length;
    out[1] = lat;
  }

  private placeWalls(): void {
    const { n, ds } = this, { half, walls } = this.spec;
    const reach = walls ? half + 1.1 : half + 13;
    const skip = Math.ceil(70 / ds);
    for (let i = 0; i < n; i++) {
      let near = Infinity;
      for (let j = skip; j < n - skip; j += 2) {
        const o = this.i(i + j);
        near = Math.min(near, (this.x[o] - this.x[i]) ** 2 + (this.z[o] - this.z[i]) ** 2);
      }
      const room = Math.min(reach, Math.sqrt(near) * 0.5 - 1.2);
      // On the inside of a bend a wall can't stand further off than the bend's own centre
      this.wallL[i] = this.k[i] > 0 ? Math.min(room, Math.max(half + 0.8, 0.72 / this.k[i])) : room;
      this.wallR[i] = this.k[i] < 0 ? Math.min(room, Math.max(half + 0.8, -0.72 / this.k[i])) : room;
    }
    for (const w of [this.wallL, this.wallR]) {
      const low = Float64Array.from(w, (_, i) => Math.min(...Array.from({ length: 9 }, (_, j) => w[this.i(i + j - 4)])));
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let j = -4; j <= 4; j++) sum += low[this.i(i + j)];
        w[i] = sum / 9;
      }
    }
  }

  /**
   * The line with the least bending that fits on the road: each point is moved to where a springy strip through its
   * neighbours would lie. Done coarse to fine, so long bends settle as quickly as short ones.
   */
  private findLine(): Float64Array {
    const { n } = this, o = new Float64Array(n), lim = this.spec.half - 1.15;
    const nx = Float64Array.from(this.yaw, Math.cos), nz = Float64Array.from(this.yaw, (a) => -Math.sin(a));
    const px = (i: number) => this.x[i] + nx[i] * o[i], pz = (i: number) => this.z[i] + nz[i] * o[i];
    for (const stride of [12, 8, 5, 3, 2, 1]) {
      const m = Math.floor(n / stride), id = Array.from({ length: m }, (_, j) => Math.round((j * n) / m));
      for (let pass = 0; pass < (stride > 1 ? 220 : 60); pass++) {
        for (let j = 0; j < m; j++) {
          const i = id[j], a = id[(j + m - 1) % m], b = id[(j + 1) % m], aa = id[(j + m - 2) % m], bb = id[(j + 2) % m];
          const tx = (4 * (px(a) + px(b)) - px(aa) - px(bb)) / 6, tz = (4 * (pz(a) + pz(b)) - pz(aa) - pz(bb)) / 6;
          const by = (tx - px(i)) * nx[i] + (tz - pz(i)) * nz[i];
          o[i] = clamp(o[i] + by * 0.9, -lim, lim);
        }
      }
      if (stride === 1) break;
      for (let j = 0; j < m; j++) {
        const a = id[j], b = id[(j + 1) % m], gap = this.i(b - a);
        for (let q = 1; q < gap; q++) o[this.i(a + q)] = lerp(o[a], o[b], q / gap);
      }
    }
    return o;
  }

  curvatureOf(off: Float64Array): Float64Array {
    const { n } = this, x = new Float64Array(n), z = new Float64Array(n), k = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = this.x[i] + Math.cos(this.yaw[i]) * off[i];
      z[i] = this.z[i] - Math.sin(this.yaw[i]) * off[i];
    }
    for (let i = 0; i < n; i++) {
      const a = this.i(i - 2), b = this.i(i + 2);
      const ux = x[i] - x[a], uz = z[i] - z[a], vx = x[b] - x[i], vz = z[b] - z[i];
      k[i] = wrapAngle(Math.atan2(vx, vz) - Math.atan2(ux, uz)) / ((Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2);
    }
    return Float64Array.from(k, (v, i) => (v * 2 + k[this.i(i - 1)] + k[this.i(i + 1)]) / 4);
  }

  private findCorners(): Corner[] {
    const out: Corner[] = [], { n, k, ds } = this;
    for (let i = 0; i < n; ) {
      if (Math.abs(k[i]) < 1 / 260) {
        i++;
        continue;
      }
      const dir = Math.sign(k[i]);
      let j = i, top = i, turn = 0;
      while (j < n && k[j] * dir > 1 / 260) {
        if (Math.abs(k[j]) > Math.abs(k[top])) top = j;
        turn += Math.abs(k[j]) * ds;
        j++;
      }
      if (turn > 0.25) out.push({ from: i * ds, apex: top * ds, to: j * ds, dir, radius: 1 / Math.abs(k[top]) });
      i = j;
    }
    return out;
  }
}

/** Points STEP apart, starting at the start line on the longest straight */
function layOut(spec: CircuitSpec): number[] {
  let fallback: number[] | null = null;
  for (let go = 0; go < 160; go++) {
    const pts = draw(spec, rng(spec.seed * 977 + go * 131), go);
    if (!pts) continue;
    fallback ??= pts;
    if (fits(pts, spec)) return pts;
  }
  return fallback ?? draw({ ...spec, corners: 5, twist: 0.1 }, rng(1), 0)!;
}

function draw(spec: CircuitSpec, r: () => number, go: number): number[] | null {
  const n = spec.corners, ring = spec.length / TAU;
  const turn = r() * TAU, squash = 0.55 + r() * 0.35, swirl = (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.9);
  const vx: number[] = [], vz: number[] = [];
  // Uneven gaps between corners: long ones become the straights
  const gaps = Array.from({ length: n }, () => 0.45 + r() * r() * 1.9), sum = gaps.reduce((a, b) => a + b);
  const long = r() * TAU, dents = 0.3 + spec.twist * 0.6;
  let a = 0, was = false;
  for (let i = 0; i < n; i++) {
    a += (gaps[i] / sum) * TAU;
    // A corner pulled in towards the middle makes a left-right; never two together, or the lap would cross itself
    const dent: boolean = !was && i > 0 && r() < dents;
    was = dent;
    const d = ring * (1 + 0.22 * Math.sin(2 * a + long)) * (dent ? 0.42 + r() * 0.22 : 0.9 + r() * 0.3);
    // The whole shape is stirred round its middle, so hairpins lean and corners don't all point outwards
    const t = a + swirl * (d / ring - 0.8), x = Math.cos(t) * d, z = Math.sin(t) * d * squash;
    vx.push(x * Math.cos(turn) - z * Math.sin(turn));
    vz.push(x * Math.sin(turn) + z * Math.cos(turn));
  }
  // Round each point, then measure and scale to the length asked for
  let raw = round(vx, vz, spec, r, 1), len = total(raw);
  const scale = spec.length / len;
  raw = round(vx.map((v) => v * scale), vz.map((v) => v * scale), spec, r, 1 + (go % 3) * 0.15);
  const even = resample(ease(resample(raw, 2), 7), STEP), m = even.length / 2;
  len = total(even);
  if (len < spec.length * 0.6 || len > spec.length * 1.6) return null;
  // Start line: on the longest straight, with room behind it for the grid
  let best = 0, bestAt = 0, run = 0;
  const bend = (i: number) => {
    const p = (j: number) => ((((i + j) % m) + m) % m) * 2, a = p(-2), b = p(0), c = p(2);
    return Math.abs(wrapAngle(Math.atan2(even[c] - even[b], even[c + 1] - even[b + 1]) - Math.atan2(even[b] - even[a], even[b + 1] - even[a + 1])));
  };
  for (let i = 0; i < m * 2; i++) {
    run = bend(i) < 0.035 ? run + 1 : 0;
    if (run > best && run < m) (best = run), (bestAt = i);
  }
  if (best * STEP < 190) return null;
  const start = Math.round(bestAt - best + Math.max(110 / STEP, best * 0.42)), out: number[] = [];
  for (let i = 0; i < m; i++) out.push(even[(((start + i) % m) + m) % m * 2], even[(((start + i) % m) + m) % m * 2 + 1]);
  return out;
}

function round(vx: number[], vz: number[], spec: CircuitSpec, r: () => number, wide: number): number[] {
  const n = vx.length, out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n, b = (i + 1) % n;
    const ax = vx[a] - vx[i], az = vz[a] - vz[i], bx = vx[b] - vx[i], bz = vz[b] - vz[i];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    const between = Math.acos(clamp((ax * bx + az * bz) / (la * lb), -1, 1)), t = Math.tan(between / 2);
    const tight = r() < spec.twist * 0.6, want = (tight ? 17 + r() * 14 : 34 + r() * 120 * (1.15 - spec.twist)) * wide;
    const cut = Math.min(want / t, Math.min(la, lb) * 0.46), rad = cut * t;
    const sx = vx[i] + (ax / la) * cut, sz = vz[i] + (az / la) * cut, ex = vx[i] + (bx / lb) * cut, ez = vz[i] + (bz / lb) * cut;
    const h = Math.hypot(cut, rad), mx = (ax / la + bx / lb) / 2, mz = (az / la + bz / lb) / 2, ml = Math.hypot(mx, mz) || 1;
    const cx = vx[i] + (mx / ml) * h, cz = vz[i] + (mz / ml) * h;
    const a0 = Math.atan2(sz - cz, sx - cx), sweep = wrapAngle(Math.atan2(ez - cz, ex - cx) - a0), steps = Math.max(2, Math.ceil((Math.abs(sweep) * rad) / 2));
    for (let q = 0; q <= steps; q++) out.push(cx + Math.cos(a0 + (sweep * q) / steps) * rad, cz + Math.sin(a0 + (sweep * q) / steps) * rad);
  }
  return out;
}

const total = (p: number[]): number => {
  let l = 0;
  for (let i = 0, n = p.length / 2; i < n; i++) l += Math.hypot(p[((i + 1) % n) * 2] - p[i * 2], p[((i + 1) % n) * 2 + 1] - p[i * 2 + 1]);
  return l;
};

function resample(p: number[], step: number): number[] {
  const n = p.length / 2, len = total(p), m = Math.round(len / step), out: number[] = [];
  let i = 0, done = 0, seg = Math.hypot(p[2] - p[0], p[3] - p[1]);
  for (let j = 0; j < m; j++) {
    const want = (j / m) * len;
    while (done + seg < want && i < n - 1) {
      done += seg;
      i++;
      const b = (i + 1) % n;
      seg = Math.hypot(p[b * 2] - p[i * 2], p[b * 2 + 1] - p[i * 2 + 1]);
    }
    const t = seg ? clamp((want - done) / seg, 0, 1) : 0, b = (i + 1) % n;
    out.push(lerp(p[i * 2], p[b * 2], t), lerp(p[i * 2 + 1], p[b * 2 + 1], t));
  }
  return out;
}

/** A moving average, twice: turns the sudden start of an arc into a gradual one */
function ease(p: number[], reach: number): number[] {
  const n = p.length / 2;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Array<number>(p.length);
    for (let i = 0; i < n; i++) {
      let x = 0, z = 0;
      for (let j = -reach; j <= reach; j++) {
        const q = (((i + j) % n) + n) % n;
        x += p[q * 2];
        z += p[q * 2 + 1];
      }
      out[i * 2] = x / (reach * 2 + 1);
      out[i * 2 + 1] = z / (reach * 2 + 1);
    }
    p = out;
  }
  return p;
}

function fits(p: number[], spec: CircuitSpec): boolean {
  const n = p.length / 2, near = Math.ceil(95 / STEP), apart = spec.walls ? 30 : APART;
  for (let i = 0; i < n; i += 2) {
    const q = (j: number) => ((i + j) % n) * 2, a = q(0), b = q(2), c = q(4);
    const bend = Math.abs(wrapAngle(Math.atan2(p[c] - p[b], p[c + 1] - p[b + 1]) - Math.atan2(p[b] - p[a], p[b + 1] - p[a + 1]))) / (STEP * 2);
    if (bend > 1 / 14.5) return false;
    for (let j = i + near; j < Math.min(n, i + n - near); j += 3) if ((p[i * 2] - p[j * 2]) ** 2 + (p[i * 2 + 1] - p[j * 2 + 1]) ** 2 < apart ** 2) return false;
  }
  return true;
}
