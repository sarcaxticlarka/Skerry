import * as THREE from "three";
import { Kit, lacquer, paint } from "../../engine/kit.ts";
import { INK } from "../models.ts";
import type { Bike } from "./bike.ts";

type P = [number, number, number];
const SIDE: P = [0, 0, Math.PI / 2], Y = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const WHEEL = 0.35, REAR: P = [0, WHEEL, -0.52], FRONT: P = [0, WHEEL, 0.57], BB: P = [0, 0.29, -0.07], HEAD: P = [0, 0.8, 0.39];
const CRANK = 0.17, THIGH = 0.45, SHIN = 0.46, UPPER = 0.31, FORE = 0.3;

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
/** A tube from one point to another */
function bar(k: Kit, from: P, to: P, r: number, color: number, r1 = r): Kit {
  a.set(...from);
  b.set(...to);
  const len = a.distanceTo(b), at = a.clone().lerp(b, 0.5);
  e.setFromQuaternion(q.setFromUnitVectors(Y, b.sub(a).normalize()));
  return k.tube(r, r1, len, 10, color, { at: [at.x, at.y, at.z], rot: [e.x, e.y, e.z] });
}

function wheel(): THREE.BufferGeometry {
  const k = new Kit().add(new THREE.TorusGeometry(WHEEL - 0.025, 0.026, 8, 30), 0x1b2224, { rot: [0, Math.PI / 2, 0] }).add(new THREE.TorusGeometry(WHEEL - 0.058, 0.013, 6, 30), 0xc4cccb, { rot: [0, Math.PI / 2, 0] }).tube(0.03, 0.03, 0.09, 10, INK.steel, { rot: SIDE });
  for (let i = 0; i < 9; i++) {
    const t = (i / 9) * Math.PI;
    k.box(0.006, (WHEEL - 0.06) * 2, 0.006, 0xaab4b4, { rot: [t, 0, 0] });
  }
  return k.geometry();
}

/** An arm or a leg: two lengths and the joint between, placed by where its two ends have to be */
class Limb {
  readonly upper: THREE.Mesh;
  readonly lower: THREE.Mesh;
  private readonly l1: number;
  private readonly l2: number;
  constructor(into: THREE.Object3D, mat: THREE.Material, l1: number, l2: number, upper: Kit, lower: Kit) {
    this.l1 = l1;
    this.l2 = l2;
    this.upper = upper.mesh(mat);
    this.lower = lower.mesh(mat);
    into.add(this.upper, this.lower);
  }
  /** `bend` is the way the knee or elbow points */
  reach(from: THREE.Vector3, to: THREE.Vector3, bend: THREE.Vector3): void {
    const { l1, l2 } = this, line = a.copy(to).sub(from), d = Math.min(line.length(), (l1 + l2) * 0.999), dir = line.normalize();
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const pole = b.copy(bend).addScaledVector(dir, -bend.dot(dir)).normalize(), knee = c.copy(from).addScaledVector(dir, along).addScaledVector(pole, out);
    this.upper.position.copy(from);
    this.upper.quaternion.setFromUnitVectors(DOWN, pole.copy(knee).sub(from).normalize());
    this.lower.position.copy(knee);
    this.lower.quaternion.setFromUnitVectors(DOWN, pole.copy(to).sub(knee).normalize());
  }
}

const KNEE = new THREE.Vector3(0, 0.35, 1), ELBOW = new THREE.Vector3(0, -0.8, -0.35), from = new THREE.Vector3(), to = new THREE.Vector3(), knee = new THREE.Vector3();

/** Bicycle and rider. Forward is +Z, left is +X, and the origin is on the ground between the wheels */
export class Cyclist {
  readonly root = new THREE.Group();
  /** Leans and pitches about the ground */
  readonly tilt = new THREE.Group();
  readonly frame = new THREE.Group();
  readonly paint: THREE.Material;
  private readonly fork = new THREE.Group();
  private readonly wheels: THREE.Mesh[];
  private readonly cranks: THREE.Mesh;
  private readonly torso: THREE.Mesh;
  private readonly head: THREE.Mesh;
  private readonly legs: Limb[];
  private readonly arms: Limb[];
  /** Standing on the pedals, and low over the bars: both 0..1 */
  private up = 0;
  private low = 0;

  constructor(color: number, jersey: number, ghost = false) {
    const metal = (this.paint = ghost ? new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false }) : lacquer()), cloth = ghost ? metal : paint();
    const k = new Kit(), seat: P = [0, 0.84, -0.25];
    bar(k, BB, [0, 0.8, -0.23], 0.021, color);
    bar(k, BB, [0, 0.68, 0.42], 0.027, color);
    bar(k, [0, 0.76, -0.21], [0, 0.79, 0.38], 0.023, color);
    for (const s of [-1, 1]) {
      bar(k, [0.05 * s, 0.29, -0.09], [0.055 * s, REAR[1], REAR[2]], 0.012, color);
      bar(k, [0.03 * s, 0.75, -0.21], [0.055 * s, REAR[1], REAR[2]], 0.011, color);
    }
    bar(k, [0, 0.62, 0.44], [0, 0.86, 0.37], 0.028, INK.white);
    bar(k, [0, 0.78, -0.22], seat, 0.015, INK.steel);
    k.slab([[-0.14, 0], [0.13, 0.01], [0.14, 0.035], [-0.13, 0.055]], 0.12, INK.black, { at: seat, rot: [0, -Math.PI / 2, 0] }, 0.015);
    k.tube(0.1, 0.1, 0.012, 20, INK.steel, { at: [-0.05, BB[1], BB[2]], rot: SIDE }).tube(0.05, 0.05, 0.03, 14, INK.steel, { at: [-0.05, REAR[1], REAR[2]], rot: SIDE });
    bar(k, [-0.05, BB[1] + 0.095, BB[2]], [-0.05, REAR[1] + 0.045, REAR[2]], 0.005, INK.black);
    bar(k, [-0.05, BB[1] - 0.095, BB[2]], [-0.05, REAR[1] - 0.045, REAR[2]], 0.005, INK.black);
    // The post bag
    if (!ghost) k.box(0.2, 0.17, 0.26, INK.wood, { at: [0, 0.79, -0.53] }).box(0.21, 0.05, 0.27, INK.woodDark, { at: [0, 0.88, -0.53] }).box(0.07, 0.05, 0.02, 0xd8402f, { at: [0, 0.76, -0.67] });
    this.frame.add(k.mesh(metal));

    const f = new Kit(), rel = (p: P): P => [p[0] - HEAD[0], p[1] - HEAD[1], p[2] - HEAD[2]];
    for (const s of [-1, 1]) bar(f, rel([0.045 * s, 0.7, 0.42]), rel([0.05 * s, FRONT[1], FRONT[2]]), 0.014, color);
    f.box(0.12, 0.03, 0.05, color, { at: rel([0, 0.7, 0.42]) });
    bar(f, rel([0, 0.86, 0.37]), rel([0, 0.93, 0.42]), 0.017, INK.steel);
    bar(f, rel([-0.37, 0.95, 0.4]), rel([0.37, 0.95, 0.4]), 0.014, INK.black);
    for (const s of [-1, 1]) {
      bar(f, rel([0.25 * s, 0.95, 0.4]), rel([0.38 * s, 0.95, 0.39]), 0.02, 0x2b3436);
      bar(f, rel([0.2 * s, 0.945, 0.415]), rel([0.32 * s, 0.93, 0.455]), 0.007, INK.steel);
      f.box(0.035, 0.03, 0.04, INK.black, { at: rel([0.2 * s, 0.945, 0.41]) });
    }
    f.tube(0.045, 0.055, 0.06, 12, INK.lamp, { at: rel([0, 0.88, 0.5]), rot: [Math.PI / 2, 0, 0] });
    this.fork.add(f.mesh(metal));
    this.fork.position.set(...HEAD);
    const wg = wheel();
    this.wheels = [REAR, FRONT].map((p, i) => {
      const w = new THREE.Mesh(wg, metal), r = i ? rel(p) : p;
      w.position.set(...r);
      w.castShadow = !ghost;
      (i ? this.fork : this.frame).add(w);
      return w;
    });
    const ck = new Kit();
    for (const s of [1, -1]) ck.box(0.02, CRANK, 0.03, INK.steel, { at: [0.075 * s, (-CRANK / 2) * s, 0] }).box(0.1, 0.022, 0.09, INK.black, { at: [0.13 * s, -CRANK * s, 0] });
    this.cranks = ck.mesh(metal);
    this.cranks.position.set(...BB);
    this.frame.add(this.fork, this.cranks);

    // Built lying along +Y from the hips; the head sits on its own so it can look where it is going
    this.torso = new Kit().tube(0.13, 0.165, 0.5, 14, jersey, { at: [0, 0.27, 0], scale: [1.08, 1, 0.78] }).ball(0.15, 0x2e4650, { at: [0, 0.03, 0], scale: [1.05, 0.85, 0.95] }, 2).box(0.2, 0.06, 0.02, INK.white, { at: [0, 0.34, -0.125] }).mesh(cloth);
    this.head = new Kit().ball(0.105, 0xd9a07a, { at: [0, 0.1, 0.01], scale: [0.92, 1.1, 1] }, 3).add(new THREE.SphereGeometry(0.13, 16, 8, 0, 6.3, 0, 1.5), color === INK.white ? INK.red : INK.white, { at: [0, 0.125, -0.012], scale: [0.95, 0.9, 1.2] }).box(0.03, 0.03, 0.26, INK.black, { at: [0, 0.236, -0.02] }).mesh(cloth);
    this.frame.add(this.torso, this.head);
    this.legs = [1, -1].map(() => new Limb(this.frame, cloth, THIGH, SHIN, new Kit().tube(0.058, 0.085, THIGH, 10, 0x2e4650, { at: [0, -THIGH / 2, 0] }),
      new Kit().tube(0.04, 0.056, SHIN, 10, 0xd9a07a, { at: [0, -SHIN / 2, 0] }).tube(0.046, 0.05, 0.1, 10, INK.white, { at: [0, -SHIN + 0.08, 0] }).box(0.085, 0.07, 0.24, INK.black, { at: [0, -SHIN + 0.005, 0.045] })));
    this.arms = [1, -1].map(() => new Limb(this.frame, cloth, UPPER, FORE, new Kit().tube(0.04, 0.055, UPPER, 10, jersey, { at: [0, -UPPER / 2, 0] }), new Kit().tube(0.032, 0.04, FORE, 10, 0xd9a07a, { at: [0, -FORE / 2, 0] }).ball(0.043, INK.black, { at: [0, -FORE, 0] }, 1)));
    this.tilt.add(this.frame);
    this.root.add(this.tilt);
    if (ghost) this.root.traverse((o) => void (o.castShadow = o.receiveShadow = false));
  }

  /** The rider's own hands on the bars, only ever seen through their eyes */
  private hands: THREE.Mesh | null = null;
  /** From the saddle there is no rider to see but the arms */
  through(eyes: boolean, sleeve: number): void {
    for (const o of [this.torso, this.head, ...[...this.legs, ...this.arms].flatMap((l) => [l.upper, l.lower])]) o.visible = !eyes;
    if (eyes && !this.hands) this.fork.add((this.hands = handsOnBars(sleeve)));
    if (this.hands) this.hands.visible = eyes;
  }

  /** Puts the body where the bicycle needs it. `crank` and `roll` are given apart so they can be drawn between steps */
  pose(v: Bike, crank: number, roll: number, dt: number): void {
    const ease = 1 - Math.exp(-7 * dt), { frame } = this;
    this.up += ((v.sprinting || v.airborne ? 1 : 0) - this.up) * ease;
    this.low += ((!v.pedalling && v.v > 9 && v.braking < 0.2 ? 1 : 0) - this.low) * ease;
    const { up, low } = this, sway = Math.sin(crank) * 0.11 * up * (v.sprinting ? 1 : 0);
    this.cranks.rotation.x = crank;
    this.wheels[0].rotation.x = this.wheels[1].rotation.x = roll;
    this.fork.rotation.y = Math.max(-0.7, Math.min(0.7, v.steer * 1.6));
    frame.rotation.z = sway;
    // A flip or a spin turns the bicycle and rider together about their middle; flying, only the rider goes
    const k = v.trick, fly = k?.name === "fly" ? v.turned : 0, flip = k?.name === "flip" ? -v.turned * Math.PI * 2 : 0;
    frame.rotation.x = flip;
    frame.rotation.y = k?.name === "spin" ? k.dir * v.turned * Math.PI * 2 : 0;
    frame.position.set(0, MIDDLE - Math.cos(flip) * MIDDLE, -Math.sin(flip) * MIDDLE);
    const hip = [0.97 + up * 0.1 - low * 0.02 + fly * 0.2, -0.23 + up * 0.17 - low * 0.05 - fly * 0.36] as const, bob = Math.abs(Math.sin(crank)) * 0.025 * up, slope = 0.72 + low * 0.42 - up * 0.12 - v.braking * 0.2 + fly * 0.72;
    this.torso.position.set(-sway * 0.6, hip[0] + bob, hip[1]);
    this.torso.rotation.set(slope, 0, -sway * 0.8);
    const neck = 0.55, nx = -sway * 0.4, ny = hip[0] + bob + Math.cos(slope) * neck, nz = hip[1] + Math.sin(slope) * neck;
    this.head.position.set(nx, ny, nz + 0.02);
    this.head.rotation.set(0.1 + low * 0.2, v.steer * 1.2, v.lean * 0.5);
    for (const [i, s] of [1, -1].entries()) {
      const t = crank + (i ? Math.PI : 0), foot = to.set(0.125 * s, BB[1] - Math.cos(t) * CRANK + 0.05, BB[2] - Math.sin(t) * CRANK - 0.03).lerp(out.set(0.17 * s, 1.24, -1.4), fly);
      this.legs[i].reach(from.set(0.09 * s - sway * 0.6, hip[0] + bob - 0.01, hip[1] + 0.02), foot, knee.copy(KNEE).setX(0.12 * s));
      const turn = this.fork.rotation.y, bx = 0.31 * s, bz = 0.01;
      to.set(Math.cos(turn) * bx + Math.sin(turn) * bz, 0.965, HEAD[2] - Math.sin(turn) * bx + Math.cos(turn) * bz);
      this.arms[i].reach(from.set(0.165 * s + nx, ny - 0.085, nz - 0.05), to, knee.copy(ELBOW).setX(0.7 * s));
    }
  }
}

/** Height a flip turns about */
const MIDDLE = 0.85, out = new THREE.Vector3();
const SKIN = 0xd9a07a;
/** Two fists round the grips, cables, and forearms coming in from the elbows. Measured from the headset, like the fork */
function handsOnBars(sleeve: number): THREE.Mesh {
  const k = new Kit(), y = 0.15;
  for (const s of [1, -1]) {
    k.ball(0.044, SKIN, { at: [s * 0.312, y + 0.024, -0.022], scale: [1.1, 0.72, 1.05], rot: [-0.3, 0, 0] }, 2);
    // Four fingers over the top and down the front, the first one on the lever
    for (let i = 0; i < 4; i++) {
      const x = s * (0.278 + i * 0.0225), out = i ? 0 : 0.005;
      bar(k, [x, y + 0.035, -0.01], [x, y + 0.03, 0.026 + out], 0.0115, SKIN);
      bar(k, [x, y + 0.03, 0.026 + out], [x, y - 0.006, 0.034 + out], 0.0108, SKIN, 0.009);
      k.ball(0.0125, SKIN, { at: [x, y + 0.031, 0.026 + out] }, 1);
    }
    bar(k, [s * 0.27, y + 0.018, -0.03], [s * 0.244, y - 0.012, 0.008], 0.0125, SKIN, 0.01);
    bar(k, [s * 0.316, y + 0.02, -0.045], [s * 0.36, y - 0.03, -0.2], 0.027, SKIN, 0.036);
    bar(k, [s * 0.35, y - 0.018, -0.165], [s * 0.44, y - 0.13, -0.46], 0.043, sleeve, 0.056);
    k.box(0.02, 0.012, 0.03, INK.black, { at: [s * 0.318, y + 0.045, -0.05], rot: [0.2, 0, 0] });
    const cable = new THREE.CatmullRomCurve3([[0.19, y - 0.005, 0.02], [0.15, y + 0.01, 0.085], [0.07, y - 0.03, 0.12], [0.02, y - 0.17, 0.09]].map(([a, b, c]) => new THREE.Vector3(a * s, b, c)));
    k.add(new THREE.TubeGeometry(cable, 14, 0.0045, 6), INK.black);
  }
  k.tube(0.032, 0.032, 0.05, 14, INK.black, { at: [0, y - 0.005, 0.01], rot: SIDE }).tube(0.021, 0.021, 0.014, 14, INK.steel, { at: [0, y - 0.045, -0.02] });
  k.ball(0.023, INK.yellow, { at: [0.105, y + 0.024, 0.01], scale: [1, 0.75, 1] }, 2);
  const m = k.mesh(paint());
  m.castShadow = false;
  return m;
}

export function bottleGeometry(): THREE.BufferGeometry {
  return new Kit().tube(0.12, 0.12, 0.34, 14, INK.blue, { at: [0, 0.17, 0] }).tube(0.122, 0.122, 0.1, 14, INK.white, { at: [0, 0.17, 0] }).tube(0.12, 0.06, 0.07, 14, INK.blue, { at: [0, 0.375, 0] }).tube(0.05, 0.04, 0.07, 10, INK.yellow, { at: [0, 0.44, 0] }).geometry();
}
export function cairnGeometry(): THREE.BufferGeometry {
  const k = new Kit();
  for (const [r, y] of [[0.62, 0.22], [0.5, 0.56], [0.4, 0.86], [0.29, 1.12], [0.18, 1.33]]) k.ball(r, y > 1 ? 0xb9b8ae : 0x8f948d, { at: [(r * 7) % 0.12, y, (r * 13) % 0.1], scale: [1, 0.46, 0.92], rot: [0, y * 5, 0] }, 1);
  return k.tube(0.03, 0.025, 1.7, 8, INK.woodDark, { at: [0, 2, 0] }).geometry(12);
}
