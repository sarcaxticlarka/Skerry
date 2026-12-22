import { rng } from "../../engine/math.ts";
import { TOWERS, type Box, type Mover, type Row, type Spot, type TowerLevel, type Vent, type Wind } from "./levels.ts";

/**
 * One flight of the Long Stair. Each begins and ends on the same landing in the middle of the tower, so any can follow
 * any, either way round. Heights count from the landing you stand on; `h` is where the next one is.
 */
export interface Flight {
  id: string;
  h: number;
  /** 0 comes up from the start, higher only further up */
  hard: number;
  solid?: Box[];
  planks?: Row[];
  crumble?: Row[];
  spikes?: Row[];
  springs?: Spot[];
  movers?: Mover[];
  vents?: Vent[];
  wind?: Wind[];
  can?: Spot;
}
const WIDE = 26;

export const FLIGHTS: Flight[] = [
  { id: "steps", h: 8, hard: 0, planks: [[5, 1, 4], [3, 3, 3], [6, 5, 4]], can: [3.6, 6.4] },
  { id: "zigzag", h: 10, hard: 0, planks: [[18, 1, 4], [12, 3, 3], [5, 5, 4], [9, 7, 2]], can: [21, 4] },
  { id: "loose", h: 8, hard: 0, crumble: [[17, 1, 3], [20, 3, 3], [16, 5, 3]], can: [22, 6] },
  { id: "chimney", h: 11, hard: 0, solid: [[19, 4, 1, 6]], planks: [[17, 1, 7]], can: [22, 11.2] },
  { id: "spring", h: 9, hard: 0, solid: [[18, -1, 4, 1]], springs: [[20, 0]], planks: [[18, 5, 4]], can: [20.5, 9] },
  { id: "lift", h: 9, hard: 1, movers: [{ at: [5, 0], w: 3, by: [0, 7], period: 4.4 }], planks: [[2, 3, 2]], can: [3, 5.5] },
  { id: "draught", h: 11, hard: 1, wind: [{ box: [18, 0, 5, 12], x: 0, up: 1 }], can: [21.5, 8] },
  { id: "steam", h: 9, hard: 1, planks: [[4, 1, 5], [8, 3, 3], [3, 5, 5], [7, 7, 2]], vents: [{ at: [5, 6], h: 3, period: 2.6, on: 1 }, { at: [6, 2], h: 3, period: 2.6, on: 1, phase: 0.5 }], can: [3.4, 8] },
  { id: "teeth", h: 9, hard: 1, solid: [[17, 1, 6, 1], [3, 4, 5, 1]], spikes: [[20, 2, 1], [5, 5, 1]], planks: [[11, 3, 3], [8, 6, 2]], can: [22.4, 3.2] },
  { id: "ferry", h: 9, hard: 2, movers: [{ at: [3, 1], w: 3, by: [4, 0], period: 3.6 }, { at: [3, 4], w: 3, by: [5, 0], period: 3.6, phase: 0.5 }], planks: [[2, 6, 3]], can: [3.4, 8.6] },
  { id: "rotten-shaft", h: 13, hard: 2, solid: [[19, 4, 1, 8]], crumble: [[17, 1, 7]], can: [21.8, 9] },
  { id: "gale", h: 9, hard: 2, planks: [[17, 1, 3], [21, 3, 3], [17, 5, 3]], wind: [{ box: [2, 0, 22, 9], x: -3.4, period: 3.2 }], can: [22.6, 5.6] },
  { id: "hot-lift", h: 12, hard: 3, movers: [{ at: [18, 0], w: 3, by: [0, 9], period: 5 }], vents: [{ at: [19, 4], h: 2.5, period: 2.5, on: 0.7 }], planks: [[16, 9, 2]], can: [22.6, 6] },
  { id: "needles", h: 10, hard: 3, crumble: [[17, 1, 2], [21, 3, 2], [17, 5, 2], [20, 7, 2]], spikes: [], solid: [[23, 5, 1, 1]], can: [18, 8.4] },
];

const mirror = (f: Flight): Flight => ({
  ...f,
  solid: f.solid?.map(([x, y, w, h]) => [WIDE - x - w, y, w, h]), planks: f.planks?.map(([x, y, w]) => [WIDE - x - w, y, w]),
  crumble: f.crumble?.map(([x, y, w]) => [WIDE - x - w, y, w]), spikes: f.spikes?.map(([x, y, w]) => [WIDE - x - w, y, w]),
  springs: f.springs?.map(([x, y]) => [WIDE - 1 - x, y]), can: f.can && [WIDE - f.can[0], f.can[1]],
  movers: f.movers?.map((m) => ({ ...m, at: [WIDE - m.at[0] - m.w, m.at[1]], by: [-m.by[0], m.by[1]] })),
  vents: f.vents?.map((v) => ({ ...v, at: [WIDE - 1 - v.at[0], v.at[1]] })),
  wind: f.wind?.map((w) => ({ ...w, x: -w.x, box: [WIDE - w.box[0] - w.box[2], w.box[1], w.box[2], w.box[3]] })),
});

/** Stacks flights into one tower, with a lamp on every third landing */
export function stack(flights: Flight[], look = TOWERS[1].look): TowerLevel {
  const solid: Box[] = [], planks: Row[] = [], crumble: Row[] = [], spikes: Row[] = [], springs: Spot[] = [], movers: Mover[] = [], vents: Vent[] = [], wind: Wind[] = [], cans: Spot[] = [], lamps: Spot[] = [];
  let y = 2;
  solid.push([0, 0, WIDE, 2]);
  flights.forEach((f, i) => {
    for (const [x, b, w, h] of f.solid ?? []) solid.push([x, y + b, w, h]);
    for (const [x, b, w] of f.planks ?? []) planks.push([x, y + b, w]);
    for (const [x, b, w] of f.crumble ?? []) crumble.push([x, y + b, w]);
    for (const [x, b, w] of f.spikes ?? []) spikes.push([x, y + b, w]);
    for (const [x, b] of f.springs ?? []) springs.push([x, y + b]);
    for (const m of f.movers ?? []) movers.push({ ...m, at: [m.at[0], y + m.at[1]] });
    for (const v of f.vents ?? []) vents.push({ ...v, at: [v.at[0], y + v.at[1]] });
    for (const w of f.wind ?? []) wind.push({ ...w, box: [w.box[0], y + w.box[1], w.box[2], w.box[3]] });
    if (f.can) cans.push([f.can[0], y + f.can[1]]);
    y += f.h;
    planks.push([10, y - 1, 6]);
    if (i % 3 === 2) lamps.push([13, y]);
  });
  const top = y + 12;
  solid.push([0, 0, 2, top], [24, 0, 2, top]);
  return {
    id: "long-stair", name: "The Long Stair", hint: "The sea never stops rising. A lit lamp pushes it back.",
    size: [WIDE, top], start: [13, 2], goal: [13, y], solid, planks, crumble, spikes, springs, movers, vents, wind, cans, lamps,
    tide: 0.55, chase: true, quick: 1e9, indoors: true, look,
  };
}

/** The same tower for the same seed. Nobody has reached the top of one */
export function longStair(seed: number, count = 84): TowerLevel {
  const r = rng(seed * 7919 + 11), out: Flight[] = [];
  let last = "";
  for (let i = 0; i < count; i++) {
    const hard = i < 4 ? 0 : i < 11 ? 1 : i < 20 ? 2 : 3, from = FLIGHTS.filter((f) => f.id !== last && f.hard <= hard && (i < 24 || f.hard > 0)), f = from[Math.floor(r() * from.length)];
    last = f.id;
    out.push(r() < 0.5 ? f : mirror(f));
  }
  return stack(out, TOWERS[[1, 5, 1, 4][seed % 4]].look);
}
