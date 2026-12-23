import type { Controls } from "../../engine/input.ts";
import { clamp, clamp01, damp } from "../../engine/math.ts";
import { wheel } from "../../engine/steer.ts";
import { Bike, type BikeInput } from "./bike.ts";
import { Rider } from "./driver.ts";
import type { TrailLevel } from "./levels.ts";
import { broom, type ClimbRun } from "./long.ts";
import { Trail } from "./trail.ts";

export const GHOST_EVERY = 0.1;
export type ClimbPhase = "countdown" | "riding" | "finished" | "timeout";
export type ClimbEvent = { t: "cairn"; n: number } | { t: "drink"; x: number; y: number; z: number };

/** One ride: countdown, clock, cairns, bottles, and whoever else is on the mountain */
export class ClimbSim {
  readonly trail: Trail;
  readonly bike: Bike;
  readonly others: Rider[] = [];
  readonly bikes: Bike[];
  phase: ClimbPhase = "countdown";
  countdown = 3;
  time = 0;
  /** Cairns passed */
  cairn = 0;
  readonly drunk = new Set<number>();
  /** Metres gained so far, counting only the ups */
  up = 0;
  /** Where the broom wagon is, in metres along */
  wagon = -Infinity;
  readonly ghost: number[] = [];
  readonly events: ClimbEvent[] = [];
  private readonly inp: BikeInput = { pedal: 0, brake: 0, steer: 0, sprint: false, hop: false, trick: null, held: false };
  /** Points for tricks landed, and the best of them */
  show = 0;
  best = 0;
  private nextGhost = 0;
  private high: number;
  readonly run: ClimbRun | null;

  constructor(level: TrailLevel, run: ClimbRun | null = null, resume: Record<string, unknown> | null = null) {
    this.run = run;
    const trail = (this.trail = new Trail(level));
    this.bike = new Bike(trail);
    this.bike.place(trail.start, level.riders ? -level.width * 0.2 : 0);
    level.riders?.forEach((skill, i) => {
      const b = new Bike(trail);
      b.place(trail.start + (level.ahead ?? 0) + (level.ahead ? 7 : 1.6) * Math.ceil((i + 1) / 2) - (i % 2 ? 3 : 0), level.width * (i % 2 ? -0.22 : 0.22));
      this.others.push(new Rider(b, skill, ((i % 3) - 1) * 0.8));
    });
    this.bikes = [this.bike, ...this.others.map((o) => o.bike)];
    if (run) {
      this.bike.legs = Math.max(0.5, run.legs);
      this.wagon = trail.start - run.gap * broom(run.leg, 0);
    }
    const n = Number(resume?.cairn), at = trail.cairns[n - 1];
    if (at !== undefined && !level.riders) {
      this.cairn = n;
      this.time = Math.max(0, Number(resume!.time) || 0);
      this.bike.place(at);
      this.bike.offs = Math.max(0, Number(resume!.offs) || 0);
      trail.bottles.forEach((b, i) => b.s < at && this.drunk.add(i));
    }
    this.high = this.bike.y;
  }

  snapshot(): Record<string, unknown> {
    return { cairn: this.cairn, time: this.time, offs: this.bike.offs };
  }
  get progress(): number {
    return clamp((this.bike.s - this.trail.start) / (this.trail.finish - this.trail.start), 0, 1);
  }
  /** 1 for the leader */
  get rank(): number {
    return 1 + this.others.filter((o) => o.bike.s > this.bike.s).length;
  }

  step(dt: number, c: Controls): void {
    const { bike, inp, trail } = this;
    if (this.phase === "countdown") {
      this.countdown -= dt;
      c.take("reset");
      c.take("act");
      if (this.countdown <= 0) this.phase = "riding";
      return;
    }
    const over = this.phase !== "riding";
    // Keys are on or off; a short ramp makes a tap a small correction
    inp.steer = wheel(inp.steer, over ? 0 : c.value("left") - c.value("right"), dt);
    inp.pedal = over ? 0 : damp(inp.pedal, c.value("up"), 20, dt);
    inp.brake = over ? 0.5 : damp(inp.brake, c.value("down"), 16, dt);
    if (inp.brake < 0.02) inp.brake = 0;
    if (inp.pedal < 0.02) inp.pedal = 0;
    inp.sprint = !over && Math.max(c.value("gearUp"), c.value("gearDown")) > 0.3;
    inp.hop = !over && c.take("act");
    // The same button again in the air is a trick, and the way the bars or the brake are held says which
    inp.trick = inp.hop && bike.airborne ? (c.value("down") > 0.4 ? "flip" : Math.abs(c.value("left") - c.value("right")) > 0.4 ? "spin" : "fly") : null;
    inp.held = !over && c.value("act") > 0.4;
    const said = bike.events.length;
    this.shelter();
    bike.step(dt, inp);
    for (const o of this.others) o.bike.step(dt, o.bike.s > trail.finish + 6 ? { pedal: 0, brake: 0.5, steer: 0, sprint: false, hop: false } : o.think(dt, this.bikes));
    this.jostle();
    if (over) return;
    for (const e of bike.events.slice(said)) if (e.t === "trick") {
      this.show += e.points;
      this.best = Math.max(this.best, e.points);
    }

    this.time += dt;
    if (c.take("reset") && bike.down <= 0) {
      const legs = bike.legs;
      bike.place(Math.max(trail.start, bike.s - 2));
      bike.legs = legs;
    }
    if (bike.down <= 0 && !bike.airborne) {
      this.up += Math.max(0, bike.y - this.high);
      this.high = bike.y;
    }
    while (this.cairn < trail.cairns.length && bike.s >= trail.cairns[this.cairn]) this.events.push({ t: "cairn", n: ++this.cairn });
    trail.bottles.forEach((b, i) => {
      if (this.drunk.has(i) || Math.abs(b.s - bike.s) > 1.6) return;
      const p = trail.beside(b.s, b.off);
      if (Math.hypot(p.x - bike.x, p.z - bike.z) > 1.5) return;
      this.drunk.add(i);
      bike.legs = Math.min(1, bike.legs + 0.5);
      bike.spent = false;
      this.events.push({ t: "drink", x: p.x, y: p.y, z: p.z });
    });
    if (this.time >= this.nextGhost) {
      this.nextGhost = this.time + GHOST_EVERY;
      this.ghost.push(+bike.x.toFixed(2), +bike.y.toFixed(2), +bike.z.toFixed(2), +bike.yaw.toFixed(3));
    }
    if (this.run) this.wagon += broom(this.run.leg, trail.gradeAt(this.wagon)) * dt;
    if (bike.s >= trail.finish) this.phase = "finished";
    else if (this.time >= trail.level.limit || this.wagon > bike.s) this.phase = "timeout";
  }

  /** Close behind somebody there is hardly any wind */
  private shelter(): void {
    for (const b of this.bikes) {
      let most = 0;
      for (const o of this.bikes) {
        if (o === b) continue;
        const dx = o.x - b.x, dz = o.z - b.z, ahead = dx * Math.sin(b.yaw) + dz * Math.cos(b.yaw), side = Math.abs(dx * Math.cos(b.yaw) - dz * Math.sin(b.yaw));
        if (ahead > 0.8 && ahead < 9) most = Math.max(most, clamp01(1.5 - side) * clamp01((9 - ahead) / 4) * clamp01(o.v / 6));
      }
      b.draft = damp(b.draft, most, 4, 1 / 120);
    }
  }
  /** Shoulders, not wheels: riders lean each other aside and nobody goes down */
  private jostle(): void {
    const { bikes } = this;
    for (let i = 0; i < bikes.length; i++) for (let j = i + 1; j < bikes.length; j++) {
      const a = bikes[i], b = bikes[j], dx = b.x - a.x, dz = b.z - a.z;
      if (a.down > 0 || b.down > 0 || Math.abs(a.y - b.y) > 1.2) continue;
      const along = dx * Math.sin(a.yaw) + dz * Math.cos(a.yaw), side = dx * Math.cos(a.yaw) - dz * Math.sin(a.yaw);
      if (Math.abs(along) > 1.5 || Math.abs(side) > 0.62) continue;
      const push = (0.62 - Math.abs(side)) * 0.12 * (Math.sign(side) || 1);
      // Whoever is behind waits, rather than riding through the wheel in front
      const [front, rear] = along > 0 ? [b, a] : [a, b];
      if (Math.abs(side) < 0.3) rear.v = Math.min(rear.v, front.v * 0.97);
      a.x -= Math.cos(a.yaw) * push;
      a.z += Math.sin(a.yaw) * push;
      b.x += Math.cos(a.yaw) * push;
      b.z -= Math.sin(a.yaw) * push;
    }
  }

  get marks(): number {
    if (this.phase !== "finished") return 0;
    return 1 | (this.bike.offs ? 0 : 2) | (this.time <= this.trail.level.fast ? 4 : 0);
  }
}
