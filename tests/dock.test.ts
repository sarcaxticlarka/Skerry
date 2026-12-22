import assert from "node:assert/strict";
import { test } from "node:test";
import { DOCKS } from "../src/games/cargo/levels.ts";
import { DOCK_HZ, DockSim } from "../src/games/cargo/sim.ts";
import { ALLOWED, shiftShip, startShift, type Shift } from "../src/games/cargo/shift.ts";
import { driveCrane, Hands, planLoad, PLANS } from "./drivers.ts";

for (const level of DOCKS) {
  test(`${level.name}: can be loaded, and the stack stays put`, () => {
    const lost = [PLANS[level.id], planLoad(level)].map((plan) => {
      const sim = new DockSim(level), hands = new Hands();
      while (sim.phase !== "won" && sim.phase !== "lost" && sim.time < 200) {
        driveCrane(sim, hands, plan);
        sim.step(1 / DOCK_HZ, hands);
      }
      return sim.phase === "won" ? sim.lost : 99;
    });
    assert.equal(Math.min(...lost), 0, `lost ${lost.join(" and ")}`);
  });
}

test("an idle ship floats level and nothing drifts", () => {
  const sim = new DockSim(DOCKS[0]), hands = new Hands();
  for (let i = 0; i < DOCK_HZ * 20; i++) sim.step(1 / DOCK_HZ, hands);
  assert.ok(Math.abs(sim.list) < 1, `list ${sim.list}`);
});

/** Loads ship after ship until the night is over */
function night(day: number, most: number): Shift & { grades: string } {
  let s = startShift(day), grades = "";
  while (s.ships < most) {
    const level = shiftShip(s), sim = new DockSim(level, s.chain), hands = new Hands(), plan = planLoad(level);
    while (sim.phase !== "won" && sim.phase !== "lost" && sim.time < 300) {
      driveCrane(sim, hands, plan);
      sim.step(1 / DOCK_HZ, hands);
      if (sim.landed) grades += sim.landed.grade[0];
    }
    s = { ...s, ships: s.ships + 1, lost: s.lost + sim.lost + sim.left, tonnes: s.tonnes + sim.tonnes, care: s.care + sim.care, chain: sim.chain, time: s.time + sim.time };
    grades += sim.phase === "lost" ? "X" : `|`;
    if (sim.phase === "lost" || s.lost > ALLOWED) break;
  }
  return { ...s, grades };
}

test("the night shift can be worked for a good while, but not for ever", () => {
  for (const day of [1, 2, 3, 4]) {
    const s = night(day, 40);
    assert.ok(s.ships >= 3, `only ${s.ships} ships on night ${day}`);
    assert.ok(s.ships < 40);
  }
});

test("cargo lowered all the way down lands softly, and a run of it is worth more each time", () => {
  const sim = new DockSim(DOCKS[0]), hands = new Hands(), got: string[] = [];
  while (sim.phase !== "won" && sim.phase !== "lost" && sim.time < 200) {
    driveCrane(sim, hands, PLANS["flat-calm"]);
    if (sim.phase === "carrying" && sim.current && sim.under(sim.current) > 0.03) hands.pressed.clear();
    sim.step(1 / DOCK_HZ, hands);
    if (sim.landed) got.push(sim.landed.grade);
  }
  assert.ok(got.slice(0, 2).every((g) => g === "soft" || g === "feather"), got.join());
  assert.ok(sim.care >= 15);
});

test("the winch lets a load down without dropping and catching it", () => {
  const sim = new DockSim(DOCKS[0]), hands = new Hands();
  while (sim.phase !== "carrying") sim.step(1 / DOCK_HZ, hands);
  let was = sim.current!.body.vy, jerk = 0;
  hands.held = { down: 1 };
  while (sim.under(sim.current!) > 0.3 && sim.time < 30) {
    sim.step(1 / DOCK_HZ, hands);
    jerk = Math.max(jerk, Math.abs(sim.current!.body.vy - was) * DOCK_HZ);
    was = sim.current!.body.vy;
  }
  assert.ok(jerk < 20, `${jerk.toFixed(1)} m/s²`);
});
