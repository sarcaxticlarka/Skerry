import { clamp } from "../../engine/math.ts";
import type { PageRules, Save } from "../../engine/save.ts";
import { carById, CARS, HELPS, LEVELS, noParts, PAINTS, rating, STAGES, tuneOf, type CarId, type PartId, type Parts } from "./cars.ts";
import type { Seat } from "./race.ts";

export const RL = "redline";
/** Redline's page in the save. What is owned is kept by the shop, like everything else that is bought */
export interface Profile {
  rev: number;
  car: CarId;
  /** The paint on each car */
  paint: Record<string, string>;
  help: string;
  level: string;
  guide: boolean;
  duels: number;
  cam: number;
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const one = (v: unknown, of: readonly { id: string }[], or: string): string => (of.some((o) => o.id === v) ? (v as string) : or);
const whole = (v: unknown, hi: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.round(clamp(v, 0, hi)) : 0);

export const pageRules: PageRules<Profile> = {
  parse(raw) {
    const r = isObj(raw) ? raw : {}, p = isObj(r.paint) ? r.paint : {};
    return {
      rev: whole(r.rev, 1e12), car: one(r.car, CARS, "pip") as CarId, paint: Object.fromEntries(CARS.map((c, i) => [c.id, one(p[c.id], PAINTS, PAINTS[i % 4].id)])),
      help: one(r.help, HELPS, "easy"), level: one(r.level, LEVELS, "fair"), guide: r.guide !== false, duels: whole(r.duels, 1e5), cam: whole(r.cam, 2),
    };
  },
  merge: (mine, stored) => ({ ...(stored.rev > mine.rev ? stored : mine), duels: Math.max(mine.duels, stored.duels) }),
};
export const profile = (save: Save): Profile => save.page<Profile>(RL);
export function keep(save: Save, change: Partial<Profile>): void {
  Object.assign(profile(save), change);
  profile(save).rev++;
  save.write();
}

export const carItem = (id: CarId): string => `rl:car:${id}`;
export const paintItem = (id: string): string => `rl:paint:${id}`;
export const partItem = (car: CarId, part: PartId, stage: number): string => `rl:part:${car}:${part}:${stage}`;
export const owned = (save: Save, id: CarId): boolean => carById(id).cost === 0 || save.owns(carItem(id));
/** The car in use: one that isn't owned after all falls back to the first */
export const myCar = (save: Save): CarId => (owned(save, profile(save).car) ? profile(save).car : "pip");
/** Stages are bought in order, so what is fitted is simply what is owned */
export function partsOf(save: Save, car: CarId): Parts {
  const p = noParts();
  for (const id of Object.keys(p) as PartId[]) while (p[id] < STAGES && save.owns(partItem(car, id, p[id] + 1))) p[id]++;
  return p;
}
export const myRating = (save: Save): number => rating(carById(myCar(save)), tuneOf(partsOf(save, myCar(save))));
export function mySeat(save: Save, name: string): Seat {
  const p = profile(save), id = myCar(save), paint = PAINTS.find((c) => c.id === p.paint[id]) ?? PAINTS[0];
  return { spec: carById(id), tune: tuneOf(partsOf(save, id)), help: HELPS.find((h) => h.id === p.help)!.help, paint: paint.color, finish: paint.finish, name };
}
