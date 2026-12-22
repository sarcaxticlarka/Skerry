import type { Action } from "../src/engine/input.ts";
import { clamp, wrapAngle } from "../src/engine/math.ts";
import { ROAM_HZ, type RoamEvent, type RoamSim } from "../src/games/roam/sim.ts";

/** Drives, walks, sails and flies by the same controls a player has. `care` 0..1 is how gently */
export class RoamBot {
  readonly v: Partial<Record<Action, number>> = {};
  private readonly taps = new Set<Action>();
  private path: [number, number][] = [];
  private key = "";
  private think = 0;
  private stuck = 0;
  private back = 0;
  private ramp = 0;
  private running = false;
  private turning = 0;
  readonly sim: RoamSim;
  readonly care: number;
  constructor(sim: RoamSim, care = 0.5) {
    this.sim = sim;
    this.care = care;
  }
  value = (a: Action): number => this.v[a] ?? 0;
  take = (a: Action): boolean => this.taps.delete(a);

  private steer(want: number, yaw: number, gain: number): void {
    const e = clamp(wrapAngle(want - yaw) * gain, -1, 1);
    this.v.left = Math.max(0, e);
    this.v.right = Math.max(0, -e);
  }

  tick(dt: number): void {
    if ((this.think -= dt) > 0) return;
    this.think = 1 / 30;
    const { sim, v } = this, goal = sim.target, r = sim.riding, p = { ...sim.at, yaw: r ? sim.poseOf(r).yaw : sim.me.yaw };
    v.up = v.down = v.left = v.right = v.act = 0;
    if (!goal) return;
    const d = Math.hypot(goal.x - p.x, goal.z - p.z), to = Math.atan2(goal.x - p.x, goal.z - p.z), step = sim.task!.errand.steps[sim.task!.step];
    if (!r) {
      let aim = to;
      if (step.do === "herd") {
        // Behind the sheep furthest from the pen, seen from the pen
        const out = sim.sheep.filter((o) => Math.hypot(o.x - goal.x, o.z - goal.z) > 8).sort((a, b) => Math.hypot(b.x - goal.x, b.z - goal.z) - Math.hypot(a.x - goal.x, a.z - goal.z))[0];
        if (!out) return;
        const a = Math.atan2(out.x - goal.x, out.z - goal.z), bx = out.x + Math.sin(a) * 6, bz = out.z + Math.cos(a) * 6;
        if (Math.hypot(bx - p.x, bz - p.z) < 1.5) return;
        aim = Math.atan2(bx - p.x, bz - p.z);
        // Round the flock, not through it
        if (Math.hypot(out.x - p.x, out.z - p.z) < 9 && Math.abs(wrapAngle(Math.atan2(p.x - out.x, p.z - out.z) - a)) > 0.9) aim = Math.atan2(p.x - out.x, p.z - out.z) + 1.35 * Math.sign(wrapAngle(a - Math.atan2(p.x - out.x, p.z - out.z)));
      } else if (sim.nearest === sim.task!.vehicle) this.taps.add("wing");
      sim.look = aim;
      v.up = 1;
      return;
    }
    if (r.glider) {
      const high = p.y - (goal.y ?? 0);
      this.steer(to, p.yaw, 1.6);
      const g = r.glider;
      if (step.do === "land") {
        if (d < 25 && p.y < 9) v.down = g.v > 10 ? 0.5 : 0;
        else if (high / Math.max(1, d) > 0.22) v.up = 1;
      } else if (high / Math.max(12, d) > 0.14) v.up = 1;
      else if (high < -2 && g.v > 12) v.down = 0.6;
      return;
    }
    if (r.boat) {
      this.steer(to, p.yaw, 2.2);
      const off = Math.abs(wrapAngle(to - p.yaw));
      v.up = off > 1 ? 0.35 : off > 0.5 ? 0.7 : 1;
      return;
    }
    const car = r.car!, speed = car.speed;
    if (step.do === "jumps") {
      // To a point well behind the ramp first, then flat out over it; the two on the airstrip face opposite ways
      const q = sim.land.ramps[this.ramp], s = Math.sin(q.yaw), c = Math.cos(q.yaw), along = (p.x - q.x) * s + (p.z - q.z) * c, side = (p.x - q.x) * c - (p.z - q.z) * s;
      const facing = Math.abs(wrapAngle(q.yaw - p.yaw));
      if (!this.running && along < -48 && facing < 0.6 && Math.abs(side) < 8) this.running = true;
      if (this.running) {
        this.steer(q.yaw - clamp(side * 0.09, -0.5, 0.5), p.yaw, 2.4);
        v.up = 1;
        if (along > 26) {
          this.running = false;
          this.ramp ^= 1;
        }
        return;
      }
      const tx = q.x - s * 66, tz = q.z - c * 66, near = Math.hypot(tx - p.x, tz - p.z);
      this.steer(near < 12 ? q.yaw : Math.atan2(tx - p.x, tz - p.z), p.yaw, 2.2);
      const cap = near < 16 || facing < 2 ? 6 : 16;
      v.up = speed < cap ? 0.8 : 0;
      v.down = speed > cap + 1 ? 0.7 : 0;
      return;
    }
    const key = `${goal.x},${goal.z}`;
    if (key !== this.key) {
      this.key = key;
      this.path = sim.land.route(p.x, p.z, goal.x, goal.z);
    }
    let best = 0, bd = Infinity;
    this.path.forEach(([x, z], i) => {
      const e = Math.hypot(x - p.x, z - p.z);
      if (e < bd) [best, bd] = [i, e];
    });
    const ahead = (m: number) => this.path[Math.min(this.path.length - 1, best + Math.max(1, Math.round(m / 3)))], left = (this.path.length - 1 - best) * 3;
    const near = ahead(6 + speed * 0.45), a = Math.atan2(near[0] - p.x, near[1] - p.z);
    let bend = 0;
    for (let m = 6; m < 14 + speed * 1.8; m += 6) {
      const [q0, q1, q2] = [ahead(m - 6), ahead(m), ahead(m + 6)], turn = Math.abs(wrapAngle(Math.atan2(q2[0] - q1[0], q2[1] - q1[1]) - Math.atan2(q1[0] - q0[0], q1[1] - q0[1])));
      if (Math.hypot(q2[0] - q1[0], q2[1] - q1[1]) > 1) bend = Math.max(bend, turn);
    }
    const g = 7.2 - this.care * 3.4, stop = step.do === "go" ? Math.sqrt(2 * g * 0.8 * Math.max(0, left - 4)) : 99, limit0 = Math.min(30 - this.care * 9, Math.sqrt((g * 6) / Math.max(0.03, bend)), stop);
    let limit = limit0;
    if (step.do === "go" && left < 8 && d > 6) limit = Math.max(limit, 3.5);
    this.steer(left < 8 && step.do === "go" ? to : a, car.yaw, 2.2);
    if (this.stuck > 1.2) {
      this.back -= 1 / 30;
      v.down = 1;
      [v.left, v.right] = [v.right, v.left];
      if (this.back < -1.4) this.stuck = this.back = 0;
      return;
    }
    if (Math.abs(wrapAngle(a - car.yaw)) > 1.9 && speed < 4 && left > 8) {
      // Three-point turn
      this.turning = (this.turning + 1) % 90;
      const rear = this.turning > 45;
      v.up = rear ? 0 : 0.6;
      v.down = rear ? 0.8 : 0;
      if (rear) [v.left, v.right] = [v.right, v.left];
      return;
    }
    this.stuck = speed < 1 && limit > 3 ? this.stuck + 1 / 30 : 0;
    v.up = speed < limit - 1 ? 1 - this.care * 0.3 : speed < limit ? 0.3 : 0;
    v.down = speed > limit + 1.5 ? clamp((speed - limit) * 0.12, 0.2, 1 - this.care * 0.5) : 0;
    if (step.do === "go" && d < 6.5) {
      v.up = 0;
      v.down = speed > 0.6 ? 0.6 : 0;
    }
  }
}

/** Runs one job to its end; gives back what happened */
export function run(sim: RoamSim, bot: RoamBot, seconds: number): { end: Extract<RoamEvent, { t: "end" }> | null; events: RoamEvent[] } {
  const events: RoamEvent[] = [];
  for (let i = 0; i < seconds * ROAM_HZ; i++) {
    bot.tick(1 / ROAM_HZ);
    sim.step(1 / ROAM_HZ, bot);
    if (!sim.events.length) continue;
    events.push(...sim.events);
    sim.events.length = 0;
    const end = events.find((e) => e.t === "end");
    if (end) return { end: end as Extract<RoamEvent, { t: "end" }>, events };
  }
  return { end: null, events };
}
