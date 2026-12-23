import * as THREE from "three";
import { clamp01, lerp, rng } from "../../engine/math.ts";

/** Every texture in the game is worked out here, the first time it is wanted, and kept */
const kept = new Map<string, THREE.Texture>();
const once = <T extends THREE.Texture>(name: string, make: () => T): T => {
  let t = kept.get(name) as T | undefined;
  if (!t) kept.set(name, (t = make()));
  return t;
};
function bytes(size: number, at: (i: number, out: number[]) => void, srgb = false): THREE.DataTexture {
  const d = new Uint8Array(size * size * 4), px = [0, 0, 0, 0];
  for (let i = 0; i < size * size; i++) {
    at(i, px);
    for (let k = 0; k < 4; k++) d[i * 4 + k] = clamp01(px[k]) * 255;
  }
  const t = new THREE.DataTexture(d, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
/** Smooth noise that repeats every `size` texels, summed over octaves; 0..1 */
function tiled(size: number, first: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size), r = rng(seed);
  let amp = 0.5, sum = 0;
  for (let o = 0, cells = first; o < octaves && cells <= size / 2; o++, cells *= 2) {
    const g = Float32Array.from({ length: cells * cells }, r), step = cells / size;
    for (let y = 0; y < size; y++) {
      const v = y * step, j = Math.floor(v), fy = v - j, wy = fy * fy * (3 - 2 * fy), j1 = ((j + 1) % cells) * cells, j0 = j * cells;
      for (let x = 0; x < size; x++) {
        const u = x * step, i = Math.floor(u), fx = u - i, wx = fx * fx * (3 - 2 * fx), i1 = (i + 1) % cells;
        out[y * size + x] += amp * lerp(lerp(g[j0 + i], g[j0 + i1], wx), lerp(g[j1 + i], g[j1 + i1], wx), wy);
      }
    }
    sum += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

/** Four kinds of noise in one: broad clouds, finer ones, grain, and ridges */
export const noiseTex = (): THREE.DataTexture => once("noise", () => {
  const a = tiled(256, 4, 5, 1), b = tiled(256, 8, 5, 2), c = tiled(256, 64, 2, 3), d = tiled(256, 6, 5, 4);
  return bytes(256, (i, o) => ((o[0] = (a[i] - 0.5) * 1.6 + 0.5), (o[1] = (b[i] - 0.5) * 1.6 + 0.5), (o[2] = c[i]), (o[3] = 1 - Math.abs(d[i] - 0.5) * 3.4)));
});

/** A square metre and a half of road: slope in red and green, stones in blue, gaps in alpha */
export const asphaltTex = (): THREE.DataTexture => once("asphalt", () => {
  const n = 512, h = new Float32Array(n * n), tone = new Float32Array(n * n).fill(0.5), r = rng(12), soft = tiled(n, 16, 4, 8);
  for (let q = 0; q < 15000; q++) {
    const cx = r() * n, cy = r() * n, rad = 1.4 + r() * r() * 4.2, top = 0.35 + r() * 0.65, shade = r(), sq = 0.7 + r() * 0.6;
    for (let y = Math.floor(cy - rad); y <= cy + rad; y++) for (let x = Math.floor(cx - rad); x <= cx + rad; x++) {
      const d = Math.hypot((x - cx) * sq, y - cy) / rad;
      if (d >= 1) continue;
      const i = (((y % n) + n) % n) * n + (((x % n) + n) % n), up = top * Math.sqrt(1 - d * d * 0.8);
      if (up > h[i]) (h[i] = up), (tone[i] = shade);
    }
  }
  for (let i = 0; i < h.length; i++) h[i] = h[i] * 0.8 + soft[i] * 0.35;
  return bytes(n, (i, o) => {
    const x = i % n, y = (i / n) | 0, at = (a: number, b: number) => h[((y + b + n) % n) * n + ((x + a + n) % n)];
    o[0] = 0.5 + (at(-1, 0) - at(1, 0)) * 0.55;
    o[1] = 0.5 + (at(0, -1) - at(0, 1)) * 0.55;
    o[2] = tone[i];
    o[3] = h[i];
  });
});

/** Left half a spray of pine, right half a clump of leaves, with a plain strip at the far right for bark */
export const leafTex = (): THREE.CanvasTexture => once("leaf", () => {
  const c = document.createElement("canvas"), g = c.getContext("2d")!, r = rng(4);
  c.width = 1024;
  c.height = 512;
  g.lineCap = "round";
  for (let side = 0; side < 23; side++) {
    // A twig every so often off the middle stem, needles on both sides of it
    const t = side / 22, y = 500 - t * 480;
    for (const k of [-1, 1]) {
      const len = (1 - t) ** 0.8 * 205 + 14;
      for (let j = 0; j < 30; j++) {
        const f = j / 29, px = 232 + k * len * f, py = y - f * len * 0.38 + f * f * 30;
        for (const n of [-1, 1]) {
          const s = 60 + r() * 95;
          g.strokeStyle = `rgb(${s},${s + 14},${s - 8})`;
          g.lineWidth = 3.4;
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(px + k * (6 + r() * 7), py + n * (13 + r() * 9) - 5);
          g.stroke();
        }
      }
    }
  }
  for (let i = 0; i < 520; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 200, x = 738 + Math.cos(a) * d, y = 256 + Math.sin(a) * d * 1.05, s = 110 + r() * 130;
    g.fillStyle = `rgb(${s},${s},${s * 0.86})`;
    g.save();
    g.translate(x, y);
    g.rotate(r() * 7);
    g.beginPath();
    g.ellipse(0, 0, 19 + r() * 9, 8 + r() * 5, 0, 0, 7);
    g.fill();
    g.strokeStyle = "rgba(40,40,30,.35)";
    g.lineWidth = 2;
    g.stroke();
    g.restore();
  }
  g.fillStyle = "#c8c0b4";
  g.fillRect(984, 0, 40, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
});

/** A soft round glow, for lamps */
export const glowTex = (): THREE.DataTexture => once("glow", () => bytes(64, (i, o) => {
  const x = ((i % 64) - 31.5) / 32, y = (((i / 64) | 0) - 31.5) / 32, d = Math.hypot(x, y), a = Math.max(0, 1 - d);
  o[0] = o[1] = o[2] = 1;
  o[3] = a ** 3 * 0.75 + Math.exp(-d * d * 60) * 0.6;
}));

/** Words or arrows on a board */
export function board(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
