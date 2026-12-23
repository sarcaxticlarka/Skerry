import type { SeaLook, SkyLook } from "../../engine/world.ts";

export type CargoKind = "crate" | "chest" | "girder" | "barrel" | "bale" | "ice" | "engine" | "piano";
export interface CargoSpec {
  w: number;
  h: number;
  /** Tonnes per square metre of side */
  density: number;
  friction: number;
  round?: boolean;
  name: string;
}
export const CARGO: Record<CargoKind, CargoSpec> = {
  crate: { w: 1.7, h: 1.7, density: 0.35, friction: 0.65, name: "Crate" },
  chest: { w: 2.6, h: 1.3, density: 0.4, friction: 0.65, name: "Tea chest" },
  girder: { w: 5.2, h: 0.55, density: 0.8, friction: 0.5, name: "Girders" },
  barrel: { w: 1.6, h: 1.6, density: 0.4, friction: 0.7, round: true, name: "Barrel" },
  bale: { w: 2.0, h: 1.5, density: 0.14, friction: 0.85, name: "Hay bale" },
  ice: { w: 1.9, h: 1.4, density: 0.42, friction: 0.13, name: "Ice block" },
  engine: { w: 2.2, h: 1.7, density: 0.95, friction: 0.6, name: "Boat engine" },
  piano: { w: 2.3, h: 1.9, density: 0.5, friction: 0.55, name: "Piano" },
};

export interface DockLevel {
  id: string;
  name: string;
  hint: string;
  manifest: CargoKind[];
  /** Width of open deck between the bulwarks, metres */
  deck: number;
  bulwark: number;
  /** How hard the ship fights to stay upright; narrow hulls need more */
  ballast: number;
  /** Pieces that may be lost before the job is called off */
  spare: number;
  /** Seconds until she sails, loaded or not */
  sails?: number;
  /** Swell height in metres, and its period */
  swell: number;
  period: number;
  /** Steady wind and gusts, newtons per square metre of side; positive blows to the right */
  wind: number;
  gust: number;
  look: { sky: SkyLook; sea: SeaLook; fog: number; sun: number; sunPower: number; ambientSky: number; ambientGround: number; ambient: number; hull: number; rain?: boolean };
}

const NOON = {
  sky: { top: 0x3d8fa0, horizon: 0xe9dfc0, sun: [-0.45, 0.42, -0.8], sunColor: 0xfff3cf, sunSize: 0.05, clouds: 1, stars: 0 } as SkyLook,
  sea: { deep: 0x175f66, shallow: 0x2f8783, foam: 0xf3f8ee, waves: 0.12, glint: 0.8, sun: [-0.45, 0.42, -0.8] } as SeaLook,
  fog: 0xdcdcc2, sun: 0xfff0cf, sunPower: 3.0, ambientSky: 0xa9d0d2, ambientGround: 0x7a6d52, ambient: 1.7,
};
const DUSK = {
  sky: { top: 0x3c5a86, horizon: 0xf3a56b, sun: [0.35, 0.12, -0.9], sunColor: 0xffe0a0, sunSize: 0.07, clouds: 1, stars: 0 } as SkyLook,
  sea: { deep: 0x274b66, shallow: 0x56728a, foam: 0xffe3c2, waves: 0.2, glint: 1, sun: [0.35, 0.12, -0.9] } as SeaLook,
  fog: 0xeaa778, sun: 0xffc48a, sunPower: 3.0, ambientSky: 0x92a4cc, ambientGround: 0x6d5057, ambient: 1.7,
};
const GREY = {
  sky: { top: 0x50666f, horizon: 0xb9c4bf, sun: [0, 0.5, -0.8], sunColor: 0xe8ece6, sunSize: 0, clouds: 0.8, stars: 0 } as SkyLook,
  sea: { deep: 0x2b474c, shallow: 0x4b6a6a, foam: 0xe4ebe6, waves: 0.5, glint: 0.2 } as SeaLook,
  fog: 0xaebab5, sun: 0xf0f2ea, sunPower: 1.9, ambientSky: 0xb9cbd0, ambientGround: 0x5a5a50, ambient: 2.0,
};

export const NIGHT = {
  sky: { top: 0x0f2036, horizon: 0x3d5a72, sun: [0.3, 0.42, -0.85], sunColor: 0xf3ecd0, sunSize: 0.045, clouds: 0.5, stars: 1 } as SkyLook,
  sea: { deep: 0x10293a, shallow: 0x2a4f60, foam: 0xbfd2d6, waves: 0.2, glint: 0.9, sun: [0.3, 0.42, -0.85] } as SeaLook,
  fog: 0x2b4560, sun: 0xffe2b0, sunPower: 2.3, ambientSky: 0x6484b4, ambientGround: 0x2b2c38, ambient: 1.05,
};

export const DOCKS: DockLevel[] = [
  { id: "flat-calm", name: "Flat Calm", hint: "Let the swing die, then let go. Lower is gentler.", manifest: ["crate", "crate", "chest", "crate"], deck: 11, bulwark: 0.7, ballast: 1, spare: 2, swell: 0, period: 6, wind: 0, gust: 0, look: { ...NOON, hull: 0xd8402f } },
  { id: "even-keel", name: "Even Keel", hint: "Heavy pieces tip the ship. Balance left against right.", manifest: ["engine", "crate", "engine", "chest", "crate"], deck: 10.5, bulwark: 0.6, ballast: 1, spare: 2, swell: 0.05, period: 6, wind: 0, gust: 0, look: { ...NOON, hull: 0x23579b } },
  { id: "long-iron", name: "Long Iron", hint: "Girders make a second floor. Build it level.", manifest: ["crate", "crate", "girder", "chest", "crate", "girder"], deck: 9, bulwark: 0.6, ballast: 1, spare: 2, swell: 0.08, period: 6.5, wind: 0, gust: 0, look: { ...DUSK, hull: 0x2f6b57 } },
  { id: "barrel-run", name: "Barrel Run", hint: "Barrels roll. Chock them with something square first.", manifest: ["chest", "chest", "barrel", "barrel", "crate", "barrel"], deck: 10.2, bulwark: 0.8, ballast: 1, spare: 2, swell: 0.12, period: 6, wind: 0, gust: 0, look: { ...NOON, hull: 0xe0a021 } },
  { id: "haymaker", name: "Haymaker", hint: "Bales weigh nothing, and it's blowing. Drop upwind of where you want them.", manifest: ["bale", "bale", "crate", "bale", "bale", "crate", "bale"], deck: 9, bulwark: 0.6, ballast: 1, spare: 2, swell: 0.12, period: 5.5, wind: 45, gust: 35, look: { ...DUSK, hull: 0xd8402f } },
  { id: "ice-boat", name: "The Ice Boat", hint: "Ice slides at the slightest tilt. Wall it in.", manifest: ["crate", "crate", "ice", "ice", "chest", "ice", "ice"], deck: 8.6, bulwark: 0.7, ballast: 1.3, spare: 2, swell: 0.14, period: 6, wind: 0, gust: 20, look: { ...GREY, hull: 0x3f8fa8 } },
  { id: "narrowboat", name: "Narrow Beam", hint: "A thin deck and a tall load. Every piece has to be square.", manifest: ["chest", "chest", "crate", "crate", "girder", "chest", "crate"], deck: 7.2, bulwark: 0.5, ballast: 1.8, spare: 2, swell: 0.1, period: 6.5, wind: 0, gust: 0, look: { ...DUSK, hull: 0x23579b } },
  { id: "storm-piano", name: "Storm Piano", hint: "A gale, a swell and a piano. Wait for the ship to come level.", manifest: ["engine", "crate", "chest", "barrel", "girder", "bale", "piano"], deck: 9.6, bulwark: 0.8, ballast: 1.6, spare: 2, swell: 0.2, period: 5, wind: -35, gust: 45, look: { ...GREY, hull: 0x7a3550, rain: true } },
  { id: "coopers-boat", name: "The Cooper's Boat", hint: "Five barrels and two things that don't roll. Pen them in.", manifest: ["crate", "crate", "barrel", "barrel", "barrel", "chest", "barrel"], deck: 9.4, bulwark: 0.9, ballast: 1.2, spare: 2, swell: 0.12, period: 6, wind: 0, gust: 0, look: { ...NOON, hull: 0x7a3550 } },
  { id: "spare-parts", name: "Spare Parts", hint: "Four engines. Every one you land rolls her, so land the next one opposite.", manifest: ["engine", "engine", "girder", "engine", "engine", "crate"], deck: 10, bulwark: 0.6, ballast: 2.3, spare: 2, swell: 0.1, period: 6, wind: 0, gust: 20, look: { ...DUSK, hull: 0xe0a021 } },
  { id: "cold-front", name: "Cold Front", hint: "Ice, and a wind behind it. Wall the downwind side before you start.", manifest: ["chest", "crate", "ice", "ice", "crate", "ice", "bale"], deck: 9.2, bulwark: 0.7, ballast: 1.4, spare: 2, swell: 0.14, period: 5.5, wind: 30, gust: 30, look: { ...GREY, hull: 0x2f6b57, rain: true } },
  { id: "the-orchestra", name: "The Orchestra", hint: "Two pianos, at night, and the hall is waiting. Take your time all the same.", manifest: ["chest", "chest", "piano", "piano", "girder", "bale", "crate", "chest"], deck: 9.8, bulwark: 0.8, ballast: 1.7, spare: 2, swell: 0.16, period: 5.5, wind: -25, gust: 30, look: { ...NIGHT, hull: 0xd8402f } },
];
