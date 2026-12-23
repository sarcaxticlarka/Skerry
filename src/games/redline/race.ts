import type { Controls } from "../../engine/input.ts";
import { clamp, clamp01, lerp, rng, wrapAngle } from "../../engine/math.ts";
import { Track } from "../gp/track.ts";
import { Car, CAR_HZ, newInput, SNAP, type CarInput, type Road } from "./car.ts";
import { CARS, HELPS, matched, PAINTS, rating, STANDARD, type CarSpec, type Finish, type Help, type Tune } from "./cars.ts";
import { Driver, plan, type Seen } from "./driver.ts";
import { RIVALS, type RoadEvent } from "./events.ts";

export interface Seat { spec: CarSpec; tune: Tune; help: Help; paint: number; finish: Finish; name: string }
export interface Entry {
  id: number;
  name: string;
  paint: number;
  finishing: Finish;
  car: Car;
  driver: Driver | null;
  input: CarInput;
  seen: Seen;
  /** Metres from the start line to the finish, driven so far */
  place: number;
  finish: number | null;
  stuck: number;
  /** Just put back on the road: nothing can touch it */
  ghost: number;
}
export type RaceEvent =
  | { t: "beep"; n: number }
  | { t: "go" }
  | { t: "lap"; time: number; left: number; best: boolean }
  | { t: "skill"; name: string; points: number; chain: number }
  | { t: "bank"; points: number }
  | { t: "lost"; points: number }
  | { t: "pass"; place: number }
  | { t: "finish"; place: number }
  | { t: "rain" };

/** Pictures of the race a second, and how many are kept */
const SNAPS = 30, KEEP = 12 * SNAPS;
/** What a snapshot holds besides the cars: the clock, the player's skill chain and so on */
const HEAD = 10;

/** One race: the grid, the clock, the weather, who touches whom, and winding it all back */
export class Race {
  readonly event: RoadEvent;
  readonly track: Track;
  readonly road: Road;
  readonly entries: Entry[] = [];
  readonly me: Entry;
  readonly length: number;
  readonly events: RaceEvent[] = [];
  /** The fastest each metre can be driven in the player's car: what the line on the road is coloured by */
  guide: Float64Array;
  phase: "grid" | "racing" | "done" = "grid";
  countdown = 3.4;
  time = 0;
  lap = 0;
  lapFrom = 0;
  bestLap = Infinity;
  /** Skills: what the chain is worth so far, its links, and what is safely banked */
  chain = 0;
  links = 0;
  banked = 0;
  drifted = 0;
  rewinds = 0;
  hits = 0;
  rails = 0;
  topSpeed = 0;
  /** True while time runs backwards */
  winding = false;
  private chainFor = 0;
  private sliding = 0;
  private drafting = 0;
  private flat = 0;
  private sinceHit = 9;
  private guideWet: number;
  private readonly alone: boolean;
  private tick = 0;
  private readonly order: Entry[];
  readonly seen: Seen[];
  private readonly snaps: Float64Array;
  private readonly row: number;
  private snapped = 0;
  private cursor = 0;

  constructor(event: RoadEvent, seat: Seat, o: { alone?: boolean; skill?: number; edge?: number } = {}) {
    this.event = event;
    this.alone = !!o.alone;
    this.track = new Track(event.circuit);
    this.road = { wet: event.wet[0] };
    this.length = Math.round(event.laps * this.track.length);
    const mine = rating(seat.spec, seat.tune), tune = mine > event.cap ? matched(seat.spec, event.cap, seat.tune) : seat.tune, held = Math.min(mine, event.cap);
    this.held = mine > event.cap ? { is: mine, to: event.cap } : null;
    // Rivals bring what the event is for, but never something a new player has no answer to
    const field = o.edge !== undefined ? held + o.edge : held + Math.max(0, event.cap - held) * 0.3, r = rng(event.circuit.seed * 31 + 7), n = this.alone ? 0 : event.rivals;
    const pool = CARS.filter((c) => Math.abs(rating(c) - field) < 190), names = RIVALS.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    for (let i = 0; i < n; i++) {
      const spec = pool.length ? pool[(i + Math.floor(r() * 2)) % pool.length] : CARS[CARS.length - 1], at = i / Math.max(1, n - 1);
      const car = new Car(this.track, spec, this.road, matched(spec, field + (n > 1 ? lerp(18, -22, at) : 0)), { steer: 0, traction: 1, abs: 1, gears: true });
      // The quick ones start at the front, so places come one at a time
      const skill = event.skill + (o.skill ?? 0) + (n > 1 ? lerp(10, -12, at) : 0) + (r() - 0.5) * 4;
      const coat = PAINTS[(i * 5 + Math.floor(r() * 3) + 1) % PAINTS.length];
      this.join(names[i], coat.color, coat.finish, car, new Driver(car, skill, event.circuit.seed * 13 + i));
    }
    this.me = this.join(seat.name, seat.paint, seat.finish, new Car(this.track, seat.spec, this.road, tune, seat.help), null);
    this.entries.forEach((e, i) => {
      e.car.put(-6 - i * 8, (i % 2 ? -1 : 1) * event.circuit.half * 0.42);
      e.seen.dist = -6 - i * 8;
    });
    this.order = [...this.entries];
    this.seen = this.entries.map((e) => e.seen);
    this.row = HEAD + this.entries.length * (SNAP + 3);
    this.snaps = new Float64Array(this.row * KEEP);
    this.guideWet = this.road.wet;
    this.guide = plan(this.me.car, this.road.wet, 0.9).v;
    this.rank();
  }

  private join(name: string, paint: number, finishing: Finish, car: Car, driver: Driver | null): Entry {
    const e: Entry = { id: this.entries.length, name, paint, finishing, car, driver, input: driver?.input ?? newInput(), seen: { car, dist: 0, hazard: false }, place: 1, finish: null, stuck: 0, ghost: 0 };
    this.entries.push(e);
    return e;
  }

  get standings(): readonly Entry[] {
    return this.order;
  }
  get progress(): number {
    return clamp01(this.me.seen.dist / this.length);
  }
  get laps(): number {
    return Math.max(1, Math.floor(this.event.laps));
  }
  /** A rating held back to what the event lets in, and what the player's car comes to */
  readonly held: { is: number; to: number } | null;
  /** How many seconds back there is to go */
  get past(): number {
    return Math.min(this.snapped, KEEP - 1) / SNAPS;
  }

  read(c: Controls): void {
    const i = this.me.input;
    i.throttle = c.value("up");
    i.brake = c.value("down");
    i.steer = c.value("left") - c.value("right");
    i.handbrake = c.value("act") > 0.4;
    // Looked at once a frame, and kept until a step has used it
    if (c.take("gearUp")) i.up = true;
    if (c.take("gearDown")) i.down = true;
  }

  step(dt: number): void {
    this.tick++;
    if (this.phase === "grid") {
      const was = Math.ceil(this.countdown);
      this.countdown -= dt;
      if (Math.ceil(this.countdown) !== was && this.countdown > 0 && was <= 4) this.events.push({ t: "beep", n: was - 1 });
      if (this.countdown <= 0) {
        this.phase = "racing";
        this.events.push({ t: "go" });
      }
      for (const e of this.entries) {
        // Held on the clutch: the revs answer, the car doesn't move
        const { car } = e, gas = e.driver ? 0.55 + 0.3 * Math.sin(this.countdown * 5 + e.id) : e.input.throttle;
        car.rpm += (car.spec.idle + gas * (car.spec.redline * 0.72 - car.spec.idle) - car.rpm) * Math.min(1, dt * 7);
        car.throttle = gas;
      }
      return;
    }
    this.time += dt;
    this.weather(dt);
    const slow = this.tick % 4 === 0;
    if (slow) this.wakes();
    for (const e of this.entries) {
      const { car, driver } = e;
      if (driver && (this.tick + e.id) % 4 === 0) {
        if (this.time < driver.react) driver.input.throttle = 0;
        else driver.think(dt * 4, this.seen, e.seen);
      }
      if (e.finish !== null) this.coolDown(e.input, car);
      car.step(dt, e.input);
      e.input.up = e.input.down = false;
      e.ghost = Math.max(0, e.ghost - dt);
      this.follow(e, dt);
    }
    this.contact();
    if (slow) this.rank();
    if (this.phase === "racing" && this.me.finish === null) this.skills(dt);
    if (this.tick % (CAR_HZ / SNAPS) === 0 && this.me.finish === null) this.snap();
  }

  private coolDown(i: CarInput, car: Car): void {
    i.throttle = car.speed < 18 ? 0.3 : 0;
    i.brake = car.speed > 28 ? 0.35 : 0;
    i.steer = 0;
    i.handbrake = false;
    // Nobody is at the wheel any more, so it follows the road by itself
    const p = car.track.place(car.s + 8 + car.speed * 0.5, clamp(car.lat, -2.5, 2.5));
    i.angle = clamp(wrapAngle(Math.atan2(p.x - car.x, p.z - car.z) - car.yaw) * 0.6, -0.3, 0.3);
  }

  private weather(dt: number): void {
    const [from, to] = this.event.wet, was = this.road.wet;
    // The front comes through in the middle of the race, not evenly over all of it
    const f = clamp01((this.progress - 0.18) / 0.42), at = lerp(from, to, f * f * (3 - 2 * f));
    // Winding back takes the rain back with it
    this.road.wet += clamp(at - was, -dt * 0.09, dt * 0.09);
    if (was < 0.12 && this.road.wet >= 0.12 && to > from) this.events.push({ t: "rain" });
    if (Math.abs(this.road.wet - this.guideWet) > 0.08) {
      this.guideWet = this.road.wet;
      this.guide = plan(this.me.car, this.road.wet, 0.9).v;
    }
  }

  private follow(e: Entry, dt: number): void {
    const L = this.track.length, { car } = e;
    let d = car.s - (((e.seen.dist % L) + L) % L);
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    e.seen.dist += d;
    if (e.finish === null && e.seen.dist >= this.length) {
      e.finish = this.time - (e.seen.dist - this.length) / Math.max(5, car.speed);
      if (e === this.me) {
        this.bank();
        this.rank();
        this.lapDone(e.finish);
        this.phase = "done";
        this.close();
        this.events.push({ t: "finish", place: e.place });
      }
    } else if (e === this.me && this.event.laps >= 2 && Math.floor(e.seen.dist / L) > this.lap) this.lapDone(this.time);
    e.stuck = car.speed < 2.5 && e.finish === null && this.time > 4 && (e.driver || e.input.throttle > 0.5) ? e.stuck + dt : 0;
    e.seen.hazard = e.stuck > 0.8;
    if (!e.driver && e.stuck > 3.5) this.recover(e);
    if (e.driver) {
      const facing = Math.cos(car.yaw - this.track.yaw[this.track.i(Math.round(car.s / this.track.ds))]);
      if (e.stuck > 3 || (facing < -0.2 && e.stuck > 1)) this.recover(e);
    }
  }
  private lapDone(at: number): void {
    const t = at - this.lapFrom, best = t < this.bestLap;
    this.bestLap = Math.min(this.bestLap, t);
    this.lapFrom = at;
    this.lap++;
    if (this.lap < this.laps && this.phase === "racing") this.events.push({ t: "lap", time: t, left: this.laps - this.lap, best: best && this.lap > 1 });
  }
  /** The rest are timed from where they are: nobody has to wait for the back of the field */
  private close(): void {
    for (const e of this.entries) if (e.finish === null) e.finish = this.time + (this.length - e.seen.dist) / Math.max(12, (this.length / this.time) * 0.98);
  }

  recover(e: Entry): void {
    e.car.put(e.car.s, this.track.at(this.track.line, e.car.s), 10);
    e.stuck = 0;
    e.ghost = 2.5;
  }

  // ── Skills: driving that looks good, in a chain that a hit breaks ──

  private skill(name: string, points: number): void {
    this.links = Math.min(12, this.links + 1);
    this.chain += points;
    this.chainFor = 3;
    this.events.push({ t: "skill", name, points: Math.round(points), chain: this.links });
  }
  get times(): number {
    return 1 + Math.max(0, this.links - 1) * 0.25;
  }
  private bank(): void {
    if (!this.links) return;
    const all = Math.round(this.chain * this.times);
    this.banked += all;
    this.events.push({ t: "bank", points: all });
    this.links = this.chain = 0;
  }
  private skills(dt: number): void {
    const { car } = this.me, half = this.track.spec.half;
    this.topSpeed = Math.max(this.topSpeed, car.speed);
    this.sinceHit += dt;
    if (car.impact > 3 && this.sinceHit > 0.8) {
      this.sinceHit = 0;
      if (car.scrape) this.rails++;
      if (this.links) this.events.push({ t: "lost", points: Math.round(this.chain * this.times) });
      this.links = this.chain = this.sliding = 0;
    }
    // A slide: at speed, on the road, pointing somewhere else
    const wide = Math.abs(car.angle);
    if (wide > 0.17 && car.speed > 9 && car.off < 2) this.sliding += wide * car.speed * dt * 3.4;
    else if (this.sliding) {
      this.drifted += this.sliding > 18 ? this.sliding : 0;
      if (this.sliding > 18) this.skill(this.sliding > 170 ? "Great drift" : this.sliding > 80 ? "Long drift" : "Drift", this.sliding);
      this.sliding = 0;
    }
    if (this.sliding) this.chainFor = Math.max(this.chainFor, 1.2);
    this.drafting = car.tow < 0.88 && car.speed > 25 ? this.drafting + dt : 0;
    if (this.drafting > 1.6) (this.drafting = -2), this.skill("Slipstream", 40);
    // Flat out: as fast as the line allows, for a good while
    this.flat = car.throttle > 0.95 && car.speed > 42 && Math.abs(car.lat) < half ? this.flat + dt : 0;
    if (this.flat > 4) (this.flat = 0), this.skill("Flat out", 50);
    if (this.links && (this.chainFor -= dt) <= 0) this.bank();
  }
  /** For the screen: the slide still going on */
  get live(): number {
    return this.sliding > 18 ? this.sliding : 0;
  }

  // ── Others ──

  private wakes(): void {
    for (const e of this.entries) {
      let tow = 0;
      for (const o of this.entries) {
        const d = o.seen.dist - e.seen.dist;
        if (o === e || o.car.speed < 18 || d < 4 || d > 45) continue;
        tow = Math.max(tow, Math.exp(-Math.max(0, d - 6) / 20) * clamp01(1.6 - Math.abs(o.car.lat - e.car.lat) / (1.2 + d * 0.03)));
      }
      e.car.tow = 1 - 0.3 * tow;
      // Whoever is far behind tries a little harder, whoever is far ahead takes a little more care
      if (e.driver) e.driver.push = 1 + clamp((this.me.seen.dist - e.seen.dist) / 260, -1, 1) * 0.028;
    }
  }

  /** Cars are three discs long; blows are shared by weight */
  private contact(): void {
    const n = this.entries.length;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const a = this.entries[i], b = this.entries[j], A = a.car, B = b.car, gx = B.x - A.x, gz = B.z - A.z;
      if (gx * gx + gz * gz > 30 || a.ghost > 0 || b.ghost > 0) continue;
      const as = Math.sin(A.yaw), ac = Math.cos(A.yaw), bs = Math.sin(B.yaw), bc = Math.cos(B.yaw), ra = A.spec.width / 2, rb = B.spec.width / 2, la = A.spec.length / 2 - ra, lb = B.spec.length / 2 - rb;
      let deep = 0, nx = 0, nz = 0, za = 0, zb = 0;
      for (let p = -1; p < 2; p++) for (let q = -1; q < 2; q++) {
        const dx = gx + bs * q * lb - as * p * la, dz = gz + bc * q * lb - ac * p * la, d = Math.hypot(dx, dz) || 1e-6, o = ra + rb - d;
        if (o > deep) (deep = o), (nx = dx / d), (nz = dz / d), (za = p * la), (zb = q * lb);
      }
      if (deep <= 0) continue;
      A.x -= nx * deep * 0.5; A.z -= nz * deep * 0.5;
      B.x += nx * deep * 0.5; B.z += nz * deep * 0.5;
      const rax = as * za + nx * ra, raz = ac * za + nz * ra, rbx = bs * zb - nx * rb, rbz = bc * zb - nz * rb;
      const avx = A.vx + A.spinRate * raz, avz = A.vz - A.spinRate * rax, bvx = B.vx + B.spinRate * rbz, bvz = B.vz - B.spinRate * rbx;
      const was = this.me.car.impact;
      A.hit(-nx, -nz, rax, raz, bvx, bvz, 0.12, 0.12, B.mass / (A.mass + B.mass));
      B.hit(nx, nz, rbx, rbz, avx, avz, 0.12, 0.12, A.mass / (A.mass + B.mass));
      // Being run into from behind is nobody's fault but theirs
      if ((a === this.me || b === this.me) && this.me.car.impact > Math.max(2.5, was) && this.sinceHit > 0.8 && (a === this.me ? b : a).seen.dist > this.me.seen.dist - 2.5) this.hits++;
    }
  }

  private rank(): void {
    const score = (e: Entry) => (e.finish !== null ? 1e7 - e.finish : e.seen.dist), was = this.me.place;
    this.order.sort((a, b) => score(b) - score(a));
    this.order.forEach((e, i) => (e.place = i + 1));
    if (this.phase === "racing" && this.me.place < was && this.time > 3) {
      const past = this.order[this.me.place];
      // Close by, and quicker
      const near = Math.abs(past.car.lat - this.me.car.lat) < 2.9 && Math.abs(past.seen.dist - this.me.seen.dist) < 7;
      this.events.push({ t: "pass", place: this.me.place });
      this.skill(near ? "Close pass" : "Pass", near ? 60 : 35);
    }
  }

  // ── Winding back ──

  private snap(): void {
    const o = (this.snapped % KEEP) * this.row, m = this.snaps;
    m.set([this.time, this.road.wet, this.lap, this.lapFrom, this.bestLap, this.banked, this.chain, this.links, this.drifted, this.chainFor], o);
    this.entries.forEach((e, i) => {
      const at = o + HEAD + i * (SNAP + 3);
      e.car.save(m, at);
      m[at + SNAP] = e.seen.dist;
      m[at + SNAP + 1] = e.finish ?? -1;
      m[at + SNAP + 2] = e.ghost;
    });
    this.snapped++;
  }
  /** Called every frame while the button is down, and once with false when it comes up */
  wind(on: boolean, dt: number): void {
    if (!on || this.phase !== "racing" || (!this.winding && this.snapped < 8)) {
      if (this.winding) this.snapped = Math.floor(this.cursor) + 1;
      this.winding = false;
      return;
    }
    if (!this.winding) {
      this.winding = true;
      this.rewinds++;
      this.cursor = this.snapped - 1;
    }
    this.cursor = Math.max(0, this.snapped - KEEP + 1, this.cursor - dt * SNAPS * 1.7);
    const o = (Math.floor(this.cursor) % KEEP) * this.row, m = this.snaps;
    [this.time, this.road.wet, this.lap, this.lapFrom, this.bestLap, this.banked, this.chain, this.links, this.drifted, this.chainFor] = m.subarray(o, o + HEAD);
    this.entries.forEach((e, i) => {
      const at = o + HEAD + i * (SNAP + 3);
      e.car.load_(m, at);
      e.seen.dist = m[at + SNAP];
      e.finish = m[at + SNAP + 1] < 0 ? null : m[at + SNAP + 1];
      e.ghost = m[at + SNAP + 2];
    });
    this.sliding = this.drafting = this.flat = 0;
    this.rank();
  }

  get marks(): number {
    const { place } = this.me;
    if (this.me.finish === null || place > this.event.pass) return 0;
    return 1 | (place === 1 ? 2 : 0) | (place === 1 && !this.rewinds && !this.hits && !this.rails ? 4 : 0);
  }
}

/** For trying a car on its own */
export const plainSeat = (spec: CarSpec = CARS[0], tune: Tune = STANDARD): Seat => ({ spec, tune, help: HELPS[0].help, paint: PAINTS[0].color, finish: PAINTS[0].finish, name: "You" });
