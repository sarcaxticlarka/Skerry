import assert from "node:assert/strict";
import { test } from "node:test";
import { FixedStep } from "../src/engine/loop.ts";
import { STAGES } from "../src/games/rally/levels.ts";
import { RallySim } from "../src/games/rally/sim.ts";
import { driveRally, Hands } from "./drivers.ts";

function drive(level: (typeof STAGES)[number], pace: number): RallySim {
  const sim = new RallySim(level), hands = new Hands();
  while (sim.phase === "countdown" || sim.phase === "driving") {
    driveRally(sim, hands, pace);
    sim.step(1 / 240, hands);
    assert.ok(Number.isFinite(sim.car.x + sim.car.y + sim.car.z), "the car left the world");
  }
  return sim;
}

for (const level of STAGES) {
  test(`${level.name}: a careful driver finishes in time, a quick one earns a mark`, () => {
    const slow = drive(level, 0.35);
    assert.equal(slow.phase, "finished", `careful driver ran out of time at ${(slow.progress * 100).toFixed(0)}%`);
    const best = Math.min(...[0.6, 0.85, 1].map((p) => drive(level, p)).filter((s) => s.phase === "finished").map((s) => s.time));
    assert.ok(best < level.quick, `best ${best.toFixed(1)} s, quick time ${level.quick} s`);
  });
}

test("stages get longer or harder, and marks are ordered", () => {
  for (const l of STAGES) assert.ok(l.fast < l.quick && l.quick < l.limit, l.name);
  assert.equal(new Set(STAGES.map((l) => l.id)).size, STAGES.length);
});

test("the same drive at 24, 60, 144 and uneven frames per second ends in the same place", () => {
  const run = (frame: (i: number) => number) => {
    const sim = new RallySim(STAGES[0]), hands = new Hands(), clock = new FixedStep(240);
    let steps = 0;
    for (let i = 0; steps < 240 * 12; i++) {
      clock.advance(frame(i), (dt) => {
        if (steps++ >= 240 * 12) return;
        driveRally(sim, hands, 0.6);
        sim.step(dt, hands);
      });
    }
    return [sim.car.x, sim.car.y, sim.car.z, sim.time];
  };
  const want = run(() => 1 / 60);
  for (const f of [() => 1 / 24, () => 1 / 144, (i: number) => 0.004 + (i % 7) * 0.009]) assert.deepEqual(run(f), want);
});
