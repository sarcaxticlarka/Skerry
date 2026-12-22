import * as THREE from "three";
import { Kit } from "../../engine/kit.ts";
import { INK } from "../models.ts";
import { CARGO, type CargoKind } from "./levels.ts";

/** Each piece is drawn to exactly the size the physics uses, face on to the camera */
export function cargoModel(kind: CargoKind): THREE.BufferGeometry {
  const { w, h } = CARGO[kind], k = new Kit(), W = w - 0.02, H = h - 0.02;
  switch (kind) {
    case "crate":
      k.box(W - 0.14, H - 0.14, 1.56, INK.wood);
      for (const y of [-0.42, 0, 0.42]) k.box(W - 0.3, 0.03, 1.58, INK.woodDark, { at: [0, y, 0] });
      for (const s of [-1, 1]) {
        for (const z of [-0.8, 0.8]) k.box(W, 0.22, 0.1, 0xc68b4f, { at: [0, s * (H / 2 - 0.11), z] }).box(0.22, H - 0.44, 0.1, 0xc68b4f, { at: [s * (W / 2 - 0.11), 0, z] });
        k.box(0.1, 0.22, 1.5, 0xc68b4f, { at: [s * (W / 2 - 0.05), H / 2 - 0.11, 0] }).box(W, 0.06, 1.6, 0xc68b4f, { at: [0, s * (H / 2 - 0.03), 0] });
      }
      k.box(0.2, 1.62, 0.09, 0xb87c43, { at: [0, 0, 0.8], rot: [0, 0, Math.PI / 4] });
      break;
    case "chest":
      k.box(W, H, 1.5, 0xd2a865).box(W + 0.01, 0.12, 1.53, INK.red, { at: [0, 0.25, 0] }).box(0.7, 0.5, 1.54, INK.white, { at: [0, -0.12, 0] }).box(0.36, 0.28, 1.56, INK.red, { at: [0, -0.12, 0] });
      for (const a of [-1, 1]) for (const b of [-1, 1]) for (const z of [-0.68, 0.68]) k.box(0.2, 0.2, 0.18, INK.steel, { at: [a * (W / 2 - 0.1), b * (H / 2 - 0.1), z] });
      break;
    case "girder":
      for (const z of [-0.5, 0.5]) k.box(W, 0.1, 0.8, INK.rust, { at: [0, H / 2 - 0.05, z] }).box(W, 0.1, 0.8, INK.rust, { at: [0, -H / 2 + 0.05, z] }).box(W, H - 0.2, 0.16, 0x7c3a22, { at: [0, 0, z] });
      for (const x of [-1.5, 1.5]) k.box(0.16, H + 0.01, 1.9, INK.yellow, { at: [x, 0, 0] });
      break;
    case "barrel":
      k.tube(w / 2 - 0.01, w / 2 - 0.01, 1.5, 14, INK.blue, { rot: [Math.PI / 2, 0, 0] });
      for (const z of [-0.45, 0.45]) k.tube(w / 2, w / 2, 0.1, 14, INK.white, { at: [0, 0, z], rot: [Math.PI / 2, 0, 0] });
      k.tube(0.62, 0.62, 0.04, 14, 0x1a4377, { at: [0, 0, 0.76], rot: [Math.PI / 2, 0, 0] }).box(1.05, 0.2, 0.05, INK.yellow, { at: [0, 0, 0.79] }).tube(0.09, 0.09, 0.08, 8, INK.black, { at: [0.36, 0.34, 0.78], rot: [Math.PI / 2, 0, 0] });
      break;
    case "bale":
      k.box(W - 0.06, H - 0.06, 1.4, 0xdcb64c);
      for (let i = 0; i < 26; i++) k.box(0.5, 0.03, 0.04, i % 2 ? 0xf0d27a : 0xb98f30, { at: [Math.sin(i * 7.1) * 0.7, Math.cos(i * 4.7) * 0.62, 0.7], rot: [0, 0, Math.sin(i * 3.3) * 0.6] });
      for (const x of [-0.5, 0.5]) k.box(0.06, H, 1.46, INK.red, { at: [x, 0, 0] });
      break;
    case "ice":
      k.box(W, H, 1.4, 0xa9dcea).box(W - 0.3, H - 0.3, 1.42, 0xc9ecf4).box(0.06, 0.8, 1.44, 0xffffff, { at: [-0.4, 0.1, 0], rot: [0, 0, 0.5] }).box(0.05, 0.5, 1.44, 0xffffff, { at: [-0.18, 0.18, 0], rot: [0, 0, 0.5] });
      break;
    case "engine":
      k.box(W, 0.3, 1.5, INK.black, { at: [0, -H / 2 + 0.15, 0] }).box(1.7, 0.75, 1.1, 0x3f7a5e, { at: [0.05, -0.2, 0] });
      for (let i = 0; i < 4; i++) k.tube(0.17, 0.17, 0.5, 8, 0x55997a, { at: [-0.55 + i * 0.4, 0.4, 0] }).tube(0.19, 0.19, 0.08, 8, INK.yellow, { at: [-0.55 + i * 0.4, 0.62, 0] });
      k.tube(0.42, 0.42, 0.2, 14, INK.red, { at: [0.55, -0.2, 0.66], rot: [Math.PI / 2, 0, 0] }).tube(0.14, 0.14, 0.24, 8, INK.white, { at: [0.55, -0.2, 0.7], rot: [Math.PI / 2, 0, 0] });
      for (const x of [-1, 1]) k.box(0.1, H, 0.1, INK.black, { at: [x * (W / 2 - 0.05), 0, -0.65] }).box(0.1, H, 0.1, INK.black, { at: [x * (W / 2 - 0.05), 0, 0.65] });
      k.box(W, 0.1, 1.4, INK.black, { at: [0, H / 2 - 0.05, 0] });
      break;
    case "piano":
      k.box(W, H, 0.9, 0x4a2430, { at: [0, 0, -0.2] }).box(W, 0.12, 1.1, 0x64323f, { at: [0, H / 2 - 0.06, -0.12] }).box(W, 0.3, 0.8, 0x5a2b38, { at: [0, -0.12, 0.5] }).box(W - 0.3, 0.06, 0.34, INK.white, { at: [0, 0.06, 0.68] });
      for (let i = 0; i < 12; i++) if (i % 7 !== 2 && i % 7 !== 6) k.box(0.07, 0.07, 0.2, INK.black, { at: [-0.88 + i * 0.16, 0.09, 0.62] });
      for (const x of [-1, 1]) k.box(0.16, 0.8, 0.16, 0x64323f, { at: [x * (W / 2 - 0.1), -0.54, 0.75] }).tube(0.05, 0.05, 0.2, 6, INK.yellow, { at: [x * 0.7, 0.45, 0.32] });
      k.box(0.9, 0.5, 0.05, 0x75404d, { at: [0, 0.45, 0.27] });
      break;
  }
  return k.geometry();
}

export function shipModel(deck: number, bulwark: number, color: number): THREE.BufferGeometry {
  const half = deck / 2, k = new Kit(), low = 0.95, top = 2.6 - low;
  const hull = (y0: number, y1: number, c: number, d: number, grow = 0) => {
    const at = (y: number) => half - 0.5 + (0.85 * (y + low)) / 2.6 + grow;
    k.slab([[-at(y0), y0], [at(y0), y0], [at(y1), y1], [-at(y1), y1]], d, c, { at: [0, 0, -1.2] });
  };
  hull(-low, 0.1, 0x7a2a22, 6.2);
  hull(0.1, 0.25, INK.white, 6.22, 0.02);
  hull(0.25, top - 0.02, color, 6.2);
  hull(top - 0.28, top - 0.1, INK.black, 6.3, 0.05);
  k.box(deck, 0.04, 6, 0xb58a58, { at: [0, top - 0.02, -1.2] });
  for (let z = -4; z < 2; z += 0.5) k.box(deck, 0.015, 0.04, INK.woodDark, { at: [0, top + 0.004, z] });
  for (const s of [-1, 1]) {
    k.box(0.35, bulwark, 6.2, color, { at: [s * (half + 0.175), top + bulwark / 2, -1.2] }).box(0.5, 0.1, 6.3, INK.white, { at: [s * (half + 0.175), top + bulwark, -1.2] });
    k.add(new THREE.TorusGeometry(0.3, 0.11, 6, 12), INK.black, { at: [s * (half - 0.6), 0.6, 2.0] });
  }
  for (let i = -2; i <= 2; i++) k.tube(0.17, 0.17, 0.08, 10, INK.white, { at: [i * deck * 0.13, 0.75, 1.92], rot: [Math.PI / 2, 0, 0] }).tube(0.11, 0.11, 0.1, 10, INK.glass, { at: [i * deck * 0.13, 0.75, 1.93], rot: [Math.PI / 2, 0, 0] });
  // Wheelhouse, set back out of the way of the cargo
  const x = half - 1.7;
  k.box(2.6, 2.2, 1.7, INK.white, { at: [x, top + 1.1, -3.2] }).box(2.9, 0.18, 2, color, { at: [x, top + 2.3, -3.2] }).box(2.1, 0.7, 0.06, INK.glass, { at: [x, top + 1.5, -2.34] });
  k.tube(0.4, 0.36, 1.5, 10, INK.yellow, { at: [x + 0.5, top + 3.1, -3.4] }).tube(0.42, 0.42, 0.3, 10, INK.black, { at: [x + 0.5, top + 3.8, -3.4] });
  k.tube(0.05, 0.03, 4, 6, INK.woodDark, { at: [x - 1, top + 4, -3.4] });
  return k.geometry();
}
