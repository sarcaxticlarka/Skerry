/**
 * A small 2D rigid-body solver for stacking: convex shapes, sequential impulses, warm starting.
 *
 * Contacts remember their impulses from one step to the next (matched by which edge and corner made them), which is
 * what lets a tall stack come to rest instead of jittering. Everything runs at a fixed 120 Hz.
 */
export interface Shape {
  /** Counter-clockwise corners, in the body's own frame */
  pts: Float64Array;
  /** Outward normal of each edge */
  nrm: Float64Array;
  /** World-space copies, refreshed every step */
  wp: Float64Array;
  wn: Float64Array;
}

export class Body {
  x = 0; y = 0; a = 0;
  vx = 0; vy = 0; w = 0;
  fx = 0; fy = 0; tq = 0;
  im: number;
  ii: number;
  mass: number;
  friction = 0.6;
  shapes: Shape[];
  x0 = 0; x1 = 0; y0 = 0; y1 = 0;
  /** Largest contact impulse this step, for sounds */
  hit = 0;
  readonly id: number;

  constructor(id: number, shapes: Shape[], mass: number, inertia: number) {
    this.id = id;
    this.shapes = shapes;
    this.mass = mass;
    this.im = 1 / mass;
    this.ii = 1 / inertia;
  }

  sync(): void {
    const c = Math.cos(this.a), s = Math.sin(this.a);
    this.x0 = this.y0 = Infinity;
    this.x1 = this.y1 = -Infinity;
    for (const sh of this.shapes) {
      for (let i = 0; i < sh.pts.length; i += 2) {
        const px = sh.pts[i], py = sh.pts[i + 1], nx = sh.nrm[i], ny = sh.nrm[i + 1];
        const x = (sh.wp[i] = this.x + px * c - py * s), y = (sh.wp[i + 1] = this.y + px * s + py * c);
        sh.wn[i] = nx * c - ny * s;
        sh.wn[i + 1] = nx * s + ny * c;
        if (x < this.x0) this.x0 = x;
        if (x > this.x1) this.x1 = x;
        if (y < this.y0) this.y0 = y;
        if (y > this.y1) this.y1 = y;
      }
    }
  }

  impulse(jx: number, jy: number, rx: number, ry: number): void {
    this.vx += jx * this.im;
    this.vy += jy * this.im;
    this.w += (rx * jy - ry * jx) * this.ii;
  }
}

export function polygon(points: [number, number][]): Shape {
  const n = points.length, pts = new Float64Array(points.flat()), nrm = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [ax, ay] = points[i], [bx, by] = points[(i + 1) % n], l = Math.hypot(bx - ax, by - ay);
    nrm[i * 2] = (by - ay) / l;
    nrm[i * 2 + 1] = -(bx - ax) / l;
  }
  return { pts, nrm, wp: new Float64Array(n * 2), wn: new Float64Array(n * 2) };
}
export const boxShape = (w: number, h: number, x = 0, y = 0): Shape =>
  polygon([[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]]);
export const roundShape = (r: number, sides = 14): Shape =>
  polygon(Array.from({ length: sides }, (_, i) => [Math.cos((i / sides) * Math.PI * 2) * r, Math.sin((i / sides) * Math.PI * 2) * r]));

interface Contact {
  key: number;
  a: Body;
  b: Body;
  x: number; y: number;
  nx: number; ny: number;
  depth: number;
  jn: number; jt: number;
  mn: number; mt: number;
  bias: number;
}

const SLOP = 0.006;
const best = { depth: 0, edge: 0 };

/** Deepest-penetration edge of `p` against `q`; positive depth means they are apart */
function separation(p: Shape, q: Shape): void {
  best.depth = -Infinity;
  for (let i = 0; i < p.wn.length; i += 2) {
    const nx = p.wn[i], ny = p.wn[i + 1];
    let min = Infinity;
    for (let k = 0; k < q.wp.length; k += 2) min = Math.min(min, (q.wp[k] - p.wp[i]) * nx + (q.wp[k + 1] - p.wp[i + 1]) * ny);
    if (min > best.depth) {
      best.depth = min;
      best.edge = i;
    }
    if (min > 0) return;
  }
}

export class World {
  readonly bodies: Body[] = [];
  gravity = 9.8;
  /** Extra constraints solved along with the contacts (the crane's rope) */
  joints: { prepare(dt: number): void; solve(): void }[] = [];
  private contacts: Contact[] = [];
  private old = new Map<number, Contact>();

  step(dt: number): void {
    for (const b of this.bodies) {
      b.vx += b.fx * b.im * dt;
      b.vy += (b.fy * b.im - this.gravity) * dt;
      b.w += b.tq * b.ii * dt;
      b.fx = b.fy = b.tq = b.hit = 0;
      b.sync();
    }
    this.old.clear();
    for (const c of this.contacts) this.old.set(c.key, c);
    this.contacts = [];
    for (let i = 0; i < this.bodies.length; i++) {
      for (let j = i + 1; j < this.bodies.length; j++) {
        const a = this.bodies[i], b = this.bodies[j];
        if (a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0) continue;
        for (let s = 0; s < a.shapes.length; s++) for (let t = 0; t < b.shapes.length; t++) this.collide(a, b, s, t);
      }
    }
    for (const c of this.contacts) this.prepare(c, dt);
    for (const j of this.joints) j.prepare(dt);
    for (let k = 0; k < 14; k++) {
      for (const j of this.joints) j.solve();
      for (const c of this.contacts) this.solve(c);
    }
    for (const c of this.contacts) {
      c.a.hit = Math.max(c.a.hit, c.jn);
      c.b.hit = Math.max(c.b.hit, c.jn);
    }
    for (const b of this.bodies) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.w * dt;
    }
  }

  touching(a: Body, b: Body): boolean {
    return this.contacts.some((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
  }

  private collide(a: Body, b: Body, si: number, ti: number): void {
    const p = a.shapes[si], q = b.shapes[ti];
    separation(p, q);
    if (best.depth > 0) return;
    const dp = best.depth, ep = best.edge;
    separation(q, p);
    if (best.depth > 0) return;
    // A slight preference for the first shape keeps the choice from flickering between equal edges
    const flip = best.depth > dp + 0.004;
    const ref = flip ? q : p, inc = flip ? p : q, e = flip ? best.edge : ep;
    const nx = ref.wn[e], ny = ref.wn[e + 1];
    let f = 0, low = Infinity;
    for (let i = 0; i < inc.wn.length; i += 2) {
      const d = inc.wn[i] * nx + inc.wn[i + 1] * ny;
      if (d < low) {
        low = d;
        f = i;
      }
    }
    // The other shape's facing edge, cut to the width of this one
    const n = inc.wp.length, g = (f + 2) % n, m = ref.wp.length, e2 = (e + 2) % m;
    let ax = inc.wp[f], ay = inc.wp[f + 1], bx = inc.wp[g], by = inc.wp[g + 1];
    const tx = -ny, ty = nx;
    const lo = ref.wp[e] * tx + ref.wp[e + 1] * ty, hi = ref.wp[e2] * tx + ref.wp[e2 + 1] * ty;
    const from = Math.min(lo, hi), to = Math.max(lo, hi);
    const ta = ax * tx + ay * ty, tb = bx * tx + by * ty;
    const cut = (limit: number, below: boolean): boolean => {
      const pa = ax * tx + ay * ty - limit, pb = bx * tx + by * ty - limit;
      const outA = below ? pa < 0 : pa > 0, outB = below ? pb < 0 : pb > 0;
      if (outA && outB) return false;
      if (outA || outB) {
        const k = pa / (pa - pb), x = ax + (bx - ax) * k, y = ay + (by - ay) * k;
        if (outA) {
          ax = x;
          ay = y;
        } else {
          bx = x;
          by = y;
        }
      }
      return true;
    };
    if (Math.max(ta, tb) < from || Math.min(ta, tb) > to || !cut(from, true) || !cut(to, false)) return;
    const base = (((((a.id * 64 + b.id) * 8 + si) * 8 + ti) * 2 + (flip ? 1 : 0)) * 32 + e / 2) * 32 + f / 2;
    const s = flip ? -1 : 1;
    for (let k = 0; k < 2; k++) {
      const x = k ? bx : ax, y = k ? by : ay;
      const depth = (x - ref.wp[e]) * nx + (y - ref.wp[e + 1]) * ny;
      if (depth > 0) continue;
      const key = base * 2 + k, was = this.old.get(key);
      this.contacts.push({ key, a, b, x, y, nx: nx * s, ny: ny * s, depth: -depth, jn: was?.jn ?? 0, jt: was?.jt ?? 0, mn: 0, mt: 0, bias: 0 });
    }
  }

  private prepare(c: Contact, dt: number): void {
    const { a, b, nx, ny } = c;
    const ax = c.x - a.x, ay = c.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    const an = ax * ny - ay * nx, bn = bx * ny - by * nx, at = ax * nx + ay * ny, bt = bx * nx + by * ny;
    c.mn = 1 / (a.im + b.im + an * an * a.ii + bn * bn * b.ii);
    c.mt = 1 / (a.im + b.im + at * at * a.ii + bt * bt * b.ii);
    c.bias = Math.min(1.6, (0.16 / dt) * Math.max(0, c.depth - SLOP));
    const jx = nx * c.jn - ny * c.jt, jy = ny * c.jn + nx * c.jt;
    a.impulse(-jx, -jy, ax, ay);
    b.impulse(jx, jy, bx, by);
  }

  private solve(c: Contact): void {
    const { a, b, nx, ny } = c;
    const ax = c.x - a.x, ay = c.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    let dx = b.vx - b.w * by - a.vx + a.w * ay, dy = b.vy + b.w * bx - a.vy - a.w * ax;
    const jt0 = c.jt, max = Math.sqrt(a.friction * b.friction) * c.jn;
    c.jt = Math.max(-max, Math.min(max, jt0 - (dx * -ny + dy * nx) * c.mt));
    let jx = -ny * (c.jt - jt0), jy = nx * (c.jt - jt0);
    a.impulse(-jx, -jy, ax, ay);
    b.impulse(jx, jy, bx, by);
    dx = b.vx - b.w * by - a.vx + a.w * ay;
    dy = b.vy + b.w * bx - a.vy - a.w * ax;
    const jn0 = c.jn;
    c.jn = Math.max(0, jn0 + (c.bias - dx * nx - dy * ny) * c.mn);
    jx = nx * (c.jn - jn0);
    jy = ny * (c.jn - jn0);
    a.impulse(-jx, -jy, ax, ay);
    b.impulse(jx, jy, bx, by);
  }
}
