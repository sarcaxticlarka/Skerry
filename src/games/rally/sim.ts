import type { Controls } from "../../engine/input.ts";
import { clamp, damp } from "../../engine/math.ts";
import { wheel } from "../../engine/steer.ts";
import { Car, HATCH, type CarInput } from "./car.ts";
import type { StageLevel } from "./levels.ts";
import { gates, type Gate, type LongRun } from "./long.ts";
import { Road } from "./road.ts";
import { Style } from "./style.ts";
import { BONUS, goal, gradeOf, zones, type DriftRun, type Zone } from "./trial.ts";

export const GHOST_EVERY = 0.1;
/** Seconds a full tank of nitro burns */
const TANK = 2.6;
export type RallyPhase = "countdown" | "driving" | "finished" | "timeout";

/** One run at a stage: countdown, clock, recovery and the ghost recording */
export class RallySim {
  readonly road: Road;
  readonly car: Car;
  phase: RallyPhase = "countdown";
  countdown = 3;
  time = 0;
  resets = 0;
  /** x, y, z, yaw every GHOST_EVERY seconds */
  readonly ghost: number[] = [];
  readonly style = new Style();
  /** On the long road: seconds left, and the gates that add to them */
  clock = Infinity;
  readonly gates: Gate[] = [];
  gate = 0;
  /** Seconds the last gate gave, until the screen has said so */
  gave = 0;
  /** Nitro in the tank, 0..1: slides, jumps and close shaves fill it */
  nitro = 0;
  boosting = false;
  boosted = 0;
  /** On the drift trial: the corners that count, which is next, and what this road asks for */
  readonly zones: Zone[] = [];
  zone = 0;
  bonus = 0;
  readonly goal: number = 0;
  /** The corner just graded, until the screen has said so */
  graded: Zone | null = null;
  private readonly inp: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private stuck = 0;
  /** Seconds off the road: on the trial there is nothing to find out there, so you are put back */
  private strayed = 0;
  private nextGhost = 0;

  constructor(level: StageLevel, spec = HATCH, run: LongRun | null = null, trial: DriftRun | null = null) {
    this.road = new Road(level);
    this.car = new Car(this.road, spec);
    this.car.place(this.road, this.road.start);
    if (trial) {
      this.zones = zones(this.road);
      this.goal = goal(trial.leg, this.zones.length);
      this.clock = level.limit;
    }
    if (run) {
      this.gates = gates(this.road, run.leg);
      this.clock = run.clock + this.gates[0].give;
      this.gate = 1;
    }
  }

  /** Daylight between the car's side and the nearest rock */
  private gap(): number {
    const { car } = this;
    let g = 99;
    this.road.eachRock(car.x, car.z, (r) => void (g = Math.min(g, Math.hypot(r.x - car.x, r.z - car.z) - r.r - 0.95)));
    return g;
  }

  get progress(): number {
    return clamp((this.car.s - this.road.start) / (this.road.finish - this.road.start), 0, 1);
  }

  step(dt: number, c: Controls): void {
    const { car, inp, road } = this;
    const held = this.phase === "countdown";
    if (held) {
      this.countdown -= dt;
      c.take("reset");
      if (this.countdown <= 0) this.phase = "driving";
    }
    const over = this.phase === "finished" || this.phase === "timeout";
    // Keys are on or off; a short ramp makes taps useful as small corrections
    inp.steer = wheel(inp.steer, over ? 0 : c.value("left") - c.value("right"), dt);
    inp.throttle = held || over ? 0 : damp(inp.throttle, c.value("up"), 18, dt);
    inp.brake = over ? 0.7 : held ? 0 : damp(inp.brake, c.value("down"), 18, dt);
    if (over && car.speed < 2) inp.brake = 0;
    inp.handbrake = held || (!over && c.value("act") > 0.4) || (over && car.speed < 2);
    this.boosting = !held && !over && this.nitro > (this.boosting ? 0 : 0.08) && Math.max(c.value("gearUp"), c.value("gearDown")) > 0.3;
    inp.boost = this.boosting;
    if (this.boosting) {
      this.nitro = Math.max(0, this.nitro - dt / TANK);
      this.boosted += dt;
    }
    car.step(dt, inp);
    if (this.phase !== "driving") return;

    this.time += dt;
    this.clock -= dt;
    const said = this.style.events.length, sideways = Math.abs(car.angle) > 0.2 && car.speed > 8 && !car.airborne && !car.offRoad;
    this.style.step(dt, car, this.gap());
    if (sideways && !this.boosting) this.nitro += dt * 0.12 * Math.min(1, Math.abs(car.angle) / 0.45) * (car.speed / 18);
    for (const e of this.style.events.slice(said)) if (e.t === "trick" && e.name !== "Drift") this.nitro += 0.12;
    this.nitro = Math.min(1, this.nitro);
    this.corner(sideways, dt);
    // The gate you are driving to has paid for the road after it
    while (this.gate < this.gates.length && car.s >= this.gates[this.gate - 1].at) {
      this.gave = this.gates[this.gate++].give;
      this.clock += this.gave;
    }
    if (this.time >= this.nextGhost) {
      this.nextGhost += GHOST_EVERY;
      this.ghost.push(+car.x.toFixed(2), +car.y.toFixed(2), +car.z.toFixed(2), +car.yaw.toFixed(3));
    }
    const lost = car.upright < 0.35 && car.speed < 3;
    this.stuck = lost ? this.stuck + dt : 0;
    const offIsland = car.y < -0.4 || road.distAt(car.x, car.z) > 48;
    this.strayed = this.zones.length && car.offRoad ? this.strayed + dt : 0;
    if (c.take("reset") || this.stuck > 1.2 || this.strayed > 2.2 || offIsland) this.recover();
    if (car.s >= road.finish) {
      this.style.bank();
      this.phase = "finished";
    } else if (this.time >= road.level.limit || this.clock <= 0) this.phase = "timeout";
  }

  /** Keeps count of how much of each marked corner is driven sideways, the right way round */
  private corner(sideways: boolean, dt: number): void {
    const z = this.zones[this.zone], { car } = this;
    if (!z || car.s < z.at) return;
    if (car.s <= z.end) {
      z.metres += car.speed * dt;
      if (sideways && car.angle * z.dir > 0) z.slid += car.speed * dt;
      return;
    }
    z.grade = gradeOf(z);
    this.bonus += BONUS[z.grade];
    this.graded = z;
    this.zone++;
  }
  get score(): number {
    return this.style.total + this.bonus;
  }
  get perfect(): number {
    return this.zones.filter((z) => z.grade === 3).length;
  }

  /** Back on the road a little way behind. The clock keeps running: that is the penalty. */
  private recover(): void {
    this.resets++;
    this.stuck = this.strayed = 0;
    this.car.place(this.road, Math.max(this.road.start, this.car.s - 6));
  }

  get marks(): number {
    if (this.phase !== "finished") return 0;
    const l = this.road.level;
    return 1 | (this.time <= l.quick ? 2 : 0) | (this.time <= l.fast ? 4 : 0);
  }
}
