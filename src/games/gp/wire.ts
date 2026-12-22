import type { FreeChoice } from "./profile.ts";
import type { Livery } from "./race.ts";

/**
 * What the game and the room server say to each other. JSON for anything rare; positions go as bytes, twenty times a
 * second. The server passes positions on without looking inside, so the game can change without the server knowing.
 */
export const PROTOCOL = 1, ROOM_MAX = 8, SEND_HZ = 20;

export interface Member {
  id: number;
  name: string;
  livery: Livery;
  ready: boolean;
}
export interface RoomState {
  code: string;
  host: number;
  members: Member[];
  choice: FreeChoice;
  racing: boolean;
}
export type ToServer =
  | { t: "hello"; v: number; name: string; livery: Livery; code: string | null; choice: FreeChoice }
  | { t: "ping"; at: number } | { t: "ready"; on: boolean } | { t: "choice"; choice: FreeChoice } | { t: "start" }
  | { t: "home"; entry: number; time: number; best: number; out: boolean };
export type FromServer =
  | { t: "you"; id: number } | { t: "room"; room: RoomState } | { t: "pong"; at: number; now: number }
  | { t: "start"; go: number; order: number[]; choice: FreeChoice; seed: number }
  | { t: "home"; from: number; entry: number; time: number; best: number; out: boolean } | { t: "gone"; id: number } | { t: "error"; why: string };

/** One car: entry, flags, then 11 numbers */
export const CAR_BYTES = 2 + 11 * 4;
export interface CarState {
  entry: number;
  flags: number;
  /** race time, x, z, yaw, vx, vz, spin, steer, revs, throttle, distance */
  v: number[];
}
export function pack(cars: CarState[]): ArrayBuffer {
  const b = new ArrayBuffer(cars.length * CAR_BYTES), d = new DataView(b);
  cars.forEach((c, i) => {
    const o = i * CAR_BYTES;
    d.setUint8(o, c.entry);
    d.setUint8(o + 1, c.flags);
    c.v.forEach((n, j) => d.setFloat32(o + 2 + j * 4, n, true));
  });
  return b;
}
/** From the server: the sender's id, then its cars. Anything malformed is dropped */
export function unpack(b: ArrayBuffer): { from: number; cars: CarState[] } | null {
  if (b.byteLength < 1 + CAR_BYTES || (b.byteLength - 1) % CAR_BYTES) return null;
  const d = new DataView(b), cars: CarState[] = [];
  for (let o = 1; o < b.byteLength; o += CAR_BYTES) {
    const v = Array.from({ length: 11 }, (_, j) => d.getFloat32(o + 2 + j * 4, true));
    if (!v.every(Number.isFinite)) return null;
    cars.push({ entry: d.getUint8(o), flags: d.getUint8(o + 1), v });
  }
  return { from: d.getUint8(0), cars };
}
export const cleanCode = (s: string): string => s.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
