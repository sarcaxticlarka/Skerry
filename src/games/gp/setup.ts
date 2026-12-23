import { clamp, rng } from "../../engine/math.ts";
import { ALL_AIDS, type Aids, type ClassId, type RoadId, type Tune, type TyreId } from "./spec.ts";
import type { CircuitSpec } from "./track.ts";

export type ThemeId = "coast" | "fjord" | "dunes" | "moor" | "harbour" | "caldera";
export type RaceKind = "race" | "trial" | "knockout";

/** Everything that decides a race. Plain data: it can be stored, sent to a room, or made from a number */
export interface RaceSetup {
  name: string;
  kind: RaceKind;
  circuit: CircuitSpec;
  theme: ThemeId;
  road: RoadId;
  /** 0 dry .. 1 soaked */
  wet: number;
  cls: ClassId;
  laps: number;
  rivals: number;
  /** The best rival's skill, 0 to 100, and how far behind the slowest is */
  skill: number;
  spread: number;
  rules: Rules;
  seed: number;
}

export interface Rules {
  /** Share of a set of mediums the race uses up; 0 turns wear off */
  wear: number;
  /** Tyres have to be kept warm but not too hot */
  heat: boolean;
  damage: boolean;
  /** Cutting corners is punished */
  limits: boolean;
  /** The most help the car may give */
  aids: Aids;
}

export const EASY: Rules = { wear: 0, heat: false, damage: false, limits: false, aids: ALL_AIDS };

export const capAids = (mine: Aids, most: Aids): Aids => ({
  steer: Math.min(mine.steer, most.steer), traction: Math.min(mine.traction, most.traction), abs: Math.min(mine.abs, most.abs),
  gears: mine.gears && most.gears, flap: mine.flap && most.flap,
});

/** How much a race pays for driving it the hard way, 1 to about 2 */
export function realism(rules: Rules, aids: Aids): number {
  const a = capAids(aids, rules.aids);
  const m = 1 + (1 - a.steer) * 0.25 + (1 - a.traction) * 0.2 + (1 - a.abs) * 0.15 + (a.gears ? 0 : 0.15) + (a.flap ? 0 : 0.05) + (rules.wear > 0 ? 0.08 : 0) + (rules.heat ? 0.05 : 0) + (rules.damage ? 0.1 : 0);
  return Math.round(m * 20) / 20;
}

export const THEMES: Record<ThemeId, { name: string; about: string; cost: number; air: number }> = {
  coast: { name: "Skerry coast", about: "Turf, sheep and sea air", cost: 0, air: 16 },
  fjord: { name: "Fjord", about: "Snow, pines and a low sun", cost: 0, air: -2 },
  dunes: { name: "The dunes", about: "Hot sand under a white sky", cost: 600, air: 34 },
  moor: { name: "Autumn moor", about: "Red bracken and birch woods", cost: 900, air: 11 },
  harbour: { name: "Harbour night", about: "Floodlit quays between warehouses", cost: 1400, air: 18 },
  caldera: { name: "The caldera", about: "Black rock, steam and red light", cost: 2000, air: 27 },
};
export const ROAD_COST: Record<RoadId, number> = { asphalt: 0, concrete: 300, brick: 700, ice: 1100 };

/** One circuit from a seed, with its character chosen */
export function circuit(seed: number, o: Partial<CircuitSpec> = {}): CircuitSpec {
  const r = rng(seed * 31 + 7), twist = o.twist ?? 0.2 + r() * 0.7, length = o.length ?? Math.round(1500 + r() * 1300);
  return { seed, length, twist, corners: o.corners ?? Math.round(length / (300 - twist * 95)), half: o.half ?? 6 + r() * 1.4, hills: o.hills ?? Math.round(5 + r() * 14), walls: o.walls ?? false };
}

// ── The career ──────────────────────────────────────────────────────────────

export interface Licence {
  name: string;
  about: string;
}
/** Each of the first three sets of three events earns a licence, and the car does less for you from then on */
export const LICENCES: Licence[] = [
  { name: "Deckhand", about: "The car helps with everything" },
  { name: "Mate", about: "You open the wing. Tyres wear, and cutting corners costs time" },
  { name: "Skipper", about: "You change gear. Hard knocks break the car" },
  { name: "Master", about: "No traction control, no anti-lock, no steering help" },
];
const aid = (steer: number, traction: number, abs: number, gears: boolean, flap: boolean): Aids => ({ steer, traction, abs, gears, flap });
const MATE: Rules = { wear: 0.55, heat: false, damage: false, limits: true, aids: aid(1, 1, 1, true, false) };
const SKIPPER: Rules = { wear: 0.7, heat: true, damage: true, limits: true, aids: aid(0.6, 0.6, 0.7, false, false) };
const MASTER: Rules = { wear: 0.8, heat: true, damage: true, limits: true, aids: aid(0, 0, 0, false, false) };

export interface CareerEvent extends RaceSetup {
  id: string;
  hint: string;
}
const ev = (id: string, name: string, hint: string, o: Partial<RaceSetup> & Pick<RaceSetup, "circuit" | "rules">): CareerEvent =>
  ({ id, name, hint, kind: "race", theme: "coast", road: "asphalt", wet: 0, cls: "skiff", laps: 3, rivals: 5, skill: 40, spread: 18, seed: 1, ...o });

export const CAREER: CareerEvent[] = [
  ev("first-light", "First Light", "Three laps, five rivals. Brake in a straight line, then turn.", { circuit: circuit(13, { length: 1450, corners: 7, twist: 0.1, half: 7.4, hills: 6 }), rules: EASY, skill: 24, seed: 11 }),
  ev("pinewood", "Pinewood", "Sit close behind another car on the straight and it pulls you along.", { circuit: circuit(1, { length: 1500, corners: 8, twist: 0.2, half: 7, hills: 12 }), theme: "fjord", rules: EASY, skill: 34, rivals: 6, seed: 12 }),
  ev("last-boat", "Last Boat", "Knockout. The first lap is free; after that, last over the line is out.", { circuit: circuit(9, { length: 1700, corners: 9, twist: 0.35, half: 6.8, hills: 8 }), kind: "knockout", laps: 7, rivals: 6, rules: EASY, skill: 42, seed: 13 }),
  ev("salt-pan", "Salt Pan", "The Cutter: a battery to spend, and a wing you open on the straights.", { circuit: circuit(8, { length: 1900, corners: 8, twist: 0.35, half: 7, hills: 4 }), theme: "dunes", cls: "cutter", rules: MATE, skill: 46, rivals: 6, laps: 4, seed: 14 }),
  ev("bracken", "Bracken", "Soft tyres are quick but may not last. Choose before the start.", { circuit: circuit(15, { length: 2100, corners: 11, twist: 0.6, half: 6.6, hills: 17 }), theme: "moor", cls: "cutter", rules: MATE, skill: 52, rivals: 7, laps: 4, seed: 15 }),
  ev("wet-quays", "Wet Quays", "Rain. Fit wets, brake early, and keep off the shiny line.", { circuit: circuit(16, { length: 2000, corners: 11, twist: 0.6, half: 6.4, hills: 2, walls: true }), theme: "harbour", cls: "cutter", wet: 0.85, rules: MATE, skill: 55, rivals: 6, laps: 4, seed: 16 }),
  ev("two-hands", "Two Hands", "You change gear now. Down through the box as you brake, up before the limiter.", { circuit: circuit(10, { length: 2300, corners: 11, twist: 0.45, half: 6.8, hills: 11 }), cls: "cutter", rules: SKIPPER, skill: 58, rivals: 7, laps: 4, seed: 17 }),
  ev("slab-road", "Slab Road", "Old concrete. The car skips over every joint, so be gentle on the brakes.", { circuit: circuit(3, { length: 2200, corners: 11, twist: 0.65, half: 6.6, hills: 13 }), theme: "fjord", road: "concrete", cls: "cutter", rules: SKIPPER, skill: 62, rivals: 7, laps: 5, seed: 18 }),
  ev("furnace", "Furnace", "Knockout in the Clipper. Overheat the tyres and you're next.", { circuit: circuit(21, { length: 2200, corners: 10, twist: 0.3, half: 7, hills: 15 }), theme: "caldera", kind: "knockout", cls: "clipper", laps: 8, rivals: 7, rules: SKIPPER, skill: 64, seed: 19 }),
  ev("bare-hands", "Bare Hands", "No help from here on. Too much throttle spins you, too much brake locks up.", { circuit: circuit(4, { length: 2500, corners: 12, twist: 0.5, half: 7, hills: 14 }), theme: "moor", cls: "cutter", rules: MASTER, skill: 66, rivals: 7, laps: 5, seed: 20 }),
  ev("floodlight", "Floodlight", "Brick, walls and darkness. The fast way round is a hand's width from the wall.", { circuit: circuit(22, { length: 2400, corners: 12, twist: 0.6, half: 6.2, hills: 3, walls: true }), theme: "harbour", road: "brick", cls: "clipper", rules: MASTER, skill: 69, rivals: 7, laps: 5, seed: 21 }),
  ev("the-widow", "The Widow", "Rain on the old mountain road, in the fastest car there is.", { circuit: circuit(20, { length: 2900, corners: 14, twist: 0.7, half: 6.6, hills: 22 }), theme: "caldera", cls: "clipper", wet: 0.7, rules: MASTER, skill: 70, rivals: 7, laps: 5, seed: 22 }),
  ev("black-ice", "Black Ice", "A frozen fjord. Brake twice as early, and turn before you think you should.", { circuit: circuit(26, { length: 2200, corners: 9, twist: 0.3, half: 7.6, hills: 6 }), theme: "fjord", road: "ice", cls: "cutter", rules: MASTER, skill: 66, rivals: 7, laps: 4, seed: 23 }),
  ev("long-shadow", "Long Shadow", "Eight laps of hot sand. One stop for tyres beats none, if you pick the lap.", { circuit: circuit(24, { length: 2300, corners: 10, twist: 0.45, half: 7, hills: 9 }), theme: "dunes", cls: "cutter", rules: { ...MASTER, wear: 1.3 }, skill: 70, rivals: 7, laps: 8, seed: 24 }),
  ev("headwind", "Headwind", "The whole coast, the fastest cars, the best drivers. Everything you have learnt.", { circuit: circuit(28, { length: 3000, corners: 14, twist: 0.55, half: 7, hills: 16 }), cls: "clipper", rules: MASTER, skill: 64, rivals: 7, laps: 5, seed: 25 }),
];
export const licenceOf = (event: number): number => Math.min(3, Math.floor(event / 3));

// ── How someone drives ──────────────────────────────────────────────────────

/** Time taken compared with a perfect lap, by kind of road: 1.1 is a tenth slower. */
export interface Style {
  slow: number;
  fast: number;
  brake: number;
  exit: number;
}
export const newStyle = (): Style => ({ slow: 1.09, fast: 1.25, brake: 1.33, exit: 1.29 });
export const STYLE_NAMES: Record<keyof Style, string> = { slow: "slow corners", fast: "fast corners", brake: "braking", exit: "corner exits" };
export const learnStyle = (was: Style, now: Style, weight = 0.45): Style => {
  const f = (k: keyof Style) => was[k] + (clamp(now[k], 0.95, 1.8) - was[k]) * weight;
  return { slow: f("slow"), fast: f("fast"), brake: f("brake"), exit: f("exit") };
};
/** What a steady driver loses in each: braking always costs more than a hairpin, so the four are weighed against this */
const USUAL: Style = { slow: 0.09, fast: 0.25, brake: 0.33, exit: 0.29 };
export const weakest = (s: Style): keyof Style => (Object.keys(s) as (keyof Style)[]).reduce((a, b) => ((s[b] - 1) / USUAL[b] > (s[a] - 1) / USUAL[a] ? b : a));

// ── The endless season ──────────────────────────────────────────────────────

export interface Season {
  seed: number;
  /** Rounds passed */
  round: number;
  lives: number;
  /** Skill of the rivals that would give this driver a fair fight, 0 to 100 */
  rating: number;
}
export const newSeason = (seed: number, rating: number): Season => ({ seed, round: 0, lives: 3, rating: clamp(rating, 10, 92) });

const NAMES_A = ["Grey", "Long", "North", "Salt", "Crow", "Iron", "Lower", "Hollow", "Gull", "Black", "Far", "Broken", "Quiet", "Kelp", "Storm", "Old"];
const NAMES_B = ["Head", "Ness", "Sound", "Reach", "Holm", "Stacks", "Bight", "Ferry", "Voe", "Moss", "Point", "Skerry", "Geo", "Haven", "Bank", "Wick"];
export const placeName = (seed: number): string => {
  const r = rng(seed * 53 + 5);
  return `${NAMES_A[Math.floor(r() * NAMES_A.length)]} ${NAMES_B[Math.floor(r() * NAMES_B.length)]}`;
};

/** What is new about a round, in the order the rules tighten. The hint is shown on the first round that has it. */
const TIGHTEN: [number, string][] = [
  [2, "Tyres wear from here on"], [3, "Cutting corners now costs time"], [4, "The Cutter, with battery and wing"], [6, "It can rain from here on"],
  [8, "Knocks now damage the car"], [10, "The Clipper"], [12, "You change gear from here on"], [15, "Half the help from the car"], [19, "No help at all"],
];

export interface Round {
  setup: RaceSetup;
  /** The place needed to go through */
  target: number;
  news: string | null;
  /** What the circuit was built to test, or null in the first rounds */
  tests: keyof Style | null;
}

/**
 * Round n of a season. The rules tighten on a fixed ladder, the rivals sit at the driver's own rating plus a little more
 * every round, and once there is something to go on the circuit is shaped around whatever the driver is worst at.
 */
export function seasonRound(s: Season, style: Style): Round {
  const n = s.round, seed = s.seed * 101 + n * 17 + 3, r = rng(seed), pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const tests = n >= 2 ? weakest(style) : null;
  const shape: Record<keyof Style, Partial<CircuitSpec>> = {
    slow: { twist: 0.85, length: 1700 + r() * 500 }, fast: { twist: 0.08, length: 2100 + r() * 500 },
    brake: { twist: 0.55, length: 2100 + r() * 500, corners: 8 }, exit: { twist: 0.7, length: 1900 + r() * 500 },
  };
  const theme = pick<ThemeId>(["coast", "fjord", "dunes", "moor", "harbour", "caldera"]);
  const walls = theme === "harbour" && n > 4, wet = n >= 6 && r() < 0.35 ? 0.5 + r() * 0.5 : 0;
  const road: RoadId = theme === "fjord" && n > 6 && r() < 0.4 ? "ice" : theme === "harbour" && r() < 0.5 ? "brick" : r() < 0.2 ? "concrete" : "asphalt";
  const cls: ClassId = n < 4 ? "skiff" : n < 10 ? "cutter" : "clipper";
  // Now and then, a long one: no set of tyres lasts it
  const long = n >= 7 && n % 5 === 2;
  const help = n < 15 ? 1 : n < 19 ? 0.5 : 0;
  return {
    target: n < 4 ? 4 : n < 12 ? 3 : 2,
    news: TIGHTEN.find(([at]) => at === n)?.[1] ?? (long ? "A long one. Tyres won't last it, so plan a stop" : null),
    tests,
    setup: {
      name: placeName(seed), kind: n % 5 === 4 ? "knockout" : "race", circuit: circuit(seed, { ...(tests ? shape[tests] : {}), walls: walls && !long, ...(walls && !long ? { half: 6.3 } : {}) }),
      theme, road, wet: road === "ice" ? 0 : wet, cls, laps: long ? 8 : n % 5 === 4 ? 6 : 3 + Math.min(3, Math.floor(n / 6)), rivals: Math.min(7, 5 + Math.floor(n / 3)),
      skill: clamp(s.rating + 4 + n * 0.5, 12, 100), spread: Math.max(8, 22 - n * 0.7), seed,
      rules: { wear: long ? 1.6 : n >= 2 ? Math.min(0.85, 0.4 + n * 0.03) : 0, heat: n >= 8, damage: n >= 8, limits: n >= 3, aids: { steer: help, traction: help, abs: help, gears: n < 12, flap: n < 6 } },
    },
  };
}

/** Moves the rating after a race: towards where the driver finished, by at most a few points either way */
export function rate(rating: number, place: number, field: number, skill: number, spread: number): number {
  // Where a driver as good as the rating would expect to finish among rivals spread evenly below `skill`
  const beaten = field > 1 ? (field - place) / (field - 1) : 1, level = skill - spread + beaten * spread + (place === 1 ? 5 : 0) - (place === field ? 5 : 0);
  return clamp(rating + clamp((level - rating) * 0.5, -5, 6), 10, 100);
}

// ── The daily lap ───────────────────────────────────────────────────────────

export const dayNumber = (d = new Date()): number => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

/** The same three laps for everyone on the same date */
export function daily(day: number): RaceSetup {
  const seed = day * 7 + 1, r = rng(seed), pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const theme = pick<ThemeId>(["coast", "fjord", "dunes", "moor", "harbour", "caldera"]), wet = r() < 0.2 ? 0.7 : 0;
  return {
    name: placeName(seed), kind: "trial", circuit: circuit(seed), theme, road: wet ? "asphalt" : pick<RoadId>(["asphalt", "asphalt", "concrete", "brick"]), wet,
    cls: pick<ClassId>(["skiff", "cutter", "clipper"]), laps: 3, rivals: 0, skill: 0, spread: 0, seed, rules: { ...EASY, limits: true },
  };
}

// ── Parts, and what a race is worth ─────────────────────────────────────────

export type PartId = "engine" | "wings" | "tyres" | "battery";
export type Parts = Record<PartId, number>;
export const PARTS: Record<PartId, { name: string; about: string; costs: number[] }> = {
  engine: { name: "Engine", about: "2% more power a step", costs: [500, 1100, 2200] },
  wings: { name: "Wings", about: "3% more downforce a step, no more drag", costs: [450, 1000, 2000] },
  tyres: { name: "Suspension", about: "1% more grip a step", costs: [600, 1300, 2600] },
  battery: { name: "Battery", about: "15% more boost a step", costs: [350, 800, 1600] },
};
export const noParts = (): Parts => ({ engine: 0, wings: 0, tyres: 0, battery: 0 });
export const tuneFrom = (p: Parts): Tune => ({ power: 1 + p.engine * 0.02, down: 1 + p.wings * 0.03, drag: 1, grip: 1 + p.tyres * 0.01, battery: 1 + p.battery * 0.15 });

export const tyreFor = (s: RaceSetup): TyreId => (s.wet > 0.3 ? "wet" : "medium");

/** Points for a finish, itemised so the result card can show where they came from */
export function payout(s: RaceSetup, o: { place: number; field: number; clean: boolean; fastest: boolean; aids: Aids; passed: number; km: number }): [string, number][] {
  const share = o.field > 1 ? (o.field - o.place) / (o.field - 1) : 0.4, size = clamp(o.km / 6, 0.4, 2.2), level = 0.7 + s.skill / 100;
  const base = Math.round((40 + 160 * share) * size * level), out: [string, number][] = [[o.field > 1 ? `Finished ${ordinal(o.place)}` : "Finished", base]];
  if (o.passed > 0) out.push([`Places gained: ${o.passed}`, o.passed * 8]);
  if (o.fastest) out.push(["Fastest lap", 25]);
  if (o.clean) out.push(["Clean race", 30]);
  const sum = out.reduce((a, [, p]) => a + p, 0), extra = Math.round(sum * (realism(s.rules, o.aids) - 1));
  if (extra) out.push([`Less help, ×${realism(s.rules, o.aids).toFixed(2)}`, extra]);
  return out;
}
export const ordinal = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
