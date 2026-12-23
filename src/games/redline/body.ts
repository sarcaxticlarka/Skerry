import * as THREE from "three";
import { Kit } from "../../engine/kit.ts";
import { clamp01, lerp } from "../../engine/math.ts";
import type { CarSpec, Finish } from "./cars.ts";
import { SHAPES, type Line, type Shape } from "./shapes.ts";

/** A smooth curve through points that never overshoots them */
function through(line: Line): (z: number) => number {
  const p = [...line].sort((a, b) => a[0] - b[0]), n = p.length, d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  return (z) => {
    if (z <= p[0][0]) return p[0][1];
    if (z >= p[n - 1][0]) return p[n - 1][1];
    let i = 0;
    while (z > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], t = (z - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}
/** The same for a run of (x, y) points, by share of the way along */
function along(p: Line, t: number): [number, number] {
  const f = clamp01(t) * (p.length - 1), i = Math.min(p.length - 2, Math.floor(f)), u = f - i, at = (j: number) => p[Math.max(0, Math.min(p.length - 1, j))];
  const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
  const q = (k: 0 | 1) => 0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u * u * u);
  return [q(0), q(1)];
}

type Surface = (z: number, t: number) => [number, number];

/** Panels, drawn as a skin over one half of the car and mirrored. Normals come from the surface itself, so arches cut into it leave no mark on the shading */
class Skin {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly idx: number[] = [];
  /** On the cabin, how far round from the waist to the middle of the roof; -1 elsewhere */
  private readonly round: number[] = [];

  sheet(f: Surface, rows: { z: number; from: number }[], cols: number, range: [number, number], cabin = false): void {
    for (const side of [1, -1]) {
      const base = this.pos.length / 3;
      for (const { z, from } of rows) for (let c = 0; c <= cols; c++) {
        const t = lerp(from, 1, c / cols), [x, y] = f(z, t), e = 0.012, za = Math.min(range[1], z + e), zb = Math.max(range[0], z - e), ta = Math.min(1, t + e), tb = Math.max(0, t - e);
        const [ax, ay] = f(za, t), [bx, by] = f(zb, t), [cx, cy] = f(z, ta), [dx, dy] = f(z, tb);
        const ux = ax - bx, uy = ay - by, uz = za - zb, vx = cx - dx, vy = cy - dy;
        // Out of the car is along(v) x along(u), given x to the side, y up and z forward
        let nx = vy * uz, ny = -vx * uz, nz = vx * uy - vy * ux;
        if (t > 0.999) nx = 0;
        const l = Math.hypot(nx, ny, nz) || 1;
        this.pos.push(x * side, y, z);
        this.round.push(cabin ? t : -1);
        this.nor.push((nx / l) * side, ny / l, nz / l);
      }
      for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < cols; c++) {
        const a = base + r * (cols + 1) + c, b = a + cols + 1;
        if (side > 0) this.idx.push(a, b, a + 1, a + 1, b, b + 1);
        else this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  /** Closes an end with a slightly rounded face */
  cap(f: Surface, z: number, dir: number, cols: number): void {
    const base = this.pos.length / 3, wide = 8;
    for (let c = 0; c <= cols; c++) {
      const [x, y] = f(z, c / cols);
      for (let k = 0; k <= wide; k++) {
        const s = (k / wide) * 2 - 1;
        this.pos.push(x * s, y, z + dir * 0.03 * (1 - s * s) * Math.sin((Math.PI * c) / cols));
        this.round.push(-1);
        const l = Math.hypot(s * 0.5, 1, 0.1);
        this.nor.push((s * 0.5) / l, 0.1 / l, dir / l);
      }
    }
    for (let c = 0; c < cols; c++) for (let k = 0; k < wide; k++) {
      const a = base + c * (wide + 1) + k, b = a + wide + 1;
      if (dir > 0) this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      else this.idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("aRound", new THREE.Float32BufferAttribute(this.round, 1));
    g.setIndex(this.idx);
    return g;
  }
}

// ── The drawing on the skin ────────────────────────────────────────────

/** Where each view of the car lies in the drawing: side, top, front, back, as x, y, w, h in shares of it */
const ATLAS = 1024, VIEW_Z = 5.4, VIEW_Y = 1.6, VIEW_X = 2.2;
const PARTS = { side: [0, 0, 1, 0.3], top: [0, 0.3, 1, 0.4], front: [0, 0.7, 0.5, 0.3], back: [0.5, 0.7, 0.5, 0.3] } as const;
const GLASS = "#ff0000", TRIM = "#00ff00", LAMP = "#0000ff", PLATE = "#ffffff";
/** The plate's letters, as strokes in a unit box: R L 0 7 */
const LETTERS: Line[] = [[[0, 0], [0, 1], [1, 1], [1, 0.5], [0, 0.5], [1, 0]], [[0, 1], [0, 0], [1, 0]], [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]], [[0, 1], [1, 1], [0.35, 0]]];

/** Windows, lamps, grilles and shut lines, drawn once per car: red is glass, green is black trim, blue is a lamp */
function drawing(s: Shape, spec: CarSpec): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = ATLAS;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, ATLAS, ATLAS);
  const view = (name: keyof typeof PARTS, u: (a: number) => number, v: (b: number) => number, draw: (path: (l: Line, close?: boolean) => void) => void) => {
    const [x, y, w, h] = PARTS[name].map((k) => k * ATLAS);
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    draw((l, close = true) => {
      g.beginPath();
      l.forEach(([a, b], i) => (i ? g.lineTo : g.moveTo).call(g, x + u(a) * w, y + v(b) * h));
      if (close) g.closePath();
    });
    g.restore();
  };
  const fill = (color: string) => ((g.fillStyle = color), g.fill()), line = (w: number, color = TRIM, a = 0.85) => ((g.strokeStyle = color), (g.lineWidth = w), (g.globalAlpha = a), g.stroke(), (g.globalAlpha = 1));
  const Z = (z: number) => z / VIEW_Z + 0.5, Y = (y: number) => 1 - y / VIEW_Y, X = (x: number) => x / VIEW_X + 0.5;
  const deck = through(s.deck), { a, b, radius } = spec, mid = (p: Line) => p.reduce((t, q) => [t[0] + q[0] / p.length, t[1] + q[1] / p.length], [0, 0]);
  g.lineJoin = g.lineCap = "round";
  view("side", Z, Y, (path) => {
    path([[3, 0], [3, 0.245], [-3, 0.265], [-3, 0]]), fill(TRIM);
    for (const w of s.glass) {
      const [mz, my] = mid(w);
      path(w.map(([z, y]) => [mz + (z - mz) * 1.05, my + (y - my) * 1.12])), fill(TRIM), line(4, TRIM, 1);
      path(w), fill(GLASS), line(3, GLASS, 1);
    }
    s.doors.forEach((z, i) => {
      const up = deck(z) + 0.02, lean = i ? -0.03 : 0.05;
      path([[z + lean, 0.3], [z, 0.62], [z + (i ? 0.02 : 0), up]], false), line(2.2);
      if (i) path([[z + 0.1, up - 0.13], [z + 0.27, up - 0.125]], false), line(5, TRIM, 0.75);
    });
    path([[s.doors[0] + 0.05, 0.3], [s.doors.at(-1)! - 0.03, 0.3]], false), line(2.2);
    if (s.gill) path(s.gill), fill(TRIM);
    // The front wing's own shut line, and a lamp on it
    path([[s.doors[0] + 0.02, deck(s.doors[0]) - 0.02], [a + radius + 0.12, deck(a) - 0.05], [s.nose - 0.2, deck(s.nose - 0.25) - 0.07]], false), line(1.8, TRIM, 0.6);
    path([[a - radius - 0.16, 0.66], [a - radius - 0.06, 0.665], [a - radius - 0.06, 0.645], [a - radius - 0.16, 0.64]]), fill(LAMP);
    for (const z of [s.nose - 0.16, s.tail + 0.14]) path([[z - 0.07, 0.5], [z + 0.07, 0.5], [z + 0.07, 0.475], [z - 0.07, 0.475]]), fill(LAMP);
    // The tail lamps run round the corner
    const edge = s.back.filter(([x]) => x > Math.max(...s.back.map((p) => p[0])) - 0.06).map((p) => p[1]), hi = Math.max(...edge), lo = Math.min(...edge);
    path([[s.tail - 0.05, hi + 0.012], [s.tail + 0.21, hi], [s.tail + 0.16, lo], [s.tail - 0.05, lo - 0.012]]), fill(TRIM);
    path([[s.tail - 0.05, hi], [s.tail + 0.18, hi - 0.01], [s.tail + 0.14, lo + 0.01], [s.tail - 0.05, lo]]), fill(LAMP);
    if (spec.id === "pip" || spec.id === "gannet") path([[-b + 0.08, 0.86], [-b - 0.1, 0.86], [-b - 0.1, 0.74], [-b + 0.08, 0.74]]), line(1.5, TRIM, 0.6);
  });
  const roof = through(s.roof), half = through(s.plan), at = (y: number, from: number, to: number) => {
    for (let k = 0; k <= 80; k++) if (roof(lerp(from, to, k / 80)) >= y) return lerp(from, to, k / 80);
    return to;
  };
  const front = s.roof[0][0], rear = s.roof.at(-1)![0], peak = Math.max(...s.roof.map((p) => p[1])), low = roof(front) + 0.02;
  view("top", Z, (x) => x / VIEW_X + 0.5, (path) => {
    // Windscreen, back window and the lines of the bonnet and boot
    const w0 = at(low, front, 0), w1 = at(lerp(low, peak, 0.86), front, 0), r1 = at(lerp(roof(rear), peak, 0.84), rear, 0), r0 = rear + 0.05, wide = half(front) - 0.1;
    path([[w0 + 0.015, wide + 0.02], [w1 - 0.02, s.top - 0.03], [w1 - 0.05, 0], [w1 - 0.02, -s.top + 0.03], [w0 + 0.015, -wide - 0.02]]), fill(TRIM);
    path([[w0, wide - 0.04], [w1, s.top - 0.08], [w1 - 0.02, 0], [w1, -s.top + 0.08], [w0, -wide + 0.04]]), fill(GLASS);
    path([[r1 + 0.02, s.top - 0.05], [r0 - 0.02, s.top + 0.06], [r0 - 0.02, -s.top - 0.06], [r1 + 0.02, -s.top + 0.05]]), fill(TRIM);
    path([[r1, s.top - 0.1], [r0, s.top], [r0, -s.top], [r1, -s.top + 0.1]]), fill(GLASS);
    for (const k of [1, -1]) {
      path([[front + 0.03, k * (wide - 0.02)], [a, k * (half(a) - 0.13)], [s.nose - 0.22, k * (half(s.nose - 0.3) - 0.14)]], false), line(2.2, TRIM, 0.8);
      path([[a + 0.1, k * 0.36], [front + 0.2, k * 0.44]], false), line(1.6, TRIM, 0.25);
      path([[w0 + 0.03, k * 0.06], [w0 - 0.06, k * 0.06 - 0.5 * k]], false), line(3);
      if (s.wing !== "tall" || spec.id === "gannet") path([[rear - 0.02, k * (s.top + 0.12)], [s.tail + 0.06, k * (half(s.tail + 0.2) - 0.08)]], false), line(2.2, TRIM, 0.8);
    }
    path([[s.nose - 0.2, half(s.nose - 0.3) - 0.14], [s.nose - 0.14, 0], [s.nose - 0.2, -half(s.nose - 0.3) + 0.14]], false), line(2.2, TRIM, 0.8);
    // On a low nose the lamps lie in the top of the wings
    if (s.gill) for (const k of [1, -1]) {
      const lay = (l: Line, grow = 1): Line => {
        const m = mid(l);
        return l.map(([px, py]) => {
          const x = m[0] + (px - m[0]) * grow, y = m[1] + (py - m[1]) * grow;
          let z = s.nose - 0.02;
          while (z > a && (deck(z) - 0.03 < y || half(z) < x + 0.05)) z -= 0.01;
          return [z, x * k];
        });
      };
      path(lay(s.head, 1.12)), fill(TRIM), line(4, TRIM, 1);
      path(lay(s.brow)), fill(LAMP), line(3, LAMP, 1);
    }
    // Mid-engined: slats over the engine
    if (s.gill) for (let i = 0; i < 5; i++) path([[rear + 0.5 - i * 0.12, 0.34], [rear + 0.5 - i * 0.12, -0.34]], false), line(7, TRIM, 1);
    if (spec.id === "gannet") path([[1.0, 0.2], [0.98, -0.2], [1.25, -0.16], [1.27, 0.16]]), fill(TRIM);
    if (spec.id === "bulwark") for (const k of [1, -1]) path([[1.5, k * 0.2], [0.85, k * 0.22], [0.85, k * 0.34], [1.45, k * 0.3]]), fill(TRIM);
    if (spec.id === "skua" || spec.id === "fulmar") for (const k of [1, -1]) path([[1.95, k * 0.14], [1.6, k * 0.12], [1.66, k * 0.46], [1.88, k * 0.42]]), fill(TRIM);
  });
  const both = (l: Line, k: number): Line => l.map(([x, y]) => [x * k, y]);
  view("front", X, Y, (path) => {
    path([[-2, 0], [2, 0], [2, 0.235], [-2, 0.235]]), fill(TRIM);
    for (const k of [1, -1]) {
      for (const m of s.mouths) path(both(m, k)), fill(TRIM), line(3, TRIM, 1);
      const [mx, my] = mid(s.head);
      path(both(s.head.map(([x, y]) => [mx + (x - mx) * 1.05, my + (y - my) * 1.16]), k)), fill(TRIM);
      // Dark inside, with two lenses and a bright brow
      for (const f of [0.3, 0.68]) {
        const l = Math.min(...s.head.map((p) => p[0])), r = Math.max(...s.head.map((p) => p[0])), x = lerp(l, r, f), tall = (Math.max(...s.head.map((p) => p[1])) - Math.min(...s.head.map((p) => p[1]))) * 0.24, y = lerp(my - 0.012, my + 0.012, f), q: Line = [];
        for (let i = 0; i < 14; i++) q.push([x + Math.cos(i * 0.449) * tall * 1.1, y + Math.sin(i * 0.449) * tall]);
        path(both(q, k)), fill(LAMP);
      }
      path(both(s.brow, k)), fill(LAMP);
    }
    path([[-0.05, deck(s.nose) - 0.03], [0.05, deck(s.nose) - 0.03], [0.05, deck(s.nose) - 0.07], [-0.05, deck(s.nose) - 0.07]]), line(2, TRIM, 0.5);
  });
  view("back", X, Y, (path) => {
    path([[-2, 0], [2, 0], [2, 0.36], [0.62, 0.36], [0.5, 0.42], [-0.5, 0.42], [-0.62, 0.36], [-2, 0.36]]), fill(TRIM);
    if (s.gill) path([[-0.7, 0.5], [0.7, 0.5], [0.66, 0.7], [-0.66, 0.7]]), fill(TRIM);
    for (const k of [1, -1]) {
      const [mx, my] = mid(s.back);
      path(both(s.back.map(([x, y]) => [mx + (x - mx) * 1.05, my + (y - my) * 1.2]), k)), fill(TRIM);
      path(both(s.back, k)), fill(LAMP);
      const l = Math.min(...s.back.map((p) => p[0])), r = Math.max(...s.back.map((p) => p[0]));
      if (r - l > 0.3 && !s.bar) for (let i = 1; i < 4; i++) path(both([[lerp(l, r, i / 4), Math.min(...s.back.map((p) => p[1])) + 0.008], [lerp(l, r, i / 4), Math.max(...s.back.map((p) => p[1])) - 0.012]], k), false), line(4, TRIM, 1);
    }
    if (s.bar) path([[-0.5, s.bar[0]], [0.5, s.bar[0]], [0.5, s.bar[1]], [-0.5, s.bar[1]]]), fill(LAMP);
    path([[-0.27, 0.665], [0.27, 0.665], [0.27, 0.545], [-0.27, 0.545]]), fill(TRIM);
    path([[-0.25, 0.655], [0.25, 0.655], [0.25, 0.555], [-0.25, 0.555]]), fill(PLATE);
    // Seen from behind, x runs the other way
    LETTERS.forEach((l, i) => (path(l.map(([x, y]) => [0.2 - i * 0.105 - (i > 1 ? 0.035 : 0) - x * 0.058, 0.574 + y * 0.062]), false), line(5, TRIM, 1)));
  });
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Lit from outside: how bright each car's lamps are, and what moves over its paint */
export interface PaintUniforms { uHead: { value: number }; uTail: { value: number }; uColor: { value: THREE.Color }; uLive: { value: THREE.Texture | null }; uMirror: { value: number }; uWet: { value: number }; uLamp: { value: THREE.Vector4 } }

function paintwork(map: THREE.Texture, color: number, finish: Finish): { mat: THREE.MeshPhysicalMaterial; u: PaintUniforms } {
  const u: PaintUniforms = { uHead: { value: 0 }, uTail: { value: 0.2 }, uColor: { value: new THREE.Color(color) }, uLive: { value: null }, uMirror: { value: 0 }, uWet: { value: 0 }, uLamp: { value: new THREE.Vector4() } };
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, clearcoat: finish === "matt" ? 0.15 : 1, clearcoatRoughness: finish === "matt" ? 0.5 : 0.03, roughness: finish === "gloss" ? 0.45 : finish === "metal" ? 0.36 : 0.62, metalness: finish === "gloss" ? 0 : finish === "metal" ? 0.62 : 0.3, side: THREE.DoubleSide });
  const v4 = (p: readonly number[]) => `vec4(${p.map((n) => n.toFixed(4)).join(",")})`;
  mat.defines = { ...mat.defines, METAL: finish === "metal" ? 1 : 0 };
  mat.customProgramCacheKey = () => `redline-paint-${finish}`;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u, { uMap: { value: map } });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aRound; varying float vRound; varying vec3 vP, vNo;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = position; vNo = normal; vRound = aRound;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", /* glsl */ `#include <common>
      varying vec3 vP, vNo; varying float vRound; uniform sampler2D uMap; uniform samplerCube uLive; uniform vec3 uColor; uniform float uHead, uTail, uMirror, uWet; uniform vec4 uLamp;
      float hashP(vec3 p){ p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
      vec2 spot(vec4 r, vec2 q){ return r.xy + clamp(q, 0.002, 0.998) * r.zw; }`)
      .replace("#include <color_fragment>", /* glsl */ `
      vec3 an = abs(vNo);
      vec2 zy = vec2(vP.z / ${VIEW_Z.toFixed(2)} + 0.5, 1.0 - vP.y / ${VIEW_Y.toFixed(2)}), at;
      float ends = step(max(an.x * 0.92, an.y * 0.8), an.z), over = step(an.x * 1.05, an.y) * (1.0 - ends);
      // The cabin leans in so far that only the way round it tells its side windows from its windscreen
      if (vRound >= 0.0) (ends = 0.0), (over = step(0.44, vRound));
      vec2 xy = vec2(vP.x / ${VIEW_X.toFixed(2)} + 0.5, zy.y);
      vec2 a0 = spot(${v4(PARTS.side)}, zy), a1 = spot(${v4(PARTS.top)}, vec2(zy.x, vP.x / ${VIEW_X.toFixed(2)} + 0.5));
      vec2 a2 = vNo.z > 0.0 ? spot(${v4(PARTS.front)}, xy) : spot(${v4(PARTS.back)}, xy);
      // Gradients taken before the choice, so the joins between the views don't sparkle
      vec3 k = ends > 0.5 ? textureGrad(uMap, a2, dFdx(xy) * 0.5, dFdy(xy) * 0.3).rgb : over > 0.5 ? textureGrad(uMap, a1, dFdx(a1), dFdy(a1)).rgb : textureGrad(uMap, a0, dFdx(a0), dFdy(a0)).rgb;
      float white = min(k.r, k.b), plate = smoothstep(0.4, 0.7, white), edge = 1.0 - smoothstep(0.1, 0.3, white), glass = smoothstep(0.35, 0.65, k.r) * edge, trim = max(k.g, 1.0 - edge) * (1.0 - plate), lamp = smoothstep(0.35, 0.65, k.b) * edge, front = step(0.0, vP.z);
      // A tail lamp is ribbed and dark, with a bright band through it
      float rib = mix(0.35 + 0.65 * smoothstep(0.18, 0.42, abs(fract(vP.y * 30.0) - 0.5)), 1.0, front);
      vec3 paint = uColor;
      #if METAL
      // Flakes: each a tiny mirror at its own angle, seen only from close by
      float fl = hashP(floor(vP * 420.0)), nearby = 1.0 - smoothstep(2.0, 6.0, length(vViewPosition));
      paint *= 1.0 + (fl - 0.5) * 0.18 * nearby;
      #endif
      vec3 lens = mix(vec3(0.1, 0.004, 0.004), vec3(0.75, 0.78, 0.8), front);
      diffuseColor.rgb = mix(mix(mix(paint, vec3(0.012), trim), vec3(0.006, 0.008, 0.01), glass), lens, lamp);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.6, 0.5), plate);`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(mix(roughness, 0.6, max(trim, plate)), 0.04, max(glass, lamp));")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = metalness * (1.0 - max(max(trim, plate), max(glass, lamp)));")
      .replace("#include <emissivemap_fragment>", `if (uLamp.w > 0.0) {
        // A street lamp passing over: soft on the paint, sharp in the lacquer
        vec3 wp = cameraPosition - inverseTransformDirection(vViewPosition, viewMatrix) * length(vViewPosition), wn = inverseTransformDirection(normal, viewMatrix), tl = uLamp.xyz - wp, ld = normalize(tl), hv = normalize(ld + normalize(cameraPosition - wp));
        vec3 lampC = vec3(1.0, 0.62, 0.3) * uLamp.w;
        totalEmissiveRadiance += diffuseColor.rgb * lampC * 0.85 * (0.25 + 0.75 * max(0.0, dot(wn, ld))) + lampC * (1.0 - trim) * 2.2 * pow(max(0.0, dot(wn, hv)), 260.0);
      }
      totalEmissiveRadiance += vec3(0.62, 0.6, 0.5) * plate * smoothstep(1.0, 1.6, uTail) * 0.35 + lamp * mix(vec3(1.0, 0.035, 0.015) * uTail * rib, vec3(1.0, 0.95, 0.86) * uHead, front);`)
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.clearcoat *= 1.0 - trim * 0.9;")
      // What is really beside the road slides over the lacquer
      .replace("#include <lights_fragment_maps>", /* glsl */ `#include <lights_fragment_maps>
      if (uMirror > 0.5) clearcoatRadiance = min(vec3(16.0), textureCube(uLive, inverseTransformDirection(reflect(-geometryViewDir, geometryClearcoatNormal), viewMatrix)).rgb);`);
  };
  return { mat, u };
}

export interface CarBody {
  root: THREE.Group;
  /** Leans and dives; the wheels don't */
  body: THREE.Group;
  paint: THREE.MeshPhysicalMaterial;
  u: PaintUniforms;
  shape: Shape;
}

const shells = new Map<string, { skin: THREE.BufferGeometry; trim: THREE.BufferGeometry; map: THREE.CanvasTexture }>();
/** Shapes and drawings are the same for every car of a kind, so they are made once and kept */
function shell(spec: CarSpec): { skin: THREE.BufferGeometry; trim: THREE.BufferGeometry; map: THREE.CanvasTexture } {
  const had = shells.get(spec.id);
  if (had) return had;
  const s = SHAPES[spec.id], deck = through(s.deck), plan = through(s.plan), sill = through(s.sill), roof = through(s.roof), { a, b, radius: R } = spec, arch = R + 0.055;
  const hip = (z: number) => s.hips[0] * Math.exp(-(((z - a) / 0.42) ** 2)) + s.hips[1] * Math.exp(-(((z + b) / 0.46) ** 2));
  const memo = new Map<number, Line>();
  const lower: Surface = (z, t) => {
    let p = memo.get(z);
    if (!p) {
      const W = plan(z) + hip(z) * 0.6, y0 = sill(z), y1 = deck(z), H = y1 - y0, up = hip(z) * 0.55;
      p = [[W * 0.86, y0], [W * 0.955, y0 + H * 0.06], [W * 0.972, y0 + H * 0.28], [W * 0.995, y0 + H * 0.52], [W, y0 + H * 0.7], [W * 0.975, y0 + H * 0.84 + up * 0.5], [W * 0.925, y0 + H * 0.945 + up], [W * 0.8, y1 + 0.004 + up * 0.7], [W * 0.5, y1 + 0.022], [W * 0.22, y1 + 0.032], [0, y1 + 0.034]];
      memo.set(z, p);
    }
    return along(p, t);
  };
  // Rows closer together where the car curves, and exactly on the edges of the arches
  const zs = new Set<number>();
  for (let i = 0; i <= 56; i++) {
    const f = i / 56, e = 0.5 - 0.5 * Math.cos(Math.PI * f);
    zs.add(lerp(s.tail, s.nose, lerp(f, e, 0.6)));
  }
  const rows: { z: number; from: number }[] = [], wheels = [a, -b];
  for (const z of zs) if (wheels.every((c) => Math.abs(z - c) > arch + 0.012)) rows.push({ z, from: 0 });
  const cut = (z: number, y: number) => {
    let lo = 0, hi = 0.75;
    for (let i = 0; i < 22; i++) {
      const m = (lo + hi) / 2;
      if (lower(z, m)[1] < y) lo = m;
      else hi = m;
    }
    return hi;
  };
  const lips: [number, number, number][][] = [];
  for (const c of wheels) {
    const lip: [number, number, number][] = [];
    for (let i = 0; i <= 22; i++) {
      const w = Math.PI * (i / 22), z = c + Math.cos(w) * arch, from = cut(z, Math.max(R, R + Math.sin(w) * arch));
      // At each end the edge drops straight to the sill
      if (i === 0) rows.push({ z: z + 1e-5, from: 0 });
      rows.push({ z, from });
      if (i === 22) rows.push({ z: z - 1e-5, from: 0 });
      const [x, y] = lower(z, from);
      lip.push([x, y, z]);
    }
    lips.push([[lower(c + arch, 0)[0], sill(c + arch), c + arch], ...lip, [lower(c - arch, 0)[0], sill(c - arch), c - arch]]);
  }
  rows.sort((p, q) => q.z - p.z);
  const skin = new Skin();
  skin.sheet(lower, rows, 30, [s.tail, s.nose]);
  skin.cap(lower, s.nose, 1, 18);
  skin.cap(lower, s.tail, -1, 18);
  // The cabin stands on the waist and narrows towards the roof
  const front = s.roof[0][0], rear = s.roof.at(-1)![0], peak = Math.max(...s.roof.map((p) => p[1])), cab = new Map<number, Line>();
  const upper: Surface = (z, t) => {
    let p = cab.get(z);
    if (!p) {
      const y0 = deck(z) - 0.03, y1 = Math.max(roof(z), y0 + 0.01), h = clamp01((y1 - deck(z)) / (peak - deck(z))), w0 = plan(z) * 0.9 - 0.015, w1 = lerp(w0 * 0.96, s.top, h ** 0.8), k = Math.min(0.07, (y1 - y0) * 0.5);
      p = [[w0, y0], [lerp(w0, w1, 0.34), lerp(y0, y1 - k, 0.36)], [lerp(w0, w1, 0.7), lerp(y0, y1 - k, 0.72)], [w1, y1 - k], [w1 * 0.955, y1 - k * 0.32], [w1 * 0.8, y1 + 0.004], [w1 * 0.42, y1 + 0.022], [0, y1 + 0.028]];
      cab.set(z, p);
    }
    return along(p, t);
  };
  const cabin = Array.from({ length: 41 }, (_, i) => ({ z: lerp(front, rear, i / 40), from: 0 }));
  skin.sheet(upper, cabin, 22, [rear, front], true);

  // ── Everything that isn't a panel: arches, floor, mirrors, wings, pipes ──
  const k = new Kit(), black = 0x0a0b0c, W = plan(0);
  const flat: number[] = [];
  for (const lip of lips) for (let i = 0; i < lip.length - 1; i++) for (const side of [1, -1]) {
    const [x0, y0, z0] = lip[i], [x1, y1, z1] = lip[i + 1], d = 0.34;
    flat.push(x0 * side, y0, z0, x1 * side, y1, z1, (x0 - d) * side, y0, z0, x1 * side, y1, z1, (x1 - d) * side, y1, z1, (x0 - d) * side, y0, z0);
  }
  const lipGeo = new THREE.BufferGeometry();
  lipGeo.setAttribute("position", new THREE.Float32BufferAttribute(flat, 3));
  k.add(lipGeo, black);
  k.box(W * 1.5, 0.05, s.nose - s.tail - 0.5, black, { at: [0, sill(0) + 0.03, (s.nose + s.tail) / 2] });
  for (const c of wheels) k.box((spec.half - 0.16) * 2, 0.5, arch * 2.1, black, { at: [0, sill(0) + 0.28, c] });
  // Splitter, skirts and diffuser
  k.box(plan(s.nose - 0.2) * 1.72, 0.022, 0.34, black, { at: [0, sill(s.nose) - 0.045, s.nose - 0.14] });
  for (const x of [1, -1]) {
    k.box(0.05, 0.05, a + b - arch * 2, black, { at: [x * (W * 0.93), sill(0) + 0.005, (a - b) / 2] });
    // Mirrors on short stalks
    const mz = s.glass[0][0][0] - 0.12, my = deck(mz) + 0.11, mx = plan(mz) + 0.07;
    k.box(0.14, 0.022, 0.05, black, { at: [x * (mx - 0.09), my - 0.05, mz], rot: [0, 0, x * 0.35] });
    k.ball(1, black, { at: [x * (mx + 0.03), my, mz], scale: [0.1, 0.062, 0.055] }, 2);
    k.box(0.15, 0.085, 0.004, 0x9fb0b8, { at: [x * (mx + 0.03), my, mz - 0.052] });
  }
  for (let i = -3; i < 4; i++) k.box(0.014, 0.13, 0.36, black, { at: [i * 0.13, sill(s.tail) - 0.06, s.tail + 0.2], rot: [0.3, 0, 0] });
  for (const [x, y] of s.pipes) k.add(new THREE.CylinderGeometry(0.047, 0.047, 0.16, 16, 1, true).rotateX(Math.PI / 2), 0xb9bec2, { at: [x, y, s.tail + 0.02] }).add(new THREE.CircleGeometry(0.044, 16).rotateY(Math.PI), 0x020202, { at: [x, y, s.tail - 0.02] });
  const tw = plan(s.tail + 0.25), ty = deck(s.tail + 0.16);
  if (s.wing === "lip") k.slab([[0, 0], [0.18, 0.012], [0.02, 0.05]], (spec.id === "pip" ? s.top * 1.75 : tw * 1.72), black, { at: [0, spec.id === "pip" ? s.roof.at(-3)![1] + 0.03 : ty + 0.02, spec.id === "pip" ? s.roof.at(-3)![0] - 0.2 : s.tail + 0.04], rot: [0, -Math.PI / 2, 0] });
  if (s.wing === "tall" || s.wing === "swan") {
    const h = s.wing === "swan" ? 0.3 : 0.24, z = s.tail + 0.16;
    k.slab([[-0.02, 0.03], [0.05, 0.045], [0.3, 0.012], [0.3, 0], [0.05, 0]], tw * 1.96, black, { at: [0, ty + h, z - 0.06], rot: [0, -Math.PI / 2, 0] });
    for (const x of [1, -1]) k.box(0.012, 0.17, 0.36, black, { at: [x * tw * 0.98, ty + h - 0.01, z + 0.06] }).box(0.02, h + 0.02, 0.1, black, { at: [x * tw * 0.5, ty + h / 2, z + 0.07], rot: [-0.18, 0, 0] });
  }
  const out = { skin: skin.geometry(), trim: k.geometry(30), map: drawing(s, spec) };
  for (const g of [out.skin, out.trim]) g.userData.kept = true;
  shells.set(spec.id, out);
  return out;
}

export function carBody(spec: CarSpec, color: number, finish: Finish): CarBody {
  const { skin, trim, map } = shell(spec), { mat, u } = paintwork(map, color, finish), root = new THREE.Group(), body = new THREE.Group();
  const a = new THREE.Mesh(skin, mat), b = new THREE.Mesh(trim, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, envMapIntensity: 0.6, side: THREE.DoubleSide }));
  a.castShadow = b.castShadow = a.receiveShadow = true;
  body.add(a, b);
  root.add(body);
  return { root, body, paint: mat, u, shape: SHAPES[spec.id] };
}

// ── Wheels ─────────────────────────────────────────────────────────────

function lathe(profile: Line, turns = 40): THREE.BufferGeometry {
  // Turned about x: the wheel's own axle
  return new THREE.LatheGeometry(profile.map(([x, r]) => new THREE.Vector2(r, x)), turns).rotateZ(-Math.PI / 2);
}
const tyreGeo = (): THREE.BufferGeometry => lathe([[-0.4, 0.68], [-0.47, 0.72], [-0.5, 0.82], [-0.47, 0.93], [-0.38, 0.985], [-0.2, 1], [-0.13, 1], [-0.12, 0.975], [-0.09, 0.975], [-0.08, 1], [0.08, 1], [0.09, 0.975], [0.12, 0.975], [0.13, 1], [0.2, 1], [0.38, 0.985], [0.47, 0.93], [0.5, 0.82], [0.47, 0.72], [0.4, 0.68]], 44);
function rimGeo(style: number): THREE.BufferGeometry {
  const k = new Kit(), metal = 0xc9ced2, dark = 0x24282b;
  k.add(lathe([[-0.42, 0.66], [-0.3, 0.6], [0.3, 0.63], [0.43, 0.69], [0.46, 0.71], [0.45, 0.735], [0.4, 0.735]]), metal);
  k.add(new THREE.CylinderGeometry(0.17, 0.2, 0.16, 20).rotateZ(Math.PI / 2), dark, { at: [0.3, 0, 0] });
  k.add(new THREE.CylinderGeometry(0.075, 0.075, 0.03, 16).rotateZ(Math.PI / 2), metal, { at: [0.39, 0, 0] });
  const n = style === 0 ? 5 : style === 1 ? 10 : 7;
  for (let i = 0; i < n; i++) {
    const w = (i / n) * Math.PI * 2;
    for (const off of style === 0 ? [-0.13, 0.13] : [0]) {
      // Spokes run out from the hub, dished in towards the middle
      const s = new THREE.BoxGeometry(style === 1 ? 0.085 : 0.12, 0.56, style === 1 ? 0.075 : 0.11);
      s.rotateZ(style === 2 ? -0.12 : -0.2).translate(0.33, 0.4, 0).rotateX(w + off);
      k.add(s, metal);
    }
    k.add(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 8).rotateZ(Math.PI / 2).translate(0.385, 0.12, 0).rotateX(w + 0.3), dark);
  }
  return k.geometry(35);
}
function brakeGeo(): THREE.BufferGeometry {
  const k = new Kit();
  k.add(new THREE.CylinderGeometry(0.54, 0.54, 0.09, 36, 1).rotateZ(Math.PI / 2), 0x6b6f73, { at: [0.02, 0, 0] });
  k.add(new THREE.TorusGeometry(0.44, 0.12, 6, 12, 0.95).rotateY(Math.PI / 2).rotateX(-0.45), 0xb31b12, { at: [0.04, 0, 0], scale: [0.95, 1, 1] });
  return k.geometry(35);
}

/** Every wheel of every car, in four draw calls */
export class Wheels {
  readonly root = new THREE.Group();
  private readonly tyres: THREE.InstancedMesh;
  private readonly rims: THREE.InstancedMesh[];
  private readonly brakes: THREE.InstancedMesh;
  private readonly blur: THREE.InstancedMesh;
  private readonly fast: THREE.InstancedBufferAttribute;
  private readonly style: number[];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Object3D();
  private readonly none = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(cars: CarSpec[]) {
    const n = cars.length * 4;
    this.style = cars.map((c) => ({ pip: 0, tern: 1, gannet: 2, bulwark: 0, skua: 1, fulmar: 2 })[c.id]);
    const rim = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.28 });
    this.tyres = new THREE.InstancedMesh(tyreGeo(), new THREE.MeshStandardMaterial({ color: 0x0d0e0f, roughness: 0.86 }), n);
    this.rims = [0, 1, 2].map((s) => new THREE.InstancedMesh(rimGeo(s), rim, n));
    this.brakes = new THREE.InstancedMesh(brakeGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.5, roughness: 0.42 }), n);
    const disc = new THREE.RingGeometry(0.16, 0.7, 36, 1).rotateY(Math.PI / 2);
    this.fast = new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage);
    disc.setAttribute("aFast", this.fast);
    // Turning too fast to follow, spokes melt into a grey disc
    const smear = new THREE.MeshStandardMaterial({ color: 0x5d6266, metalness: 0.7, roughness: 0.45, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    smear.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aFast; varying float vF; varying float vR;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvF = aFast; vR = length(position.yz);");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vF; varying float vR;").replace("#include <color_fragment>", "diffuseColor.rgb *= 0.35 + 0.65 * smoothstep(0.7, 0.62, vR) * (0.75 + 0.25 * sin(vR * 60.0)); diffuseColor.a = vF * 0.8;");
    };
    this.blur = new THREE.InstancedMesh(disc, smear, n);
    for (const m of [this.tyres, ...this.rims, this.brakes, this.blur]) {
      m.frustumCulled = false;
      m.castShadow = m !== this.blur && m !== this.brakes;
      for (let i = 0; i < n; i++) m.setMatrixAt(i, this.none);
      this.root.add(m);
    }
    this.blur.renderOrder = 2;
  }

  /** Wheel `i` of 4 on car `c`: where its hub is on the car, how it is steered and how far it has turned */
  set(c: number, i: number, car: THREE.Matrix4, spec: CarSpec, y: number, steer: number, turn: number, spin: number): void {
    const at = c * 4 + i, side = i & 1 ? -1 : 1, { q, m } = this, wide = 0.2 + spec.width * 0.026, z = i < 2 ? spec.a : -spec.b;
    q.position.set(side * (spec.half + 0.02), y, z);
    // The outside of the rim faces out on both sides
    q.rotation.set(0, steer + (side < 0 ? Math.PI : 0), 0);
    q.scale.set(wide, spec.radius, spec.radius);
    q.updateMatrix();
    m.multiplyMatrices(car, q.matrix);
    this.brakes.setMatrixAt(at, m);
    this.fast.setX(at, clamp01((Math.abs(spin) - 22) / 26));
    this.blur.setMatrixAt(at, m.clone().multiply(this.off));
    q.rotation.order = "YXZ";
    q.rotation.x = side < 0 ? -turn : turn;
    q.updateMatrix();
    q.rotation.order = "XYZ";
    m.multiplyMatrices(car, q.matrix);
    this.tyres.setMatrixAt(at, m);
    this.rims.forEach((r, k) => r.setMatrixAt(at, k === this.style[c] ? m : this.none));
  }
  private readonly off = new THREE.Matrix4().makeTranslation(0.42, 0, 0);
  done(): void {
    for (const m of [this.tyres, ...this.rims, this.brakes, this.blur]) m.instanceMatrix.needsUpdate = true;
    this.fast.needsUpdate = true;
  }
}
