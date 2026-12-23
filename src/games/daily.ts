import { rng } from "../engine/math.ts";
import type { PageRules, Save } from "../engine/save.ts";
import { feat } from "./feats.ts";

/**
 * The logbook: three things to do each day, badges for what adds up over a lifetime, and a rank.
 * Games only say what happened (`ctx.count("drift", 240)`); what that is worth is all decided here.
 */
export interface Log {
  day: number;
  /** Counted today, and which of today's three are done */
  now: Record<string, number>;
  done: string[];
  /** Counted since the start */
  all: Record<string, number>;
  /** Days in a row with all three done, and the last of them */
  streak: number;
  full: number;
}
export const LOG = "log";
const nums = (raw: unknown): Record<string, number> => (raw && typeof raw === "object" ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1]) && e[1] >= 0)) : {});
const most = (a: Record<string, number>, b: Record<string, number>): Record<string, number> => {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
  return out;
};
const whole = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0);

export const logRules: PageRules<Log> = {
  parse(raw) {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    return { day: whole(r.day), now: nums(r.now), done: Array.isArray(r.done) ? r.done.filter((d): d is string => typeof d === "string").slice(0, 3) : [], all: nums(r.all), streak: whole(r.streak), full: whole(r.full) };
  },
  merge(a, b) {
    const late = a.full >= b.full ? a : b, day = a.day === b.day ? { day: a.day, now: most(a.now, b.now), done: [...new Set([...a.done, ...b.done])] } : a.day > b.day ? a : b;
    return { day: day.day, now: day.now, done: day.done, all: most(a.all, b.all), streak: late.streak, full: late.full };
  },
};

export interface Task {
  id: string;
  /** Which game's place it is done at */
  game: string;
  count: string;
  need: number;
  text: string;
  pay: number;
}
/** Every one can be done by somebody who opened the game today */
export const TASKS: Task[] = [
  { id: "drift", game: "washboard", count: "drift", need: 500, text: "Drift for 500 points in Washboard", pay: 80 },
  { id: "corners", game: "washboard", count: "corner", need: 3, text: "Slide 3 perfect corners in the Drift Trial", pay: 100 },
  { id: "nitro", game: "washboard", count: "nitro", need: 8, text: "Burn nitro for 8 seconds in Washboard", pay: 80 },
  { id: "road", game: "washboard", count: "long", need: 2500, text: "Drive 2.5 km on the Long Road", pay: 80 },
  { id: "stages", game: "washboard", count: "win/washboard", need: 2, text: "Finish 2 stages in Washboard", pay: 70 },
  { id: "tricks", game: "freewheel", count: "trick", need: 5, text: "Land 5 tricks in Freewheel", pay: 100 },
  { id: "flip", game: "freewheel", count: "trick/flip", need: 1, text: "Land a backflip in Freewheel", pay: 100 },
  { id: "trails", game: "freewheel", count: "win/freewheel", need: 2, text: "Finish 2 trails in Freewheel", pay: 70 },
  { id: "race", game: "headwind", count: "play/headwind", need: 1, text: "Finish a race in Headwind", pay: 80 },
  { id: "roads", game: "redline", count: "play/redline", need: 2, text: "Finish 2 races in Redline", pay: 80 },
  { id: "chain", game: "redline", count: "skill", need: 1200, text: "Bank 1,200 skill points in Redline", pay: 90 },
  { id: "duel", game: "redline", count: "duel", need: 2, text: "Beat 2 rivals in the Gauntlet in Redline", pay: 100 },
  { id: "jobs", game: "shoreleave", count: "job", need: 2, text: "Do 2 jobs in Shore Leave", pay: 80 },
  { id: "lamps", game: "lamplighter", count: "win/lamplighter", need: 1, text: "Light a great lamp in Lamplighter", pay: 80 },
  { id: "ships", game: "deadweight", count: "win/deadweight", need: 2, text: "Load 2 ships in Deadweight", pay: 80 },
];

/** Three from three different games, the same for everybody all day */
export function todays(day: number): Task[] {
  const r = rng(day * 7919 + 13), left = [...TASKS], out: Task[] = [];
  while (out.length < 3) {
    const t = left.splice(Math.floor(r() * left.length), 1)[0];
    if (!out.some((o) => o.game === t.game)) out.push(t);
  }
  return out;
}
/** For all three, and more for every day in a row, up to a week */
export const fullPay = (streak: number): number => 100 + 25 * Math.min(6, Math.max(0, streak - 1));

export interface Medal {
  id: string;
  name: string;
  about: string;
  need: number;
  have(log: Log, save: Save): number;
}
const sum = (k: string) => (l: Log): number => l.all[k] ?? 0, marks = (save: Save): number => Object.values(save.data.games).reduce((a, g) => a + Object.values(g.levels).filter((l) => l.marks === 7).length, 0);
export const MEDALS: Medal[] = [
  { id: "sideways", name: "Sideways", about: "Drift for 2,000 points", need: 2000, have: sum("drift") },
  { id: "tyres", name: "Tyre bill", about: "Drift for 25,000 points", need: 25000, have: sum("drift") },
  { id: "corner", name: "On the line", about: "Slide 10 perfect corners", need: 10, have: sum("corner") },
  { id: "corners", name: "Corner master", about: "Slide 100 perfect corners", need: 100, have: sum("corner") },
  { id: "trial", name: "Smoke signal", about: "Score 20,000 in one Drift Trial", need: 20000, have: (_, s) => feat(s, "washboard/drift") },
  { id: "nitro", name: "Afterburner", about: "Burn nitro for 100 seconds", need: 100, have: sum("nitro") },
  { id: "road", name: "Long haul", about: "Drive 5 km in one Long Road", need: 5000, have: (_, s) => feat(s, "washboard/long") },
  { id: "trick", name: "Both wheels off", about: "Land 10 tricks", need: 10, have: sum("trick") },
  { id: "tricks", name: "Show rider", about: "Land 100 tricks", need: 100, have: sum("trick") },
  { id: "flips", name: "Upside down", about: "Land 10 backflips", need: 10, have: sum("trick/flip") },
  { id: "combo", name: "Two for one", about: "Land two tricks in one jump", need: 1, have: sum("trick/combo") },
  { id: "climb", name: "Thin air", about: "Climb 300 m in one Long Climb", need: 300, have: (_, s) => feat(s, "freewheel/climb") },
  { id: "podium", name: "Pole star", about: "Win 5 races in Redline", need: 5, have: sum("rl/win") },
  { id: "chain", name: "Show car", about: "Bank 20,000 skill points in Redline", need: 20000, have: sum("skill") },
  { id: "tour", name: "Islander", about: "Finish something in all seven games", need: 7, have: (l) => Object.keys(l.all).filter((k) => k.startsWith("win/")).length },
  { id: "ten", name: "Regular", about: "Finish 10 levels", need: 10, have: sum("win") },
  { id: "fifty", name: "Old hand", about: "Finish 50 levels", need: 50, have: sum("win") },
  { id: "clean", name: "All three", about: "Earn every mark on 10 levels", need: 10, have: (_, s) => marks(s) },
  { id: "three", name: "Three days running", about: "Do all of a day's tasks 3 days in a row", need: 3, have: sum("streak") },
  { id: "week", name: "Every tide", about: "Do all of a day's tasks 7 days in a row", need: 7, have: sum("streak") },
];
export const MEDAL_PAY = 100;

/** By points ever earned: spending them never costs a rank */
export const RANKS: [number, string][] = [[0, "Stowaway"], [300, "Deckhand"], [1000, "Mate"], [2500, "Bosun"], [5000, "Skipper"], [9000, "Pilot"], [15000, "Harbour master"], [25000, "Keeper of the light"]];
export function rank(earned: number): { name: string; level: number; from: number; next: number | null } {
  const i = RANKS.filter(([p]) => earned >= p).length - 1;
  return { name: RANKS[i][1], level: i + 1, from: RANKS[i][0], next: RANKS[i + 1]?.[0] ?? null };
}

/** The page as it stands today: a new day starts empty, and a missed one ends the streak */
export function log(save: Save, day: number): Log {
  const l = save.page<Log>(LOG);
  if (l.day < day) {
    l.day = day;
    l.now = {};
    l.done = [];
  }
  if (l.full < day - 1) l.streak = 0;
  return l;
}

export interface News { title: string; about: string; pay: number }
/** Counts it, pays for anything that finishes, and says what did */
export function count(save: Save, what: string, n: number, day: number): News[] {
  if (!(n > 0)) return [];
  const l = log(save, day), news: News[] = [], was = rank(save.data.wallet.earned);
  l.now[what] = (l.now[what] ?? 0) + n;
  l.all[what] = (l.all[what] ?? 0) + n;
  for (const t of todays(l.day)) if (!l.done.includes(t.id) && (l.now[t.count] ?? 0) >= t.need) {
    l.done.push(t.id);
    news.push({ title: "Task done", about: t.text, pay: t.pay });
  }
  if (l.done.length === 3 && l.full !== l.day) {
    l.full = l.day;
    l.streak++;
    l.all.streak = Math.max(l.all.streak ?? 0, l.streak);
    news.push({ title: "All three done", about: l.streak > 1 ? `${l.streak} days in a row` : "Come back tomorrow for three more", pay: fullPay(l.streak) });
  }
  for (const m of MEDALS) if (!save.owns(`medal:${m.id}`) && m.have(l, save) >= m.need && save.give(`medal:${m.id}`)) news.push({ title: `Badge: ${m.name}`, about: m.about, pay: MEDAL_PAY });
  const pay = news.reduce((a, e) => a + e.pay, 0);
  if (pay) save.earn(pay);
  else save.write();
  const is = rank(save.data.wallet.earned);
  if (is.level > was.level) news.push({ title: `New rank: ${is.name}`, about: `${is.from.toLocaleString("en-GB")} points earned`, pay: 0 });
  return news;
}
