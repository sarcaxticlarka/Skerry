import { clamp, damp, wrapAngle } from "../../engine/math.ts";
import type { Bike, BikeInput } from "./bike.ts";

/**
 * Rides by the same controls a player has. The club's other riders are this, and so are the tests that prove every
 * trail can be ridden. `skill` 0..1 is how late it brakes, how well it spends its legs and how hard it tries.
 */
export class Rider {
  readonly inp: BikeInput = { pedal: 0, brake: 0, steer: 0, sprint: false, hop: false };
  private saving = false;
  readonly bike: Bike;
  readonly skill: number;
  readonly lane: number;
  constructor(bike: Bike, skill: number, lane = 0) {
    this.bike = bike;
    this.skill = skill;
    this.lane = lane;
  }

  think(dt: number, others: readonly Bike[] = []): BikeInput {
    const { bike: b, inp, skill } = this, { trail } = b, half = trail.level.width / 2;
    // The line: its own lane, moved aside for a stone, and round anyone slower
    let off = this.lane * half * 0.5;
    const near = trail.stones.find((r) => r.s > b.s - 0.5 && r.s < b.s + 6 + b.v * 1.1);
    if (near) off = near.off > 0 ? near.off - near.r - 0.95 : near.off + near.r + 0.95;
    else for (const o of others) {
      if (o === b || o.s < b.s + 0.2 || o.s > b.s + 5 || (o.v > b.v + 0.3 && o.s > b.s + 2)) continue;
      // Past on whichever side leaves more room
      const q = trail.at(o.s), side = (o.x - q.x) * Math.cos(q.yaw) - (o.z - q.z) * Math.sin(q.yaw);
      if (Math.abs(side - off) < 0.9) off = side > 0 ? side - 1.1 : side + 1.1;
    }
    off = clamp(off, -half + 0.35, half - 0.35);
    const look = 2.6 + b.v * 0.42, p = trail.beside(b.s + look, off), turn = wrapAngle(Math.atan2(p.x - b.x, p.z - b.z) - b.yaw);
    inp.steer = damp(inp.steer, clamp(turn * 3.4, -1, 1), 16, dt);

    // Fast enough for every bend in sight, given the brakes
    let limit = 26;
    const grip = 9.8 * trail.surfaceAt(b.x, b.z, b.s).grip, hold = grip * (0.5 + skill * 0.24), slow = grip * (0.36 + skill * 0.22);
    for (let m = 0; m < 8 + b.v * 3; m += 3) {
      const g = trail.gradeAt(b.s + m), can = Math.sqrt(hold / Math.max(0.004, Math.abs(trail.curveAt(b.s + m))));
      limit = Math.min(limit, Math.sqrt(can * can + 2 * Math.max(1, slow + g * 9.8) * m));
    }
    if (near) limit = Math.min(limit, 8 + skill * 5);
    inp.brake = b.v > limit + 0.4 ? clamp((b.v - limit) * 0.4, 0.15, 1) : 0;
    const log = trail.logs.find((l) => l > b.s - 0.2), gap = log === undefined ? 99 : log - b.s - 0.6;
    inp.hop = gap > 0 && gap < Math.max(0.7, b.v * 0.24) && !b.airborne;

    // Legs: spend them where it is steep, and never quite empty
    const steep = trail.gradeAt(b.s + 4), left = trail.finish - b.s;
    if (b.legs < 0.2) this.saving = true;
    else if (b.legs > 0.45 + (1 - skill) * 0.4) this.saving = false;
    inp.sprint = !this.saving && !inp.brake && b.v < limit - 1 && b.legs > 0.12 && (steep > 0.05 || left < 160 || b.legs > 0.8) && skill > 0.3;
    inp.pedal = inp.brake || b.v > limit - 0.5 ? 0 : 0.62 + skill * 0.38;
    return inp;
  }
}
