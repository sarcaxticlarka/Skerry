import type { SeaLook, SkyLook } from "../../engine/world.ts";

export type Surface = "tarmac" | "gravel" | "sand" | "snow";
export type Weather = "clear" | "rain" | "fog" | "snow";

export interface StageLevel {
  id: string;
  name: string;
  hint: string;
  seed: number;
  /**
   * The road, written the way a co-driver would read it: S<metres> straight, L/R<degrees>/<radius> a corner,
   * J a jump (a sharp crest) in the middle of the straight before it.
   */
  road: string;
  width: number;
  /** Surface from each share of the distance onwards */
  surfaces: [number, Surface][];
  hills: number;
  weather: Weather;
  night?: boolean;
  /** Seconds: finish inside `limit`; the other two earn marks */
  limit: number;
  quick: number;
  fast: number;
  look: {
    sky: SkyLook; sea: SeaLook; fog: number; fogNear: number; fogFar: number;
    sun: number; sunPower: number; ambientSky: number; ambientGround: number; ambient: number;
    grass: number; grassDry: number; rock: number;
  };
}

export const STAGES: StageLevel[] = [
  {
    id: "first-light", name: "First Light", hint: "Lift before the corner, then drive out of it.",
    seed: 11, width: 8.5, hills: 7, weather: "clear",
    road: "S110 L55/60 S50 R70/48 S70 L40/70 R60/55 S90J L75/40 S60 R50/60 S40 R45/45 S100 L60/55 S90",
    surfaces: [[0, "gravel"]],
    limit: 75, quick: 60, fast: 54,
    look: {
      sky: { top: 0x3f86a8, horizon: 0xf6d9a8, sun: [0.5, 0.2, 0.7], sunColor: 0xfff1c9, sunSize: 0.045, clouds: 0.9, stars: 0 },
      sea: { deep: 0x1d6675, shallow: 0x3f98a0, foam: 0xf4fbf4, waves: 0.35, sun: [0.5, 0.2, 0.7], glint: 1 },
      fog: 0xf0d6ab, fogNear: 90, fogFar: 520, sun: 0xffe0a8, sunPower: 3.1, ambientSky: 0x9cc7d6, ambientGround: 0x6b6a45, ambient: 1.7,
      grass: 0x7f9a3e, grassDry: 0xc2a24a, rock: 0x8b8a83,
    },
  },
  {
    id: "peat-cut", name: "Peat Cut", hint: "Jumps. Land straight, with the wheels already pointing where you want to go.",
    seed: 23, width: 7.5, hills: 12, weather: "clear",
    road: "S120J R80/38 S40 L90/34 S110J R45/50 L70/36 S30 R100/30 S130J L50/45 S30 L60/38 R80/34 S100J R40/60 S80",
    surfaces: [[0, "gravel"]],
    limit: 84, quick: 66, fast: 60,
    look: {
      sky: { top: 0x5f8f9e, horizon: 0xdfe6da, sun: [-0.6, 0.5, 0.4], sunColor: 0xffffff, sunSize: 0.03, clouds: 1, stars: 0 },
      sea: { deep: 0x2b5d66, shallow: 0x4f8b8c, foam: 0xf4fbf4, waves: 0.5, sun: [-0.6, 0.5, 0.4], glint: 0.6 },
      fog: 0xd6dfd4, fogNear: 80, fogFar: 430, sun: 0xfff6df, sunPower: 2.8, ambientSky: 0xb5cfd6, ambientGround: 0x5c4a3a, ambient: 1.8,
      grass: 0x8a6f3c, grassDry: 0x6d3f3a, rock: 0x77716a,
    },
  },
  {
    id: "slipway", name: "Slipway", hint: "Tarmac grips, sand drags. Brake while you still have tarmac.",
    seed: 37, width: 8.5, hills: 4, weather: "clear",
    road: "S140 R60/45 S70 L85/30 S50 R70/40 S60 L50/80 S80 L60/60 R90/50 S120 R70/36 S40 L100/28 S50 R60/45 S110",
    surfaces: [[0, "tarmac"], [0.36, "sand"], [0.72, "tarmac"]],
    limit: 88, quick: 69, fast: 62,
    look: {
      sky: { top: 0x2f8fb3, horizon: 0xcfe9e4, sun: [0.3, 0.75, -0.5], sunColor: 0xffffff, sunSize: 0.03, clouds: 0.7, stars: 0 },
      sea: { deep: 0x15808d, shallow: 0x55c0b4, foam: 0xffffff, waves: 0.3, sun: [0.3, 0.75, -0.5], glint: 1 },
      fog: 0xcfe6e2, fogNear: 120, fogFar: 600, sun: 0xfff7e4, sunPower: 3.2, ambientSky: 0xb9dfe6, ambientGround: 0xb39a68, ambient: 1.7,
      grass: 0x93a84c, grassDry: 0xdcc68c, rock: 0xa39d90,
    },
  },
  {
    id: "haar", name: "Haar", hint: "Sea fog. You can't see the corner, so trust the notes.",
    seed: 41, width: 7.5, hills: 9, weather: "fog",
    road: "S100 L90/36 S60 R45/70 S50 R90/32 S40 L60/45 S90J L45/60 S30 R120/28 S70 L80/38 S40 R50/50 L70/34 S50 R60/42 S90",
    surfaces: [[0, "gravel"], [0.55, "tarmac"]],
    limit: 88, quick: 68, fast: 61,
    look: {
      sky: { top: 0xa9bdbd, horizon: 0xc9d4cf, sun: [0.2, 0.4, 0.8], sunColor: 0xf2f5ee, sunSize: 0.05, clouds: 0, stars: 0 },
      sea: { deep: 0x6d8b8c, shallow: 0x8fa9a7, foam: 0xe9f0ec, waves: 0.2 },
      fog: 0xc3cfca, fogNear: 12, fogFar: 105, sun: 0xf5f3e4, sunPower: 1.5, ambientSky: 0xd3dedb, ambientGround: 0x7a7a63, ambient: 2.3,
      grass: 0x74834a, grassDry: 0xa09057, rock: 0x7f827c,
    },
  },
  {
    id: "hoarfrost", name: "Hoarfrost", hint: "Hardly any grip. Turn early, wait, and be gentle.",
    seed: 58, width: 9, hills: 8, weather: "snow",
    road: "S110 R50/65 S50 L70/50 S80 R80/42 L50/60 S60 L90/45 S50 R60/60 S100J R70/50 S40 L110/40 S60 R50/60 S100",
    surfaces: [[0, "snow"]],
    limit: 110, quick: 88, fast: 79,
    look: {
      sky: { top: 0x7f9fc0, horizon: 0xf3dfe0, sun: [-0.7, 0.16, 0.5], sunColor: 0xffe9dc, sunSize: 0.04, clouds: 0.8, stars: 0 },
      sea: { deep: 0x2d4a63, shallow: 0x537690, foam: 0xf6fbff, waves: 0.3, sun: [-0.7, 0.16, 0.5], glint: 0.8 },
      fog: 0xe6dde2, fogNear: 60, fogFar: 380, sun: 0xffdcc4, sunPower: 2.5, ambientSky: 0xa9c0e0, ambientGround: 0x8f9bb5, ambient: 1.9,
      grass: 0xe4ebf0, grassDry: 0xc9d3dc, rock: 0x6d727c,
    },
  },
  {
    id: "last-ferry", name: "Last Ferry", hint: "Night, rain and every surface on the island. The boat won't wait.",
    seed: 73, width: 7.5, hills: 10, weather: "rain", night: true,
    road: "S120 L70/42 S60 R90/34 S90J L50/50 R60/40 S50 L110/30 S80 R45/60 S40 R80/36 S110J L60/45 S50 L80/38 R100/32 S70 L45/55 S60 R70/40 S130",
    surfaces: [[0, "tarmac"], [0.24, "gravel"], [0.62, "sand"], [0.78, "tarmac"]],
    limit: 114, quick: 90, fast: 80,
    look: {
      sky: { top: 0x0b1730, horizon: 0x2a4358, sun: [0.4, 0.45, 0.6], sunColor: 0xdfe9f5, sunSize: 0.028, clouds: 0.25, stars: 0.4 },
      sea: { deep: 0x0c2233, shallow: 0x1c3d50, foam: 0x9fb9c8, waves: 0.6, sun: [0.4, 0.45, 0.6], glint: 0.7 },
      fog: 0x1c3041, fogNear: 30, fogFar: 260, sun: 0x9dbbe0, sunPower: 0.75, ambientSky: 0x3f5f85, ambientGround: 0x1f2a2e, ambient: 1.25,
      grass: 0x5d7a45, grassDry: 0x7c7a48, rock: 0x6d757c,
    },
  },
];
