import { clamp, rng } from "../../engine/math.ts";
import { CARGO, NIGHT, type CargoKind, type DockLevel } from "./levels.ts";

/** The Night Shift: ship after ship until too much is in the harbour. Everything carried from one to the next */
export interface Shift {
  day: number;
  /** Ships sent off so far */
  ships: number;
  /** Pieces overboard or left on the quay, out of ALLOWED for the whole night */
  lost: number;
  tonnes: number;
  care: number;
  chain: number;
  time: number;
}
export const ALLOWED = 3;
export const startShift = (day: number): Shift => ({ day, ships: 0, lost: 0, tonnes: 0, care: 0, chain: 0, time: 0 });

const NAMES = ["Wilhelmina", "Skua", "Two Sisters", "Good Intent", "Moss Rose", "Ragna", "Early Bird", "Provider", "Lodestar", "Kittiwake", "Old Nick", "Verity", "Bonny Jean", "Halcyon", "Tystie", "Reaper"];
const HULLS = [0xd8402f, 0x23579b, 0x2f6b57, 0xe0a021, 0x3f8fa8, 0x7a3550];
/** When each kind first turns up on the quay */
const FROM: [CargoKind, number][] = [["crate", 0], ["chest", 0], ["engine", 1], ["bale", 2], ["barrel", 3], ["girder", 3], ["ice", 5], ["piano", 6]];

/** Ship n of a night: narrower, fuller, rougher and more hurried than the last, and the same for everyone that day */
export function shiftShip(s: Shift): DockLevel {
  const n = s.ships, r = rng(s.day * 211 + n * 37 + 9), hard = 1 - Math.exp(-n / 7);
  const deck = Math.round((11 - hard * 2.6 + (r() - 0.5) * 0.8) * 10) / 10, count = Math.min(8, 4 + Math.floor(n * 0.5));
  const pool = FROM.filter(([, at]) => at <= n).map(([k]) => k), manifest: CargoKind[] = [];
  const has = (k: CargoKind) => manifest.filter((m) => m === k).length;
  // Two layers is a fair load. More than that and it's a tower
  let room = deck * 1.75;
  while (manifest.length < count) {
    let k = pool[Math.floor(r() * pool.length)];
    // Something flat first, a floor before girders, and never a deck full of things that roll or slide
    if ((manifest.length < 2 && k !== "crate" && k !== "chest" && k !== "engine") || has(k) >= (k === "piano" || k === "girder" ? 1 : k === "crate" || k === "chest" ? 4 : 2) || CARGO[k].w > room) k = r() < 0.5 ? "crate" : "chest";
    if (CARGO[k].w > room) break;
    manifest.push(k);
    room -= CARGO[k].w;
  }
  const windy = n >= 2 && r() < 0.45, wind = windy ? (r() < 0.5 ? -1 : 1) * (15 + 30 * hard * r()) : 0;
  return {
    id: `shift-${n}`, name: NAMES[Math.floor(r() * NAMES.length)], hint: "", manifest, deck, bulwark: 0.75, ballast: clamp(1 + (10.5 - deck) * 0.3, 1, 1.7),
    spare: ALLOWED - s.lost, swell: Math.round(hard * (0.08 + r() * 0.12) * 100) / 100, period: 6.5 - hard * 1.2, wind, gust: windy ? 15 + 25 * hard : 0,
    sails: Math.round(manifest.length * (17 - hard * 6) + 10), look: { ...NIGHT, hull: HULLS[Math.floor(r() * HULLS.length)] },
  };
}
