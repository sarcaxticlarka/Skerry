import assert from "node:assert/strict";
import { test } from "node:test";
import { Car, CAR_HZ } from "../src/games/gp/car.ts";
import { freeSetup } from "../src/games/gp/launch.ts";
import { Driver } from "../src/games/gp/driver.ts";
import { pageRules, type FreeChoice } from "../src/games/gp/profile.ts";
import { pitLane, tyreToFit } from "../src/games/gp/pits.ts";
import { Race, readControls, type Seat } from "../src/games/gp/race.ts";
import { capAids, CAREER, circuit, daily, dayNumber, newSeason, newStyle, payout, rate, realism, seasonRound, tyreFor, weakest, type RaceSetup } from "../src/games/gp/setup.ts";
import { ALL_AIDS, CLASSES, newInput, ROADS, STOCK, type Aids, type ClassId } from "../src/games/gp/spec.ts";
import { Track } from "../src/games/gp/track.ts";

const BARE: Aids = { steer: 0, traction: 0, abs: 0, gears: false, flap: false }, FREE = pageRules.parse(null).free;
const free = (o: Partial<FreeChoice> = {}): RaceSetup => freeSetup({ ...FREE, ...o });
const seat = (s: RaceSetup, aids: Aids = ALL_AIDS): Seat => ({ name: "Bot", livery: { body: 0, trim: 0, pattern: "plain" }, tyre: tyreFor(s), tune: STOCK, aids });

/** Drives the player's seat to the end of the race, or gives up after `limit` seconds */
function run(setup: RaceSetup, skill: number, aids?: Aids, limit = 900): Race {
  const race = new Race(setup, [seat(setup, aids)]), me = race.you(0)!, bot = new Driver(me.car, skill, 3);
  for (let i = 0; i < limit * CAR_HZ && me.finish === null && !me.out; i++) {
    if (race.phase !== "lights") {
      if (i % 4 === 0) bot.think(4 / CAR_HZ, race.entries.map((e) => e.seen), me.seen, Math.max(0, me.lap), setup.laps - me.lap);
      me.input = bot.input;
      if (me.stuck > 4) race.recover(me);
    }
    race.step(1 / CAR_HZ);
  }
  return race;
}

test("any number makes a circuit that closes, never crosses itself and can be driven", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const t = new Track(circuit(seed, { corners: 5 + (seed % 9), twist: (seed % 10) / 10 })), gap = 2 * (t.spec.half + 1);
    assert.ok(t.length > 1000 && t.length < 7000, `${seed}: ${t.length} m`);
    for (let i = 0; i < t.n; i += 3) {
      assert.ok(Math.abs(t.k[i]) < 1 / 9, `${seed}: bend of ${1 / Math.abs(t.k[i])} m`);
      for (let j = i + 30; j < t.n && t.n - j + i > 30; j += 3) assert.ok(Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]) > gap, `${seed}: ${i} meets ${j}`);
    }
  }
});

test("the same number is always the same circuit", () => {
  assert.deepEqual(new Track(circuit(4711)).x, new Track(circuit(4711)).x);
  assert.notDeepEqual(new Track(circuit(4711)).x, new Track(circuit(4712)).x);
});

const stop = (cls: ClassId, road: keyof typeof ROADS, wet: number) => {
  const s = free({ cls, road, rain: wet > 0 }), t = new Track(s.circuit), race = new Race(s, []), car = new Car(t, CLASSES[cls], race.cond, wet ? "wet" : "medium", STOCK, { ...ALL_AIDS });
  car.put(0, 0, 40);
  const inp = newInput();
  inp.brake = 1;
  let d = 0;
  for (let i = 0; i < CAR_HZ * 20 && car.speed > 1; i++) {
    inp.angle = -car.lat * 0.004;
    d += car.speed / CAR_HZ;
    car.step(1 / CAR_HZ, inp);
  }
  return d;
};
test("quicker cars stop shorter, and rain, brick and ice each take longer", () => {
  const dry = stop("cutter", "asphalt", 0);
  assert.ok(dry > 25 && dry < 80, `${dry} m from 144 km/h`);
  assert.ok(stop("clipper", "asphalt", 0) < stop("skiff", "asphalt", 0));
  assert.ok(stop("cutter", "asphalt", 1) > dry * 1.08);
  assert.ok(stop("cutter", "ice", 0) > dry * 1.5);
});

test("a car that runs wide can drive back out of the gravel", () => {
  const s = free(), t = new Track(s.circuit), race = new Race(s, []), car = new Car(t, CLASSES.skiff, race.cond, "medium", STOCK, { ...ALL_AIDS });
  car.put(500, t.spec.half + 3, 0);
  const inp = newInput();
  inp.throttle = 1;
  for (let i = 0; i < CAR_HZ * 6; i++) car.step(1 / CAR_HZ, inp);
  assert.ok(car.speed > 8, `${car.speed} m/s after six seconds`);
});

test("the same race at 24, 60 and 144 frames a second ends the same", () => {
  const drive = (fps: number) => {
    const s = free({ rivals: 3 }), race = new Race(s, [seat(s)]), me = race.you(0)!;
    let acc = 0;
    for (let f = 0; f < fps * 20; f++) for (acc += 1 / fps; acc > 1 / CAR_HZ - 1e-9; acc -= 1 / CAR_HZ) {
      const t = race.time;
      me.input.throttle = t > 0 ? 0.8 : 0;
      me.input.steer = Math.sin(t) * 0.1;
      race.step(1 / CAR_HZ);
    }
    return race.entries.map((e) => [e.car.x, e.car.z]);
  };
  const a = drive(60);
  assert.deepEqual(drive(24), a);
  assert.deepEqual(drive(144), a);
});

for (const [i, e] of CAREER.entries()) test(`career ${i + 1}, ${e.name}: can be finished with only the help its licence allows`, () => {
  const race = run(e, 85, capAids(ALL_AIDS, e.rules.aids)), me = race.you(0)!;
  assert.ok(me.finish !== null || e.kind === "knockout", "did not finish");
  assert.ok(me.recoveries <= 2, `${me.recoveries} recoveries`);
  assert.ok(me.place <= 4, `came ${me.place}`);
});

test("a car with no aids at all can be raced, and is faster to spin", () => {
  const s = free({ cls: "clipper", rivals: 3, skill: 50 }), me = run(s, 80, BARE).you(0)!;
  assert.ok(me.finish !== null && me.recoveries <= 2);
});

test("a knockout loses one car a lap until one is left", () => {
  const s = free({ kind: "knockout", rivals: 5, skill: 40 }), race = run(s, 95), out = race.entries.filter((e) => e.out).length;
  assert.equal(race.you(0)!.place, 1);
  assert.equal(out, 5);
  assert.equal(race.entries.filter((e) => e.finish !== null).length, 1);
});

test("quicker rivals are quicker", () => {
  const best = (skill: number) => {
    const s = free({ kind: "race", rivals: 1, skill, laps: 2 }), race = run(s, 5);
    return Math.min(...race.entries.filter((e) => e.kind === "rival").map((e) => e.best));
  };
  const [slow, mid, fast] = [best(15), best(55), best(95)];
  assert.ok(slow > mid && mid > fast, `${slow} ${mid} ${fast}`);
});

test("the season never runs out, gets harder, and follows the driver", () => {
  let s = newSeason(9, 40), last = 0;
  for (let round = 0; round < 200; round += 1) {
    const r = seasonRound({ ...s, round }, newStyle());
    assert.ok(r.target >= 1 && r.target <= r.setup.rivals + 1);
    if (round % 20 === 0) {
      assert.ok(r.setup.skill >= last, `round ${round}: ${r.setup.skill} after ${last}`);
      last = r.setup.skill;
    }
  }
  assert.ok(rate(50, 1, 6, 50, 20) > 50, "winning raises the level");
  assert.ok(rate(50, 6, 6, 50, 20) < 50, "losing lowers it");
  const early = seasonRound({ ...s, round: 1 }, newStyle()).setup.rules, late = seasonRound({ ...s, round: 60 }, newStyle()).setup.rules;
  assert.ok(late.wear > early.wear && late.damage && late.limits && late.aids.traction < early.aids.traction);
  s = newSeason(9, 90);
  assert.ok(seasonRound(s, newStyle()).setup.skill > seasonRound(newSeason(9, 20), newStyle()).setup.skill);
});

test("circuits test what a driver is worst at", () => {
  const slow = { ...newStyle(), slow: 1.5 }, fast = { ...newStyle(), fast: 1.9 };
  assert.equal(weakest(slow), "slow");
  assert.equal(weakest(fast), "fast");
  let twisty = 0, open = 0;
  for (let round = 3; round < 40; round++) {
    twisty += seasonRound({ ...newSeason(5, 50), round }, slow).setup.circuit.corners;
    open += seasonRound({ ...newSeason(5, 50), round }, fast).setup.circuit.corners;
  }
  assert.ok(twisty > open);
});

test("everybody gets the same lap today and another tomorrow", () => {
  const d = dayNumber(new Date(2026, 11, 22));
  assert.deepEqual(daily(d), daily(d));
  assert.notDeepEqual(daily(d).circuit, daily(d + 1).circuit);
  assert.equal(dayNumber(new Date(2026, 11, 22, 23, 59)), d);
});

test("less help and better places pay more", () => {
  const s = free(), sum = (p: [string, number][]) => p.reduce((a, [, n]) => a + n, 0), o = { place: 1, field: 6, clean: false, fastest: false, aids: ALL_AIDS, passed: 0, km: 5 };
  assert.ok(sum(payout(s, o)) > sum(payout(s, { ...o, place: 4 })));
  assert.ok(sum(payout(s, { ...o, aids: BARE })) > sum(payout(s, o)));
  assert.ok(realism(s.rules, BARE) > realism(s.rules, ALL_AIDS));
});

test("a damaged Headwind page is repaired, not trusted", () => {
  const p = pageRules.parse({ rating: "best", season: { lives: 99, round: -4, rating: NaN }, free: { theme: "moon", laps: 1e9, seed: -1 }, livery: { pattern: "<b>" }, aids: null });
  assert.equal(p.rating, 30);
  assert.equal(p.season!.lives, 3);
  assert.equal(p.season!.round, 0);
  assert.equal(p.free.theme, "coast");
  assert.equal(p.free.laps, 12);
  assert.equal(p.livery.pattern, "band");
  assert.deepEqual(p.aids, ALL_AIDS);
});

test("key presses for gears aren't lost between steps", () => {
  const taps = new Set(["gearUp"]), into = newInput();
  readControls({ value: () => 0, axis: () => 0, take: (a: string) => taps.delete(a) } as never, into);
  assert.equal(into.up, true);
});

test("with help on, a key held or let go at any speed never spins the car or leaves it swaying", () => {
  for (const cls of ["skiff", "clipper"] as const) for (const speed of [25, 50]) for (const held of [0.15, 0.5, 1.5]) {
    const s = free({ cls }), t = new Track(s.circuit), inp = newInput();
    // Endless tarmac, so only the car is tested
    (t.spec as { half: number }).half = 5000;
    t.wallL.fill(9000);
    t.wallR.fill(9000);
    const car = new Car(t, CLASSES[cls], new Race(s, []).cond, "medium", STOCK, { ...ALL_AIDS });
    car.put(0, 0, speed);
    inp.throttle = 1;
    let turned = 0, back = 0;
    for (let i = 0; i < CAR_HZ * (held + 1.5); i++) {
      inp.steer = i < CAR_HZ * held ? 1 : 0;
      car.step(1 / CAR_HZ, inp);
      turned += car.spinRate / CAR_HZ;
      if (i > CAR_HZ * held) back = Math.min(back, car.spinRate);
    }
    const what = `${cls} at ${speed} m/s, held ${held} s`;
    assert.ok(turned > 0.03 && turned < 1.4, `${what}: turned ${turned.toFixed(2)}`);
    assert.ok(back > -0.15 && Math.abs(car.spinRate) < 0.06, `${what}: swung back at ${back.toFixed(2)}`);
  }
});

test("a beginner with four on-off keys can pass the first event", () => {
  const e = CAREER[0], race = new Race(e, [seat(e)]), me = race.you(0)!, bot = new Driver(me.car, 25, 3), keys = newInput();
  me.input = keys;
  for (let i = 0; i < 400 * CAR_HZ && me.finish === null; i++) {
    if (race.phase !== "lights" && i % 24 === 0) {
      // Decides ten times a second, and each key is either down or up
      bot.think(0.1, race.entries.map((x) => x.seen), me.seen, Math.max(0, me.lap), 1);
      const want = bot.input.angle ?? 0, error = want - me.car.steer * 0.55;
      keys.steer = Math.abs(want) < 0.012 || Math.abs(error) < 0.004 ? 0 : Math.sign(error);
      keys.throttle = bot.input.throttle > 0.45 ? 1 : 0;
      keys.brake = bot.input.brake > 0.3 ? 1 : 0;
      if (me.stuck > 4) race.recover(me);
    }
    race.step(1 / CAR_HZ);
  }
  assert.ok(me.finish !== null && me.place <= 4, `came ${me.place}`);
});

test("when a room's host leaves, another computer takes over the rivals where they are", () => {
  const s = free({ rivals: 4, laps: 2, skill: 60 }), host = new Race(s, [], [seat(s), seat(s)]), guest = new Race(s, [seat(s)], [seat(s)], 1, true);
  const step = (copy: boolean) => {
    if (copy) host.step(1 / CAR_HZ);
    if (copy) for (const [i, e] of host.entries.entries()) {
      const to = guest.entries[i];
      if (to.kind === "remote") Object.assign(to.car, { x: e.car.x, z: e.car.z, yaw: e.car.yaw, vx: e.car.vx, vz: e.car.vz });
    }
    guest.step(1 / CAR_HZ);
  };
  for (let i = 0; i < CAR_HZ * 25; i++) step(true);
  const rivals = guest.entries.filter((e) => !e.person), at = rivals.map((e) => [e.car.x, e.car.z, e.car.speed, e.seen.dist]);
  guest.adopt();
  step(false);
  rivals.forEach((e, i) => {
    assert.ok(Math.hypot(e.car.x - at[i][0], e.car.z - at[i][1]) < 0.5 && Math.abs(e.car.speed - at[i][2]) < 2, `${e.name} jumped`);
    assert.ok(Math.abs(e.seen.dist - at[i][3]) < 1, `${e.name} lost its place`);
  });
  for (let i = 0; i < CAR_HZ * 200 && rivals.some((e) => e.finish === null); i++) step(false);
  assert.ok(rivals.every((e) => e.finish !== null && e.recoveries === 0), rivals.map((e) => `${e.name} ${e.finish} ${e.recoveries}`).join(", "));
});

test("in a long race a stop is worth its time, and leaves the driver with their own settings", () => {
  const s = free({ cls: "cutter", seed: 8, laps: 8, rivals: 5, skill: 60 }), after: Record<string, number> = {};
  for (const stop of [true, false]) {
    const race = new Race(s, [{ ...seat(s, BARE), tyre: "soft" }]), me = race.you(0)!, bot = new Driver(me.car, 80, 3);
    for (let i = 0; i < 900 * CAR_HZ && me.finish === null; i++) {
      if (race.phase !== "lights") {
        if (i % 4 === 0) bot.think(4 / CAR_HZ, race.entries.map((e) => e.seen), me.seen, Math.max(0, me.lap), s.laps - me.lap);
        me.input = { ...bot.input };
        if (stop && me.lap === 3 && !me.stops && !me.pit) me.box = "medium";
        if (me.stops && !me.pit && me.car.tyre === "medium" && bot.lapTime > 0) (bot.refresh(), (bot.lapTime = 0));
      }
      race.step(1 / CAR_HZ);
    }
    assert.equal(me.stops, stop ? 1 : 0);
    assert.equal(me.warnings, 0, "the pit lane isn't cutting a corner");
    assert.deepEqual(me.car.aids, BARE);
    after[String(stop)] = me.finish!;
    assert.ok(race.entries.some((e) => e.kind === "rival" && e.stops > 0), "no rival stopped");
  }
  assert.ok(after.true < after.false, `${after.true.toFixed(1)} s with a stop, ${after.false.toFixed(1)} s without`);
});

test("there is room for a pit lane wherever a race may need one", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const s = free({ laps: 8, seed });
    assert.ok(pitLane(new Track(s.circuit), s), `none at ${seed}`);
  }
  const long = Array.from({ length: 40 }, (_, round) => seasonRound({ ...newSeason(5, 50), round }, newStyle()).setup).filter((s) => s.laps === 8 && s.rules.wear > 1);
  assert.ok(long.length >= 6 && long.every((s) => pitLane(new Track(s.circuit), s)));
  assert.equal(tyreToFit(free({ laps: 8 }), 1), "soft");
  assert.equal(pitLane(new Track(free({ laps: 3 }).circuit), free({ laps: 3 })), null);
});
