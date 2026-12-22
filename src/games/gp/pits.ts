import { clamp, clamp01, damp, lerp, wrapAngle } from "../../engine/math.ts";
import { ALL_AIDS, MAX_STEER, TYRES, type Aids, type TyreId } from "./car.ts";
import type { Entry } from "./race.ts";
import type { RaceSetup } from "./setup.ts";
import type { Track } from "./track.ts";

/** Metres from the start line: where the lane begins, where the first box is, and where it joins the road again */
export const PIT_IN = -84, PIT_OUT = 96, FIRST_BOX = -22, BOX_GAP = 9.5;
/** The limit in the lane, m/s */
export const PIT_SPEED = 80 / 3.6;
export const LANE_HALF = 2.6;
const CALL = 230;

export interface PitLane {
  /** 1 on the left of the road, -1 on the right */
  side: number;
  /** The lane's middle, from the road's */
  lat: number;
}
export interface PitStop {
  stage: "in" | "stop" | "out";
  tyre: TyreId;
  /** Seconds standing, and seconds the work takes */
  held: number;
  needs: number;
  /** Seconds since the lane was entered */
  time: number;
  aids: Aids;
}

export const pitsOpen = (s: RaceSetup): boolean => s.kind === "race" && !s.circuit.walls && (s.rules.wear > 0 || s.rules.damage);

/** Along the start straight, on the side cars already are, if there is room for it */
export function pitLane(t: Track, s: RaceSetup): PitLane | null {
  if (!pitsOpen(s)) return null;
  const lat = t.spec.half + 6.2, near = Math.sign(t.at(t.line, PIT_IN + 20)) || 1;
  const room = (side: number) => {
    let w = Infinity;
    for (let m = PIT_IN; m <= PIT_OUT; m += 4) w = Math.min(w, t.at(side > 0 ? t.wallL : t.wallR, m));
    return w > lat + LANE_HALF + 0.6;
  };
  return room(near) ? { side: near, lat: lat * near } : room(-near) ? { side: -near, lat: -lat * near } : null;
}
export const boxOf = (id: number): number => FIRST_BOX + (id % 8) * BOX_GAP;
/** Metres from the start line, negative before it */
export const fromLine = (t: Track, s: number): number => (s > t.length / 2 ? s - t.length : s);

/** The tyre to ask for with this much racing left, by how much of a set each lap uses */
export function tyreToFit(s: RaceSetup, lapsLeft: number): TyreId {
  if (s.wet > 0.3) return "wet";
  const use = (s.rules.wear / s.laps) * lapsLeft;
  return use * TYRES.soft.wear < 0.85 ? "soft" : use < 0.9 ? "medium" : "hard";
}

/** Whether a rival would stop at the end of this lap */
export function wantsStop(e: Entry, s: RaceSetup): boolean {
  const left = s.laps - e.lap - 1, worn = Math.max(...e.car.wear), lap = (s.rules.wear / s.laps) * TYRES[e.car.tyre].wear;
  if (left < 2) return e.car.wing > 0.6 && left > 0;
  return (worn > 0.62 && worn + lap * left > 1.05) || e.car.wing > 0.55;
}

/** Takes the wheel once a car that has called for it reaches the lane. True while it has it */
export function pitDrive(e: Entry, lane: PitLane, t: Track, laps: number, dt: number): boolean {
  const { car, input } = e, at = fromLine(t, car.s);
  if (!e.pit) {
    if (!e.box || e.finish !== null || e.out || e.lap + 1 >= laps || at > PIT_IN + 24 || at < -CALL) return false;
    // Brakes for the lane on the way there, wherever the driver is looking
    const top = Math.sqrt(PIT_SPEED ** 2 + 2 * 11 * Math.max(0, PIT_IN - at));
    if (at < PIT_IN) {
      if (car.speed > top) {
        input.throttle = 0;
        input.brake = clamp01((car.speed - top) * 0.35);
        input.boost = false;
      }
      return false;
    }
    const c = car, work = 2.3 + (c.wing > 0.12 ? 2 : 0) + (c.bent > 0.12 ? 2 : 0);
    e.pit = { stage: "in", tyre: e.box, held: 0, needs: work, time: 0, aids: car.aids };
    car.aids = ALL_AIDS;
    e.box = null;
  }
  const p = e.pit, box = boxOf(e.id);
  p.time += dt;
  input.up = input.down = input.flap = input.boost = false;
  if (p.stage === "stop") {
    p.held += dt;
    input.throttle = 0;
    input.brake = 1;
    input.angle = 0;
    if (p.held < p.needs) return true;
    car.fit(p.tyre);
    e.stops++;
    p.stage = "out";
  }
  // Into the lane, along it, a little further over at the box, and out again
  const own = lane.lat + lane.side * 1.5 * (p.stage === "in" ? clamp01(1 - Math.abs(at - box) / 17) : p.stage === "out" ? clamp01(1 - (at - box) / 14) : 0);
  const ld = 5 + car.speed * 0.32, ahead = at + ld, join = clamp01((ahead - PIT_OUT + 26) / 34);
  const aim = lerp(own, lane.side * (t.spec.half - 1.6), join), to = t.place(car.s + ld, p.stage === "in" && at < box ? lane.lat + (own - lane.lat) : aim);
  const dx = to.x - car.x, dz = to.z - car.z, bearing = wrapAngle(Math.atan2(dx, dz) - car.yaw), bend = (2 * Math.sin(bearing)) / Math.hypot(dx, dz);
  input.angle = clamp(Math.atan(3.42 * bend) + (bend * car.speed - car.spinRate) * 0.05, -MAX_STEER, MAX_STEER);
  const room = box - at, want = p.stage === "in" ? Math.min(PIT_SPEED, Math.sqrt(2 * 6.5 * Math.max(0, room))) : at > PIT_OUT - 14 ? 99 : PIT_SPEED;
  const err = want - car.speed;
  input.throttle = err > 0 ? clamp01(0.12 + err * 0.3) : 0;
  input.brake = err < -0.3 ? clamp01(-err * 0.35) : 0;
  if (p.stage === "in" && (room < 0.35 || (room < 3 && car.speed < 0.6))) {
    p.stage = "stop";
    p.held = 0;
  }
  if (p.stage === "out" && at > PIT_OUT && at < PIT_OUT + 200) {
    car.aids = p.aids;
    input.angle = null;
    e.pit = null;
    e.driver?.refresh();
    return false;
  }
  return true;
}
/** How far a jack has the car up, metres */
export const lifted = (was: number, p: PitStop | null, dt: number): number => damp(was, p?.stage === "stop" && p.held > 0.25 && p.held < p.needs - 0.25 ? 0.13 : 0, 16, dt);
