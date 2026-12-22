import { clamp, clamp01, fbm, lerp, noise2, rng, smoothstep } from "../../engine/math.ts";
import type { Car, Ground } from "../rally/car.ts";
import { SURFACES, type Rock, type SurfaceProps } from "../rally/road.ts";
import type { Surface } from "../rally/levels.ts";

/**
 * The whole island as data: heights, roads, everything solid. The physics and the picture both read this, so what you
 * see is what you hit. x runs east, z south, the sea is at 0. Built once, the same every time.
 */
export const CELL = 3;
const GX = -480, GZ = -372, NX = 321, NZ = 249;
export const GRID = { x: GX, z: GZ, nx: NX, nz: NZ };

export interface RoadDef {
  id: string;
  surface: Surface;
  width: number;
  loop?: boolean;
  /** Steepest it may climb */
  slope: number;
  pts: [number, number][];
}
/** Earlier roads set the height where a later one meets them */
const ROADS: RoadDef[] = [
  { id: "coast", surface: "tarmac", width: 8.4, loop: true, slope: 0.09, pts: [[238, 70], [215, 140], [130, 190], [30, 215], [-80, 205], [-180, 185], [-280, 130], [-335, 40], [-325, -70], [-260, -180], [-150, -240], [-20, -250], [110, -245], [220, -205], [285, -120], [282, -10]] },
  { id: "village", surface: "tarmac", width: 7, slope: 0.1, pts: [[215, 140], [190, 95], [150, 62], [100, 42], [62, 62], [42, 120], [30, 215]] },
  { id: "harbour", surface: "tarmac", width: 9, slope: 0.1, pts: [[215, 140], [255, 152], [304, 150]] },
  { id: "hill", surface: "gravel", width: 6.6, slope: 0.17, pts: [[62, 62], [14, 34], [-40, 44], [-100, 78], [-150, 48], [-126, 2], [-72, -18], [-56, -64], [-108, -92], [-160, -62], [-206, -84], [-222, -124], [-196, -146]] },
  { id: "north", surface: "gravel", width: 6.6, slope: 0.15, pts: [[-56, -64], [-14, -108], [2, -170], [-20, -250]] },
  { id: "strip", surface: "tarmac", width: 22, slope: 0.01, pts: [[40, -128], [100, -128], [170, -128], [230, -128]] },
  { id: "strip-east", surface: "tarmac", width: 7, slope: 0.09, pts: [[230, -128], [258, -128], [285, -120]] },
  { id: "strip-west", surface: "gravel", width: 6.6, slope: 0.15, pts: [[40, -128], [12, -122], [-14, -108]] },
  { id: "beach", surface: "sand", width: 7, slope: 0.12, pts: [[-180, 185], [-206, 222], [-170, 250], [-120, 252], [-84, 236], [-80, 205]] },
];
export const SURFACE_COLOR: Record<Surface, number> = { tarmac: 0x555c60, gravel: 0xc3a473, sand: 0xe3c98f, snow: 0xf3f7fa };

export interface RoadLine extends RoadDef {
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  length: number;
}
export const STEP = 3;

/** Something solid: a box, or a round post when `r` is set. Cars, people and the camera all stop at it */
export interface Solid {
  x: number;
  z: number;
  /** Half sizes across and along, and which way it faces */
  hx: number;
  hz: number;
  yaw: number;
  r: number;
  top: number;
}
export interface Ramp { x: number; z: number; yaw: number; w: number; l: number; h: number }
export interface House { x: number; y: number; z: number; yaw: number; s: number; wall: number; roof: number }
export interface Tree { x: number; y: number; z: number; yaw: number; s: number; kind: "pine" | "gorse" | "rock" }
export interface Place { id: string; name: string; x: number; z: number; yaw: number }

/** The harbour is cut square into the land; its quay stands at QUAY */
export const QUAY = { x: 316, z0: 96, z1: 206, y: 2.6 };

/** Named places. Jobs, markers and the map all go by these */
export const PLACES: Record<string, Place> = Object.fromEntries(([
  ["ferry", "Ferry steps", 300, 128, -1.57], ["fish", "Fish market", 296, 172, 3.14], ["post", "Post office", 176, 77, -0.9], ["school", "School", 118, 50, -1.1], ["church", "Church", 74, 50, 0.9], ["pub", "The Slack Tide", 45, 104, 0.2],
  ["farm", "Gull Farm", -98, 74, -1.3], ["light", "Summit light", -201, -140, 0.9], ["beach", "Long Sand", -146, 252, 1.57], ["camp", "Beach huts", -86, 232, 0.2], ["point", "West Point", -334, -10, 0], ["cove", "Kelp Cove", -245, -198, 0.7],
  ["north", "North Stores", -60, -249, 1.57], ["strip", "Old airstrip", 60, -128, 1.57], ["tower", "Old tower", 100, -246, 1.7], ["quarry", "Quarry", -150, 42, -2.6], ["hotel", "Hotel Halyard", 60, 211, 1.57], ["dock", "Crane dock", 296, 192, 3.14],
] as [string, string, number, number, number][]).map(([id, name, x, z, yaw]) => [id, { id, name, x, z, yaw }]));

function shoreAt(x: number, z: number): number {
  const a = Math.atan2(z * 1.28, x), n = noise2(Math.cos(a) * 2.6 + 9, Math.sin(a) * 2.6 + 9, 21) * 0.06 + noise2(Math.cos(a) * 7, Math.sin(a) * 7, 22) * 0.025;
  return Math.hypot(x / 420, z / 318) + n;
}
const hump = (x: number, z: number, cx: number, cz: number, w: number, d: number, h: number) => h * Math.exp(-((x - cx) ** 2) / (w * w) - ((z - cz) ** 2) / (d * d));

/** The land before any road was cut into it */
function wild(x: number, z: number): number {
  let h = 5 + fbm(x * 0.011, z * 0.011, 31, 4) * 7;
  h += hump(x, z, -205, -140, 90, 78, 74) + hump(x, z, -120, -60, 92, 72, 30) + hump(x, z, 20, -175, 95, 45, 20) + hump(x, z, 190, -10, 60, 55, 16) + hump(x, z, -270, 60, 60, 80, 13);
  h += Math.abs(fbm(x * 0.021, z * 0.021, 47, 3)) * 9 * smoothstep(14, 50, h);
  // Low and flat at the harbour, the beach and the airstrip
  h = lerp(h, 3.2, smoothstep(95, 45, Math.hypot(x - 300, z - 150)));
  h = lerp(h, 2.2, smoothstep(75, 30, Math.hypot((x + 145) * 0.6, z - 256)));
  h = lerp(h, 9, smoothstep(62, 24, Math.hypot(Math.max(0, Math.abs(x - 135) - 85), z + 128)));
  const s = shoreAt(x, z);
  // Cliffs in the north and west, sand in the south
  const steep = clamp01(0.5 - z / 420);
  return lerp(h, -9, smoothstep(lerp(0.9, 0.955, steep), lerp(1.08, 1.0, steep), s));
}

function line(def: RoadDef): RoadLine {
  const { pts, loop } = def, fine: [number, number][] = [], n = pts.length, at = (i: number) => (loop ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)]);
  for (let i = 0; i < (loop ? n : n - 1); i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let q = 0; q < 24; q++) {
      const t = q / 24, f = (k: 0 | 1) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t ** 3);
      fine.push([f(0), f(1)]);
    }
  }
  fine.push(loop ? fine[0] : pts[n - 1]);
  const run = [0];
  for (let i = 1; i < fine.length; i++) run.push(run[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  const length = run[run.length - 1], m = Math.round(length / STEP) + 1, x = new Float32Array(m), z = new Float32Array(m), y = new Float32Array(m), yaw = new Float32Array(m);
  for (let i = 0, j = 0; i < m; i++) {
    const s = (i / (m - 1)) * length;
    while (j < run.length - 2 && run[j + 1] < s) j++;
    const t = clamp01((s - run[j]) / Math.max(1e-6, run[j + 1] - run[j]));
    x[i] = lerp(fine[j][0], fine[j + 1][0], t);
    z[i] = lerp(fine[j][1], fine[j + 1][1], t);
  }
  for (let i = 0; i < m; i++) {
    const a = loop ? (i + m - 2) % (m - 1) : Math.max(0, i - 1), b = loop ? (i + 1) % (m - 1) : Math.min(m - 1, i + 1);
    yaw[i] = Math.atan2(x[b] - x[a], z[b] - z[a]);
  }
  return { ...def, n: m, x, y, z, yaw, length };
}

const BUCKET = 18;

export class Island implements Ground {
  readonly roads: RoadLine[] = [];
  /** Per grid point: height, metres outside the nearest road's edge (less than 0 is on it), and which road */
  readonly h = new Float32Array(NX * NZ);
  readonly edge = new Float32Array(NX * NZ).fill(99);
  readonly which = new Uint8Array(NX * NZ);
  readonly solids: Solid[] = [];
  readonly houses: House[] = [];
  readonly trees: Tree[] = [];
  readonly ramps: Ramp[] = [];
  /** Lowers grip when it rains */
  wet = 0;
  private readonly buckets = new Map<number, Solid[]>();
  private readonly surf: SurfaceProps[] = [];
  private readonly grass = { ...SURFACES.grass, bump: 0.035 };
  private readonly none: Solid[] = [];

  constructor() {
    for (const d of ROADS) this.lay(line(d));
    this.carve();
    this.build();
    this.plant();
    this.rain(0);
  }

  /** Wet roads are slipperier; mud hardly minds */
  rain(wet: number): void {
    this.wet = wet;
    this.roads.forEach((r, i) => {
      const s = SURFACES[r.surface];
      this.surf[i] = { ...s, grip: s.grip * (1 - wet * (r.surface === "tarmac" ? 0.22 : 0.08)), bump: s.bump };
    });
  }

  /** Gives a road its heights: the land's, smoothed until a car could climb it, meeting the roads already there */
  private lay(r: RoadLine): void {
    const m = r.n, h = Array.from({ length: m }, (_, i) => Math.max(2.7, wild(r.x[i], r.z[i])));
    const at = (i: number) => (r.loop ? h[(i + (m - 1) * 2) % (m - 1)] : h[clamp(i, 0, m - 1)]);
    for (let pass = 0; pass < 14; pass++) {
      const was = h.slice();
      for (let i = 0; i < m; i++) h[i] = (at(i - 2) + at(i - 1) * 2 + was[i] * 2 + at(i + 1) * 2 + at(i + 2)) / 8;
    }
    if (r.loop) h[m - 1] = h[0];
    const ends = [0, m - 1].map((i) => (r.loop ? null : this.meet(r.x[i], r.z[i])));
    if (ends[0] !== null) h[0] = ends[0];
    if (ends[1] !== null) h[m - 1] = ends[1];
    // Slopes limited from both ends in turn, so neither has to give way
    const max = r.slope * STEP;
    for (let pass = 0; pass < 60; pass++) {
      for (let i = 1; i < m; i++) h[i] = i === m - 1 && ends[1] !== null ? h[i] : clamp(h[i], h[i - 1] - max, h[i - 1] + max);
      for (let i = m - 2; i >= 0; i--) h[i] = i === 0 && ends[0] !== null ? h[i] : clamp(h[i], h[i + 1] - max, h[i + 1] + max);
      if (r.loop) h[0] = h[m - 1] = (h[0] + h[m - 1]) / 2;
    }
    for (let pass = 0; pass < 6; pass++) {
      const was = h.slice();
      for (let i = r.loop ? 0 : 1; i < (r.loop ? m : m - 1); i++) h[i] = (at(i - 1) + was[i] * 2 + at(i + 1)) / 4;
      if (r.loop) h[m - 1] = h[0];
    }
    r.y.set(h);
    this.roads.push(r);
  }

  /** Height of a road already built that passes here */
  private meet(x: number, z: number): number | null {
    let best = 15, y: number | null = null;
    for (const r of this.roads) for (let i = 0; i < r.n; i++) {
      const d = Math.hypot(r.x[i] - x, r.z[i] - z);
      if (d < best) {
        best = d;
        y = r.y[i];
      }
    }
    return y;
  }

  private carve(): void {
    const sum = new Float32Array(NX * NZ), part = new Float32Array(NX * NZ), reach = 34;
    this.roads.forEach((r, id) => {
      const near = new Map<number, [number, number]>();
      for (let i = 0; i < r.n - 1; i++) {
        const ax = r.x[i], az = r.z[i], dx = r.x[i + 1] - ax, dz = r.z[i + 1] - az, l2 = dx * dx + dz * dz;
        const x0 = Math.max(0, Math.floor((ax - reach - GX) / CELL)), x1 = Math.min(NX - 1, Math.ceil((ax + reach - GX) / CELL)), z0 = Math.max(0, Math.floor((az - reach - GZ) / CELL)), z1 = Math.min(NZ - 1, Math.ceil((az + reach - GZ) / CELL));
        for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
          const px = GX + ix * CELL - ax, pz = GZ + iz * CELL - az, t = clamp01((px * dx + pz * dz) / l2), d = Math.hypot(px - dx * t, pz - dz * t), k = iz * NX + ix, was = near.get(k);
          if (d < reach && (!was || d < was[0])) near.set(k, [d, lerp(r.y[i], r.y[i + 1], t)]);
        }
      }
      for (const [k, [d, y]] of near) {
        const out = d - r.width / 2, w = 1 / Math.max(0.35, out + 0.5) ** 3;
        sum[k] += y * w;
        part[k] += w;
        if (out < this.edge[k]) {
          this.edge[k] = out;
          this.which[k] = id;
        }
      }
    });
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const k = iz * NX + ix, x = GX + ix * CELL, z = GZ + iz * CELL;
      let h = wild(x, z);
      if (part[k]) {
        const y = sum[k] / part[k];
        // The bigger the cutting, the wider its banks
        h = lerp(y - 0.02, h, smoothstep(2.4, clamp(8 + Math.abs(h - y) * 1.5, 9, 31), this.edge[k]));
      }
      if (z > QUAY.z0 && z < QUAY.z1 && x > 250) h = x > QUAY.x ? -6 : lerp(h, QUAY.y, smoothstep(268, 284, x) * smoothstep(QUAY.z0, QUAY.z0 + 9, z) * smoothstep(QUAY.z1, QUAY.z1 - 9, z));
      this.h[k] = h;
    }
  }

  // ── What stands on it ─────────────────────────────────────────────────────

  private solid(s: Partial<Solid> & { x: number; z: number; top: number }): void {
    const o: Solid = { hx: 0, hz: 0, yaw: 0, r: 0, ...s };
    this.solids.push(o);
    const reach = o.r || Math.hypot(o.hx, o.hz);
    for (let bz = Math.floor((o.z - reach) / BUCKET); bz <= Math.floor((o.z + reach) / BUCKET); bz++) for (let bx = Math.floor((o.x - reach) / BUCKET); bx <= Math.floor((o.x + reach) / BUCKET); bx++) {
      const k = bx * 4096 + bz, l = this.buckets.get(k);
      if (l) l.push(o);
      else this.buckets.set(k, [o]);
    }
  }

  private house(x: number, z: number, yaw: number, s: number, wall: number, roof: number): boolean {
    if (this.edgeAt(x, z) < s * 2.1 || this.solids.some((o) => Math.hypot(o.x - x, o.z - z) < (o.r || Math.hypot(o.hx, o.hz)) + s * 3)) return false;
    const y = Math.min(...[-1, 1].flatMap((a) => [-1, 1].map((b) => this.ground(x + a * s * 2, z + b * s * 2))));
    this.houses.push({ x, y, z, yaw, s, wall, roof });
    this.solid({ x, z, yaw, hx: 1.6 * s, hz: 2.5 * s, top: y + 3.3 * s });
    return true;
  }

  private build(): void {
    const r = rng(77), walls = [0xf2f1ea, 0xf2f1ea, 0xe2b04a, 0xc9594a, 0x6f9fb0, 0xd9b98a], roofs = [0x55606a, 0x55606a, 0x8c3b30, 0x3f5560];
    const pick = (a: number[]) => a[Math.floor(r() * a.length)];
    // The big things first: they keep the houses off their ground
    this.solid({ x: 284, z: 194, hx: 9, hz: 6, top: 12 }); // Fish hall
    this.solid({ x: 283, z: 112, hx: 7, hz: 5, top: 10 }); // Ferry office
    this.solid({ x: -188, z: -160, r: 4.2, top: 110 }); // The summit light
    this.solid({ x: 104, z: -264, r: 6, top: 60 }); // The old tower
    this.solid({ x: 70, z: 34, yaw: 0.35, hx: 5, hz: 10, top: 24 }); // Church
    this.solid({ x: 135, z: -154, hx: 18, hz: 9, top: 20 }); // Hangar
    const street = this.roads[1], coast = this.roads[0], along = (l: RoadLine, from: number, to: number, gap: number, off: number, chance: number) => {
      for (let s = from; s < to; s += gap) for (const side of [-1, 1]) {
        if (r() > chance) continue;
        const i = Math.round(s / STEP), a = l.yaw[i], o = side * (l.width / 2 + off + r() * 2.5);
        this.house(l.x[i] + Math.cos(a) * o, l.z[i] - Math.sin(a) * o, a + (side > 0 ? Math.PI : 0), 1.45 + r() * 0.4, pick(walls), pick(roofs));
      }
    };
    along(street, 26, street.length - 22, 14, 6, 0.92);
    along(street, 40, 190, 17, 22, 0.6);
    along(coast, 20, 90, 17, 7, 0.7);
    along(coast, 250, 330, 17, 7, 0.6);
    for (const [x, z, a] of [[-112, 92, 0.4], [-86, 96, 1.2], [-64, -262, 0], [-40, -263, 0], [-352, -14, 1.4], [-258, -212, 0.7], [-102, 226, 1.3], [-120, 230, 1.5], [-160, 30, 0.6], [262, -20, 0.1], [70, 232, 1.5], [44, 234, 1.4], [246, 118, 0.3]]) this.house(x, z, a, 1.6, pick(walls), pick(roofs));
    for (const [x, z, yaw, w, l, h] of [[150, -133.5, 1.571, 5, 12, 2.1], [104, -122.5, -1.571, 5, 12, 2.1], [-128, 244, 1.45, 5, 11, 1.9], [-296, 58, 2.75, 5, 11, 1.8], [-88, -34, 2.7, 5, 10, 1.7]] as const) {
      this.ramps.push({ x, z, yaw, w, l, h });
      // The tall end is a wall to anyone coming the wrong way, and lower than any car going off it
      this.solid({ x: x + Math.sin(yaw) * (l / 2 - 0.2), z: z + Math.cos(yaw) * (l / 2 - 0.2), yaw, hx: w / 2, hz: 0.15, top: this.ground(x, z) + h * 0.72 });
    }
  }

  private plant(): void {
    const r = rng(5), add = (kind: Tree["kind"], x: number, z: number, s: number) => {
      const y = this.ground(x, z);
      this.trees.push({ kind, x, y, z, yaw: r() * 6.28, s });
      if (kind === "pine") this.solid({ x, z, r: 0.32 * s, top: y + 6 * s });
      else if (kind === "rock" && s > 0.7) this.solid({ x, z, r: 0.85 * s, top: y + 0.8 * s });
    };
    for (let i = 0; i < 9000 && this.trees.length < 1150; i++) {
      const x = GX + 20 + r() * 920, z = GZ + 20 + r() * 700, y = this.ground(x, z);
      if (y < 2.2 || this.edgeAt(x, z) < 3 || shoreAt(x, z) > 0.96) continue;
      if (this.solids.some((s) => !s.r && Math.hypot(s.x - x, s.z - z) < Math.hypot(s.hx, s.hz) + 3) || this.ramps.some((q) => Math.hypot(q.x - x, q.z - z) < 42) || Object.values(PLACES).some((p) => Math.hypot(p.x - x, p.z - z) < 14)) continue;
      const wood = fbm(x * 0.012, z * 0.012, 88, 3), flat = Math.abs(this.ground(x + 2, z) - y) + Math.abs(this.ground(x, z + 2) - y) < 2.2;
      if (wood > 0.08 && y < 48 && flat && r() < 0.95) add("pine", x, z, 0.8 + r() * 0.7);
      else if (r() < 0.24) add("gorse", x, z, 0.6 + r() * 0.8);
      else if (r() < 0.1) add("rock", x, z, 0.5 + r() * r() * 2.2);
    }
  }

  // ── Questions the physics asks ────────────────────────────────────────────

  private cell(x: number, z: number, of: Float32Array): number {
    const fx = clamp((x - GX) / CELL, 0, NX - 1.001), fz = clamp((z - GZ) / CELL, 0, NZ - 1.001), ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, k = iz * NX + ix;
    // The same two triangles the picture is drawn with, so nothing floats or sinks
    return tx + tz < 1 ? of[k] + (of[k + 1] - of[k]) * tx + (of[k + NX] - of[k]) * tz : of[k + NX + 1] + (of[k + NX] - of[k + NX + 1]) * (1 - tx) + (of[k + 1] - of[k + NX + 1]) * (1 - tz);
  }
  /** The land alone, without ramps */
  ground(x: number, z: number): number {
    return this.cell(x, z, this.h);
  }
  edgeAt(x: number, z: number): number {
    return this.cell(x, z, this.edge);
  }
  heightAt(x: number, z: number): number {
    let h = this.ground(x, z);
    for (const r of this.ramps) {
      const dx = x - r.x, dz = z - r.z;
      if (dx * dx + dz * dz > 180) continue;
      const s = Math.sin(r.yaw), c = Math.cos(r.yaw), along = dx * s + dz * c + r.l / 2, side = Math.abs(dx * c - dz * s);
      if (along < 0 || along > r.l || side > r.w / 2 + 0.3) continue;
      const t = along / r.l, y = r.h * t * (0.72 + 0.28 * t);
      h = Math.max(h, this.ground(r.x, r.z) + y * clamp01((r.w / 2 + 0.3 - side) / 0.3));
    }
    return h;
  }
  surfaceAt(x: number, z: number): SurfaceProps {
    if (this.edgeAt(x, z) > 0.4) return this.onQuay(x, z) ? this.surf[0] : z > 225 && this.ground(x, z) < 3 ? SURFACES.sand : this.grass;
    return this.surf[this.roadAt(x, z)];
  }
  private onQuay(x: number, z: number): boolean {
    return x > 276 && x <= QUAY.x && z > QUAY.z0 + 4 && z < QUAY.z1 - 4;
  }
  roadAt(x: number, z: number): number {
    return this.which[clamp(Math.round((z - GZ) / CELL), 0, NZ - 1) * NX + clamp(Math.round((x - GX) / CELL), 0, NX - 1)];
  }
  project(): number {
    return 0;
  }
  eachRock(_x: number, _z: number, _fn: (r: Rock) => void): void {}

  near(x: number, z: number): Solid[] {
    return this.buckets.get(Math.floor(x / BUCKET) * 4096 + Math.floor(z / BUCKET)) ?? this.none;
  }

  /** If a circle overlaps something solid that is taller than `y`: how deep, and which way is out */
  hit(x: number, z: number, radius: number, y: number): { nx: number; nz: number; deep: number } | null {
    let best: { nx: number; nz: number; deep: number } | null = null;
    for (const s of this.near(x, z)) {
      if (y > s.top) continue;
      const dx = x - s.x, dz = z - s.z;
      let nx: number, nz: number, deep: number;
      if (s.r) {
        const d = Math.hypot(dx, dz) || 1e-6;
        deep = s.r + radius - d;
        nx = dx / d;
        nz = dz / d;
      } else {
        const sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), lx = dx * cs - dz * sn, lz = dx * sn + dz * cs, ox = lx - clamp(lx, -s.hx, s.hx), oz = lz - clamp(lz, -s.hz, s.hz);
        let ax: number, az: number;
        if (ox || oz) {
          const d = Math.hypot(ox, oz);
          deep = radius - d;
          ax = ox / d;
          az = oz / d;
        } else {
          const px = s.hx - Math.abs(lx), pz = s.hz - Math.abs(lz);
          deep = Math.min(px, pz) + radius;
          ax = px < pz ? Math.sign(lx) : 0;
          az = px < pz ? 0 : Math.sign(lz);
        }
        nx = ax * cs + az * sn;
        nz = -ax * sn + az * cs;
      }
      if (deep > 0 && (!best || deep > best.deep)) best = { nx, nz, deep };
    }
    return best;
  }

  collide(car: Car): void {
    for (let k = -1; k <= 1; k++) {
      const h = this.hit(car.x + car.m[6] * k * 1.1, car.z + car.m[8] * k * 1.1, 0.84, car.y - 0.2);
      if (h) car.bump(h.nx, h.nz, h.deep, k * 1.1, 0.25);
    }
  }

  /** Nearest point on a road, for putting a lost car back */
  nearestRoad(x: number, z: number): { x: number; z: number; yaw: number } {
    let best = Infinity, at = { x: 0, z: 0, yaw: 0 };
    for (const r of this.roads) for (let i = 0; i < r.n; i++) {
      const d = (r.x[i] - x) ** 2 + (r.z[i] - z) ** 2;
      if (d < best) {
        best = d;
        at = { x: r.x[i], z: r.z[i], yaw: r.yaw[i] };
      }
    }
    return at;
  }

  // ── Finding the way ───────────────────────────────────────────────────────

  private nodes: { x: number; z: number; to: [number, number][] }[] | null = null;
  private graph(): { x: number; z: number; to: [number, number][] }[] {
    if (this.nodes) return this.nodes;
    const all: { x: number; z: number; to: [number, number][] }[] = [], starts: number[] = [];
    for (const r of this.roads) {
      const first = all.length, count = r.loop ? r.n - 1 : r.n;
      starts.push(first);
      for (let i = 0; i < count; i++) {
        all.push({ x: r.x[i], z: r.z[i], to: [] });
        if (i) this.join(all, first + i, first + i - 1);
      }
      if (r.loop) this.join(all, first, first + count - 1);
      // Where this road's ends meet the others
      if (!r.loop) for (const e of [first, first + count - 1]) {
        let best = 16, k = -1;
        for (let i = 0; i < first; i++) {
          const d = Math.hypot(all[i].x - all[e].x, all[i].z - all[e].z);
          if (d < best) [best, k] = [d, i];
        }
        if (k >= 0) this.join(all, e, k);
      }
    }
    return (this.nodes = all);
  }
  private join(all: { x: number; z: number; to: [number, number][] }[], a: number, b: number): void {
    const d = Math.hypot(all[a].x - all[b].x, all[a].z - all[b].z);
    all[a].to.push([b, d]);
    all[b].to.push([a, d]);
  }

  /** The shortest way by road, as points a few metres apart */
  route(x: number, z: number, tx: number, tz: number): [number, number][] {
    const all = this.graph(), n = all.length, near = (px: number, pz: number) => all.reduce((b, o, i) => ((o.x - px) ** 2 + (o.z - pz) ** 2 < (all[b].x - px) ** 2 + (all[b].z - pz) ** 2 ? i : b), 0);
    const from = near(tx, tz), goal = near(x, z), dist = new Float64Array(n).fill(Infinity), next = new Int32Array(n).fill(-1), open = new Set([from]);
    dist[from] = 0;
    while (open.size) {
      let k = -1;
      for (const o of open) if (k < 0 || dist[o] < dist[k]) k = o;
      if (k === goal) break;
      open.delete(k);
      for (const [j, d] of all[k].to) if (dist[k] + d < dist[j]) {
        dist[j] = dist[k] + d;
        next[j] = k;
        open.add(j);
      }
    }
    const out: [number, number][] = [];
    for (let k = goal; k >= 0; k = next[k]) out.push([all[k].x, all[k].z]);
    out.push([tx, tz]);
    return out;
  }
}
