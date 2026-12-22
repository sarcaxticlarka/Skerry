import * as THREE from "three";
import { Kit, lacquer, paint } from "../../engine/kit.ts";
import { carModel, INK, type CarModel } from "../models.ts";
import type { Kind } from "./craft.ts";

const LIE: [number, number, number] = [0, -Math.PI / 2, 0];
const SIDE: [number, number, number] = [0, 0, Math.PI / 2];

/** Body, wheels and lights put together the same way for every car */
function assemble(k: Kit, tail: [number, number, number][], wide = 0.24): CarModel {
  const mat = lacquer(), root = new THREE.Group(), body = new THREE.Group(), brakeLights = new THREE.MeshBasicMaterial({ color: 0x7a1610 });
  body.add(k.mesh(mat));
  const lk = new Kit();
  for (const [x, y, z] of tail) lk.box(0.26, 0.14, 0.05, 0xffffff, { at: [x, y, z] });
  const lamps = new THREE.Mesh(lk.geometry(), brakeLights);
  body.add(lamps);
  root.add(body);
  const wg = new Kit().tube(0.33, 0.33, wide - 0.06, 24, 0x20282a, { rot: SIDE }).tube(0.29, 0.33, 0.03, 24, 0x1b2224, { rot: SIDE, at: [-wide / 2 + 0.015, 0, 0] }).tube(0.33, 0.29, 0.03, 24, 0x1b2224, { rot: SIDE, at: [wide / 2 - 0.015, 0, 0] })
    .tube(0.2, 0.2, wide + 0.015, 18, 0xb9c0c0, { rot: SIDE }).box(wide + 0.03, 0.3, 0.05, INK.steel).box(wide + 0.03, 0.05, 0.3, INK.steel).geometry();
  const wheels = [0, 1, 2, 3].map(() => {
    const steer = new THREE.Group(), w = new THREE.Mesh(wg, mat);
    w.castShadow = true;
    steer.add(w);
    root.add(steer);
    return steer;
  });
  return { root, body, wheels, brakeLights, paint: mat };
}

const arches = (k: Kit, c: number, x = 0.79): void => {
  for (const s of [-1, 1]) for (const z of [1.24, -1.2]) k.tube(0.45, 0.45, 0.12, 24, c, { at: [x * s, -0.12, z], rot: SIDE }).tube(0.4, 0.4, 0.14, 24, INK.black, { at: [(x + 0.01) * s, -0.12, z], rot: SIDE });
};

function mule(c: number): CarModel {
  const k = new Kit();
  k.slab([[-2.15, -0.12], [2.0, -0.12], [2.06, 0.1], [2.0, 0.42], [0.95, 0.5], [-2.15, 0.46]], 1.66, c, { rot: LIE }, 0.09);
  k.slab([[1.02, 0.46], [0.6, 1.14], [-0.42, 1.18], [-0.5, 0.46]], 1.46, INK.glass, { rot: LIE }, 0.08);
  k.slab([[0.66, 1.1], [0.56, 1.22], [-0.42, 1.24], [-0.5, 1.1]], 1.44, c, { rot: LIE }, 0.05);
  // The bed, with something always in it
  k.box(1.36, 0.06, 1.5, INK.woodDark, { at: [0, 0.48, -1.32] });
  for (const s of [-1, 1]) k.box(0.08, 0.34, 1.62, c, { at: [0.76 * s, 0.62, -1.32] }).box(0.07, 0.7, 0.09, c, { at: [0.69 * s, 0.82, -0.44] }).box(0.07, 0.72, 0.08, c, { at: [0.68 * s, 0.8, 0.78], rot: [-0.56, 0, 0] }).box(0.32, 0.2, 0.05, 0xfff3cf, { at: [0.56 * s, 0.26, 2.05] }).box(0.18, 0.13, 0.1, INK.black, { at: [0.92 * s, 0.68, 0.72] });
  k.box(1.6, 0.34, 0.08, c, { at: [0, 0.62, -2.12] }).box(1.7, 0.2, 0.14, 0xb9c0c0, { at: [0, -0.04, 2.08] }).box(1.7, 0.18, 0.12, 0xb9c0c0, { at: [0, -0.04, -2.18] }).box(0.74, 0.18, 0.05, INK.black, { at: [0, 0.25, 2.06] });
  k.box(0.62, 0.42, 0.62, INK.wood, { at: [0.3, 0.72, -1.05], rot: [0, 0.2, 0] }).tube(0.2, 0.2, 0.55, 14, INK.steel, { at: [-0.36, 0.78, -1.62] });
  arches(k, c, 0.8);
  return assemble(k, [[0.62, 0.3, -2.16], [-0.62, 0.3, -2.16]], 0.27);
}

function swift(c: number): CarModel {
  const k = new Kit();
  k.slab([[-1.95, -0.16], [1.95, -0.2], [2.12, -0.06], [1.9, 0.14], [0.95, 0.3], [-0.6, 0.36], [-1.7, 0.38], [-2.05, 0.28], [-2.05, 0]], 1.7, c, { rot: LIE }, 0.13);
  k.slab([[0.92, 0.26], [0.18, 0.68], [-0.62, 0.7], [-1.62, 0.34]], 1.28, INK.glass, { rot: LIE }, 0.1);
  k.slab([[0.24, 0.66], [0.12, 0.74], [-0.62, 0.76], [-0.78, 0.68]], 1.16, c, { rot: LIE }, 0.04);
  for (const s of [-1, 1]) k.box(0.34, 0.07, 0.24, 0xfff3cf, { at: [0.58 * s, 0.13, 1.86], rot: [0.5, 0, 0] }).box(0.05, 0.44, 0.09, c, { at: [0.6 * s, 0.5, 0.52], rot: [-1.02, 0, 0] }).box(0.16, 0.09, 0.09, c, { at: [0.88 * s, 0.4, 0.6] }).box(0.04, 0.16, 0.6, INK.black, { at: [0.85 * s, 0.1, -0.62] });
  k.box(0.26, 0.012, 3.6, INK.white, { at: [0, 0.372, -0.1] }).box(1.5, 0.05, 0.3, c, { at: [0, 0.5, -1.92], rot: [-0.16, 0, 0] }).box(0.9, 0.1, 0.05, INK.black, { at: [0, -0.06, 2.1] }).box(1.3, 0.14, 0.08, INK.black, { at: [0, -0.06, -2.05] });
  for (const s of [-1, 1]) k.box(0.05, 0.12, 0.16, INK.black, { at: [0.6 * s, 0.43, -1.9] }).tube(0.05, 0.05, 0.1, 12, 0xb9c0c0, { at: [0.4 * s, -0.1, -2.08], rot: [Math.PI / 2, 0, 0] });
  arches(k, c, 0.8);
  return assemble(k, [[0.6, 0.2, -2.09], [-0.6, 0.2, -2.09]], 0.27);
}

export const carOf = (kind: Kind, c: number): CarModel => (kind === "mule" ? mule(c) : kind === "swift" ? swift(c) : carModel(c));

export function boatModel(): THREE.Group {
  const k = new Kit(), g = new THREE.Group(), hull: THREE.Vector3[][] = [], cols = [INK.white, INK.white, INK.blue];
  // Sections from bow to stern: half width at deck, half width at the chine, deck height, chine height, keel
  for (const [z, w, c, d, h, b] of [[3.1, 0.03, 0.02, 0.82, 0.5, 0.35], [2.3, 0.52, 0.3, 0.74, 0.22, -0.12], [1.2, 0.92, 0.7, 0.66, 0.06, -0.32], [-0.4, 1.06, 0.9, 0.6, 0, -0.38], [-2.4, 1.02, 0.9, 0.58, 0, -0.36]]) hull.push([[w, d, z], [(w + c) / 2 + 0.03, (d + h) / 2 + 0.06, z], [c, h, z], [0, b, z], [-c, h, z], [-(w + c) / 2 - 0.03, (d + h) / 2 + 0.06, z], [-w, d, z]].map(([x, y, q]) => new THREE.Vector3(x, y, q)));
  for (let j = 0; j < 6; j++) {
    const v: number[] = [];
    for (let i = 0; i < hull.length - 1; i++) {
      const [a, b, c, d] = [hull[i][j], hull[i][j + 1], hull[i + 1][j], hull[i + 1][j + 1]];
      for (const p of [a, b, c, b, d, c]) v.push(p.x, p.y, p.z);
    }
    k.add(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(v, 3)), cols[Math.min(j, 5 - j)]);
  }
  k.box(1.9, 0.5, 0.06, INK.white, { at: [0, 0.34, -2.4] }).box(1.72, 0.05, 3.1, 0xc68b4f, { at: [0, 0.22, -0.9] }).slab([[2.9, 0.78], [0.7, 0.7], [0.7, 0.62], [2.9, 0.7]], 1.1, 0xc68b4f, { rot: LIE });
  for (const s of [-1, 1]) k.box(0.1, 0.12, 4.1, 0xc68b4f, { at: [0.99 * s, 0.63, -0.5] });
  k.box(1.5, 0.5, 0.5, INK.white, { at: [0, 0.6, 0.62] }).box(1.4, 0.4, 0.05, INK.glass, { at: [0, 1.02, 0.8], rot: [-0.45, 0, 0] }).box(1.3, 0.32, 0.5, INK.red, { at: [0, 0.4, -0.55] }).box(1.3, 0.42, 0.12, INK.red, { at: [0, 0.66, -0.84] });
  k.box(0.44, 0.66, 0.4, INK.black, { at: [0, 0.72, -2.55] }).box(0.16, 0.9, 0.2, INK.steel, { at: [0, 0.02, -2.58] }).add(new THREE.TorusGeometry(0.17, 0.025, 8, 18), INK.black, { at: [0.36, 0.92, 0.34], rot: [0.5, 0, 0] });
  g.add(k.mesh(lacquer({ side: THREE.DoubleSide })));
  return g;
}

export function gliderModel(): THREE.Group {
  const k = new Kit(), g = new THREE.Group(), v: number[] = [], stripe: number[] = [];
  // Two swept, slightly arched panels
  for (const s of [-1, 1]) for (let i = 0; i < 8; i++) {
    const p = (t: number, back: number): [number, number, number] => [s * t * 4.6, 1.35 + Math.sin(back * Math.PI) * 0.3 * (1 - t * 0.7) - t * t * 0.18, 1.5 - t * 2.1 - back * (2.1 - t * 1.5)];
    for (let q = 0; q < 4; q++) {
      const a = p(i / 8, q / 4), b = p((i + 1) / 8, q / 4), c = p(i / 8, (q + 1) / 4), d = p((i + 1) / 8, (q + 1) / 4);
      (i === 3 || i === 4 ? stripe : v).push(...a, ...(s > 0 ? [...b, ...c, ...b, ...d, ...c].flat() : [...c, ...b, ...b, ...c, ...d].flat()));
    }
  }
  k.add(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(v, 3)), INK.white).add(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(stripe, 3)), INK.red);
  k.box(0.05, 0.05, 2.9, INK.black, { at: [0, 1.34, 0.05] }).box(0.04, 1.5, 0.04, INK.black, { at: [0.42, 0.62, 0.4], rot: [0.12, 0, 0.55] }).box(0.04, 1.5, 0.04, INK.black, { at: [-0.42, 0.62, 0.4], rot: [0.12, 0, -0.55] }).box(1.62, 0.045, 0.045, INK.black, { at: [0, -0.02, 0.32] });
  g.add(k.mesh(lacquer({ side: THREE.DoubleSide }), 60));
  return g;
}

/** Whoever you are: oilskin, boots and a sou'wester. Limbs hang from their joints */
export class Figure {
  readonly root = new THREE.Group();
  readonly torso = new THREE.Group();
  readonly arms: THREE.Group[] = [];
  readonly legs: THREE.Group[] = [];

  constructor(coat = INK.yellow) {
    const mat = paint(), hang = (k: Kit, x: number, y: number, into: THREE.Group): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, y, 0);
      g.add(k.mesh(mat));
      into.add(g);
      return g;
    };
    const k = new Kit().tube(0.27, 0.19, 0.78, 14, coat, { at: [0, 0.36, 0], scale: [1, 1, 0.78] }).tube(0.29, 0.27, 0.12, 14, coat, { at: [0, -0.06, 0], scale: [1, 1, 0.8] }).ball(0.15, 0xd9a07a, { at: [0, 0.91, 0.01] }, 3)
      .add(new THREE.SphereGeometry(0.17, 16, 8, 0, 6.3, 0, 1.6), coat, { at: [0, 0.94, 0] }).tube(0.29, 0.17, 0.05, 18, coat, { at: [0, 0.94, -0.03], rot: [-0.18, 0, 0] }).box(0.05, 0.5, 0.02, INK.black, { at: [0, 0.4, 0.17], rot: [-0.09, 0, 0] });
    this.torso.position.y = 0.82;
    this.torso.add(k.mesh(mat));
    this.root.add(this.torso);
    for (const s of [1, -1]) {
      this.arms.push(hang(new Kit().tube(0.06, 0.08, 0.5, 10, coat, { at: [0, -0.24, 0] }).ball(0.065, 0xd9a07a, { at: [0, -0.52, 0] }, 2), 0.25 * s, 0.68, this.torso));
      this.legs.push(hang(new Kit().tube(0.085, 0.105, 0.5, 10, 0x2e4650, { at: [0, -0.26, 0] }).tube(0.1, 0.1, 0.34, 10, INK.black, { at: [0, -0.62, 0] }).box(0.17, 0.12, 0.3, INK.black, { at: [0, -0.76, 0.05] }), 0.11 * s, 0.84, this.root));
    }
  }

  pose(stride: number, pace: number, air: boolean, swim: boolean, t: number): void {
    const w = Math.sin(stride) * Math.min(1, pace / 4.5) * 0.95, bob = Math.abs(Math.cos(stride)) * Math.min(1, pace / 6) * 0.07, idle = Math.sin(t * 1.9) * 0.02;
    this.torso.position.y = 0.82 + (air ? 0.02 : bob) + idle * 0.4;
    this.torso.rotation.set(swim ? 1.1 : Math.min(0.2, pace * 0.028), Math.sin(stride) * 0.09 * Math.min(1, pace / 5), 0);
    for (const [i, s] of [1, -1].entries()) {
      this.legs[i].rotation.x = swim ? 0.9 + Math.sin(t * 7 + i * 3.14) * 0.4 : air ? (i ? 0.7 : -0.6) : w * s;
      this.arms[i].rotation.x = swim ? -1.6 + Math.sin(t * 4 + i * 3.14) * 0.9 : air ? -1.1 + i * 0.5 : -w * s * 0.85 + idle;
      this.arms[i].rotation.z = (air ? 0.9 : 0.1 + idle) * s;
    }
  }
  /** Hands on the wheel, or on the bar */
  sit(prone: boolean): void {
    this.torso.rotation.set(prone ? 1.5 : -0.12, 0, 0);
    for (const i of [0, 1]) {
      this.legs[i].rotation.x = prone ? 1.5 : -1.45;
      this.arms[i].rotation.set(prone ? -2.2 : -1.15, 0, 0);
    }
  }
}

/** Seen from further off, so each is only a few hundred triangles; the coat colour comes from the instance */
export function folkParts(): { body: THREE.BufferGeometry; leg: THREE.BufferGeometry } {
  return {
    body: new Kit().tube(0.26, 0.19, 0.8, 10, 0xffffff, { at: [0, 1.18, 0], scale: [1, 1, 0.75] }).ball(0.15, 0xd9a07a, { at: [0, 1.73, 0] }, 2).add(new THREE.SphereGeometry(0.165, 12, 6, 0, 6.3, 0, 1.5), 0x33464d, { at: [0, 1.76, -0.01] })
      .tube(0.055, 0.075, 0.55, 8, 0xffffff, { at: [0.26, 1.22, 0], rot: [0, 0, 0.14] }).tube(0.055, 0.075, 0.55, 8, 0xffffff, { at: [-0.26, 1.22, 0], rot: [0, 0, -0.14] }).geometry(),
    leg: new Kit().tube(0.08, 0.1, 0.78, 8, 0x3a4a50, { at: [0, -0.4, 0] }).box(0.15, 0.1, 0.26, INK.black, { at: [0, -0.77, 0.04] }).geometry(),
  };
}

/** The island's other traffic: a saloon, a van and a small lorry. White, to take the instance's colour */
export function trafficGeometry(model: 0 | 1 | 2): THREE.BufferGeometry {
  const k = new Kit(), W = 0xffffff;
  if (model === 0) k.slab([[-2, 0.3], [2, 0.3], [2.05, 0.62], [1.95, 0.82], [0.95, 0.92], [-1.95, 0.94], [-2.05, 0.7]], 1.66, W, { rot: LIE }, 0.1).slab([[1, 0.88], [0.4, 1.36], [-0.95, 1.38], [-1.6, 0.9]], 1.4, INK.glass, { rot: LIE }, 0.08).slab([[0.46, 1.32], [0.34, 1.42], [-0.92, 1.44], [-1.04, 1.33]], 1.36, W, { rot: LIE }, 0.03);
  else if (model === 1) k.slab([[-2.1, 0.3], [2, 0.3], [2.08, 0.7], [1.9, 0.98], [1.25, 1.08], [0.75, 1.9], [-2.1, 1.94]], 1.72, W, { rot: LIE }, 0.1).slab([[1.3, 1.1], [0.84, 1.78], [0.1, 1.78], [0.1, 1.1]], 1.75, INK.glass, { rot: LIE });
  else k.slab([[0.5, 0.35], [2.1, 0.35], [2.16, 1], [1.85, 1.95], [0.5, 1.98]], 1.76, W, { rot: LIE }, 0.09).slab([[1.2, 1.12], [1.98, 1.12], [1.78, 1.76], [1.2, 1.76]], 1.8, INK.glass, { rot: LIE }).box(1.86, 0.14, 2.8, INK.woodDark, { at: [0, 0.72, -0.95] }).box(0.06, 0.4, 2.8, INK.wood, { at: [0.9, 1, -0.95] }).box(0.06, 0.4, 2.8, INK.wood, { at: [-0.9, 1, -0.95] }).box(0.9, 0.7, 0.9, INK.wood, { at: [0.2, 1.14, -0.5] }).tube(0.3, 0.3, 0.8, 14, INK.steel, { at: [-0.35, 1.18, -1.6] });
  for (const s of [-1, 1]) {
    for (const z of [1.26, -1.24]) k.tube(0.33, 0.33, 0.24, 18, 0x20282a, { at: [0.76 * s, 0.33, z], rot: SIDE }).tube(0.18, 0.18, 0.26, 12, 0xb9c0c0, { at: [0.76 * s, 0.33, z], rot: SIDE });
    k.box(0.3, 0.16, 0.06, 0xfff3cf, { at: [0.55 * s, 0.68, model === 2 ? 2.16 : 2.05] }).box(0.24, 0.14, 0.06, 0xc02a1c, { at: [0.6 * s, 0.7, model === 0 ? -2.03 : model === 1 ? -2.13 : -2.36] });
  }
  return k.geometry();
}

export function looseGeometry(kind: "cone" | "crate" | "churn"): THREE.BufferGeometry {
  const k = new Kit();
  if (kind === "cone") k.box(0.46, 0.06, 0.46, INK.black, { at: [0, -0.29, 0] }).tube(0.17, 0.11, 0.24, 16, 0xe8622c, { at: [0, -0.15, 0] }).tube(0.11, 0.075, 0.16, 16, INK.white, { at: [0, 0.05, 0] }).tube(0.075, 0.03, 0.2, 16, 0xe8622c, { at: [0, 0.23, 0] });
  else if (kind === "crate") {
    k.box(0.92, 0.92, 0.92, INK.wood);
    for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.98, 0.11, 0.11, 0xc68b4f, { at: [0, 0.44 * a, 0.44 * b] }).box(0.11, 0.98, 0.11, 0xc68b4f, { at: [0.44 * a, 0, 0.44 * b] }).box(0.11, 0.11, 0.98, 0xc68b4f, { at: [0.44 * a, 0.44 * b, 0] });
  } else k.tube(0.24, 0.24, 0.52, 18, 0xb4bdbd, { at: [0, -0.12, 0] }).tube(0.24, 0.13, 0.18, 18, 0xb4bdbd, { at: [0, 0.23, 0] }).tube(0.14, 0.14, 0.1, 18, 0x8f9a9b, { at: [0, 0.37, 0] });
  return k.geometry();
}
export const LOOSE_Y = { cone: 0.32, crate: 0.47, churn: 0.38 };

export function treeGeometry(kind: "pine" | "gorse" | "rock"): THREE.BufferGeometry {
  const k = new Kit();
  if (kind === "pine") {
    // Wind from the south-west has pushed every one of them the same way
    k.tube(0.22, 0.1, 3.6, 8, 0x6b4c34, { at: [0.12, 1.7, -0.1], rot: [-0.05, 0, -0.07] });
    for (const [r, y, h, o, c] of [[1.75, 2.5, 1.9, 0.2, 0x3d5c37], [1.4, 3.7, 1.8, 0.42, 0x47693d], [1, 4.8, 1.6, 0.62, 0x52763f], [0.55, 5.8, 1.3, 0.8, 0x5d8344]] as const) k.tube(r, 0.08, h, 8, c, { at: [o, y, -o], rot: [-0.07, r, -0.1] });
  } else if (kind === "gorse") for (const [x, z, r, c] of [[0, 0, 0.85, 0x4f6a35], [0.6, 0.25, 0.6, 0x5b7639], [-0.5, 0.4, 0.62, 0x48622f], [0.1, -0.55, 0.55, 0xc9a02c], [0.4, 0.5, 0.36, 0xe0b534]] as const) k.ball(r, c, { at: [x, r * 0.55, z], scale: [1, 0.82, 1] }, 1);
  else k.ball(1, 0x8f948d, { scale: [1, 0.72, 1.2], at: [0, 0.2, 0] }, 1);
  return k.geometry(kind === "rock" ? 10 : 38);
}
