import { clamp, clamp01, damp, wrapAngle } from "../../engine/math.ts";
import type { Lump, Trail } from "./trail.ts";

export const BIKE_HZ = 120;
const G = 9.8;
/** Bicycle and rider, kg */
const MASS = 84;
/** Watts sitting down, stood up and sprinting, and with nothing left */
const STEADY = 740, SPRINT = 1520, SPENT = 460;
/** The hardest anyone can lean on the pedals, N */
const PUSH = 370;
const AIR = 0.31;
/** The tightest circle it will turn, 1/m */
const LOCK = 0.3;
const HOP = 3.7;
/** A slope anybody can sit and ride up all day, rise per metre */
const EASY = 0.07;

export interface BikeInput {
  /** 0..1 each; left is positive */
  pedal: number;
  brake: number;
  steer: number;
  sprint: boolean;
  hop: boolean;
  /** Something to do in the air, on the step it is asked for, and whether it is still being held */
  trick?: TrickName | null;
  held?: boolean;
}
/** Backflip, spin right round, and lie out flat behind the saddle for as long as it is held */
export type TrickName = "flip" | "spin" | "fly";
/** Seconds each takes at leisure, the quickest it can be done, the least air it will be tried in, and what it is worth */
export const TRICKS: Record<TrickName, { slow: number; quick: number; least: number; points: number }> = { flip: { slow: 0.95, quick: 0.5, least: 0.3, points: 150 }, spin: { slow: 0.75, quick: 0.4, least: 0.25, points: 100 }, fly: { slow: 0.4, quick: 0.4, least: 0.36, points: 50 } };
export type BikeEvent = { t: "hop" } | { t: "land"; hard: number } | { t: "knock"; hard: number } | { t: "clip" } | { t: "off"; why: "trunk" | "stone" | "fall" | "cliff" | "trick" } | { t: "trick"; names: TrickName[]; points: number } | { t: "spent" } | { t: "drink" };

/**
 * A bicycle and its rider. It goes where it is pointed: steering asks for a circle, and gets the tightest one the
 * tyres can hold at this speed, so it runs wide when it is going too fast but is never lost.
 */
export class Bike {
  x = 0; y = 0; z = 0; yaw = 0;
  v = 0; vy = 0;
  s = 0;
  lean = 0;
  steer = 0;
  pitch = 0;
  /** Radians the cranks and the wheels have turned */
  crank = 0;
  roll = 0;
  air = 0;
  /** What is left in the legs, 0..1; `spent` until they have come back */
  legs = 1;
  spent = false;
  sprinting = false;
  pedalling = false;
  braking = 0;
  /** Seconds left lying beside it */
  down = 0;
  offs = 0;
  /** 0..1: how much of the wind somebody ahead is taking */
  draft = 0;
  wide = false;
  /** Reads the trail for you when you let go of the bars */
  help = true;
  /** The trick going on: how long it has been going, how long it takes, which way round */
  trick: { name: TrickName; t: number; lasts: number; dir: number } | null = null;
  /** 0..1: how much of a flip or a spin has been turned, or how far out the rider is lying */
  turned = 0;
  /** Finished in this jump, waiting for the landing to count */
  readonly done: TrickName[] = [];
  private flown = 0;
  readonly events: BikeEvent[] = [];
  private readonly clipped = new Set<number>();
  private tail = 0;

  readonly trail: Trail;
  constructor(trail: Trail) {
    this.trail = trail;
  }

  place(s: number, off = 0): void {
    const p = this.trail.beside(s, off);
    Object.assign(this, { x: p.x, y: p.y, z: p.z, yaw: p.yaw, v: 0, vy: 0, s, lean: 0, steer: 0, air: 0, down: 0, trick: null, turned: 0, flown: 0 });
    this.done.length = 0;
    this.clipped.clear();
  }

  get airborne(): boolean {
    return this.air > 0.07;
  }

  private fall(why: Extract<BikeEvent, { t: "off" }>["why"]): void {
    if (this.down > 0) return;
    this.down = 1.35;
    this.offs++;
    this.trick = null;
    this.turned = 0;
    this.done.length = 0;
    this.events.push({ t: "off", why });
  }

  step(dt: number, i: BikeInput): void {
    const { trail } = this;
    if (this.down > 0) {
      this.v = damp(this.v, 0, 4, dt);
      this.x += Math.sin(this.yaw) * this.v * dt;
      this.z += Math.cos(this.yaw) * this.v * dt;
      this.vy -= G * dt;
      this.y = Math.max(trail.heightAt(this.x, this.z), this.y + this.vy * dt);
      this.legs = Math.min(1, this.legs + 0.06 * dt);
      this.pedalling = this.sprinting = false;
      if ((this.down -= dt) > 0) return;
      // Up again a few metres back, where there is room to get going
      const legs = this.legs;
      let back = Math.max(trail.start - 6, this.s - 5);
      for (const l of trail.logs) if (back > l - 9 && back < l + 1) back = l - 9;
      for (const l of trail.stones) if (Math.abs(l.s - back) < 3) back = l.s - 4;
      this.place(back);
      this.legs = legs;
      return;
    }
    const ground = trail.surfaceAt(this.x, this.z, this.s), on = !this.airborne, sin = Math.sin(this.yaw), cos = Math.cos(this.yaw), was = trail.heightAt(this.x, this.z);
    // The slope under it, the way it is pointing
    const rise = clamp((trail.heightAt(this.x + sin * 0.7, this.z + cos * 0.7) - trail.heightAt(this.x - sin * 0.7, this.z - cos * 0.7)) / 1.4, -1.1, 1.1), slope = rise / Math.hypot(1, rise);

    // ── Legs ──
    this.pedalling = i.pedal > 0.05 || i.sprint;
    this.sprinting = i.sprint && !this.spent;
    const effort = this.sprinting ? 1 : i.pedal, watts = this.spent ? SPENT : this.sprinting ? SPRINT : STEADY, steep = Math.max(0, slope - EASY);
    const cost = !this.pedalling ? -0.115 : this.sprinting ? 0.105 + steep * 0.35 : steep > 0 ? steep * 0.42 * effort - 0.012 : -0.042 + effort * 0.012;
    this.legs = clamp01(this.legs - (this.spent && this.pedalling ? -0.05 : cost) * dt);
    if (this.legs <= 0 && !this.spent) {
      this.spent = true;
      this.events.push({ t: "spent" });
    } else if (this.spent && this.legs > 0.25) this.spent = false;

    // ── Along ──
    this.braking = i.brake;
    const drive = this.pedalling && on ? Math.min(PUSH * (this.sprinting ? 1.25 : 1), watts / Math.max(1.4, this.v)) * effort : 0;
    const drag = AIR * (1 - 0.42 * this.draft) * this.v * this.v + (on ? ground.drag * 0.62 * MASS * G : 0), grip = Math.min(1, ground.grip) * G;
    let a = (drive - drag) / MASS - (on ? G * slope : 0);
    // Rubber grips as well as it ever will without locking: the harder you squeeze the sooner you stop, up to the tyres
    const stop = on ? i.brake * grip * 0.88 : 0;
    this.v += a * dt;
    if (stop > 0) this.v = this.v > 0 ? Math.max(0, this.v - stop * dt) : Math.min(0, this.v + stop * dt);
    // It won't roll far backwards: a foot goes down
    if (this.v < 0) this.v = i.brake > 0.05 || this.v > -0.02 ? 0 : Math.max(-1.2, this.v);
    if (Math.abs(this.v) < 0.02 && !this.pedalling && i.brake > 0) a = 0;

    // ── Round ──
    const holds = (grip * 0.9 * (1 - 0.3 * i.brake)) / Math.max(4, this.v * this.v), k = Math.min(LOCK, holds), asked = i.steer * LOCK * clamp(9 / (6 + this.v), 0.35, 1);
    this.steer = damp(this.steer, clamp(asked, -k, k), on ? 16 : 3, dt);
    this.wide = on && Math.abs(asked) > k * 1.35 && this.v > 6;
    if (on) this.yaw += this.steer * this.v * dt;
    // Hands off the bars it follows the path, as a bicycle being looked along does
    const free = 1 - Math.abs(i.steer) / 0.3;
    if (on && this.help && free > 0 && this.v > 1) {
      const p = trail.at(this.s + 3 + this.v * 0.35), out = (this.x - trail.at(this.s).x) * Math.cos(p.yaw) - (this.z - trail.at(this.s).z) * Math.sin(p.yaw);
      this.yaw += clamp(wrapAngle(p.yaw - this.yaw) * 1.5 - out * 0.05, -0.55, 0.55) * dt * clamp01(this.v / 5) * free;
    }
    this.lean = damp(this.lean, clamp(Math.atan((this.v * this.v * this.steer) / G), -0.85, 0.85), 11, dt);
    this.x += Math.sin(this.yaw) * this.v * dt;
    this.z += Math.cos(this.yaw) * this.v * dt;

    // ── Up and down ──
    const h = trail.heightAt(this.x, this.z), climb = clamp((h - was) / dt, -26, 14);
    if (i.hop && on && this.v > 0.5) {
      this.vy = Math.max(climb, 0) * 0.75 + HOP;
      this.air = 0.08;
      this.y = h + 0.02;
      this.events.push({ t: "hop" });
    } else {
      this.vy -= G * dt;
      if (this.air === 0 && climb < this.vy + 0.35 && this.y - h < 0.06 && climb > this.vy - 1.6) this.vy = climb; // Tyres and arms swallow small crests
    }
    this.y += this.vy * dt;
    if (this.y <= h) {
      const hard = climb - this.vy;
      if (this.airborne) {
        this.events.push({ t: "land", hard });
        if (hard > 12.5) this.fall("fall");
      }
      this.y = h;
      this.vy = climb;
      this.air = 0;
    } else if (this.y > h + 0.03) this.air += dt;
    this.perform(dt, i);
    if (this.down > 0) return;
    this.pitch = damp(this.pitch, on ? Math.atan(rise) : clamp(Math.atan2(this.vy, Math.max(4, this.v)) * 0.7, -0.6, 0.5), on ? 14 : 4, dt);

    this.crank += this.pedalling ? clamp(3.5 + this.v * 0.55, 4, this.sprinting ? 13 : 10.5) * dt : 0;
    this.roll += (this.v / 0.35) * dt;
    this.s = trail.project(this.x, this.z, this.s);
    this.knocks();
    if (this.y < 0.35 || trail.distAt(this.x, this.z) > trail.level.width / 2 + 13) this.fall("cliff");
  }

  /** Seconds until the wheels are down again, if nothing changes */
  private aloft(): number {
    const { trail } = this, vx = Math.sin(this.yaw) * this.v, vz = Math.cos(this.yaw) * this.v;
    let t = 0;
    while (t < 2.5 && this.y + this.vy * t - (G / 2) * t * t > trail.heightAt(this.x + vx * t, this.z + vz * t) - 0.02) t += 0.05;
    return t;
  }

  /**
   * Tricks. Each is done at the pace the jump allows, so there is no timing to learn beyond starting soon enough: too
   * late to be any trick at all and nothing happens, but one begun with not quite enough air ends on the ground.
   */
  private perform(dt: number, i: BikeInput): void {
    const { done } = this;
    if (!this.airborne) {
      if (this.trick) {
        const { name } = this.trick, near = name === "fly" ? this.turned < 0.45 : this.turned > 0.9;
        if (!near) return this.fall("trick");
        done.push(name);
      }
      this.trick = null;
      this.turned = 0;
      if (!done.length) return;
      const points = Math.round((done.reduce((a, n) => a + TRICKS[n].points, 0) + this.flown * 110) * (1 + (done.length - 1) * 0.5));
      this.events.push({ t: "trick", names: [...done], points });
      this.legs = Math.min(1, this.legs + Math.min(0.4, points / 500));
      this.flown = done.length = 0;
      return;
    }
    if (!this.trick) {
      if (!i.trick) return;
      const { slow, quick, least } = TRICKS[i.trick], left = this.aloft();
      if (left < least) return;
      this.trick = { name: i.trick, t: 0, lasts: clamp(left * 0.86, quick, slow), dir: Math.sign(i.steer) || 1 };
      if (i.trick !== "fly") this.steer *= 0.2;
    }
    const k = this.trick;
    k.t += dt;
    if (k.name === "fly") {
      const out = i.held || k.t < 0.16;
      this.turned = clamp01(this.turned + (out ? dt / 0.16 : -dt / 0.17));
      if (this.turned > 0.9) this.flown += dt;
      if (out || this.turned > 0) return;
    } else {
      const u = clamp01(k.t / k.lasts);
      this.turned = u * u * (3 - 2 * u) * 0.5 + u * 0.5;
      if (u < 1) return;
    }
    done.push(k.name);
    this.trick = null;
    this.turned = 0;
  }

  private knocks(): void {
    const { trail } = this;
    const nose = this.s + 0.6;
    for (const l of trail.logs) {
      if (this.clipped.has(l) || nose < l || this.tail >= l || Math.abs(l - this.s) > 3) continue;
      if (trail.distAt(this.x, this.z) > trail.level.width / 2 + 2.2) continue;
      this.clipped.add(l);
      const over = this.y - trail.heightAt(this.x, this.z);
      if (over > 0.3) continue;
      if (over > 0.12 || this.v < 5) {
        // A wheel caught it: over, but slowly
        this.v *= over > 0.12 ? 0.6 : 0.3;
        this.events.push({ t: "clip" });
      } else this.fall("trunk");
    }
    this.tail = nose;
    trail.eachLump(this.x, this.z, (r) => this.bounce(r));
  }
  private bounce(r: Lump): void {
    const dx = this.x - r.x, dz = this.z - r.z, d = Math.hypot(dx, dz) || 1e-6, deep = r.r * 0.86 + 0.26 - d;
    if (deep <= 0 || this.y > r.y + r.r * 0.8 || this.down > 0) return;
    const nx = dx / d, nz = dz / d, into = -(Math.sin(this.yaw) * nx + Math.cos(this.yaw) * nz) * this.v;
    this.x += nx * deep;
    this.z += nz * deep;
    if (into <= 0.3) return;
    if (into > 6.2) return this.fall("stone");
    // A glancing blow turns it along the side of the stone and costs a little speed
    const side = Math.sign(nx * Math.cos(this.yaw) - nz * Math.sin(this.yaw)) || 1;
    this.yaw += side * Math.min(0.35, into * 0.07);
    this.v = Math.max(0.6, this.v - into * 0.8);
    this.events.push({ t: "knock", hard: into });
  }
}
