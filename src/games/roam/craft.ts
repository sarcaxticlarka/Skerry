import { clamp, clamp01, damp } from "../../engine/math.ts";
import { HATCH, type CarSpec } from "../rally/car.ts";
import type { Island } from "./map.ts";

/** Everything on the island that can be driven, sailed or flown */
export type Kind = "hopper" | "mule" | "swift" | "boat" | "glider";
export const CRAFT: Record<Kind, { name: string; about: string; spec?: CarSpec; reach: number }> = {
  hopper: { name: "Hopper", about: "Light and forgiving, happiest on gravel", spec: HATCH, reach: 3.6 },
  mule: { name: "Mule", about: "Heavy, slow to stop, will climb anything", reach: 3.8, spec: { mass: 1850, power: 135000, pull: 13500, front: 0.35, brake: 17500, spring: 40000, damp: [3800, 5200], bars: [3500, 5200], grip: 0.93, tail: 0.98, lock: 0.9 } },
  swift: { name: "Swift", about: "All its power at the back. Be gentle with it", reach: 3.6, spec: { mass: 1240, power: 285000, pull: 9800, front: 0, brake: 16500, spring: 38000, damp: [3300, 4400], bars: [9000, 9500], grip: 1.16, tail: 1.05, lock: 0.95 } },
  boat: { name: "Packet", about: "A fast launch. It slides more than it steers", reach: 6.5 },
  glider: { name: "Kittiwake", about: "Dive for speed, spend it on height", reach: 4 },
};
const G = 9.8;

export interface Pose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number }

/** A small planing hull: it floats on the same waves the sea is drawn with */
export class Boat implements Pose {
  x = 0; y = 0; z = 0; yaw = 0; pitch = 0; roll = 0;
  vx = 0; vy = 0; vz = 0; turn = 0;
  impact = 0;
  wet = true;
  put(x: number, z: number, yaw: number): void {
    Object.assign(this, { x, z, yaw, y: 0.1, vx: 0, vy: 0, vz: 0, turn: 0, pitch: 0, roll: 0 });
  }
  get speed(): number {
    return Math.hypot(this.vx, this.vz);
  }
  step(dt: number, steer: number, gas: number, brake: number, land: Island, wave: (x: number, z: number) => number): void {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let fwd = this.vx * s + this.vz * c, side = this.vx * c - this.vz * s;
    const bow = wave(this.x + s * 2.4, this.z + c * 2.4), stern = wave(this.x - s * 2, this.z - c * 2), port = wave(this.x + c * 1.1, this.z - s * 1.1), star = wave(this.x - c * 1.1, this.z + s * 1.1);
    const deep = (bow + stern) / 2 - this.y;
    this.wet = deep > -0.12;
    this.vy += (-G + (this.wet ? clamp(deep * 42 + 5, 0, 46) - this.vy * 3.6 : 0)) * dt;
    this.y += this.vy * dt;
    if (this.wet) {
      fwd += (gas * 9.6 - brake * 6 - fwd * 0.16 - fwd * Math.abs(fwd) * 0.0135) * dt;
      side *= Math.exp(-(1.5 + Math.abs(fwd) * 0.05) * dt);
      const bite = clamp(fwd / 7, -0.6, 1);
      this.turn = damp(this.turn, steer * bite * (1.25 - 0.45 * clamp01(fwd / 26)), 3.4, dt);
    }
    this.yaw += this.turn * dt;
    const s2 = Math.sin(this.yaw), c2 = Math.cos(this.yaw);
    this.vx = s2 * fwd + c2 * side;
    this.vz = c2 * fwd - s2 * side;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    const plane = clamp01(fwd / 16);
    this.pitch = damp(this.pitch, this.wet ? Math.atan2(stern - bow, 4.4) * (1 - plane * 0.5) - gas * 0.1 * (1 - plane * 0.55) - 0.03 * plane : this.pitch + 0.1, 5, dt);
    this.roll = damp(this.roll, Math.atan2(port - star, 2.2) * 0.7 - this.turn * clamp01(fwd / 14) * 0.3, 4.5, dt);
    // Shallows and walls: turned back towards deeper water
    for (const k of [2.6, -2]) {
      const px = this.x + s2 * k, pz = this.z + c2 * k, floor = land.ground(px, pz);
      if (floor < -0.75) continue;
      const nx = land.ground(px - 1.5, pz) - land.ground(px + 1.5, pz), nz = land.ground(px, pz - 1.5) - land.ground(px, pz + 1.5), l = Math.hypot(nx, nz) || 1, vn = (this.vx * nx + this.vz * nz) / l, out = Math.min(0.5, (floor + 0.75) * 0.25);
      this.x += (nx / l) * out;
      this.z += (nz / l) * out;
      if (vn >= 0) continue;
      this.vx -= (nx / l) * vn * 1.3;
      this.vz -= (nz / l) * vn * 1.3;
      this.impact = Math.max(this.impact, -vn);
    }
  }
}

/** A hang glider. It only ever trades height for speed; more height has to be found in rising air */
export class Glider implements Pose {
  x = 0; y = 0; z = 0; yaw = 0; pitch = 0; roll = 0;
  v = 0;
  /** Metres a second the air here is rising */
  lift = 0;
  climb = 0;
  flying = false;
  put(x: number, y: number, z: number, yaw: number): void {
    Object.assign(this, { x, y, z, yaw, pitch: 0, roll: 0, v: 0, lift: 0, climb: 0, flying: false });
  }
  launch(): void {
    this.v = 13.5;
    this.y += 2.2;
    this.pitch = 0.02;
    this.flying = true;
  }
  get speed(): number {
    return this.v;
  }
  /** True when it touches down */
  step(dt: number, steer: number, dive: number, pull: number, land: Island, air: number): boolean {
    this.lift = damp(this.lift, air, 1.4, dt);
    const slow = clamp01((9.5 - this.v) / 2.5); // Too slow, and the nose drops whatever the pilot wants
    const want = -0.105 - dive * 0.42 + pull * 0.42;
    this.pitch = damp(this.pitch, want * (1 - slow) - 0.42 * slow, 2.1, dt);
    this.roll = damp(this.roll, steer * 0.82, 2.4, dt);
    this.v += (-G * Math.sin(this.pitch) - this.v * this.v * 0.0061 * (1 + this.roll * this.roll * 0.35)) * dt;
    this.v = Math.max(4, this.v);
    this.yaw += ((G * Math.tan(this.roll)) / this.v) * dt * 0.85;
    const flat = Math.cos(this.pitch) * this.v;
    this.climb = Math.sin(this.pitch) * this.v + this.lift;
    this.x += Math.sin(this.yaw) * flat * dt;
    this.z += Math.cos(this.yaw) * flat * dt;
    this.y += this.climb * dt;
    const floor = Math.max(0, land.ground(this.x, this.z));
    return this.y - 1.1 <= floor;
  }
}
