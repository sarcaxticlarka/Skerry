import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "three";
import { FixedStep } from "../src/engine/loop.ts";
import { Bike, BIKE_HZ, type BikeInput } from "../src/games/climb/bike.ts";
import { TRAILS, type TrailLevel } from "../src/games/climb/levels.ts";
import { climbLeg, firstClimb, type ClimbRun } from "../src/games/climb/long.ts";
import { ClimbSim } from "../src/games/climb/sim.ts";
import { Trail } from "../src/games/climb/trail.ts";
import { cloudsBelow, hangingTown } from "../src/games/climb/town.ts";
import { ClimbHands, Hands } from "./drivers.ts";

function ride(level: TrailLevel, skill: number, run: ClimbRun | null = null): ClimbSim {
  const sim = new ClimbSim(level, run), hands = new ClimbHands(sim, skill);
  while (sim.phase === "countdown" || sim.phase === "riding") {
    hands.think(1 / BIKE_HZ);
    sim.step(1 / BIKE_HZ, hands);
    assert.ok(Number.isFinite(sim.bike.x + sim.bike.y + sim.bike.z), "the bicycle left the world");
  }
  return sim;
}
const HILL = TRAILS.find((l) => l.id === "harbour-hill")!;
const input = (o: Partial<BikeInput> = {}): BikeInput => ({ pedal: 0, brake: 0, steer: 0, sprint: false, hop: false, ...o });

for (const level of TRAILS) test(`${level.name}: a careful rider gets there, a good one earns the time and stays on`, () => {
  assert.equal(ride(level, 0.25).phase, "finished", "the careful rider ran out of time");
  const good = [0.6, 0.85, 1].map((k) => ride(level, k));
  assert.ok(good.every((s) => s.phase === "finished"));
  assert.ok(good.some((s) => s.time <= level.fast), `best ${Math.min(...good.map((s) => s.time)).toFixed(1)} s, fast ${level.fast} s`);
  assert.ok(good.some((s) => s.bike.offs === 0), "nobody stayed on");
});

test("trails never run into themselves, and the ground between them is never a wall", () => {
  assert.equal(new Set(TRAILS.map((l) => l.id)).size, TRAILS.length);
  for (const level of TRAILS) {
    assert.ok(level.fast < level.limit, level.name);
    const t = new Trail(level), far = Math.round(60 / (t.finish / t.n)) || 60;
    for (let i = 0; i < t.n; i += 4) for (let j = i + far; j < t.n; j += 4) {
      assert.ok(Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]) > level.width + 8, `${level.name}: ${i} meets ${j}`);
    }
  }
});

test("a bicycle brakes hard, stays put, and never rolls away backwards", () => {
  const trail = new Trail(HILL), bike = new Bike(trail);
  bike.place(trail.start);
  for (let i = 0; i < BIKE_HZ * 7; i++) bike.step(1 / BIKE_HZ, input({ pedal: 1 }));
  assert.ok(bike.v > 6, `only ${bike.v.toFixed(1)} m/s after seven seconds`);
  const from = bike.s, v = bike.v;
  let t = 0;
  for (; bike.v > 0.05 && t < 6; t += 1 / BIKE_HZ) bike.step(1 / BIKE_HZ, input({ brake: 1 }));
  assert.ok(bike.s - from < (v * v) / 9 + 1, `${(bike.s - from).toFixed(1)} m to stop from ${v.toFixed(1)} m/s`);
  const at = bike.s;
  for (let i = 0; i < BIKE_HZ * 3; i++) bike.step(1 / BIKE_HZ, input({ brake: 1 }));
  assert.ok(Math.abs(bike.s - at) < 0.2, "crept with the brakes on");
});

test("a trunk is hopped over, or fallen over", () => {
  const level = TRAILS.find((l) => new Trail(l).logs.length)!, meet = (hop: boolean) => {
    const trail = new Trail(level), bike = new Bike(trail), log = trail.logs[0];
    bike.place(log - 14);
    bike.v = 9;
    for (let i = 0; i < BIKE_HZ * 3 && bike.s < log + 4 && !bike.offs; i++) bike.step(1 / BIKE_HZ, input({ pedal: 0.6, hop: hop && log - bike.s - 0.6 < bike.v * 0.24 && log > bike.s }));
    return bike.offs;
  };
  assert.equal(meet(true), 0);
  assert.equal(meet(false), 1);
});

test("a ride left at a cairn is taken up there, and nonsense in a save starts it again", () => {
  const level = TRAILS.find((l) => !l.riders && new Trail(l).cairns.length)!, first = new ClimbSim(level), hands = new ClimbHands(first, 0.8);
  while (!first.cairn) (hands.think(1 / BIKE_HZ), first.step(1 / BIKE_HZ, hands));
  const back = new ClimbSim(level, null, first.snapshot());
  assert.ok(Math.abs(back.bike.s - first.trail.cairns[0]) < 0.01 && back.time === first.time && back.cairn === 1);
  for (const cairn of [99, -1, "x", null]) assert.equal(new ClimbSim(level, null, { cairn, time: "?" }).bike.s, first.trail.start);
});

test("the long climb goes on for a good while, but not for ever, and a better rider gets higher", () => {
  const climb = (skill: number): { leg: number; up: number } => {
    let run = firstClimb(3);
    for (;;) {
      const sim = ride({ ...climbLeg(run.day, run.leg) }, skill, run);
      if (sim.phase !== "finished" || run.leg > 20) return { leg: run.leg, up: run.up + sim.up };
      run = { ...run, leg: run.leg + 1, up: run.up + sim.up, legs: sim.bike.legs, time: run.time + sim.time };
    }
  };
  const low = climb(0.3), high = climb(0.9);
  assert.ok(low.leg >= 3 && high.leg <= 20, `${low.leg} and ${high.leg} stretches`);
  assert.ok(high.up > low.up);
});

test("the same ride at 24, 60 and 144 frames a second ends in the same place", () => {
  const run = (frame: number) => {
    const sim = new ClimbSim(HILL), hands = new Hands(), clock = new FixedStep(BIKE_HZ);
    for (let steps = 0; steps < BIKE_HZ * 12; ) clock.advance(frame, (dt) => {
      if (steps++ >= BIKE_HZ * 12) return;
      hands.held = { up: 1, left: Math.sin(steps / 90) > 0.8 ? 1 : 0 };
      sim.step(dt, hands);
    });
    return [sim.bike.x, sim.bike.y, sim.bike.z, sim.time];
  };
  assert.deepEqual(run(1 / 24), run(1 / 60));
  assert.deepEqual(run(1 / 144), run(1 / 60));
});

test("a ridge has air beside it, and the line itself is never cut away", () => {
  const ridges = TRAILS.filter((l) => l.sides);
  assert.ok(ridges.length >= 5);
  for (const level of ridges) {
    const t = new Trail(level);
    let sheer = 0, n = 0;
    for (let s = t.start; s < t.finish; s += 6) {
      const p = t.at(s);
      for (const off of [-1, 0, 1]) assert.ok(Math.abs(t.beside(s, off * (level.width / 2)).y - p.y) < 0.8, `${level.name}: the path is broken at ${s} m`);
      n++;
      if (Math.min(t.beside(s, 38).y, t.beside(s, -38).y) < p.y - 25) sheer++;
    }
    assert.ok(sheer / n > 0.6, `${level.name}: a drop beside only ${Math.round((sheer / n) * 100)}% of it`);
  }
});

test("the town overhead leaves room to ride under, jumps and all", () => {
  for (const level of TRAILS.filter((l) => l.town)) {
    const t = new Trail(level), town = hangingTown(t, 1, false), m = new THREE.Matrix4(), box = new THREE.Box3();
    let low = Infinity, near = 0;
    const check = () => {
      for (let i = 0; i < t.n; i += 2) {
        const x = Math.max(box.min.x - t.x[i], 0, t.x[i] - box.max.x), z = Math.max(box.min.z - t.z[i], 0, t.z[i] - box.max.z);
        if (x * x + z * z > 100) continue;
        near++;
        low = Math.min(low, box.min.y - t.y[i]);
      }
    };
    for (const o of town.children) {
      if (!(o instanceof THREE.InstancedMesh)) continue;
      o.geometry.computeBoundingBox();
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        box.copy(o.geometry.boundingBox!).applyMatrix4(m);
        check();
      }
    }
    assert.ok(near > 50, `${level.name}: nothing overhead`);
    assert.ok(low > 9, `${level.name}: a roof ${low.toFixed(1)} m above the path`);
    assert.ok(cloudsBelow(t).count > 10);
  }
});
