import { clamp, clamp01, damp, lerp, rng, wrapAngle } from "../../engine/math.ts";
import { Car, MAX_STEER, newInput, ROADS, TYRES, wearGrip, type CarClass, type CarInput, type Conditions, type Tune, type TyreId } from "./car.ts";
import type { Track } from "./track.ts";

const G = 9.81, BASE = 3.42;

/**
 * How fast each metre of a line can be driven: the corner speeds first, then backwards for the brakes and forwards for
 * the engine, sharing grip between turning and the pedals. `use` is the share of the tyres' grip the driver dares ask for.
 */
export function planSpeeds(track: Track, k: Float64Array, spec: CarClass, tune: Tune, grip: number, use: number): { v: Float64Array; lap: number } {
  const { n, ds, crest } = track, v = new Float64Array(n), m = spec.mass, mu = spec.grip * tune.grip * grip * use * 0.97;
  const side = (speed: number, i: number) => mu * Math.max(2, G + crest[i] * speed * speed + (spec.down * tune.down * speed * speed) / m) * 0.95;
  for (let i = 0; i < n; i++) {
    const c = Math.abs(k[i]);
    let s = spec.top;
    if (s * s * c > side(s, i)) {
      let lo = 4, hi = s;
      for (let q = 0; q < 22; q++) {
        const mid = (lo + hi) / 2;
        if (mid * mid * c > side(mid, i)) hi = mid;
        else lo = mid;
      }
      s = lo;
    }
    v[i] = s;
  }
  const left = (speed: number, i: number) => Math.sqrt(Math.max(0, 1 - ((speed * speed * Math.abs(k[i])) / side(speed, i)) ** 2));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const j = (i + 1) % n, s = v[j], brake = side(s, i) * 0.9 * left(s, i) + (spec.drag * s * s) / m + G * track.grade[i];
      v[i] = Math.min(v[i], Math.sqrt(s * s + 2 * Math.max(1, brake) * ds));
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, s = Math.max(5, v[i]);
      const go = Math.min((spec.power * tune.power * 0.95) / s / m, side(s, i) * 0.55 * left(s, i)) - (spec.drag * tune.drag * s * s) / m - G * track.grade[i];
      v[j] = Math.min(v[j], Math.sqrt(Math.max(25, s * s + 2 * go * ds)));
    }
  }
  let lap = 0;
  for (let i = 0; i < n; i++) lap += (2 * ds) / (v[i] + v[(i + 1) % n]);
  return { v, lap };
}

/** The grip a driver can count on from the weather and the road */
export const baseGrip = (cond: Conditions, tyre: TyreId): number => {
  const w = cond.wet;
  let g = ROADS[cond.road].grip * TYRES[tyre].grip;
  if (cond.road !== "ice" && w > 0) g *= tyre === "wet" ? 1 - 0.17 * w : 1 - 0.5 * Math.min(1, w * 1.3);
  return g;
};

/** Another car as a driver sees it */
export interface Seen {
  car: Car;
  /** Metres raced in all, laps included */
  dist: number;
  /** Stopped, spun or out: something to steer round */
  hazard: boolean;
}

/**
 * A rival. It sits in the same car with the same physics as the player and only has the wheel and pedals to work with.
 * Skill, 0 to 100, sets how much of the grip it uses, how steady it is, and how well it races others.
 */
export class Driver {
  readonly car: Car;
  readonly input: CarInput = newInput();
  readonly skill: number;
  private v: Float64Array;
  lapTime: number;
  private readonly r: () => number;
  private aside = 0;
  private goal = 0;
  private hold = 0;
  private mood = 1;
  private lap = -1;
  private planned = 0;
  private slip = 0;
  /** Corner about to be braked too late for, and by how much */
  private lapse = 0;
  react: number;

  constructor(car: Car, skill: number, seed: number) {
    this.car = car;
    this.skill = clamp(skill, 0, 100);
    this.r = rng(seed * 7919 + 13);
    this.react = 0.12 + this.r() * lerp(0.5, 0.12, this.skill / 100);
    const plan = this.plan(1);
    this.v = plan.v;
    this.lapTime = plan.lap;
  }

  /** The share of the car's grip used */
  get use(): number {
    return lerp(0.62, 0.985, (this.skill / 100) ** 0.85);
  }

  private plan(state: number): { v: Float64Array; lap: number } {
    const c = this.car;
    return planSpeeds(c.track, c.track.lineK, c.spec, c.tune, baseGrip(c.cond, c.tyre) * state, this.use ** 2 * 0.97);
  }

  /** Something about the car has changed: look at the lap afresh */
  refresh(): void {
    this.lap = -1;
    this.aside = this.goal = this.hold = 0;
    this.planned = 0;
  }

  think(dt: number, others: readonly Seen[], me: Seen, lapNo: number, lapsLeft: number): CarInput {
    const { car, input } = this, t = car.track, n = t.n;
    if (lapNo !== this.lap) {
      this.lap = lapNo;
      this.mood = 1 - this.r() * lerp(0.035, 0.006, this.skill / 100);
      // Worn or bent, it slows down to suit
      const worn = lerp(1, wearGrip(Math.max(...car.wear)), Math.min(1, car.cond.wear)) * (1 - car.bent * 0.07) * (1 - car.wing * 0.09);
      if (Math.abs(worn - this.planned) > 0.012) {
        this.planned = worn;
        this.v = this.plan(worn).v;
      }
    }
    const here = t.i(Math.round(car.s / t.ds));

    // ── Other cars ──
    let cap = Infinity, want = 0;
    const race = this.skill / 100, lim = t.spec.half - 1.1, lineHere = t.line[here];
    this.hold -= dt;
    let blocked = false;
    for (const o of others) {
      if (o === me) continue;
      let ahead = o.car.s - car.s;
      if (ahead > t.length / 2) ahead -= t.length;
      if (ahead < -t.length / 2) ahead += t.length;
      if (ahead > 75 || ahead < -9) continue;
      const gapLat = o.car.lat - car.lat, closing = car.speed - o.car.speed;
      if (Math.abs(ahead) < 6.2 && Math.abs(gapLat) < 4.4) {
        // Alongside: leave a car's width and no more
        const room = o.car.lat + (gapLat > 0 ? -2.9 : 2.9);
        want += clamp(room - (lineHere + this.aside), -3, 3) * (Math.abs(gapLat) < 2.9 ? 0.7 : 0.15);
        blocked = true;
      } else if (ahead > 0) {
        const lineThen = t.at(t.line, car.s + ahead), path = lineThen + this.aside, inWay = Math.abs(o.car.lat - path) < 2.5;
        if (!inWay) continue;
        const reach = o.hazard ? 75 : 9 + Math.max(0, closing) * lerp(1.1, 2.1, race);
        if (ahead < reach && this.hold <= 0) {
          // Go past on whichever side has room, the inside of the next corner if both have
          const left = lim - o.car.lat, right = o.car.lat + lim, next = t.at(t.k, car.s + 60);
          const side = left < 2.7 ? -1 : right < 2.7 ? 1 : Math.abs(next) > 0.004 ? Math.sign(next) : left > right ? 1 : -1;
          if (Math.max(left, right) > 2.7) {
            this.goal = clamp(o.car.lat + side * 3, -lim, lim) - lineThen;
            this.hold = o.hazard ? 0.6 : 2.2;
            blocked = true;
          }
        }
        // Never closer than the brakes can undo
        const room = ahead - 5.8, safe = o.car.speed + Math.sqrt(Math.max(0, 2 * 7 * Math.max(0, room - 0.6)));
        if (room < 26) cap = Math.min(cap, room < 0.4 ? o.car.speed - 1.5 : safe);
        if (room < 26) blocked = true;
      }
    }
    if (this.hold <= 0 && !blocked) this.goal = 0;
    const target = clamp(this.goal + want, -6, 6);
    this.aside += clamp(target - this.aside, -dt * 4.6, dt * 4.6);

    // ── Steering: aim at a point ahead on the line ──
    const v = Math.max(4, car.speed), ld = 5 + v * 0.3;
    const aim = clamp(t.at(t.line, car.s + ld) + this.aside, -lim, lim), p = t.place(car.s + ld, aim);
    const dx = p.x - car.x, dz = p.z - car.z, bearing = wrapAngle(Math.atan2(dx, dz) - car.yaw), d = Math.hypot(dx, dz);
    const bend = (2 * Math.sin(bearing)) / d;
    const drift = car.speed > 6 ? Math.atan2(car.vx * Math.cos(car.yaw) - car.vz * Math.sin(car.yaw), Math.abs(car.vx * Math.sin(car.yaw) + car.vz * Math.cos(car.yaw))) : 0;
    const stretch = (0.0011 * v * v) / (1 + v * 0.02) * bend * 0.55;
    input.angle = clamp(Math.atan(BASE * bend) + stretch + drift * 0.85 + (bend * v - car.spinRate) * 0.055, -MAX_STEER, MAX_STEER);

    // ── Pedals ──
    if (this.lapse > 0) this.lapse -= dt;
    else if (this.r() < dt * lerp(0.05, 0.004, race) && Math.abs(t.at(t.lineK, car.s + v * 1.6)) > 0.012) this.lapse = 1.1;
    const late = this.lapse > 0 ? 1.045 : 1;
    let goalV = Infinity;
    for (let a = 0; a <= 3; a++) goalV = Math.min(goalV, this.v[(here + a) % n]);
    goalV = goalV * this.mood * late * (car.dirty < 0.97 ? lerp(0.96, 1, car.dirty) : 1);
    // Off its line a corner is tighter than planned
    goalV *= 1 - Math.min(0.12, Math.abs(car.lat - lineHere) * 0.02 * clamp01(Math.abs(t.lineK[here]) * 60));
    if (car.off > 1) goalV = Math.min(goalV, 28);
    goalV = Math.min(goalV, cap);
    const err = goalV - car.speed;
    this.slip = damp(this.slip, Math.max(car.slide[2], car.slide[3]), 25, dt);
    // A driver without traction control does its job by foot
    const foot = (Math.abs(bearing) > 0.7 ? 0.45 : 1) * (car.aids.traction > 0.8 ? 1 : clamp(1.55 - this.slip * 0.9, 0.05, 1) * clamp(1.25 - Math.abs(car.steer) * 4 - Math.abs(drift) * 5, 0.15, 1));
    input.throttle = err > 0 ? clamp01(0.3 + err * 0.5) * foot : 0;
    const locking = car.aids.abs > 0.8 ? 1 : clamp(1.75 - Math.max(car.slide[0], car.slide[1], this.slip) * 0.95, 0.1, 1);
    input.brake = err < -0.4 ? clamp01(-err * 0.24) * locking : 0;
    // The battery goes where it buys the most: out of corners on to straights, and for the last lap
    const straight = Math.abs(t.at(t.lineK, car.s + v * 1.2)) < 0.003 && Math.abs(car.steer) < 0.06;
    input.boost = straight && input.throttle > 0.9 && (car.battery > (lapsLeft <= 1 ? 0.05 : 0.45) || this.hold > 0);
    // Without the car's help a driver does these by hand
    if (!car.aids.gears) {
      input.up = car.revs > 0.97 && this.slip < 1.4;
      input.down = car.gear > 1 && car.revs < (input.brake > 0.1 ? 0.7 : 0.56);
    }
    if (!car.aids.flap) input.flap = !car.flap && straight && input.throttle > 0.9 && car.speed > 38 && this.v[t.i(here + Math.round((v * 1.2) / t.ds))] > car.speed;
    return input;
  }
}
