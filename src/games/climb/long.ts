import { rng } from "../../engine/math.ts";
import { TRAILS, type TrailLevel } from "./levels.ts";

/** What is carried from one stretch of the long climb to the next */
export interface ClimbRun {
  climb: true;
  day: number;
  leg: number;
  /** Seconds the broom wagon is behind */
  gap: number;
  /** Metres gone up so far */
  up: number;
  legs: number;
  time: number;
}
export const firstClimb = (day: number): ClimbRun => ({ climb: true, day, leg: 1, gap: 14, up: 0, legs: 1, time: 0 });
export const isClimb = (c: unknown): c is ClimbRun => !!c && typeof c === "object" && (c as ClimbRun).climb === true;

/** The mountain borrows its weather and its light from the trails that go up */
const UP = TRAILS.filter((t) => !t.line);
const NAMES = ["The Foot", "Low Pasture", "Tor's Elbow", "The Stile", "Wether Rigg", "Cold Spring", "The Shelf", "Ravens' Row", "Long Traverse", "Hag's Stair", "The Saddle", "Thin Air"];

/** A stretch nobody wrote down: zigzags, always gaining, steeper and rougher the higher it goes */
export function climbLeg(day: number, leg: number): TrailLevel {
  const r = rng(day * 173 + leg * 811 + 3), hard = Math.min(1, (leg - 1) / 7), from = UP[leg === 1 ? 0 : Math.floor(r() * UP.length)], parts = [`S60+${Math.round(3 + hard * 3)}`];
  let dir = r() < 0.5 ? "L" : "R", other = dir === "L" ? "R" : "L";
  parts.push(`${dir}90/20+5`);
  const turns = 4 + Math.round(hard * 2), drink = Math.floor(r() * turns);
  for (let i = 0; i < turns; i++) {
    const g = Math.round(7 + hard * 4 + r() * 6), len = Math.round(75 + r() * 45), what = r() < 0.25 + hard * 0.45 ? (r() < 0.55 ? "T" : "K") : "";
    parts.push(`S${len}${i && r() < 0.2 ? `-${Math.round(3 + r() * 4)}` : `+${g}`}${what}${i === drink || r() < 0.2 ? "B" : ""}`);
    [dir, other] = [other, dir];
    if (i < turns - 1) parts.push(`${dir}180/${15 + Math.floor(r() * 3)}+${3 + Math.floor(r() * 3)}`);
  }
  parts.push(`${dir}90/20+4`, "S60+3");
  return { ...from, id: `climb-${leg}`, name: NAMES[Math.min(NAMES.length - 1, leg - 1)], hint: `Stretch ${leg}. Stay ahead of the broom wagon.`, seed: day * 11 + leg * 37, trail: parts.join(" "), width: 3.8 - hard * 0.6, riders: undefined, edge: Math.max(20, from.edge), base: 6 + Math.min(60, leg * 8), limit: 1e9, fast: 0 };
}

/** Metres a second the broom wagon does: slower where it is steep, a little quicker with every stretch, and it never tires */
export const broom = (leg: number, grade: number): number => (5.4 + leg) / (1 + Math.max(0, grade) * 5.5);
