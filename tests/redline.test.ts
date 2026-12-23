import assert from "node:assert/strict";
import { test } from "node:test";
import { wrapAngle } from "../src/engine/math.ts";
import { Track } from "../src/games/gp/track.ts";
import { Car, CAR_HZ, newInput } from "../src/games/redline/car.ts";
import { asClass, CARS, classOf, HELPS, PAINTS, rating, STAGES, STANDARD, tuneOf } from "../src/games/redline/cars.ts";
import { Driver } from "../src/games/redline/driver.ts";
import { duelEdge, duelLeg, EVENTS } from "../src/games/redline/events.ts";
import { pageRules, partItem } from "../src/games/redline/profile.ts";
import { plainSeat, Race } from "../src/games/redline/race.ts";

const DT = 1 / CAR_HZ, MOST = tuneOf({ engine: 3, tyres: 3, weight: 3, chassis: 3, aero: 3 });

/** Endless flat tarmac */
function pad(): Track {
  const t = new Track({ seed: 3, length: 1500, corners: 7, twist: 0.1, half: 6, hills: 0 });
  t.spec.half = 1e7;
  for (const a of [t.k, t.yaw, t.crest, t.grade]) a.fill(0);
  t.wallL.fill(1e9);
  t.wallR.fill(1e9);
  t.locate = (x, z, _n, o) => ((o[0] = ((z % 1500) + 1500) % 1500), (o[1] = x), 0) as never;
  return t;
}
const flat = pad();
function car(i: number, wet = 0, speed = 0, gear = 1): Car {
  const c = new Car(flat, CARS[i], { wet });
  c.x = c.z = c.yaw = 0;
  c.vz = c.speed = speed;
  c.spin.fill(speed / CARS[i].radius);
  c.gear = gear;
  return c;
}

/**
 * Somebody on a keyboard: the pedals and the wheel are down or up, a choice is made six times a second, and what they
 * go by is the line on the road.
 */
class Fingers {
  private wait = 0;
  private readonly race: Race;
  constructor(race: Race) {
    this.race = race;
  }
  think(): void {
    if (this.wait-- > 0) return;
    this.wait = 40;
    const { race } = this, { car: c, input, seen } = race.me, t = race.track, v = c.speed, s = c.s + 6 + v * 0.55, g = race.guide!;
    let lat = t.at(t.line, s), near = 8 + v * 0.9, limit = Infinity, block: number | null = null;
    for (const o of race.seen) {
      const ahead = o.dist - seen.dist;
      if (o !== seen && ahead > -5 && ahead < near && Math.abs(o.car.lat - lat) < 2.7) (near = ahead), (block = o.car.lat);
      if (o !== seen && ahead > 0 && ahead < 18 && Math.abs(o.car.lat - c.lat) < 1.9) limit = Math.min(limit, o.car.speed + Math.max(0, ahead - 6) * 0.8);
    }
    // Somebody in the way: go round, on the side with room
    if (block !== null) lat = Math.max(-5, Math.min(5, block + (block > 0 || (block > -1 && c.lat < block) ? -2.9 : 2.9)));
    const p = t.place(s, lat), to = wrapAngle(Math.atan2(p.x - c.x, p.z - c.z) - Math.atan2(c.vx, c.vz || 1e-6));
    input.steer = v < 2 ? 0 : to > 0.03 ? 1 : to < -0.03 ? -1 : 0;
    for (let d = 0; d < 14 + v * 0.35; d += 4) limit = Math.min(limit, g[t.i(Math.floor((c.s + d) / t.ds))]);
    input.brake = v > limit * 0.95 ? 1 : 0;
    input.throttle = v < limit * 0.9 ? 1 : 0;
  }
}
function run(race: Race, think: (k: number) => void, most = 420): Race {
  for (let k = 0; race.phase !== "done" && race.time < most; k++) {
    if (race.phase === "racing") think(k);
    race.step(DT);
  }
  return race;
}
const withBot = (race: Race, skill: number): Race => {
  const d = new Driver(race.me.car, skill, 99);
  return run(race, (k) => {
    if (k % 4) return;
    d.think(4 * DT, race.seen, race.me.seen);
    Object.assign(race.me.input, d.input);
  });
};

test("cars go, stop and turn like the cars they are", () => {
  const quick: number[] = [];
  CARS.forEach((spec, i) => {
    const c = car(i), inp = newInput();
    let t = 0;
    inp.throttle = 1;
    for (; c.speed < 27.78 && t < 15; t += DT) c.step(DT, inp);
    quick.push(t);
    assert.ok(t > 2.3 && t < 8.5, `${spec.name}: 0 to 100 km/h in ${t.toFixed(1)} s`);
    inp.throttle = 0;
    inp.brake = 1;
    const from = c.z;
    for (t = 0; c.speed > 0.4 && t < 9; t += DT) c.step(DT, inp);
    assert.ok(c.z - from > 22 && c.z - from < 41, `${spec.name}: stops from 100 km/h in ${(c.z - from).toFixed(1)} m`);
    const k = car(i, 0, 24, 3), j = newInput();
    j.steer = 1;
    let g = 0;
    for (let n = 0; n < 700; n++) {
      j.throttle = k.speed < 24 ? 0.6 : 0;
      k.step(DT, j);
      if (n >= 400) g += Math.abs(k.gx) / 300;
    }
    assert.ok(g > 0.8 && g < 1.8, `${spec.name}: ${g.toFixed(2)} g in a bend`);
  });
  assert.ok(quick[5] < quick[0] * 0.6, `the best car is far quicker off the line: ${quick.map((q) => q.toFixed(1))}`);
});

test("keys are enough: a tap moves the car a little, and it straightens by itself", () => {
  for (const [i] of CARS.entries()) {
    const c = car(i, 0, 38, 4), inp = newInput();
    inp.throttle = 0.4;
    inp.steer = 1;
    for (let n = 0; n < 24; n++) c.step(DT, inp);
    inp.steer = 0;
    for (let n = 0; n < 144; n++) c.step(DT, inp);
    const settled = c.yaw;
    for (let n = 0; n < 240; n++) c.step(DT, inp);
    assert.ok(Math.abs(settled) > 0.004 && Math.abs(settled) < 0.2, `${CARS[i].name}: a tenth of a second turns it ${(settled * 57.3).toFixed(1)}°`);
    assert.ok(Math.abs(wrapAngle(c.yaw - settled)) < 0.03, `${CARS[i].name}: still turning by ${((c.yaw - settled) * 57.3).toFixed(1)}°`);
  }
});

test("a tap of the handbrake starts a drift that holds, and letting go ends it", () => {
  for (const i of [1, 2, 4]) {
    const c = car(i, 0, 24, 2), inp = newInput();
    inp.throttle = inp.steer = 1;
    inp.handbrake = true;
    for (let n = 0; n < 50; n++) c.step(DT, inp);
    inp.handbrake = false;
    let most = 0;
    for (let n = 0; n < 480; n++) {
      c.step(DT, inp);
      most = Math.max(most, Math.abs(c.angle));
    }
    assert.ok(most > 0.3 && most < 1, `${CARS[i].name}: slides at ${(most * 57.3).toFixed(0)}°`);
    inp.steer = 0;
    for (let n = 0; n < 420; n++) c.step(DT, inp);
    assert.ok(Math.abs(c.angle) < 0.12, `${CARS[i].name}: still ${(c.angle * 57.3).toFixed(0)}° sideways`);
  }
});

test("rain takes grip away", () => {
  const stop = (wet: number) => {
    const c = car(2, wet, 30, 3), inp = newInput();
    inp.brake = 1;
    for (let n = 0; c.speed > 0.4 && n < 3000; n++) c.step(DT, inp);
    return c.z;
  };
  assert.ok(stop(0.9) > stop(0) * 1.2, `${stop(0).toFixed(0)} m dry, ${stop(0.9).toFixed(0)} m wet`);
});

test("ratings climb with the price, and every part is worth having", () => {
  const r = CARS.map((c) => rating(c, STANDARD));
  for (let i = 1; i < r.length; i++) assert.ok(r[i] > r[i - 1], `${CARS[i].name} ${r[i]} after ${r[i - 1]}`);
  for (const c of CARS) {
    assert.ok(rating(c, MOST) > rating(c, STANDARD) + 25, `${c.name} gains from upgrades`);
    assert.ok(asClass(c, MOST).grip > asClass(c, STANDARD).grip);
    for (const part of ["engine", "tyres", "weight", "aero"] as const) assert.ok(rating(c, tuneOf({ engine: 0, tyres: 0, weight: 0, chassis: 0, aero: 0, [part]: STAGES })) >= rating(c, STANDARD), `${part} on ${c.name}`);
  }
  assert.equal(classOf(rating(CARS[0], STANDARD)), "D");
});

test("the first two races can be passed on a keyboard by somebody new", () => {
  for (const e of EVENTS.slice(0, 2)) {
    const race = new Race(e, plainSeat()), hands = new Fingers(race);
    run(race, () => hands.think());
    assert.equal(race.phase, "done", `${e.id}: gets to the end`);
    assert.ok(race.me.place <= e.pass, `${e.id}: came ${race.me.place}`);
    assert.ok(race.rails < 4, `${e.id}: ${race.rails} times into the rail`);
  }
});

test("the later races ask for more than the first car", () => {
  const last = EVENTS.at(-1)!;
  assert.ok(withBot(new Race(last, plainSeat()), 60).me.place > last.pass, "the first car isn't enough");
});

test("rivals drive the course: they finish, on the road, without hitting everything", () => {
  for (const e of [EVENTS[2], EVENTS[8]]) {
    const race = new Race(e, plainSeat(CARS[2]));
    let off = 0;
    const d = new Driver(race.me.car, 70, 99);
    run(race, (k) => {
      if (k % 4 === 0) d.think(4 * DT, race.seen, race.me.seen), Object.assign(race.me.input, d.input);
      for (const q of race.entries) if (q.car.off > 2) off += DT;
      for (const q of race.entries) assert.ok(Number.isFinite(q.car.x + q.car.vz + q.car.yaw + q.car.rpm), `${e.id}: a number got lost`);
    });
    assert.equal(race.phase, "done", e.id);
    assert.equal(race.entries.filter((q) => q.finish === null).length, 0, `${e.id}: all home`);
    assert.ok(off / race.entries.length < 6, `${e.id}: ${off.toFixed(0)} s on the grass`);
  }
});

test("time winds back to exactly where it was, and only so far", () => {
  const race = new Race(EVENTS[1], plainSeat()), d = new Driver(race.me.car, 60, 5), was = new Map<number, [number, number, number, number]>();
  run(race, (k) => {
    if (k % 4 === 0) d.think(4 * DT, race.seen, race.me.seen), Object.assign(race.me.input, d.input);
    const { car: c } = race.me;
    was.set(Math.round(race.time * CAR_HZ), [c.x, c.z, race.entries[0].car.x, race.entries[0].car.z]);
  }, 9);
  const from = race.time;
  assert.ok(race.past > 5);
  for (let i = 0; i < 60; i++) race.wind(true, 1 / 60);
  race.wind(false, 1 / 60);
  assert.ok(from - race.time > 1 && from - race.time < 3, `went back ${(from - race.time).toFixed(1)} s`);
  const then = was.get(Math.round(race.time * CAR_HZ))!, here = [race.me.car.x, race.me.car.z, race.entries[0].car.x, race.entries[0].car.z];
  then.forEach((v, i) => assert.ok(Math.abs(v - here[i]) < 0.6, `${v} then, ${here[i]} now`));
  assert.equal(race.rewinds, 1);
  for (let i = 0; i < 2000; i++) race.wind(true, 1 / 60);
  race.wind(false, 1 / 60);
  assert.ok(from - race.time <= 13, `no further than ${(from - race.time).toFixed(1)} s`);
  withBot(race, 70);
  assert.equal(race.phase, "done", "and the race goes on from there");
  assert.equal(race.marks & 4, 0, "a rewind is not a clean win");
});

test("a car left against the rail is put back on the road", () => {
  const race = new Race(EVENTS[0], plainSeat());
  run(race, () => (race.me.input.throttle = 0), 6);
  const { car: c } = race.me;
  c.put(200, race.track.at(race.track.wallL, 200) - 1, 0);
  c.yaw += Math.PI / 2;
  race.me.input.throttle = 1;
  for (let i = 0; i < CAR_HZ * 8; i++) race.step(DT);
  assert.ok(Math.abs(c.lat) < race.track.spec.half + 1 || c.speed > 5, `lat ${c.lat.toFixed(1)}, ${c.speed.toFixed(1)} m/s`);
});

test("the Gauntlet gets harder and pays more, on a different road each time and each day", () => {
  const legs = [1, 2, 3, 6, 12].map((n) => duelLeg(20000, n));
  for (let i = 1; i < legs.length; i++) assert.ok(legs[i].prize >= legs[i - 1].prize);
  assert.ok(duelEdge(12) > duelEdge(1));
  assert.notDeepEqual(legs[0].circuit, legs[1].circuit);
  assert.notDeepEqual(duelLeg(20001, 1).circuit, legs[0].circuit);
  assert.deepEqual(duelLeg(20000, 3), duelLeg(20000, 3));
  assert.equal(new Race(legs[0], plainSeat()).entries.length, 2);
});

test("a damaged or foreign save still opens the garage", () => {
  for (const raw of [undefined, null, 7, "x", [], { car: "zeppelin", paint: 4, help: {}, level: null, duels: -3, cam: 99, rev: NaN }]) {
    const p = pageRules.parse(raw);
    assert.equal(p.car, "pip");
    assert.ok(HELPS.some((h) => h.id === p.help) && PAINTS.some((q) => q.id === p.paint.fulmar) && p.duels === 0 && p.cam <= 2);
  }
  const a = { ...pageRules.parse({}), rev: 3, duels: 2, car: "tern" as const }, b = { ...pageRules.parse({}), rev: 5, duels: 1 };
  assert.deepEqual([pageRules.merge(a, b).car, pageRules.merge(a, b).duels], ["pip", 2], "newest choice, best score");
  assert.equal(new Set(CARS.flatMap((c) => [1, 2, 3].map((n) => partItem(c.id, "engine", n)))).size, 18);
});
