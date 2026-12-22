import * as THREE from "three";
import { Kit, paint, scatter, skyCube } from "../../engine/kit.ts";
import { clamp01, lerp, rng, smoothstep } from "../../engine/math.ts";
import type { Stage } from "../../engine/stage.ts";
import { GLSL_NOISE, Sea, Sky } from "../../engine/world.ts";
import { cottage, INK, lighthouse } from "../models.ts";
import { CELL, GRID, QUAY, STEP, SURFACE_COLOR, type Island } from "./map.ts";
import { treeGeometry } from "./models.ts";

const TILE = 27;

/** The land in tiles, so what is behind you isn't drawn */
function terrain(land: Island, time: { value: number }): THREE.Group {
  const root = new THREE.Group(), mat = new THREE.MeshLambertMaterial(), { nx, nz } = GRID;
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aEdge; varying float vEdge; varying vec3 vWorld; varying vec3 vUpN;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvEdge = aEdge; vWorld = position; vUpN = normal;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nuniform float uTime; varying float vEdge; varying vec3 vWorld; varying vec3 vUpN; ${GLSL_NOISE}`).replace("#include <color_fragment>", `
      vec2 wp = vWorld.xz; float fine = vnoise(wp*2.1), mid = vnoise(wp*0.33), wide = vfbm(wp*0.028), up = normalize(vUpN).y;
      vec3 c = mix(vec3(0.175,0.285,0.062), vec3(0.42,0.34,0.095), smoothstep(0.42, 0.6, wide + (mid-0.5)*0.2 + vWorld.y*0.0028));
      c *= 0.9 + 0.14*smoothstep(0.45, 0.55, mid) + (fine-0.5)*0.12;
      float strata = 0.86 + 0.22*vnoise(vec2(vWorld.y*0.9 + mid*2.0, wide*6.0));
      c = mix(c, vec3(0.29,0.295,0.27)*strata, smoothstep(0.84, 0.72, up + (mid-0.5)*0.08));
      c = mix(c, vec3(0.70,0.575,0.335)*(0.95+0.1*fine), smoothstep(2.6, 1.7, vWorld.y + mid*0.9) * smoothstep(0.7, 0.85, up));
      c *= 1.0 - 0.17*smoothstep(1.7, 0.2, vEdge);
      float quay = smoothstep(272.0, 273.0, wp.x + fine*0.8) * smoothstep(98.0, 99.0, wp.y) * smoothstep(204.0, 203.0, wp.y) * step(1.0, vWorld.y);
      vec2 slab = abs(fract(vec2(wp.x/1.3 + floor(wp.y/0.8)*0.5, wp.y/0.8)) - 0.5);
      vec3 stone = vec3(0.42,0.41,0.36) * (0.95 + 0.1*hash(floor(vec2(wp.x/1.3 + floor(wp.y/0.8)*0.5, wp.y/0.8)))) * (1.0 - 0.2*smoothstep(0.455, 0.485, max(slab.x, slab.y))*(1.0 - smoothstep(12.0, 34.0, length(vWorld - cameraPosition))));
      c = mix(c, stone, quay);
      float lap = vWorld.y - 0.2 - 0.18*sin(uTime*0.9 + mid*5.0);
      c = mix(c, c*0.68, smoothstep(0.55, 0.35, lap)); c = mix(c, vec3(0.92,0.97,0.94), smoothstep(0.16, 0.07, lap)*step(-0.6, vWorld.y));
      diffuseColor.rgb = c;`);
  };
  const h = (x: number, z: number) => land.h[Math.min(nz - 1, Math.max(0, z)) * nx + Math.min(nx - 1, Math.max(0, x))];
  for (let tz = 0; tz < nz - 1; tz += TILE) for (let tx = 0; tx < nx - 1; tx += TILE) {
    const w = Math.min(TILE, nx - 1 - tx), d = Math.min(TILE, nz - 1 - tz), pos: number[] = [], nor: number[] = [], edge: number[] = [], idx: number[] = [];
    let top = -99;
    for (let z = 0; z <= d; z++) for (let x = 0; x <= w; x++) {
      const ix = tx + x, iz = tz + z, y = h(ix, iz), dx = h(ix - 1, iz) - h(ix + 1, iz), dz = h(ix, iz - 1) - h(ix, iz + 1), l = Math.hypot(dx, CELL * 2, dz);
      top = Math.max(top, y);
      pos.push(GRID.x + ix * CELL, y, GRID.z + iz * CELL);
      nor.push(dx / l, (CELL * 2) / l, dz / l);
      edge.push(land.edge[iz * nx + ix]);
      const a = z * (w + 1) + x;
      if (x < w && z < d) idx.push(a, a + w + 1, a + 1, a + 1, a + w + 1, a + w + 2);
    }
    if (top < -2.5) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("aEdge", new THREE.Float32BufferAttribute(edge, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    root.add(m);
  }
  return root;
}

/** Roads are ribbons laid on the land, so their edges and lines stay sharp however close you are */
function roads(land: Island, wet: { value: number }): THREE.Mesh {
  const pos: number[] = [], nor: number[] = [], lane: number[] = [], col: number[] = [], idx: number[] = [], c = new THREE.Color();
  land.roads.forEach((r, id) => {
    const half = r.width / 2 + (r.surface === "tarmac" ? 0.15 : 0.9), n = Math.ceil((half * 2) / 1.5), first = pos.length / 3;
    c.set(SURFACE_COLOR[r.surface]);
    for (let i = 0; i < r.n; i++) {
      // Lines stop where another road joins
      let open = 1;
      land.roads.forEach((q, j) => {
        if (j === id) return;
        for (const e of j > id ? [0, q.n - 1] : Array.from({ length: q.n }, (_, k) => k)) if (!(q.loop && j > id)) open = Math.min(open, smoothstep(q.width / 2 + r.width / 2 - 2, q.width / 2 + r.width / 2 + 3, Math.hypot(q.x[e] - r.x[i], q.z[e] - r.z[i])));
      });
      for (let k = 0; k <= n; k++) {
        const o = (k / n - 0.5) * 2 * half, x = r.x[i] + Math.cos(r.yaw[i]) * o, z = r.z[i] - Math.sin(r.yaw[i]) * o, e = 1.5;
        pos.push(x, land.ground(x, z) + 0.035 + (r.surface === "tarmac" ? 0.02 : 0), z);
        const dx = land.ground(x - e, z) - land.ground(x + e, z), dz = land.ground(x, z - e) - land.ground(x, z + e), l = Math.hypot(dx, e * 2, dz);
        nor.push(dx / l, (e * 2) / l, dz / l);
        lane.push(o, i * STEP, r.width / 2, r.surface !== "tarmac" ? -1 : r.width > 15 ? 2 + open : open);
        col.push(c.r, c.g, c.b);
        const a = first + i * (n + 1) + k;
        if (i < r.n - 1 && k < n) idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("aLane", new THREE.Float32BufferAttribute(lane, 4));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const m = new THREE.MeshPhongMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -6, specular: 0, shininess: 60 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uWet = wet;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aLane; varying vec4 vLane; varying vec3 vWorld;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLane = aLane; vWorld = position;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nuniform float uWet; varying vec4 vLane; varying vec3 vWorld; ${GLSL_NOISE}`).replace("#include <color_fragment>", `#include <color_fragment>
      float d = abs(vLane.x), hw = vLane.z, tar = step(-0.5, vLane.w), strip = step(1.5, vLane.w), open = vLane.w - strip*2.0;
      float fine = vnoise(vWorld.xz*2.6), mid = vnoise(vWorld.xz*0.4);
      if (d > hw + (1.0-tar)*((mid-0.5)*1.3 + (fine-0.5)*0.8)) discard;
      vec3 c = diffuseColor.rgb * (0.94 + (fine-0.5)*mix(0.16, 0.07, tar) + (mid-0.5)*0.12);
      float rut = smoothstep(0.6, 0.1, abs(d - 0.95)) * (1.0-tar) + 0.3*tar*(1.0-strip)*smoothstep(0.7, 0.1, abs(d - hw*0.5));
      c *= 1.0 - rut*0.17;
      float aa = fwidth(vLane.x) + 0.01;
      float mids = (1.0 - smoothstep(0.07, 0.07+aa, d)) * step(fract(vLane.y/mix(9.0, 14.0, strip)), 0.42);
      float side = 1.0 - smoothstep(0.06, 0.06+aa, abs(d - hw + 0.32));
      float bars = strip * step(vLane.y, 15.0) * step(4.0, vLane.y) * step(0.5, fract(d/2.2)) * step(d, hw-1.5);
      c = mix(c, vec3(0.80,0.79,0.73), max(max(mids, side)*open, bars) * tar * (0.72+0.28*fine));
      diffuseColor.rgb = c * (1.0 - uWet*0.38);`).replace("#include <specularmap_fragment>", "float specularStrength = uWet * (0.25 + 0.75*smoothstep(0.35, 0.7, mid)) * tar * 6.0;");
  };
  // Phong multiplies by `specular`; the wet shine is switched by the strength above
  m.specular.set(0x55606a);
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  return mesh;
}

/** Grass that is only ever round the camera: the same tufts, wrapped along as you move, set on the land by the shader */
export class Grass {
  readonly mesh: THREE.Mesh;
  readonly at = { value: new THREE.Vector3() };
  private readonly map: THREE.DataTexture;
  constructor(land: Island, time: { value: number }, detail: number) {
    const n = Math.round(6200 * detail), box = 76, r = rng(3), pos = new Float32Array(n * 27), spot = new Float32Array(n * 36), col = new Float32Array(n * 27), c = new THREE.Color();
    let v = 0;
    for (let i = 0; i < n; i++) {
      const x = r() * box, z = r() * box, s = 0.55 + r() * 0.8, dry = r();
      for (let b = 0; b < 3; b++) {
        const a = r() * 6.28, lean = 0.06 + r() * 0.14, tall = (0.24 + r() * 0.24) * s, w = 0.042;
        c.set(dry < 0.4 ? 0xb09a4a : 0x6f8a3c).multiplyScalar(0.85 + r() * 0.3);
        for (const [px, py, k] of [[-w, 0, 0.62], [w, 0, 0.62], [0, tall, 1.12]]) {
          pos.set([Math.cos(a) * px + (py ? Math.sin(a) * lean : 0) + Math.sin(a) * 0.06, py, Math.sin(a) * px + (py ? Math.cos(a) * lean : 0) + Math.cos(a) * 0.06], v * 3);
          spot.set([x, z, py, r()], v * 4);
          col.set([c.r * k, c.g * k, c.b * k], v * 3);
          v++;
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aSpot", new THREE.BufferAttribute(spot, 4));
    const data = new Float32Array(land.h.length * 2);
    land.h.forEach((h, i) => data.set([h, land.edge[i]], i * 2));
    this.map = new THREE.DataTexture(data, GRID.nx, GRID.nz, THREE.RGFormat, THREE.FloatType);
    this.map.needsUpdate = true;
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uLand: { value: this.map }, uCam: this.at, uTime: time });
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>
        attribute vec4 aSpot; uniform highp sampler2D uLand; uniform vec3 uCam; uniform float uTime;
        vec2 landAt(vec2 p){ vec2 f = (p - vec2(${GRID.x}.0, ${GRID.z}.0)) / ${CELL}.0; ivec2 i = clamp(ivec2(floor(f)), ivec2(0), ivec2(${GRID.nx - 2}, ${GRID.nz - 2})); f -= vec2(i);
          vec2 a = texelFetch(uLand, i, 0).rg, b = texelFetch(uLand, i+ivec2(1,0), 0).rg, c = texelFetch(uLand, i+ivec2(0,1), 0).rg, d = texelFetch(uLand, i+ivec2(1,1), 0).rg;
          return f.x + f.y < 1.0 ? a + (b-a)*f.x + (c-a)*f.y : d + (c-d)*(1.0-f.x) + (b-d)*(1.0-f.y); }`)
        .replace("#include <begin_vertex>", `
        vec2 gp = mod(aSpot.xy - uCam.xz, ${box}.0) - ${box / 2}.0 + uCam.xz; vec2 gl = landAt(gp);
        float keep = smoothstep(0.5, 2.0, gl.y) * smoothstep(1.9, 2.7, gl.x) * (1.0 - smoothstep(46.0, 58.0, gl.x)) * (1.0 - smoothstep(${box / 2 - 12}.0, ${box / 2 - 1}.0, distance(gp, uCam.xz)));
        keep *= 1.0 - step(272.0, gp.x)*step(98.0, gp.y)*step(gp.y, 204.0);
        vec2 gs = vec2(landAt(gp + vec2(1.0, 0.0)).x, landAt(gp + vec2(0.0, 1.0)).x) - gl.x; keep *= step(dot(gs, gs), 0.55);
        vec3 transformed = position * keep; transformed.xz += sin(uTime*1.7 + gp.x*0.35 + gp.y*0.22) * 0.12 * aSpot.z * keep;
        transformed += vec3(gp.x, gl.x - 0.03 - (1.0 - step(0.02, keep))*9.0, gp.y);`);
      // Lit as the ground is, from either side, so it reads as a sward and not as separate blades
      s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(vNormal);");
    };
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }
  dispose(): void {
    this.map.dispose();
  }
}

export interface Town {
  root: THREE.Group;
  windows: THREE.MeshBasicMaterial;
  lamps: THREE.MeshBasicMaterial;
  pools: THREE.MeshBasicMaterial;
  beam: THREE.Group;
  beamMat: THREE.ShaderMaterial;
}

/** Everything built, in parcels about 160 m across */
function town(land: Island): Town {
  const root = new THREE.Group(), parcels = new Map<string, Kit>(), glow = new Kit(), at = (x: number, z: number): Kit => {
    const key = `${Math.round(x / 160)},${Math.round(z / 160)}`;
    let k = parcels.get(key);
    if (!k) parcels.set(key, (k = new Kit()));
    return k;
  };
  for (const h of land.houses) {
    cottage(at(h.x, h.z), [h.x, h.y, h.z], h.yaw, h.s, h.wall, h.roof);
    const c = Math.cos(h.yaw), s = Math.sin(h.yaw);
    for (const z of [-1.5, 1.5]) for (const x of [1.66, -1.66]) glow.box(0.02, 0.6, 0.6, 0xffffff, { at: [h.x + (x * c + z * s) * h.s, h.y + 1.2 * h.s, h.z + (-x * s + z * c) * h.s], rot: [0, h.yaw, 0], scale: h.s });
  }
  // Harbour: quay wall, cranes, sheds
  let k = at(300, 150);
  const q = QUAY, mid = (q.z0 + q.z1) / 2, len = q.z1 - q.z0;
  k.box(4, 9, len - 6, 0x8f8c80, { at: [q.x - 0.6, q.y - 4.44, mid] }).box(1.1, 0.34, len - 6, 0xc9c5b6, { at: [q.x + 0.9, q.y + 0.16, mid] });
  for (let z = q.z0 + 8; z < q.z1 - 4; z += 11) k.tube(0.24, 0.3, 0.62, 12, INK.black, { at: [q.x - 0.4, q.y + 0.35, z] });
  for (const z of [186, 200]) for (const x of [306, 332]) k.box(0.8, 17, 0.8, INK.red, { at: [x, x > 320 ? 5.5 : 10.5, z] });
  for (const z of [186, 200]) k.box(34, 0.9, 0.9, INK.red, { at: [319, 18.6, z] });
  k.box(3.2, 1.5, 15, INK.yellow, { at: [323, 18.8, 193] }).box(1.8, 1.7, 1.8, INK.white, { at: [323, 17.2, 197] }).box(0.07, 9, 0.07, INK.black, { at: [323, 13.8, 193] }).box(1.6, 1.4, 1.6, INK.wood, { at: [323, 9, 193] });
  k = at(284, 194);
  k.slab([[-6, -1], [6, -1], [6, 5], [0, 8], [-6, 5]], 18, 0x3f6f7a, { at: [284, 2.6, 194], rot: [0, Math.PI / 2, 0] }).box(18.6, 0.3, 7.2, 0x4d5b60, { at: [284, 9.3, 190.8], rot: [-0.46, 0, 0] }).box(18.6, 0.3, 7.2, 0x4d5b60, { at: [284, 9.3, 197.2], rot: [0.46, 0, 0] });
  for (const z of [190, 194, 198]) k.box(0.2, 3.6, 2.8, INK.white, { at: [293.05, 4.4, z] });
  k.box(14, 5, 10, INK.white, { at: [283, 5, 112] }).box(14.8, 0.5, 10.8, INK.blue, { at: [283, 7.6, 112] }).box(7, 2, 5, INK.glass, { at: [283, 8.8, 112] }).box(7.6, 0.4, 5.6, INK.blue, { at: [283, 9.9, 112] });
  for (const z of [109, 112, 115]) k.box(0.1, 1.5, 1.8, INK.glass, { at: [290.03, 5.4, z] });
  // Church
  k = at(70, 34);
  const cy = land.ground(70, 34), cr: [number, number, number] = [0, 0.35, 0], cp = (x: number, y: number, z: number): [number, number, number] => [70 + x * Math.cos(0.35) + z * Math.sin(0.35), cy + y, 34 - x * Math.sin(0.35) + z * Math.cos(0.35)];
  k.slab([[-4, -2], [4, -2], [4, 6], [0, 10.4], [-4, 6]], 14, 0xe9e6da, { at: cp(0, 0, 2), rot: cr }).box(5, 18, 5, 0xe9e6da, { at: cp(0, 7, -7), rot: cr }).tube(3.7, 0.05, 8, 4, 0x55606a, { at: cp(0, 20, -7), rot: [0, 0.35 + Math.PI / 4, 0] });
  for (const s of [-1, 1]) {
    k.add(new THREE.BoxGeometry(6.4, 0.3, 14.6).rotateZ(-s * 0.833).translate(s * 2.1, 8.35, 2), 0x55606a, { at: cp(0, 0, 0), rot: cr });
    for (const z of [-2, 2, 6]) glow.box(0.05, 3, 1, 0xffffff, { at: cp(s * 4.03, 3.4, z), rot: cr });
  }
  // Hangar, with its mouth to the strip
  k = at(135, -154);
  const hy = land.ground(135, -154);
  const arch: [number, number][] = Array.from({ length: 13 }, (_, i) => [Math.cos((i / 12) * Math.PI) * 18, Math.sin((i / 12) * Math.PI) * 9.5]);
  k.slab([...arch, [-18, -2], [18, -2]], 17, 0x9fb0ae, { at: [135, hy, -154.4] }).box(24, 7, 0.3, 0x2b3a3f, { at: [135, hy + 3.4, -145.8] }).box(9, 7, 0.3, INK.yellow, { at: [120.5, hy + 3.4, -145.6] });
  // The old tower
  k = at(104, -264);
  const ty = land.ground(104, -264);
  for (let i = 0; i < 6; i++) k.tube(5.9 - i * 0.35, 5.6 - i * 0.35, 8, 20, i % 2 ? 0x8a8478 : 0x7b766b, { at: [104, ty + 3 + i * 8, -264] });
  k.tube(5.2, 5.2, 1.4, 20, 0x5f5b52, { at: [104, ty + 47.5, -264] }).tube(2, 1.6, 4, 12, INK.lamp, { at: [104, ty + 50, -264] }).tube(3, 0.2, 3, 16, INK.red, { at: [104, ty + 53.4, -264] });
  for (let i = 0; i < 9; i++) glow.box(0.7, 1.5, 0.2, 0xffffff, { at: [104 + Math.sin(i * 1.7) * (5.86 - i * 0.24), ty + 6 + i * 4.4, -264 + Math.cos(i * 1.7) * (5.86 - i * 0.24)], rot: [0, i * 1.7, 0] });
  // The summit light
  const ly = land.ground(-188, -160);
  lighthouse(at(-188, -160), [-188, ly - 0.6, -160], 1.75);
  // Ramps: planks on trestles
  for (const r of land.ramps) {
    k = at(r.x, r.z);
    const y = land.ground(r.x, r.z), s = Math.sin(r.yaw), c = Math.cos(r.yaw), n = 14;
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, h0 = r.h * t0 * (0.72 + 0.28 * t0), h1 = r.h * t1 * (0.72 + 0.28 * t1), o = ((t0 + t1) / 2 - 0.5) * r.l;
      k.box(r.w, 0.1, r.l / n - 0.05, i % 2 ? INK.wood : 0xc68b4f, { at: [r.x + s * o, y + (h0 + h1) / 2 - 0.04, r.z + c * o], rot: new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r.yaw).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.atan2(h1 - h0, r.l / n)))).toArray().slice(0, 3) as [number, number, number] });
      if (i % 4 === 3) for (const e of [-1, 1]) k.box(0.18, h1, 0.18, INK.woodDark, { at: [r.x + s * o + c * e * (r.w / 2 - 0.2), y + h1 / 2 - 0.1, r.z + c * o - s * e * (r.w / 2 - 0.2)] });
    }
    k.box(r.w + 0.1, 0.3, 0.12, INK.red, { at: [r.x + (s * r.l) / 2, y + r.h - 0.12, r.z + (c * r.l) / 2], rot: [0, r.yaw, 0] });
  }
  // The pen at Gull Farm
  k = at(-116, 112);
  for (let i = 0; i < 22; i++) {
    const a = (i / 26) * Math.PI * 2 + 0.9, x = -116 + Math.cos(a) * 10, z = 112 + Math.sin(a) * 10, y = land.ground(x, z);
    k.box(0.14, 1.2, 0.14, INK.woodDark, { at: [x, y + 0.5, z] }).box(0.07, 0.12, 2.5, INK.wood, { at: [x, y + 0.85, z], rot: [0, -a, 0] }).box(0.07, 0.12, 2.5, INK.wood, { at: [x, y + 0.45, z], rot: [0, -a, 0] });
  }
  // Beach huts in a row
  for (let i = 0; i < 6; i++) cottage(at(-60, 240), [-68 + i * 6.4, land.ground(-68 + i * 6.4, 238), 238 - i * 0.4], Math.PI / 2, 0.72, [INK.red, INK.white, INK.yellow, INK.blue, INK.white, INK.red][i], 0x55606a);
  // Street lamps
  const lamp = new Kit(), pool: { x: number; y: number; z: number; yaw: number; s: number }[] = [], posts: typeof pool = [];
  lamp.ball(0.2, 0xffffff, { at: [0, 4.3, 0] }, 2);
  for (const [road, from, to] of [[1, 8, 356], [2, 6, 86], [0, 6, 96], [0, 246, 340]]) {
    const r = land.roads[road];
    for (let s = from; s < Math.min(to, r.length); s += 27) {
      const i = Math.round(s / STEP), side = Math.round(s / 27) % 2 ? 1 : -1, o = side * (r.width / 2 + 0.7), x = r.x[i] + Math.cos(r.yaw[i]) * o, z = r.z[i] - Math.sin(r.yaw[i]) * o;
      if (land.edgeAt(x, z) < 0.3) continue;
      posts.push({ x, y: land.ground(x, z), z, yaw: 0, s: 1 });
      pool.push({ x: x - Math.cos(r.yaw[i]) * side * 1.6, y: land.ground(x, z) + 0.14, z: z + Math.sin(r.yaw[i]) * side * 1.6, yaw: 0, s: 1 });
    }
  }
  root.add(scatter(new Kit().tube(0.07, 0.05, 4.2, 10, INK.black, { at: [0, 2.05, 0] }).tube(0.13, 0.13, 0.4, 10, INK.black, { at: [0, 0.2, 0] }).tube(0.3, 0.05, 0.24, 12, INK.black, { at: [0, 4.56, 0] }).geometry(), posts));
  const lamps = new THREE.MeshBasicMaterial({ color: 0xcfd6cf }), lampMesh = scatter(lamp.geometry(), posts, lamps);
  const disc = new THREE.CircleGeometry(6.5, 24).rotateX(-Math.PI / 2), shade = disc.getAttribute("position"), fade = new Float32Array(shade.count * 3);
  for (let i = 0; i < shade.count; i++) fade.fill(i ? 0 : 1, i * 3, i * 3 + 3);
  disc.setAttribute("color", new THREE.BufferAttribute(fade, 3));
  const pools = new THREE.MeshBasicMaterial({ color: 0x6b4a1c, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12, fog: false }), poolMesh = scatter(disc, pool, pools);
  for (const m of [lampMesh, poolMesh]) m.castShadow = m.receiveShadow = false;
  root.add(lampMesh, poolMesh);
  for (const p of parcels.values()) root.add(p.mesh());
  const windows = new THREE.MeshBasicMaterial({ color: INK.glass }), panes = new THREE.Mesh(glow.geometry(), windows);
  root.add(panes);
  // The beam
  const beam = new THREE.Group(), beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uP: { value: 0 } },
    vertexShader: `varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uP; varying vec2 vU; void main(){ float a = pow(1.0 - vU.y, 1.8) * 0.4; gl_FragColor = vec4(vec3(1.0,0.84,0.55) * a * uP, 1.0); }`,
  });
  for (const s of [-1, 1]) {
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(26, 1.2, 260, 24, 1, true).translate(0, 130, 0), beamMat);
    cone.rotation.z = (s * Math.PI) / 2;
    beam.add(cone);
  }
  beam.position.set(-188, ly - 0.6 + 14.2 * 1.75, -160);
  root.add(beam);
  return { root, windows, lamps, pools, beam, beamMat };
}

function woods(land: Island): THREE.Group {
  const g = new THREE.Group();
  for (const kind of ["pine", "gorse", "rock"] as const) {
    const geo = treeGeometry(kind), parcels = new Map<string, typeof land.trees>();
    for (const t of land.trees) if (t.kind === kind) {
      const key = `${Math.round(t.x / 110)},${Math.round(t.z / 110)}`, l = parcels.get(key);
      if (l) l.push(t);
      else parcels.set(key, [t]);
    }
    const mat = paint();
    // The wind leans every pine the same way, so only a little turn is allowed
    for (const l of parcels.values()) g.add(scatter(geo, l.map((t) => ({ ...t, y: t.y - 0.15, yaw: kind === "pine" ? (t.yaw - 3.14) * 0.12 : t.yaw })), mat));
  }
  return g;
}

const C = (h: number) => new THREE.Color(h);
interface Key { h: number; top: THREE.Color; hor: THREE.Color; fog: THREE.Color; deep: THREE.Color; shallow: THREE.Color; sun: THREE.Color; power: number; sky: THREE.Color; ground: THREE.Color; amb: number; night: number }
const key = (h: number, top: number, hor: number, fog: number, deep: number, shallow: number, sun: number, power: number, sky: number, ground: number, amb: number, night: number): Key => ({ h, top: C(top), hor: C(hor), fog: C(fog), deep: C(deep), shallow: C(shallow), sun: C(sun), power, sky: C(sky), ground: C(ground), amb, night });
const NIGHT = [0x0d1935, 0x33507e, 0x24395f, 0x0e2038, 0x203c60, 0x9db8ea, 0.95, 0x587ab8, 0x202a48, 1.25, 1] as const;
const DAY: Key[] = [
  key(0, ...NIGHT), key(4.6, ...NIGHT),
  key(6.2, 0x4a7199, 0xf0b98d, 0xdcb096, 0x21536b, 0x5d8f98, 0xffb87a, 1.9, 0x9fb2cc, 0x6a5a4a, 1.35, 0.35),
  key(8, 0x2f82a8, 0xd9e8dd, 0xc6dcd6, 0x15616f, 0x3f9e9f, 0xffe6bd, 2.9, 0xa9d0e0, 0x74734a, 1.5, 0),
  key(12.5, 0x2a86a6, 0xd3ebe2, 0xc3e0da, 0x146473, 0x41a3a2, 0xfff4dc, 3.2, 0xa9d4e0, 0x74734a, 1.6, 0),
  key(16.5, 0x2f7c9e, 0xe8e3c6, 0xd6d9c4, 0x165a69, 0x4a9a96, 0xffe9ba, 3.0, 0xb0cddb, 0x7a6c45, 1.5, 0),
  key(19, 0x44648c, 0xf5a96b, 0xe2a57c, 0x1f4a61, 0x6d8c8c, 0xff9a52, 2.3, 0xa9aac4, 0x6b5040, 1.3, 0.25),
  key(20.6, 0x243660, 0xb0708a, 0x85688a, 0x16304c, 0x3f5c7a, 0xd98a90, 1.1, 0x7c86b4, 0x3a3450, 1.2, 0.8),
  key(22, ...NIGHT), key(24, ...NIGHT),
];

/** The whole island ready to look at, and the hour and weather it is seen in */
export class Scenery {
  readonly time = { value: 0 };
  readonly sky = new Sky({ top: 0, horizon: 0, sun: [0.5, 0.5, 0.5], sunColor: 0xfff6dc, sunSize: 0.032, clouds: 1, stars: 0 }, 1100);
  readonly sea = new Sea({ deep: 0, shallow: 0, foam: 0xf5fbf7, waves: 0.3, sun: [0.5, 0.5, 0.5], glint: 0.8 }, 3600, 110);
  readonly sun: THREE.DirectionalLight;
  readonly grass: Grass;
  night = 0;
  cube: THREE.WebGLCubeRenderTarget | null = null;
  private readonly hemi = new THREE.HemisphereLight();
  private readonly town: Town;
  private readonly wet = { value: 0 };
  private readonly fog = new THREE.Fog(0, 80, 900);
  private cubeAt = -9;
  private readonly stage: Stage;
  private readonly grey = C(0x7b8a90);

  constructor(scene: THREE.Scene, land: Island, stage: Stage) {
    this.stage = stage;
    this.sun = stage.sun(0xffffff, 3, [0.5, 0.7, 0.5], 46);
    this.grass = new Grass(land, this.time, stage.spec.detail);
    this.town = town(land);
    scene.fog = this.fog;
    scene.add(this.sky.mesh, this.sea.mesh, this.sun, this.sun.target, this.hemi, terrain(land, this.time), roads(land, this.wet), this.town.root, woods(land), this.grass.mesh);
  }

  update(dt: number, hour: number, rain: number, waves: number, camera: THREE.Camera): void {
    this.time.value += dt;
    let i = 0;
    while (DAY[i + 1].h < hour) i++;
    const a = DAY[i], b = DAY[i + 1], t = smoothstep(a.h, b.h, hour), s = this.sky.mesh.material.uniforms, w = this.sea.mesh.material.uniforms, dull = rain * 0.72, night = (this.night = clamp01(lerp(a.night, b.night, t) + rain * 0.25)), dark = 1 - lerp(a.night, b.night, t) * 0.75;
    const mixed = (to: THREE.Color, k: "top" | "hor" | "fog" | "deep" | "shallow" | "sun" | "sky" | "ground", grey: number) => {
      to.lerpColors(a[k], b[k], t);
      if (grey) to.lerp(TMP.copy(this.grey).multiplyScalar(dark), grey);
    };
    mixed(s.uTop.value, "top", dull); mixed(s.uHor.value, "hor", dull); mixed(this.fog.color, "fog", dull);
    mixed(w.uDeep.value, "deep", dull * 0.5); mixed(w.uShallow.value, "shallow", dull * 0.6);
    mixed(this.sun.color, "sun", dull * 0.5); mixed(this.hemi.color, "sky", dull * 0.4); mixed(this.hemi.groundColor, "ground", 0);
    this.sun.intensity = lerp(a.power, b.power, t) * (1 - rain * 0.55);
    this.hemi.intensity = lerp(a.amb, b.amb, t);
    this.fog.near = lerp(110, 30, rain);
    this.fog.far = lerp(980, 420, rain);
    s.uStars.value = clamp01(night * 1.4 - 0.4) * (1 - rain);
    s.uClouds.value = lerp(1, 0.35, night);
    s.uSize.value = rain > 0.4 ? 0 : 0.032;
    w.uAmp.value = waves;
    w.uGlint.value = 0.8 * (1 - rain);
    this.wet.value = rain;
    // The sun until dusk, then the moon; neither so low that shadows run off the island
    const day = hour > 5.4 && hour < 20.6, p = day ? (hour - 5.4) / 15.2 : ((hour + 3.4) % 24) / 8.8, el = Math.sin(p * Math.PI), dir = TMP3.set(Math.cos(p * Math.PI) * 0.9, 0.12 + el * 0.75, 0.42).normalize();
    s.uSun.value.copy(dir);
    w.uSun.value.copy(dir);
    s.uSunCol.value.copy(this.sun.color);
    dir.y = Math.max(dir.y, 0.34);
    (this.sun.userData.dir as THREE.Vector3).copy(dir.normalize()).multiplyScalar(46 * 2.5);
    const on = smoothstep(0.3, 0.6, night);
    this.town.windows.color.setHex(INK.glass).lerp(TMP.setHex(0xffc668), on);
    this.town.lamps.color.setHex(0xcfd6cf).lerp(TMP.setHex(0xffd98c), on);
    this.town.pools.color.setHex(0x8a5f24).multiplyScalar(on);
    this.town.beamMat.uniforms.uP.value = on;
    this.town.beam.visible = on > 0.01;
    this.town.beam.rotation.y = this.time.value * 0.5;
    this.grass.at.value.copy(camera.position);
    this.sky.update(this.time.value, camera);
    this.sea.update(this.time.value);
    // Under the camera, in steps, so its waves stay where they are in the world
    this.sea.mesh.position.set(Math.round(camera.position.x / 24) * 24, 0, Math.round(camera.position.z / 24) * 24);
    const look = hour + rain * 3;
    if (Math.abs(look - this.cubeAt) > 0.8) {
      this.cubeAt = look;
      this.cube?.dispose();
      this.cube = skyCube(this.stage.renderer, this.sky, TMP.setHex(0x6d7a45).multiplyScalar(dark));
      this.onCube(this.cube.texture);
    }
  }
  onCube: (t: THREE.CubeTexture) => void = () => {};

  dispose(): void {
    this.cube?.dispose();
    this.grass.dispose();
  }
}
const TMP = new THREE.Color(), TMP3 = new THREE.Vector3();
