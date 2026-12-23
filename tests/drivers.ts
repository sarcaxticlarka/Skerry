import type { Action, Controls } from "../src/engine/input.ts";
import { clamp, wrapAngle } from "../src/engine/math.ts";
import { CARGO, type DockLevel } from "../src/games/cargo/levels.ts";
import type { DockSim } from "../src/games/cargo/sim.ts";
import type { RallySim } from "../src/games/rally/sim.ts";
import { Rider } from "../src/games/climb/driver.ts";
import type { ClimbSim } from "../src/games/climb/sim.ts";

/** Plain-object controls for headless play */
export class Hands implements Controls {
  held: Partial<Record<Action, number>> = {};
  pressed = new Set<Action>();
  /** Standing correction for wind, learnt as the bot goes */
  trim = 0;
  /** Which piece is on the hook, and since when: patience runs out */
  piece = -1;
  since = 0;
  value(a: Action): number {
    return this.held[a] ?? 0;
  }
  take(a: Action): boolean {
    return this.pressed.delete(a);
  }
}

/** Follows the middle of the road and brakes for corners. `pace` is the share of the grip it dares to use. */
export function driveRally(sim: RallySim, hands: Hands, pace: number): void {
  const { car, road } = sim;
  const look = road.at(car.s + 5 + car.speed * 0.45);
  const err = wrapAngle(Math.atan2(look.x - car.x, look.z - car.z) - car.yaw);
  const steer = clamp(err * 3, -1, 1);
  let target = 60;
  for (let d = 0; d < 90; d += 4) {
    const s = car.s + d, i = Math.min(road.n - 1, Math.floor(s / 2));
    const mu = { tarmac: 1.05, gravel: 0.78, sand: 0.68, snow: 0.45 }[road.surfaceNameAt(s)] * 10 * pace;
    const corner = Math.sqrt(mu / Math.max(0.001, Math.abs(road.curve[i])));
    target = Math.min(target, Math.sqrt(corner * corner + 2 * mu * 0.75 * d));
  }
  hands.held = {
    left: Math.max(0, steer), right: Math.max(0, -steer),
    up: car.speed < target ? 1 : 0, down: car.speed > target + 1.5 ? 1 : 0,
  };
}

/** Slides every corner: handbrake and wheel to start it, then steers the slide along the road. `nerve` is how fast it dares */
export function driftRally(sim: RallySim, hands: Hands, nerve: number): void {
  const { car, road } = sim, next = road.notes.find((n) => n.dir && n.end > car.s + 2);
  driveRally(sim, hands, nerve);
  if (!next || car.s < next.at - 3 - car.speed * 0.28) return;
  const look = road.at(car.s + 6 + car.speed * 0.5), way = Math.atan2(car.vx, car.vz), d = next.dir, off = wrapAngle(Math.atan2(look.x - car.x, look.z - car.z) - way) * d;
  const into = car.drift ? clamp(off * 4 - 0.35, -0.5, 1) : 1, steer = into * d;
  hands.held.left = Math.max(0, steer);
  hands.held.right = Math.max(0, -steer);
  hands.held.act = 1;
  if (hands.held.down) hands.held = { ...hands.held, down: car.drift ? 0 : 1, up: 0 };
}

/** A patient crane driver: goes to a spot, waits for the swing to die, lowers and lets go */
export function driveCrane(sim: DockSim, hands: Hands, plan: number[]): void {
  hands.held = {};
  const p = sim.current;
  if (sim.phase !== "carrying" || !p) return;
  const goal = plan[p.order] + sim.ship.x, b = p.body;
  if (hands.piece !== p.body.id) {
    hands.piece = p.body.id;
    hands.since = sim.time;
  }
  const loose = 1 + Math.max(0, sim.time - hands.since - 7) * 0.35;
  const swing = b.x - sim.trolley;
  const err = goal - b.x;
  // Chasing the load, not the target, is what kills a swing
  if (sim.level.wind && Math.abs(err) < 3 && Math.abs(b.vx) < 1) hands.trim = clamp(hands.trim + err * 0.0014, -4, 4);
  const push = clamp(((goal + hands.trim - sim.trolley) * 0.9 + swing * 0.9) / 7.5, -1, 1);
  hands.held[push > 0 ? "right" : "left"] = Math.abs(push);
  if (Math.abs(err) < 0.6 * loose && Math.abs(b.vx) < 0.9) hands.held.down = 1;
  const c = CARGO[p.kind];
  // What is under it?
  let top = sim.ship.y + sim.deckY;
  for (const o of sim.pieces) if (o.state === "dropped" || o.state === "aboard") if (o.body.x1 > b.x - c.w / 2 && o.body.x0 < b.x + c.w / 2) top = Math.max(top, o.body.y1);
  const gap = b.y - c.h / 2 - top;
  if (gap < 0.04) hands.held.down = 0;
  const resting = gap < 0.12 && Math.abs(err) < 0.7 * loose;
  if (resting || (gap < 0.18 * Math.min(loose, 2.5) && Math.abs(err) < 0.12 * loose && Math.abs(b.vx - sim.ship.vx) < 0.35 * loose && Math.abs(sim.ship.w) < 0.08 * loose)) hands.pressed.add("act");
}

/** Works out where each piece goes: the lowest flat place that keeps her level */
export function planLoad(level: DockLevel): number[] {
  const step = 0.1, n = Math.round(level.deck / step), top = new Float64Array(n), soft = new Uint8Array(n), out: number[] = [];
  let moment = 0;
  for (const k of level.manifest) {
    const c = CARGO[k], w = Math.ceil((c.w + 0.15) / step), m = c.round ? 3.14 * (c.w / 2) ** 2 * c.density : c.w * c.h * c.density;
    let best = Infinity, at = 0;
    for (let i = 0; i + w <= n; i++) {
      let hi = 0, held = 0, bad = 0;
      for (let j = i; j < i + w; j++) hi = Math.max(hi, top[j]);
      for (let j = i; j < i + w; j++) (held += top[j] > hi - 0.05 ? 1 : 0), (bad += soft[j]);
      const x = (i + w / 2) * step - level.deck / 2, mid = top[i + (w >> 1)] > hi - 0.05;
      const cost = hi * 1.4 + (1 - held / w) * 5 + (mid ? 0 : 3) + bad * 0.5 + Math.abs(moment + x * m) * 0.8 + (c.round && hi > 0 ? 6 : 0);
      if (cost < best) (best = cost), (at = i);
    }
    let hi = 0;
    for (let j = at; j < at + w; j++) hi = Math.max(hi, top[j]);
    for (let j = at; j < at + w; j++) (top[j] = hi + c.h), (soft[j] = c.round || k === "ice" ? 1 : 0);
    const x = (at + w / 2) * step - level.deck / 2;
    moment += x * m;
    out.push(x);
  }
  return out;
}

/** Where each piece of the manifest goes, metres from the middle of the ship */
export const PLANS: Record<string, number[]> = {
  "flat-calm": [-2.2, 2.2, 0, 0],
  "even-keel": [-2.2, 0, 2.2, 0, 0],
  "long-iron": [-1.7, 1.7, 0, -1.2, 1.4, 0],
  "barrel-run": [-3.4, 2.7, -0.9, 0.5, -2.9, -0.6],
  haymaker: [-2.7, -1.4, 0.9, 3.1, -2.7, -0.3, 2.5],
  "ice-boat": [-3.3, 3.3, -1, 1, 0, -2.7, 2.7],
  narrowboat: [-1.6, 1.6, -1.6, 1.6, 0, 0, 0],
  "storm-piano": [-0.4, -2.4, 2.7, -3.5, -1, 2.8, 0.5],
  "coopers-boat": [-3.7, 3.7, -1.9, 0, 1.9, 0, -0.9],
  "spare-parts": [-2.1, 1.9, -0.1, -2, 1.5, 0],
  "cold-front": [-3.3, 3.8, -1, 1, 0, 2.6, -1],
  "the-orchestra": [-1.4, 1.4, -1.3, 1.3, 0, 3.8, -3.9, 0],
};

/** Rides a trail as one of the club's riders would, through the player's own controls */
export class ClimbHands extends Hands {
  readonly rider: Rider;
  readonly sim: ClimbSim;
  constructor(sim: ClimbSim, skill: number) {
    super();
    this.sim = sim;
    this.rider = new Rider(sim.bike, skill);
  }
  think(dt: number): void {
    const { inp } = this.rider;
    if (this.sim.phase !== "riding") return;
    this.rider.think(dt, this.sim.bikes);
    this.held = { left: Math.max(0, inp.steer), right: Math.max(0, -inp.steer), up: inp.pedal, down: inp.brake, gearUp: inp.sprint ? 1 : 0 };
    if (inp.hop) this.pressed.add("act");
    else this.pressed.delete("act");
  }
}
