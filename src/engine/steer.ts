import { damp } from "./math.ts";

/**
 * A key is all or nothing, so the hands behind it are drawn in: a tap is a small correction, and holding it soon gives
 * everything. `quick` is for cars that answer faster. Straightening up and changing sides are quicker than turning in, because that is when a player is late.
 */
export function wheel(now: number, want: number, dt: number, quick = 1): number {
  const back = want * now < 0 || Math.abs(want) < Math.abs(now), next = damp(now, want, (back ? 24 : 15) * quick, dt);
  return Math.abs(next - want) < 0.004 ? want : next;
}

/** A stick pushed halfway means a little: fine near the middle, all of it at the edge */
export const stick = (v: number): number => v * (0.55 + 0.45 * v * v);
