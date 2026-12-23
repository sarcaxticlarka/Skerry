import { approach, clamp, clamp01, damp, lerp, noise2, wrapAngle } from "../../engine/math.ts";
import { wheel } from "../../engine/steer.ts";
import type { Track } from "../gp/track.ts";
import { HELPS, power, STANDARD, torqueAt, type CarSpec, type Help, type Tune } from "./cars.ts";

/**
 * A road car. What sets it apart from the rally car and the open-wheeler:
 *
 * - An engine with a torque curve, a turbo that takes its time, a clutch, real gear ratios and a flywheel. Front, rear or
 *   four driven wheels, each with their own limited-slip differential: a front-driver pushes wide on the power, a rear-driver
 *   swings its tail.
 * - Soft springs. The body dives, squats and leans, and the grip of each tyre follows the weight that lands on it.
 * - Tyres that need a moment, and a third of a metre of road, to build up their side force, that warm up and overheat, and
 *   that give a little less for every extra newton pressed on them.
 * - Rain that comes and goes: a film of water everywhere and standing water in the dips.
 *
 * 240 steps a second; no allocation while driving. +lateral, +steer and +yaw are all to the left.
 */
export const CAR_HZ = 240;
const G = 9.81;
const WHEEL_I = 1.5;
const PEAK_ANGLE = 0.135, PEAK_RATIO = 0.11, FALLOFF = 0.22;
/** Metres a tyre rolls before most of its side force is there */
const RELAX = 0.32;
export const MAX_STEER = 0.6;
/** Seconds stood still on the brake before it means reverse */
const REVERSE_AFTER = 0.5;

const curve = (s: number) => (s < 1 ? s * (1.5 - 0.5 * s * s) : 1 - FALLOFF * (1 - Math.exp(-(s - 1) * 0.6)));
/** Grip left at a tyre temperature, °C: a cold tyre is a little dull, an overheated one greasy */
export const heatGrip = (t: number) => 1 - (t < 80 ? 0.055 * clamp01((80 - t) / 50) : 0.16 * clamp01((t - 108) / 60));

export interface CarInput {
  throttle: number;
  brake: number;
  /** -1 right .. 1 left */
  steer: number;
  /** A road-wheel angle instead of `steer`, for drivers that work it out themselves */
  angle: number | null;
  handbrake: boolean;
  up: boolean;
  down: boolean;
}
export const newInput = (): CarInput => ({ throttle: 0, brake: 0, steer: 0, angle: null, handbrake: false, up: false, down: false });

/** What the weather is doing to the road. Shared by every car, and may change as they drive */
export interface Road {
  /** 0 dry .. 1 soaked */
  wet: number;
}

const KEPT = ["x", "z", "yaw", "vx", "vz", "spinRate", "heave", "pitch", "roll", "vHeave", "vPitch", "vRoll", "s", "lat", "steer", "hand", "throttle", "brake", "speed", "gear", "rpm", "boost", "shift", "drift", "angle", "easing", "swung", "driveEase", "stood"] as const;
const LISTS = ["spin", "turn", "heat", "slipA", "squash", "brakeEase", "load", "slide"] as const;
/** Numbers one car takes up in a snapshot */
export const SNAP = KEPT.length + LISTS.length * 4 + 1;

export class Car {
  readonly spec: CarSpec;
  readonly tune: Tune;
  readonly track: Track;
  readonly road: Road;
  help: Help;
  readonly mass: number;
  readonly hubs: readonly [number, number][];
  /** W, at its best */
  readonly power: number;
  x = 0; z = 0; yaw = 0;
  vx = 0; vz = 0; spinRate = 0;
  /** Sprung body: up, nose down, left side up */
  heave = 0; pitch = 0; roll = 0;
  vHeave = 0; vPitch = 0; vRoll = 0;
  readonly spin = new Float64Array(4);
  /** How far round each wheel is, for drawing */
  readonly turn = new Float64Array(4);
  readonly load = new Float64Array(4);
  /** 1 is the most grip; above it the tyre slides */
  readonly slide = new Float64Array(4);
  readonly heat = new Float64Array(4).fill(70);
  readonly slipA = new Float64Array(4);
  readonly squash = new Float64Array(4);
  readonly brakeEase = new Float64Array(4).fill(1);
  driveEase = 1;
  /** Metres round the lap, and to the left of the road's middle */
  s = 0; lat = 0;
  steer = 0;
  hand = 0;
  throttle = 0; brake = 0;
  speed = 0;
  gear = 1;
  rpm = 900;
  /** Turbo pressure, 0..1 */
  boost = 0;
  shift = 0;
  reversing = false;
  stood = 0;
  /** The way a held drift is going, and how far it points into the bend, radians */
  drift = 0;
  angle = 0;
  easing = 0;
  swung = 0;
  /** From the race: share of drag left in others' wakes */
  tow = 1;
  /** Wheels on the grass, 0 to 4; past the kerb with all of them */
  off = 0;
  onKerb = false;
  /** Share of the tyres' grip there is under the car: the look and sound of water */
  pool = 0;
  gx = 0; gz = 0;
  /** Largest hit since last read, m/s, and whether it was the rail */
  impact = 0;
  scrape = 0;
  /** Set for a moment by a gear change on full throttle */
  bang = 0;
  private braking = false;
  private readonly here = new Float64Array(2);

  constructor(track: Track, spec: CarSpec, road: Road, tune: Tune = STANDARD, help: Help = HELPS[0].help) {
    this.track = track;
    this.spec = spec;
    this.road = road;
    this.tune = tune;
    this.help = help;
    this.mass = spec.mass * tune.mass;
    this.power = power(spec) * tune.power;
    this.hubs = [[spec.half, spec.a], [-spec.half, spec.a], [spec.half, -spec.b], [-spec.half, -spec.b]];
  }

  put(s: number, lat: number, speed = 0): void {
    const p = this.track.place(s, lat), { spec } = this;
    this.x = p.x; this.z = p.z; this.yaw = p.yaw;
    this.vx = Math.sin(p.yaw) * speed; this.vz = Math.cos(p.yaw) * speed;
    this.spinRate = this.steer = this.hand = this.heave = this.pitch = this.roll = this.vHeave = this.vPitch = this.vRoll = this.drift = this.angle = this.easing = this.swung = this.stood = this.shift = 0;
    this.slipA.fill(0);
    this.squash.fill(0);
    this.spin.fill(speed / spec.radius);
    this.reversing = false;
    this.s = ((s % this.track.length) + this.track.length) % this.track.length;
    this.lat = lat;
    this.speed = speed;
    this.gear = 1;
    while (this.gear < spec.gears.length && this.rpmAt(this.gear, speed) > spec.redline * 0.9) this.gear++;
  }

  rpmAt(gear: number, v: number): number {
    return (Math.abs(v) / this.spec.radius) * this.spec.gears[gear - 1] * this.spec.final * 9.549;
  }

  /** Everything that matters, into a row of numbers and back: this is what winding time back is made of */
  save(to: Float64Array, o: number): void {
    for (const k of KEPT) to[o++] = this[k];
    for (const k of LISTS) for (let i = 0; i < 4; i++) to[o++] = this[k][i];
    to[o] = this.reversing ? 1 : 0;
  }
  load_(from: Float64Array, o: number): void {
    for (const k of KEPT) this[k] = from[o++];
    for (const k of LISTS) for (let i = 0; i < 4; i++) this[k][i] = from[o++];
    this.reversing = from[o] === 1;
    this.impact = this.scrape = this.bang = 0;
  }

  /** Standing water, 0..1, at a place on the road */
  puddle(s: number, lat: number): number {
    return clamp01((noise2(s * 0.05, lat * 0.16, 21) - 0.18) * 2.6) * clamp01((this.road.wet - 0.35) / 0.5);
  }

  step(dt: number, inp: CarInput): void {
    const { track, spec, tune, help, hubs, mass } = this, half = track.spec.half, R = spec.radius, wet = this.road.wet;
    const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
    const u = this.vx * sn + this.vz * cs, v = this.vx * cs - this.vz * sn, r = this.spinRate;
    this.speed = Math.hypot(this.vx, this.vz);
    track.locate(this.x, this.z, this.s, this.here);
    this.s = this.here[0];
    this.lat = this.here[1];
    const at = track.i(Math.round(this.s / track.ds)), lean = wrapAngle(this.yaw - track.yaw[at]), cl = Math.cos(lean), sl = Math.sin(lean);
    this.angle = u > 3 ? -Math.atan2(v, u) : 0;
    this.swung = inp.handbrake ? 1 : Math.max(0, this.swung - dt * 0.9);

    // Pedals have travel: a key can't stamp them instantly, a trigger is followed as it moves
    let gas = clamp01(inp.throttle), stop = clamp01(inp.brake);
    const asked = stop > 0.1 && gas < 0.1;
    if (!asked) this.stood = 0, this.reversing = false;
    else if (!this.braking && u < 1.2) this.reversing = true;
    else if (Math.abs(u) < 0.6 && (this.stood += dt) > REVERSE_AFTER) this.reversing = true;
    this.braking = asked;
    if (this.reversing) (gas = stop * 0.6), (stop = 0);
    else if (gas > 0.1 && u < -1) (stop = gas), (gas = 0);
    this.throttle = approach(this.throttle, gas, dt * (gas > this.throttle ? 6 : 14));
    this.brake = approach(this.brake, stop, dt * (stop > this.brake ? 9 : 14));
    this.steering(dt, inp, u, v);

    // ── Engine, turbo, clutch and gearbox ──
    const ratio = (this.reversing ? -spec.gears[0] : spec.gears[this.gear - 1]) * spec.final;
    const wf = (this.spin[0] + this.spin[1]) / 2, wr = (this.spin[2] + this.spin[3]) / 2, driven = wf * spec.front + wr * (1 - spec.front);
    const geared = Math.max(0, driven * ratio) * 9.549, slipping = spec.idle + this.throttle * (Math.min(4200, spec.redline * 0.52) - spec.idle);
    const clutch = Math.max(geared, slipping);
    this.gearbox(dt, inp, u, geared);
    this.boost = damp(this.boost, this.throttle * clamp01((clutch - 1500) / 2200), this.throttle > this.boost ? 2.6 : 7, dt);
    this.rpm = damp(this.rpm, this.shift > 0 ? Math.max(spec.idle, geared) : clamp(clutch, spec.idle, spec.redline * 1.02), this.shift > 0 ? 14 : 30, dt);
    let twist = 0;
    if (this.shift <= 0 && !inp.handbrake) {
      const pull = clutch > spec.redline ? 0 : torqueAt(spec, clutch) * tune.power * this.throttle * (1 - spec.turbo * 0.6 * (1 - this.boost));
      // Lifting off drags on the driven wheels, more the faster the engine turns
      const drag = geared > spec.idle * 1.2 ? (1 - this.throttle) * torqueAt(spec, 3000) * (0.06 + 0.15 * (geared / spec.redline)) : 0;
      twist = (pull - drag) * ratio * 0.88;
    }

    // ── Air ──
    const q = this.speed * this.speed, df = (spec.down + tune.down) * q * (0.5 + 0.5 * this.tow), dfF = df * (spec.a > spec.b ? 0.42 : 0.44), dfR = df - dfF;
    const drag = (spec.drag + tune.down * 0.07) * q * this.tow;
    const stamp = this.brake * mass * (16 + 6 * spec.grip * tune.grip);

    // ── Tyres ──
    const base = spec.a + spec.b, corner = mass / 4, k = corner * (Math.PI * 2 * spec.ride) ** 2 * tune.stiff, c = 0.62 * Math.sqrt(k * corner), bar = k * 0.55;
    const eff = Math.max(1.5, G + track.crest[at] * u * u);
    let fu = -drag * (u / (this.speed + 1e-6)), fv = -drag * (v / (this.speed + 1e-6)), torque = 0, up = 0, tp = 0, tr = 0, off = 0, worst = 0, pool = 0;
    this.onKerb = false;
    for (let i = 0; i < 4; i++) {
      const lx = hubs[i][0], lz = hubs[i][1], front = i < 2, lat = this.lat + lx * cl + lz * sl, s = this.s + lz * cl - lx * sl, wide = Math.abs(lat);
      const kerb = wide > half - 0.1 && wide <= half + 0.9 && Math.abs(track.k[at]) > 0.004, grass = wide > half + (kerb ? 0.9 : 0.25);
      if (grass) off++;
      if (kerb) this.onKerb = true;
      let bump = noise2(s * 0.5, lat * 0.9, 5) * 0.004 + noise2(s * 0.11, lat * 0.2, 6) * 0.006;
      if (kerb) bump += 0.013 * (1 + Math.sin(s * 5));
      else if (grass) bump += noise2(s * 0.5, lat * 0.7, 9) * 0.035;
      const squash = bump - (this.heave - this.pitch * lz + this.roll * lx), rate = (squash - this.squash[i]) / dt;
      this.squash[i] = squash;
      const still = ((front ? spec.b : spec.a) / base) * mass * G * 0.5;
      let N = still + k * squash + c * clamp(rate, -2, 2) + bar * (front ? 1 : 0.8) * (squash - this.squash[i ^ 1]);
      if (squash > 0.09) N += (squash - 0.09) * 400000; // Bump stop
      N = clamp(N, 0, still * 5);
      this.load[i] = N;
      up += N; tp -= N * lz; tr += N * lx;

      let a = front ? this.steer : 0;
      if (a) a *= (a > 0) === lx > 0 ? 1.06 : 0.95; // The inside wheel turns more
      const ca = Math.cos(a), sa = Math.sin(a), wu = u - r * lx, wv = v + r * lz, vf = wu * ca + wv * sa, vl = wv * ca - wu * sa, ref = Math.max(Math.abs(vf), 3.5);
      const water = this.puddle(s, lat);
      pool = Math.max(pool, water);
      let mu = spec.grip * tune.grip * (1.05 - (N / still) * 0.05) * heatGrip(this.heat[i]) * (1 - 0.23 * wet);
      if (grass) mu *= 0.5 - wet * 0.12;
      else if (water > 0) mu *= 1 - water * 0.5 * clamp01((this.speed - 16) / 28);
      // Loose ground wants more slide before it gives its best
      const peak = grass ? 1.8 : 1 + wet * 0.12;
      this.slipA[i] += (Math.atan2(vl, ref) - this.slipA[i]) * Math.min(1, dt * Math.max(14, this.speed / RELAX));
      const sr = (this.spin[i] * R - vf) / ref / (PEAK_RATIO * peak), sy = this.slipA[i] / (PEAK_ANGLE * peak), slip = Math.hypot(sr, sy);
      this.slide[i] = N > 60 ? slip : 0;
      const F = slip > 1e-6 ? (mu * N * curve(slip)) / slip : 0, Fx = F * sr, Fy = -F * sy;

      // Brakes and drive, eased by whatever help is on
      this.brakeEase[i] = clamp(this.brakeEase[i] + dt * (sr < -0.95 * Math.sqrt(Math.max(0.15, 1 - sy * sy)) && this.brake > 0.05 ? -26 : 9), 1 - help.abs * 0.94, 1);
      const part = front ? spec.front : 1 - spec.front;
      let drive = part * twist * 0.5 * (twist * ratio > 0 ? this.driveEase : 1);
      if (part) {
        drive += clamp((this.spin[i ^ 1] - this.spin[i]) * 45, -700, 700);
        if (part < 1) drive += clamp(((front ? wr : wf) - this.spin[i]) * 40, -900, 900);
        worst = Math.max(worst, sr * Math.sign(ratio) + Math.max(0, Math.abs(sy) - 0.55) * 0.6);
      }
      const hold = (stamp * (front ? 0.64 : 0.36) * R * this.brakeEase[i]) / 2 + (inp.handbrake && !front && !this.drift ? 3200 : 0);
      const inertia = WHEEL_I + (this.shift <= 0 ? 0.045 * ratio * ratio * part : 0) + (dt * F * R * R) / (PEAK_RATIO * peak * ref);
      let w = this.spin[i] + ((drive - Fx * R) * dt) / inertia;
      const b = (hold * dt) / inertia;
      w = Math.abs(w) <= b ? 0 : w - Math.sign(w) * b;
      this.spin[i] = clamp(w, -60, 420);
      this.turn[i] = (this.turn[i] + this.spin[i] * dt) % (Math.PI * 200);

      const rolling = N * (grass ? 0.075 + Math.min(0.12, this.speed * 0.003) : 0.012 + water * 0.05) * clamp(vf, -1, 1);
      const gu = (Fx - rolling) * ca - Fy * sa, gv = (Fx - rolling) * sa + Fy * ca;
      fu += gu; fv += gv;
      torque += lz * gv - lx * gu;
      const work = Math.hypot(Fx * (this.spin[i] * R - vf), Fy * vl);
      this.heat[i] = Math.min(190, this.heat[i] + dt * (work / 5200 + N * this.speed * 1.5e-5 - (this.heat[i] - 20) * (0.006 + this.speed * 0.0005) * (1 + wet * 0.7)));
    }
    this.off = off;
    this.pool = pool;
    // Traction control watches the driven wheels, and leaves them the grip they are cornering with
    this.driveEase = clamp(this.driveEase + dt * (worst > 0.95 ? -24 : 7), 1 - help.traction * (1 - this.swung * 0.5) * 0.94, 1);

    // ── The body on its springs ──
    this.vHeave += ((up - mass * eff - df) / mass) * dt;
    this.vPitch += ((tp - fu * spec.cg + dfF * spec.a - dfR * spec.b) / (mass * 1.35)) * dt;
    this.vRoll += ((tr + fv * spec.cg) / (mass * 0.36)) * dt;
    this.heave = clamp(this.heave + this.vHeave * dt, -0.15, 0.3);
    this.pitch = clamp(this.pitch + this.vPitch * dt, -0.12, 0.12);
    this.roll = clamp(this.roll + this.vRoll * dt, -0.14, 0.14);

    const hill = -mass * G * track.grade[at];
    fu += hill * cl;
    fv -= hill * sl;
    this.gz = damp(this.gz, fu / mass / G, 12, dt);
    this.gx = damp(this.gx, fv / mass / G, 12, dt);
    let fx = fu * sn + fv * cs, fz = fu * cs - fv * sn;
    if (help.steer > 0.3) {
      const I = mass * 1.6, d = this.hold(dt, inp, u, off);
      if (d) {
        // A drift: pull the handbrake while turning, then keep turning. The wheel sets how far round the car points and
        // how tightly it bends; the forces that takes are ones the tyres have
        const V = Math.max(4, this.speed), into = inp.steer * d, slip = this.angle * d, grip = spec.grip * tune.grip * (1 - wet * 0.23) * G, ux = this.vx / V, uz = this.vz / V;
        const bend = d * grip * (0.52 + 0.36 * into) * clamp(slip / 0.2, 0.35, 1), across = clamp(bend - (fx * uz - fz * ux) / mass, -0.7 * grip, 0.7 * grip) * 0.85;
        const along = this.throttle > 0.1 ? clamp(this.throttle * Math.min(5.5, (this.power * 0.5) / mass / V) * (1 - V / 62) - 0.7 * into - (fx * ux + fz * uz) / mass, 0, 0.9 * grip) * 0.85 : 0;
        fx += (uz * across + ux * along) * mass;
        fz += (-ux * across + uz * along) * mass;
        torque -= (r - bend / V - (0.36 + 0.19 * into + (inp.handbrake ? 0.07 : 0) - slip) * d * 4.4) * I * 24;
      } else if (help.steer > 0.8 && u > 6 && !inp.handbrake && off < 3) {
        // Stability control: single brakes hold the tail once it turns faster than the path bends
        // With the hands straight it is brought back in line with its path, not just stopped from swinging
        const back = Math.abs(inp.steer) < 0.15 && inp.angle === null ? this.angle * 3 : 0, path = fv / mass / Math.max(8, u) - back, over = r - path, much = Math.max(0, Math.abs(this.angle) - 0.07);
        if (over * r > 0 || back) torque -= over * I * Math.min(9, much * 90) * (1 - this.swung * 0.7);
      }
    }
    if (this.speed < 0.4 && this.throttle < 0.02) {
      this.vx *= 0.9; this.vz *= 0.9; this.spinRate *= 0.9;
    } else {
      this.vx += (fx / mass) * dt;
      this.vz += (fz / mass) * dt;
      this.spinRate += (torque / (mass * 1.6)) * dt;
      this.spinRate *= 1 - dt * (0.12 + help.steer * 0.4);
    }
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.yaw = wrapAngle(this.yaw + this.spinRate * dt);
    this.walls(cl, sl, at);
  }

  /** Whether a drift is on, and which way */
  private hold(dt: number, inp: CarInput, u: number, off: number): number {
    if (!this.drift) {
      if (!inp.handbrake || off > 2 || u < 9 || Math.abs(inp.steer) < 0.35 || inp.angle !== null) return 0;
      this.drift = Math.sign(inp.steer);
      this.easing = 0;
    }
    const d = this.drift, into = inp.steer * d;
    this.easing = into > 0.1 || (inp.handbrake && into > -0.6) ? 0 : this.easing + dt;
    if (this.easing > (inp.handbrake ? 0.7 : 0.24) || this.speed < 7 || u < 2 || this.brake > 0.5 || this.angle * d > 1.15 || off > 3) {
      this.drift = 0;
      this.swung = 0.15;
    }
    return this.drift;
  }

  /**
   * With help, the wheel is read as "how much of the grip to use": the tyres are pointed relative to the way the front
   * axle is really moving, which keeps them at their best and catches slides. Without it, it is a plain steering wheel.
   */
  private steering(dt: number, inp: CarInput, u: number, v: number): void {
    if (inp.angle !== null) {
      this.steer = approach(this.steer, clamp(inp.angle, -MAX_STEER, MAX_STEER), dt * 2.6);
      return;
    }
    const hand = (this.hand = wheel(this.hand, inp.steer, dt, 1.5)), h = 1 - (1 - this.help.steer) ** 3, flow = u > 3 ? Math.atan2(v + this.spinRate * this.spec.a, u) : 0;
    const plain = hand * (0.045 + 0.5 / (1 + (u / 12) ** 2)), swing = this.spinRate - (this.gx * G) / Math.max(8, u);
    const straighten = this.spinRate * 0.2 * (1 - Math.min(1, Math.abs(inp.steer) * 1.4));
    const helped = flow * 0.94 + clamp(hand * PEAK_ANGLE * 0.98 - swing * 0.17 - straighten, -PEAK_ANGLE, PEAK_ANGLE);
    const want = clamp(lerp(plain, helped, h * clamp01((u - 5) / 8)), -MAX_STEER, MAX_STEER), rate = lerp(3.4, 1.5, clamp01(u / 60));
    this.steer = approach(this.steer, want, dt * (Math.abs(want) < Math.abs(this.steer) || h > 0.5 ? rate * 1.6 : rate));
  }

  private gearbox(dt: number, inp: CarInput, u: number, geared: number): void {
    const { spec } = this, n = spec.gears.length;
    this.shift -= dt;
    this.bang = Math.max(0, this.bang - dt);
    if (this.reversing) return void (this.gear = 1);
    let want = 0;
    const road = (g: number) => this.rpmAt(g, Math.max(0, u));
    if (this.help.gears) {
      if (geared > spec.redline * 0.965 && road(this.gear) > spec.redline * 0.8) want = 1;
      // Down early on the brakes, so the engine is awake for the way out; no hunting while it pulls
      else if (this.gear > 1 && road(this.gear - 1) < spec.redline * (this.brake > 0.1 ? 0.86 : this.throttle > 0.8 ? 0.74 : 0.55) && this.shift < -0.3) want = -1;
    } else if (inp.up) want = 1;
    else if (inp.down) want = -1;
    // The box refuses a down-shift that would over-rev the engine
    if (want && this.shift <= 0 && this.gear + want >= 1 && this.gear + want <= n && (want > 0 || road(this.gear - 1) < spec.redline * 1.03)) {
      this.gear += want;
      this.shift = want > 0 ? 0.09 : 0.12;
      if (want > 0 && this.throttle > 0.8) this.bang = 0.12;
    }
  }

  private walls(cl: number, sl: number, at: number): void {
    const { track, spec } = this, w = spec.width / 2, nose = spec.length / 2 + (spec.a - spec.b) * 0.1, tail = spec.length - nose;
    this.scrape = 0;
    for (let q = 0; q < 4; q++) {
      const lx = q & 1 ? -w : w, lz = q & 2 ? -tail : nose, lat = this.lat + lx * cl + lz * sl, side = lat > 0 ? 1 : -1;
      const deep = Math.abs(lat) - (side > 0 ? track.wallL[at] : track.wallR[at]);
      if (deep <= 0) continue;
      const yaw = track.yaw[at], nx = -side * Math.cos(yaw), nz = side * Math.sin(yaw), sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
      this.x += nx * deep; this.z += nz * deep;
      this.lat -= side * deep;
      this.hit(nx, nz, lx * cs + lz * sn, -lx * sn + lz * cs, 0, 0, 0.15, 0.22);
      this.scrape = this.speed;
    }
  }

  /** A blow at an offset from the middle, against something moving at (ox, oz). `share` is this car's part of it */
  hit(nx: number, nz: number, rx: number, rz: number, ox: number, oz: number, bounce: number, rub: number, share = 1): void {
    const px = this.vx + this.spinRate * rz - ox, pz = this.vz - this.spinRate * rx - oz, vn = px * nx + pz * nz;
    if (vn >= 0) return;
    const m = this.mass, I = m * 1.6, arm = rz * nx - rx * nz, j = ((-(1 + bounce) * vn) / (1 / m + (arm * arm) / I)) * share;
    const tx = -nz, tz = nx, vt = px * tx + pz * tz, jt = -Math.sign(vt) * Math.min(Math.abs(vt) * m * 0.3, j * rub), armT = rz * tx - rx * tz;
    this.vx += (nx * j + tx * jt) / m;
    this.vz += (nz * j + tz * jt) / m;
    this.spinRate += (arm * j + armT * jt) / I;
    this.impact = Math.max(this.impact, -vn);
  }
}
