import type { StageLevel, Surface, Weather } from "../rally/levels.ts";
import { STAGES } from "../rally/levels.ts";

export type Side = "drop" | "slope" | "wall";
export interface TrailLevel {
  id: string;
  name: string;
  hint: string;
  seed: number;
  /**
   * The trail as you would tell it to somebody: S<metres> straight, L/R<degrees>/<radius> a bend, then its slope in
   * per cent. After that J a kicker, T a fallen trunk to hop, K stones to weave through, B a bottle, C a cairn.
   */
  trail: string;
  width: number;
  surfaces: [number, Surface][];
  /** Height of the lowest point above the sea */
  base: number;
  /** How rough the mountain is, and how far from the trail it starts to fall away */
  crags: number;
  edge: number;
  weather: Weather;
  night?: boolean;
  trees: number;
  /** Metres above the sea at which the snow lies */
  snowline?: number;
  /** Other riders, by how strong they are: 1 is about as good as anyone gets */
  riders?: number[];
  /** Metres the others have on you at the start: somebody to catch */
  ahead?: number;
  /** From each share of the way on, what is on the left and on the right. Without it both fall away evenly */
  sides?: [number, Side, Side][];
  /** A single line worn into the grass instead of a made path, and its colour */
  line?: number;
  /** Overskerry hangs above it */
  town?: boolean;
  limit: number;
  fast: number;
  look: StageLevel["look"];
}

const look = (i: number, over: Partial<StageLevel["look"]> = {}): StageLevel["look"] => ({ ...STAGES[i].look, ...over });

/** High on a ridge on a clear day: blue haze, and a very long way down */
const HIGH: StageLevel["look"] = {
  sky: { top: 0x2f78c4, horizon: 0xcfe4ee, sun: [0.45, 0.62, 0.35], sunColor: 0xfffbe8, sunSize: 0.035, clouds: 0.9, stars: 0 },
  sea: { deep: 0x2f6f8f, shallow: 0x5fa3ae, foam: 0xf4fbf4, waves: 0.2, sun: [0.45, 0.62, 0.35], glint: 0.6 },
  fog: 0xb9d5e4, fogNear: 130, fogFar: 1350, sun: 0xfff4da, sunPower: 3.3, ambientSky: 0xb4d3ea, ambientGround: 0x77784e, ambient: 1.6,
  grass: 0x76a044, grassDry: 0xa8a852, rock: 0xb3a58c,
};

export const TRAILS: TrailLevel[] = [
  {
    id: "the-spine", name: "The Spine", hint: "Down the ridge, after the rider in front. Brake before the bend, and don't look up.",
    seed: 101, width: 3.4, base: 78, crags: 6, edge: 20, weather: "clear", trees: 0.7, surfaces: [[0, "gravel"]], riders: [0.4], ahead: 22, line: 0xb98f5f, town: true,
    sides: [[0, "drop", "slope"], [0.36, "slope", "drop"], [0.66, "drop", "slope"]],
    trail: "S80-7 L40/64-10 S90-13 R55/52-11 S90-15J L65/44-10 S110-15 R60/46-10 S60+3 L45/52-9 S110-16J R50/52-11 S90-12 S60-4",
    limit: 125, fast: 70, look: HIGH,
  },
  {
    id: "harbour-hill", name: "Harbour Hill", hint: "Hold sprint for the steep part, then let your legs come back.",
    seed: 5, width: 3.8, base: 4, crags: 7, edge: 34, weather: "clear", trees: 0.35, surfaces: [[0, "tarmac"], [0.45, "gravel"]],
    trail: "S90 L50/40+3 S70+5 R70/34+6 S60+10B L80/30+8 S80+3 R60/36+12 S60+12C L90/28+6 S70+4 R50/40+10 S80+14 S50+2",
    limit: 170, fast: 91, look: look(0, { fogFar: 760 }),
  },
  {
    id: "the-zigzags", name: "The Zigzags", hint: "Hairpins all the way up. The bends are flatter, so breathe there.",
    seed: 12, width: 3.4, base: 9, crags: 9, edge: 30, weather: "clear", trees: 0.8, surfaces: [[0, "gravel"]],
    trail: "S70+4 L90/20+4 S90+11 R180/15+4 S110+13B L180/15+4 S100+9 R180/15+3 S120+15C L180/15+4 S90+8B R180/15+3 S110+16 L90/20+5 S70+3",
    limit: 260, fast: 147, look: look(2, { fogFar: 820, grass: 0x7f9a48, grassDry: 0xb8a55a }),
  },
  {
    id: "chalk-drop", name: "Chalk Drop", hint: "Rock at one elbow, air at the other. Look at the gap, not the wall.",
    seed: 113, width: 3.2, base: 60, crags: 9, edge: 20, weather: "clear", trees: 0.5, surfaces: [[0, "gravel"]], riders: [0.62], ahead: 18, line: 0xcfb48a,
    sides: [[0, "wall", "drop"], [0.3, "slope", "drop"], [0.46, "drop", "wall"], [0.74, "drop", "drop"]],
    trail: "S70-9 R65/42-12 S90-17 L75/36-10 S100-18J R85/32-10 S80-15T L60/42-12 S110-19 R70/36-10 S90-15J L80/32-10 S110-17 S60-5",
    limit: 125, fast: 72, look: { ...HIGH, rock: 0xd9cfb8, grass: 0x7fa04c, grassDry: 0xb5ac5e },
  },
  {
    id: "free-fall", name: "Free Fall", hint: "All downhill. Brake before the bend, never in it.",
    seed: 21, width: 3.6, base: 6, crags: 10, edge: 28, weather: "clear", trees: 0.6, surfaces: [[0, "gravel"]],
    trail: "S60-3 S90-11 L80/26-8 S100-12J R130/20-6 S80-14 L60/38-10 S110-12J R90/24-6C S70-15 L180/17-5 S120-13J R180/17-5 S90-10 L70/34-12 S110-11J S60-3",
    limit: 135, fast: 89, look: look(1, { fogFar: 780 }),
  },
  {
    id: "windfall", name: "Windfall", hint: "The gale brought trees down. Hop the trunks, or stop dead.",
    seed: 34, width: 3.2, base: 5, crags: 8, edge: 32, weather: "clear", trees: 1.7, surfaces: [[0, "gravel"]],
    trail: "S80+2 L60/34+5 S80+4T R90/26+6 S90+8T L70/30+4 S60-6T S50-8 R80/28-5C S90+7TB L110/22+9 S70+10T R60/36+3 S100-9T L70/30-10 S90-7T R50/40+4 S80+6T S60",
    limit: 185, fast: 105, look: look(0, { sky: { top: 0x55829a, horizon: 0xe9dcc0, sun: [-0.5, 0.35, 0.6], sunColor: 0xfff1d6, sunSize: 0.035, clouds: 1, stars: 0 }, grass: 0x6d8440, grassDry: 0x9a7f42, fog: 0xdcd5bd }),
  },
  {
    id: "sheep-gate", name: "Sheep Gate", hint: "Wide, green and very quick. The sheep were here first.",
    seed: 127, width: 4, base: 66, crags: 5, edge: 20, weather: "clear", trees: 0.25, surfaces: [[0, "gravel"]], riders: [0.7, 0.55], ahead: 20, line: 0xa9835a,
    sides: [[0, "slope", "slope"], [0.3, "drop", "slope"], [0.6, "slope", "drop"]],
    trail: "S110-10 L50/70-12 S130-17J R45/80-13 S120-18 L70/50-11 S90-14K R60/60-12 S140-20J L55/60-12 S120-16 R70/46-10 S100-13 S60-4",
    limit: 130, fast: 74, look: { ...HIGH, grass: 0x74a344, grassDry: 0x9fb254 },
  },
  {
    id: "scree", name: "Scree", hint: "Stones on the path. Pick the gap early and look where you want to go.",
    seed: 47, width: 3.8, base: 12, crags: 14, edge: 22, weather: "clear", trees: 0.05, surfaces: [[0, "gravel"]],
    trail: "S70+3 R60/34+6 S100+8K L120/20+5 S90+11KB R90/26+4 S60+2 L70/30-7 S110-8K R180/16-4C S90-10K L100/24-6 S80+9K R70/30+12B S70+13 L60/36+3 S110-6K S60",
    limit: 210, fast: 121, look: look(1, { grass: 0x8d8a62, grassDry: 0xa39a7c, rock: 0x84807a, fogFar: 700 }),
  },
  {
    id: "club-run", name: "Club Run", hint: "Five of you. Sit behind somebody and they break the wind for you.",
    seed: 58, width: 5.4, base: 5, crags: 7, edge: 36, weather: "clear", trees: 0.5, surfaces: [[0, "tarmac"]], riders: [0.62, 0.7, 0.78, 0.86],
    trail: "S130 L60/50+2 S120+3 R70/44+1B S110+6 L90/34+8 S90+9 R80/38+3C S140-7 L70/46-8 S130-5 R90/36 S120+1B L60/50+4 S100+10 S140+1",
    limit: 200, fast: 121, look: look(2, { fogFar: 900 }),
  },
  {
    id: "red-dust", name: "Red Dust", hint: "Three of you, no rain for a month, and you're at the back. Get out of the dust.",
    seed: 139, width: 3.6, base: 58, crags: 10, edge: 20, weather: "clear", trees: 0.3, surfaces: [[0, "gravel"]], riders: [0.66, 0.8], ahead: 16, line: 0xc27a4c,
    sides: [[0, "slope", "drop"], [0.4, "wall", "drop"], [0.62, "drop", "slope"]],
    trail: "S80-9 R70/40-12 S90-16J L85/32-11 S80-14K R90/30-10 S110-18J L70/38-12 S70+3 R60/40-10 S120-20J L90/30-10 S90-15J R65/40-12 S100-14 S60-4",
    limit: 135, fast: 82, look: { ...look(1), sky: { top: 0x3f6f9c, horizon: 0xf6cf9a, sun: [-0.5, 0.3, 0.6], sunColor: 0xffe6b8, sunSize: 0.045, clouds: 0.8, stars: 0 }, fog: 0xefcda2, fogNear: 120, fogFar: 1300, sun: 0xffdca6, sunPower: 3.2, grass: 0xa08a4a, grassDry: 0xb8743f, rock: 0xa5735a },
  },
  {
    id: "knife-edge", name: "Knife Edge", hint: "A ridge in the cloud, with nothing on either side of it.",
    seed: 63, width: 2.8, base: 58, crags: 5, edge: 5, weather: "fog", trees: 0, surfaces: [[0, "gravel"]],
    trail: "S70+4 L50/40+6 S70+9 R70/30+5 S80+3J L80/26-4 S70-9 R60/34-6C S80+8K L70/30+12B S60+13 R90/24+4 S90-8T L60/36-10 S80-6J R70/30+5 S70+9 S50+2",
    limit: 180, fast: 95, look: look(3, { fogNear: 16, fogFar: 150, grass: 0x78865a }),
  },
  {
    id: "night-post", name: "Night Post", hint: "Rain, a lamp, and the last letters for the lighthouse.",
    seed: 71, width: 3.8, base: 6, crags: 11, edge: 26, weather: "rain", night: true, trees: 0.9, surfaces: [[0, "tarmac"], [0.3, "gravel"]],
    trail: "S90+1 R70/36+5 S80+9 L110/22+7 S70+4T R90/26+10B S80+13 L180/16+4C S110+8K R140/18+5 S70-9 L80/28-10T S90-6J R70/30+8B S80+14 L90/26+6 S90+11T S60+2",
    limit: 225, fast: 127, look: look(5, { fogFar: 300 }),
  },
  {
    id: "white-shoulder", name: "White Shoulder", hint: "Snow above the tree line. Turn gently and brake twice as early.",
    seed: 83, width: 3.8, base: 24, crags: 13, edge: 24, weather: "snow", trees: 0.3, surfaces: [[0, "gravel"], [0.22, "snow"]],
    trail: "S80+5 L90/28+8 S90+11B R180/17+4 S100+12 L100/24+7 S70+6C R70/34+3 S110-8J L90/30-7 S90-10 R180/19-4 S80-7K L70/34+6B S90+12 R80/28+9 S80+5 S60",
    limit: 240, fast: 138, look: look(4, { fogFar: 620 }),
  },
  {
    id: "the-old-man", name: "The Old Man", hint: "The whole mountain: up one side, over the top, down the other.",
    seed: 97, width: 3.6, base: 7, crags: 14, edge: 24, weather: "clear", trees: 0.6, snowline: 74, surfaces: [[0, "tarmac"], [0.18, "gravel"], [0.42, "snow"], [0.6, "gravel"]], riders: [0.76, 0.92],
    trail: "S100+3 L80/30+6 S90+10T R180/16+4 S110+13B L180/16+4 S100+11K R180/16+3C S120+15 L180/16+5 S90+11B R90/26+7 S70+13 L60/36+2C S90-7J R90/26-8 S100-11T L180/17-5 S110-12J R180/17-5 S90-9K L90/28-7 S120-10J S80-2",
    limit: 320, fast: 198, look: look(0, { fogFar: 800, sky: { top: 0x2f5f94, horizon: 0xf4c79b, sun: [-0.6, 0.18, 0.7], sunColor: 0xffe3b4, sunSize: 0.05, clouds: 0.8, stars: 0 }, fog: 0xebc6a0 }),
  },
  {
    id: "overskerry", name: "Overskerry", hint: "The long way down, at sunset, with the whole town hanging over you.",
    seed: 151, width: 3.2, base: 84, crags: 8, edge: 20, weather: "clear", trees: 0.6, surfaces: [[0, "gravel"]], riders: [0.78, 0.92], ahead: 14, line: 0xb98f5f, town: true,
    sides: [[0, "drop", "drop"], [0.22, "wall", "drop"], [0.4, "slope", "drop"], [0.58, "drop", "wall"], [0.78, "drop", "drop"]],
    trail: "S80-7 L60/44-11 S100-17J R80/34-10 S90-15 L90/30-9 S110-18T R70/38-11 S80-13K L50/50-10 S60+6 R75/36-10 S120-20J L85/32-10 S90-14 R90/30-10 S110-18J L60/44-12 S90-15K R70/40-10 S130-19J S70-4",
    limit: 190, fast: 113, look: { ...HIGH, sky: { top: 0x35508c, horizon: 0xf7b483, sun: [0.5, 0.2, 0.7], sunColor: 0xffdfa8, sunSize: 0.055, clouds: 0.9, stars: 0.1 }, fog: 0xeeb08c, sun: 0xffc48c, sunPower: 3, ambientSky: 0x9aa6d8, ambientGround: 0x8a6a58, grass: 0x78964a, grassDry: 0xb59a52 },
  },
];
