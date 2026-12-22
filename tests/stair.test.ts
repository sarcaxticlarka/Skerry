import assert from "node:assert/strict";
import { test } from "node:test";
import { FLIGHTS, longStair, stack } from "../src/games/lamp/stair.ts";
import { solve } from "./solver.ts";

for (const f of FLIGHTS) test(`The Long Stair, ${f.id}: climbs to its landing, and the oil is in reach`, () => {
  const level = { ...stack([f]), tide: undefined, chase: undefined };
  // Somewhere to aim for in the long shaft, only to keep the search short
  const via: [number, number][] = f.id === "rotten-shaft" ? [[22, 4], [19.5, 14]] : [], stops: [number, number][] = [[13, 2], ...via, [13, 2 + f.h]];
  const way = { seconds: 0 };
  for (let i = 0; i + 1 < stops.length; i++) {
    const leg = solve(level, stops[i], stops[i + 1], way.seconds, 300000);
    assert.ok(leg, `no way from ${stops[i]} to ${stops[i + 1]}`);
    way.seconds += leg.seconds;
  }
  assert.ok(way.seconds < f.h * 1.2 + 3, `takes ${way.seconds.toFixed(1)} s`);
  if (f.can) assert.ok(solve(level, [13, 2], [f.can[0], 2 + f.can[1] - 0.6], 0, 300000), "oil out of reach");
});

test("the same day gives the same stair, and the next day another", () => {
  assert.deepEqual(longStair(5), longStair(5));
  assert.notDeepEqual(longStair(5).planks, longStair(6).planks);
  assert.ok(longStair(5).size[1] > 600);
});
