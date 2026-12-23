import type { Controls } from "../../engine/input.ts";
import { approach, clamp } from "../../engine/math.ts";
import type { Mover, Spot, TowerLevel, Vent, Wind } from "./levels.ts";

/**
 * The platformer's rules: a kinematic character, not a rigid body. Every number here is about feel.
 *
 * - Falling is heavier than rising, and letting go of jump cuts the rise, so height is in the player's hands.
 * - A jump pressed just before landing still counts (buffer), and so does one just after leaving a ledge (coyote time).
 * - Clipping a ceiling's corner slides you round it instead of stopping you dead.
 *
 * 120 Hz, and the whole state is one plain object, so tests can copy it and search ahead.
 */
export const LAMP_HZ = 120;
export const HALF = 0.31;
export const TALL = 1.2;
const RUN = 7.6;
const GROUND_ACC = 85;
const AIR_ACC = 52;
/** Turning round, or stopping, is quicker than setting off */
const TURN = 1.5;
const RISE_G = 38;
const FALL_G = 56;
const JUMP_V = 14.6;
const CUT = 0.42;
const MAX_FALL = 19;
const SLIDE = 3.4;
const WALL_X = 8.2;
const WALL_Y = 13.4;
const SPRING_V = 22.5;
const COYOTE = 0.09;
const BUFFER = 0.12;
/** Under the open brolly: how fast you sink, and for how long it holds before you have to land */
const FLOAT = 2.5;
export const FLOAT_T = 1.3;
const CRUMBLE_T = 0.42;
const CRUMBLE_BACK = 2.6;

export const EMPTY = 0, SOLID = 1, PLANK = 2, SPIKE = 3, CRUMBLE = 4, SPRING = 5;

export interface Player {
  x: number; y: number; vx: number; vy: number;
  face: 1 | -1;
  ground: boolean;
  /** Which mover is underfoot, -1 for none */
  ride: number;
  /** -1 / 1 while touching a wall on that side */
  wall: -1 | 0 | 1;
  coyote: number; buffer: number; wallGrace: number; wallSide: -1 | 0 | 1;
  /** Seconds during which a wall jump overrides steering */
  kick: number;
  rising: boolean; held: boolean; drop: number;
  /** Jump was pressed in mid-air and is still down, for how long, whether the brolly is up, and what is left of it */
  want: boolean; press: number; open: boolean; float: number;
}
export interface TowerState {
  t: number;
  p: Player;
  /** Seconds each board has been broken or stood on: >0 cracking, <0 gone */
  boards: number[];
  tide: number;
  dead: number;
  phase: "playing" | "won" | "over";
}
export type LampEvent = "jump" | "walljump" | "land" | "spring" | "die" | "lamp" | "can" | "crack" | "win" | "respawn" | "open";

export class TowerMap {
  readonly level: TowerLevel;
  readonly w: number;
  readonly h: number;
  readonly tiles: Uint8Array;
  /** Board index by tile, -1 elsewhere */
  readonly boardAt: Int16Array;
  readonly boards: Spot[] = [];

  constructor(level: TowerLevel) {
    this.level = level;
    [this.w, this.h] = level.size;
    this.tiles = new Uint8Array(this.w * this.h);
    this.boardAt = new Int16Array(this.w * this.h).fill(-1);
    const put = (x: number, y: number, w: number, h: number, v: number) => {
      for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.tiles[j * this.w + i] = v;
    };
    for (const [x, y, w, h] of level.solid) put(x, y, w, h, SOLID);
    for (const [x, y, w] of level.planks ?? []) put(x, y, w, 1, PLANK);
    for (const [x, y, w] of level.spikes ?? []) put(x, y, w, 1, SPIKE);
    for (const [x, y] of level.springs ?? []) put(x, y, 1, 1, SPRING);
    for (const [x, y, w] of level.crumble ?? []) {
      put(x, y, w, 1, CRUMBLE);
      for (let i = x; i < x + w; i++) {
        this.boardAt[y * this.w + i] = this.boards.length;
        this.boards.push([i, y]);
      }
    }
  }

  tile(x: number, y: number): number {
    if (x < 0 || x >= this.w) return SOLID;
    if (y < 0 || y >= this.h) return EMPTY;
    return this.tiles[y * this.w + x];
  }
}

export function moverAt(m: Mover, t: number): Spot {
  const k = (1 - Math.cos((t / m.period + (m.phase ?? 0)) * Math.PI * 2)) / 2;
  return [m.at[0] + m.by[0] * k, m.at[1] + m.by[1] * k];
}
/** 1 blowing, 0..1 warming up in the half second before, 0 quiet */
export function ventAt(v: Vent, t: number): number {
  const c = (t / v.period + (v.phase ?? 0)) % 1, s = c * v.period;
  if (s < v.on) return 1;
  return clamp((s - (v.period - 0.55)) / 0.55, 0, 0.99);
}
export const windOn = (w: Wind, t: number): boolean => !w.period || (t / w.period) % 1 < 0.6;

export function newState(map: TowerMap, at: Spot): TowerState {
  return {
    t: 0, boards: map.boards.map(() => 0), tide: at[1] - 9, dead: 0, phase: "playing",
    p: { x: at[0], y: at[1], vx: 0, vy: 0, face: 1, ground: true, ride: -1, wall: 0, coyote: 0, buffer: 0, wallGrace: 0, wallSide: 0, kick: 0, rising: false, held: false, drop: 0, want: false, press: 0, open: false, float: FLOAT_T },
  };
}
export const cloneState = (s: TowerState): TowerState => ({ ...s, p: { ...s.p }, boards: s.boards.slice() });

export interface Pad {
  dir: number;
  jump: boolean;
  pressed: boolean;
  down: boolean;
}

/** One step of the rules. Pure apart from `s`, and it reports what happened through `emit`. */
export function stepTower(map: TowerMap, s: TowerState, pad: Pad, dt: number, emit: (e: LampEvent) => void): void {
  const { level } = map, p = s.p;
  const before = s.t;
  s.t += dt;
  for (let i = 0; i < s.boards.length; i++) {
    if (s.boards[i] > 0) {
      s.boards[i] += dt;
      if (s.boards[i] > CRUMBLE_T) s.boards[i] = -CRUMBLE_BACK;
    } else if (s.boards[i] < 0) {
      s.boards[i] = Math.min(0, s.boards[i] + dt);
      // Never grow back round the player
      if (s.boards[i] === 0) {
        const [bx, by] = map.boards[i];
        if (p.x + HALF > bx && p.x - HALF < bx + 1 && p.y < by + 1 && p.y + TALL > by) s.boards[i] = -0.1;
      }
    }
  }
  if (level.chase) s.tide += (p.y - s.tide > 15 ? 5 : level.tide! + Math.min(1.25, p.y * 0.0042)) * dt;
  else if (level.tide) s.tide += level.tide * dt;

  const solid = (x: number, y: number): boolean => {
    const v = map.tile(x, y);
    return v === SOLID || (v === CRUMBLE && s.boards[map.boardAt[y * map.w + x]] >= 0);
  };

  // Steering, with the wind added to what the legs ask for
  let blow = 0, lift = false;
  for (const w of level.wind ?? []) {
    const [bx, by, bw, bh] = w.box;
    if (p.x < bx || p.x > bx + bw || p.y < by || p.y > by + bh || !windOn(w, s.t)) continue;
    blow += w.x * (p.ground ? 0.35 : 1);
    if (w.up) lift = true;
  }
  if (p.open) blow *= 1.5;
  p.kick = Math.max(0, p.kick - dt);
  const acc = (p.ground ? GROUND_ACC : AIR_ACC) * (p.kick > 0 ? 0.12 : 1);
  const to = pad.dir * RUN + blow, turning = p.kick <= 0 && (pad.dir * p.vx < 0 || (!pad.dir && p.ground));
  p.vx = approach(p.vx, to, acc * (turning ? TURN : 1) * dt);
  if (pad.dir) p.face = pad.dir > 0 ? 1 : -1;

  // Jumping
  p.buffer = pad.pressed ? BUFFER : p.buffer - dt;
  p.coyote = p.ground ? COYOTE : p.coyote - dt;
  p.wallGrace -= dt;
  p.drop -= dt;
  if (pad.down && p.ground && pad.pressed) {
    p.drop = 0.16;
    p.buffer = 0;
    p.coyote = 0;
  }
  if (p.buffer > 0) {
    if (p.coyote > 0) {
      p.vy = JUMP_V;
      if (p.ride >= 0) {
        const m = level.movers![p.ride], a = moverAt(m, before), b = moverAt(m, s.t);
        p.vy += clamp((b[1] - a[1]) / dt, 0, 4);
      }
      p.rising = true;
      p.buffer = p.coyote = 0;
      p.ground = false;
      emit("jump");
    } else if (p.wallGrace > 0) {
      p.vy = WALL_Y;
      p.vx = -p.wallSide * WALL_X;
      p.face = p.wallSide > 0 ? -1 : 1;
      p.kick = 0.14;
      p.rising = true;
      p.buffer = p.wallGrace = 0;
      emit("walljump");
    } else if (pad.pressed && !p.ground) {
      p.want = true;
      p.press = 0;
    }
  }
  // A second press in the air, held, puts the brolly up. A quick tap just before landing is still only a jump
  if (p.ground) p.float = FLOAT_T;
  p.want &&= pad.jump && !p.ground && !p.wall;
  p.press += dt;
  const up = p.want && p.press > 0.09 && p.vy < 2 && p.float > 0;
  if (up && !p.open) emit("open");
  p.open = up;
  if (p.rising && (!pad.jump || p.vy <= 0)) {
    if (p.vy > 0) p.vy *= CUT;
    p.rising = false;
  }
  p.vy -= (p.vy > 0 ? RISE_G : FALL_G) * dt;
  if (p.open) {
    p.float -= dt;
    if (p.vy < -FLOAT) p.vy = approach(p.vy, -FLOAT, 130 * dt);
  }
  if (lift) p.vy = Math.min(p.vy + (p.vy < 9 ? 105 * dt : 0), Math.max(9, p.vy));
  p.vy = Math.max(p.vy, -MAX_FALL);
  if (p.wall && pad.dir === p.wall && p.vy < -SLIDE) p.vy = approach(p.vy, -SLIDE, 120 * dt);

  // Riding a platform carries you with it
  if (p.ride >= 0) {
    const m = level.movers![p.ride], a = moverAt(m, before), b = moverAt(m, s.t);
    p.x += b[0] - a[0];
    p.y = b[1] + 1;
  }

  // Sideways
  p.x += p.vx * dt;
  p.wall = 0;
  const y0 = Math.floor(p.y + 0.02), y1 = Math.floor(p.y + TALL - 0.02);
  for (const side of [-1, 1] as const) {
    const tx = Math.floor(p.x + side * (HALF + 0.015));
    let hit = false;
    for (let y = y0; y <= y1; y++) hit ||= solid(tx, y);
    if (!hit) continue;
    p.x = side > 0 ? Math.min(p.x, tx - HALF - 0.01) : Math.max(p.x, tx + 1 + HALF + 0.01);
    if (p.vx * side > 0) p.vx = 0;
    if (!p.ground) {
      p.wall = side;
      p.wallSide = side;
      p.wallGrace = 0.1;
    }
  }

  // Up and down
  const feet = p.y, was = p.ground;
  p.y += p.vy * dt;
  p.ground = false;
  p.ride = -1;
  const x0 = Math.floor(p.x - HALF), x1 = Math.floor(p.x + HALF);
  if (p.vy <= 0) {
    const fall = -p.vy;
    const ty = Math.floor(p.y - 0.001);
    for (let x = x0; x <= x1; x++) {
      const v = map.tile(x, ty), top = ty + 1;
      const floor = solid(x, ty) || (v === PLANK && feet >= top - 0.02 && p.drop <= 0);
      if (v === SPRING && feet >= ty + 0.4 && p.y < ty + 0.55) {
        p.vy = SPRING_V;
        p.y = ty + 0.56;
        p.rising = false;
        emit("spring");
        return;
      }
      if (!floor) continue;
      p.y = top;
      p.vy = 0;
      p.ground = true;
      const b = ty >= 0 && x >= 0 && x < map.w ? map.boardAt[ty * map.w + x] : -1;
      if (b >= 0 && s.boards[b] === 0) {
        s.boards[b] = dt;
        emit("crack");
      }
    }
    if (!p.ground && p.drop <= 0) {
      (level.movers ?? []).forEach((m, i) => {
        const a = moverAt(m, before), b = moverAt(m, s.t);
        if (p.x + HALF < b[0] || p.x - HALF > b[0] + m.w) return;
        if (feet >= a[1] + 1 - 0.06 && p.y <= b[1] + 1 + 0.02) {
          p.y = b[1] + 1;
          p.vy = 0;
          p.ground = true;
          p.ride = i;
        }
      });
    }
    if (p.ground && !was && fall > 5) emit("land");
  } else {
    const ty = Math.floor(p.y + TALL);
    let left = false, right = false, mid = false;
    for (let x = x0; x <= x1; x++) {
      if (!solid(x, ty)) continue;
      if (x + 1 <= p.x + 0.02) left = true;
      else if (x >= p.x - 0.02) right = true;
      else mid = true;
    }
    if (mid || (left && right)) {
      p.y = ty - TALL - 0.001;
      p.vy = 0;
    } else if (left) p.x = Math.floor(p.x - HALF) + 1 + HALF + 0.01;
    else if (right) p.x = Math.floor(p.x + HALF) - HALF - 0.01;
  }

  // Things that end a run
  let hurt = p.y < -1.2 || (level.tide !== undefined && p.y < s.tide - 0.3);
  const my = Math.floor(p.y + 0.1);
  for (let x = Math.floor(p.x - HALF + 0.1); x <= Math.floor(p.x + HALF - 0.1); x++) if (map.tile(x, my) === SPIKE && p.y < my + 0.55) hurt = true;
  for (const v of level.vents ?? []) {
    if (ventAt(v, s.t) === 1 && Math.abs(p.x - v.at[0] - 0.5) < 0.34 + HALF && p.y < v.at[1] + v.h && p.y + TALL > v.at[1]) hurt = true;
  }
  if (hurt) {
    s.dead = 0.55;
    emit("die");
    return;
  }
  if (Math.abs(p.x - level.goal[0]) < 1 && Math.abs(p.y - level.goal[1]) < 1.4) {
    s.phase = "won";
    emit("win");
  }
}

/** A whole attempt: checkpoints, oil cans, falls and the clock on top of the rules */
export class LampSim {
  readonly map: TowerMap;
  state: TowerState;
  time = 0;
  falls = 0;
  readonly lit: boolean[];
  readonly got: boolean[];
  /** Lamp to come back to, -1 for the start */
  last = -1;
  private readonly pad: Pad = { dir: 0, jump: false, pressed: false, down: false };
  private readonly emit: (e: LampEvent) => void;

  constructor(level: TowerLevel, emit: (e: LampEvent) => void, resume?: Record<string, unknown> | null) {
    this.map = new TowerMap(level);
    this.emit = emit;
    this.lit = level.lamps.map(() => false);
    this.got = level.cans.map(() => false);
    if (resume) {
      // Saved by an earlier visit, so nothing in it is trusted
      const last = resume.last, time = resume.time, falls = resume.falls;
      if (Number.isInteger(last) && (last as number) >= 0 && (last as number) < level.lamps.length && typeof time === "number" && time > 0) {
        this.last = last as number;
        this.time = time;
        this.falls = typeof falls === "number" ? falls : 0;
        const flags = (v: unknown, into: boolean[]) => Array.isArray(v) && into.forEach((_, i) => (into[i] = v[i] === true));
        flags(resume.lit, this.lit);
        flags(resume.got, this.got);
      }
    }
    this.state = newState(this.map, this.home());
  }

  private home(): Spot {
    const { level } = this.map;
    return this.last < 0 ? level.start : level.lamps[this.last];
  }

  snapshot(): Record<string, unknown> {
    return { last: this.last, time: this.time, falls: this.falls, lit: this.lit, got: this.got };
  }

  step(dt: number, c: Controls): void {
    const { state: s, pad, map } = this;
    if (s.phase !== "playing") {
      s.t += dt;
      return;
    }
    if (this.time > 0 || c.value("left") || c.value("right") || c.value("act") || c.value("up")) this.time += dt; // The clock starts with your first move
    const reset = c.take("reset");
    if (s.dead > 0) {
      s.dead -= dt;
      s.t += dt;
      c.take("act");
      if (s.dead <= 0) {
        if (map.level.chase) s.phase = "over";
        else this.respawn();
      }
      return;
    }
    if (reset) {
      s.dead = 0.3;
      this.falls++;
      this.emit("die");
      return;
    }
    const x = c.value("right") - c.value("left");
    pad.dir = Math.abs(x) < 0.25 ? 0 : clamp(x * 1.25, -1, 1);
    pad.jump = c.value("act") > 0.3 || c.value("up") > 0.6;
    const act = c.take("act"), up = c.take("up");
    pad.pressed = act || up;
    pad.down = c.value("down") > 0.5;
    // Down alone also drops through planks
    if (pad.down && s.p.ground) pad.pressed = true;
    stepTower(map, s, pad, dt, (e) => {
      if (e === "die") this.falls++;
      this.emit(e);
    });
    const p = s.p, { level } = map;
    if (p.ground) this.best = Math.max(this.best, Math.floor(p.y - level.start[1]));
    level.lamps.forEach(([lx, ly], i) => {
      if (this.lit[i] || Math.abs(p.x - lx) > 0.8 || Math.abs(p.y - ly) > 1.3) return;
      this.lit[i] = true;
      this.last = i;
      if (level.chase) s.tide -= 6;
      this.emit("lamp");
    });
    level.cans.forEach(([cx, cy], i) => {
      if (this.got[i] || Math.abs(p.x - cx) > 0.75 || Math.abs(p.y + 0.6 - cy) > 0.95) return;
      this.got[i] = true;
      this.emit("can");
    });
  }

  /** Metres climbed: the highest place stood on, not jumped to */
  best = 0;
  private respawn(): void {
    const t = this.state.t;
    this.state = newState(this.map, this.home());
    this.state.t = t;
    this.emit("respawn");
  }

  get marks(): number {
    if (this.state.phase !== "won") return 0;
    return 1 | (this.got.every(Boolean) ? 2 : 0) | (this.time <= this.map.level.quick ? 4 : 0);
  }
}
