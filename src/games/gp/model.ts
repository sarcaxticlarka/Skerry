import * as THREE from "three";
import { Kit, lacquer } from "../../engine/kit.ts";
import { TYRES, type TyreId } from "./car.ts";
import type { Livery } from "./race.ts";

export const PATTERNS: Record<string, { name: string; cost: number }> = {
  plain: { name: "Plain", cost: 0 }, band: { name: "Bands", cost: 0 }, stripe: { name: "Racing stripe", cost: 250 },
  halves: { name: "Halves", cost: 350 }, check: { name: "Chequer", cost: 500 }, cross: { name: "Cross", cost: 500 },
};

const DARK = 0x1a2125, CARBON = 0x2a3338;
/** Which of the two colours a point of the body gets */
function painted(l: Livery): (x: number, y: number, z: number) => number {
  const { body, trim } = l;
  switch (l.pattern) {
    case "band": return (_, y, z) => (z > 1.75 || (z < -0.35 && y > 0.62) || (z < -0.8 && y < 0.45) ? trim : body);
    case "stripe": return (x, y) => (Math.abs(x) < 0.11 && y > 0.3 ? trim : y < 0.2 ? trim : body);
    case "halves": return (x) => (x > 0 ? body : trim);
    case "check": return (x, y, z) => ((Math.floor(z / 0.36) + (x > 0 ? 1 : 0) + (y > 0.45 ? 1 : 0)) & 1 ? trim : body);
    case "cross": return (x, y, z) => ((z > 0.95 && z < 1.35) || (Math.abs(x) < 0.09 && y > 0.3) || (z < -0.7 && z > -1.05) ? trim : body);
    default: return () => body;
  }
}

/** Sections of a body from front to back, joined by flat panels: z, middle x, half width, bottom, top */
type Section = [number, number, number, number, number];
function loft(k: Kit, sections: Section[], tone: (x: number, y: number, z: number) => number, step = 0.13): void {
  const ring = ([z, x, w, b, t]: Section): [number, number, number][] => {
    const c = Math.min(w * 0.55, (t - b) * 0.36);
    return [[x + w, b + c, z], [x + w, t - c, z], [x + w - c, t, z], [x - w + c, t, z], [x - w, t - c, z], [x - w, b + c, z], [x - w + c, b, z], [x + w - c, b, z]];
  };
  const fine: Section[] = [];
  sections.forEach((a, i) => {
    const b = sections[i + 1];
    if (!b) return void fine.push(a);
    const n = Math.max(1, Math.round(Math.abs(b[0] - a[0]) / step));
    const before = sections[i - 1] ?? a, after = sections[i + 2] ?? b;
    // Through every section in one sweep rather than in straight runs, without ever bulging past the sections either side
    for (let q = 0; q < n; q++) {
      const t = q / n;
      fine.push(a.map((v, j) => {
        if (!j) return v + (b[0] - v) * t;
        const d = b[j] - v, m0 = (v - before[j]) * d > 0 ? (b[j] - before[j]) / 2 : 0, m1 = (after[j] - b[j]) * d > 0 ? (after[j] - v) / 2 : 0, s = (m: number) => (Math.abs(m) > Math.abs(d) * 2 ? Math.sign(m) * Math.abs(d) * 2 : m);
        return v + d * (3 * t * t - 2 * t ** 3) + s(m0) * (t ** 3 - 2 * t * t + t) + s(m1) * (t ** 3 - t * t);
      }) as Section);
    }
  });
  const byTone = new Map<number, number[]>();
  const quad = (a: number[], b: number[], c: number[], d: number[]) => {
    const t = tone((a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4, (a[2] + c[2]) / 2);
    let list = byTone.get(t);
    if (!list) byTone.set(t, (list = []));
    list.push(...a, ...c, ...b, ...b, ...c, ...d); // Wound to face outwards, or the shadows treat the outside as the inside
  };
  const rings = fine.map(ring);
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < 8; j++) quad(rings[i][j], rings[i][(j + 1) % 8], rings[i + 1][j], rings[i + 1][(j + 1) % 8]);
  for (const [r, flip] of [[rings[0], true], [rings[rings.length - 1], false]] as const) for (let j = 1; j < 7; j++) {
    const t = tone(r[0][0], r[1][1], r[0][2]), l = byTone.get(t) ?? [];
    byTone.set(t, l);
    l.push(...r[0], ...(flip ? r[j] : r[j + 1]), ...(flip ? r[j + 1] : r[j]));
  }
  for (const [t, v] of byTone) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
    k.add(g, t);
  }
}

export interface RacerModel {
  root: THREE.Group;
  body: THREE.Group;
  /** Breaks off when it is broken enough */
  nose: THREE.Mesh;
  flap: THREE.Mesh;
  glow: THREE.MeshBasicMaterial;
  /** Set its `envMap` to have it mirror the sky */
  paint: THREE.MeshPhongMaterial | THREE.MeshBasicMaterial;
}

const gloss = (): THREE.MeshPhongMaterial => lacquer({ side: THREE.DoubleSide });

/** The open-wheel car, about 1,900 triangles in three draw calls; its wheels are drawn together with everyone else's */
export function racer(l: Livery, ghost = false): RacerModel {
  const mat = ghost ? new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false }) : gloss();
  const tone = painted(l), k = new Kit();
  loft(k, [[2.72, 0, 0.07, 0.17, 0.27], [2.15, 0, 0.15, 0.17, 0.42], [1.3, 0, 0.24, 0.15, 0.58], [0.7, 0, 0.33, 0.12, 0.67], [-0.28, 0, 0.35, 0.12, 0.66]], tone);
  loft(k, [[-0.28, 0, 0.35, 0.12, 0.7], [-0.4, 0, 0.21, 0.12, 1.02], [-0.75, 0, 0.19, 0.13, 0.98], [-1.4, 0, 0.13, 0.15, 0.72], [-2.05, 0, 0.07, 0.2, 0.46]], tone);
  for (const s of [1, -1]) loft(k, [[0.5, 0.52 * s, 0.17, 0.2, 0.52], [0.25, 0.54 * s, 0.24, 0.1, 0.56], [-0.6, 0.5 * s, 0.23, 0.1, 0.5], [-1.25, 0.36 * s, 0.17, 0.1, 0.34], [-1.75, 0.22 * s, 0.09, 0.1, 0.22]], tone);
  // Openings, floor, driver
  k.box(0.46, 0.04, 0.8, DARK, { at: [0, 0.672, 0.14] }).box(1.5, 0.045, 2.6, CARBON, { at: [0, 0.075, -0.45] }).box(0.72, 0.12, 0.36, CARBON, { at: [0, 0.16, -1.95], rot: [0.3, 0, 0] });
  k.box(0.28, 0.2, 0.02, DARK, { at: [0, 0.9, -0.37] });
  for (const s of [1, -1]) k.box(0.26, 0.24, 0.03, DARK, { at: [0.54 * s, 0.37, 0.505] }).box(0.14, 0.09, 0.05, tone(0.5 * s, 0.7, 0.4), { at: [0.5 * s, 0.76, 0.52] }).box(0.2, 0.02, 0.02, DARK, { at: [0.41 * s, 0.72, 0.52] });
  k.ball(0.165, l.trim, { at: [0, 0.82, 0.02], scale: [0.95, 1, 1.15] }, 2).box(0.24, 0.07, 0.06, DARK, { at: [0, 0.83, 0.175] });
  // Halo: a hoop over the driver's head and its strut
  k.add(new THREE.TorusGeometry(0.33, 0.032, 5, 12, Math.PI), CARBON, { at: [0, 0.97, -0.06], rot: [Math.PI / 2, 0, 0], scale: [1, 1.65, 1] }).box(0.035, 0.34, 0.05, CARBON, { at: [0, 0.82, 0.5], rot: [0.35, 0, 0] });
  // Suspension arms
  for (const s of [1, -1]) {
    for (const [z, y] of [[1.72, 0.3], [2, 0.3], [1.86, 0.46]]) k.box(0.62, 0.025, 0.05, CARBON, { at: [0.45 * s, y, z], rot: [0, (1.86 - z) * 0.9 * s, y > 0.4 ? -0.12 * s : 0.06 * s] });
    for (const [z, y] of [[-1.4, 0.32], [-1.72, 0.32], [-1.56, 0.44]]) k.box(0.68, 0.025, 0.05, CARBON, { at: [0.4 * s, y, z], rot: [0, (-1.56 - z) * 0.7 * s, 0] });
  }
  // Rear wing
  k.box(0.05, 0.5, 0.24, CARBON, { at: [0, 0.66, -2.05], rot: [-0.25, 0, 0] }).box(1.02, 0.035, 0.34, CARBON, { at: [0, 0.86, -2.14], rot: [-0.12, 0, 0] });
  for (const s of [1, -1]) k.box(0.03, 0.52, 0.56, l.trim, { at: [0.52 * s, 0.8, -2.16] });
  const main = k.mesh(mat, 50);
  const n = new Kit().box(1.86, 0.03, 0.34, CARBON, { at: [0, 0.12, 2.62], rot: [0.05, 0, 0] });
  for (const s of [1, -1]) n.box(0.66, 0.025, 0.2, l.body, { at: [0.58 * s, 0.2, 2.44], rot: [0.32, 0, 0] }).box(0.6, 0.025, 0.16, l.trim, { at: [0.62 * s, 0.27, 2.32], rot: [0.5, 0, 0] }).box(0.03, 0.24, 0.56, l.trim, { at: [0.93 * s, 0.2, 2.52] });
  const nose = n.mesh(mat), flap = new Kit().box(1, 0.03, 0.24, l.body, { at: [0, 0, -0.12] }).mesh(mat);
  flap.position.set(0, 1.04, -2.12);
  const glow = new THREE.MeshBasicMaterial({ color: 0x5a1210 }), lamp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.04), glow);
  lamp.position.set(0, 0.34, -2.12);
  const root = new THREE.Group(), body = new THREE.Group();
  body.add(main, nose, flap, lamp);
  root.add(body);
  if (ghost) for (const m of [main, nose, flap]) m.castShadow = m.receiveShadow = false;
  return { root, body, nose, flap, glow, paint: mat };
}

/** All the wheels in the race, in one draw call. The band on the side shows the tyre */
export class Wheels {
  readonly mesh: THREE.InstancedMesh;
  private readonly o = new THREE.Object3D();
  private readonly m = new THREE.Matrix4();
  private readonly spin = new THREE.Matrix4();

  constructor(tyres: TyreId[]) {
    const k = new Kit(), side: [number, number, number] = [0, 0, Math.PI / 2];
    k.tube(0.34, 0.34, 0.27, 28, 0x23292c, { rot: side }).tube(0.305, 0.34, 0.03, 28, 0x1d2225, { rot: side, at: [-0.15, 0, 0] }).tube(0.34, 0.305, 0.03, 28, 0x1d2225, { rot: side, at: [0.15, 0, 0] }).tube(0.215, 0.215, 0.345, 18, 0x4d565a, { rot: side });
    for (const x of [-0.17, 0.17]) k.add(new THREE.RingGeometry(0.255, 0.285, 20), 0xffffff, { at: [x, 0, 0], rot: [0, Math.sign(x) * (Math.PI / 2), 0] });
    for (let i = 0; i < 5; i++) k.box(0.352, 0.045, 0.36, 0x9aa2a4, { rot: [(i * Math.PI) / 5, 0, 0] });
    this.mesh = new THREE.InstancedMesh(k.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), tyres.length * 4);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    const c = new THREE.Color();
    tyres.forEach((t, i) => {
      c.set(TYRES[t].color).lerp(new THREE.Color(0xffffff), 0.12);
      for (let j = 0; j < 4; j++) this.mesh.setColorAt(i * 4 + j, c);
    });
  }

  /** The coloured ring, after a stop */
  tyre(car: number, t: TyreId): void {
    const c = new THREE.Color(TYRES[t].color).lerp(new THREE.Color(0xffffff), 0.12);
    for (let j = 0; j < 4; j++) this.mesh.setColorAt(car * 4 + j, c);
    this.mesh.instanceColor!.needsUpdate = true;
  }

  set(i: number, root: THREE.Object3D, x: number, y: number, z: number, steer: number, roll: number, rear: boolean): void {
    this.o.position.set(x, y, z);
    this.o.rotation.set(0, steer, 0);
    this.o.scale.set(rear ? 1.18 : 1, 1, 1);
    this.o.updateMatrix();
    this.m.multiplyMatrices(root.matrixWorld, this.o.matrix).multiply(this.spin.makeRotationX(roll));
    this.mesh.setMatrixAt(i, this.m);
  }
}

/** Black marks left by sliding tyres: a fixed ring of flat quads, the oldest replaced first */
export class Marks {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly n: number;
  private i = 0;
  private readonly last = new Map<number, [number, number, number, number, number, number]>();

  constructor(n = 700) {
    this.n = n;
    this.pos = new Float32Array(n * 18);
    this.col = new Float32Array(n * 24);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
  }

  lay(wheel: number, on: number, x: number, y: number, z: number, nx: number, nz: number, dark: number): void {
    const was = this.last.get(wheel);
    if (on <= 0) {
      if (was) this.last.delete(wheel);
      return;
    }
    const w = 0.15, now: [number, number, number, number, number, number] = [x + nx * w, y + 0.02, z + nz * w, x - nx * w, y + 0.02, z - nz * w];
    if (!was) return void this.last.set(wheel, now);
    const d = Math.hypot(now[0] - was[0], now[2] - was[2]);
    if (d < 0.45) return;
    this.last.set(wheel, now);
    if (d > 6) return;
    const at = this.i * 18, [a, b, c, e, f, g] = was, [p, q, r, s, t, u] = now;
    this.pos.set([a, b, c, e, f, g, p, q, r, e, f, g, s, t, u, p, q, r], at);
    for (let v = 0; v < 6; v++) this.col.set([dark, dark, dark, on * 0.5], this.i * 24 + v * 4);
    const P = this.mesh.geometry.getAttribute("position") as THREE.BufferAttribute, C = this.mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    P.addUpdateRange(at, 18);
    C.addUpdateRange(this.i * 24, 24);
    P.needsUpdate = C.needsUpdate = true;
    this.i = (this.i + 1) % this.n;
  }
}
