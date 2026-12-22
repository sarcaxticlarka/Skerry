import assert from "node:assert/strict";
import { test } from "node:test";
import { TOWERS } from "../src/games/lamp/levels.ts";
import { solve } from "./solver.ts";

type Spot = [number, number];

/**
 * Proves with the real movement code that every lamp leads to the next and every oil can is reachable from one.
 * `via` names places to aim for on a long climb, by leg, only to keep the search short.
 */
export function checkTower(index: number, via: Record<number, Spot[]> = {}): void {
  const level = TOWERS[index], stops = [level.start, ...level.lamps, level.goal] as Spot[];
  test(`${level.name}: can be climbed from start to great lamp`, () => {
    // One climb in one go, so gates, steam and the tide are met at the time you'd really get there
    let t = 0;
    for (let i = 0; i + 1 < stops.length; i++) {
      const points = [stops[i], ...(via[i] ?? []), stops[i + 1]];
      for (let k = 0; k + 1 < points.length; k++) {
        const way = solve(level, points[k], points[k + 1], t, 500000);
        assert.ok(way, `no way from ${points[k]} to ${points[k + 1]} at ${t.toFixed(1)} s`);
        t += way.seconds;
      }
    }
  });
  test(`${level.name}: every oil can is within reach`, () => {
    for (const [x, y] of level.cans) {
      const near = stops.filter((s) => Math.hypot(s[0] - x, s[1] - y) < 22);
      assert.ok(near.some((s) => solve(level, s, [x, y - 0.6], 0, 25000)) || near.some((s) => solve(level, s, [x, y - 0.6], 0, 200000)), `can at ${x},${y}`);
    }
  });
}
