import { clamp01, fbm, noise2, smoothstep } from "../../engine/math.ts";
import type { SeaLook, SkyLook } from "../../engine/world.ts";
import type { ThemeId } from "./setup.ts";

/** How each place looks. The circuit itself is separate, so any track can be raced in any of them */
export interface Look {
  sky: SkyLook;
  fog: [number, number, number];
  sun: number;
  power: number;
  sunDir: [number, number, number];
  ambient: [number, number, number];
  /** Main ground, its patches, steep faces, shore */
  land: [number, number, number, number];
  /** What the run-off beside the road is made of */
  runoff: number;
  sea: SeaLook;
  /** How far below the lowest part of the lap the water lies */
  drop: number;
  /** Barrier colours, in blocks */
  walls: number[];
  night: boolean;
  tree: "gorse" | "pine" | "palm" | "birch" | "crate" | "vent";
  trees: number;
  rock: number;
  /** Lie of the land d metres from the road */
  relief(x: number, z: number, d: number, seed: number): number;
}

export const LOOKS: Record<ThemeId, Look> = {
  coast: {
    sky: { top: 0x2c85a8, horizon: 0xd8ece4, sun: [0.5, 0.42, -0.65], sunColor: 0xfff4d6, sunSize: 0.034, clouds: 1, stars: 0 },
    fog: [0xc9e2dc, 180, 1150], sun: 0xfff0d0, power: 3, sunDir: [0.6, 0.75, -0.5], ambient: [0xa9d4e0, 0x74734a, 1.6],
    land: [0x7c9440, 0xb0954a, 0x82867f, 0xdac893], runoff: 0xcdb583, sea: { deep: 0x15616f, shallow: 0x3f9e9f, foam: 0xf5fbf7, waves: 0.5, sun: [0.5, 0.42, -0.65], glint: 0.8 },
    drop: 5, walls: [0xf3f2ea, 0x23579b, 0xf3f2ea, 0xd8402f], night: false, tree: "gorse", trees: 1, rock: 0x8d928b,
    relief: (x, z, d, s) => smoothstep(30, 130, d) * (Math.max(0, fbm(x / 120, z / 120, s, 3)) * 34 + 2) - smoothstep(120, 250, d + noise2(x / 90, z / 90, s + 9) * 60) * 46,
  },
  fjord: {
    sky: { top: 0x4f7fae, horizon: 0xf6dcc6, sun: [-0.6, 0.2, 0.7], sunColor: 0xffe2b0, sunSize: 0.04, clouds: 0.7, stars: 0 },
    fog: [0xe4dcd9, 200, 1200], sun: 0xffdcb0, power: 2.7, sunDir: [-0.65, 0.5, 0.6], ambient: [0xb9cfe8, 0x8c98ab, 1.75],
    land: [0xeef3f7, 0xd5e0ea, 0x5d6873, 0xb9b6ae], runoff: 0xdbe5ee, sea: { deep: 0x1c4258, shallow: 0x3f7186, foam: 0xf4f8fa, waves: 0.2, glint: 0.4, sun: [-0.6, 0.2, 0.7] },
    drop: 7, walls: [0xd8402f, 0xf3f2ea], night: false, tree: "pine", trees: 1.5, rock: 0x6c7680,
    relief: (x, z, d, s) => smoothstep(50, 300, d) * (Math.abs(fbm(x / 210, z / 210, s, 4)) * 230 + 14) - smoothstep(60, 0, Math.abs(noise2(x / 420, z / 420, s + 4)) * 260) * smoothstep(70, 150, d) * 70,
  },
  dunes: {
    sky: { top: 0x4a9cc0, horizon: 0xfbeed2, sun: [0.3, 0.8, 0.4], sunColor: 0xfffbe8, sunSize: 0.03, clouds: 0.15, stars: 0 },
    fog: [0xf6e6c6, 160, 1050], sun: 0xfff3d6, power: 3.3, sunDir: [0.55, 0.7, 0.4], ambient: [0xd9e6e6, 0xc79a5c, 1.55],
    land: [0xe5c083, 0xd3a663, 0xb98450, 0xefdcae], runoff: 0xeccf96, sea: { deep: 0x1d7f8c, shallow: 0x5cc0b8, foam: 0xffffff, waves: 0.35, glint: 1, sun: [0.3, 0.8, 0.4] },
    drop: 9, walls: [0xf3f2ea, 0xe57c23], night: false, tree: "palm", trees: 0.35, rock: 0xb98450,
    relief: (x, z, d, s) => { const w = x * 0.8 + z * 0.6 + noise2(x / 160, z / 160, s) * 70; const q = ((w / 95) % 1 + 1) % 1; return smoothstep(26, 120, d) * (q < 0.72 ? q / 0.72 : (1 - q) / 0.28) * 17 * (0.6 + 0.4 * noise2(x / 200, z / 200, s + 2)); },
  },
  moor: {
    sky: { top: 0x6e93a6, horizon: 0xe9dcc4, sun: [0.7, 0.28, 0.3], sunColor: 0xffe9b8, sunSize: 0.036, clouds: 1, stars: 0 },
    fog: [0xdacfba, 130, 900], sun: 0xffe3a8, power: 2.7, sunDir: [0.7, 0.55, 0.3], ambient: [0xb9cbd0, 0x7d5b3a, 1.6],
    land: [0xa8622f, 0x8a7a35, 0x6f6a63, 0x9c855c], runoff: 0xa88f63, sea: { deep: 0x27424a, shallow: 0x4a6a6a, foam: 0xe9e4d6, waves: 0.12 },
    drop: 6, walls: [0x5c6a4e, 0xf3f2ea], night: false, tree: "birch", trees: 1.5, rock: 0x7f7b73,
    relief: (x, z, d, s) => smoothstep(24, 240, d) * (fbm(x / 170, z / 170, s, 3) * 0.6 + 0.35) * 66,
  },
  harbour: {
    sky: { top: 0x0c1734, horizon: 0x33507c, sun: [-0.4, 0.5, -0.6], sunColor: 0xdfe8ff, sunSize: 0.022, clouds: 0.3, stars: 1 },
    fog: [0x26406a, 110, 760], sun: 0xffe2b4, power: 2.1, sunDir: [-0.3, 0.9, -0.35], ambient: [0x7f9bd0, 0x3a4260, 1.35],
    land: [0x59626b, 0x4d565f, 0x4b5057, 0x757a7c], runoff: 0x6d7479, sea: { deep: 0x0d1f39, shallow: 0x22416b, foam: 0xbfd2ee, waves: 0.2, glint: 1.2, sun: [-0.4, 0.5, -0.6] },
    drop: 3.2, walls: [0xf2b92c, 0xf3f2ea, 0xd8402f, 0xf3f2ea], night: true, tree: "crate", trees: 0.5, rock: 0x565d64,
    relief: (x, z, d, s) => -smoothstep(95, 105, d + noise2(x / 130, z / 130, s) * 45) * 16,
  },
  caldera: {
    sky: { top: 0x2b2231, horizon: 0xd0673c, sun: [0.8, 0.13, -0.5], sunColor: 0xffb066, sunSize: 0.055, clouds: 0.75, stars: 0.15 },
    fog: [0x9a5342, 120, 820], sun: 0xffb27a, power: 2.7, sunDir: [0.75, 0.5, -0.45], ambient: [0xb07f86, 0x5a2a20, 1.55],
    land: [0x4b4346, 0x5d4c48, 0x34303a, 0x7c3a28], runoff: 0x6b5a55, sea: { deep: 0x8e1c08, shallow: 0xe8581a, foam: 0xffd36a, waves: 0.15 },
    drop: 6, walls: [0xf2b92c, 0x18272b], night: false, tree: "vent", trees: 0.35, rock: 0x3a363d,
    relief: (x, z, d, s) => smoothstep(110, 330, d) * (95 + fbm(x / 90, z / 90, s, 3) * 42) - (1 - smoothstep(0, 0.16, Math.abs(noise2(x / 190, z / 190, s + 6)))) * smoothstep(34, 60, d) * (1 - smoothstep(130, 200, d)) * 22 + clamp01((d - 25) / 40) * 2,
  },
};
