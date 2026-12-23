import { approach, clamp, clamp01, damp, lerp, noise2, wrapAngle } from "../../engine/math.ts";
import { wheel } from "../../engine/steer.ts";
import { ALL_AIDS, ROADS, STOCK, TYRES, type Aids, type CarClass, type CarInput, type Conditions, type Tune, type TyreId } from "./spec.ts";
import type { Track } from "./track.ts";

export * from "./spec.ts";

/**
 * An open-wheel racing car. What makes it different from Washboard's rally car, and hard to master:
 *
 * - Downforce grows with the square of speed, so fast corners grip far harder than slow ones, and lifting off mid-corner
 *   takes grip away.
 * - The body is sprung on four wheels. Braking, turning, crests and kerbs really move weight between the tyres, and each
 *   tyre's grip follows the weight on it.
 * - Tyres have a surface and a core temperature, wear with the work they do, and pick up dirt off the road.
 * - Another car's wake cuts drag on a straight and cuts downforce in a corner.
 * - A rear-wheel-drive gearbox with a limited-slip differential, a battery to spend and refill, and a wing that opens.
 *
 * 240 steps a second; no allocation while driving. +lateral, +steer and +yaw are all to the left.
 */
export const CAR_HZ = 240;
const G = 9.81;
const R = 0.34;
const WHEEL_I = 1.0;
const FRONT = 1.86, REAR = 1.56, BASE = FRONT + REAR, HALF_TRACK = 0.8, CG = 0.27;
export const HUBS: readonly [number, number][] = [[HALF_TRACK, FRONT], [-HALF_TRACK, FRONT], [HALF_TRACK, -REAR], [-HALF_TRACK, -REAR]];
const SPRING = 105000, DAMP = 5600, BAR = [42000, 24000];
export const CAR_LENGTH = 5.1, CAR_WIDTH = 1.9;
const PEAK_ANGLE = 0.115, PEAK_RATIO = 0.1, FALLOFF = 0.24;
/** Joules that warm a tyre's surface by one degree */
const HEAT_MASS = 6200;
/** How hard the steering help works against the car turning more than its path: radians of tyre angle per rad/s */
const CATCH = 0.2;
/** And, once the hands are straight, against any turning at all */
const STRAIGHTEN = 0.22;
export const MAX_STEER = 0.36;

const curve = (s: number) => (s < 1 ? s * (1.5 - 0.5 * s * s) : 1 - FALLOFF * (1 - Math.exp(-(s - 1) * 0.55)));
/** Grip left at a tyre temperature: best around 92 °C */
export const heatGrip = (t: number) => 1 - Math.min(0.3, 0.28 * ((t - 92) / 62) ** 2);
/** Grip left at a share of the tyre used: a slow fade, then the cliff */
export const wearGrip = (w: number) => 1 - 0.06 * Math.min(1, w) - 0.24 * clamp01((w - 0.72) / 0.28) ** 2;

export class Car {
  readonly spec: CarClass;
  readonly track: Track;
  readonly tune: Tune;
  readonly cond: Conditions;
  tyre: TyreId;
  aids: Aids;
  x = 0; z = 0; yaw = 0;
  vx = 0; vz = 0; spinRate = 0;
  /** Sprung body: up, nose down, left side up */
  heave = 0; pitch = 0; roll = 0;
  private vHeave = 0; private vPitch = 0; private vRoll = 0;
  readonly spin = new Float64Array(4);
  readonly angle = new Float64Array(4);
  readonly load = new Float64Array(4);
  /** 1 is the most grip; above it the tyre slides */
  readonly slide = new Float64Array(4);
  readonly heat = new Float64Array(4);
  readonly core = new Float64Array(4);
  readonly wear = new Float64Array(4);
  readonly dirt = new Float64Array(4);
  private readonly squash = new Float64Array(4);
  private readonly brakeEase = new Float64Array(4).fill(1);
  private driveEase = 1;
  /** Metres round the lap, and to the left of the road's middle */
  s = 0; lat = 0;
  steer = 0;
  /** Where the driver's hands are, following the keys, -1..1 */
  private hand = 0;
  throttle = 0; brake = 0;
  speed = 0;
  gear = 1;
  /** Share of the rev limit */
  revs = 0.2;
  battery = 1;
  boosting = false;
  flap = false;
  /** Front wing and suspension, 0 whole .. 1 broken */
  wing = 0; bent = 0;
  /** From the race: share of drag and downforce left in others' wakes */
  tow = 1; dirty = 1;
  /** Wheels off the road, 0 to 4, and all of them past the kerb */
  off = 0; out = false;
  onKerb = false;
  /** Sideways and forward g, for the camera and the driver's head */
  gx = 0; gz = 0;
  /** Largest hit since last read, m/s; and floor strikes */
  impact = 0;
  strike = 0;
  /** The same, for the race's own books */
  knock = 0;
  /** In the pit lane, where the run-off is tarmac */
  paved = false;
  private shift = 0;
  private readonly vg: number[];
  private readonly here = new Float64Array(2);
  private odo = 0;

  constructor(track: Track, spec: CarClass, cond: Conditions, tyre: TyreId = "medium", tune: Tune = STOCK, aids: Aids = ALL_AIDS) {
    this.track = track;
    this.spec = spec;
    this.cond = cond;
    this.tyre = tyre;
    this.tune = tune;
    this.aids = aids;
    const first = spec.top * 0.3;
    this.vg = Array.from({ length: spec.gears }, (_, i) => first * (spec.top / first) ** ((i / (spec.gears - 1)) ** 0.82));
    this.heat.fill(82);
    this.core.fill(80);
  }

  put(s: number, lat: number, speed = 0): void {
    const p = this.track.place(s, lat);
    this.x = p.x; this.z = p.z; this.yaw = p.yaw;
    this.vx = Math.sin(p.yaw) * speed; this.vz = Math.cos(p.yaw) * speed;
    this.hand = this.spinRate = this.steer = this.heave = this.pitch = this.roll = this.vHeave = this.vPitch = this.vRoll = 0;
    this.spin.fill(speed / R);
    this.s = ((s % this.track.length) + this.track.length) % this.track.length;
    this.lat = lat;
    this.gear = 1;
    while (this.gear < this.spec.gears && speed > this.vg[this.gear - 1] * 0.92) this.gear++;
    this.speed = speed;
    this.flap = false;
  }

  /** New rubber, warm from its blankets, and anything bent put straight */
  fit(tyre: TyreId): void {
    this.tyre = tyre;
    this.heat.fill(76);
    this.core.fill(74);
    this.wear.fill(0);
    this.dirt.fill(0);
    this.wing = this.bent = 0;
  }

  /** Grip of the road under a point, before the tyre's own state */
  roadGrip(lat: number, s: number): number {
    const { cond, track } = this, half = track.spec.half;
    if (Math.abs(lat) > half + 1.1 && !this.paved) return 0.64 * (1 - cond.wet * 0.35);
    let g = ROADS[cond.road].grip;
    if (Math.abs(lat) > half) g *= 0.93 - cond.wet * 0.15;
    // Rubber on the line: quicker in the dry, slippery in the wet; dust and marbles off it
    const away = clamp01((Math.abs(lat - track.at(track.line, s)) - 1.4) / 3);
    g *= cond.wet > 0.3 ? 0.97 + 0.03 * away : 1 - 0.035 * away;
    const w = cond.wet;
    if (cond.road !== "ice" && w > 0) g *= this.tyre === "wet" ? 1 - 0.13 * w : 1 - 0.46 * Math.min(1, w * 1.3);
    return g;
  }

  step(dt: number, inp: CarInput): void {
    const { track, spec, tune, cond, aids } = this, half = track.spec.half;
    const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
    const u = this.vx * sn + this.vz * cs, v = this.vx * cs - this.vz * sn, r = this.spinRate;
    this.speed = Math.hypot(this.vx, this.vz);
    track.locate(this.x, this.z, this.s, this.here);
    this.s = this.here[0];
    this.lat = this.here[1];
    const at = track.i(Math.round(this.s / track.ds)), lean = wrapAngle(this.yaw - track.yaw[at]), cl = Math.cos(lean), sl = Math.sin(lean);

    // Pedals have travel: a key can't stamp them instantly, a trigger is followed as it moves
    this.throttle = approach(this.throttle, clamp01(inp.throttle), dt * (inp.throttle > this.throttle ? 5 : 14));
    this.brake = approach(this.brake, clamp01(inp.brake), dt * (inp.brake > this.brake ? 8 : 14));
    this.steering(dt, inp, u, v);
    this.gearbox(dt, inp, u);

    // Air. The wing shuts by itself on the brakes
    if (spec.flap) {
      if (aids.flap) this.flap = this.throttle > 0.9 && this.speed > 38 && Math.abs(this.steer) < 0.05 && Math.abs(r) * this.speed < 9 && this.straightAhead();
      else if (inp.flap) this.flap = !this.flap;
      if (this.brake > 0.05) this.flap = false;
    }
    const q = this.speed * this.speed;
    const floor = 1 + clamp(-this.heave / 0.04, -1, 1) * 0.09; // Closer to the road, the floor pulls harder
    const df = spec.down * tune.down * q * this.dirty * floor * (this.flap ? 0.62 : 1);
    const dfFront = df * (this.flap ? 0.43 : 0.45) * (1 - this.wing * 0.55) * (0.6 + 0.4 * this.dirty), dfRear = df * 0.55;
    const drag = spec.drag * tune.drag * q * this.tow * (this.flap ? 0.8 : 1) * (1 + this.wing * 0.08);

    // Engine, battery, engine braking
    const ratio = this.vg[this.gear - 1], wheelV = ((this.spin[2] + this.spin[3]) / 2) * R;
    const spinning = clamp(Math.abs(wheelV) / ratio, 0, 1.3);
    const wantBoost = inp.boost && this.battery > 0 && this.throttle > 0.6 && spec.hybrid > 0;
    this.boosting = wantBoost;
    if (wantBoost) this.battery = Math.max(0, this.battery - dt / (13 * tune.battery));
    else if (spec.hybrid) this.battery = Math.min(1, this.battery + dt * (this.brake * clamp01(this.speed / 30) * 0.105 + (this.throttle < 0.05 && this.speed > 15 ? 0.02 : 0)));
    const power = spec.power * tune.power + (wantBoost ? spec.hybrid : 0);
    let pull = 0;
    if (this.shift <= 0) {
      pull = spinning > 1.01 ? 0 : Math.min((this.throttle * power * (1.62 - 0.62 * spinning * spinning)) / ratio, spec.mass * 17);
      if (this.throttle < 0.1) pull -= ((spec.power * 0.075) / ratio) * spinning * Math.sign(wheelV);
    }
    const stamp = Math.min(1, this.brake) * spec.mass * (22 + Math.min(26, q * 0.0056)); // N in all, enough to lock

    // Tyres
    const crest = track.crest[at] * u * u, eff = Math.max(1.5, G + crest);
    const roadY = ROADS[cond.road];
    let fu = -drag * (u / (this.speed + 1e-6)), fv = -drag * (v / (this.speed + 1e-6)), torque = 0;
    let up = 0, tp = 0, tr = 0;
    let off = 0, outside = 0;
    this.onKerb = false;
    let gripSum = 0;
    for (let i = 0; i < 4; i++) {
      const lx = HUBS[i][0], lz = HUBS[i][1], front = i < 2;
      const lat = this.lat + lx * cl + lz * sl, s = this.s + lz * cl - lx * sl;
      const wide = Math.abs(lat);
      const onKerb = wide > half - 0.1 && wide <= half + 1.1;
      const rough = wide > half + 1.1 && !this.paved;
      if (rough) off++;
      if (wide > half + 0.9 && !this.paved) outside++;
      if (onKerb) this.onKerb = true;
      // The road's own shape under this wheel
      let bump = noise2(s * 0.9, lat * 1.3, 5) * roadY.bump;
      if (roadY.joint) bump += Math.max(0, 1 - Math.abs(((s % 7) + 7) % 7 - 3.5) / 0.7) * roadY.joint;
      if (onKerb) bump += 0.011 * (1 + Math.sin(s * 4.2));
      else if (rough) bump += noise2(s * 0.55, lat * 0.8, 9) * 0.016;

      const body = this.heave - this.pitch * lz + this.roll * lx;
      const squash = bump - body, rate = (squash - this.squash[i]) / dt;
      this.squash[i] = squash;
      const still = ((front ? REAR : FRONT) / BASE) * spec.mass * G * 0.5;
      let N = still + SPRING * squash + DAMP * clamp(rate, -1.6, 1.6) + BAR[front ? 0 : 1] * (squash - this.squash[i ^ 1]);
      if (squash > 0.062) N += (squash - 0.062) * 900000; // Bump stop
      N = clamp(N, 0, 26000);
      this.load[i] = N;
      up += N; tp -= N * lz; tr += N * lx;

      let a = front ? this.steer + this.bent * 0.012 : 0;
      if (front && a) a *= (a > 0) === lx > 0 ? 1.03 : 0.97;
      const ca = Math.cos(a), sa = Math.sin(a), wu = u - r * lx, wv = v + r * lz;
      const vf = wu * ca + wv * sa, vl = wv * ca - wu * sa, ref = Math.max(Math.abs(vf), 4.5);
      const wR = this.spin[i] * R;
      const sr = (wR - vf) / ref / PEAK_RATIO, sy = Math.atan2(vl, ref) / PEAK_ANGLE, slip = Math.hypot(sr, sy);
      this.slide[i] = N > 50 ? slip : 0;

      const temp = this.heat[i] * 0.45 + this.core[i] * 0.55;
      const state = lerp(1, heatGrip(temp), cond.heat) * lerp(1, wearGrip(this.wear[i]), Math.min(1, cond.wear)) * (1 - this.dirt[i] * 0.14);
      let mu = spec.grip * tune.grip * TYRES[this.tyre].grip * this.roadGrip(lat, s) * state * (1.05 - (N / 4000) * 0.05) * (1 - this.bent * 0.08);
      if (cond.wet > 0.55 && this.speed > 48 && cond.road !== "ice") {
        // Standing water: past this speed the tyre starts to ride up on it
        const pool = noise2(s * 0.035, lat * 0.12, 21);
        if (pool > 0.25) mu *= 1 - (this.tyre === "wet" ? 0.25 : 0.6) * clamp01((this.speed - 48) / 26) * clamp01((pool - 0.25) * 3);
      }
      gripSum += mu;
      const F = slip > 1e-6 ? (mu * N * curve(slip)) / slip : 0, Fx = F * sr, Fy = -F * sy;

      // Brakes and drive, eased by whatever aids are on
      const lock = sr < -1.05 && this.brake > 0.05;
      this.brakeEase[i] = clamp(this.brakeEase[i] + dt * (lock ? -26 : 9), 1 - aids.abs * 0.92, 1);
      let drive = 0;
      if (!front) drive = (pull * R) / 2 * (pull > 0 ? this.driveEase : 1) + clamp((this.spin[i ^ 1] - this.spin[i]) * 38, -900, 900);
      const hold = (stamp * (front ? 0.58 : 0.42) * R * this.brakeEase[i]) / 2;
      const inertia = WHEEL_I + (front ? 0 : 0.5) + (dt * F * R * R) / (PEAK_RATIO * ref);
      let w = this.spin[i] + ((drive - Fx * R) * dt) / inertia;
      const b = (hold * dt) / inertia;
      w = Math.abs(w) <= b ? 0 : w - Math.sign(w) * b;
      this.spin[i] = clamp(w, -40, 420);
      this.angle[i] = (this.angle[i] + this.spin[i] * dt) % (Math.PI * 200);

      const roll = N * (wide > half + 1.1 && !this.paved ? 0.09 + Math.min(0.2, this.speed * 0.004) : 0.011) * clamp(vf, -1, 1);
      const gu = (Fx - roll) * ca - Fy * sa, gv = (Fx - roll) * sa + Fy * ca;
      fu += gu; fv += gv;
      torque += lz * gv - lx * gu;

      // Heat from sliding, lost to the air and the core
      const work = Math.hypot(Fx * (wR - vf), Fy * vl);
      // A soft tyre also warms just from being squashed as it rolls
      const knead = N * this.speed * (this.tyre === "wet" ? 2.6e-6 : 5.2e-6);
      this.heat[i] += dt * (work / HEAT_MASS + knead - (this.heat[i] - cond.air) * (0.004 + this.speed * 0.00022) * (1 + cond.wet * 0.5) - (this.heat[i] - this.core[i]) * 0.16);
      this.core[i] += dt * ((this.heat[i] - this.core[i]) * 0.045 - (this.core[i] - cond.air) * 0.0016);
      this.heat[i] = Math.min(220, this.heat[i]);
      const dryWets = this.tyre === "wet" && cond.wet < 0.3 ? 3 : 1;
      this.wear[i] = Math.min(1, this.wear[i] + ((work * dt) / 7.5e6) * cond.wear * TYRES[this.tyre].wear * dryWets * (1 + Math.max(0, temp - 108) * 0.03));
      this.dirt[i] = wide > half + 1.1 && !this.paved ? Math.min(1, this.dirt[i] + dt * 3) : this.dirt[i] * Math.exp(-dt * 0.55);
    }
    this.off = off;
    this.out = outside === 4;
    // Traction control watches the driven pair, and leaves them the grip they are cornering with
    const aside = Math.atan2(v - r * REAR, Math.max(4.5, Math.abs(u))) / PEAK_ANGLE, spare = 0.95 * Math.sqrt(Math.max(0.06, 1 - aside * aside));
    const worst = (Math.max(this.spin[2], this.spin[3]) * R - u) / Math.max(4.5, Math.abs(u)) / PEAK_RATIO;
    this.driveEase = clamp(this.driveEase + dt * (worst > spare ? -22 : 6), 1 - (1 - (1 - aids.traction) ** 2) * 0.95, 1);

    // The body on its springs
    this.vHeave += ((up - spec.mass * eff - dfFront - dfRear) / spec.mass) * dt;
    this.vPitch += ((tp - fu * CG + dfFront * FRONT - dfRear * REAR) / 780) * dt;
    this.vRoll += ((tr + fv * CG) / 170) * dt;
    this.heave = clamp(this.heave + this.vHeave * dt, -0.12, 0.2);
    this.pitch = clamp(this.pitch + this.vPitch * dt, -0.08, 0.08);
    this.roll = clamp(this.roll + this.vRoll * dt, -0.09, 0.09);
    if (this.heave < -0.06) this.strike = Math.max(this.strike, clamp01(this.speed / 60));

    // Along and across the hill
    const hill = -spec.mass * G * track.grade[at];
    fu += hill * cl;
    fv -= hill * sl;
    this.gz = damp(this.gz, fu / spec.mass / G, 12, dt);
    this.gx = damp(this.gx, fv / spec.mass / G, 12, dt);
    if (this.speed < 0.4 && this.throttle < 0.02) {
      this.vx *= 0.9; this.vz *= 0.9; this.spinRate *= 0.9;
    } else {
      const au = fu / spec.mass, av = fv / spec.mass;
      this.vx += (au * sn + av * cs) * dt;
      this.vz += (au * cs - av * sn) * dt;
      this.spinRate += (torque / (spec.mass * 1.55)) * dt;
      this.spinRate *= 1 - dt * (0.15 + aids.steer * 0.5);
    }
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.yaw = wrapAngle(this.yaw + this.spinRate * dt);
    this.odo += this.speed * dt;
    this.walls(cl, sl, at);
  }

  /** For a car driven on another computer: works out the rest from its position and speed */
  mirror(dt: number): void {
    this.speed = Math.hypot(this.vx, this.vz);
    this.track.locate(this.x, this.z, this.s, this.here);
    this.s = this.here[0];
    this.lat = this.here[1];
    for (let i = 0; i < 4; i++) this.angle[i] = (this.angle[i] + (this.speed / R) * dt) % (Math.PI * 200);
  }

  private straightAhead(): boolean {
    const t = this.track;
    for (let d = 0; d < this.speed * 1.1; d += 12) if (Math.abs(t.lineK[t.i(Math.round((this.s + d) / t.ds))]) > 1 / 420) return false;
    return true;
  }

  /**
   * With help, the wheel is read as "how much of the grip to use": the tyres are pointed relative to the way the front
   * axle is really moving, which keeps them at their best, catches slides and settles the car after a turn. Without it, it is a plain steering wheel,
   * and holding too much lock just scrubs the tyres.
   */
  private steering(dt: number, inp: CarInput, u: number, v: number): void {
    if (inp.angle !== null) {
      this.steer = approach(this.steer, clamp(inp.angle, -MAX_STEER, MAX_STEER), dt * 1.9);
      return;
    }
    const hand = (this.hand = wheel(this.hand, inp.steer, dt, 1.8)), h = 1 - (1 - this.aids.steer) ** 3, flow = u > 3 ? Math.atan2(v + this.spinRate * FRONT, u) : 0;
    const slow = clamp01((u - 4) / 9);
    const plain = hand * (0.05 + 0.31 / (1 + (u / 17) ** 2));
    // Turning faster than the path bends means the tail is on its way round: the front gives back as much as that takes
    const swing = this.spinRate - (this.gx * G) / Math.max(8, u);
    // Hands coming straight mean the car is to go straight: what turning is left is taken out, not coasted out
    const straighten = this.spinRate * STRAIGHTEN * (1 - Math.min(1, Math.abs(inp.steer) * 1.4));
    const helped = flow * 0.94 + clamp(hand * PEAK_ANGLE * 1.02 - swing * CATCH - straighten, -PEAK_ANGLE, PEAK_ANGLE * 1.02);
    const want = clamp(lerp(plain, helped, h * slow), -MAX_STEER, MAX_STEER);
    const rate = lerp(2.2, 1.1, clamp01(u / 70));
    this.steer = approach(this.steer, want, dt * (Math.abs(want) < Math.abs(this.steer) || h > 0.5 ? rate * 1.6 : rate));
  }

  private gearbox(dt: number, inp: CarInput, u: number): void {
    this.shift -= dt;
    const n = this.spec.gears, of = (g: number) => Math.abs(((this.spin[2] + this.spin[3]) / 2) * R) / this.vg[g - 1];
    let want = 0;
    if (this.aids.gears) {
      const road = Math.max(0, u);
      if (of(this.gear) > 0.965 && road / this.vg[this.gear - 1] > 0.8) want = 1;
      else if (this.gear > 1 && road / this.vg[this.gear - 2] < (this.brake > 0.1 ? 0.9 : 0.74)) want = -1;
    } else if (inp.up) want = 1;
    else if (inp.down) want = -1;
    // The box refuses a down-shift that would over-rev the engine
    if (want && this.shift <= 0 && this.gear + want >= 1 && this.gear + want <= n && (want > 0 || of(this.gear - 1) < 1.08)) {
      this.gear += want;
      this.shift = want > 0 ? 0.045 : 0.06;
    }
    this.revs = damp(this.revs, clamp(of(this.gear), 0.2 + this.throttle * 0.14, 1.04), 30, dt);
  }

  private walls(cl: number, sl: number, at: number): void {
    const { track } = this;
    for (let k = 0; k < 4; k++) {
      const lx = k & 1 ? -0.95 : 0.95, lz = k & 2 ? -2.2 : 2.7;
      const lat = this.lat + lx * cl + lz * sl, side = lat > 0 ? 1 : -1;
      const room = side > 0 ? track.wallL[at] : track.wallR[at], deep = Math.abs(lat) - room;
      if (deep <= 0) continue;
      // Straight back towards the road's middle
      const yaw = track.yaw[at], nx = -side * Math.cos(yaw), nz = side * Math.sin(yaw);
      const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw), rx = lx * cs + lz * sn, rz = -lx * sn + lz * cs;
      this.x += nx * deep; this.z += nz * deep;
      this.lat -= side * deep;
      this.hit(nx, nz, rx, rz, 0, 0, 0.18, 0.28, lz > 0);
    }
  }

  /** A blow at an offset from the middle, against something moving at (ox, oz). Returns the impulse for the other side */
  hit(nx: number, nz: number, rx: number, rz: number, ox: number, oz: number, bounce: number, rub: number, nose: boolean, share = 1): number {
    const px = this.vx + this.spinRate * rz - ox, pz = this.vz - this.spinRate * rx - oz;
    const vn = px * nx + pz * nz;
    if (vn >= 0) return 0;
    const m = this.spec.mass, I = m * 1.55, arm = rz * nx - rx * nz;
    const j = ((-(1 + bounce) * vn) / (1 / m + (arm * arm) / I)) * share;
    const tx = -nz, tz = nx, vt = px * tx + pz * tz, jt = -Math.sign(vt) * Math.min(Math.abs(vt) * m * 0.3, j * rub), armT = rz * tx - rx * tz;
    this.vx += (nx * j + tx * jt) / m;
    this.vz += (nz * j + tz * jt) / m;
    this.spinRate += (arm * j + armT * jt) / I;
    const hard = -vn;
    this.impact = Math.max(this.impact, hard);
    this.knock = Math.max(this.knock, hard);
    const d = this.cond.damage * clamp01((hard - 3.5) / 16);
    if (nose) this.wing = Math.min(1, this.wing + d * 1.3);
    this.bent = Math.min(1, this.bent + d * 0.7);
    return j;
  }
}
