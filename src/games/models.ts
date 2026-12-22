import * as THREE from "three";
import { Kit, lacquer } from "../engine/kit.ts";

/** The island's own paint box, shared by every game so its things belong together */
export const INK = {
  red: 0xd8402f, yellow: 0xf2b92c, blue: 0x23579b, white: 0xf2f1ea, black: 0x18272b, steel: 0x5d6d72,
  wood: 0xa9713f, woodDark: 0x6e4a2d, rust: 0x9a4b2c, stone: 0x9aa09a, glass: 0x27434d, lamp: 0xffd27a,
};

export interface CarModel {
  root: THREE.Group;
  body: THREE.Group;
  wheels: THREE.Object3D[];
  brakeLights: THREE.MeshBasicMaterial;
  paint: THREE.MeshPhongMaterial | THREE.MeshBasicMaterial;
}

/** A boxy little rally hatchback. Forward is +Z, left is +X, origin at the centre of mass. */
export function carModel(color = INK.red, ghost = false): CarModel {
  const mat = ghost ? new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }) : lacquer();
  const k = new Kit();
  const side: THREE.Euler = new THREE.Euler(0, -Math.PI / 2, 0);
  const r: [number, number, number] = [side.x, side.y, side.z];
  // Profiles run front to back along their x, turned to lie along z
  k.slab([[-1.82, -0.18], [1.86, -0.18], [1.93, 0.02], [1.86, 0.24], [0.86, 0.36], [-1.72, 0.4], [-1.85, 0.2]], 1.62, color, { rot: r }, 0.1);
  k.slab([[0.8, 0.34], [0.16, 0.84], [-1.3, 0.86], [-1.74, 0.38]], 1.34, INK.glass, { rot: r }, 0.08);
  k.slab([[0.2, 0.82], [0.1, 0.91], [-1.28, 0.93], [-1.38, 0.84]], 1.3, INK.white, { rot: r }, 0.035);
  for (const s of [-1, 1]) {
    k.box(0.07, 0.5, 0.09, color, { at: [0.655 * s, 0.6, 0.46], rot: [-0.92, 0, 0] });
    k.box(0.07, 0.5, 0.1, color, { at: [0.67 * s, 0.6, -0.42] });
    k.box(0.07, 0.52, 0.2, color, { at: [0.655 * s, 0.6, -1.46], rot: [0.72, 0, 0] });
    k.box(0.03, 0.17, 3.0, INK.yellow, { at: [0.815 * s, 0.06, -0.1] });
    k.box(0.03, 0.36, 0.52, INK.white, { at: [0.822 * s, 0.13, -0.08] });
    k.box(0.035, 0.24, 0.08, INK.black, { at: [0.83 * s, 0.13, -0.08] });
    for (const z of [1.24, -1.2]) {
      k.tube(0.45, 0.45, 0.12, 24, color, { at: [0.79 * s, -0.12, z], rot: [0, 0, Math.PI / 2] });
      k.tube(0.4, 0.4, 0.14, 24, INK.black, { at: [0.8 * s, -0.12, z], rot: [0, 0, Math.PI / 2] });
      k.box(0.03, 0.3, 0.28, INK.black, { at: [0.76 * s, -0.3, z - 0.46], rot: [0.15, 0, 0] });
    }
    k.box(0.34, 0.17, 0.05, INK.white, { at: [0.55 * s, 0.1, 1.94] });
    k.tube(0.11, 0.11, 0.07, 10, INK.yellow, { at: [0.2 * s, 0.24, 2.0], rot: [Math.PI / 2, 0, 0] });
    k.box(0.16, 0.1, 0.1, color, { at: [0.86 * s, 0.44, 0.66] });
  }
  k.box(1.5, 0.16, 0.12, INK.black, { at: [0, -0.1, 1.96] });
  k.box(1.5, 0.16, 0.12, INK.black, { at: [0, -0.08, -1.88] });
  k.box(0.7, 0.13, 0.04, INK.black, { at: [0, 0.1, 1.945] });
  k.box(0.5, 0.08, 0.42, INK.white, { at: [0, 0.35, 1.15], rot: [0.12, 0, 0] });
  k.box(1.36, 0.05, 0.3, INK.yellow, { at: [0, 0.98, -1.46], rot: [-0.14, 0, 0] });
  k.box(0.05, 0.14, 0.2, INK.black, { at: [0.5, 0.9, -1.44] });
  k.box(0.05, 0.14, 0.2, INK.black, { at: [-0.5, 0.9, -1.44] });
  const root = new THREE.Group(), body = new THREE.Group();
  body.add(k.mesh(mat));
  const brakeLights = new THREE.MeshBasicMaterial({ color: 0x7a1610 });
  if (!ghost) {
    for (const s of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.04), brakeLights);
      l.position.set(0.58 * s, 0.16, -1.87);
      body.add(l);
    }
  }
  root.add(body);
  const wg = new Kit()
    .tube(0.33, 0.33, 0.18, 24, 0x20282a, { rot: [0, 0, Math.PI / 2] }).tube(0.29, 0.33, 0.035, 24, 0x1b2224, { rot: [0, 0, Math.PI / 2], at: [-0.107, 0, 0] }).tube(0.33, 0.29, 0.035, 24, 0x1b2224, { rot: [0, 0, Math.PI / 2], at: [0.107, 0, 0] })
    .tube(0.21, 0.21, 0.255, 18, INK.white, { rot: [0, 0, Math.PI / 2] })
    .box(0.27, 0.34, 0.06, INK.steel).box(0.27, 0.06, 0.34, INK.steel).geometry();
  const wheels = [0, 1, 2, 3].map(() => {
    const steer = new THREE.Group(), w = new THREE.Mesh(wg, mat);
    w.castShadow = !ghost;
    steer.add(w);
    root.add(steer);
    return steer;
  });
  if (ghost) root.traverse((o) => void (o.castShadow = o.receiveShadow = false));
  return { root, body, wheels, brakeLights, paint: mat };
}

export function lighthouse(kit = new Kit(), at: [number, number, number] = [0, 0, 0], s = 1): Kit {
  const p = (x: number, y: number, z: number): [number, number, number] => [at[0] + x * s, at[1] + y * s, at[2] + z * s];
  const bands = [INK.white, INK.red, INK.white, INK.red, INK.white];
  bands.forEach((c, i) => kit.tube(2.5 - i * 0.24, 2.5 - (i + 1) * 0.24, 2.6, 14, c, { at: p(0, 1.3 + i * 2.6, 0), scale: s }));
  kit.tube(2.9, 2.9, 0.5, 14, INK.stone, { at: p(0, 0.1, 0), scale: s });
  kit.tube(2.0, 2.0, 0.28, 14, INK.black, { at: p(0, 13.1, 0), scale: s });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    kit.box(0.07, 0.8, 0.07, INK.black, { at: p(Math.cos(a) * 1.85, 13.6, Math.sin(a) * 1.85), scale: s });
  }
  kit.add(new THREE.TorusGeometry(1.85, 0.05, 4, 14), INK.black, { at: p(0, 14, 0), rot: [Math.PI / 2, 0, 0], scale: s });
  kit.tube(1.05, 1.05, 1.9, 8, INK.lamp, { at: p(0, 14.2, 0), scale: s });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    kit.box(0.08, 1.9, 0.08, INK.black, { at: p(Math.cos(a) * 1.08, 14.2, Math.sin(a) * 1.08), scale: s });
  }
  kit.tube(1.45, 0.12, 1.2, 12, INK.red, { at: p(0, 15.75, 0), scale: s });
  kit.ball(0.2, INK.red, { at: p(0, 16.45, 0), scale: s });
  kit.box(0.9, 1.7, 0.2, INK.blue, { at: p(0, 1.1, 2.42), scale: s });
  for (const [y, z] of [[5.2, 2.08], [9.1, 1.72]]) kit.box(0.5, 0.8, 0.2, INK.glass, { at: p(0, y, z), scale: s });
  return kit;
}

export function cottage(kit: Kit, at: [number, number, number], yaw: number, s: number, wall: number, roof: number): Kit {
  const c = Math.cos(yaw), n = Math.sin(yaw);
  const p = (x: number, y: number, z: number): [number, number, number] => [at[0] + (x * c + z * n) * s, at[1] + y * s, at[2] + (-x * n + z * c) * s];
  const rot: [number, number, number] = [0, yaw, 0];
  kit.slab([[-1.6, -1], [1.6, -1], [1.6, 2], [0, 3.3], [-1.6, 2]], 5, wall, { at: p(0, 0, 0), rot, scale: s });
  for (const d of [-1, 1]) {
    const g = new THREE.BoxGeometry(2.35, 0.16, 5.4).rotateZ(-d * 0.682).translate(d * 0.88, 2.7, 0);
    kit.add(g, roof, { at: p(0, 0, 0), rot, scale: s });
  }
  kit.box(0.6, 1.3, 0.6, wall, { at: p(0, 3.5, 1.9), rot, scale: s });
  kit.box(0.7, 0.16, 0.7, INK.black, { at: p(0, 4.2, 1.9), rot, scale: s });
  kit.box(0.1, 1.5, 0.8, INK.blue, { at: p(1.6, 0.8, 0), rot, scale: s });
  for (const z of [-1.5, 1.5]) for (const x of [1.6, -1.6]) kit.box(0.1, 0.7, 0.7, INK.glass, { at: p(x, 1.2, z), rot, scale: s });
  return kit;
}

export function sheep(): THREE.BufferGeometry {
  const k = new Kit().ball(0.5, 0xf0ece0, { at: [0, 0.68, 0], scale: [0.85, 0.8, 1.25] }).box(0.24, 0.26, 0.36, 0x2b2b2b, { at: [0, 0.86, 0.66] });
  for (const x of [-0.2, 0.2]) for (const z of [-0.35, 0.35]) k.box(0.09, 0.4, 0.09, 0x2b2b2b, { at: [x, 0.2, z] });
  return k.geometry();
}
