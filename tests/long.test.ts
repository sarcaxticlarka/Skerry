import assert from "node:assert/strict";
import { test } from "node:test";
import { firstLeg, longLeg, type LongRun } from "../src/games/rally/long.ts";
import { CRAFT } from "../src/games/roam/craft.ts";
import { RallySim } from "../src/games/rally/sim.ts";
import { STAGES } from "../src/games/rally/levels.ts";
import { driveRally, Hands } from "./drivers.ts";

/** Drives until the clock runs out; returns legs finished and style */
function tour(pace: number, day: number, most = 12): { legs: number; style: number; metres: number } {
  let run: LongRun = firstLeg(day), style = 0, metres = 0;
  for (;;) {
    const sim = new RallySim(longLeg(run.day, run.leg), CRAFT.hopper.spec, run), hands = new Hands();
    while (sim.phase === "countdown" || sim.phase === "driving") {
      driveRally(sim, hands, pace);
      sim.step(1 / 240, hands);
    }
    style += sim.style.total;
    metres += sim.car.s - sim.road.start;
    if (sim.phase !== "finished" || run.leg >= most) return { legs: run.leg - (sim.phase === "finished" ? 0 : 1), style, metres };
    run = { ...run, leg: run.leg + 1, clock: sim.clock };
  }
}

test("the long road never crosses itself, and its gates come in order", () => {
  for (let day = 0; day < 6; day++) for (const leg of [1, 4, 9]) {
    const { road, gates } = new RallySim(longLeg(day, leg), CRAFT.hopper.spec, { ...firstLeg(day), leg });
    assert.ok(gates.length >= 3 && gates.every((g, i) => !i || g.at > gates[i - 1].at));
    for (let i = 0; i < road.n; i += 5) for (let j = i + 40; j < road.n; j += 5) assert.ok(Math.hypot(road.x[i] - road.x[j], road.z[i] - road.z[j]) > 24, `day ${day} leg ${leg}: ${i} meets ${j}`);
  }
});

test("a careful driver sees the second island; a quick one goes much further but not for ever", () => {
  for (const day of [1, 2]) {
    const slow = tour(0.4, day), quick = tour(0.9, day);
    assert.ok(slow.legs >= 1, `careful driver only got ${slow.metres.toFixed(0)} m`);
    assert.ok(quick.metres > slow.metres * 1.5);
    assert.ok(quick.legs < 12);
  }
});

test("every car can finish the first stage in time", () => {
  for (const kind of ["hopper", "mule", "swift"] as const) {
    const sim = new RallySim(STAGES[0], CRAFT[kind].spec), hands = new Hands();
    while (sim.phase === "countdown" || sim.phase === "driving") {
      driveRally(sim, hands, 0.45);
      sim.step(1 / 240, hands);
    }
    assert.equal(sim.phase, "finished", kind);
  }
});
