import assert from "node:assert/strict";
import { test } from "node:test";
import { roamRules } from "../src/games/roam/page.ts";
import { ERRANDS, FLOATS, oddJob } from "../src/games/roam/jobs.ts";
import { Island, PLACES } from "../src/games/roam/map.ts";
import { RoamSim } from "../src/games/roam/sim.ts";
import { RoamBot, run } from "./roam-bot.ts";

// Making the land is the slow part, and nothing in a job changes it
const land = new Island();

test("every place is on dry land, and no glass float is stuck inside something", () => {
  for (const p of Object.values(PLACES)) assert.ok(land.heightAt(p.x, p.z) > 0.3, `${p.name} at ${land.heightAt(p.x, p.z).toFixed(1)} m`);
  FLOATS.forEach(([x, z], i) => assert.ok(!land.hit(x, z, 0.3, land.heightAt(x, z)), `float ${i} is inside something`));
});

test("free roam starts within reach of a car", () => {
  const sim = new RoamSim(land);
  sim.stand(292.4, 135.3, -0.35);
  assert.equal(sim.nearest?.kind, "hopper");
});

for (const e of ERRANDS) test(`${e.name}: can be done in time by driving like a person`, () => {
  const tried = [0.4, 0.55, 0.3].map((care) => {
    const sim = new RoamSim(land), limit = (e.limit ?? 400) + 5;
    sim.begin(e, true);
    return run(sim, new RoamBot(sim, care), limit).end;
  });
  assert.ok(tried.some((t) => t?.won), tried.map((t) => t?.why ?? "still going").join("; "));
});

test("odd jobs never run out, tighten as they go, and can be done", () => {
  let won = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const sim = new RoamSim(land);
    sim.stand(292.4, 135.3, -0.35);
    const job = oddJob(seed, 0, 292, 135);
    const later = oddJob(seed, 8, 292, 135);
    assert.ok(later.pay! > job.pay!);
    // The same journey, later in a run, is on a shorter clock
    if (later.steps.length === job.steps.length) assert.ok(later.limit! < job.limit!);
    sim.riding = sim.crafts[0];
    sim.begin(job, false);
    if (run(sim, new RoamBot(sim, 0.4), job.limit! + 5).end?.won) won++;
  }
  assert.ok(won >= 6, `${won} of 8`);
});

test("a damaged log is mended, and two are joined", () => {
  const bad = roamRules.parse({ floats: [1, 1, -4, "x", 999], jump: Infinity, jobs: -3, paint: { hopper: 99, mule: 1 } });
  assert.deepEqual(bad.floats, [1]);
  assert.deepEqual(bad.paint, { mule: 1 });
  assert.equal(bad.jobs, 0);
  const both = roamRules.merge({ ...bad, floats: [1, 2], jump: 9 }, { ...bad, floats: [2, 3], jump: 14 });
  assert.deepEqual(both.floats, [1, 2, 3]);
  assert.equal(both.jump, 14);
});
