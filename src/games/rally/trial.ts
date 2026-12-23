import { rng } from "../../engine/math.ts";
import { STAGES, type StageLevel, type Surface } from "./levels.ts";
import type { Road } from "./road.ts";

/** What is carried from one road of the drift trial to the next */
export interface DriftRun {
  drift: true;
  day: number;
  leg: number;
  score: number;
  perfect: number;
}
export const firstDrift = (day: number): DriftRun => ({ drift: true, day, leg: 1, score: 0, perfect: 0 });
export const isDrift = (c: unknown): c is DriftRun => !!c && typeof c === "object" && (c as DriftRun).drift === true;

const NAMES = ["Kelp Hill", "The Esses", "Quarry Bends", "Gannet Hairpins", "Smokehouse Road", "The Corkscrew", "Peat Bank", "Customs Hill", "Salt Pans", "Long Shore"];
/** Two of each before the next is asked for: tarmac shows it off, gravel forgives, snow goes on for ever */
const GROUND: Surface[] = ["tarmac", "tarmac", "gravel", "tarmac", "snow", "gravel"];

/** Wide, and nearly all corners: swinging from one side of north to the other, so it never crosses itself */
export function driftLeg(day: number, leg: number): StageLevel {
  const r = rng(day * 173 + leg * 691 + 3), ground = GROUND[(leg - 1) % GROUND.length], hard = Math.min(1, (leg - 1) / 7);
  const looks = STAGES.filter((s) => (s.weather === "snow") === (ground === "snow") && s.weather !== "fog" && s.weather !== "rain"), from = looks[Math.floor(r() * looks.length)];
  const parts = ["S90"], corners = 7 + Math.round(hard * 3), wide = ground === "snow" ? 1.45 : ground === "gravel" ? 1.15 : 1;
  let yaw = 0, metres = 160, dir = r() < 0.5 ? 1 : -1;
  for (let i = 0; i < corners; i++) {
    const most = 1.3 - yaw * dir, turn = Math.min(most, 0.95 + r() * (0.8 + hard * 0.7)), radius = Math.round((36 + r() * (24 - hard * 8)) * wide);
    parts.push(`${dir > 0 ? "L" : "R"}${Math.round((turn * 180) / Math.PI)}/${radius}`);
    const s = Math.round(26 + r() * 26);
    yaw += turn * dir;
    metres += turn * radius + s;
    dir = -dir;
    parts.push(`S${s}`);
  }
  parts.push("S70");
  return {
    ...from, id: `drift-${leg}`, name: NAMES[Math.floor(rng(day * 19 + leg * 7)() * NAMES.length)], hint: `Road ${leg}, on ${ground}. Slide through every marked corner.`,
    seed: day * 11 + leg * 37, road: parts.join(" "), surfaces: [[0, ground]], width: 12.5, hills: 5, limit: Math.round(metres / (ground === "snow" ? 8.5 : 10.5)) + 15, quick: 60, fast: 50,
  };
}

/** A corner that counts: the more of it is driven sideways, the more it pays */
export interface Zone {
  at: number;
  end: number;
  dir: number;
  metres: number;
  slid: number;
  /** 0 missed, 1 good, 2 great, 3 perfect; -1 until it is behind you */
  grade: number;
}
export const GRADES = ["Too straight", "Good corner", "Great corner", "Perfect corner"] as const;
export const BONUS = [0, 60, 150, 300] as const;

export const zones = (road: Road): Zone[] => road.notes.filter((n) => n.dir).map((n) => ({ at: n.at + 3, end: n.end - 3, dir: n.dir, metres: 0, slid: 0, grade: -1 }));
export const gradeOf = (z: Zone): number => {
  const share = z.metres > 4 ? z.slid / z.metres : 0;
  return share > 0.85 ? 3 : share > 0.6 ? 2 : share > 0.35 ? 1 : 0;
};
/** What a road asks for before it lets you on to the next. It goes on rising, so every run ends somewhere */
export const goal = (leg: number, corners: number): number => Math.round((corners * (80 + (leg - 1) * 30 + (leg - 1) ** 2 * 6)) / 50) * 50;
