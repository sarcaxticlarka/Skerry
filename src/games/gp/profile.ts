import type { PageRules, Save } from "../../engine/save.ts";
import { clamp } from "../../engine/math.ts";
import { ALL_AIDS, type Aids, type ClassId, type RoadId, type TyreId } from "./spec.ts";
import type { Livery, Race } from "./race.ts";
import { learnStyle, newStyle, noParts, type PartId, type Parts, PARTS, type RaceKind, type Season, type Style, type ThemeId, THEMES } from "./setup.ts";

export const GP = "headwind";

export interface FreeChoice {
  kind: RaceKind;
  theme: ThemeId;
  road: RoadId;
  rain: boolean;
  cls: ClassId;
  laps: number;
  rivals: number;
  skill: number;
  shape: "flowing" | "mixed" | "twisty";
  seed: number;
}
/** Headwind's page in the save */
export interface Profile {
  /** Goes up with every change, so the newer of two copies is known */
  rev: number;
  livery: Livery;
  aids: Aids;
  guide: boolean;
  tyre: TyreId;
  rating: number;
  style: Style;
  season: Season | null;
  bestRound: number;
  races: number;
  wins: number;
  daily: { day: number; best: number; streak: number };
  free: FreeChoice;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, or: number): number => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : or);
const one = <T extends string>(v: unknown, of: readonly T[], or: T): T => (of.includes(v as T) ? (v as T) : or);
const yes = (v: unknown, or: boolean): boolean => (typeof v === "boolean" ? v : or);

export const parseLivery = (v: unknown): Livery => {
  const l = isObj(v) ? v : {};
  return { body: Math.round(num(l.body, 0, 0xffffff, 0xd8402f)), trim: Math.round(num(l.trim, 0, 0xffffff, 0xf6f8f5)), pattern: one(l.pattern, ["plain", "band", "stripe", "halves", "check", "cross"], "band") };
};

export const pageRules: PageRules<Profile> = {
  parse(raw) {
    const r = isObj(raw) ? raw : {}, a = isObj(r.aids) ? r.aids : {}, st = isObj(r.style) ? r.style : {}, s = isObj(r.season) ? r.season : null, d = isObj(r.daily) ? r.daily : {}, f = isObj(r.free) ? r.free : {}, fresh = newStyle();
    return {
      rev: num(r.rev, 0, 1e12, 0), livery: parseLivery(r.livery),
      aids: { steer: num(a.steer, 0, 1, ALL_AIDS.steer), traction: num(a.traction, 0, 1, ALL_AIDS.traction), abs: num(a.abs, 0, 1, ALL_AIDS.abs), gears: yes(a.gears, true), flap: yes(a.flap, true) },
      guide: yes(r.guide, true), tyre: one(r.tyre, ["soft", "medium", "hard", "wet"], "medium"),
      rating: num(r.rating, 1, 100, 30),
      style: { slow: num(st.slow, 0.9, 2, fresh.slow), fast: num(st.fast, 0.9, 2, fresh.fast), brake: num(st.brake, 0.9, 2, fresh.brake), exit: num(st.exit, 0.9, 2, fresh.exit) },
      season: s && num(s.lives, 1, 3, 0) ? { seed: Math.round(num(s.seed, 0, 1e9, 1)), round: Math.round(num(s.round, 0, 1e5, 0)), lives: Math.round(num(s.lives, 1, 3, 3)), rating: num(s.rating, 1, 100, 30) } : null,
      bestRound: Math.round(num(r.bestRound, 0, 1e5, 0)), races: Math.round(num(r.races, 0, 1e7, 0)), wins: Math.round(num(r.wins, 0, 1e7, 0)),
      daily: { day: Math.round(num(d.day, 0, 1e6, 0)), best: num(d.best, 0, 1e5, 0), streak: Math.round(num(d.streak, 0, 1e5, 0)) },
      free: {
        kind: one(f.kind, ["race", "trial", "knockout"], "race"), theme: one(f.theme, Object.keys(THEMES) as ThemeId[], "coast"), road: one(f.road, ["asphalt", "concrete", "brick", "ice"], "asphalt"), rain: yes(f.rain, false),
        cls: one(f.cls, ["skiff", "cutter", "clipper"], "skiff"), laps: Math.round(num(f.laps, 1, 12, 3)), rivals: Math.round(num(f.rivals, 1, 7, 5)), skill: Math.round(num(f.skill, 5, 100, 40)),
        shape: one(f.shape, ["flowing", "mixed", "twisty"], "mixed"), seed: Math.round(num(f.seed, 1, 1e9, 7)),
      },
    };
  },
  merge(mine, stored) {
    const newer = stored.rev > mine.rev ? stored : mine;
    return { ...newer, bestRound: Math.max(mine.bestRound, stored.bestRound), races: Math.max(mine.races, stored.races), wins: Math.max(mine.wins, stored.wins) };
  },
};

export const profile = (save: Save): Profile => save.page<Profile>(GP);
export function keep(save: Save, change: Partial<Profile>): void {
  Object.assign(profile(save), change);
  profile(save).rev++;
  save.write();
}

/** Parts are owned step by step, so what is fitted is simply what is owned */
export function parts(save: Save): Parts {
  const p = noParts();
  for (const id of Object.keys(PARTS) as PartId[]) while (p[id] < 3 && save.owns(`part:${id}:${p[id] + 1}`)) p[id]++;
  return p;
}

export const PAINTS: { name: string; color: number; cost: number }[] = [
  { name: "Signal red", color: 0xd8402f, cost: 0 }, { name: "Chart blue", color: 0x23579b, cost: 0 }, { name: "Sail white", color: 0xf6f8f5, cost: 0 }, { name: "Lamp yellow", color: 0xf2b92c, cost: 0 },
  { name: "Ink", color: 0x14262b, cost: 100 }, { name: "Buoy orange", color: 0xe9731f, cost: 150 }, { name: "Kelp", color: 0x2f7d5b, cost: 150 }, { name: "Heather", color: 0x8b4a8f, cost: 200 },
  { name: "Shallows", color: 0x58b0c4, cost: 200 }, { name: "Shell pink", color: 0xe9a29a, cost: 300 }, { name: "Bronze", color: 0xa8713a, cost: 400 }, { name: "Slate", color: 0x6b7a80, cost: 400 },
];

// ── Badges ──────────────────────────────────────────────────────────────────

export interface RaceFacts {
  race: Race;
  place: number;
  won: boolean;
  aids: Aids;
  round: number;
  streak: number;
  licence: number;
  mode: string;
}
export const BADGES: { id: string; flag: string; name: string; how: string; test(f: RaceFacts): boolean }[] = [
  { id: "first", flag: "S", name: "First home", how: "Win a race", test: (f) => f.won },
  { id: "clean", flag: "K", name: "Not a scratch", how: "Win without touching anyone or cutting a corner", test: (f) => f.won && f.race.you(0)!.hits === 0 && f.race.you(0)!.warnings === 0 },
  { id: "last-first", flag: "E", name: "Through the field", how: "Win from last in a field of eight", test: (f) => f.won && f.race.entries.length === 8 && f.race.you(0)!.grid === 8 },
  { id: "wet", flag: "W", name: "Rainmaster", how: "Win in the rain", test: (f) => f.won && f.race.setup.wet > 0.5 },
  { id: "survivor", flag: "R", name: "Last one standing", how: "Win a knockout", test: (f) => f.won && f.race.setup.kind === "knockout" },
  { id: "manual", flag: "L", name: "By hand", how: "Win changing your own gears", test: (f) => f.won && !f.aids.gears },
  { id: "bare", flag: "D", name: "Nothing in between", how: "Win with no driving aids at all", test: (f) => f.won && !f.aids.gears && !f.aids.steer && !f.aids.traction && !f.aids.abs },
  { id: "round10", flag: "Y", name: "Long haul", how: "Reach round 10 of an endless season", test: (f) => f.round >= 10 },
  { id: "round25", flag: "H", name: "Over the horizon", how: "Reach round 25 of an endless season", test: (f) => f.round >= 25 },
  { id: "week", flag: "S", name: "Every tide", how: "Set a daily time seven days running", test: (f) => f.streak >= 7 },
  { id: "master", flag: "K", name: "Master", how: "Finish the whole career", test: (f) => f.licence >= 4 },
];
export const BADGE_PAY = 100;

export function learn(p: Profile, race: Race): Style {
  const s = race.coach.style();
  return s ? learnStyle(p.style, s) : p.style;
}
