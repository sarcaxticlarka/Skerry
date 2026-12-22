import type { Controls } from "../../engine/input.ts";
import { clamp, clamp01, rng, wrapAngle } from "../../engine/math.ts";
import { ALL_AIDS, Car, CAR_HZ, CLASSES, newInput, STOCK, type Aids, type CarInput, type Conditions, type Tune, type TyreId } from "./car.ts";
import { baseGrip, Driver, planSpeeds, type Seen } from "./driver.ts";
import { pitDrive, pitLane, tyreToFit, wantsStop, type PitLane, type PitStop } from "./pits.ts";
import { capAids, THEMES, tyreFor, type RaceSetup, type Style } from "./setup.ts";
import { Track } from "./track.ts";

/** Paint is a number per colour and a pattern: small enough to save, buy and send to a room */
export interface Livery {
  body: number;
  trim: number;
  pattern: string;
}
export interface Seat {
  name: string;
  livery: Livery;
  tyre: TyreId;
  tune: Tune;
  aids: Aids;
}

export interface Entry {
  readonly id: number;
  readonly name: string;
  readonly livery: Livery;
  readonly car: Car;
  /** Who moves it: this computer's player, this computer, or another computer */
  kind: "you" | "rival" | "remote";
  /** Somebody is driving it, here or elsewhere */
  readonly person: boolean;
  /** Which local player, 0 or 1; -1 for the rest */
  readonly seat: number;
  driver: Driver | null;
  input: CarInput;
  readonly seen: Seen;
  /** Laps completed; -1 until the start line is crossed */
  lap: number;
  lapFrom: number;
  laps: number[];
  best: number;
  /** Seconds, with penalties, once over the line */
  finish: number | null;
  penalty: number;
  warnings: number;
  /** Knocked out or given up */
  out: boolean;
  place: number;
  grid: number;
  /** Counts of what the driver did, for the result and its points */
  hits: number;
  sinceHit: number;
  recoveries: number;
  /** While above 0 the car can't be touched: it has just been put back on the road */
  ghost: number;
  stuck: number;
  wrongWay: number;
  outFor: number;
  outSpeed: number;
  cut: number;
  /** The tyre asked for at the next stop; null to stay out */
  box: TyreId | null;
  pit: PitStop | null;
  stops: number;
}

export type RaceEvent =
  | { type: "light"; n: number } | { type: "go" }
  | { type: "lap"; entry: Entry; time: number; best: boolean }
  | { type: "warning"; entry: Entry; left: number } | { type: "penalty"; entry: Entry; seconds: number }
  | { type: "knockout"; entry: Entry } | { type: "finish"; entry: Entry } | { type: "recover"; entry: Entry } | { type: "pit"; entry: Entry; stage: "in" | "stop" | "out"; seconds: number };

export const RIVALS: { name: string; livery: Livery }[] = [
  { name: "Maren Voe", livery: { body: 0x23579b, trim: 0xf6f8f5, pattern: "band" } },
  { name: "Olav Sund", livery: { body: 0xf6f8f5, trim: 0xd8402f, pattern: "halves" } },
  { name: "Ines Corte", livery: { body: 0x2f7d5b, trim: 0xf2b92c, pattern: "band" } },
  { name: "Tam Laird", livery: { body: 0xe57c23, trim: 0x14262b, pattern: "stripe" } },
  { name: "Sigrun Dal", livery: { body: 0x14262b, trim: 0xf2b92c, pattern: "check" } },
  { name: "Beni Okoro", livery: { body: 0x7b3f8c, trim: 0xf6f8f5, pattern: "stripe" } },
  { name: "Jo Tanaka", livery: { body: 0x58b0c4, trim: 0x23579b, pattern: "halves" } },
  { name: "Rasa Lind", livery: { body: 0x9a9f98, trim: 0xd8402f, pattern: "cross" } },
];

const CIRCLES = [-1.75, 0, 1.85], ROUND = 0.96;
export const LIGHTS = 5;

/** One race, from the lights to the flag. No drawing, no clock of its own: call step(1 / CAR_HZ) */
export class Race {
  readonly setup: RaceSetup;
  readonly track: Track;
  readonly cond: Conditions;
  readonly lane: PitLane | null;
  readonly entries: Entry[] = [];
  readonly events: RaceEvent[] = [];
  readonly coach: Coach;
  phase: "lights" | "racing" | "done" = "lights";
  /** Seconds since the lights went out; negative before */
  time: number;
  /** Lights lit so far */
  lit = 0;
  /** Set by a room: the race goes on until everybody in it is home */
  everyone = false;
  private readonly order: Entry[] = [];
  private readonly hold: number;
  private readonly skills: number[];
  private tick = 0;
  private koLap = 2; // The first lap is free, or starting last would be losing
  private over = 0;
  private fastestLap = Infinity;

  constructor(setup: RaceSetup, seats: Seat[], remotes: Seat[] = [], you = 0, elsewhere = false) {
    // One lap to settle, then one car fewer every lap
    if (setup.kind === "knockout") setup = { ...setup, laps: Math.max(2, setup.rivals + seats.length + remotes.length) };
    this.setup = setup;
    const track = (this.track = new Track(setup.circuit)), km = (track.length * setup.laps) / 1000, cls = CLASSES[setup.cls];
    this.lane = pitLane(track, setup);
    // A race's length decides how fast rubber goes, so five laps can ask the questions fifty would
    const use = { skiff: 0.0095, cutter: 0.016, clipper: 0.024 }[setup.cls];
    this.cond = { road: setup.road, wet: setup.wet, air: THEMES[setup.theme].air, heat: setup.rules.heat ? 1 : 0, wear: setup.rules.wear / (use * km), damage: setup.rules.damage ? 1 : 0 };
    const r = rng(setup.seed * 419 + 3);
    this.hold = LIGHTS * 0.75 + 0.4 + r() * 1.1;
    this.time = -this.hold - 0.8;
    const best = setup.rivals, names = RIVALS.map((v, i) => ({ v, k: r() + i * 0.001 })).sort((a, b) => a.k - b.k).map((o) => o.v);
    const rivals = Array.from({ length: best }, (_, i) => {
      const skill = clamp(setup.skill - (best > 1 ? (i / (best - 1)) * setup.spread : 0) + (r() - 0.5) * 2, 1, 100);
      const tyre = tyreFor(setup) === "wet" ? "wet" : setup.rules.wear > 0 ? (["medium", "soft", "hard"] as const)[Math.floor(r() * 3)] : "medium";
      return { car: new Car(track, cls, this.cond, tyre, STOCK, ALL_AIDS), skill, who: names[i % names.length] };
    });
    this.skills = rivals.map((o) => o.skill);
    // Quickest rivals first, people from the back of the grid: something to race for from the first corner
    const add = (kind: Entry["kind"], seat: number, name: string, livery: Livery, car: Car, driver: Driver | null) => {
      const id = this.entries.length, grid = id;
      const e: Entry = {
        id, name, livery, car, kind, person: kind === "you" || !rivals.some((o) => o.car === car), seat, driver, input: driver?.input ?? newInput(), seen: { car, dist: 0, hazard: false },
        lap: -1, lapFrom: 0, laps: [], best: Infinity, finish: null, penalty: 0, warnings: 0, out: false, place: id + 1, grid: grid + 1,
        hits: 0, sinceHit: 9, recoveries: 0, ghost: 0, stuck: 0, wrongWay: 0, outFor: 0, outSpeed: 0, cut: 0, box: null, pit: null, stops: 0,
      };
      this.placeOnGrid(e, grid);
      this.entries.push(e);
      this.order.push(e);
    };
    // In a room one computer drives the rivals and the others watch them
    rivals.forEach((o, i) => add(elsewhere ? "remote" : "rival", -1, o.who.name, o.who.livery, o.car, elsewhere ? null : new Driver(o.car, o.skill, setup.seed * 13 + i)));
    const people = seats.map((s, i) => ({ s, kind: "you" as const, seat: i }));
    const all: { s: Seat; kind: "you" | "remote"; seat: number }[] = [...remotes.slice(0, you).map((s) => ({ s, kind: "remote" as const, seat: -1 })), ...people, ...remotes.slice(you).map((s) => ({ s, kind: "remote" as const, seat: -1 }))];
    for (const p of all) add(p.kind, p.seat, p.s.name, p.s.livery, new Car(track, cls, this.cond, p.s.tyre, p.s.tune, capAids(p.s.aids, setup.rules.aids)), null);
    this.coach = new Coach(track, this, seats.length ? this.you(0)! : null);
  }

  private placeOnGrid(e: Entry, slot: number): void {
    const s = -7 - slot * 8.5, lat = (slot % 2 ? -1 : 1) * this.track.spec.half * 0.42;
    e.car.put(s, lat, 0);
    e.seen.dist = s;
  }

  /** Whoever drove the rivals has gone: from here on this computer does, from where each car is */
  adopt(): void {
    for (const e of this.entries) {
      if (e.kind !== "remote" || e.person || e.finish !== null || e.out) continue;
      const { car } = e, { x, z, yaw, vx, vz, lat } = car, dist = e.seen.dist;
      car.put(car.s, lat, Math.hypot(vx, vz));
      Object.assign(car, { x, z, yaw, vx, vz });
      e.kind = "rival";
      e.driver = new Driver(car, this.skills[e.id], this.setup.seed * 13 + e.id);
      e.input = e.driver.input;
      e.seen.dist = dist;
      // It may have crossed the line in the moment nobody was watching
      if (this.setup.kind !== "knockout" && e.lap >= this.setup.laps) e.finish = this.time;
    }
  }

  you(seat: number): Entry | undefined {
    return this.entries.find((e) => e.seat === seat);
  }
  /** Entries in race order */
  get standings(): readonly Entry[] {
    return this.order;
  }
  get fastest(): number {
    return this.fastestLap;
  }

  step(dt: number): void {
    this.tick++;
    this.time += dt;
    if (this.phase === "lights") {
      const lit = clamp(Math.floor((this.time + this.hold) / 0.75) + 1, 0, LIGHTS);
      if (lit > this.lit) this.events.push({ type: "light", n: (this.lit = lit) });
      if (this.time >= 0) {
        this.phase = "racing";
        this.events.push({ type: "go" });
      }
    }
    const slow = this.tick % 4 === 0;
    if (slow) this.wakes();
    for (const e of this.entries) {
      const { car } = e;
      if (e.kind === "remote") {
        car.mirror(dt);
        this.follow(e, dt);
        continue;
      }
      if (this.phase === "lights") {
        // Held on the clutch: the revs answer, the car doesn't move
        car.throttle = e.input.throttle;
        car.revs += (0.22 + e.input.throttle * 0.55 - car.revs) * Math.min(1, dt * 9);
        continue;
      }
      if (e.driver && (this.tick + e.id) % 4 === 0) {
        if (this.time < e.driver.react) e.driver.input.throttle = 0;
        else e.driver.think(dt * 4, this.seen, e.seen, Math.max(0, e.lap), this.setup.laps - e.lap);
        if (e.finish !== null || e.out) this.coolDown(e.driver.input, car);
      }
      if (this.lane) this.pits(e, dt);
      const inp = e.input;
      if (!e.driver && (e.finish !== null || e.out)) this.coolDown(inp, car);
      car.step(dt, inp);
      inp.up = inp.down = inp.flap = false;
      // One bump is often several touches in a row
      if (car.knock > 4 && e.sinceHit > 0.7) e.hits++;
      e.sinceHit = car.knock > 0 ? 0 : e.sinceHit + dt;
      car.knock = 0;
      e.ghost = Math.max(0, e.ghost - dt);
      this.follow(e, dt);
      this.steward(e, dt);
    }
    this.contact();
    if (slow) this.rank();
    if (this.phase === "racing") this.coach.watch(dt);
  }

  private pits(e: Entry, dt: number): void {
    const { track, setup } = this, was = e.pit?.stage;
    if (e.driver && !e.box && !e.pit && e.lap >= 0 && (this.tick + e.id) % 48 === 0) {
      const to = track.length - e.car.s;
      if (to < 420 && to > 235 && wantsStop(e, setup)) e.box = tyreToFit(setup, setup.laps - e.lap - 1);
    }
    e.car.paved = pitDrive(e, this.lane!, track, setup.laps, dt);
    const now = e.pit?.stage;
    if (now !== was) this.events.push({ type: "pit", entry: e, stage: now ?? "out", seconds: e.pit?.needs ?? 0 });
  }

  /** Stable list for the drivers */
  private get seen(): readonly Seen[] {
    if (this.seenList.length !== this.entries.length) this.seenList = this.entries.map((e) => e.seen);
    return this.seenList;
  }
  private seenList: Seen[] = [];

  private coolDown(i: CarInput, car: Car): void {
    i.boost = false;
    i.throttle = Math.min(i.throttle, car.speed < 22 ? 0.4 : 0);
    if (car.speed > 32) i.brake = Math.max(i.brake, 0.25);
  }

  /** Progress, laps and the line */
  private follow(e: Entry, dt: number): void {
    const { track, setup } = this, L = track.length;
    let d = e.car.s - (((e.seen.dist % L) + L) % L);
    if (d > L / 2) d -= L;
    if (d < -L / 2) d += L;
    e.seen.dist += d;
    if (this.phase !== "racing" && this.phase !== "done") return;
    const lap = Math.floor(e.seen.dist / L);
    if (lap > e.lap && e.finish === null && !e.out) {
      const now = this.time - (e.car.speed > 1 ? (e.seen.dist - lap * L) / e.car.speed : 0);
      if (e.lap >= 0) {
        const t = now - e.lapFrom, clean = e.cut === 0;
        e.laps.push(t);
        if (clean) e.best = Math.min(e.best, t);
        this.events.push({ type: "lap", entry: e, time: t, best: clean && t < this.fastestLap });
        if (clean) this.fastestLap = Math.min(this.fastestLap, t);
      }
      e.cut = 0;
      e.lap = lap;
      e.lapFrom = now;
      if (e === this.coach.entry) this.coach.lapDone();
      if (lap >= setup.laps && e.kind !== "remote" && setup.kind !== "knockout") {
        e.finish = now + e.penalty;
        this.events.push({ type: "finish", entry: e });
      }
      if (setup.kind === "knockout") this.knockout();
    }
    e.stuck = this.phase === "racing" && !e.pit && e.car.speed < 3 && e.finish === null && !e.out ? e.stuck + dt : 0;
    e.seen.hazard = !e.pit && (e.stuck > 0.8 || (e.car.speed < 12 && this.time > 6));
    if (e.driver && e.stuck > 3.2) this.recover(e);
  }

  /** The last car still racing when everyone has finished a lap is out */
  private knockout(): void {
    const racing = this.entries.filter((e) => !e.out && e.finish === null);
    if (racing.length < 2) return;
    const last = racing.reduce((a, b) => (b.seen.dist < a.seen.dist ? b : a));
    // Decided as soon as only one car hasn't completed the lap
    if (racing.every((e) => e === last || e.lap >= this.koLap)) {
      last.out = true;
      last.finish = null;
      this.koLap++;
      this.events.push({ type: "knockout", entry: last });
      if (racing.length === 2) {
        const won = racing.find((e) => e !== last)!;
        won.finish = this.time + won.penalty;
        this.events.push({ type: "finish", entry: won });
      }
    }
  }

  private steward(e: Entry, dt: number): void {
    const { car } = e;
    if (e.finish !== null || e.out || e.pit || this.phase !== "racing") return;
    const facing = Math.cos(wrapAngle(car.yaw - this.track.yaw[this.track.i(Math.round(car.s / this.track.ds))]));
    e.wrongWay = facing < -0.3 && car.speed > 4 ? e.wrongWay + dt : 0;
    if (car.out) {
      if (e.outFor === 0) e.outSpeed = car.speed;
      e.outFor += dt;
    } else if (e.outFor > 0) {
      // Going off costs time by itself. It only counts when nothing was lost by it
      if (e.outFor > 0.2 && car.speed > e.outSpeed * 0.86 && car.speed > 14) this.offence(e);
      e.outFor = 0;
    }
    if (e.driver && e.wrongWay > 1.5) this.recover(e);
  }

  private offence(e: Entry): void {
    e.cut++;
    if (!this.setup.rules.limits || e.driver) return;
    e.warnings++;
    if (this.setup.kind === "trial") {
      this.events.push({ type: "warning", entry: e, left: 0 });
      return;
    }
    if (e.warnings <= 3) this.events.push({ type: "warning", entry: e, left: 3 - e.warnings });
    else {
      e.penalty += 3;
      this.events.push({ type: "penalty", entry: e, seconds: 3 });
    }
  }

  /** Back on the road where the car left it, slowly */
  recover(e: Entry): void {
    if (this.phase !== "racing" || e.finish !== null || e.out || e.pit) return;
    const { car } = e;
    car.put(car.s, this.track.at(this.track.line, car.s), 8);
    // Patched up while it was off the road: slower than new, but it goes straight again
    car.bent = Math.min(car.bent, 0.35);
    car.wing = Math.min(car.wing, 0.5);
    e.stuck = e.wrongWay = e.outFor = 0;
    e.ghost = 2.5;
    e.recoveries++;
    this.events.push({ type: "recover", entry: e });
  }

  /** Air is still moving where a car has just been: easier to drive through, harder to lean on */
  private wakes(): void {
    for (const e of this.entries) {
      let tow = 0, dirt = 0;
      for (const o of this.entries) {
        if (o === e || o.car.speed < 20) continue;
        const gap = o.seen.dist - e.seen.dist, L = this.track.length, d = ((gap % L) + L) % L;
        if (d < 4 || d > 70) continue;
        const beside = Math.abs(o.car.lat - e.car.lat), wide = 1.3 + d * 0.035;
        const f = Math.exp(-Math.max(0, d - 7) / 26) * clamp01(1.6 - beside / wide);
        tow = Math.max(tow, f);
        dirt = Math.max(dirt, f);
      }
      e.car.tow = 1 - 0.27 * tow;
      e.car.dirty = 1 - 0.17 * dirt;
    }
  }

  /** Cars are three discs long. Blows are shared by weight, and a car from another computer only ever moves its own side */
  private contact(): void {
    const n = this.entries.length;
    for (let i = 0; i < n; i++) {
      const a = this.entries[i];
      if (a.ghost > 0 || a.pit) continue;
      for (let j = i + 1; j < n; j++) {
        const b = this.entries[j];
        if (b.ghost > 0 || b.pit || (a.kind === "remote" && b.kind === "remote")) continue;
        const A = a.car, B = b.car, gx = B.x - A.x, gz = B.z - A.z;
        if (gx * gx + gz * gz > 34) continue;
        const as = Math.sin(A.yaw), ac = Math.cos(A.yaw), bs = Math.sin(B.yaw), bc = Math.cos(B.yaw);
        let deep = 0, nx = 0, nz = 0, za = 0, zb = 0;
        for (const p of CIRCLES) {
          for (const q of CIRCLES) {
            const dx = gx + bs * q - as * p, dz = gz + bc * q - ac * p, d = Math.hypot(dx, dz) || 1e-6, o = ROUND * 2 - d;
            if (o > deep) (deep = o), (nx = dx / d), (nz = dz / d), (za = p), (zb = q);
          }
        }
        if (deep <= 0) continue;
        const ma = a.kind === "remote" ? 0 : b.kind === "remote" ? 1 : 0.5, mb = b.kind === "remote" ? 0 : a.kind === "remote" ? 1 : 0.5;
        A.x -= nx * deep * ma; A.z -= nz * deep * ma;
        B.x += nx * deep * mb; B.z += nz * deep * mb;
        const rax = as * za + nx * ROUND, raz = ac * za + nz * ROUND, rbx = bs * zb - nx * ROUND, rbz = bc * zb - nz * ROUND;
        const avx = A.vx + A.spinRate * raz, avz = A.vz - A.spinRate * rax, bvx = B.vx + B.spinRate * rbz, bvz = B.vz - B.spinRate * rbx;
        if (ma) A.hit(-nx, -nz, rax, raz, bvx, bvz, 0.12, 0.12, za > 0, 0.5);
        if (mb) B.hit(nx, nz, rbx, rbz, avx, avz, 0.12, 0.12, zb > 0, 0.5);
      }
    }
  }

  private rank(): void {
    // Home first, by time; then those still racing, by distance; then those knocked out, last one out highest
    const score = (e: Entry) => (e.finish !== null ? 1e9 - e.finish : e.out ? -1e9 + e.seen.dist : e.seen.dist);
    this.order.sort((a, b) => score(b) - score(a));
    this.order.forEach((e, i) => (e.place = i + 1));
    if (this.phase !== "racing") return;
    const people = this.entries.filter((e) => (this.everyone ? e.person : e.kind === "you"));
    if (people.length && people.every((e) => e.finish !== null || e.out)) {
      this.over += 4 / CAR_HZ;
      if (this.over > 0.05) this.close();
    }
    // In a room nobody waits for ever: a minute after the first person is home, it closes
    if (this.everyone && people.some((e) => e.finish !== null && this.time > e.finish + 60)) this.close();
  }

  /** The rest are timed from where they are: nobody has to sit and wait for the back of the field */
  private close(): void {
    this.phase = "done";
    const L = this.track.length, far = this.setup.laps * L;
    for (const e of this.entries) {
      if (e.finish !== null || e.out) continue;
      const pace = e.seen.dist > 200 ? e.seen.dist / this.time : 30;
      e.finish = this.time + Math.max(0.05, (far - e.seen.dist) / pace) + e.penalty;
    }
    this.rank();
  }
}

/** Reads a person's controls into a car's */
export function readControls(c: Controls, into: CarInput): void {
  into.steer = c.value("left") - c.value("right");
  into.throttle = c.value("up");
  into.brake = c.value("down");
  into.boost = c.value("act") > 0.4;
  into.up = c.take("gearUp") || into.up;
  into.down = c.take("gearDown") || into.down;
  into.flap = c.take("wing") || into.flap;
  into.angle = null;
}

/**
 * Measures a driver against the best the car could do on the same piece of road, sorted into kinds of road. That is
 * what the endless season builds its next circuit from, and what the result card gives advice on.
 */
export class Coach {
  readonly entry: Entry | null;
  private readonly best: Float64Array;
  private readonly kind: Uint8Array;
  /** Seconds taken and seconds possible, for slow, fast, brake, exit */
  private readonly took = new Float64Array(4);
  private readonly could = new Float64Array(4);
  private readonly track: Track;
  private at = -1;
  constructor(track: Track, race: Race, entry: Entry | null) {
    this.track = track;
    this.entry = entry;
    const cls = CLASSES[race.setup.cls], tyre = entry?.car.tyre ?? "medium";
    this.best = planSpeeds(track, track.lineK, cls, entry?.car.tune ?? STOCK, baseGrip(race.cond, tyre), 0.97).v;
    this.kind = new Uint8Array(track.n).fill(255);
    const { n, lineK } = track;
    for (let i = 0; i < n; i++) {
      const next = this.best[track.i(i + 2)] - this.best[i];
      const r = 1 / Math.max(1e-4, Math.abs(lineK[i]));
      if (next < -0.45) this.kind[i] = 2;
      else if (r < 55) this.kind[i] = 0;
      else if (r < 230) this.kind[i] = 1;
      else if (next > 0.25 && this.best[i] < cls.top * 0.72) this.kind[i] = 3;
    }
  }

  /** Best speed at a place, m/s */
  speedAt(s: number): number {
    return this.track.at(this.best, s);
  }

  watch(dt: number): void {
    const e = this.entry;
    if (!e || e.lap < 0 || e.finish !== null || e.out || e.pit) return;
    const i = this.track.i(Math.floor(e.car.s / this.track.ds)), k = this.kind[i];
    if (k === 255) return;
    if (i !== this.at) {
      this.at = i;
      this.could[k] += this.track.ds / this.best[i];
    }
    this.took[k] += dt;
  }

  lapDone(): void {
    this.at = -1;
  }

  style(): Style | null {
    const f = (k: number) => (this.could[k] > 0.8 ? this.took[k] / this.could[k] : 1.1);
    return this.could[0] + this.could[1] + this.could[2] < 4 ? null : { slow: f(0), fast: f(1), brake: f(2), exit: f(3) };
  }
}
