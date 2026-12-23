import { rng } from "../../engine/math.ts";
import { STAGES, type StageLevel, type Surface } from "./levels.ts";
import { DS, SURFACES, type Road } from "./road.ts";

/** What is carried from one leg of the long road to the next */
export interface LongRun {
  long: true;
  day: number;
  leg: number;
  /** Seconds left */
  clock: number;
  metres: number;
  style: number;
  time: number;
}
export const firstLeg = (day: number): LongRun => ({ long: true, day, leg: 1, clock: 10, metres: 0, style: 0, time: 0 });
export const isLong = (c: unknown): c is LongRun => !!c && typeof c === "object" && (c as LongRun).long === true;

const NAMES = ["Outskerry", "Selkie Isle", "Gannet Holm", "Muckle Ness", "The Calf", "Stour Island", "Hildasay", "Little Fetlar", "Brimness", "Swona", "Copinsay", "The Clett"];

/** A leg nobody wrote down: always heading roughly north, so the road can never cross itself */
export function longLeg(day: number, leg: number): StageLevel {
  const r = rng(day * 131 + leg * 977 + 5), hard = Math.min(1, (leg - 1) / 8), from = STAGES[leg === 1 ? 0 : Math.floor(r() * STAGES.length)];
  const parts = ["S90"];
  let yaw = 0, metres = 90, aside = 0, last = 0;
  while (metres < 1500 + hard * 500) {
    const radius = Math.round(30 + r() * (52 - hard * 22) + (r() < 0.2 ? 20 : 0)), big = 35 + r() * (45 + hard * 40);
    // Turn back towards north when far off it, or when the road has wandered a long way to one side
    const lean = yaw + aside / 260, dir = Math.abs(lean) > 0.55 ? -Math.sign(lean) : r() < 0.68 ? -last || 1 : last || -1;
    const most = 1.35 - yaw * dir, turn = Math.min((big * Math.PI) / 180, most);
    if (turn > 0.35) {
      parts.push(`${dir > 0 ? "L" : "R"}${Math.round((turn * 180) / Math.PI)}/${radius}`);
      yaw += turn * dir;
      metres += turn * radius;
      aside += Math.sin(yaw - (turn * dir) / 2) * turn * radius;
      last = dir;
    }
    const s = Math.round(30 + r() * (80 - hard * 30)), jump = s > 72 && r() < 0.4;
    parts.push(`S${jump ? s + 30 : s}${jump ? "J" : ""}`);
    metres += s;
    aside += Math.sin(yaw) * s;
  }
  parts.push("S100");
  const all = [...from.surfaces.map((x) => x[1]), ...(r() < 0.5 && from.weather !== "snow" ? (["gravel", "tarmac"] as Surface[]) : [])], n = from.weather === "snow" ? 1 : 1 + Math.floor(r() * 3);
  const surfaces: [number, Surface][] = Array.from({ length: n }, (_, i) => [i / n, all[Math.floor(r() * all.length)]]);
  return { ...from, id: `long-${leg}`, name: NAMES[Math.floor(rng(day * 17 + leg)() * NAMES.length)], hint: `Leg ${leg}. ${{ clear: "Clear", rain: "Rain", fog: "Fog", snow: "Snow" }[from.weather]}${from.night ? ", and dark" : ""}. Each gate buys you time.`, seed: day * 7 + leg * 31, width: 8.8 - hard * 1.6, road: parts.join(" "), surfaces, limit: 1e9, quick: 0, fast: 0 };
}

/** Seconds a good drive takes to each sample: as fast as each corner holds, with real braking and pulling away between */
export function pace(road: Road): Float32Array {
  const { n } = road, v = new Float32Array(n), t = new Float32Array(n), grip = (i: number) => SURFACES[road.surfaceNameAt(i * DS)].grip * 9.8;
  for (let i = 0; i < n; i++) v[i] = Math.min(34, Math.sqrt((grip(i) * 0.62) / Math.max(0.001, Math.abs(road.curve[i]))));
  for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * grip(i) * 0.6 * DS));
  v[Math.floor(road.start / DS)] = 3;
  for (let i = Math.floor(road.start / DS) + 1; i < n; i++) {
    v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * Math.min(4.6, grip(i) * 0.7) * DS));
    t[i] = t[i - 1] + DS / v[i];
  }
  return t;
}

export interface Gate {
  at: number;
  give: number;
}
/** Gates about every 400 m. How much more than a good drive needs each one gives shrinks with every leg, so any run ends */
export function gates(road: Road, leg: number): Gate[] {
  const t = pace(road), out: Gate[] = [], count = Math.round((road.finish - road.start) / 400), slack = 1.24 - 0.5 * (1 - Math.exp(-(leg - 1) / 4)) - 0.014 * (leg - 1);
  let was = 0;
  for (let i = 1; i <= count; i++) {
    const at = road.start + ((road.finish - road.start) * i) / count, now = t[Math.min(road.n - 1, Math.floor(at / DS))];
    out.push({ at, give: Math.max(4, Math.round((now - was) * slack)) });
    was = now;
  }
  return out;
}
