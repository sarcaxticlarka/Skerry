import assert from "node:assert/strict";
import { test } from "node:test";
import { damp } from "../src/engine/math.ts";
import { Save, type PageRules, type Store } from "../src/engine/save.ts";
import { wheel } from "../src/engine/steer.ts";
import { Bike, BIKE_HZ, type BikeInput, type TrickName } from "../src/games/climb/bike.ts";
import { TRAILS } from "../src/games/climb/levels.ts";
import { ClimbSim } from "../src/games/climb/sim.ts";
import { Trail } from "../src/games/climb/trail.ts";
import { count, log, LOG, logRules, MEDALS, rank, TASKS, todays } from "../src/games/daily.ts";
import { FEATS, featRules, setFeat } from "../src/games/feats.ts";
import { GAMES } from "../src/games/registry.ts";
import { Car, CAR_HZ, type Ground } from "../src/games/rally/car.ts";
import type { Surface } from "../src/games/rally/levels.ts";
import { STAGES } from "../src/games/rally/levels.ts";
import { SURFACES } from "../src/games/rally/road.ts";
import { RallySim } from "../src/games/rally/sim.ts";
import { driftLeg, firstDrift, goal } from "../src/games/rally/trial.ts";
import { CRAFT } from "../src/games/roam/craft.ts";
import { ClimbHands, driftRally, driveRally, Hands } from "./drivers.ts";

/** Things done for show: drifts, nitro, tricks, and the logbook that keeps count of them */

const H = 1 / CAR_HZ, deg = (r: number) => (r * 57.3).toFixed(0);
const flat = (s: Surface): Ground => ({ heightAt: () => 0, surfaceAt: () => SURFACES[s], project: () => 0, eachRock() {} }) as unknown as Ground;

for (const kind of ["hopper", "mule", "swift"] as const) test(`drifting the ${kind}: starts at a tap, holds where it is steered, and stops when let go`, () => {
  for (const s of ["tarmac", "gravel", "sand", "snow"] as const) for (const kmh of [45, 70, 100]) {
    const car = new Car(flat(s), CRAFT[kind].spec), i = { steer: 0, throttle: 0, brake: 0, handbrake: false }, where = `${s} at ${kmh}`, on = (): number => car.drift;
    car.put(0, 0, 0);
    for (let t = 0; t < 0.5; t += H) car.step(H, i);
    car.vz = kmh / 3.6;
    car.spin.fill(car.vz / 0.33);
    const go = (secs: number, left: number, act = false): [number, number] => {
      let low = 9, high = -9;
      for (let t = 0; t < secs; t += H) {
        i.steer = wheel(i.steer, left, H);
        i.throttle = damp(i.throttle, 1, 18, H);
        i.handbrake = act;
        car.step(H, i);
        low = Math.min(low, car.angle);
        high = Math.max(high, car.angle);
      }
      return [low, high];
    };
    go(0.2, 1, true);
    assert.ok(on() === 1, `${where}: a tap didn't start it`);
    go(0.9, 1);
    const [low, high] = go(2, 1);
    assert.ok(low > 0.45 && high < 0.75, `${where}: held between ${deg(low)} and ${deg(high)} degrees`);
    assert.ok(car.speed * 3.6 > kmh * 0.85, `${where}: down to ${(car.speed * 3.6).toFixed(0)} km/h`);
    go(0.5, -1, true);
    assert.ok(on() === 1 && car.angle < low - 0.1, `${where}: steering out didn't open it`);
    go(1.2, 0);
    assert.ok(on() === 0 && Math.abs(car.angle) < 0.3, `${where}: still ${deg(car.angle)} degrees round after letting go`);
  }
});

test("without the driving help the handbrake is only a handbrake", () => {
  const car = new Car(flat("gravel")), i = { steer: 1, throttle: 1, brake: 0, handbrake: true };
  car.steerHelp = false;
  car.put(0, 0, 0);
  car.vz = 20;
  for (let t = 0; t < 0.5; t += H) car.step(H, i);
  assert.equal(car.drift, 0);
});

const run = (sim: RallySim, drive: (h: Hands) => void): RallySim => {
  const hands = new Hands();
  while (sim.phase === "countdown" || sim.phase === "driving") {
    drive(hands);
    sim.step(H, hands);
  }
  return sim;
};

test("drift trial: a slider goes on, somebody who never slides doesn't, and no run lasts for ever", () => {
  for (const day of [3, 4, 20450]) for (const leg of [1, 3, 5, 8]) {
    const trial = { ...firstDrift(day), leg }, sim = new RallySim(driftLeg(day, leg), CRAFT.hopper.spec, null, trial);
    run(sim, (h) => driftRally(sim, h, 0.7));
    assert.equal(sim.phase, "finished", `day ${day} road ${leg}: ${sim.time.toFixed(0)} s`);
    assert.ok(sim.score >= sim.goal && sim.perfect >= sim.zones.length - 2, `day ${day} road ${leg}: ${sim.score} of ${sim.goal}, ${sim.perfect} perfect`);
    assert.ok(goal(14, sim.zones.length) > sim.score, "it never gets too hard");
  }
  const sim = new RallySim(driftLeg(3, 1), CRAFT.hopper.spec, null, firstDrift(3));
  run(sim, (h) => driveRally(sim, h, 0.5));
  assert.ok(sim.score < sim.goal, `scored ${sim.score} without a slide`);
});

test("drift trial roads never cross themselves", () => {
  for (let day = 0; day < 8; day++) for (const leg of [1, 5, 10]) {
    const { road } = new RallySim(driftLeg(day, leg), CRAFT.hopper.spec, null, { ...firstDrift(day), leg });
    for (let i = 0; i < road.n; i += 4) for (let j = i + 36; j < road.n; j += 4) assert.ok(Math.hypot(road.x[i] - road.x[j], road.z[i] - road.z[j]) > 22, `day ${day} road ${leg}: ${i} meets ${j}`);
  }
});

test("nitro: none to begin with, earned by sliding, and it shoves until it is gone", () => {
  const sim = new RallySim(STAGES[0]), hands = new Hands();
  hands.held = { up: 1, gearUp: 1 };
  while (sim.phase === "countdown") sim.step(H, hands);
  for (let t = 0; t < 2; t += H) sim.step(H, hands);
  assert.equal(sim.boosted, 0, "burnt what it didn't have");
  const slid = new RallySim(driftLeg(3, 1), CRAFT.hopper.spec, null, firstDrift(3));
  run(slid, (h) => driftRally(slid, h, 0.7));
  assert.ok(slid.nitro > 0.6, `a road of slides only filled ${slid.nitro.toFixed(2)}`);
  const pull = (boost: boolean) => {
    const car = new Car(flat("tarmac")), i = { steer: 0, throttle: 1, brake: 0, handbrake: false, boost };
    car.put(0, 0, 0);
    car.vz = 20;
    car.spin.fill(20 / 0.33);
    for (let t = 0; t < 2; t += H) car.step(H, i);
    return car.speed;
  };
  assert.ok(pull(true) > pull(false) + 5, `${pull(true).toFixed(1)} against ${pull(false).toFixed(1)} m/s`);
});

// ── Freewheel ──

const HILL = TRAILS.find((l) => l.id === "club-run")!;
/** Off the ground at `up` m/s, then does what it is told; what came of it */
function leap(up: number, what: (t: number, b: Bike) => { trick?: TrickName; held?: boolean }): Bike {
  const trail = Object.assign(new Trail(HILL), { heightAt: () => 5, distAt: () => 0, eachLump() {} }), bike = new Bike(trail), still: BikeInput = { pedal: 0, brake: 0, steer: 0, sprint: false, hop: false };
  trail.logs.length = 0;
  bike.place(40);
  bike.v = 10;
  bike.legs = 0.4;
  bike.step(1 / BIKE_HZ, { ...still, hop: true });
  bike.vy = up;
  for (let t = 0; t < 3 && (t < 0.2 || bike.airborne); t += 1 / BIKE_HZ) bike.step(1 / BIKE_HZ, { ...still, ...what(t, bike) });
  return bike;
}
const at = (from: number, trick: TrickName) => (t: number) => ({ trick: Math.abs(t - from) < 0.5 / BIKE_HZ ? trick : undefined, held: t < from + 0.3 });

test("tricks: an ordinary hop is enough for one, and it pays and rests the legs", () => {
  for (const name of ["flip", "spin", "fly"] as const) {
    const b = leap(3.7, at(0.1, name)), e = b.events.find((e) => e.t === "trick");
    assert.ok(e && e.names[0] === name && e.points >= 50, `${name}: ${JSON.stringify(b.events)}`);
    assert.equal(b.offs, 0);
    assert.ok(b.legs > 0.45);
  }
  const two = leap(7.5, (t) => (t < 0.8 ? at(0.1, "spin")(t) : at(0.95, "spin")(t))).events.find((e) => e.t === "trick");
  assert.ok(two && two.names.length === 2 && two.points >= 300, "two in one jump should pay for more than two");
});

test("tricks: too late is a fall, much too late is nothing, and flying into the ground hurts", () => {
  assert.equal(leap(3.7, at(0.36, "flip")).offs, 1);
  const late = leap(3.7, at(0.6, "flip"));
  assert.ok(late.offs === 0 && !late.events.some((e) => e.t === "trick"), "a press just before landing should do nothing");
  assert.equal(leap(3.7, (t) => ({ trick: Math.abs(t - 0.1) < 0.005 ? "fly" : undefined, held: true })).offs, 1);
});

test("riders who only hop the trunks never do a trick by accident", () => {
  for (const level of TRAILS.slice(5, 9)) {
    const sim = new ClimbSim(level), hands = new ClimbHands(sim, 0.85);
    while (sim.phase === "countdown" || sim.phase === "riding") {
      hands.think(1 / BIKE_HZ);
      sim.step(1 / BIKE_HZ, hands);
    }
    assert.equal(sim.show, 0, level.name);
  }
});

// ── The logbook ──

const memory = (): Store & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const rules = { [LOG]: logRules as PageRules, [FEATS]: featRules as PageRules };

test("each day has three tasks from three games, and in a month every task comes up", () => {
  const seen = new Set<string>();
  for (let day = 20000; day < 20040; day++) {
    const t = todays(day);
    assert.equal(new Set(t.map((x) => x.game)).size, 3);
    assert.deepEqual(todays(day), t);
    for (const x of t) seen.add(x.id);
  }
  assert.equal(seen.size, TASKS.length);
  for (const t of TASKS) assert.ok(GAMES.some((g) => g.id === t.game), t.id);
});

test("tasks pay once, all three keep a run of days going, and a missed day ends it", () => {
  const save = new Save(memory(), rules), all = (day: number) => todays(day).flatMap((t) => count(save, t.count, t.need, day));
  const first = todays(500)[0];
  assert.deepEqual(count(save, first.count, first.need - 0.5, 500).filter((n) => n.title === "Task done"), []);
  assert.equal(count(save, first.count, 1, 500).filter((n) => n.title === "Task done").length, 1);
  assert.equal(count(save, first.count, first.need, 500).filter((n) => n.title === "Task done").length, 0, "paid twice");
  assert.ok(all(500).some((n) => n.title === "All three done"));
  assert.equal(log(save, 500).streak, 1);
  all(501);
  assert.equal(log(save, 502).streak, 2);
  assert.equal(log(save, 502).done.length, 0, "yesterday's are still ticked");
  all(504);
  assert.equal(log(save, 504).streak, 1);
  assert.ok(save.points > 0);
});

test("badges come once, survive a reload, and two tabs don't lose each other's", () => {
  const store = memory(), a = new Save(store, rules), b = new Save(store, rules);
  assert.equal(new Set(MEDALS.map((m) => m.id)).size, MEDALS.length);
  assert.ok(count(a, "drift", 2100, 900).some((n) => n.title === "Badge: Sideways"));
  assert.ok(!count(a, "drift", 10, 900).some((n) => n.title.startsWith("Badge")));
  count(b, "trick", 12, 900);
  setFeat(b, "washboard/drift", 21000);
  assert.ok(count(b, "win", 1, 900).some((n) => n.title === "Badge: Smoke signal"));
  const c = new Save(store, rules), l = log(c, 900);
  assert.ok(l.all.drift === 2110 && l.all.trick === 12);
  assert.ok(["sideways", "trick", "trial"].every((id) => c.owns(`medal:${id}`)));
  assert.deepEqual(logRules.parse({ day: "x", now: { a: -1, b: "2", c: 3 }, done: [1, "drift"], streak: 1.5 }), { day: 0, now: { c: 3 }, done: ["drift"], all: {}, streak: 0, full: 0 });
});

test("ranks only go up, and spending never costs one", () => {
  assert.equal(rank(0).level, 1);
  assert.ok(rank(299).level === 1 && rank(300).level === 2 && rank(1e6).next === null);
});
