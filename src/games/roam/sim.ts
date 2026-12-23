import type { Controls } from "../../engine/input.ts";
import { clamp, clamp01, damp, lerp, rng, wrapAngle } from "../../engine/math.ts";
import { wheel } from "../../engine/steer.ts";
import { seaHeight } from "../../engine/world.ts";
import { Car, type CarInput } from "../rally/car.ts";
import { Boat, CRAFT, Glider, type Kind } from "./craft.ts";
import { FLOATS, type Errand, type Spot } from "./jobs.ts";
import { Island, PLACES, STEP, type RoadLine } from "./map.ts";

export const ROAM_HZ = 240;
export const FOOT_R = 0.36;
/** Metres from a job's stop at which it counts: wide enough to take at full speed from anywhere on the road */
export const STOP_R = 10;
/** The quickest anybody on foot can move, m/s: they jump clear, but they never blink from place to place */
const DASH = 6.5;
const CAR_CIRCLE = 0.84;

export interface Craft {
  kind: Kind;
  car: Car | null;
  boat: Boat | null;
  glider: Glider | null;
  home: { x: number; z: number; yaw: number };
  /** Seconds a parked car goes on moving after being knocked */
  awake: number;
}
export interface Walker {
  x: number; y: number; z: number; yaw: number;
  vx: number; vy: number; vz: number;
  ground: boolean;
  swim: boolean;
  /** Advances with distance walked: swings the arms and legs */
  stride: number;
}
/** Another car on the road: on rails until it is hit, and then briefly not */
export interface Traffic {
  s: number; dir: 1 | -1; v: number; want: number; model: 0 | 1 | 2; color: number;
  x: number; y: number; z: number; yaw: number; pitch: number;
  ox: number; oz: number; oa: number; vx: number; vz: number; va: number;
  shaken: number;
}
/** Someone out walking. They have a place to be beside the road, and walk to it on their own two feet */
export interface Folk { road: number; s: number; dir: 1 | -1; side: 1 | -1; pace: number; x: number; y: number; z: number; yaw: number; stride: number; look: number;
  /** Moving now, m/s; and seconds before they go back to their walk after getting out of the way */
  vx: number; vz: number; wary: number }
export interface Sheep { x: number; y: number; z: number; yaw: number; v: number; home: Spot; idle: number }
export interface Loose { kind: "cone" | "crate" | "churn"; x: number; y: number; z: number; yaw: number; tip: number; vx: number; vy: number; vz: number; va: number; vt: number; sx: number; sz: number; syaw: number; moving: boolean }

export type RoamEvent =
  | { t: "say"; who: string; text: string } | { t: "in"; kind: Kind } | { t: "out" } | { t: "float"; i: number; n: number } | { t: "jump"; metres: number; first: boolean }
  | { t: "gate"; left: number } | { t: "step" } | { t: "knock"; hard: number; x: number; y: number; z: number } | { t: "clatter"; x: number; y: number; z: number } | { t: "splash"; x: number; z: number } | { t: "horn"; x: number; z: number }
  | { t: "leap" } | { t: "footfall" } | { t: "end"; won: boolean; why: string } | { t: "recover" } | { t: "refused"; text: string };

/** Progress through one errand */
export interface Task {
  errand: Errand;
  step: number;
  /** How many gates, rings or jumps into this step */
  n: number;
  time: number;
  care: number;
  /** Counting only once under way, so the clock never runs while you read */
  under: boolean;
  vehicle: Craft | null;
}

export class RoamSim {
  readonly land: Island;
  readonly me: Walker = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, ground: true, swim: false, stride: 0 };
  readonly crafts: Craft[] = [];
  readonly traffic: Traffic[] = [];
  readonly folk: Folk[] = [];
  readonly sheep: Sheep[] = [];
  readonly loose: Loose[] = [];
  readonly floats = new Set<number>();
  readonly ramps = new Set<number>();
  riding: Craft | null = null;
  task: Task | null = null;
  events: RoamEvent[] = [];
  t = 0;
  /** 0..24 */
  hour = 9;
  rain = 0;
  waves = 0.3;
  /** Metres and seconds off the ground in the jump going on, or null */
  air: { x: number; z: number; t: number; ramp: number } | null = null;
  steerHelp = true;
  /** Set by the camera: walking goes by where you look */
  look = 0;
  readonly inp: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private readonly parked: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
  private wetFor = 0;
  private lastSpeed: [number, number] = [0, 0];
  private slowTick = 0;

  constructor(land = new Island()) {
    this.land = land;
    const add = (kind: Kind, x: number, z: number, yaw: number) => {
      const spec = CRAFT[kind].spec, c: Craft = { kind, car: spec ? new Car(land, spec) : null, boat: kind === "boat" ? new Boat() : null, glider: kind === "glider" ? new Glider() : null, home: { x, z, yaw }, awake: 0 };
      this.crafts.push(c);
      this.park(c);
    };
    add("hopper", 291, 138, -1.57);
    add("mule", 294, 164, -1.57);
    add("swift", 64, -138, 1.57);
    add("boat", 321, 140, 0);
    add("glider", -224, -118, -0.65);
    this.people();
  }

  private park(c: Craft): void {
    const { x, z, yaw } = c.home;
    c.car?.put(x, z, yaw);
    c.boat?.put(x, z, yaw);
    c.glider?.put(x, this.land.ground(x, z) + 1.1, z, yaw);
    c.awake = 1;
  }

  private people(): void {
    const r = rng(12), coast = this.land.roads[0];
    for (let i = 0; i < 12; i++) this.traffic.push({ s: ((i + r() * 0.5) / 12) * coast.length, dir: i % 2 ? 1 : -1, v: 11, want: 10.5 + r() * 4, model: (i % 3) as 0 | 1 | 2, color: i, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, ox: 0, oz: 0, oa: 0, vx: 0, vz: 0, va: 0, shaken: 0 });
    for (let i = 0; i < 20; i++) {
      const road = i < 14 ? 1 : 0, l = this.land.roads[road];
      this.folk.push({ road, s: road ? 20 + r() * (l.length - 40) : r() < 0.5 ? r() * 90 : 250 + r() * 80, dir: r() < 0.5 ? 1 : -1, side: i % 2 ? 1 : -1, pace: 1.1 + r() * 0.6, x: 0, y: 0, z: 0, yaw: 0, stride: r() * 9, look: i, vx: 0, vz: 0, wary: 0 });
    }
    for (let i = 0; i < 7; i++) this.sheep.push({ x: -60 + Math.cos(i) * 5, y: 0, z: 134 + Math.sin(i * 2.4) * 5, yaw: r() * 6, v: 0, home: [-60 + Math.cos(i) * 5, 134 + Math.sin(i * 2.4) * 5], idle: r() * 5 });
    const put = (kind: Loose["kind"], x: number, z: number, yaw = r() * 6) => this.loose.push({ kind, x, y: this.land.heightAt(x, z), z, yaw, tip: 0, vx: 0, vy: 0, vz: 0, va: 0, vt: 0, sx: x, sz: z, syaw: yaw, moving: false });
    for (let i = 0; i < 9; i++) put("cone", 176 + i * 6, -128 + (i % 2 ? 3.4 : -3.4));
    for (let i = 0; i < 6; i++) put("cone", 40 + i * 3.2, -119.6);
    for (let i = 0; i < 14; i++) put("crate", 303 + (i % 4) * 1.25, 178 + Math.floor(i / 4) * 1.4, 0.1 * (i % 3));
    for (let i = 0; i < 8; i++) put("crate", 294 + (i % 3) * 1.3, 104 + Math.floor(i / 3) * 1.3, 0);
    for (const [x, z] of [[176, 86], [128, 54], [96, 46], [58, 72], [42, 108], [-92, 82], [-94, 83], [-96, 82], [-56, -252], [52, 206], [-88, 226], [210, 130]] as const) put("churn", x, z);
    this.moveTraffic(0);
    for (const f of this.folk) Object.assign(f, this.beat(f));
    this.moveFolk(0);
    this.moveSheep(0);
  }

  // ── Jobs ──────────────────────────────────────────────────────────────────

  /** `place` puts you and the vehicle where the errand begins; without it you begin from where you are */
  begin(errand: Errand, place: boolean): void {
    const v = errand.kind ? this.crafts.find((c) => c.kind === errand.kind)! : null, s = errand.start;
    this.task = { errand, step: 0, n: 0, time: 0, care: 100, under: false, vehicle: v };
    if (place) {
      this.riding = null;
      this.stand(s.x, s.z, s.yaw);
      if (v && !s.foot) {
        this.move(v, s.x, s.z, s.yaw);
        this.riding = v;
      } else if (v) this.park(v);
    }
    if (errand.hour !== undefined) this.hour = errand.hour;
    if (errand.rain !== undefined) this.rain = errand.rain;
    this.openStep();
  }

  private move(c: Craft, x: number, z: number, yaw: number): void {
    c.car?.put(x, z, yaw);
    c.boat?.put(x, z, yaw);
    if (c.glider) {
      c.glider.put(x, this.land.ground(x, z) + 1.1, z, yaw);
      c.glider.launch();
    }
  }

  drop(): void {
    this.task = null;
  }

  private openStep(): void {
    const s = this.task!.errand.steps[this.task!.step];
    this.task!.n = 0;
    if (s.do === "herd") this.sheep.forEach((o, i) => {
      o.x = s.from[0] + Math.cos(i * 2.4) * 6;
      o.z = s.from[1] + Math.sin(i * 2.4) * 6;
    });
  }

  /** Where the arrow points, or null when there is nowhere to go */
  get target(): { x: number; y?: number; z: number; r: number } | null {
    const k = this.task;
    if (!k) return null;
    if (k.vehicle && this.riding !== k.vehicle && k.errand.steps[k.step].do !== "land") {
      const p = this.poseOf(k.vehicle);
      return { x: p.x, z: p.z, r: 3 };
    }
    const s = k.errand.steps[k.step];
    if (s.do === "go") return { x: PLACES[s.to].x, z: PLACES[s.to].z, r: STOP_R };
    if (s.do === "gates") return { x: s.gates[k.n][0], z: s.gates[k.n][1], r: 9 };
    if (s.do === "rings") return { x: s.rings[k.n][0], y: s.rings[k.n][1], z: s.rings[k.n][2], r: 11 };
    if (s.do === "land") return { x: s.at[0], z: s.at[1], r: s.r };
    if (s.do === "herd") return { x: s.pen[0], z: s.pen[1], r: 9 };
    let best = this.land.ramps[0], d = Infinity;
    const { x, z } = this.at;
    for (const q of this.land.ramps) {
      const e = Math.hypot(q.x - x, q.z - z);
      if (e < d) [best, d] = [q, e];
    }
    return { x: best.x, z: best.z, r: 6 };
  }

  get objective(): string {
    const k = this.task;
    if (!k) return "";
    const s = k.errand.steps[k.step];
    if (k.vehicle && this.riding !== k.vehicle && s.do !== "land") return k.step === 0 && !k.under ? s.say : `Get back in the ${CRAFT[k.vehicle.kind].name}`;
    if (s.do === "gates") return `${s.say}: ${k.n} of ${s.gates.length}`;
    if (s.do === "rings") return `${s.say}: ${k.n} of ${s.rings.length}`;
    if (s.do === "herd") return `${s.say}: ${this.penned(s.pen)} of ${s.n}`;
    if (s.do === "jumps") return `${s.say}: ${k.n} of ${s.n}`;
    return s.say;
  }

  private penned(pen: Spot): number {
    return this.sheep.filter((o) => Math.hypot(o.x - pen[0], o.z - pen[1]) < 9).length;
  }

  private work(dt: number): void {
    const k = this.task;
    if (!k) return;
    if (k.under) k.time += dt;
    else if (this.speed > 1.5 || this.riding) k.under = true;
    const s = k.errand.steps[k.step], { x, y, z } = this.at, here = !k.vehicle || this.riding === k.vehicle;
    let next = false;
    if (s.do === "go") {
      const p = PLACES[s.to];
      next = here && !!(k.vehicle || this.riding) && Math.hypot(p.x - x, p.z - z) < STOP_R;
    } else if (s.do === "gates") {
      const [gx, gz] = s.gates[k.n];
      if (here && Math.hypot(gx - x, gz - z) < 9.5) next = ++k.n === s.gates.length;
      else next = false;
      if (k.n && !next && Math.hypot(gx - x, gz - z) < 9.5) this.events.push({ t: "gate", left: s.gates.length - k.n });
    } else if (s.do === "rings") {
      const [gx, gy, gz] = s.rings[k.n];
      if (here && Math.hypot(gx - x, gy - y, gz - z) < 12) {
        next = ++k.n === s.rings.length;
        if (!next) this.events.push({ t: "gate", left: s.rings.length - k.n });
      } else if (here && !k.vehicle?.glider?.flying && k.time > 1) return this.end(false, "The glider came down before the last ring.");
    } else if (s.do === "land") {
      if (!k.vehicle?.glider?.flying) {
        const off = Math.hypot(s.at[0] - x, s.at[1] - z);
        if (off > s.r) return this.end(false, `You came down ${Math.round(off - s.r)} m outside the circle.`);
        next = true;
      }
    } else if (s.do === "herd") next = this.penned(s.pen) >= s.n;
    else next = k.n >= s.n;
    if (next) {
      k.step++;
      if (k.step === k.errand.steps.length) return this.end(true, "");
      this.events.push({ t: "step" });
      this.openStep();
    } else if (k.time > k.errand.limit) this.end(false, "Too slow. They sent someone else.");
    else if (k.care <= 0) this.end(false, { Cargo: "There is nothing left to deliver.", Nerves: "They got out and walked.", Bodywork: "There is more road on the car than car.", Hull: "She's taking on water." }[k.errand.care]);
  }

  private end(won: boolean, why: string): void {
    this.ended = this.task;
    this.task = null;
    this.events.push({ t: "end", won, why });
  }
  /** The job that has just finished, for whoever does the paying */
  ended: Task | null = null;

  get marks(): number {
    const k = this.ended;
    return k ? 1 | (k.care >= 70 ? 2 : 0) | (k.time <= k.errand.fast ? 4 : 0) : 0;
  }

  private wear(amount: number): void {
    if (this.task) this.task.care = Math.max(0, this.task.care - amount);
  }

  // ── You ───────────────────────────────────────────────────────────────────

  poseOf(c: Craft): { x: number; y: number; z: number; yaw: number } {
    return c.car ?? c.boat ?? c.glider!;
  }
  get at(): { x: number; y: number; z: number } {
    return this.riding ? this.poseOf(this.riding) : this.me;
  }
  get speed(): number {
    const c = this.riding;
    return c ? (c.car ?? c.boat ?? c.glider!).speed : Math.hypot(this.me.vx, this.me.vz);
  }

  stand(x: number, z: number, yaw: number): void {
    Object.assign(this.me, { x, z, yaw, y: this.land.heightAt(x, z), vx: 0, vy: 0, vz: 0, ground: true, swim: false });
  }

  /** The vehicle close enough to get into */
  get nearest(): Craft | null {
    if (this.riding) return null;
    let best: Craft | null = null, d = Infinity;
    for (const c of this.crafts) {
      const p = this.poseOf(c), e = Math.hypot(p.x - this.me.x, p.z - this.me.z);
      if (e < CRAFT[c.kind].reach && e < d && Math.abs(p.y - this.me.y) < 5) [best, d] = [c, e];
    }
    return best;
  }

  private door(): void {
    const c = this.riding, { me, land } = this;
    if (!c) {
      const n = this.nearest;
      if (!n) return;
      this.riding = n;
      n.glider?.launch();
      this.events.push({ t: "in", kind: n.kind });
      return;
    }
    const p = this.poseOf(c);
    if (this.speed > 5) return void this.events.push({ t: "refused", text: "Slow down first" });
    if (c.glider?.flying) return void this.events.push({ t: "refused", text: "Not from up here" });
    let spot: Spot | null = null;
    for (const r of c.boat ? [2.5, 4, 6, 8] : [1.7, 2.6]) for (let i = 0; i < 12 && !spot; i++) {
      const a = p.yaw + Math.PI / 2 + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI) / 6, x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      if (land.ground(x, z) > (c.boat ? 0.3 : -0.4) && !land.hit(x, z, FOOT_R + 0.1, land.ground(x, z))) spot = [x, z];
    }
    spot ??= [p.x + Math.cos(p.yaw) * 2, p.z - Math.sin(p.yaw) * 2];
    this.riding = null;
    this.stand(spot[0], spot[1], p.yaw);
    me.y = Math.max(me.y, -0.5);
    c.awake = 4;
    this.events.push({ t: "out" });
  }

  /** Back to the road, or for a boat back to deeper water */
  recover(): void {
    const c = this.riding, { x, z } = this.at;
    this.air = null;
    this.wetFor = 0;
    if (c?.glider) return;
    this.events.push({ t: "recover" });
    this.wear(12);
    if (c?.boat) return c.boat.put(c.home.x + 6, c.home.z, 0);
    const n = this.land.nearestRoad(x, z);
    if (c?.car) {
      const back = Math.abs(wrapAngle(n.yaw - c.car.yaw)) > Math.PI / 2 ? Math.PI : 0;
      c.car.put(n.x, n.z, n.yaw + back);
    } else this.stand(n.x, n.z, n.yaw);
  }

  private walk(dt: number, c: Controls): void {
    const { me, land } = this, ix = c.value("left") - c.value("right"), iz = c.value("up") - c.value("down"), l = Math.hypot(ix, iz);
    const s = Math.sin(this.look), k = Math.cos(this.look), floor = land.heightAt(me.x, me.z);
    me.swim = floor < -0.75 && me.y < 0;
    const wx = l > 0.1 ? (iz * s + ix * k) / Math.max(1, l) : 0, wz = l > 0.1 ? (iz * k - ix * s) / Math.max(1, l) : 0;
    // Uphill is slower, by how steep it is the way you are going
    const e = 0.5, up = l > 0.1 ? (land.heightAt(me.x + wx * e, me.z + wz * e) - floor) / e : 0;
    const pace = (me.swim ? 2.4 : 6.2) * (me.ground ? clamp(1 - Math.max(0, up) * 0.55, 0.3, 1) : 1), rate = me.swim ? 9 : me.ground ? 15 : 3.4;
    me.vx = damp(me.vx, wx * pace, rate, dt);
    me.vz = damp(me.vz, wz * pace, rate, dt);
    if (l > 0.1) me.yaw += wrapAngle(Math.atan2(wx, wz) - me.yaw) * (1 - Math.exp(-16 * dt));
    if (c.take("act") && (me.ground || me.swim)) {
      me.vy = me.swim ? 3.4 : 5.6;
      me.ground = false;
      this.events.push({ t: "leap" });
    }
    me.x += me.vx * dt;
    me.z += me.vz * dt;
    const h = land.hit(me.x, me.z, FOOT_R, me.y + 0.3);
    if (h) {
      me.x += h.nx * h.deep;
      me.z += h.nz * h.deep;
    }
    for (const o of this.crafts) if (o.car) this.shove(o.car, me);
    const now = land.heightAt(me.x, me.z);
    if (now < -0.75 && me.y <= -0.45) {
      me.vy = damp(me.vy, (-0.5 + seaHeight(me.x, me.z, this.t, this.waves) - me.y) * 5, 6, dt);
      me.y += me.vy * dt;
      me.ground = false;
    } else {
      me.vy -= 15 * dt;
      me.y += me.vy * dt;
      // Feet follow the ground down a slope, unless they have just left it
      if (me.y <= now || (me.ground && me.y - now < 0.35)) {
        me.y = now;
        me.vy = 0;
        me.ground = true;
      } else me.ground = false;
    }
    const was = Math.floor(me.stride / Math.PI);
    me.stride += Math.hypot(me.vx, me.vz) * dt * 1.75;
    if (me.ground && Math.floor(me.stride / Math.PI) !== was) this.events.push({ t: "footfall" });
    const far = Math.hypot(me.x / 470, me.z / 362);
    if (far > 1) {
      me.x /= far;
      me.z /= far;
    }
  }

  private shove(car: Car, me: { x: number; z: number; y: number }): void {
    for (let k = -1; k <= 1; k++) {
      const dx = me.x - car.x - car.m[6] * k * 1.1, dz = me.z - car.z - car.m[8] * k * 1.1, d = Math.hypot(dx, dz) || 1e-6, deep = CAR_CIRCLE + FOOT_R - d;
      if (deep <= 0 || Math.abs(me.y - car.y + 0.6) > 1.6) continue;
      me.x += (dx / d) * deep;
      me.z += (dz / d) * deep;
    }
  }

  // ── A step ────────────────────────────────────────────────────────────────

  step(dt: number, c: Controls): void {
    this.t += dt;
    if (!this.task || this.task.errand.hour === undefined) this.hour = (this.hour + dt / 40) % 24;
    if (c.take("wing")) this.door();
    if (c.take("reset")) this.recover();
    const v = this.riding, { inp } = this, steer = c.value("left") - c.value("right");
    if (!v) this.walk(dt, c);
    else {
      inp.steer = wheel(inp.steer, steer, dt);
      inp.throttle = damp(inp.throttle, c.value("up"), 18, dt);
      inp.brake = damp(inp.brake, c.value("down"), 18, dt);
      inp.handbrake = c.value("act") > 0.4;
      if (v.car) this.drive(v.car, dt);
      else if (v.boat) {
        v.boat.step(dt, inp.steer, inp.throttle, inp.brake, this.land, (x, z) => seaHeight(x, z, this.t, this.waves));
        this.knocks(v.boat, 0.9);
        const far = Math.hypot(v.boat.x / 640, v.boat.z / 560);
        if (far > 1) {
          v.boat.x /= far;
          v.boat.z /= far;
        }
      } else if (v.glider) this.fly(v, dt);
      const p = this.poseOf(v);
      this.me.x = p.x;
      this.me.z = p.z;
      this.me.y = p.y;
      this.me.yaw = p.yaw;
    }
    for (const o of this.crafts) {
      if (o === v) continue;
      if (o.car && (o.awake > 0 || Math.abs(o.car.vx) + Math.abs(o.car.vz) > 0.3)) {
        o.awake -= dt;
        o.car.step(dt, this.parked);
      } else if (o.boat) o.boat.step(dt, 0, 0, 0, this.land, (x, z) => seaHeight(x, z, this.t, this.waves));
    }
    this.moveTraffic(dt);
    this.moveFolk(dt);
    if (this.slowTick++ % 4 === 0) this.moveSheep(dt * 4);
    this.moveLoose(dt);
    this.collect();
    this.work(dt);
  }

  private knocks(b: { impact: number; x: number; y: number; z: number }, scale: number): void {
    if (b.impact < 1.2) return void (b.impact = 0);
    this.events.push({ t: "knock", hard: b.impact, x: b.x, y: b.y, z: b.z });
    this.wear((b.impact - 1) * 3.4 * scale);
    b.impact = 0;
  }

  private drive(car: Car, dt: number): void {
    car.steerHelp = this.steerHelp;
    const hard = car.landing;
    car.landing = 0;
    car.step(dt, this.inp);
    if (hard > 17000 && this.task?.errand.care !== "Bodywork") this.wear((hard - 17000) / 2200);
    for (const o of this.crafts) if (o.car && o.car !== car) this.clash(car, o);
    this.knocks(car, 1);
    // A nervous passenger minds hard braking and cornering, not speed
    if (this.task?.errand.care === "Nerves" && this.task.step > 0) {
      const gx = (car.vx - this.lastSpeed[0]) / dt, gz = (car.vz - this.lastSpeed[1]) / dt, g = Math.hypot(gx, gz);
      this.shaking = damp(this.shaking, Math.min(g, 25), 5, dt);
      this.wear(Math.max(0, this.shaking - 8) * 1.3 * dt);
    }
    this.lastSpeed = [car.vx, car.vz];
    // Jumps
    if (car.airborne && !this.air) {
      let ramp = -1;
      this.land.ramps.forEach((r, i) => Math.hypot(r.x - car.x, r.z - car.z) < r.l && (ramp = i));
      this.air = { x: car.x, z: car.z, t: 0, ramp };
    } else if (this.air) {
      this.air.t += dt;
      if (!car.airborne) {
        const metres = Math.hypot(car.x - this.air.x, car.z - this.air.z);
        if (this.air.t > 0.35 && metres > 7 && car.upright > 0.5) {
          const first = this.air.ramp >= 0 && !this.ramps.has(this.air.ramp);
          if (first) this.ramps.add(this.air.ramp);
          this.events.push({ t: "jump", metres, first });
          const s = this.task?.errand.steps[this.task.step];
          if (s?.do === "jumps" && metres >= s.metres) this.task!.n++;
        }
        this.air = null;
      }
    }
    const lost = (car.upright < 0.35 && car.speed < 3) || car.y < -0.3;
    if (car.y < 0.2 && this.wetFor === 0 && lost) this.events.push({ t: "splash", x: car.x, z: car.z });
    this.wetFor = lost ? this.wetFor + dt : 0;
    if (car.y < -0.3) {
      // Water: it floats for a moment, then you are fetched
      car.vx *= 1 - 2.5 * dt;
      car.vz *= 1 - 2.5 * dt;
      car.vy = damp(car.vy, -0.7, 4, dt);
    }
    if (this.wetFor > 1.3) this.recover();
  }
  private shaking = 0;

  private fly(v: Craft, dt: number): void {
    const g = v.glider!;
    if (!g.flying) return;
    if (g.step(dt, this.inp.steer, this.inp.throttle, this.inp.brake, this.land, this.rising(g.x, g.z))) {
      g.flying = false;
      const floor = this.land.ground(g.x, g.z);
      g.pitch = g.roll = 0;
      g.y = Math.max(0, floor) + 1.1;
      if (g.climb < -4.5) this.events.push({ t: "knock", hard: Math.min(6, -g.climb), x: g.x, y: g.y, z: g.z });
      if (g.climb < -4.5) this.wear(-g.climb * 5);
      if (floor < 0) this.events.push({ t: "splash", x: g.x, z: g.z });
      this.riding = null;
      this.stand(g.x, g.z, g.yaw);
      this.me.y = Math.max(this.me.y, -0.5);
      this.events.push({ t: "out" });
      if (floor < 0 || !this.task) this.fetch = 12;
    }
  }
  /** Seconds until someone carries the glider back up the hill */
  private fetch = 0;

  /** Rising air: over the three places where gulls circle, and along any slope the south-west wind blows up */
  rising(x: number, z: number): number {
    let up = 0;
    for (const [tx, tz] of THERMALS) up = Math.max(up, 4.4 * clamp01(1.5 - Math.hypot(x - tx, z - tz) / 24));
    const slope = (this.land.ground(x + 7, z - 7) - this.land.ground(x - 7, z + 7)) / 20;
    return Math.max(up, clamp(slope * 4.2, -0.6, 2.8));
  }

  /** Two cars: both are pushed, by their weight */
  private clash(car: Car, o: Craft): void {
    const b = o.car!;
    if (Math.hypot(car.x - b.x, car.z - b.z) > 4.4 || Math.abs(car.y - b.y) > 1.6) return;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const dx = car.x + car.m[6] * i * 1.1 - b.x - b.m[6] * j * 1.1, dz = car.z + car.m[8] * i * 1.1 - b.z - b.m[8] * j * 1.1, d = Math.hypot(dx, dz) || 1e-6, deep = CAR_CIRCLE * 2 - d;
      if (deep <= 0) continue;
      const push = car.bump(dx / d, dz / d, deep / 2, i * 1.1, 0.1, b.vx, b.vz);
      b.x -= (dx / d) * (deep / 2);
      b.z -= (dz / d) * (deep / 2);
      b.vx -= ((dx / d) * push) / b.spec.mass;
      b.vz -= ((dz / d) * push) / b.spec.mass;
      o.awake = 3;
    }
  }

  // ── Everyone else ─────────────────────────────────────────────────────────

  private roadPoint(l: RoadLine, s: number): { x: number; y: number; z: number; yaw: number; pitch: number } {
    const f = l.loop ? ((s % l.length) + l.length) % l.length : clamp(s, 0, l.length), q = (f / l.length) * (l.n - 1), i = Math.min(l.n - 2, Math.floor(q)), t = q - i;
    return { x: lerp(l.x[i], l.x[i + 1], t), y: lerp(l.y[i], l.y[i + 1], t), z: lerp(l.z[i], l.z[i + 1], t), yaw: l.yaw[i] + wrapAngle(l.yaw[i + 1] - l.yaw[i]) * t, pitch: Math.atan2(l.y[i + 1] - l.y[i], STEP) };
  }

  private moveTraffic(dt: number): void {
    const l = this.land.roads[0], mine = this.riding?.car ?? null, { me } = this;
    for (const o of this.traffic) {
      const here = this.roadPoint(l, o.s), bend = Math.abs(wrapAngle(this.roadPoint(l, o.s + o.dir * 16).yaw - here.yaw));
      let want = o.want * (1 - clamp01(bend * 0.9) * 0.45);
      const fx = Math.sin(o.yaw), fz = Math.cos(o.yaw), yields = (x: number, z: number, room: number) => {
        const dx = x - o.x, dz = z - o.z, ahead = dx * fx + dz * fz;
        if (ahead > 0 && ahead < 22 && Math.abs(dx * fz - dz * fx) < room) want = Math.min(want, Math.max(0, (ahead - 6.5) * 1.1));
      };
      for (const q of this.traffic) if (q !== o && Math.abs(q.x - o.x) + Math.abs(q.z - o.z) < 40) yields(q.x, q.z, 1.7);
      for (const q of this.crafts) if (q.car && Math.abs(q.car.x - o.x) + Math.abs(q.car.z - o.z) < 40) yields(q.car.x, q.car.z, 1.9);
      if (!this.riding) yields(me.x, me.z, 1.6);
      if (o.shaken > 0) {
        o.shaken -= dt;
        want = 0;
      }
      o.v += clamp(want - o.v, -7 * dt, 2.4 * dt);
      o.s = (o.s + o.dir * o.v * dt + l.length) % l.length;
      // Knocked about: slides to a stop, thinks about it, then steers back into its lane
      const grip = Math.exp(-2.6 * dt);
      o.vx *= grip; o.vz *= grip; o.va *= grip;
      o.ox += o.vx * dt; o.oz += o.vz * dt; o.oa += o.va * dt;
      if (o.shaken <= 0) {
        // Only as fast as it is driving, so it is seen to steer back and never slides home sideways
        const far = Math.hypot(o.ox, o.oz), back = far > 1e-3 ? Math.max(0, 1 - (Math.min(far * 0.9, 0.4 + o.v * 0.22) * dt) / far) : 0;
        o.ox *= back; o.oz *= back;
        o.oa = wrapAngle(o.oa) * Math.exp(-1.1 * dt);
      }
      const lane = o.dir * 2.05;
      o.x = here.x + Math.cos(here.yaw) * lane + o.ox;
      o.z = here.z - Math.sin(here.yaw) * lane + o.oz;
      o.y = lerp(here.y, this.land.heightAt(o.x, o.z), clamp01(Math.hypot(o.ox, o.oz) * 1.5));
      o.yaw = here.yaw + (o.dir < 0 ? Math.PI : 0) + o.oa;
      o.pitch = -here.pitch * o.dir;
      if (!mine || Math.abs(mine.x - o.x) + Math.abs(mine.z - o.z) > 7 || Math.abs(mine.y - 0.6 - o.y) > 1.7) {
        if (!mine) this.shove({ x: o.x, y: o.y + 0.6, z: o.z, m: [0, 0, 0, 0, 0, 0, fx, 0, fz] } as unknown as Car, me);
        continue;
      }
      const s = Math.sin(o.yaw), c = Math.cos(o.yaw), ovx = s * o.v + o.vx, ovz = c * o.v + o.vz;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const dx = mine.x + mine.m[6] * i * 1.1 - o.x - s * j * 1.1, dz = mine.z + mine.m[8] * i * 1.1 - o.z - c * j * 1.1, d = Math.hypot(dx, dz) || 1e-6, deep = CAR_CIRCLE * 2 - d;
        if (deep <= 0) continue;
        const nx = dx / d, nz = dz / d, push = mine.bump(nx, nz, deep * 0.6, i * 1.1, 0.05, ovx, ovz) / 2300;
        // Two cars of about a weight: each takes half the blow
        mine.vx -= nx * push;
        mine.vz -= nz * push;
        o.ox -= nx * deep * 0.4;
        o.oz -= nz * deep * 0.4;
        o.x -= nx * deep * 0.4;
        o.z -= nz * deep * 0.4;
        if (push < 0.05) continue;
        o.vx += s * o.v - nx * push;
        o.vz += c * o.v - nz * push;
        o.va += clamp((c * j * nx - s * j * nz) * push * -0.6, -5, 5);
        o.v = 0;
        if (o.shaken <= 0) this.events.push({ t: "horn", x: o.x, z: o.z });
        o.shaken = 2.6;
      }
    }
  }

  /** Where someone out walking means to be: on the verge, going along with their road */
  private beat(f: Folk): { x: number; z: number; yaw: number } {
    const l = this.land.roads[f.road], p = this.roadPoint(l, f.s), off = f.side * (l.width / 2 + 1.5);
    return { x: p.x + Math.cos(p.yaw) * off, z: p.z - Math.sin(p.yaw) * off, yaw: p.yaw + (f.dir < 0 ? Math.PI : 0) };
  }

  /**
   * People see a car coming in good time and step out of its path, to whichever side is nearer. Everything they do is a
   * speed, never a new position, so they can be seen doing it; then they look round and walk back to where they were.
   */
  private moveFolk(dt: number): void {
    const v = this.riding?.car ?? null;
    for (const f of this.folk) {
      const l = this.land.roads[f.road];
      f.wary = Math.max(0, f.wary - dt);
      const calm = f.wary <= 0, to = this.beat(f), hx = to.x - f.x, hz = to.z - f.z, home = Math.hypot(hx, hz);
      // Their walk waits for them until they are nearly back on it
      if (calm && home < 1.2) f.s += f.dir * f.pace * dt;
      if (!l.loop && (f.s < 14 || f.s > l.length - 14)) f.dir = f.s < 14 ? 1 : -1;
      if (l.loop && f.s > 350) f.dir = -1;
      if (l.loop && f.s < 4) f.dir = 1;
      let wx = 0, wz = 0, quick = 5;
      if (calm) {
        const pace = home < 1.2 ? f.pace + home : Math.min(2.4, f.pace + 0.8);
        wx = (hx / (home || 1)) * pace;
        wz = (hz / (home || 1)) * pace;
      }
      if (v && v.speed > 2) {
        // How far along the car's path they are, and how far to the side of it
        const ux = v.vx / v.speed, uz = v.vz / v.speed, dx = f.x - v.x, dz = f.z - v.z, ahead = dx * ux + dz * uz, aside = dx * uz - dz * ux, clear = 2.3;
        if (ahead > -2.5 && ahead < 5 + v.speed * 1.5 && Math.abs(aside) < clear) {
          // Dead ahead, away from the road is the better way to go
          const side = Math.abs(aside) > 0.35 ? Math.sign(aside) : Math.sign((f.x - to.x || dx) * uz - (f.z - to.z || dz) * ux) || 1, left = Math.max(0.15, ahead / v.speed), need = clamp(((clear - Math.abs(aside)) / left) * 1.5, 2.2, DASH);
          wx = uz * side * need;
          wz = -ux * side * need;
          quick = 16;
          f.wary = 0.9 + (f.look % 5) * 0.12;
        }
      }
      f.vx = damp(f.vx, wx, quick, dt);
      f.vz = damp(f.vz, wz, quick, dt);
      if (v) for (let k = -1; k <= 1; k++) {
        // Caught by a bumper all the same: carried off by it at the car's own speed, and a hop clear
        const dx = f.x - v.x - v.m[6] * k * 1.1, dz = f.z - v.z - v.m[8] * k * 1.1, d = Math.hypot(dx, dz) || 1e-6, deep = CAR_CIRCLE + FOOT_R - d;
        if (deep <= 0) continue;
        const nx = dx / d, nz = dz / d, into = (v.vx - f.vx) * nx + (v.vz - f.vz) * nz, out = Math.min(deep, (Math.max(0, into) + 3) * dt);
        f.x += nx * out;
        f.z += nz * out;
        if (into > 0) {
          f.vx += nx * into;
          f.vz += nz * into;
        }
        f.wary = 1.4;
      }
      f.x += f.vx * dt;
      f.z += f.vz * dt;
      const h = this.land.hit(f.x, f.z, FOOT_R, this.land.ground(f.x, f.z) + 0.3);
      if (h) {
        const out = Math.min(h.deep, DASH * dt);
        f.x += h.nx * out;
        f.z += h.nz * out;
      }
      const going = Math.hypot(f.vx, f.vz);
      f.stride += going * dt * 2.1;
      f.y = this.land.heightAt(f.x, f.z);
      const face = f.wary > 0 && going < 1.5 && v ? Math.atan2(v.x - f.x, v.z - f.z) : going > 0.3 ? Math.atan2(f.vx, f.vz) : to.yaw;
      f.yaw += wrapAngle(face - f.yaw) * (1 - Math.exp(-9 * dt));
    }
  }

  private moveSheep(dt: number): void {
    const { x, z } = this.at, scare = this.riding ? 15 : 10, herd = this.task?.errand.steps[this.task.step], pen = herd?.do === "herd" ? herd.pen : null;
    let cx = 0, cz = 0;
    for (const o of this.sheep) {
      cx += o.x / this.sheep.length;
      cz += o.z / this.sheep.length;
    }
    for (const o of this.sheep) {
      let ax = 0, az = 0, run = 0;
      const dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz) || 1e-6, home = pen && Math.hypot(o.x - pen[0], o.z - pen[1]) < 8;
      if (d < scare && !home) {
        const f = 1 - d / scare;
        ax += (dx / d) * f * 3;
        az += (dz / d) * f * 3;
        run = 1.8 + f * 5.2;
      }
      if (home) run = Math.hypot(o.x - pen[0], o.z - pen[1]) > 4 ? 1.4 : 0;
      if (run) {
        const tx = home ? pen[0] : cx, tz = home ? pen[1] : cz, t = Math.hypot(tx - o.x, tz - o.z) || 1;
        ax += ((tx - o.x) / t) * clamp01(t / 7) * 0.8;
        az += ((tz - o.z) / t) * clamp01(t / 7) * 0.8;
      } else if ((o.idle -= dt) < 0) {
        o.idle = 2 + ((o.x * 7.3 + this.t) % 5);
        o.yaw += ((o.z * 3.1 + this.t) % 2) - 1;
      }
      for (const q of this.sheep) {
        const ex = o.x - q.x, ez = o.z - q.z, e = Math.hypot(ex, ez);
        if (q !== o && e < 1.3 && e > 0) {
          o.x += (ex / e) * (1.3 - e) * 0.3;
          o.z += (ez / e) * (1.3 - e) * 0.3;
        }
      }
      if (run && Math.hypot(ax, az) > 0.01) o.yaw += wrapAngle(Math.atan2(ax, az) - o.yaw) * (1 - Math.exp(-6 * dt));
      o.v = damp(o.v, run, 4, dt);
      const nx = o.x + Math.sin(o.yaw) * o.v * dt, nz = o.z + Math.cos(o.yaw) * o.v * dt;
      if (this.land.ground(nx, nz) > 1) {
        o.x = nx;
        o.z = nz;
      } else o.yaw += 2 * dt;
      const h = this.land.hit(o.x, o.z, 0.5, this.land.ground(o.x, o.z));
      if (h) {
        o.x += h.nx * h.deep;
        o.z += h.nz * h.deep;
      }
      if (!pen && Math.hypot(o.x - o.home[0], o.z - o.home[1]) > 60 && d > 90) [o.x, o.z] = o.home;
      o.y = this.land.heightAt(o.x, o.z);
    }
    if (this.fetch > 0 && (this.fetch -= dt) <= 0) {
      const g = this.crafts.find((c) => c.kind === "glider")!;
      if (this.riding !== g) this.park(g);
    }
  }

  /** Cones, crates and milk churns: still until something hits them */
  private moveLoose(dt: number): void {
    const v = this.riding?.car ?? null, vx = v?.vx ?? 0, vz = v?.vz ?? 0;
    for (const o of this.loose) {
      if (v && Math.abs(o.x - v.x) + Math.abs(o.z - v.z) < 5 && v.speed > 0.8 && Math.abs(o.y - v.y + 0.5) < 1.4) {
        for (let k = -1; k <= 1; k++) {
          const dx = o.x - v.x - v.m[6] * k * 1.1, dz = o.z - v.z - v.m[8] * k * 1.1, d = Math.hypot(dx, dz) || 1e-6, deep = CAR_CIRCLE + 0.4 - d;
          if (deep <= 0) continue;
          o.x += (dx / d) * deep;
          o.z += (dz / d) * deep;
          if (o.vx * dx + o.vz * dz > (vx * dx + vz * dz) * 0.9) continue;
          if (!o.moving) this.events.push({ t: "clatter", x: o.x, y: o.y, z: o.z });
          o.moving = true;
          o.vx = vx * 1.05 + (dx / d) * v.speed * 0.28;
          o.vz = vz * 1.05 + (dz / d) * v.speed * 0.28;
          o.vy = 1.4 + v.speed * 0.16;
          o.vt = 3 + v.speed * 0.35;
          o.va = (dx * vz - dz * vx) * 0.3;
          const heavy = o.kind === "cone" ? 0.004 : 0.015;
          v.vx -= vx * heavy;
          v.vz -= vz * heavy;
        }
      }
      if (!o.moving) continue;
      o.vy -= G_LOOSE * dt;
      o.x += o.vx * dt;
      o.y += o.vy * dt;
      o.z += o.vz * dt;
      o.yaw += o.va * dt;
      o.tip += o.vt * dt;
      const floor = this.land.heightAt(o.x, o.z), h = this.land.hit(o.x, o.z, 0.4, o.y);
      if (h) {
        const n = o.vx * h.nx + o.vz * h.nz;
        o.x += h.nx * h.deep;
        o.z += h.nz * h.deep;
        if (n < 0) {
          o.vx -= h.nx * n * 1.4;
          o.vz -= h.nz * n * 1.4;
        }
      }
      if (o.y > floor) continue;
      o.y = floor;
      if (o.vy < 0) o.vy *= -0.38;
      const rub = Math.exp(-3.2 * dt * (o.vy > 0.4 ? 3 : 1));
      o.vx *= rub; o.vz *= rub; o.va *= rub; o.vt *= rub;
      if (o.vy < 0.5 && Math.hypot(o.vx, o.vz) < 0.35) {
        // Comes to rest on a side, whichever is nearest
        const flat = (Math.round(o.tip / (Math.PI / 2)) * Math.PI) / 2;
        o.tip = damp(o.tip, flat, 14, dt);
        if (Math.abs(o.tip - flat) < 0.02) o.moving = false;
      }
    }
    // Tidied up once you are well away
    if (this.slowTick % 480 === 0) for (const o of this.loose) if ((o.x !== o.sx || o.tip) && !o.moving && Math.hypot(o.x - this.me.x, o.z - this.me.z) > 170) Object.assign(o, { x: o.sx, z: o.sz, y: this.land.heightAt(o.sx, o.sz), yaw: o.syaw, tip: 0 });
  }

  private collect(): void {
    const { x, y, z } = this.at;
    FLOATS.forEach(([fx, fz], i) => {
      if (Math.abs(fx - x) > 2.6 || Math.abs(fz - z) > 2.6 || this.floats.has(i) || y - this.land.ground(fx, fz) > 4) return;
      this.floats.add(i);
      this.events.push({ t: "float", i, n: this.floats.size });
    });
  }
}
const G_LOOSE = 13;
/** Where the air rises, marked by circling gulls */
export const THERMALS: Spot[] = [[-296, -20], [-70, 120], [130, -60]];
