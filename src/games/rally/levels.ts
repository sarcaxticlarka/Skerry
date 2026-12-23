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
  {
    id: "causeway", name: "The Causeway", hint: "Flat out over the sands. The corners are few, and you'll reach them quickly.",
    seed: 84, width: 9, hills: 3, weather: "clear",
    road: "S180 L45/90 S130 R60/70 S150 L80/40 S90 R50/85 S160 R85/36 S110 L60/65 S140 L95/34 S120 R55/75 S150",
    surfaces: [[0, "sand"], [0.3, "tarmac"], [0.58, "sand"], [0.84, "tarmac"]],
    limit: 110, quick: 85, fast: 76,
    look: {
      sky: { top: 0x44608f, horizon: 0xf2a878, sun: [-0.5, 0.13, -0.7], sunColor: 0xffdf9e, sunSize: 0.06, clouds: 0.9, stars: 0 },
      sea: { deep: 0x2a5470, shallow: 0x7f97a0, foam: 0xffeed8, waves: 0.2, sun: [-0.5, 0.13, -0.7], glint: 1 },
      fog: 0xecae84, fogNear: 110, fogFar: 560, sun: 0xffc890, sunPower: 3, ambientSky: 0x9fb0d4, ambientGround: 0x8a6d58, ambient: 1.7,
      grass: 0x9a9a4e, grassDry: 0xd8b878, rock: 0x8f8580,
    },
  },
  {
    id: "goat-track", name: "Goat Track", hint: "Narrow, steep and never straight. Slow in, and leave the wheel alone over the crests.",
    seed: 97, width: 6.8, hills: 15, weather: "clear",
    road: "S100 L100/26 S40 R110/25 S50J L60/36 S30 R95/28 S40 L120/24 S60 R70/34 S90J R40/50 S30 L105/26 S40 R90/30 S50 L55/40 S90J R60/38 S80",
    surfaces: [[0, "gravel"]],
    limit: 108, quick: 83, fast: 73,
    look: {
      sky: { top: 0x4c8fb0, horizon: 0xe4ead2, sun: [0.6, 0.55, 0.3], sunColor: 0xfffbe8, sunSize: 0.03, clouds: 1, stars: 0 },
      sea: { deep: 0x215f70, shallow: 0x4c979c, foam: 0xf4fbf4, waves: 0.45, sun: [0.6, 0.55, 0.3], glint: 0.8 },
      fog: 0xdce4d0, fogNear: 90, fogFar: 460, sun: 0xfff3d6, sunPower: 3, ambientSky: 0xb0d0da, ambientGround: 0x66604a, ambient: 1.7,
      grass: 0x6f8f45, grassDry: 0x9c8a4c, rock: 0x7c7a76,
    },
  },
  {
    id: "white-out", name: "White-out", hint: "Snow falling on snow, and no telling where the road ends. The notes know.",
    seed: 112, width: 8.6, hills: 9, weather: "snow",
    road: "S110 R70/50 S60 L85/42 S70 L45/75 S50 R95/40 S80 L60/55 S50J R50/65 S60 R90/42 S50 L110/38 S70 R60/55 S60 L70/48 S100",
    surfaces: [[0, "snow"], [0.45, "tarmac"], [0.6, "snow"]],
    limit: 130, quick: 100, fast: 90,
    look: {
      sky: { top: 0xb4c0cc, horizon: 0xdbe1e6, sun: [0.3, 0.4, 0.7], sunColor: 0xf6f8fa, sunSize: 0.04, clouds: 0, stars: 0 },
      sea: { deep: 0x5f7688, shallow: 0x8698a6, foam: 0xf2f6f9, waves: 0.4 },
      fog: 0xd6dde3, fogNear: 18, fogFar: 150, sun: 0xf4f6fa, sunPower: 1.6, ambientSky: 0xcdd9e6, ambientGround: 0x98a2b0, ambient: 2.2,
      grass: 0xe6ecf1, grassDry: 0xccd5dd, rock: 0x747a84,
    },
  },
  {
    id: "round-the-houses", name: "Round the Houses", hint: "The longest stage on the island: every surface, every kind of corner, and the sun going down.",
    seed: 131, width: 7.8, hills: 11, weather: "clear",
    road: "S130 R60/50 S70 L90/34 S100J L45/65 S50 R100/30 S80 R50/60 S60 L80/38 S120 L60/50 S50 R110/28 S90J L70/42 S60 L50/70 S130 R85/34 S50 R60/48 S100J L95/32 S60 R70/40 S70 L55/60 S140",
    surfaces: [[0, "tarmac"], [0.18, "gravel"], [0.46, "sand"], [0.62, "gravel"], [0.85, "tarmac"]],
    limit: 158, quick: 122, fast: 110,
    look: {
      sky: { top: 0x34406f, horizon: 0xe88a62, sun: [0.55, 0.1, -0.6], sunColor: 0xffd08a, sunSize: 0.07, clouds: 1, stars: 0.1 },
      sea: { deep: 0x213d5c, shallow: 0x5a6a86, foam: 0xffdcc0, waves: 0.35, sun: [0.55, 0.1, -0.6], glint: 1 },
      fog: 0xd98e70, fogNear: 80, fogFar: 460, sun: 0xffb274, sunPower: 2.9, ambientSky: 0x8a94c4, ambientGround: 0x6a4c4a, ambient: 1.7,
      grass: 0x7d8444, grassDry: 0xb98a4a, rock: 0x7d7274,
    },
  },
];
