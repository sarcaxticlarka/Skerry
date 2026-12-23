import { clamp, clamp01, damp, lerp, rng, wrapAngle } from "../../engine/math.ts";
import { planSpeeds } from "../gp/driver.ts";
import { STOCK } from "../gp/spec.ts";
import type { Track } from "../gp/track.ts";
import { MAX_STEER, newInput, type Car, type CarInput } from "./car.ts";
import { asClass } from "./cars.ts";

const G = 9.81;
/** What rain leaves of the grip, with a little in hand for the puddles */
export const wetGrip = (wet: number): number => 1 - 0.25 * wet - 0.06 * clamp01(wet - 0.4);
/** How fast each metre of the line can be driven by this car, today */
export const plan = (car: Car, wet: number, use: number): { v: Float64Array; lap: number } =>
  planSpeeds(car.track, car.track.lineK, asClass(car.spec, car.tune), STOCK, wetGrip(wet), use);

export interface Seen {
  car: Car;
  /** Metres raced in all */
  dist: number;
  /** Stopped or spun: something to steer round */
  hazard: boolean;
}

/**
 * Somebody else on the road. Same car, same physics, and only a wheel and pedals to work with. Skill, 0 to 100, sets how
 * much of the grip is used, how steadily, and how well others are raced.
 */
export class Driver {
  readonly input: CarInput = newInput();
  readonly car: Car;
  readonly skill: number;
  readonly react: number;
  /** From the race: a little more or less, to keep the field together */
  push = 1;
  private v: Float64Array;
  private readonly r: () => number;
  private planned = -1;
  private aside = 0;
  private goal = 0;
  private wait = 0;
  private mood = 1;
  private moodFor = 0;
  private lapse = 0;
  private slip = 0;

  constructor(car: Car, skill: number, seed: number) {
    this.car = car;
    this.skill = clamp(skill, 0, 100);
    this.r = rng(seed * 7919 + 13);
    this.react = 0.1 + this.r() * lerp(0.45, 0.12, this.skill / 100);
    this.v = this.replan();
  }
  get use(): number {
    return lerp(0.6, 0.97, (this.skill / 100) ** 0.85);
  }
  private replan(): Float64Array {
    this.planned = this.car.road.wet;
    return (this.v = plan(this.car, this.planned, this.use ** 2).v);
  }

  think(dt: number, others: readonly Seen[], me: Seen): CarInput {
    const { car, input } = this, t: Track = car.track, n = t.n, race = this.skill / 100;
    if (Math.abs(car.road.wet - this.planned) > 0.1) this.replan();
    if ((this.moodFor -= dt) < 0) {
      this.moodFor = 14 + this.r() * 10;
      this.mood = 1 - this.r() * lerp(0.035, 0.006, race);
    }
    const here = t.i(Math.round(car.s / t.ds)), lim = t.spec.half - car.spec.width / 2 - 0.25, lineHere = t.line[here];

    // ── Other cars ──
    let cap = Infinity, want = 0, blocked = false;
    this.wait -= dt;
    for (const o of others) {
      if (o === me) continue;
      const ahead = o.dist - me.dist;
      if (ahead > 70 || ahead < -8) continue;
      const gap = o.car.lat - car.lat, closing = car.speed - o.car.speed;
      if (Math.abs(ahead) < 5.6 && Math.abs(gap) < 4.2) {
        // Alongside: leave a car's width and no more
        want += clamp(o.car.lat + (gap > 0 ? -2.7 : 2.7) - (lineHere + this.aside), -3, 3) * (Math.abs(gap) < 2.7 ? 0.7 : 0.15);
        blocked = true;
      } else if (ahead > 0) {
        const lineThen = t.at(t.line, car.s + ahead);
        // Clear means clear where it is going and clear where it is now
        if (Math.min(Math.abs(o.car.lat - lineThen - this.aside), Math.abs(gap) + ahead * 0.02) > 2.4) continue;
        if (ahead < (o.hazard ? 70 : 9 + Math.max(0, closing) * lerp(1.1, 2.1, race)) && this.wait <= 0) {
          const left = lim - o.car.lat, right = o.car.lat + lim, next = t.at(t.k, car.s + 60);
          const side = left < 2.4 ? -1 : right < 2.4 ? 1 : Math.abs(next) > 0.004 ? Math.sign(next) : left > right ? 1 : -1;
          if (Math.max(left, right) > 2.4) {
            this.goal = clamp(o.car.lat + side * 2.8, -lim, lim) - lineThen;
            this.wait = o.hazard ? 0.6 : 2.2;
            blocked = true;
          }
        }
        // Never closer than the brakes can undo
        const room = ahead - 5;
        if (room < 32) {
          cap = Math.min(cap, room < 0.4 ? o.car.speed - 1.5 : o.car.speed + Math.sqrt(Math.max(0, 10 * (room - 0.9))));
          blocked = true;
        }
      }
    }
    if (this.wait <= 0 && !blocked) this.goal = 0;
    this.aside += clamp(clamp(this.goal + want, -6, 6) - this.aside, -dt * 4.2, dt * 4.2);

    // ── Steering: an arc through a point ahead on the line, and the tyre angles that arc takes ──
    const v = Math.max(4, car.speed), ld = 5 + v * 0.34, aim = clamp(t.at(t.line, car.s + ld) + this.aside, -lim, lim), p = t.place(car.s + ld, aim);
    const dx = p.x - car.x, dz = p.z - car.z, sn = Math.sin(car.yaw), cs = Math.cos(car.yaw), vu = car.vx * sn + car.vz * cs, vv = car.vx * cs - car.vz * sn;
    const beta = car.speed > 4 ? Math.atan2(vv, Math.abs(vu)) : 0, bearing = wrapAngle(Math.atan2(dx, dz) - car.yaw - beta * 0.6), bend = (2 * Math.sin(bearing)) / Math.hypot(dx, dz);
    const mu = car.spec.grip * car.tune.grip * wetGrip(car.road.wet) * (1 + ((car.spec.down + car.tune.down) * v * v) / (car.mass * G)), need = clamp((bend * v * v) / (mu * G), -1, 1), a = Math.abs(need);
    const tyre = Math.sign(need) * 0.135 * (a * 0.667 + a ** 4 * 0.3);
    input.angle = clamp(beta + car.spec.a * bend + tyre + (bend * v - car.spinRate) * 0.07, -MAX_STEER, MAX_STEER);

    // ── Pedals ──
    if (this.lapse > 0) this.lapse -= dt;
    else if (this.r() < dt * lerp(0.05, 0.004, race) && Math.abs(t.at(t.lineK, car.s + v * 1.6)) > 0.012) this.lapse = 1.1;
    let to = Infinity;
    for (let q = 0; q <= 3; q++) to = Math.min(to, this.v[(here + q) % n]);
    to *= this.mood * this.push * (this.lapse > 0 ? 1.045 : 1);
    // Off its line a corner is tighter than planned, and a puddle is worth lifting for
    to *= 1 - Math.min(0.12, Math.abs(car.lat - lineHere) * 0.02 * clamp01(Math.abs(t.lineK[here]) * 60));
    if (car.off > 1) to = Math.min(to, 24);
    const err = Math.min(to, cap) - car.speed;
    this.slip = damp(this.slip, Math.max(...car.slide), 25, dt);
    input.throttle = err > 0 ? clamp01(0.3 + err * 0.5) * (Math.abs(bearing) > 0.7 ? 0.45 : 1) * clamp(1.5 - Math.abs(beta) * 4, 0.1, 1) : 0;
    input.brake = err < -0.4 ? clamp01(-err * 0.24) : 0;
    return input;
  }
}
