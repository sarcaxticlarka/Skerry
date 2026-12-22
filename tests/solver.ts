import type { Spot, TowerLevel } from "../src/games/lamp/levels.ts";
import { cloneState, LAMP_HZ, newState, SOLID, stepTower, TowerMap, type Pad, type TowerState } from "../src/games/lamp/sim.ts";

const HOLD = 9; // Steps per decision: about 13 decisions a second, slower than a person's thumbs
const ACTIONS: { dir: number; jump: boolean }[] = [-1, 0, 1].flatMap((dir) => [{ dir, jump: false }, { dir, jump: true }]);

interface Node {
  s: TowerState;
  from: Node | null;
  act: number;
  held: boolean;
  g: number;
}

/**
 * Finds a way from `from` to within reach of `to`, using the real rules and only inputs a player has.
 * Weighted A*: the estimate is the walking distance through open tiles.
 */
export function solve(level: TowerLevel, from: Spot, to: Spot, startT = 0, limit = 250000): { seconds: number; inputs: number[] } | null {
  const map = new TowerMap(level), { w, h } = map;
  const far = new Float32Array(w * h).fill(1e6), queue: number[] = [];
  const tx = Math.floor(to[0]), ty = Math.floor(to[1]);
  far[ty * w + tx] = 0;
  queue.push(ty * w + tx);
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q], x = c % w, y = (c - x) / w;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || map.tile(nx, ny) === SOLID) continue;
      const n = ny * w + nx;
      if (far[n] > far[c] + 1) {
        far[n] = far[c] + 1;
        queue.push(n);
      }
    }
  }
  const est = (s: TowerState) => far[Math.min(h - 1, Math.max(0, Math.floor(s.p.y + 0.3))) * w + Math.min(w - 1, Math.max(0, Math.floor(s.p.x)))];
  const buckets: Node[][] = [];
  let low = 0;
  const push = (n: Node) => {
    const f = Math.floor((n.g / LAMP_HZ) * 22 + est(n.s) * 3);
    (buckets[f] ??= []).push(n);
    low = Math.min(low, f);
  };
  const seen = new Set<string>();
  const first = newState(map, from);
  first.t = startT;
  push({ s: first, from: null, act: 0, held: false, g: 0 });
  const moving = !!(level.movers || level.vents || level.tide || level.wind?.some((k) => k.period));
  for (let tries = 0; tries < limit; tries++) {
    while (low < buckets.length && !buckets[low]?.length) low++;
    const n = buckets[low]?.pop();
    if (!n) return null;
    for (let a = 0; a < ACTIONS.length; a++) {
      const { dir, jump } = ACTIONS[a], s = cloneState(n.s);
      let dead = false, there = false;
      const pad: Pad = { dir, jump, pressed: jump && !n.held, down: false };
      for (let k = 0; k < HOLD && !dead && !there; k++) {
        stepTower(map, s, pad, 1 / LAMP_HZ, (e) => void (dead ||= e === "die"));
        pad.pressed = false;
        there = Math.abs(s.p.x - to[0]) < 0.7 && Math.abs(s.p.y - to[1]) < 1;
      }
      if (dead) continue;
      const next: Node = { s, from: n, act: a, held: jump, g: n.g + HOLD };
      if (there) {
        const inputs: number[] = [];
        for (let k: Node | null = next; k?.from; k = k.from) inputs.unshift(k.act);
        return { seconds: next.g / LAMP_HZ, inputs };
      }
      const p = s.p;
      const key = `${Math.round(p.x * 3)},${Math.round(p.y * 3)},${Math.round(p.vx / 4)},${Math.round(p.vy / 5)},${jump ? 1 : 0}${p.ground ? 1 : 0},${s.boards.map((b) => (b < 0 ? 1 : 0)).join("")},${moving ? Math.floor(s.t * 3) % 60 : 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      push(next);
    }
  }
  return null;
}
