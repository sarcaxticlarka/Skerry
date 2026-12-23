import { clamp, rng } from "../../engine/math.ts";
import type { CircuitSpec } from "../gp/track.ts";
import type { LevelInfo } from "../types.ts";

/** Time of day and the land it falls on. How each looks is in looks.ts */
export type Hour = "dawn" | "noon" | "gold" | "dusk" | "night" | "grey";
export type Land = "coast" | "strand" | "moor" | "pines";

export interface RoadEvent extends LevelInfo {
  circuit: CircuitSpec;
  /** Laps of the loop, or a share of one: then it is a run from one place to another */
  laps: number;
  hour: Hour;
  land: Land;
  /** Rain at the start and at the end, 0..1 */
  wet: [number, number];
  /** The best rating let in: anything quicker is held back to it */
  cap: number;
  rivals: number;
  skill: number;
  /** The place that counts as a pass */
  pass: number;
  /** Points for winning */
  prize: number;
}
const road = (seed: number, length: number, corners: number, twist: number, hills: number, half = 5.6): CircuitSpec => ({ seed, length, corners, twist, half, hills });
const ev = (id: string, name: string, hint: string, o: Omit<RoadEvent, "id" | "name" | "hint">): RoadEvent => ({ id, name, hint, ...o });

export const EVENTS: RoadEvent[] = [
  ev("coast-road", "Coast Road", "Follow the line on the road: blue is flat out, red means brake. Hold R to wind time back.", { circuit: road(5, 3000, 10, 0.12, 14, 6), laps: 0.72, hour: "gold", land: "coast", wet: [0, 0], cap: 349, rivals: 5, skill: 0, pass: 3, prize: 100 }),
  ev("harvest", "Harvest Loop", "Tuck in behind the car ahead on the straight, then pull out.", { circuit: road(12, 2100, 9, 0.3, 8, 6), laps: 2, hour: "noon", land: "strand", wet: [0, 0], cap: 349, rivals: 5, skill: 6, pass: 3, prize: 110 }),
  ev("cloudburst", "Cloudburst", "It starts dry. It won't stay dry: brake earlier once the road shines.", { circuit: road(31, 2900, 11, 0.3, 12), laps: 0.86, hour: "grey", land: "coast", wet: [0, 0.95], cap: 449, rivals: 6, skill: 8, pass: 3, prize: 130 }),
  ev("pine-pass", "Pine Pass", "Over the top the car goes light. Do your braking before the crest.", { circuit: road(7, 3400, 13, 0.45, 34), laps: 0.85, hour: "dawn", land: "pines", wet: [0, 0], cap: 449, rivals: 6, skill: 20, pass: 3, prize: 140 }),
  ev("lamps-on", "Lamps On", "Three laps into the dusk. Smooth beats brave.", { circuit: road(18, 2000, 10, 0.4, 16), laps: 3, hour: "dusk", land: "moor", wet: [0, 0], cap: 549, rivals: 7, skill: 32, pass: 3, prize: 160 }),
  ev("after-dark", "After Dark", "You can see as far as your lamps reach. The line sees further.", { circuit: road(22, 3300, 12, 0.35, 22), laps: 0.88, hour: "night", land: "pines", wet: [0, 0], cap: 549, rivals: 6, skill: 40, pass: 3, prize: 170 }),
  ev("long-water", "Long Water", "Standing water pulls at the wheel. Cross it straight.", { circuit: road(27, 3200, 12, 0.35, 12, 6), laps: 0.9, hour: "grey", land: "moor", wet: [0.9, 0.6], cap: 649, rivals: 7, skill: 38, pass: 3, prize: 190 }),
  ev("golden-hour", "Golden Hour", "Three quick laps with the sun in your eyes.", { circuit: road(34, 2300, 9, 0.2, 18, 6), laps: 3, hour: "gold", land: "moor", wet: [0, 0], cap: 649, rivals: 7, skill: 46, pass: 3, prize: 200 }),
  ev("switchbacks", "Switchbacks", "One hairpin after another. Slow in, early on the power, and use all the road.", { circuit: road(41, 3500, 18, 0.85, 36), laps: 0.92, hour: "noon", land: "pines", wet: [0, 0], cap: 649, rivals: 7, skill: 52, pass: 3, prize: 220 }),
  ev("the-strand", "The Strand", "Long, wide and very fast. Lift for nothing you don't have to.", { circuit: road(46, 4600, 11, 0.08, 10, 6.6), laps: 0.92, hour: "noon", land: "strand", wet: [0, 0], cap: 774, rivals: 7, skill: 47, pass: 3, prize: 250 }),
  ev("black-mirror", "Black Glass", "Night and rain together. Every light is there twice.", { circuit: road(52, 2500, 11, 0.4, 10, 6), laps: 2, hour: "night", land: "coast", wet: [0.95, 0.8], cap: 774, rivals: 7, skill: 48, pass: 3, prize: 280 }),
  ev("the-redline", "The Redline", "The whole island, everything you've built, and the best there are.", { circuit: road(60, 5600, 18, 0.35, 28, 6), laps: 0.95, hour: "gold", land: "coast", wet: [0, 0], cap: 999, rivals: 7, skill: 58, pass: 3, prize: 400 }),
];

/** One against one, for ever: each road is new, each rival a little quicker, and the first one lost is the last */
export interface DuelRun { duel: true; day: number; leg: number; pay: number }
export const isDuel = (c: unknown): c is DuelRun => typeof c === "object" && c !== null && (c as DuelRun).duel === true;
export const firstDuel = (day: number): DuelRun => ({ duel: true, day, leg: 1, pay: 0 });
const NAMES = ["Marram", "Selkie", "Tarn", "Skerrick", "Gloam", "Fetlar", "Corrie", "Brae", "Haar", "Sound", "Thrift", "Kelda", "Ness", "Shoal", "Fell", "Wrack"];
const FIRST = ["Upper", "Old", "Far", "Little", "West", "Cold", "Long", "High"];
export const RIVALS = ["Isla", "Bram", "Noor", "Tove", "Callum", "Mirren", "Anders", "Yusuf", "Freya", "Desh", "Orla", "Kit"];

export function duelLeg(day: number, leg: number): RoadEvent {
  const r = rng(day * 131 + leg * 977 + 5), hours: Hour[] = ["noon", "gold", "dusk", "night", "dawn", "grey"], lands: Land[] = ["coast", "strand", "moor", "pines"];
  const hour = hours[Math.floor(r() * 6)], land = lands[Math.floor(r() * 4)], rain = hour === "grey" || r() < 0.2 ? 0.4 + r() * 0.55 : 0;
  return ev(`duel-${leg}`, `${FIRST[Math.floor(r() * 8)]} ${NAMES[Math.floor(r() * 16)]}`, `Rival ${leg}: ${RIVALS[(leg * 5 + day) % 12]}. Lose, and it's over.`, {
    circuit: road(1 + Math.floor(r() * 9000), 1900 + r() * 700, 8 + Math.floor(r() * 4), 0.15 + r() * 0.5, 6 + r() * 22), laps: 0.85, hour, land, wet: [rain, clamp(rain + (rain ? r() - 0.5 : 0), 0, 1)],
    cap: 999, rivals: 1, skill: clamp(6 + leg * 8, 0, 100), pass: 1, prize: 30 + leg * 10,
  });
}
/** Past the best a driver can do, the rival's car goes on getting better */
export const duelEdge = (leg: number): number => Math.max(-20, -26 + leg * 6);
