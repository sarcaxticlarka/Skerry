import type { SeaLook, SkyLook } from "../../engine/world.ts";

/** Boxes are [left, bottom, width, height] in metres, y up. A row is [left, bottom, width], one metre thick. */
export type Box = [number, number, number, number];
export type Row = [number, number, number];
export type Spot = [number, number];

export interface Mover {
  at: Spot;
  w: number;
  /** Slides from `at` to `at + by` and back */
  by: Spot;
  period: number;
  phase?: number;
}
export interface Vent {
  at: Spot;
  h: number;
  period: number;
  /** Seconds of each period it blows */
  on: number;
  phase?: number;
}
export interface Wind {
  box: Box;
  /** Sideways push, m/s */
  x: number;
  /** 1 lifts */
  up?: number;
  /** Blows for the first 60% of each period; always when missing */
  period?: number;
}

export interface TowerLevel {
  id: string;
  name: string;
  hint: string;
  size: Spot;
  start: Spot;
  goal: Spot;
  solid: Box[];
  planks?: Row[];
  crumble?: Row[];
  spikes?: Row[];
  springs?: Spot[];
  lamps: Spot[];
  cans: Spot[];
  movers?: Mover[];
  vents?: Vent[];
  wind?: Wind[];
  /** Metres per second the sea rises */
  tide?: number;
  /** The sea speeds up with you and one fall ends it: the tower that has no end */
  chase?: boolean;
  /** Seconds for the third mark */
  quick: number;
  indoors: boolean;
  look: { sky: SkyLook; sea: SeaLook; fog: number; stone: number; back: number; ambientSky: number; ambientGround: number; ambient: number; moon: number };
}

const NIGHT = {
  sky: { top: 0x101d3f, horizon: 0x41608a, sun: [-0.35, 0.42, -0.8], sunColor: 0xf4f0d8, sunSize: 0.06, clouds: 0.3, stars: 1 } as SkyLook,
  sea: { deep: 0x12264a, shallow: 0x24457a, foam: 0xbfd3e6, waves: 0.3, glint: 1, sun: [-0.35, 0.42, -0.8] } as SeaLook,
  fog: 0x2c4470, stone: 0x6b7fa3, back: 0x2f4470, ambientSky: 0x6d8cc4, ambientGround: 0x2a3560, ambient: 1.5, moon: 0xa9c4f0,
};
const VIOLET = {
  ...NIGHT,
  sky: { ...NIGHT.sky, top: 0x23183f, horizon: 0x8a5273, sun: [0.4, 0.3, -0.85], sunColor: 0xffe3c0 } as SkyLook,
  fog: 0x5a3c62, stone: 0x86769c, back: 0x4a3a66, ambientSky: 0x9a82c4, ambientGround: 0x4a2f50, moon: 0xe0b0c8,
};
const GREEN = {
  ...NIGHT,
  sky: { ...NIGHT.sky, top: 0x0d2a35, horizon: 0x3f7f7a, sun: [0.2, 0.5, -0.8] } as SkyLook,
  sea: { ...NIGHT.sea, deep: 0x0f3440, shallow: 0x226069 } as SeaLook,
  fog: 0x255458, stone: 0x6a918e, back: 0x2a5256, ambientSky: 0x6fb0ac, ambientGround: 0x1f4046, moon: 0xb0e0d4,
};

export const TOWERS: TowerLevel[] = [
  {
    id: "low-water", name: "Low Water", hint: "Hold jump to go higher. Tap it to hop.",
    size: [80, 20], start: [3, 3], goal: [75, 6],
    solid: [[0, 0, 16, 3], [19, 0, 10, 3], [24, 3, 5, 2], [32, 0, 9, 4], [42, 0, 6, 8], [52, 0, 12, 5], [57, 5, 2, 2], [67, 0, 13, 6]],
    planks: [[34, 5, 3], [38, 6, 3], [48, 6, 3]],
    lamps: [[14, 3], [33, 4], [45, 8], [62, 5]],
    cans: [[26, 7], [39.5, 9.5], [50, 9.5], [58, 9.3], [65.5, 8]],
    quick: 22, indoors: false, look: NIGHT,
  },
  {
    id: "stairwell", name: "The Stairwell", hint: "Jump at a wall, then jump again off it.",
    size: [24, 52], start: [4, 2], goal: [19, 44],
    solid: [[0, 0, 2, 52], [22, 0, 2, 52], [0, 0, 24, 2], [15, 8, 7, 1], [2, 11, 5, 1], [5, 14, 1, 9], [6, 22, 5, 1], [18, 28, 1, 9], [13, 36, 5, 1], [12, 43, 10, 1]],
    planks: [[6, 3, 4], [12, 5, 4], [10, 9, 3], [13, 23, 3], [18, 25, 4], [8, 37, 3], [3, 39, 3], [7, 41, 3]],
    lamps: [[19, 9], [8, 23], [15, 37]],
    cans: [[13.5, 8.2], [3.5, 19], [11.5, 26], [20.5, 33], [4, 42.5]],
    quick: 27, indoors: true, look: VIOLET,
  },
  {
    id: "rotten-boards", name: "Rotten Boards", hint: "Pale boards give way under you. Keep moving.",
    size: [92, 22], start: [3, 4], goal: [87, 13],
    solid: [[0, 0, 10, 4], [10, 0, 12, 1], [22, 0, 8, 5], [30, 0, 10, 1], [40, 0, 6, 11], [46, 0, 16, 2], [62, 0, 8, 7], [70, 0, 3, 10], [73, 0, 8, 1], [81, 0, 11, 13]],
    crumble: [[11, 3, 3], [16, 3, 4], [31, 5, 2], [34, 7, 2], [37, 9, 2], [48, 9, 2], [52, 8, 2], [56, 8, 2], [68, 8, 2], [75, 10, 2], [78, 11, 2]],
    spikes: [[10, 1, 12], [30, 1, 10], [46, 2, 16], [65, 7, 2], [73, 1, 8]],
    lamps: [[25, 5], [43, 11], [63, 7], [71.5, 10]],
    cans: [[14.9, 6], [35, 11], [54, 11], [66, 10.2], [79, 14.6]],
    quick: 24, indoors: false, look: GREEN,
  },
  {
    id: "crosswind", name: "Crosswind", hint: "Ride the wind. The streaks show which way it blows.",
    size: [96, 32], start: [3, 4], goal: [91, 20],
    solid: [[0, 0, 12, 4], [19, 0, 9, 4], [34, 0, 8, 12], [54, 0, 8, 12], [66, 0, 10, 17], [84, 0, 12, 20]],
    planks: [[44, 11, 3], [49, 11, 3], [62, 14, 3]],
    springs: [[59, 12]],
    lamps: [[21, 4], [37, 12], [56, 12], [69, 17]],
    cans: [[15.5, 8], [31, 16], [48, 14.5], [59.5, 18], [80, 23]],
    wind: [{ box: [11, 2, 12, 14], x: 5 }, { box: [28, 0, 6, 17], x: 0, up: 1 }, { box: [42, 8, 13, 14], x: -3 }, { box: [76, 0, 8, 24], x: 0, up: 1, period: 3 }],
    quick: 24, indoors: false, look: NIGHT,
  },
  {
    id: "engine-room", name: "Engine Room", hint: "Steam hisses before it blows. Count it, then go.",
    size: [100, 30], start: [3, 4], goal: [96, 20],
    solid: [[0, 0, 10, 4], [22, 0, 8, 4], [35, 0, 8, 12], [62, 0, 13, 14], [75, 0, 6, 20], [91, 0, 9, 20]],
    springs: [[73, 14]],
    lamps: [[24, 4], [37, 12], [64, 14], [77, 20]],
    cans: [[16, 7], [32.5, 14], [51.5, 16.5], [68.8, 17], [87, 23]],
    movers: [
      { at: [11, 3], w: 3, by: [7, 0], period: 5 }, { at: [31, 3], w: 3, by: [0, 8], period: 5 },
      { at: [44, 11], w: 3, by: [5, 0], period: 4.4 }, { at: [53, 13], w: 3, by: [5, 0], period: 4.4, phase: 0.5 },
      { at: [82, 19], w: 3, by: [5, 0], period: 4 },
    ],
    vents: [{ at: [27, 4], h: 4.5, period: 2.6, on: 1.2 }, { at: [40, 12], h: 4.5, period: 2.6, on: 1.2, phase: 0.5 }, { at: [67, 14], h: 4.5, period: 2.4, on: 1.1 }, { at: [70, 14], h: 4.5, period: 2.4, on: 1.1, phase: 0.5 }],
    quick: 38, indoors: true, look: VIOLET,
  },
  {
    id: "spring-tide", name: "Spring Tide", hint: "The sea is coming up the stairs. Don't look down.",
    size: [26, 74], start: [4, 2], goal: [13, 65],
    solid: [[0, 0, 2, 74], [24, 0, 2, 74], [0, 0, 26, 2], [18, 7, 6, 1], [2, 13, 4, 1], [5, 16, 1, 8], [6, 23, 5, 1], [21, 25, 3, 1], [12, 35, 6, 1], [2, 40, 3, 1], [15, 54, 9, 1], [20, 57, 1, 8], [11, 64, 9, 1]],
    planks: [[6, 3, 4], [12, 5, 4], [5, 46, 4]],
    crumble: [[14, 9, 2], [10, 11, 2], [7, 12, 2], [9, 37, 2], [6, 39, 2]],
    springs: [[3, 41]],
    lamps: [[21, 8], [3, 14], [9, 24], [22.5, 26], [15, 36], [17, 55]],
    cans: [[11, 14.6], [3.5, 21], [19.5, 34], [7, 49.5], [22.5, 62]],
    movers: [{ at: [12, 23], w: 3, by: [5, 0], period: 4 }, { at: [11, 46], w: 3, by: [0, 8], period: 4.6 }],
    vents: [{ at: [13, 36], h: 3.5, period: 2.4, on: 0.9 }],
    wind: [{ box: [18, 27, 3, 11], x: 0, up: 1 }],
    tide: 0.85, quick: 40, indoors: true, look: GREEN,
  },
  {
    id: "long-way-down", name: "The Long Way Down", hint: "Press jump again in the air, and hold: the brolly carries you past the spikes.",
    size: [30, 64], start: [4, 58], goal: [25, 2],
    solid: [[0, 0, 2, 64], [28, 0, 2, 64], [0, 0, 30, 2], [2, 56, 9, 2], [9, 46, 19, 1], [2, 34, 14, 1], [14, 23, 14, 1], [18, 10, 4, 1]],
    spikes: [[12, 47, 6], [2, 35, 6], [14, 24, 4], [25, 24, 3], [2, 2, 17]],
    lamps: [[25, 47], [13, 35], [20, 24]],
    cans: [[15, 55], [13.5, 51], [4, 41], [24, 32], [12, 20]],
    movers: [{ at: [4, 12], w: 3, by: [7, 0], period: 4.6 }],
    vents: [{ at: [22, 24], h: 3.5, period: 2.6, on: 1 }],
    wind: [{ box: [17, 25, 11, 8], x: -2.5 }],
    quick: 30, indoors: true, look: VIOLET,
  },
  {
    id: "tide-mill", name: "The Tide Mill", hint: "Nothing here stays still for long. Look at the next two things, not the next one.",
    size: [106, 34], start: [3, 4], goal: [100, 26],
    solid: [[0, 0, 10, 4], [24, 0, 7, 10], [37, 0, 6, 16], [61, 0, 11, 17], [87, 0, 19, 21], [96, 21, 10, 5]],
    planks: [[91, 23, 3]],
    crumble: [[12, 5, 2], [16, 7, 2], [20, 8, 2], [74, 18, 2], [78, 19, 2], [83, 20, 2]],
    lamps: [[27, 10], [39, 16], [63, 17], [89, 21]],
    cans: [[17, 10.5], [34, 21], [50, 18.5], [69.5, 20.5], [94.5, 27]],
    movers: [{ at: [44, 15], w: 3, by: [5, 0], period: 4.6 }, { at: [55, 12], w: 3, by: [0, 6], period: 4.2 }],
    vents: [{ at: [66, 17], h: 4.5, period: 2.4, on: 1 }, { at: [69, 17], h: 4.5, period: 2.4, on: 1, phase: 0.5 }],
    wind: [{ box: [31, 0, 6, 20], x: 0, up: 1, period: 3 }, { box: [72, 12, 14, 14], x: -2 }],
    quick: 32, indoors: false, look: GREEN,
  },
  {
    id: "the-great-light", name: "The Great Light", hint: "Everything, from the bottom to the top, with the sea behind you.",
    size: [28, 90], start: [4, 2], goal: [23, 77],
    solid: [[0, 0, 2, 90], [26, 0, 2, 90], [0, 0, 28, 2], [18, 7, 8, 1], [2, 13, 6, 1], [20, 22, 6, 1], [9, 33, 7, 1], [5, 36, 1, 8], [6, 43, 5, 1], [21, 57, 5, 1], [2, 64, 5, 1], [19, 76, 7, 1]],
    planks: [[6, 3, 4], [12, 5, 4], [7, 18, 4], [15, 60, 4], [9, 62, 4], [5, 70, 4]],
    crumble: [[14, 9, 2], [10, 11, 2], [17, 55, 2], [11, 72, 2], [15, 74, 2]],
    springs: [[6, 14], [2, 65]],
    lamps: [[23, 8], [3.5, 14], [23, 23], [12, 34], [9, 44], [24, 58], [5, 65]],
    cans: [[13, 13.5], [9, 21.5], [17.5, 32], [3.5, 42], [14.5, 56], [16, 77.5]],
    movers: [{ at: [13, 19], w: 3, by: [4, 0], period: 4 }, { at: [13, 43], w: 3, by: [0, 9], period: 4.6 }],
    vents: [{ at: [10, 34], h: 3.5, period: 2.4, on: 0.9 }],
    wind: [{ box: [16, 24, 3, 12], x: 0, up: 1 }],
    tide: 0.9, quick: 54, indoors: true, look: NIGHT,
  },
];
