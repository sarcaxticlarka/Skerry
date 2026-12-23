import * as THREE from "three";
import { Kit, paint } from "../../engine/kit.ts";
import { rng } from "../../engine/math.ts";
import { INK } from "../models.ts";
import type { Trail } from "./trail.ts";

/**
 * Overskerry: a town that hangs upside down over the mountain, on arches that stand in the sea. Everything in it is
 * one of three houses, drawn many times, so the whole of it is a handful of draw calls.
 */
const WALLS = [0xf1ead8, 0xe3c79a, 0xd98f6a, 0xb9c7c4, 0xd8d0bd, 0xc86a4e, 0x8fa9b0, 0xe8b85a], STONE = 0xa79f8f;

/** A house of about 9 by 9 metres and `h` tall, standing on y = 0. White where the wall colour goes */
function house(h: number, near: boolean, spire = false): THREE.BufferGeometry {
  const k = new Kit().box(9, h, 9, 0xffffff, { at: [0, h / 2, 0] });
  if (spire) k.tube(5.4, 0.1, h * 0.9, 4, 0x4f6b70, { at: [0, h * 1.45, 0], rot: [0, Math.PI / 4, 0] });
  else k.slab([[-5.2, 0], [5.2, 0], [0, 4.6]], 9.8, 0x8f5a48, { at: [0, h, 0] });
  if (near) for (let y = 2.4; y < h - 1; y += 3.6) for (const a of [0, 1, 2, 3]) for (const x of [-2.6, 0, 2.6]) {
    const s = Math.sin((a * Math.PI) / 2), c = Math.cos((a * Math.PI) / 2);
    k.add(new THREE.PlaneGeometry(1.2, 1.9), 0x3c4d55, { at: [x * c + 4.54 * s, y, -x * s + 4.54 * c], rot: [0, (a * Math.PI) / 2, 0] });
  }
  return k.geometry(12);
}

interface Lot { x: number; y: number; z: number; yaw: number; flip: boolean; w: number; h: number; tone: number }

export function hangingTown(trail: Trail, detail: number, lit: boolean): THREE.Group {
  const root = new THREE.Group(), r = rng(trail.level.seed * 7 + 5), near: Lot[] = [], far: Lot[] = [], stone = new Kit();
  const lot = (into: Lot[], x: number, y: number, z: number, yaw: number, flip: boolean) => into.push({ x, y, z, yaw: yaw + (Math.floor(r() * 4) * Math.PI) / 2, flip, w: 0.85 + r() * 0.5, h: 0.7 + r() * 0.9, tone: Math.floor(r() * WALLS.length) });
  const clear = (x: number, z: number) => {
    let d = Infinity;
    for (let i = 0; i < trail.n; i += 8) d = Math.min(d, Math.hypot(trail.x[i] - x, trail.z[i] - z));
    return d;
  };
  /** Down into the sea, with houses clinging to all four sides */
  const pillar = (into: Lot[], x: number, z: number, top: number, yaw: number, wide: number) => {
    stone.box(wide, top + 20, wide, STONE, { at: [x, top / 2 - 10, z], rot: [0, yaw, 0] });
    for (let y = 8; y < top - 6; y += into === near ? 13 : 20) for (let a = 0; a < 4; a++) for (let q = -1; q <= 1; q++) {
      if (r() < 0.16) continue;
      const t = yaw + (a * Math.PI) / 2, out = wide / 2 + 1.5 + r() * 2.5, side = (q * wide) / 3.2;
      lot(into, x + Math.sin(t) * out + Math.cos(t) * side, y + r() * 5, z + Math.cos(t) * out - Math.sin(t) * side, yaw, true);
    }
  };
  /** A street from one pillar to the next: houses standing on it, and more hanging from it, deepest at the ends */
  const span = (into: Lot[], x0: number, z0: number, x1: number, z1: number, y: number, wide: number, sag: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(x1 - x0, z1 - z0), step = into === near ? 10.5 : 15, n = Math.max(1, Math.round(len / step));
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, deep = 9 + sag * Math.abs(t * 2 - 1) ** 2.6;
      stone.box(wide, deep, step * 1.04, STONE, { at: [x, y - deep / 2, z], rot: [0, yaw, 0] });
      const rows = Math.max(2, Math.round(wide / 11));
      for (let q = 0; q < rows; q++) for (const flip of [true, false]) {
        if (r() < (flip ? 0.06 : 0.25)) continue;
        const off = ((q + 0.5) / rows - 0.5) * wide + (r() - 0.5) * 3;
        lot(into, x + Math.cos(yaw) * off, flip ? y - deep + 1 : y - 1, z - Math.sin(yaw) * off, yaw, flip);
      }
    }
  };

  // Over the trail itself: arches you ride beneath
  const over = [0.24, 0.52, 0.8].map((f, i) => {
    const s = trail.start + (trail.finish - trail.start) * f, p = trail.at(s), a = trail.at(s - 60), b = trail.at(s + 60), yaw = Math.atan2(b.x - a.x, b.z - a.z), y = trail.at(s - 170).y + 74 + i * 5;
    const foot = (dir: number) => {
      let d = 125;
      while (d < 330 && clear(p.x + Math.cos(yaw) * d * dir, p.z - Math.sin(yaw) * d * dir) < 105) d += 10;
      return [p.x + Math.cos(yaw) * d * dir, p.z - Math.sin(yaw) * d * dir] as const;
    };
    const l = foot(1), q = foot(-1);
    span(near, l[0], l[1], q[0], q[1], y, 46, 46);
    pillar(near, l[0], l[1], y - 6, yaw, 42);
    pillar(near, q[0], q[1], y - 6, yaw, 42);
    return { l, q, y };
  });
  // Joined to each other down one side, so there is always town above you
  for (let i = 0; i + 1 < over.length; i++) {
    const a = i % 2 ? over[i].l : over[i].q, b = i % 2 ? over[i + 1].l : over[i + 1].q;
    span(near, a[0], a[1], b[0], b[1], Math.min(over[i].y, over[i + 1].y) - 2, 40, 34);
  }

  // The rest of it, going off into the haze, much of it lower than you are
  const mid = trail.at(trail.finish * 0.6), end = trail.at(trail.finish), start = trail.at(0), way = Math.atan2(end.x - start.x, end.z - start.z), high = Math.max(...trail.y), gap = 300;
  const at = (a: number, b: number) => [mid.x + Math.sin(way) * b * gap + Math.cos(way) * a * gap, mid.z + Math.cos(way) * b * gap - Math.sin(way) * a * gap] as const;
  for (let a = -3; a <= 3; a++) for (let b = -1; b <= 4; b++) {
    const [x, z] = at(a, b);
    if (clear(x, z) < 190) continue;
    const y = high * (0.42 + ((a * 7 + b * 5 + 40) % 5) * 0.11);
    pillar(far, x, z, y + 20, way, 34);
    for (const [da, db] of [[1, 0], [0, 1]]) {
      if (a + da > 3 || b + db > 4) continue;
      const [x1, z1] = at(a + da, b + db);
      if (clear(x1, z1) < 190 || clear((x + x1) / 2, (z + z1) / 2) < 120) continue;
      span(far, x, z, x1, z1, y, 30, 24);
    }
  }

  const walls = stone.mesh(paint(), 12);
  walls.castShadow = walls.receiveShadow = false;
  root.add(walls);
  const o = new THREE.Object3D(), c = new THREE.Color();
  const build = (lots: Lot[], close: boolean) => {
    const keep = lots.filter((_, i) => close || detail > 0.7 || i % 3), kinds = [house(9, close), house(15, close), house(20, close, true)];
    kinds.forEach((g, k) => {
      const mine = keep.filter((_, i) => (i * 7) % 10 < 5 ? k === 0 : (i * 7) % 10 < 9 ? k === 1 : k === 2);
      const m = new THREE.InstancedMesh(g, paint(lit ? { emissive: 0x2a2018 } : {}), mine.length);
      mine.forEach((l, i) => {
        o.position.set(l.x, l.y, l.z);
        o.rotation.set(l.flip ? Math.PI : 0, l.yaw, 0, "YXZ");
        o.scale.set(l.w, l.h, l.w);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
        m.setColorAt(i, c.set(WALLS[l.tone]));
      });
      m.frustumCulled = false;
      root.add(m);
    });
  };
  build(near, true);
  build(far, false);
  return root;
}

/** Small clouds lying lower than the trail: the quickest way to see how high up you are */
export function cloudsBelow(trail: Trail): THREE.InstancedMesh {
  const r = rng(trail.level.seed + 41), k = new Kit(), places = [], top = Math.min(...trail.y), mid = trail.at(trail.finish / 2);
  for (const [x, y, z, s] of [[0, 0, 0, 1], [1.1, -0.1, 0.2, 0.75], [-1.1, -0.12, -0.1, 0.8], [0.4, 0.25, -0.4, 0.7], [2, -0.2, 0, 0.45], [-1.9, -0.22, 0.2, 0.5]]) k.ball(s, INK.white, { at: [x, y, z], scale: [1.3, 0.5, 1] }, 2);
  for (let i = 0; i < 70; i++) {
    const a = r() * 6.28, d = 150 + r() ** 0.7 * 900, x = mid.x + Math.cos(a) * d, z = mid.z + Math.sin(a) * d;
    let gap = Infinity;
    for (let j = 0; j < trail.n; j += 10) gap = Math.min(gap, Math.hypot(trail.x[j] - x, trail.z[j] - z));
    if (gap > 95) places.push({ x, y: top * (0.25 + r() * 0.6), z, yaw: r() * 6, s: 10 + r() * 22 });
  }
  const m = new THREE.InstancedMesh(k.geometry(80), paint({ transparent: true, opacity: 0.82, emissive: 0x55606a }), places.length), o = new THREE.Object3D();
  places.forEach((p, i) => {
    o.position.set(p.x, p.y, p.z);
    o.rotation.set(0, p.yaw, 0);
    o.scale.setScalar(p.s);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  });
  m.frustumCulled = false;
  return m;
}

/** The line worn into the grass by wheels: a strip laid on the ground, ragged at its edges */
export function wornLine(trail: Trail, color: number): THREE.Mesh {
  const pos: number[] = [], col: number[] = [], idx: number[] = [], r = rng(trail.level.seed + 17), n = Math.floor(trail.finish + 30), c = new THREE.Color(color), across = [-1, -0.62, -0.22, 0.22, 0.62, 1];
  for (let s = 0; s <= n; s++) {
    // Wider where people brake and turn
    const wide = 0.62 + Math.min(0.55, Math.abs(trail.curveAt(s)) * 22) + (r() - 0.5) * 0.16;
    for (const [i, q] of across.entries()) {
      const p = trail.beside(s, q * wide + (i === 0 || i === 5 ? (r() - 0.5) * 0.3 : 0)), tone = (Math.abs(q) < 0.3 ? 0.84 : 1) * (0.94 + r() * 0.1);
      pos.push(p.x, p.y + 0.025, p.z);
      col.push(c.r * tone, c.g * tone, c.b * tone, i === 0 || i === 5 ? 0 : 1);
    }
    // Not over the boards of a kicker
    if (s < n && !trail.jumps.some((j) => s > j - 5 && s < j)) for (let i = 0; i < 5; i++) {
      const a = s * 6 + i;
      idx.push(a, a + 6, a + 1, a + 1, a + 6, a + 7);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, paint({ transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
  m.receiveShadow = true;
  m.renderOrder = 1;
  return m;
}

/** Boards laid up the face of each kicker, with a painted lip: on grass nobody would see it coming otherwise */
export function kickers(trail: Trail): THREE.Mesh {
  const k = new Kit(), half = Math.min(1.5, trail.level.width / 2 - 0.1);
  for (const lip of trail.jumps) {
    for (let i = 0; i < 9; i++) {
      const s = lip - 0.25 - i * 0.5, a = trail.at(s - 0.25), b = trail.at(s + 0.25), p = trail.at(s), rot: [number, number, number] = [-Math.atan2(b.y - a.y, 0.5), p.yaw, 0];
      const g = new THREE.BoxGeometry(half * 2, 0.07, 0.47).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot, "YXZ")));
      k.add(g, i === 0 ? INK.white : i % 2 ? 0xa9764a : 0x966540, { at: [p.x, p.y, p.z] });
    }
    for (const side of [-1, 1]) {
      const p = trail.beside(lip - 0.3, side * (half + 0.25));
      k.box(0.09, 1.5, 0.09, INK.white, { at: [p.x, p.y + 0.6, p.z] }).box(0.11, 0.35, 0.11, INK.red, { at: [p.x, p.y + 1.2, p.z] });
    }
  }
  return k.mesh();
}
