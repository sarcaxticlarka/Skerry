import type { Controls } from "../../engine/input.ts";
import { approach, clamp, lerp, noise2 } from "../../engine/math.ts";
import { CARGO, type CargoKind, type DockLevel } from "./levels.ts";
import { Body, boxShape, polygon, roundShape, World } from "./physics.ts";

export const DOCK_HZ = 120;
export const QUAY_X = -14.5;
export const QUAY_Y = 1.4;
export const RAIL_Y = 15.5;
export const TROLLEY_MAX = 9;
/** How firmly a swing is damped, per second */
const STEADY = 1.8;
const HULL_H = 2.6;
const DRAFT = 1.35;
const WATER = 1.5; // t per m² of side: hulls are deeper across than the cargo they carry
/** Degrees of list that still earn the third mark */
const LEVEL = 2;

export interface Piece {
  kind: CargoKind;
  body: Body;
  state: "waiting" | "hooked" | "dropped" | "aboard" | "lost";
  /** Seconds since it went overboard */
  sunk: number;
  /** Its place in the manifest; a spare takes over the number of the piece it replaces */
  order: number;
  /** Hardest it has been put down, m/s, and whether it is touching anything */
  worst: number;
  touching: boolean;
  /** Seconds at rest since it first touched; -1 once it has been judged */
  rest: number;
  /** Its speed against the ship just before this step */
  fall: number;
}
export type Grade = "feather" | "soft" | "plain" | "hard";
/** How gently a piece was put down. Speeds in m/s */
const GRADES: [Grade, number, number][] = [["feather", 0.75, 10], ["soft", 1.9, 5], ["plain", 3.4, 0]];
export type DockPhase = "fetching" | "carrying" | "settling" | "won" | "lost";

/** Holds a piece on a rope: it can go slack but not stretch */
class Rope {
  body: Body | null = null;
  length = 3;
  ax = 0; ay = 0; avx = 0;
  /** How fast the winch is letting it out, m/s; negative while winding in */
  pay = 0;
  /** Where the hook grips, above the piece's middle */
  grip = 1;
  tension = 0;
  private rx = 0; private ry = 0; private nx = 0; private ny = 1; private mass = 0; private bias = 0; private dt = 1;

  prepare(dt: number): void {
    const b = this.body;
    this.dt = dt;
    if (!b) return;
    this.rx = -Math.sin(b.a) * this.grip;
    this.ry = Math.cos(b.a) * this.grip;
    const dx = this.ax - b.x - this.rx, dy = this.ay - b.y - this.ry, d = Math.hypot(dx, dy) || 1e-6;
    this.nx = dx / d;
    this.ny = dy / d;
    const arm = this.rx * this.ny - this.ry * this.nx;
    this.mass = 1 / (b.im + arm * arm * b.ii);
    // A slack rope lets the load fall just as far as it has slack to give, and then takes the weight without a jerk
    const over = d - this.length;
    this.bias = Math.min(6, over < 0 ? over / dt : over * 14) - this.pay;
    const jn = over < -0.01 ? 0 : this.tension * dt;
    b.impulse(this.nx * jn, this.ny * jn, this.rx, this.ry);
    this.tension = jn;
  }

  solve(): void {
    const b = this.body;
    if (!b) return;
    const vn = (b.vx - b.w * this.ry - this.avx) * this.nx + (b.vy + b.w * this.rx) * this.ny;
    const was = this.tension;
    this.tension = Math.max(0, was + (this.bias - vn) * this.mass);
    const j = this.tension - was;
    b.impulse(this.nx * j, this.ny * j, this.rx, this.ry);
  }

  /** Impulse back to newtons, so the next step can start from it whatever happened between */
  settle(): void {
    this.tension = this.body ? this.tension / this.dt : 0;
  }
}

export class DockSim {
  readonly level: DockLevel;
  readonly world = new World();
  readonly ship: Body;
  readonly pieces: Piece[] = [];
  readonly rope = new Rope();
  phase: DockPhase = "fetching";
  time = 0;
  trolley = -4;
  private trolleyV = 0;
  private hoistV = 0;
  /** The piece on the hook, or being fetched */
  current: Piece | null = null;
  lost = 0;
  capsized = false;
  steady = 0;
  /** Seconds left before the job counts as done */
  readonly holdFor = 2.5;
  windNow = 0;
  clunk = 0;
  splash: Piece | null = null;
  /** Set for one step when a piece has come to rest: how it was put down, what that earned, and how many in a row */
  landed: { grade: Grade; points: number; chain: number; x: number; y: number } | null = null;
  chain = 0;
  care = 0;
  /** Pieces still ashore when she sailed */
  left = 0;
  private wait = 0;
  private ids = 1;
  readonly deckY: number;

  constructor(level: DockLevel, chain = 0) {
    this.level = level;
    this.chain = chain;
    const w = level.deck, top = HULL_H, b = level.bulwark, half = w / 2;
    // Deck, hull below it, and a bulwark each side
    const shapes = [
      polygon([[-half + 0.5, 0], [half - 0.5, 0], [half + 0.35, top], [-half - 0.35, top]]),
      boxShape(0.35, b, -half - 0.175, top + b / 2),
      boxShape(0.35, b, half + 0.175, top + b / 2),
    ];
    const mass = w * DRAFT * WATER * 0.97;
    // The frame's origin sits low down in the ship: ballast is what brings her upright again
    const low = 0.95;
    for (const s of shapes) for (let i = 1; i < s.pts.length; i += 2) s.pts[i] -= low;
    this.ship = new Body(0, shapes, mass, (mass * (w * w + HULL_H * HULL_H)) / 10);
    this.ship.friction = 0.75;
    this.ship.y = low - DRAFT;
    this.deckY = top - low;
    this.world.bodies.push(this.ship);
    this.world.joints.push(this.rope);
    level.manifest.forEach((kind, i) => this.queue(kind, i));
    this.layQuay();
    this.fetch();
  }

  private queue(kind: CargoKind, order: number): void {
    const c = CARGO[kind], area = c.round ? Math.PI * (c.w / 2) ** 2 : c.w * c.h, mass = area * c.density;
    const inertia = c.round ? (mass * (c.w / 2) ** 2) / 2 : (mass * (c.w * c.w + c.h * c.h)) / 12;
    const body = new Body(this.ids++, [c.round ? roundShape(c.w / 2) : boxShape(c.w, c.h)], mass, inertia);
    body.friction = c.friction;
    this.pieces.push({ kind, body, state: "waiting", sunk: 0, order, worst: 0, touching: false, rest: 0, fall: 0 });
  }

  /** Waiting cargo stands in a line on the quay, next piece nearest the ship */
  private layQuay(): void {
    let x = QUAY_X;
    for (const p of this.pieces) {
      if (p.state !== "waiting") continue;
      const c = CARGO[p.kind];
      p.body.x = x - c.w / 2;
      p.body.y = QUAY_Y + c.h / 2;
      p.body.a = 0;
      x -= c.w + 0.5;
    }
  }

  get waiting(): Piece[] {
    return this.pieces.filter((p) => p.state === "waiting");
  }

  private fetch(): void {
    this.current = this.waiting[0] ?? null;
    this.phase = this.current ? "fetching" : "settling";
    this.rope.body = null;
  }

  waterAt(x: number): number {
    const { swell, period } = this.level, t = this.time;
    if (!swell) return 0;
    return swell * (Math.sin((t / period) * 6.283 + x * 0.22) * 0.7 + Math.sin((t / (period * 0.63)) * 6.283 - x * 0.31 + 1) * 0.3);
  }

  /** Ship's list, degrees */
  get list(): number {
    return (this.ship.a * 180) / Math.PI;
  }

  step(dt: number, c: Controls): void {
    this.time += dt;
    this.clunk = 0;
    this.splash = null;
    this.landed = null;
    const { level, rope, ship } = this;
    this.windNow = level.wind + level.gust * noise2(this.time * 0.35, 7.3, 3) * 1.4;
    if (this.phase === "fetching") this.auto(dt);
    else if (this.phase === "carrying") this.manual(dt, c);
    else {
      this.trolleyV = approach(this.trolleyV, 0, dt * 9);
      this.trolley += this.trolleyV * dt;
      c.take("act");
    }
    rope.ax = this.trolley;
    rope.ay = RAIL_Y;
    rope.avx = this.trolleyV;
    rope.pay = this.phase === "carrying" ? this.hoistV : 0;

    this.float(ship, dt);
    for (const p of this.pieces) {
      if (p.state === "waiting" || (p.state === "hooked" && this.phase === "fetching")) continue;
      this.blow(p);
      p.fall = Math.hypot(p.body.vx - ship.vx, p.body.vy - ship.vy);
      if (p.state === "hooked") {
        p.body.w *= Math.exp(-1.6 * dt);
        p.body.vx += (this.trolleyV - p.body.vx) * STEADY * dt; // The crane's own steadying gear: a swing dies while you watch it
      }
      else this.drown(p, dt);
    }
    this.world.step(dt);
    rope.settle();
    for (const p of this.pieces) if (p.state === "dropped" && p.body.hit > p.body.mass * 1.2) this.clunk = Math.max(this.clunk, p.body.hit);
    this.grade(dt);
    this.judge(dt);
  }

  /** Marks each piece once, when it has come to rest aboard, by the hardest knock it took on the way */
  private grade(dt: number): void {
    const s = this.ship;
    for (const p of this.pieces) {
      if (p.rest < 0 || (p.state !== "hooked" && p.state !== "dropped" && p.state !== "aboard") || !p.body.mass) continue;
      const b = p.body, touch = b.hit > 0;
      if (touch && !p.touching) p.worst = Math.max(p.worst, p.fall);
      p.touching = touch;
      if (p.state === "hooked") continue;
      p.rest = touch && p.fall < 0.35 && b.y > s.y ? p.rest + dt : 0;
      if (p.rest < 0.25) continue;
      p.rest = -1;
      const [grade, , worth] = GRADES.find(([, most]) => p.worst <= most) ?? (["hard", 0, 0] as const);
      this.chain = worth ? this.chain + 1 : grade === "hard" ? 0 : this.chain;
      const points = worth * Math.min(5, this.chain);
      this.care += points;
      this.landed = { grade, points, chain: this.chain, x: b.x, y: b.y };
    }
  }

  /** The crane goes back for the next piece by itself; only the interesting part is played */
  private auto(dt: number): void {
    const p = this.current!, c = CARGO[p.kind], { rope } = this;
    this.wait -= dt;
    if (p.state === "waiting") {
      const goal = p.body.x, down = RAIL_Y - (p.body.y + c.h / 2);
      if (this.wait > 0) return;
      const gap = goal - this.trolley;
      this.trolleyV = clamp(gap * 5, -21, 21);
      this.trolley += this.trolleyV * dt;
      rope.length = approach(rope.length, Math.abs(gap) < 3 ? down : 4, dt * 22);
      if (Math.abs(gap) < 0.04 && Math.abs(rope.length - down) < 0.04) {
        p.state = "hooked";
        rope.grip = c.h / 2;
        this.wait = 0.12;
        this.clunk = 0.5;
      }
      return;
    }
    if (this.wait > 0) return;
    rope.length = approach(rope.length, 4.2, dt * 13);
    if (rope.length < 6) {
      this.trolleyV = approach(this.trolleyV, 9, dt * 16);
      this.trolley += this.trolleyV * dt;
    } else this.trolleyV = 0;
    p.body.x = this.trolley;
    p.body.y = RAIL_Y - rope.length - rope.grip;
    if (this.trolley > -9) {
      p.body.vx = this.trolleyV;
      p.body.vy = 0;
      this.world.bodies.push(p.body);
      rope.body = p.body;
      rope.tension = p.body.mass * this.world.gravity;
      this.phase = "carrying";
      this.layQuay();
    }
  }

  private manual(dt: number, c: Controls): void {
    const p = this.current!, { rope } = this;
    const want = (c.value("right") - c.value("left")) * 7.5;
    this.trolleyV = approach(this.trolleyV, want, dt * (Math.abs(want) < Math.abs(this.trolleyV) || want * this.trolleyV <= 0 ? 17 : 13));
    this.trolley += this.trolleyV * dt;
    if (Math.abs(this.trolley) > TROLLEY_MAX + 0.2) {
      this.trolley = Math.sign(this.trolley) * (TROLLEY_MAX + 0.2);
      this.trolleyV = 0;
    }
    // The winch eases off over the last metre, so that a held key can still put something down softly
    const hoist = c.value("down") * lerp(1.5, 5.5, clamp((this.under(p) - 0.25) / 1.3, 0, 1)) - c.value("up") * 5.5;
    this.hoistV = approach(this.hoistV, hoist, dt * (hoist < this.hoistV ? 26 : 9));
    rope.length = clamp(rope.length + this.hoistV * dt, 2.6, 13.6);
    // Lowered onto something: the winch stops rather than paying out slack
    const dist = Math.hypot(rope.ax - p.body.x + Math.sin(p.body.a) * rope.grip, rope.ay - p.body.y - Math.cos(p.body.a) * rope.grip);
    if (rope.length > dist + 0.05) rope.length = dist + 0.05;
    if (c.take("act")) {
      p.state = "dropped";
      this.wait = 0.55;
      this.clunk = 0.4;
      this.hoistV = 0;
      this.fetch();
    } else if (p.body.y < -1.5) {
      p.state = "dropped"; // Dunked on the hook: it's gone
      this.fetch();
    }
  }

  /** Height of the nearest thing straight below a piece */
  floor(p: Piece): number {
    const half = CARGO[p.kind].w / 2 - 0.05, { x } = p.body;
    let top = Math.abs(x - this.ship.x) > this.level.deck / 2 ? 0 : this.ship.y + this.deckY;
    for (const o of this.pieces) if (o !== p && (o.state === "dropped" || o.state === "aboard") && o.body.x0 < x + half && o.body.x1 > x - half) top = Math.max(top, o.body.y1);
    return top;
  }
  /** Clear air below a piece, metres */
  under(p: Piece): number {
    return Math.max(0, p.body.y - CARGO[p.kind].h / 2 - this.floor(p));
  }

  private blow(p: Piece): void {
    const c = CARGO[p.kind], b = p.body;
    if (b.y < 0) return;
    // Sheltered behind the bulwarks and by weight: only light, exposed things really move
    const open = p.state === "aboard" ? 0.25 : 1;
    b.fx += (this.windNow / 1000) * c.h * 9 * open;
    b.fx -= b.vx * 0.02 * c.h;
  }

  /** Buoyancy, column by column along the hull, so an uneven load or a passing wave really does tilt her */
  private float(s: Body, _dt: number): void {
    const half = this.level.deck / 2, n = 14, dx = (half * 2) / n, c = Math.cos(s.a), si = Math.sin(s.a);
    for (let i = 0; i < n; i++) {
      const lx = -half + (i + 0.5) * dx, ly = -0.95;
      const rx = lx * c - ly * si, ry = lx * si + ly * c;
      const deep = clamp(this.waterAt(s.x + rx) - (s.y + ry), 0, HULL_H);
      if (deep <= 0) continue;
      const vy = s.vy + s.w * rx;
      const f = deep * dx * WATER * this.world.gravity - vy * dx * 2.6;
      s.fy += f;
      s.tq += rx * f;
    }
    // Mooring lines, and the ballast's righting moment
    s.fx += -s.x * 9 - s.vx * 9;
    s.tq += -s.a * s.mass * 14 * this.level.ballast - s.w * s.mass * 9;
  }

  private drown(p: Piece, dt: number): void {
    const b = p.body, depth = this.waterAt(b.x) - b.y;
    if (depth <= -0.2) return;
    const overSide = Math.abs(b.x - this.ship.x) > this.level.deck / 2 - 0.2 || b.y < this.ship.y - 0.3;
    if (!overSide) return;
    if (p.sunk === 0) {
      this.splash = p;
      p.state = "lost";
      this.lost++;
      // A spare comes out onto the quay
      if (this.lost <= this.level.spare) {
        this.queue(p.kind, p.order);
        this.layQuay();
        if (this.phase === "settling") this.fetch();
      }
    }
    p.sunk += dt;
    b.fy += b.mass * this.world.gravity * 0.75;
    b.vx *= Math.exp(-3 * dt);
    b.vy *= Math.exp(-2 * dt);
    b.w *= Math.exp(-2 * dt);
  }

  private judge(dt: number): void {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i];
      if (p.state === "lost" && p.sunk > 2.2) {
        this.pieces.splice(i, 1);
        const k = this.world.bodies.indexOf(p.body);
        if (k >= 0) this.world.bodies.splice(k, 1);
      }
    }
    if (this.phase === "won" || this.phase === "lost") return;
    this.capsized = Math.abs(this.list) > 32;
    if (this.capsized || this.lost > this.level.spare) {
      this.phase = "lost";
      return;
    }
    const s = this.ship;
    let still = this.phase === "settling";
    for (const p of this.pieces) {
      if (p.state !== "dropped" && p.state !== "aboard") continue;
      const b = p.body, rx = b.x - s.x, ry = b.y - s.y;
      const calm = Math.hypot(b.vx - s.vx + s.w * ry, b.vy - s.vy - s.w * rx) < 0.3 && Math.abs(b.w - s.w) < 0.3;
      if (calm && b.y > s.y) p.state = "aboard";
      else if (!calm) still = false;
    }
    const { sails } = this.level;
    if (sails !== undefined && this.time >= sails && this.phase !== "settling") {
      // She goes without whatever isn't on deck
      this.left = this.pieces.filter((p) => p.state === "waiting" || p.state === "hooked").length;
      this.rope.body = null;
      for (const p of this.pieces) if (p.state === "hooked") p.state = "waiting";
      this.phase = "won";
      return;
    }
    this.steady = still ? this.steady + dt : 0;
    if (this.steady >= this.holdFor) this.phase = "won";
  }

  get loaded(): number {
    return this.pieces.filter((p) => p.state === "aboard").length;
  }
  /** Tonnes on deck */
  get tonnes(): number {
    return this.pieces.reduce((a, p) => a + (p.state === "aboard" || p.state === "dropped" ? p.body.mass : 0), 0);
  }
  get total(): number {
    return this.level.manifest.length;
  }
  get marks(): number {
    if (this.phase !== "won") return 0;
    return 1 | (this.lost === 0 ? 2 : 0) | (Math.abs(this.list) <= LEVEL ? 4 : 0);
  }
}
