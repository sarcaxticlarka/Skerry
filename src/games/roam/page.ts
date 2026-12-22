import type { PageRules } from "../../engine/save.ts";
import type { Kind } from "./craft.ts";
import { PAINT_COUNT } from "./paints.ts";
import { FLOATS } from "./jobs.ts";

/** What Shore Leave remembers, beyond the errands done */
export interface Log {
  floats: number[];
  ramps: number[];
  /** Longest jump, metres; longest run of odd jobs; how many done in all */
  jump: number;
  streak: number;
  jobs: number;
  paint: Partial<Record<Kind, number>>;
}
export const ROAM = "roam";
const list = (v: unknown, max: number): number[] => (Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < max))] : []);
const num = (v: unknown, max: number): number => (typeof v === "number" && v >= 0 ? Math.min(v, max) : 0);

export const roamRules: PageRules<Log> = {
  parse(raw) {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, p = (r.paint && typeof r.paint === "object" ? r.paint : {}) as Record<string, unknown>, paint: Log["paint"] = {};
    for (const k of ["hopper", "mule", "swift"] as const) if (Number.isInteger(p[k]) && (p[k] as number) >= 0 && (p[k] as number) < PAINT_COUNT) paint[k] = p[k] as number;
    return { floats: list(r.floats, FLOATS.length), ramps: list(r.ramps, 20), jump: num(r.jump, 500), streak: Math.floor(num(r.streak, 1e5)), jobs: Math.floor(num(r.jobs, 1e7)), paint };
  },
  merge(a, b) {
    return { floats: [...new Set([...a.floats, ...b.floats])], ramps: [...new Set([...a.ramps, ...b.ramps])], jump: Math.max(a.jump, b.jump), streak: Math.max(a.streak, b.streak), jobs: Math.max(a.jobs, b.jobs), paint: { ...b.paint, ...a.paint } };
  },
};
