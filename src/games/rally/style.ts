import type { Car } from "./car.ts";

/**
 * Points for driving well enough to show off. Slides, jumps and close shaves join into a chain while each follows the
 * last inside a couple of seconds, and every new link makes the whole chain worth more. Hit something and it's gone.
 */
export type Trick = "Drift" | "Air" | "Close shave" | "Clean landing";
export type StyleEvent = { t: "trick"; name: Trick; points: number; links: number } | { t: "bank"; points: number; links: number } | { t: "drop"; points: number };
const HOLD = 2.4;

export class Style {
  total = 0;
  best = 0;
  /** The chain going on: what its parts add up to, how many there are, seconds until it is counted */
  points = 0;
  links = 0;
  left = 0;
  /** Everything drifted, whether or not the chain it was in survived */
  drifted = 0;
  events: StyleEvent[] = [];
  private slide = 0;
  private air = 0;
  private near = 0;
  private grace = 0;

  /** `gap` is metres of daylight to the nearest solid thing beside the car, or a large number */
  step(dt: number, car: Car, gap: number, on = true): void {
    const { m } = car, side = car.vx * m[0] + car.vz * m[2], ahead = car.vx * m[6] + car.vz * m[8], angle = Math.abs(Math.atan2(side, Math.max(1, ahead)));
    this.grace -= dt;
    if (car.impact > 3 || car.upright < 0.2) {
      if (this.points > 20 && this.grace <= 0) this.events.push({ t: "drop", points: Math.round(this.points * this.links) });
      this.points = this.links = this.left = this.slide = this.air = this.near = 0;
      this.grace = 1;
      return;
    }
    if (!on || this.grace > 0) return;

    if (car.airborne) this.air += dt;
    else {
      if (this.air > 0.38 && car.speed > 8) {
        const straight = angle < 0.16;
        this.add(straight ? "Clean landing" : "Air", Math.round(this.air * (straight ? 90 : 55)));
      }
      this.air = 0;
      if (angle > 0.2 && car.speed > 9 && ahead > 0 && !car.offRoad) this.slide += dt * Math.min(1, angle / 0.45) * (car.speed / 18);
      else if (this.slide > 0) {
        if (this.slide > 0.5) {
          this.drifted += Math.round(this.slide * 40);
          this.add("Drift", Math.round(this.slide * 40));
        }
        this.slide = 0;
      }
    }
    // Counted once you are past it
    if (gap < 1.1 && car.speed > 14) this.near = Math.max(this.near, 1.2 - gap);
    else if (this.near > 0) {
      this.add("Close shave", Math.round(18 + this.near * 22));
      this.near = 0;
    }

    if (this.links && !this.slide && !car.airborne) {
      this.left -= dt;
      if (this.left <= 0) this.bank();
    }
  }

  private add(name: Trick, points: number): void {
    this.links++;
    this.points += points;
    this.left = HOLD;
    this.events.push({ t: "trick", name, points, links: this.links });
  }

  /** What the slide going on now would add, and what the chain would multiply it by */
  get live(): number {
    return this.slide > 0.5 ? Math.round(this.slide * 40) : 0;
  }
  get times(): number {
    return 1 + this.links * 0.5;
  }

  bank(): void {
    if (this.slide > 0.5) this.add("Drift", this.live);
    this.slide = 0;
    if (!this.links) return;
    const got = Math.round(this.points * (1 + (this.links - 1) * 0.5));
    this.total += got;
    this.best = Math.max(this.best, got);
    this.events.push({ t: "bank", points: got, links: this.links });
    this.points = this.links = this.left = 0;
  }
  get worth(): number {
    return Math.round(this.points * (1 + (this.links - 1) * 0.5));
  }
}
