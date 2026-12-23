import { clamp, lerp } from "../../engine/math.ts";
import { planSpeeds } from "../gp/driver.ts";
import { ALL_AIDS, STOCK, type CarClass } from "../gp/spec.ts";
import { Track } from "../gp/track.ts";

/** What the cars, their parts and their paint are. Plain data and sums: nothing here draws or drives */
export type CarId = "pip" | "tern" | "gannet" | "bulwark" | "skua" | "fulmar";
export interface CarSpec {
  id: CarId;
  name: string;
  about: string;
  cost: number;
  /** kg */
  mass: number;
  /** Engine: Nm at each rpm, and how much of it waits for the turbo */
  torque: [number, number][];
  idle: number;
  redline: number;
  turbo: number;
  cylinders: number;
  gears: number[];
  final: number;
  /** Share of the drive that goes to the front wheels: 1 front drive, 0 rear drive */
  front: number;
  /** Middle of the weight to the front and back axles, half the width between the wheels, its height, m */
  a: number;
  b: number;
  half: number;
  cg: number;
  radius: number;
  grip: number;
  /** Newtons per (m/s)² */
  down: number;
  drag: number;
  /** Springs, as bounces a second */
  ride: number;
  length: number;
  width: number;
}

export const CARS: CarSpec[] = [
  {
    id: "pip", name: "Pip", about: "A small hatch that pulls itself along by the front wheels. Hard to get wrong.", cost: 0,
    mass: 1120, torque: [[1000, 150], [2000, 225], [3000, 252], [5000, 250], [6500, 205], [7200, 165]], idle: 900, redline: 7000, turbo: 0.35, cylinders: 4,
    gears: [3.4, 2.1, 1.48, 1.14, 0.94, 0.79], final: 4.05, front: 1, a: 1.0, b: 1.5, half: 0.76, cg: 0.5, radius: 0.31, grip: 1.08, down: 0.12, drag: 0.4, ride: 2, length: 3.95, width: 1.76,
  },
  {
    id: "tern", name: "Tern", about: "Light, low and rear driven. It tells you everything the road is doing.", cost: 500,
    mass: 1060, torque: [[1000, 140], [2500, 195], [4500, 228], [6500, 236], [7800, 205], [8400, 170]], idle: 950, redline: 8200, turbo: 0, cylinders: 4,
    gears: [3.3, 2.12, 1.56, 1.22, 1.0, 0.84], final: 4.3, front: 0, a: 1.21, b: 1.14, half: 0.76, cg: 0.45, radius: 0.31, grip: 1.13, down: 0.14, drag: 0.37, ride: 2.1, length: 3.98, width: 1.74,
  },
  {
    id: "gannet", name: "Gannet", about: "Four doors, four driven wheels and a big turbo. Best of all when it rains.", cost: 1200,
    mass: 1470, torque: [[1200, 220], [2400, 380], [3400, 450], [5000, 440], [6400, 370], [7200, 300]], idle: 900, redline: 7100, turbo: 0.55, cylinders: 4,
    gears: [3.3, 2.05, 1.5, 1.17, 0.95, 0.78], final: 4.1, front: 0.42, a: 1.18, b: 1.44, half: 0.79, cg: 0.5, radius: 0.33, grip: 1.16, down: 0.35, drag: 0.44, ride: 2, length: 4.5, width: 1.84,
  },
  {
    id: "bulwark", name: "Bulwark", about: "A great lump of a V8 and nothing clever between it and the back tyres.", cost: 1800,
    mass: 1660, torque: [[1000, 430], [2500, 560], [4200, 610], [5800, 560], [6800, 460]], idle: 750, redline: 6700, turbo: 0, cylinders: 8,
    gears: [2.9, 1.9, 1.38, 1.08, 0.86, 0.68], final: 3.55, front: 0, a: 1.28, b: 1.46, half: 0.82, cg: 0.52, radius: 0.345, grip: 1.15, down: 0.2, drag: 0.46, ride: 1.75, length: 4.75, width: 1.92,
  },
  {
    id: "skua", name: "Skua", about: "The engine sits behind you. Quick to turn, and quick to turn on you.", cost: 3000,
    mass: 1390, torque: [[1500, 330], [3500, 470], [5500, 545], [7200, 560], [8300, 490], [8800, 420]], idle: 1000, redline: 8600, turbo: 0, cylinders: 8,
    gears: [3.1, 2.15, 1.62, 1.29, 1.06, 0.89, 0.76], final: 3.9, front: 0, a: 1.5, b: 1.1, half: 0.83, cg: 0.43, radius: 0.345, grip: 1.27, down: 0.75, drag: 0.42, ride: 2.3, length: 4.48, width: 1.95,
  },
  {
    id: "fulmar", name: "Fulmar", about: "Nine hundred horsepower through all four wheels. The road gets very short.", cost: 5500,
    mass: 1520, torque: [[1200, 560], [2600, 820], [4500, 900], [6500, 880], [7800, 780], [8400, 640]], idle: 1000, redline: 8200, turbo: 0.3, cylinders: 8,
    gears: [2.9, 2.05, 1.58, 1.26, 1.03, 0.86, 0.72], final: 3.45, front: 0.34, a: 1.42, b: 1.24, half: 0.85, cg: 0.41, radius: 0.355, grip: 1.36, down: 1.45, drag: 0.45, ride: 2.5, length: 4.62, width: 2.02,
  },
];
export const carById = (id: string): CarSpec => CARS.find((c) => c.id === id) ?? CARS[0];

export function torqueAt(c: CarSpec, rpm: number): number {
  const t = c.torque;
  if (rpm <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) if (rpm <= t[i][0]) return lerp(t[i - 1][1], t[i][1], (rpm - t[i - 1][0]) / (t[i][0] - t[i - 1][0]));
  return t[t.length - 1][1] * 0.6;
}
/** W, at its best */
export const power = (c: CarSpec): number => Math.max(...c.torque.map(([rpm, nm]) => (nm * rpm) / 9.549));

// ── Parts ──────────────────────────────────────────────────────────────

export type PartId = "engine" | "tyres" | "weight" | "chassis" | "aero";
export const PARTS: Record<PartId, { name: string; about: string }> = {
  engine: { name: "Engine", about: "More power everywhere" },
  tyres: { name: "Tyres", about: "Stickier rubber, for every corner and every stop" },
  weight: { name: "Weight", about: "Seats out, carbon in" },
  chassis: { name: "Suspension", about: "Lower and stiffer: less lean, sharper turning" },
  aero: { name: "Wings", about: "Pressed on to the road at speed, for a little top end" },
};
export const STAGES = 3;
export type Parts = Record<PartId, number>;
export const noParts = (): Parts => ({ engine: 0, tyres: 0, weight: 0, chassis: 0, aero: 0 });
export const partCost = (c: CarSpec, stage: number): number => Math.round((90 + c.cost * 0.07) * stage * stage * 0.1) * 10;

/** Shares of the car's own figures */
export interface Tune {
  power: number;
  grip: number;
  mass: number;
  stiff: number;
  /** Newtons per (m/s)² on top of its own */
  down: number;
}
export const STANDARD: Tune = { power: 1, grip: 1, mass: 1, stiff: 1, down: 0 };
export const tuneOf = (p: Parts): Tune => ({ power: 1 + p.engine * 0.1, grip: 1 + p.tyres * 0.045 + p.chassis * 0.008, mass: 1 - p.weight * 0.045, stiff: 1 + p.chassis * 0.22, down: p.aero * 0.42 });

// ── Rating ─────────────────────────────────────────────────────────────

/** The car as the lap planner knows it */
export function asClass(c: CarSpec, t: Tune): CarClass {
  const p = power(c) * t.power * 0.88, drag = c.drag + t.down * 0.07;
  const geared = (c.redline / 9.549 / (c.gears[c.gears.length - 1] * c.final)) * c.radius;
  return { id: "skiff", name: c.name, about: "", mass: c.mass * t.mass, power: p, hybrid: 0, down: c.down + t.down, drag, grip: c.grip * t.grip * 0.97, top: Math.min(geared * 0.99, (p / drag) ** (1 / 3)), gears: c.gears.length, flap: false };
}
let yard: Track | null = null;
/** A lap of the same test road, worked out rather than driven: 250 is a family car, 999 the limit */
export function rating(c: CarSpec, t: Tune = STANDARD): number {
  yard ??= new Track({ seed: 21, length: 2300, corners: 10, twist: 0.4, half: 6, hills: 0 });
  const { lap } = planSpeeds(yard, yard.lineK, asClass(c, t), STOCK, 1, 0.94);
  return Math.round(clamp(1100 * (1 - Math.exp((31.6 - yard.length / lap) / 8.5)), 100, 999));
}
export const CLASSES: [string, number][] = [["D", 0], ["C", 350], ["B", 450], ["A", 550], ["S", 650], ["X", 775]];
export const classOf = (r: number): string => CLASSES.filter(([, from]) => r >= from).at(-1)![0];
export const topOf = (letter: string): number => (CLASSES[CLASSES.findIndex(([l]) => l === letter) + 1]?.[1] ?? 1000) - 1;

/** The same car brought up or down to a rating: rivals are matched this way, and so is a car too quick for an event */
export function matched(c: CarSpec, to: number, from: Tune = STANDARD): Tune {
  let lo = -1, hi = 1;
  const at = (k: number): Tune => ({ ...from, power: from.power * (k > 0 ? 1 + k * 1.6 : 1 + k * 0.62), grip: from.grip * (1 + k * 0.24), down: Math.max(0, from.down + Math.max(0, k) * 1.4) });
  for (let i = 0; i < 9; i++) {
    const mid = (lo + hi) / 2;
    if (rating(c, at(mid)) > to) hi = mid;
    else lo = mid;
  }
  return at((lo + hi) / 2);
}

// ── Paint ──────────────────────────────────────────────────────────────

export type Finish = "metal" | "gloss" | "matt";
export interface Paint { id: string; name: string; color: number; finish: Finish; cost: number }
export const PAINTS: Paint[] = [
  { id: "ember", name: "Ember", color: 0xc4150c, finish: "metal", cost: 0 }, { id: "deep", name: "Deep water", color: 0x0c3f9e, finish: "metal", cost: 0 },
  { id: "sail", name: "Sail", color: 0xe9ecec, finish: "gloss", cost: 0 }, { id: "night", name: "Night", color: 0x0a0d10, finish: "metal", cost: 0 },
  { id: "gorse", name: "Gorse", color: 0xf0b000, finish: "gloss", cost: 150 }, { id: "gun", name: "Gunmetal", color: 0x5d666c, finish: "metal", cost: 150 },
  { id: "kelp", name: "Kelp", color: 0x0d5a3a, finish: "metal", cost: 200 }, { id: "buoy", name: "Buoy", color: 0xec5207, finish: "metal", cost: 200 },
  { id: "ice", name: "Ice", color: 0x7fc0d8, finish: "metal", cost: 300 }, { id: "heather", name: "Heather", color: 0x5a1f7a, finish: "metal", cost: 300 },
  { id: "slate", name: "Slate, matt", color: 0x2b3338, finish: "matt", cost: 450 }, { id: "copper", name: "Copper", color: 0xb06030, finish: "metal", cost: 450 },
];
export const paintById = (id: string): Paint => PAINTS.find((p) => p.id === id) ?? PAINTS[0];

// ── Help ───────────────────────────────────────────────────────────────

/** What the car does for the driver. Less of it pays more */
export interface Help {
  steer: number;
  traction: number;
  abs: number;
  gears: boolean;
}
export const HELPS: { id: string; name: string; about: string; help: Help; pay: number }[] = [
  { id: "easy", name: "Relaxed", about: "Catches slides, never locks a wheel, changes gear for you", help: { steer: ALL_AIDS.steer, traction: 1, abs: 1, gears: true }, pay: 0 },
  { id: "sport", name: "Sport", about: "Half the help. The tail can move", help: { steer: 0.55, traction: 0.5, abs: 1, gears: true }, pay: 0.15 },
  { id: "manual", name: "Sport, manual", about: "Half the help, and Q and E change gear", help: { steer: 0.55, traction: 0.5, abs: 1, gears: false }, pay: 0.3 },
  { id: "raw", name: "Raw", about: "Your hands, your feet and nothing else", help: { steer: 0.12, traction: 0, abs: 0, gears: false }, pay: 0.5 },
];
export const LEVELS: { id: string; name: string; skill: number; pay: number }[] = [
  { id: "calm", name: "Calm", skill: -18, pay: -0.2 }, { id: "fair", name: "Fair", skill: 0, pay: 0 }, { id: "quick", name: "Quick", skill: 14, pay: 0.2 }, { id: "fierce", name: "Fierce", skill: 28, pay: 0.45 },
];
