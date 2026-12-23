import * as THREE from "three";
import { Kit, scatter } from "../../engine/kit.ts";
import { clamp, clamp01, fbm, lerp, noise2, rng, smoothstep, TAU } from "../../engine/math.ts";
import { aimSun, type Stage } from "../../engine/stage.ts";
import { Rainfall } from "../../engine/world.ts";
import { STEP, type Track } from "../gp/track.ts";
import { cottage, lighthouse, sheep } from "../models.ts";
import type { RoadEvent } from "./events.ts";
import { HOURS, LANDS, type HourLook, type LandLook } from "./looks.ts";
import { asphaltTex, board, glowTex, leafTex, noiseTex } from "./textures.ts";

type Uniforms = Record<string, { value: unknown }>;
interface Spot { x: number; y: number; z: number; yaw: number; s: number }
/** Cars whose lamps the wet road can mirror */
export const LAMPS = 8;

/** The air between the eye and everything else: thicker low down and far off, and lit by the sun behind it */
const AIR = /* glsl */ `
uniform vec3 uAirC, uAirGlow, uAirSun; uniform float uAirK;
vec3 throughAir(vec3 c, vec3 w){
  vec3 v = w - cameraPosition; float d = length(v); v /= d;
  float f = 1.0 - exp(-d * uAirK * mix(1.25, 0.6, clamp(w.y * 0.008, 0.0, 1.0)));
  float s = max(0.0, dot(v, uAirSun));
  return mix(c, uAirC + uAirGlow * (pow(s, 6.0) * 0.5 + pow(s, 40.0) * 0.7), f * f * (3.0 - 2.0 * f) * 0.4 + f * 0.6);
}`;
const LAND = /* glsl */ `
uniform sampler2D uNoise; uniform vec3 uGrassA, uGrassB, uBloom, uRock, uShore; uniform float uSeaY;
vec3 landAt(vec3 w, float up, out float rough){
  vec4 a = texture2D(uNoise, w.xz * 0.0031), b = texture2D(uNoise, w.xz * 0.021 + 0.3), c = texture2D(uNoise, w.xz * 0.17), d = texture2D(uNoise, w.xz * 0.9);
  float mixy = smoothstep(0.35, 0.65, a.r * 0.6 + b.g * 0.4);
  vec3 g = mix(uGrassA, uGrassB, mixy);
  g = mix(g, uBloom, smoothstep(0.6, 0.78, b.r * 0.55 + a.g * 0.45) * 0.55);
  g *= 0.62 + 0.42 * c.g + 0.34 * (d.b - 0.35);
  float stone = smoothstep(0.86, 0.72, up + (b.g - 0.5) * 0.12);
  vec3 r = uRock * (0.5 + 0.6 * c.a + 0.3 * (d.g - 0.5)) * (0.8 + 0.4 * b.a);
  vec3 q = mix(g, r, stone);
  float low = smoothstep(uSeaY + 3.2, uSeaY + 1.4, w.y + b.r * 1.6);
  rough = mix(1.0, 0.85, stone);
  q = mix(q, uShore * (0.82 + 0.3 * d.b), low);
  return mix(q, q * 0.45, smoothstep(uSeaY + 0.9, uSeaY + 0.2, w.y));
}`;
const VW = "varying vec3 vW;";

export interface Lamp { x: number; y: number; z: number; on: number }

/** Everything in a race that isn't a car */
export class World {
  readonly scene = new THREE.Scene();
  readonly hour: HourLook;
  readonly land: LandLook;
  readonly track: Track;
  private readonly event: RoadEvent;
  private readonly detail: number;
  private readonly seaY: number;
  private readonly sun: THREE.DirectionalLight;
  readonly sunDir: THREE.Vector3;
  private readonly air: Uniforms;
  private readonly sky: Uniforms;
  private readonly road: Uniforms;
  private readonly landU: Uniforms;
  private readonly sea: Uniforms;
  private readonly time = { value: 0 };
  private readonly envs: { wet: number; map: THREE.Texture }[] = [];
  private readonly rain: Rainfall | null;
  private readonly fields: { x0: number; z0: number; w: number; cell: number; d: Float32Array };
  private readonly fine: { x0: number; z0: number; cell: number; w: number; tex: THREE.DataTexture };
  private readonly tuftU: Uniforms;
  private readonly signals: THREE.MeshStandardMaterial[] = [];
  private readonly parcels: THREE.InstancedMesh[] = [];
  private readonly beam: THREE.SpotLight | null = null;
  readonly skyMesh: THREE.Mesh;
  /** Where the lamps beside the road stand */
  readonly lamps: Lamp[] = [];
  /** World y of the finish and how far round it is */
  readonly finishAt: number;

  constructor(track: Track, event: RoadEvent, length: number, stage: Stage) {
    this.track = track;
    this.event = event;
    this.hour = HOURS[event.hour];
    this.land = LANDS[event.land];
    this.detail = stage.spec.detail;
    this.finishAt = length % track.length;
    const { hour, land, scene } = this, C = (v: number, k = 1) => ({ value: new THREE.Color(v).multiplyScalar(k) });
    const round = track.yaw[0] + (hour.round * Math.PI) / 180, up = (hour.up * Math.PI) / 180;
    this.sunDir = new THREE.Vector3(Math.sin(round) * Math.cos(up), Math.sin(up), Math.cos(round) * Math.cos(up));
    this.seaY = Math.min(...track.y) - 5.5;
    this.air = { uAirC: C(hour.horizon, hour.sky), uAirGlow: C(hour.glow, hour.power * 0.3), uAirSun: { value: this.sunDir }, uAirK: { value: hour.haze } };
    this.sky = { ...this.air, uNoise: { value: noiseTex() }, uTop: C(hour.zenith, hour.sky), uSunC: C(hour.sun, hour.power), uStars: { value: hour.stars }, uClouds: { value: hour.clouds }, uWet: { value: event.wet[0] }, uTime: this.time, uDisc: { value: hour.dark > 0.9 ? 7 : 28 }, uGround: C(land.grassA, hour.sky * 0.35) };
    this.landU = { ...this.air, uNoise: { value: noiseTex() }, uGrassA: C(land.grassA), uGrassB: C(land.grassB), uBloom: C(land.bloom), uRock: C(land.rock), uShore: C(land.shore), uSeaY: { value: this.seaY } };
    this.road = {
      ...this.landU, uAsphalt: { value: asphaltTex() }, uHalf: { value: track.spec.half }, uLen: { value: track.length }, uWet: { value: event.wet[0] }, uTime: this.time, uGuide: { value: 0 }, uSpeed: { value: 0 }, uAt: { value: 0 }, uDark: { value: hour.dark },
      uFinish: { value: this.finishAt }, uHeads: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4()) }, uTails: { value: Array.from({ length: LAMPS }, () => new THREE.Vector4()) }, uGlowC: C(hour.dark > 0.9 ? 0xffb066 : 0xffc890, 1),
    };
    this.sea = { ...this.air, uNoise: { value: noiseTex() }, uTime: this.time };
    this.skyMesh = this.makeSky();
    scene.add(this.skyMesh);

    // The sky lights everything: once as it is at the start, and again for each stage of a change in the weather
    const from = event.wet[0], to = event.wet[1], n = Math.abs(to - from) > 0.25 ? 4 : 1, pm = new THREE.PMREMGenerator(stage.renderer), stand = new THREE.Scene();
    stand.add(this.skyMesh);
    for (let i = 0; i < n; i++) {
      const wet = n > 1 ? lerp(from, to, i / (n - 1)) : from;
      this.sky.uWet.value = wet;
      this.envs.push({ wet, map: pm.fromScene(stand, 0, 1, 3000).texture });
    }
    pm.dispose();
    this.sky.uWet.value = from;
    scene.add(this.skyMesh);
    scene.environment = this.envs[0].map;
    // A camera in the dark lets in more of what light there is
    scene.environmentIntensity = 1 + hour.dark * 1.3;
    scene.userData.free = this.envs.map((e) => e.map);

    this.sun = stage.sun(hour.sun, hour.power, this.sunDir.toArray() as [number, number, number], 42);
    scene.add(this.sun, this.sun.target);
    if (hour.dark > 0.5) {
      this.beam = new THREE.SpotLight(0xfff0d8, 260, 130, 0.52, 0.75, 1.25);
      scene.add(this.beam, this.beam.target);
    }
    this.fields = this.distances();
    this.fine = this.field4();
    this.tuftU = { ...this.landU, uField: { value: this.fine.tex }, uFieldAt: { value: new THREE.Vector4(this.fine.x0, this.fine.z0, this.fine.cell * this.fine.w, 0) }, uEye: { value: new THREE.Vector3() }, uTime: this.time, uHalf: { value: track.spec.half }, uReach: { value: 78 }, uTall: { value: land.tuft }, uDark: { value: hour.dark > 0.5 ? hour.dark : 0 }, uGlowC: C(hour.dark > 0.9 ? 0xffb066 : 0xffc890, 1), uSunC: C(hour.sun, hour.power) };
    scene.add(this.ground(), this.ribbon(), this.makeSea());
    this.sides();
    if (this.detail > 0.5) scene.add(this.grass());
    this.trees();
    this.dress();
    this.rain = Math.max(from, to) > 0.05 ? new Rainfall(this.detail * 1.6) : null;
    if (this.rain) scene.add(this.rain.mesh);
  }

  // ── Land ──

  private distances(): World["fields"] {
    const { x, z, n } = this.track, cell = 14, pad = 520, x0 = Math.min(...x) - pad, z0 = Math.min(...z) - pad, w = Math.ceil((Math.max(Math.max(...x) - x0, Math.max(...z) - z0) + pad) / cell), d = new Float32Array((w + 1) ** 2);
    for (let j = 0; j <= w; j++) for (let i = 0; i <= w; i++) {
      const px = x0 + i * cell, pz = z0 + j * cell;
      let best = Infinity;
      for (let q = 0; q < n; q += 4) {
        const dx = x[q] - px, dz = z[q] - pz, s = dx * dx + dz * dz;
        if (s < best) best = s;
      }
      d[j * (w + 1) + i] = Math.sqrt(best);
    }
    return { x0, z0, w, cell, d };
  }
  private far(x: number, z: number): number {
    const { x0, z0, w, cell, d } = this.fields, u = clamp((x - x0) / cell, 0, w - 0.001), v = clamp((z - z0) / cell, 0, w - 0.001), i = Math.floor(u), j = Math.floor(v), a = j * (w + 1) + i;
    return lerp(lerp(d[a], d[a + 1], u - i), lerp(d[a + w + 1], d[a + w + 2], u - i), v - j);
  }
  /** Exact distance to the middle of the road */
  private near(x: number, z: number): number {
    const t = this.track;
    let best = Infinity;
    for (let q = 0; q < t.n; q += 2) best = Math.min(best, (t.x[q] - x) ** 2 + (t.z[q] - z) ** 2);
    return Math.sqrt(best);
  }
  /** Land away from the road. Close to it the ribbon covers this, and it is kept out of sight beneath */
  height(x: number, z: number, d = this.far(x, z)): number {
    const { spec } = this.track, { land } = this, out = Math.max(0, d - spec.half - 15), far = smoothstep(0, 300, out), n = fbm(x / 520, z / 520, spec.seed + 40, 4);
    const hill = far * (n * land.rise + land.lift) + smoothstep(0, 40, out) * noise2(x / 60, z / 60, spec.seed + 9) * 2.2;
    // Past the edge of the map everything goes under
    const { x0, z0, w, cell } = this.fields, rim = Math.min(x - x0, z - z0, x0 + w * cell - x, z0 + w * cell - z);
    return this.track.ground(x, z) + hill - (1 - smoothstep(0, 170, rim)) * 60 - 0.9 * (1 - smoothstep(spec.half + 9, spec.half + 18, d));
  }
  /** What can be stood on: the ribbon near the road, the land beyond it */
  private stand(x: number, z: number, d: number): number {
    return d < this.track.spec.half + 14 ? this.track.ground(x, z) : this.height(x, z, d);
  }

  /** Height and distance from the road every few metres, for the grass to read in its shader */
  private field4(): World["fine"] {
    const f = this.fields, w = 512, cell = (f.w * f.cell) / w, d = new Float32Array(w * w).fill(1e6), t = this.track, reach = Math.ceil(40 / cell);
    for (let q = 0; q < t.n; q++) {
      const ci = Math.round((t.x[q] - f.x0) / cell), cj = Math.round((t.z[q] - f.z0) / cell);
      for (let j = Math.max(0, cj - reach); j <= Math.min(w - 1, cj + reach); j++) for (let i = Math.max(0, ci - reach); i <= Math.min(w - 1, ci + reach); i++) d[j * w + i] = Math.min(d[j * w + i], Math.hypot(f.x0 + i * cell - t.x[q], f.z0 + j * cell - t.z[q]));
    }
    const px = new Uint16Array(w * w * 2), half = THREE.DataUtils.toHalfFloat;
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      const a = j * w + i, x = f.x0 + i * cell, z = f.z0 + j * cell, near = d[a] < 60 ? d[a] : 90;
      px[a * 2] = half(near < 60 ? this.stand(x, z, near) : 0);
      px[a * 2 + 1] = half(near);
    }
    const tex = new THREE.DataTexture(px, w, w, THREE.RGFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return { x0: f.x0 - cell / 2, z0: f.z0 - cell / 2, cell, w, tex };
  }

  /** A lit material with this world's air in front of it */
  private mat(o: THREE.MeshStandardMaterialParameters, u: Uniforms = this.air, edit?: (s: { vertexShader: string; fragmentShader: string }) => void, key = "plain"): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial(o);
    m.customProgramCacheKey = () => `redline-${key}`;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${VW}`)
        .replace("#include <project_vertex>", "#include <project_vertex>\n{ vec4 aw = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\naw = instanceMatrix * aw;\n#endif\nvW = (modelMatrix * aw).xyz; }");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\n${VW}\n${AIR}`).replace("#include <opaque_fragment>", "outgoingLight = throughAir(outgoingLight, vW);\n#include <opaque_fragment>");
      edit?.(s);
    };
    return m;
  }

  private ground(): THREE.Mesh {
    const { x0, z0, w, cell, d } = this.fields, g = new THREE.PlaneGeometry(w * cell, w * cell, w, w).rotateX(-Math.PI / 2).translate(x0 + (w * cell) / 2, 0, z0 + (w * cell) / 2), p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) p.setY(i, this.height(p.getX(i), p.getZ(i), d[i]));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.mat({ roughness: 1 }, this.landU, (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWN;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWN = normal;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vWN; ${LAND}`)
        .replace("#include <color_fragment>", "vec3 wn = normalize(vWN); float landRough; vec4 bump = texture2D(uNoise, vW.xz * 0.045), bump2 = texture2D(uNoise, vW.xz * 0.045 + vec2(0.004, 0.0)), bump3 = texture2D(uNoise, vW.xz * 0.045 + vec2(0.0, 0.004)); wn = normalize(wn + vec3(bump.a - bump2.a, 0.0, bump.a - bump3.a) * 1.1); diffuseColor.rgb = landAt(vW, wn.y, landRough);")
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);")
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = landRough;");
    }, "ground"));
    m.receiveShadow = true;
    return m;
  }

  // ── Road ──

  private ribbon(): THREE.Mesh {
    const t = this.track, { half } = t.spec, n = t.n, pos: number[] = [], nor: number[] = [], at: number[] = [], info: number[] = [], idx: number[] = [], cols = 13;
    // Kerbs only where the road really bends
    const kerb = Float64Array.from(t.k, (_, i) => {
      let k = 0;
      for (let j = -5; j <= 5; j++) k = Math.max(k, Math.abs(t.k[t.i(i + j)]));
      return clamp01((k - 0.009) / 0.004);
    });
    this.plan = new THREE.Float32BufferAttribute(new Float32Array((n + 1) * cols), 1).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i <= n; i++) {
      const a = t.i(i), s = i * t.ds, wl = t.wallL[a], wr = t.wallR[a];
      const across = [wl + 6, wl + 0.6, (wl + half) / 2 + 0.8, half + 1.3, half * 0.66, half * 0.33, 0, -half * 0.33, -half * 0.66, -half - 1.3, -(wr + half) / 2 - 0.8, -wr - 0.6, -wr - 6];
      across.forEach((lat, c) => {
        // On the inside of a bend the strip may not fold over itself
        const l = t.k[a] * lat > 0.9 ? Math.sign(lat) * Math.abs(0.9 / t.k[a]) : lat, x = t.x[a] + Math.cos(t.yaw[a]) * l, z = t.z[a] - Math.sin(t.yaw[a]) * l, e = 1.5;
        pos.push(x, t.ground(x, z) + (c === 0 || c === cols - 1 ? -0.9 : 0), z);
        const gx = (t.ground(x + e, z) - t.ground(x - e, z)) / (2 * e), gz = (t.ground(x, z + e) - t.ground(x, z - e)) / (2 * e), l3 = Math.hypot(gx, 1, gz);
        nor.push(-gx / l3, 1 / l3, -gz / l3);
        at.push(s, lat);
        info.push(t.line[a], kerb[a], t.k[a] * 100);
        if (i < n && c < cols - 1) {
          const v = i * cols + c;
          idx.push(v, v + 1, v + cols, v + 1, v + cols + 1, v + cols);
        }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("at", new THREE.Float32BufferAttribute(at, 2));
    g.setAttribute("info", new THREE.Float32BufferAttribute(info, 3));
    g.setAttribute("plan", this.plan);
    // The first triangle decides which way round they all are
    const A = new THREE.Vector3(...pos.slice(0, 3)), B = new THREE.Vector3(...pos.slice(3, 6)), D = new THREE.Vector3(...pos.slice(cols * 3, cols * 3 + 3));
    if (B.sub(A).cross(D.sub(A)).y < 0) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    g.setIndex(idx);
    const m = this.mat({ roughness: 0.9 }, this.road, (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 at; attribute vec3 info; attribute float plan; varying vec2 vAt; varying vec4 vInfo; varying vec3 vWN;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = at; vInfo = vec4(info, plan); vWN = normal;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", /* glsl */ `#include <common>
        varying vec2 vAt; varying vec4 vInfo; varying vec3 vWN; ${LAND}
        uniform sampler2D uAsphalt; uniform vec3 uGlowC; uniform vec4 uHeads[${LAMPS}], uTails[${LAMPS}]; uniform float uHalf, uLen, uWet, uTime, uGuide, uSpeed, uAt, uDark, uFinish;
        float band(float d, float w, float aa){ return 1.0 - smoothstep(w - aa, w + aa, abs(d)); }
        float gRough; vec3 gAdd; vec3 gN;`)
        .replace("#include <color_fragment>", /* glsl */ `
        float s = vAt.x, lat = vAt.y, wide = abs(lat), aa = fwidth(lat) * 0.75 + 0.004, sa = fwidth(s) + 0.001, dist = length(cameraPosition - vW);
        gAdd = vec3(0.0); gRough = 1.0; gN = normalize(vWN);
        vec4 broad = texture2D(uNoise, vW.xz * 0.011), mid = texture2D(uNoise, vec2(s * 0.045, lat * 0.12)), fine = texture2D(uNoise, vW.xz * 0.6);
        float verge = uHalf + 0.34 + (mid.g - 0.5) * 0.7, isRoad = 1.0 - smoothstep(verge - 0.12 - aa, verge + 0.12 + aa, wide + (fine.b - 0.5) * 0.25);
        float inKerb = band(wide - uHalf - 0.42, 0.42, aa) * smoothstep(0.35, 0.45, vInfo.y);
        isRoad = max(isRoad, inKerb);
        vec3 c = vec3(0.0);
        float pool = 0.0, film = 0.0;
        if (isRoad > 0.0) {
          vec4 st = texture2D(uAsphalt, vW.xz * 0.62), st2 = texture2D(uAsphalt, vW.zx * 0.171 + 0.37);
          float close = exp(-dist * 0.035);
          // Stones in tar, resurfaced here and there, darker where the tyres run
          vec3 tar = vec3(0.118, 0.121, 0.127) * (0.8 + 0.42 * (broad.r - 0.5) + 0.35 * (mid.r - 0.5));
          tar *= 0.8 + 0.5 * (st.b - 0.5) * mix(0.35, 1.0, close) + 0.42 * st.a * 0.6 + 0.16 * st2.a;
          float strip = step(0.68, texture2D(uNoise, vec2(floor(s / 37.0) * 0.137, step(0.0, lat) * 0.41)).r);
          tar *= 1.0 - strip * 0.28;
          float seam = max(band(lat - 0.02, 0.025, aa), strip * band(mod(s, 37.0) - 0.05, 0.05, sa)) * (1.0 - smoothstep(30.0, 90.0, dist));
          // Cracks, filled with fresh tar
          float crack = smoothstep(0.978, 0.996, texture2D(uNoise, vW.xz * 0.052 + 0.21).a) * smoothstep(0.5, 0.58, broad.g) * (1.0 - smoothstep(18.0, 60.0, dist));
          tar = mix(tar, vec3(0.022), max(seam * 0.6, crack * 0.6));
          float off = lat - vInfo.x, rubber = exp(-pow(abs(abs(off) - 0.78) * 1.9, 2.0)) * 0.55 + exp(-off * off * 0.22) * 0.25;
          rubber *= 0.45 + 0.55 * smoothstep(0.3, 1.4, abs(vInfo.z));
          tar *= 1.0 - rubber * (0.7 + 0.4 * mid.b);
          tar = mix(tar, uShore * 0.3, smoothstep(uHalf - 0.7, uHalf + 0.3, wide) * 0.35 * (0.6 + mid.g));
          gRough = 0.93 - rubber * 0.12 - st.b * 0.07;
          // Paint, worn thin by wheels
          float wear = 0.55 + 0.45 * smoothstep(0.25, 0.55, st.a * 0.7 + mid.b * 0.5), fromS = mod(s + uLen * 0.5, uLen) - uLen * 0.5, fromF = mod(s - uFinish + uLen * 0.5, uLen) - uLen * 0.5;
          float edge = band(wide - uHalf + 0.22, 0.07, aa) * step(inKerb, 0.5);
          float bend = smoothstep(0.35, 0.7, abs(vInfo.z)), dash = band(mod(s, 9.0) - 4.5, 2.0, sa), centre = mix(band(lat, 0.06, aa) * dash, max(band(lat - 0.13, 0.05, aa), band(lat + 0.13, 0.05, aa)), bend);
          vec2 ch = floor(vec2(fromF / 0.6, (lat + 40.0) / 0.6));
          float start = band(fromS - 0.0, 0.18, sa), flag = step(abs(fromF), 1.2);
          float slot = -fromS - 6.0 + 2.6, si = floor(slot / 8.0), into = mod(slot, 8.0), sideOf = mod(si, 2.0) < 0.5 ? -1.0 : 1.0, across = abs(lat - sideOf * uHalf * 0.42);
          float box = step(0.0, slot) * step(si, 7.0) * max(band(into - 0.1, 0.07, sa) * step(across, 1.2), band(across - 1.2, 0.05, aa) * step(into, 1.4));
          float white = max(max(edge, centre * 0.9), max(start, box)) * wear;
          tar = mix(tar, vec3(0.62, 0.61, 0.57) * (0.85 + 0.2 * st.a), white);
          tar = mix(tar, mod(ch.x + ch.y, 2.0) < 0.5 ? vec3(0.62) : vec3(0.03), flag * 0.92);
          gRough = mix(gRough, 0.62, max(white, flag));
          vec3 kb = mix(vec3(0.42, 0.028, 0.02), vec3(0.6, 0.59, 0.55), smoothstep(0.5 - sa, 0.5 + sa, abs(fract(s / 2.4) - 0.5) * 2.0)) * (0.72 + 0.35 * mid.g);
          c = mix(tar, kb, inKerb);
          gN = normalize(gN + vec3(st.r - 0.5, 0.0, st.g - 0.5) * -0.9 * close * (1.0 - white * 0.5) - vec3(mid.g - 0.5, 0.0, mid.r - 0.5) * 0.03);
          // Rain: first a film that darkens and shines, then standing water in the hollows
          if (uWet > 0.004) {
            float hollow = texture2D(uNoise, vec2(s * 0.0125, lat * 0.04) + 0.13).r * 0.75 + mid.g * 0.25;
            pool = smoothstep(0.66 - uWet * 0.2, 0.74 - uWet * 0.16, hollow + rubber * 0.07) * smoothstep(0.25, 0.7, uWet) * (1.0 - inKerb);
            film = smoothstep(0.0, 0.45, uWet) * (0.75 + 0.25 * mid.r);
            c *= 1.0 - 0.52 * film;
            gRough = mix(gRough, mix(0.34, 0.2, uWet) + st.b * 0.1, film);
            gRough = mix(gRough, 0.035, pool);
            vec3 flat3 = normalize(vWN);
            vec2 rp = vW.xz * 1.7; float rt = uTime * 1.4;
            vec3 rip = vec3(texture2D(uNoise, rp * 0.33 + rt * 0.11).g - texture2D(uNoise, rp * 0.33 - rt * 0.13).r, 0.0, texture2D(uNoise, rp.yx * 0.37 - rt * 0.12).g - texture2D(uNoise, rp * 0.31 + rt * 0.1).r) * 0.05 * exp(-dist * 0.03);
            gN = normalize(mix(gN, flat3 + rip, max(pool, film * 0.6)));
          }
        }
        if (isRoad < 1.0) {
          float lr; vec3 grass = landAt(vW, 1.0, lr) * 0.92;
          // Grit at the edge, and gravel to run on to outside the tight bends
          float grit = smoothstep(uHalf + 1.5 + (mid.g - 0.5) * 1.6, uHalf + 0.5, wide), trap = smoothstep(0.5, 0.9, vInfo.y) * step(0.0, -vInfo.z * lat) * smoothstep(uHalf + 7.5, uHalf + 6.6, wide + mid.r * 2.0);
          vec3 stones = uShore * (0.34 + 0.55 * fine.b) * (0.75 + 0.4 * mid.r);
          vec3 side = mix(grass, stones, max(grit * 0.85, trap)) * (1.0 - 0.3 * uWet);
          c = mix(side, c, isRoad); gRough = mix(lr, gRough, isRoad);
        }
        // Night: each lamp beside the road leaves a pool of light
        if (uDark > 0.5) { float along = mod(s, 48.0) - 24.0, side2 = mod(floor(s / 48.0), 2.0) < 0.5 ? 1.0 : -1.0, r2 = along * along + pow(lat - side2 * uHalf * 0.55, 2.0) * 1.5; gAdd += c * uGlowC * uDark * (2.6 * exp(-r2 / 85.0) + 0.5 * exp(-r2 / 420.0)); }
        // Every lamp is there twice on a wet road, drawn out towards the eye
        if (uWet > 0.1) {
          vec3 toP = normalize(vW - cameraPosition); vec3 seen = vec3(0.0);
          float sharp = mix(1.0, 3.2, pool);
          for (int i = 0; i < ${LAMPS}; i++) for (int h = 0; h < 2; h++) {
            vec4 l = h == 0 ? uTails[i] : uHeads[i];
            if (l.w <= 0.0) continue;
            vec3 m = vec3(l.x, 2.0 * vW.y - l.y, l.z) - cameraPosition; float md = length(m); m /= md;
            if (md < dist) continue;
            float a = (m.x * toP.z - m.z * toP.x) * md, b = (m.y - toP.y);
            seen += (h == 0 ? vec3(1.0, 0.03, 0.015) : vec3(1.0, 0.92, 0.8)) * l.w * exp(-a * a * 1.1 * sharp - b * b * mix(260.0, 1600.0, pool)) / (1.0 + md * 0.02);
          }
          gAdd += seen * film * isRoad * (0.5 + 0.6 * mid.r) * 0.55;
        }
        // The guide: blue where there is speed to gain, amber where there isn't, red where it is time to brake
        if (uGuide > 0.0) {
          float ahead = mod(s - uAt + uLen, uLen), off = lat - vInfo.x, over = uSpeed - vInfo.w;
          vec3 gc = mix(mix(vec3(0.05, 0.42, 1.0), vec3(1.0, 0.55, 0.02), smoothstep(-5.0, -1.5, over)), vec3(1.0, 0.04, 0.02), smoothstep(1.0, 4.0, over));
          float chev = smoothstep(0.5 + sa * 0.3, 0.5 - sa * 0.3, abs(fract((s - abs(off) * 1.1) / 3.4) - 0.5) * 1.6);
          gAdd += gc * uGuide * band(off, 0.34, aa) * chev * smoothstep(4.0, 12.0, ahead) * (1.0 - smoothstep(120.0, 175.0, ahead)) * mix(0.75, 0.42, uDark);
        }
        diffuseColor.rgb = c;`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = gRough;")
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(gN, 0.0)).xyz);")
        .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += gAdd;");
    }, "road");
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    return mesh;
  }
  private plan!: THREE.BufferAttribute;
  /** How fast each metre can be driven, for the colours of the guide */
  guide(v: Float64Array): void {
    const cols = 13, a = this.plan.array as Float32Array;
    for (let i = 0; i <= this.track.n; i++) a.fill(v[this.track.i(i)], i * cols, (i + 1) * cols);
    this.plan.needsUpdate = true;
  }

  // ── Beside the road ──

  /** Steel guard rail or dry-stone wall, both sides all the way */
  private sides(): void {
    const t = this.track, steel = this.land.rail === "steel", pos: number[] = [], uv: number[] = [], idx: number[] = [];
    const shape: [number, number][] = steel ? [[0.02, 0.42], [-0.06, 0.48], [0.03, 0.56], [0.03, 0.6], [-0.06, 0.68], [0.02, 0.75], [0.05, 0.75], [0.05, 0.42]] : [[0, -0.2], [0.05, 0.45], [0.1, 0.78], [0.06, 0.84], [0.42, 0.88], [0.46, 0.8], [0.44, 0.45], [0.5, -0.4]];
    const posts: Spot[] = [], P = shape.length;
    for (const side of [1, -1]) {
      const w = side > 0 ? t.wallL : t.wallR, base = pos.length / 3;
      for (let i = 0; i <= t.n; i++) {
        const a = t.i(i), rag = steel ? 0 : noise2(i * 1.7, side * 9, 3) * 0.05;
        let run = 0;
        shape.forEach(([o, y], q) => {
          const lat = side * (w[a] + o), x = t.x[a] + Math.cos(t.yaw[a]) * lat, z = t.z[a] - Math.sin(t.yaw[a]) * lat;
          pos.push(x, t.ground(x, z) + y + (y > 0.3 ? rag : 0), z);
          if (q) run += Math.hypot(o - shape[q - 1][0], y - shape[q - 1][1]);
          uv.push(i * t.ds, run);
        });
        if (i < t.n) for (let q = 0; q < P - 1; q++) {
          const v = base + i * P + q;
          if (side > 0) idx.push(v, v + P, v + 1, v + 1, v + P, v + P + 1);
          else idx.push(v, v + 1, v + P, v + 1, v + P + 1, v + P);
        }
        if (steel && i < t.n) {
          const lat = side * (w[a] + 0.16), x = t.x[a] + Math.cos(t.yaw[a]) * lat, z = t.z[a] - Math.sin(t.yaw[a]) * lat;
          posts.push({ x, z, y: t.ground(x, z), yaw: t.yaw[a], s: 1 });
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const flat = steel ? g : g.toNonIndexed();
    flat.computeVertexNormals();
    const m = new THREE.Mesh(flat, steel ? this.mat({ color: 0x9aa1a6, metalness: 0.75, roughness: 0.42, side: THREE.DoubleSide }) : this.mat({ color: 0x8c877c, roughness: 0.95, side: THREE.DoubleSide }, { ...this.air, uNoise: { value: noiseTex() } }, (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vU;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvU = uv;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vU; uniform sampler2D uNoise;")
        .replace("#include <color_fragment>", /* glsl */ `
        // Flat stones, laid in courses
        float row = floor(vU.y / 0.13); vec2 b = vec2(vU.x / 0.42 + fract(row * 0.37) * 3.0, vU.y / 0.13), f = fract(b); vec4 each = texture2D(uNoise, vec2(floor(b.x) * 0.173, row * 0.291));
        float gap = smoothstep(0.0, 0.09, min(min(f.x, 1.0 - f.x) * 2.2, min(f.y, 1.0 - f.y))), show = 1.0 - smoothstep(0.1, 0.5, fwidth(b.y));
        diffuseColor.rgb *= mix(0.72, (0.6 + 0.65 * each.b) * mix(0.2, 1.0, gap), show) * (0.75 + 0.5 * texture2D(uNoise, vW.xz * 0.4 + vW.y).g);`);
    }, "wall"));
    m.castShadow = m.receiveShadow = true;
    this.scene.add(m);
    if (steel) {
      const k = new Kit().box(0.12, 1.1, 0.07, 0x777d82, { at: [0, 0.2, 0] });
      this.many(k.geometry(), posts, this.mat({ vertexColors: true, metalness: 0.6, roughness: 0.5 }), 90);
    }
  }

  /** Copies in parcels, so what is far behind or beside isn't drawn */
  private many(geo: THREE.BufferGeometry, places: (Spot & { tilt?: number })[], mat: THREE.Material, size = 120, shadow = true): void {
    const by = new Map<string, Spot[]>();
    for (const p of places) {
      const k = `${Math.floor(p.x / size)},${Math.floor(p.z / size)}`, l = by.get(k);
      if (l) l.push(p);
      else by.set(k, [p]);
    }
    for (const l of by.values()) {
      const m = scatter(geo, l, mat);
      m.castShadow = shadow;
      this.parcels.push(m);
      this.scene.add(m);
    }
  }

  /** Grass that is always around the camera: each tuft wraps to the other side as it falls behind */
  private grass(): THREE.Mesh {
    const n = Math.round(15000 * this.detail), r = rng(6), blade: number[] = [], up: number[] = [], g = new THREE.InstancedBufferGeometry();
    for (let b = 0; b < 6; b++) {
      const a = r() * TAU, d = r() * 0.16, x = Math.cos(a) * d, z = Math.sin(a) * d, lean = 0.12 + r() * 0.3, h = 0.6 + r() * 0.4, dir = r() * TAU, w = 0.022, cx = Math.cos(dir) * w, cz = Math.sin(dir) * w, lx = Math.cos(a) * lean, lz = Math.sin(a) * lean;
      const at = (t: number, k: number) => [x + lx * t * t + cx * k * (1 - t), h * t, z + lz * t * t + cz * k * (1 - t)];
      for (const [p, q, s] of [[at(0, -1), at(0, 1), at(0.55, 1)], [at(0, -1), at(0.55, 1), at(0.55, -1)], [at(0.55, -1), at(0.55, 1), at(1, 0)]]) blade.push(...p, ...q, ...s), up.push(p[1], q[1], s[1]);
    }
    g.setAttribute("position", new THREE.Float32BufferAttribute(blade, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(blade.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute("off", new THREE.InstancedBufferAttribute(Float32Array.from({ length: n * 3 }, r), 3));
    g.instanceCount = n;
    const m = this.mat({ roughness: 0.8, side: THREE.DoubleSide }, this.tuftU, (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", /* glsl */ `#include <common>
        attribute vec3 off; uniform sampler2D uField, uNoise; uniform vec4 uFieldAt; uniform vec3 uEye; uniform float uTime, uHalf, uReach, uTall; varying float vUp, vBeside; varying vec3 vRoot;`)
        .replace("#include <begin_vertex>", /* glsl */ `
        vec2 c = off.xy * uReach * 2.0, p2 = uEye.xz + mod(c - uEye.xz, uReach * 2.0) - uReach; float far2 = length(p2 - uEye.xz) / uReach;
        vec2 f = texture2D(uField, (p2 - uFieldAt.xy) / uFieldAt.z).rg; vec4 nz = texture2D(uNoise, p2 * 0.021 + 0.3);
        float size = smoothstep(uHalf + 0.9, uHalf + 2.6, f.g + (nz.g - 0.5) * 2.0) * (0.45 + 0.9 * nz.r) * (0.7 + 0.6 * off.z) * (1.0 - smoothstep(0.75, 1.0, far2)) * step(f.g, 58.0);
        float a2 = off.z * 40.0, sa2 = sin(a2), ca2 = cos(a2); vec3 q = position; q.xz = mat2(ca2, sa2, -sa2, ca2) * q.xz;
        float gust = sin(uTime * 1.7 + p2.x * 0.16 + p2.y * 0.11) * 0.5 + sin(uTime * 4.3 + p2.x * 0.7) * 0.2;
        vUp = position.y; q *= vec3(1.5, uTall * 1.5, 1.5) * size; q.xz += vec2(0.7, 0.4) * gust * position.y * position.y * uTall * size * 0.45;
        vBeside = f.g - uHalf; vRoot = vec3(p2.x, f.r, p2.y); vec3 transformed = vRoot + q;`);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying float vUp, vBeside; varying vec3 vRoot; uniform vec3 uSunC, uGlowC; uniform float uDark; ${LAND}`)
        .replace("#include <color_fragment>", "float lr; diffuseColor.rgb = landAt(vRoot, 1.0, lr) * mix(0.5, 1.45, vUp);")
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + vec3(0.0, 0.0, 1.1) * uDark); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;")
        // Light comes through a blade from behind
        .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += diffuseColor.rgb * uGlowC * uDark * 0.55 * exp(-vBeside * vBeside / 150.0) + diffuseColor.rgb * uSunC * 0.16 * vUp * pow(max(0.0, dot(normalize(vW - cameraPosition), uAirSun)), 3.0);");
    }, "grass");
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    return mesh;
  }

  private trees(): void {
    const t = this.track, { land, detail } = this, r = rng(t.spec.seed * 5 + 2), pine: Spot[] = [], leafy: Spot[] = [], rocks: Spot[] = [], n = Math.round((t.length / 100) * land.trees * (0.35 + detail * 0.65));
    const clear = t.spec.half + 13.5;
    for (let i = 0, go = 0; i < n && go < n * 5; go++) {
      const s = r() * t.length, side = r() < 0.5 ? -1 : 1, lat = side * (clear + 1 + r() ** 1.7 * 150), p = t.place(s, lat), d = this.near(p.x, p.z);
      if (d < clear) continue;
      const y = this.height(p.x, p.z);
      if (y < this.seaY + 3) continue;
      // They stand in woods, not evenly
      if (noise2(p.x / 70, p.z / 70, t.spec.seed) < (land.trees > 30 ? -0.45 : 0.05)) continue;
      i++;
      (r() < land.pines ? pine : leafy).push({ x: p.x, z: p.z, y: y - 0.2, yaw: r() * TAU, s: 0.75 + r() * 0.6 });
    }
    for (let i = 0; i < (t.length / 100) * 9; i++) {
      const p = t.place(r() * t.length, (r() < 0.5 ? -1 : 1) * (clear + r() * 70)), d = this.near(p.x, p.z);
      if (d > clear - 1) rocks.push({ x: p.x, z: p.z, y: this.height(p.x, p.z) - 0.15, yaw: r() * TAU, s: 0.3 + r() * r() * 2 });
    }
    const leaf = this.mat({ map: leafTex(), vertexColors: true, roughness: 0.85, alphaTest: 0.42, side: THREE.DoubleSide }, { ...this.air, uTime: this.time, uSunC: { value: new THREE.Color(this.hour.sun).multiplyScalar(this.hour.power) } }, (s) => {
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;").replace("#include <begin_vertex>", "#include <begin_vertex>\n{ vec3 o = instanceMatrix[3].xyz; float h = position.y * position.y * 0.0022; transformed.xz += vec2(sin(uTime * 1.3 + o.x * 0.2), cos(uTime * 1.1 + o.z * 0.2)) * h + sin(uTime * 3.1 + position.x * 2.0 + o.x) * 0.02 * color.g; }");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 uSunC;")
        // Far off, leaves and gaps average out to half see-through: count that as leaf, or a wood turns into bare poles
        .replace("#include <map_fragment>", "vec4 lf = texture2D(map, vMapUv); vec2 px = fwidth(vMapUv) * vec2(1024.0, 512.0); float lod = max(0.0, log2(max(px.x, px.y))); diffuseColor.rgb *= lf.rgb / max(lf.a, 0.25); diffuseColor.a = clamp(lf.a * (1.0 + lod * 0.45), 0.0, 1.0);")
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal; float faceDirection = 1.0;")
        .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += diffuseColor.rgb * uSunC * 0.1 * pow(max(0.0, dot(normalize(vW - cameraPosition), uAirSun)), 3.0);");
    }, "leaf");
    leaf.alphaToCoverage = true;
    if (pine.length) this.many(pineGeo(), pine, leaf, 150);
    if (leafy.length) this.many(leafyGeo(), leafy, leaf, 150);
    const rock = new THREE.IcosahedronGeometry(1, 2), p = rock.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.72 + 0.32 * noise2(x * 1.6 + 7, y * 1.6 + z * 1.3, 5) + 0.1 * noise2(x * 4, z * 4 + y * 3, 6);
      p.setXYZ(i, x * k * 1.25, y * k * 0.8, z * k);
    }
    const k = new Kit().add(rock, this.land.rock);
    this.many(k.geometry(28), rocks, this.mat({ vertexColors: true, roughness: 0.95 }), 150);
  }

  private dress(): void {
    const { track: t, scene, detail, hour } = this, { half } = t.spec, r = rng(t.spec.seed * 71 + 5), glow: number[] = [], solid = this.mat({ vertexColors: true, roughness: 0.75 });
    const by = (s: number, lat: number): Spot => {
      const p = t.place(s, lat);
      return { x: p.x, z: p.z, y: t.ground(p.x, p.z), yaw: p.yaw, s: 1 };
    };
    // ── Arches over the start and the finish ──
    const arch = (s: number, words: string, lamps: boolean) => {
      const wl = t.at(t.wallL, s) - 0.5, wr = t.at(t.wallR, s) - 0.5, L = Math.min(wl, half + 2.4), R = Math.min(wr, half + 2.4), w = L + R, g = new THREE.Group(), p = by(s, 0), k = new Kit(), steel = 0x23282c;
      for (const x of [L, -R]) for (const [dx, dz] of [[0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]]) k.box(0.09, 7.6, 0.09, steel, { at: [x + dx, 3.5, dz] });
      for (const x of [L, -R]) for (let i = 0; i < 7; i++) k.box(0.05, 1.12, 0.05, steel, { at: [x, 0.9 + i, 0.3], rot: [0, 0, i % 2 ? 0.6 : -0.6] }).box(0.05, 1.12, 0.05, steel, { at: [x, 0.9 + i, -0.3], rot: [0, 0, i % 2 ? -0.6 : 0.6] });
      k.box(w + 0.8, 0.12, 0.7, steel, { at: [(L - R) / 2, 7.2, 0] }).box(w + 0.8, 0.12, 0.7, steel, { at: [(L - R) / 2, 5.6, 0] });
      g.add(k.mesh(solid));
      const sign = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 1.5, 0.5), this.mat({ map: board(2048, 192, (c) => {
        const f = c.createLinearGradient(0, 0, 2048, 0);
        f.addColorStop(0, "#c4150c");
        f.addColorStop(1, "#7d0b10");
        c.fillStyle = f;
        c.fillRect(0, 0, 2048, 192);
        c.fillStyle = "#fff";
        for (let i = 0; i < 9; i++) c.fillRect(60 + i * 26, 0, 10, 192), c.fillRect(1978 - i * 26, 0, 10, 192);
        c.font = "italic 900 138px system-ui, sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(words, 1024, 102);
      }), roughness: 0.5, emissive: 0xffffff, emissiveIntensity: hour.dark * 0.55 }));
      (sign.material as THREE.MeshStandardMaterial).emissiveMap = (sign.material as THREE.MeshStandardMaterial).map;
      sign.position.set((L - R) / 2, 6.4, 0);
      sign.castShadow = true;
      g.add(sign);
      if (lamps) for (let i = 0; i < 3; i++) {
        const m = this.mat({ color: 0x120605, emissive: 0xff1c08, emissiveIntensity: 0 }), l = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 24).rotateX(Math.PI / 2), m);
        l.position.set((1 - i) * 0.95, 5.05, -0.2);
        this.signals.push(m);
        g.add(l, new Kit().box(0.86, 0.86, 0.24, 0x0b0c0d, { at: [(1 - i) * 0.95, 5.05, -0.05] }).mesh(solid));
      }
      g.position.set(p.x, p.y, p.z);
      g.rotation.y = p.yaw;
      // The word reads from the side the cars come from
      sign.rotation.y = Math.PI;
      scene.add(g);
    };
    const same = Math.min(this.finishAt, t.length - this.finishAt) < 30;
    arch(3, same ? "REDLINE" : "START", true);
    if (!same) arch(this.finishAt, "FINISH", false);

    // ── People, at the start, the finish and the tightest bends ──
    const crowd: Spot[] = [], places = [2, this.finishAt, ...[...t.corners].sort((a, b) => a.radius - b.radius).slice(0, 4).map((c) => c.apex)];
    for (const s of places) for (const side of [1, -1]) for (let i = 0; i < 46 * detail; i++) {
      const at = s + (r() - 0.5) * 46, w = t.at(side > 0 ? t.wallL : t.wallR, at);
      if (w < half + 3) continue;
      const p = by(at, side * (w + 1 + r() * 2.6));
      crowd.push({ ...p, yaw: p.yaw + (side > 0 ? -1 : 1) * (Math.PI / 2) + (r() - 0.5) * 0.7, s: 0.92 + r() * 0.16 });
    }
    if (crowd.length) {
      const k = new Kit(), skin = 0xc39373;
      k.tube(0.09, 0.08, 0.82, 6, 0x232a38, { at: [0.1, 0.41, 0] }).tube(0.09, 0.08, 0.82, 6, 0x232a38, { at: [-0.1, 0.41, 0] }).ball(1, 0xffffff, { at: [0, 1.12, 0], scale: [0.24, 0.36, 0.17] }, 2).ball(0.115, skin, { at: [0, 1.62, 0] }, 2).ball(0.125, 0x2a1d14, { at: [0, 1.655, -0.025] }, 1);
      for (const x of [0.27, -0.27]) k.tube(0.05, 0.045, 0.6, 5, 0xffffff, { at: [x, 1.12, 0.06], rot: [-0.25, 0, x] });
      const m = scatter(k.geometry(60), crowd, this.mat({ vertexColors: true, roughness: 0.9 })), c = new THREE.Color();
      crowd.forEach((_, i) => m.setColorAt(i, c.setHSL(r(), r() * 0.6, 0.25 + r() * 0.5)));
      m.frustumCulled = false;
      scene.add(m);
    }

    // ── Signs: arrows round the outside of bends, and how far there is left to brake ──
    const arrows: Spot[] = [], left: Spot[] = [], counts: [Spot[], Spot[], Spot[]] = [[], [], []];
    for (const c of t.corners) {
      if (c.radius > 75) continue;
      const list = c.dir > 0 ? left : arrows, side = -c.dir;
      for (let s = c.from + 6; s < c.to - 4; s += 13) list.push({ ...by(s, side * (t.at(side > 0 ? t.wallL : t.wallR, s) + 0.9)), yaw: t.place(s - 12, 0).yaw });
      if (c.radius < 50) [50, 100, 150].forEach((d, i) => counts[i].push(by(c.from - d, side * (half + 2.4))));
    }
    const plate = (w: number, h: number, up: number, tex: THREE.Texture, list: Spot[]) => {
      if (!list.length) return;
      const front = new THREE.PlaneGeometry(w, h).rotateY(Math.PI).translate(0, up, 0);
      this.many(front, list, this.mat({ map: tex, roughness: 0.4, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: hour.dark * 0.22 }), 200, false);
      this.many(new Kit().box(w, h, 0.03, 0x4a5054, { at: [0, up, 0.02] }).box(0.07, up, 0.07, 0x6b7175, { at: [0, up / 2 - 0.1, 0.06] }).geometry(), list, solid, 200);
    };
    const chevron = (dir: number) => board(256, 256, (c) => {
      c.fillStyle = "#101214";
      c.fillRect(0, 0, 256, 256);
      c.fillStyle = "#ffd21f";
      for (const x of [20, 130]) {
        const f = (v: number) => (dir > 0 ? v : 256 - v);
        c.beginPath();
        [[f(x + 86), 20], [f(x + 40), 20], [f(x), 128], [f(x + 40), 236], [f(x + 86), 236], [f(x + 46), 128]].forEach(([a, b], i) => (i ? c.lineTo(a, b) : c.moveTo(a, b)));
        c.fill();
      }
    });
    plate(1.15, 1.15, 1.25, chevron(1), left);
    plate(1.15, 1.15, 1.25, chevron(-1), arrows);
    counts.forEach((list, i) => plate(0.95, 1.05, 1.25, board(192, 212, (c) => {
      c.fillStyle = "#f4f4f0";
      c.fillRect(0, 0, 192, 212);
      c.fillStyle = "#c4150c";
      for (let q = 0; q <= i; q++) c.fillRect(20 + q * 54, 150, 42, 44);
      c.fillStyle = "#101214";
      c.font = "900 104px system-ui, sans-serif";
      c.textAlign = "center";
      c.fillText(String((i + 1) * 50), 96, 118, 176);
    }), list));

    // ── Lamp posts ──
    if (hour.dark > 0.5) {
      const post: Spot[] = [];
      for (let i = 0; i < Math.floor(t.length / 48); i++) {
        const s = i * 48 + 24, side = i % 2 ? -1 : 1, w = Math.min(t.at(side > 0 ? t.wallL : t.wallR, s) + 0.5, half + 3.4), p = by(s, side * w);
        post.push({ ...p, yaw: p.yaw + (side > 0 ? Math.PI : 0) });
        const h = by(s, side * (w - 1.9));
        glow.push(h.x, p.y + 6.75, h.z);
        this.lamps.push({ x: h.x, y: p.y + 6.75, z: h.z, on: 1 });
      }
      const k = new Kit().tube(0.09, 0.06, 7, 8, 0x3b4145, { at: [0, 3.4, 0] }).box(1.9, 0.07, 0.07, 0x3b4145, { at: [0.95, 6.9, 0] }).box(0.7, 0.09, 0.24, 0x23282b, { at: [1.75, 6.86, 0] });
      this.many(k.geometry(), post, solid, 150, false);
      const bulb = this.mat({ color: 0x000000, emissive: 0xffc48a, emissiveIntensity: 9 });
      this.many(new THREE.BoxGeometry(0.6, 0.02, 0.18).translate(1.75, 6.81, 0), post, bulb, 150, false);
    }

    // ── Island life ──
    const k = new Kit(), homes = Math.round(t.length / 330), wall = [0xe7e2d6, 0xd9c9ac, 0xc9d3d6, 0xe0b9a4], roof = [0x3f464b, 0x6e3b2e, 0x4a5a5f], windows: number[] = [];
    let any = false;
    for (let i = 0, go = 0; i < homes && go < 200; go++) {
      const p = t.place(r() * t.length, (r() < 0.5 ? -1 : 1) * (34 + r() * 90)), y = this.height(p.x, p.z), flat = Math.max(...[[9, 0], [-9, 0], [0, 9], [0, -9]].map(([a, b]) => Math.abs(this.height(p.x + a, p.z + b) - y)));
      if (this.near(p.x, p.z) < 30 || y < this.seaY + 3 || flat > 2.4) continue;
      cottage(k, [p.x, y - 0.3, p.z], r() * TAU, 1.2 + r() * 0.5, wall[Math.floor(r() * 4)], roof[Math.floor(r() * 3)]);
      windows.push(p.x, y + 1.6, p.z);
      any = true;
      i++;
    }
    if (hour.dark > 0.5) for (let i = 0; i < windows.length; i++) glow.push(windows[i]);
    let best: [number, number, number] | null = null;
    for (let go = 0; go < 260; go++) {
      const p = t.place(r() * t.length, (r() < 0.5 ? -1 : 1) * (90 + r() * 260)), y = this.height(p.x, p.z);
      if (y > this.seaY + 3 && y < this.seaY + 26 && this.near(p.x, p.z) > 80 && (!best || y < best[1])) best = [p.x, y, p.z];
    }
    if (best) lighthouse(k, [best[0], best[1] - 1, best[2]], 1.7), (any = true);
    if (any) {
      const m = k.mesh(solid);
      scene.add(m);
    }
    const flock: Spot[] = [];
    for (let i = 0; i < 40 * detail; i++) {
      const s = Math.floor(r() * 5) * 0.2 * t.length + r() * 40, p = t.place(s, (r() < 0.5 ? -1 : 1) * (26 + r() * 30));
      if (this.near(p.x, p.z) > half + 15 && this.height(p.x, p.z) > this.seaY + 3) flock.push({ x: p.x, z: p.z, y: this.height(p.x, p.z), yaw: r() * TAU, s: 1 });
    }
    if (flock.length && this.event.land !== "strand") this.many(sheep(), flock, solid, 200);

    if (glow.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(glow, 3));
      const m = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex(), color: new THREE.Color(0xffb573).multiplyScalar(1.3), size: 3.4, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      m.frustumCulled = false;
      scene.add(m);
    }
  }

  private makeSea(): THREE.Mesh {
    const g = new THREE.PlaneGeometry(7000, 7000, 1, 1).rotateX(-Math.PI / 2), f = this.fields, m = new THREE.Mesh(g, this.mat({ color: 0x06232c, roughness: 0.12 }, this.sea, (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uNoise; uniform float uTime;")
        .replace("#include <normal_fragment_maps>", /* glsl */ `
        float dw = length(cameraPosition - vW), calm = 1.0 / (1.0 + dw * 0.004); vec2 p = vW.xz;
        vec4 w1 = texture2D(uNoise, p * 0.012 + uTime * vec2(0.006, 0.004)), w2 = texture2D(uNoise, p.yx * 0.043 - uTime * vec2(0.011, 0.007)), w3 = texture2D(uNoise, p * 0.15 + uTime * vec2(-0.02, 0.026));
        vec3 wn = normalize(vec3((w1.r - 0.5) * 0.34 + (w2.g - 0.5) * 0.26 + (w3.r - 0.5) * 0.2, 1.0 + (1.0 - calm) * 1.6, (w1.g - 0.5) * 0.34 + (w2.r - 0.5) * 0.26 + (w3.g - 0.5) * 0.2));
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(0.12, 0.32, smoothstep(50.0, 900.0, length(cameraPosition - vW)));");
    }, "sea"));
    m.position.set(f.x0 + (f.w * f.cell) / 2, this.seaY, f.z0 + (f.w * f.cell) / 2);
    return m;
  }

  /** Blue overhead, pale and warm at the edge, with clouds that the sun lights from behind, and hills where the land goes on */
  private makeSky(): THREE.Mesh {
    const inland = this.event.land === "pines" || this.event.land === "moor" ? 1 : 0.45;
    const m = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: { ...this.sky, uHills: { value: inland } },
      vertexShader: "varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: /* glsl */ `
      varying vec3 vD; uniform sampler2D uNoise; uniform vec3 uTop, uSunC, uGround, uAirC, uAirGlow, uAirSun; uniform float uStars, uClouds, uWet, uTime, uDisc, uHills;
      #include <common>
      float hsh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      void main(){
        vec3 d = normalize(vD); float h = d.y, s = max(0.0, dot(d, uAirSun)), grey = max(uWet * 0.92, smoothstep(0.8, 1.0, uClouds) * 0.75);
        vec3 pale = mix(uAirC, vec3(dot(uAirC, vec3(0.333))) * vec3(0.93, 1.0, 1.06) * 0.82, uWet * 0.85), top = mix(uTop, pale * 0.62, grey);
        vec3 c = mix(pale, top, pow(clamp(h, 0.0, 1.0), mix(0.42, 0.7, grey)));
        float clear = 1.0 - grey * 0.94;
        c += uAirGlow * (pow(s, 5.0) * 0.32 + pow(s, 48.0) * 0.9) * clear;
        if (uStars > 0.0 && h > 0.0) { vec3 q = floor(d * 230.0); float st = step(0.989, hsh(q)) * smoothstep(0.24, 0.05, length(fract(d * 230.0) - 0.5)) * 1.6; c += st * uStars * clear * smoothstep(0.02, 0.35, h) * (0.25 + 1.2 * hsh(q + 3.0)); }
        // Clouds on a flat ceiling, thinner where they turn to the light
        if (h > 0.005) {
          vec2 p = d.xz / (h + 0.09) * 0.055 + uTime * 0.00035; vec4 a = texture2D(uNoise, p), b = texture2D(uNoise, p * 3.1 + 0.4), l = texture2D(uNoise, p + uAirSun.xz * 0.012);
          float cover = mix(0.68, 0.24, max(uClouds, uWet)), den = a.r * 0.66 + b.g * 0.34, cl = smoothstep(cover, cover + 0.24, den);
          float lit = clamp(0.55 + (a.r - l.r) * 3.2 + (0.6 - den) * 0.9, 0.0, 1.3);
          vec3 cc = mix(pale * 0.72, pale * 1.05 + uSunC * 0.13 * (1.0 + 3.0 * pow(s, 6.0)) * clear, lit); cc = mix(cc, pale * (0.55 + 0.5 * lit), grey);
          c = mix(c, cc, cl * smoothstep(0.005, 0.14, h) * 0.92);
          clear *= 1.0 - cl * 0.96;
        }
        c += uSunC * uDisc * smoothstep(0.99984, 0.99999, s) * clear;
        // Hills behind hills
        float az = atan(d.x, d.z) / 6.28318;
        for (int i = 0; i < 3; i++) { float f = float(i), hh = (texture2D(uNoise, vec2(az * (2.0 + f), 0.13 + f * 0.31)).r * 0.75 + texture2D(uNoise, vec2(az * (9.0 + f * 5.0), 0.7 + f * 0.1)).g * 0.25 - 0.36) * mix(0.17, 0.09, f * 0.5) * uHills;
          c = mix(c, mix(uGround * 0.8 + uTop * 0.16, pale + uAirGlow * pow(s, 6.0) * 0.4 * clear, mix(0.82, 0.5, f * 0.5) + uWet * 0.15), smoothstep(hh + 0.0012, hh - 0.0012, h)); }
        c = mix(c, mix(uGround, pale, 0.35), smoothstep(0.0, -0.05, h));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }));
    m.frustumCulled = false;
    m.renderOrder = -1;
    return m;
  }

  /** How many of the red lamps are lit; -1 for go */
  lights(n: number): void {
    this.signals.forEach((m, i) => {
      m.emissive.set(n < 0 ? 0x18ff4a : 0xff1c08);
      m.emissiveIntensity = n < 0 || i < n ? 7 : 0;
    });
  }

  /** Tail and head lamps of the cars nearest the camera, for the wet road to mirror */
  mirror(i: number, tail: [number, number, number, number], head: [number, number, number, number]): void {
    if (i >= LAMPS) return;
    (this.road.uTails.value as THREE.Vector4[])[i].set(...tail);
    (this.road.uHeads.value as THREE.Vector4[])[i].set(...head);
  }

  update(dt: number, o: { x: number; y: number; z: number; vx: number; vz: number; yaw: number; s: number; speed: number; wet: number; guide: number; camera: THREE.PerspectiveCamera; lamp: number }): void {
    this.time.value += dt;
    const { hour } = this, w = o.wet, fx = Math.sin(o.yaw), fz = Math.cos(o.yaw);
    this.road.uWet.value = this.sky.uWet.value = w;
    this.road.uGuide.value = o.guide;
    this.road.uSpeed.value = o.speed;
    this.road.uAt.value = o.s;
    (this.tuftU.uEye.value as THREE.Vector3).copy(o.camera.position).addScaledVector(o.camera.getWorldDirection(V), 52);
    this.air.uAirK.value = hour.haze * (1 + w * 1.7);
    const pale = this.air.uAirC.value as THREE.Color, grey = (pale0(hour).r + pale0(hour).g + pale0(hour).b) / 3;
    pale.copy(pale0(hour)).lerp(G.setRGB(grey * 0.76, grey * 0.82, grey * 0.87), w * 0.85);
    (this.air.uAirGlow.value as THREE.Color).set(hour.glow).multiplyScalar(hour.power * 0.3 * (1 - w * 0.9));
    this.sun.intensity = hour.power * (1 - w * 0.82);
    // Whichever sky is nearest to the weather lights the scene
    let near = this.envs[0];
    for (const e of this.envs) if (Math.abs(e.wet - w) < Math.abs(near.wet - w)) near = e;
    this.scene.environment = near.map;
    aimSun(this.sun, o.x + fx * 20, o.y, o.z + fz * 20);
    this.skyMesh.position.copy(o.camera.position);
    if (this.beam) {
      this.beam.position.set(o.x + fx * 1.6, o.y + 0.75, o.z + fz * 1.6);
      this.beam.target.position.set(o.x + fx * 30, o.y - 0.35 + (this.track.ground(o.x + fx * 28, o.z + fz * 28) - this.track.ground(o.x, o.z)), o.z + fz * 30);
      this.beam.intensity = 260 * o.lamp;
    }
    const reach = 260 + 300 * this.detail;
    for (const m of this.parcels) m.visible = m.boundingSphere!.center.distanceTo(o.camera.position) < reach + m.boundingSphere!.radius;
    this.rain?.update(this.time.value, w * 0.95, o.camera, { vx: o.vx, vy: 0, vz: o.vz });
  }

  /** The street lamp over a car at `s`, and how much of its light falls there: none halfway to the next */
  lampAt(s: number, into: THREE.Vector4): void {
    const n = this.lamps.length;
    if (!n) return void into.set(0, 0, 0, 0);
    const i = Math.floor((((s % this.track.length) + this.track.length) % this.track.length) / 48), l = this.lamps[Math.min(n - 1, i)], off = Math.abs(((s % 48) + 48) % 48 - 24);
    into.set(l.x, l.y, l.z, (1 - smoothstep(9, 23, off)) * this.hour.dark);
  }
  /** How bright the picture should be taken */
  get exposure(): number {
    return this.hour.exposure;
  }
}
const V = new THREE.Vector3(), G = new THREE.Color(), PALE = new Map<HourLook, THREE.Color>();
const pale0 = (h: HourLook): THREE.Color => {
  let c = PALE.get(h);
  if (!c) PALE.set(h, (c = new THREE.Color(h.horizon).multiplyScalar(h.sky)));
  return c;
};
export { STEP };

// ── Trees ──

/** Cards with leaves drawn on them. `u` picks the drawing: 0 pine, 1 leaves; the trunk uses the plain strip */
class Cards {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly t: number[] = [];
  private readonly c: number[] = [];
  card(at: THREE.Vector3, x: THREE.Vector3, y: THREE.Vector3, normal: (v: THREE.Vector3) => THREE.Vector3, u: [number, number], tone: THREE.Color, dark: number): void {
    const q = [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([a, b]) => at.clone().addScaledVector(x, a).addScaledVector(y, b)), uv = [[u[0], 0], [u[1], 0], [u[1], 1], [u[0], 1]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const n = normal(q[i]).normalize(), k = i > 1 ? 1 : dark;
      this.p.push(q[i].x, q[i].y, q[i].z);
      this.n.push(n.x, n.y, n.z);
      this.t.push(uv[i][0], uv[i][1]);
      this.c.push(tone.r * k, tone.g * k, tone.b * k);
    }
  }
  trunk(r0: number, r1: number, h: number, color: number): void {
    const g = new THREE.CylinderGeometry(r1, r0, h, 7, 1, true).translate(0, h / 2, 0).toNonIndexed(), a = g.getAttribute("position"), b = g.getAttribute("normal"), c = new THREE.Color(color);
    for (let i = 0; i < a.count; i++) this.p.push(a.getX(i), a.getY(i), a.getZ(i)), this.n.push(b.getX(i), b.getY(i), b.getZ(i)), this.t.push(0.98, 0.5), this.c.push(c.r, c.g, c.b);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.t, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    return g;
  }
}
function pineGeo(): THREE.BufferGeometry {
  const k = new Cards(), r = rng(3), H = 11.5, tone = new THREE.Color();
  k.trunk(0.24, 0.05, H, 0x4a3a2c);
  // Three whole trees crossed give it a body from any side; boughs hung round them break the outline up close
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI + 0.2;
    tone.setHSL(0.3, 0.3, 0.2);
    k.card(new THREE.Vector3(0, 0.9, 0), new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(2.7), new THREE.Vector3(0, H - 0.9, 0), (v) => new THREE.Vector3(v.x, 1.1, v.z), [0.005, 0.45], tone, 0.6);
  }
  for (let l = 0; l < 11; l++) {
    const f = l / 10, y = lerp(1.9, H - 1, f), len = lerp(2.9, 0.7, f ** 0.9), n = l < 7 ? 6 : 4;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + l * 1.1 + r() * 0.3, out = new THREE.Vector3(Math.cos(a), lerp(-0.62, 0.1, f) - r() * 0.15, Math.sin(a)), roll = (r() - 0.5) * 1.3, side = new THREE.Vector3(-Math.sin(a), roll, Math.cos(a)).multiplyScalar(len * 0.44);
      tone.setHSL(0.27 + r() * 0.05, 0.36, 0.26 + f * 0.09 + r() * 0.06);
      k.card(new THREE.Vector3(0, y, 0), side, out.multiplyScalar(len), (v) => new THREE.Vector3(v.x, 0.9 + (v.y - y) * 0.2, v.z), [0.005, 0.45], tone, 0.5);
    }
  }
  for (let i = 0; i < 2; i++) k.card(new THREE.Vector3(0, H - 1.7, 0), new THREE.Vector3(Math.cos(i * 1.57), 0, Math.sin(i * 1.57)).multiplyScalar(0.6), new THREE.Vector3(0, 2, 0), (v) => new THREE.Vector3(v.x, 0.8, v.z), [0.005, 0.45], tone, 0.8);
  return k.geometry();
}
function leafyGeo(): THREE.BufferGeometry {
  const k = new Cards(), r = rng(8), tone = new THREE.Color(), mid = new THREE.Vector3(0, 4.7, 0);
  k.trunk(0.26, 0.12, 4.4, 0x5b4d3f);
  for (let i = 0; i < 40; i++) {
    const a = r() * TAU, e = Math.asin(r() * 1.7 - 0.7), d = 0.55 + r() * 0.45, c = new THREE.Vector3(Math.cos(a) * Math.cos(e) * 2.5, Math.sin(e) * 2, Math.sin(a) * Math.cos(e) * 2.5).multiplyScalar(d).add(mid), size = 1.15 + r() * 0.6;
    const x = new THREE.Vector3(r() - 0.5, r() * 0.4 - 0.2, r() - 0.5).normalize(), y = new THREE.Vector3(r() - 0.5, r() + 0.2, r() - 0.5).normalize();
    y.addScaledVector(x, -y.dot(x)).normalize();
    tone.setHSL(0.2 + r() * 0.06, 0.4, 0.3 + (c.y - 3) * 0.035 + r() * 0.05);
    k.card(c.addScaledVector(y, -size * 0.5), x.multiplyScalar(size * 0.5), y.multiplyScalar(size), (v) => v.sub(mid).add(new THREE.Vector3(0, 0.8, 0)), [0.5, 0.94], tone, 0.8);
  }
  return k.geometry();
}
