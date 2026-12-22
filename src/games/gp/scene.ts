import * as THREE from "three";
import { Kit, paint, scatter } from "../../engine/kit.ts";
import { clamp, clamp01, lerp, rng, smoothstep } from "../../engine/math.ts";
import { aimSun, type Stage } from "../../engine/stage.ts";
import { GLSL_NOISE, Sea, Sky } from "../../engine/world.ts";
import { cottage, INK, lighthouse, sheep } from "../models.ts";
import type { Coach } from "./race.ts";
import type { RaceSetup } from "./setup.ts";
import { LOOKS, type Look } from "./themes.ts";
import type { Track } from "./track.ts";
import { BOX_GAP, boxOf, LANE_HALF, PIT_IN, PIT_OUT, pitLane, type PitLane } from "./pits.ts";

const ROAD_TONE = { asphalt: 0x565c62, concrete: 0xa9a598, brick: 0x9a5b45, ice: 0xc6dbe6 };
const ROAD_KIND = { asphalt: 0, concrete: 1, brick: 2, ice: 3 };
interface Spot { x: number; y: number; z: number; yaw: number; s: number }

const LAND = /* glsl */ `
uniform vec3 uA, uB, uRock, uShore; uniform float uSeaY;
vec3 landAt(vec3 w, float flatness){
  float fine = vnoise(w.xz * 2.1), mid = vnoise(w.xz * 0.3), wide = vfbm(w.xz * 0.03);
  vec3 c = mix(uA, uB, smoothstep(0.42, 0.58, wide + (mid - 0.5) * 0.2));
  c *= 0.92 + 0.12 * step(0.5, mid) + (fine - 0.5) * 0.09;
  c = mix(c, uRock * (0.85 + 0.3 * mid), smoothstep(0.88, 0.76, flatness));
  return mix(c, uShore, smoothstep(uSeaY + 1.7, uSeaY + 0.9, w.y + mid * 0.6));
}`;

/** Everything in a race that isn't a car: built once from the setup, in about twenty draw calls */
export class Circuit {
  readonly scene = new THREE.Scene();
  readonly look: Look;
  private readonly track: Track;
  readonly sky: Sky;
  private readonly sea: Sea;
  private readonly sun: THREE.DirectionalLight;
  private readonly lamps: THREE.MeshBasicMaterial[] = [];
  private readonly time = { value: 0 };
  private readonly road: Record<string, { value: unknown }>;
  private readonly rain: THREE.LineSegments | THREE.Points | null;
  private readonly seaY: number;
  private readonly detail: number;
  private readonly lane: PitLane | null;
  private people: THREE.InstancedMesh | null = null;
  private readonly marker = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.3, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xf2b92c }));
  private readonly fields: { x0: number; z0: number; w: number; cell: number; d: Float32Array };

  constructor(track: Track, setup: RaceSetup, coach: Coach, stage: Stage, half: boolean) {
    const look = (this.look = LOOKS[setup.theme]), { scene } = this, wet = setup.wet;
    this.track = track;
    const lane = (this.lane = pitLane(track, setup));
    this.detail = stage.spec.detail * (half ? 0.55 : 1);
    // Rain takes the colour and the distance out of any place
    const grey = (c: number, by = wet * 0.6) => new THREE.Color(c).lerp(new THREE.Color(look.night ? 0x1b2a44 : 0x8f9da3), by).getHex();
    const fog = grey(look.fog[0], wet * 0.75);
    scene.fog = new THREE.Fog(fog, look.fog[1] * (1 - wet * 0.65), look.fog[2] * (1 - wet * 0.45));
    this.sky = new Sky({ ...look.sky, top: grey(look.sky.top), horizon: grey(look.sky.horizon, wet * 0.75), clouds: Math.max(look.sky.clouds, wet), sunSize: wet > 0.3 ? 0 : look.sky.sunSize }, 1600);
    this.seaY = Math.min(...track.y) - look.drop;
    this.sea = new Sea({ ...look.sea, deep: grey(look.sea.deep, wet * 0.3), shallow: grey(look.sea.shallow, wet * 0.3) }, 3600, 90);
    this.fields = this.distances();
    const f = this.fields, mid = [f.x0 + (f.w * f.cell) / 2, f.z0 + (f.w * f.cell) / 2];
    this.sea.mesh.position.set(mid[0], this.seaY, mid[1]);
    this.sun = stage.sun(look.sun, look.power * (1 - wet * 0.55), look.sunDir, half ? 34 : 44);
    scene.add(this.sky.mesh, this.sea.mesh, this.sun, this.sun.target, new THREE.HemisphereLight(look.ambient[0], look.ambient[1], look.ambient[2] * (1 + wet * 0.12)));

    const c = (v: number) => ({ value: new THREE.Color(v) });
    const land = { uA: c(look.land[0]), uB: c(look.land[1]), uRock: c(look.land[2]), uShore: c(look.land[3]), uSeaY: { value: this.seaY } };
    this.road = {
      ...land, uTone: c(ROAD_TONE[setup.road]), uRun: c(look.runoff), uKind: { value: ROAD_KIND[setup.road] }, uHalf: { value: track.spec.half }, uLen: { value: track.length }, uWet: { value: setup.road === "ice" ? 0 : wet },
      uSkyC: c(grey(look.sky.horizon, wet * 0.75)), uNight: { value: look.night ? 1 : 0 }, uGuide: { value: 0 }, uSpeed: { value: 0 }, uAt: { value: 0 }, uTime: this.time, uTown: { value: track.spec.walls ? 1 : 0 },
      uPit: { value: lane ? new THREE.Vector4(lane.side, Math.abs(lane.lat), PIT_IN, PIT_OUT) : new THREE.Vector4(0, 0, 0, 0) },
    };
    scene.add(this.ground(land), this.ribbon(coach), this.barriers());
    this.dress(setup, coach);
    if (lane) this.pits(lane);
    this.rain = wet > 0.3 ? this.makeRain(half) : setup.theme === "fjord" ? this.makeSnow(half) : null;
    if (this.rain) scene.add(this.rain);
  }

  /** Distance from the road's middle on a coarse grid: everything off the road is placed and shaped by it */
  private distances(): Circuit["fields"] {
    const { x, z, n } = this.track, cell = 15, pad = 430;
    const x0 = Math.min(...x) - pad, z0 = Math.min(...z) - pad, w = Math.ceil(Math.max(Math.max(...x) - x0, Math.max(...z) - z0, 0) / cell + pad / cell), d = new Float32Array((w + 1) ** 2);
    for (let j = 0; j <= w; j++) for (let i = 0; i <= w; i++) {
      const px = x0 + i * cell, pz = z0 + j * cell;
      let best = Infinity;
      for (let q = 0; q < n; q += 3) best = Math.min(best, (x[q] - px) ** 2 + (z[q] - pz) ** 2);
      d[j * (w + 1) + i] = Math.sqrt(best);
    }
    return { x0, z0, w, cell, d };
  }

  private field(x: number, z: number): number {
    const { x0, z0, w, cell, d } = this.fields, u = clamp((x - x0) / cell, 0, w - 0.001), v = clamp((z - z0) / cell, 0, w - 0.001), i = Math.floor(u), j = Math.floor(v), a = j * (w + 1) + i;
    return lerp(lerp(d[a], d[a + 1], u - i), lerp(d[a + w + 1], d[a + w + 2], u - i), v - j);
  }
  /** Exact, for things that must not stand on the road */
  private near(x: number, z: number): number {
    let best = Infinity;
    for (let q = 0; q < this.track.n; q += 2) best = Math.min(best, (this.track.x[q] - x) ** 2 + (this.track.z[q] - z) ** 2);
    return Math.sqrt(best);
  }

  height(x: number, z: number, d = this.field(x, z)): number {
    const { spec } = this.track, e = spec.half;
    return this.track.ground(x, z) + this.look.relief(x, z, Math.max(0, d - e - 14), spec.seed) - 0.7 * (1 - smoothstep(e + 9, e + 17, d));
  }

  private ground(land: Record<string, { value: unknown }>): THREE.Mesh {
    const { x0, z0, w, cell, d } = this.fields, g = new THREE.PlaneGeometry(w * cell, w * cell, w, w).rotateX(-Math.PI / 2).translate(x0 + (w * cell) / 2, 0, z0 + (w * cell) / 2), p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) p.setY(i, this.height(p.getX(i), p.getZ(i), d[i]));
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial();
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, land);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vW; ${GLSL_NOISE} ${LAND}`)
        .replace("#include <color_fragment>", "vec3 facet = normalize(cross(dFdx(vW), dFdy(vW))); diffuseColor.rgb = landAt(vW, abs(facet.y));");
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** The road, kerbs and run-off, as one strip. The shader paints it from "how far along" and "how far across" */
  private ribbon(coach: Coach): THREE.Mesh {
    const t = this.track, { half } = t.spec, n = t.n, pos: number[] = [], at: number[] = [], info: number[] = [], idx: number[] = [];
    const cols = 11;
    // Kerbs stand where the road bends, and a little before and after
    const kerb = Float64Array.from(t.k, (_, i) => {
      let k = 0;
      for (let j = -5; j <= 5; j++) k = Math.max(k, Math.abs(t.k[t.i(i + j)]));
      return clamp01((k - 0.004) / 0.003);
    });
    for (let i = 0; i <= n; i++) {
      const a = t.i(i), s = i * t.ds, wl = t.wallL[a], wr = t.wallR[a];
      const across = [wl + 7, wl + 0.3, (wl + half) / 2 + 0.6, half + 1.1, half * 0.5, 0, -half * 0.5, -half - 1.1, -(wr + half) / 2 - 0.6, -wr - 0.3, -wr - 7];
      across.forEach((lat, c) => {
        // Beyond the wall the strip may not fold over itself on the inside of a bend
        const lim = t.k[a] * lat > 0.9 ? Math.sign(lat) * Math.abs(0.9 / t.k[a]) : lat;
        const x = t.x[a] + Math.cos(t.yaw[a]) * lim, z = t.z[a] - Math.sin(t.yaw[a]) * lim;
        pos.push(x, t.ground(x, z) + (c === 0 || c === cols - 1 ? -0.75 : 0), z);
        at.push(s, lat);
        info.push(t.line[a], coach.speedAt(s), kerb[a], t.k[a] * 100);
        if (i < n && c < cols - 1) {
          const v = i * cols + c;
          idx.push(v, v + cols, v + 1, v + 1, v + cols, v + cols + 1);
        }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("at", new THREE.Float32BufferAttribute(at, 2));
    g.setAttribute("info", new THREE.Float32BufferAttribute(info, 4));
    // Wound so it faces up
    for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    g.setIndex(idx);
    g.computeVertexNormals();
    if (g.getAttribute("normal").getY(5) < 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      g.setIndex(idx);
      g.computeVertexNormals();
    }
    const m = new THREE.MeshLambertMaterial();
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.road);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 at; attribute vec4 info; varying vec2 vAt; varying vec4 vInfo; varying vec3 vW;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = at; vInfo = info; vW = position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
        varying vec2 vAt; varying vec4 vInfo; varying vec3 vW;
        uniform vec4 uPit; uniform vec3 uTone, uRun, uSkyC; uniform float uKind, uHalf, uLen, uWet, uNight, uGuide, uSpeed, uAt, uTime, uTown; ${GLSL_NOISE} ${LAND}
        float band(float d, float w, float aa){ return 1.0 - smoothstep(w - aa, w + aa, abs(d)); }`)
        .replace("#include <color_fragment>", /* glsl */ `
        float s = vAt.x, lat = vAt.y, wide = abs(lat), aa = fwidth(lat) * 0.8 + 0.01, sa = fwidth(s) + 0.001;
        float near = 1.0 - smoothstep(18.0, 90.0, length(cameraPosition - vW));
        float fine = vnoise(vW.xz * 9.0), mid = vnoise(vW.xz * 0.6);
        // Each pixel is either road or not, so only one half of this is worked out for most of them
        vec3 rd = uTone, past = uTone;
        if (wide < uHalf + aa) {
        float wideN = vfbm(vW.xz * 0.05);
        // The road itself
        rd = uTone * (0.94 + 0.1 * (wideN - 0.3) + (fine - 0.5) * 0.14 * near);
        if (uKind < 0.5) {
          float patchy = step(0.62, vnoise(vec2(floor(s / 23.0) * 7.3, floor((lat + 20.0) / 3.4) * 3.1)));
          rd *= 1.0 - patchy * 0.07;
        } else if (uKind < 1.5) {
          float slab = vnoise(vec2(floor(s / 7.0 + 0.5) * 3.7, floor((lat + 0.02) / 4.2) * 9.1));
          rd *= 0.9 + slab * 0.16;
          float joint = max(band(mod(s + 3.5, 7.0) - 3.5, 0.07, sa), band(mod(lat + 2.1, 4.2) - 2.1, 0.05, aa));
          rd *= 1.0 - joint * 0.5;
        } else if (uKind < 2.5) {
          vec2 b = vec2(s / 0.42, lat / 0.21); b.x += 0.5 * mod(floor(b.y), 2.0);
          vec2 c = floor(b), q = fract(b);
          float each = hash(c), gap = max(smoothstep(0.1, 0.02, q.x), smoothstep(0.16, 0.04, q.y));
          float show = near * (1.0 - smoothstep(0.1, 0.5, sa));
          rd *= 1.0 + show * ((each - 0.5) * 0.34 - gap * 0.35);
          rd *= 0.95 + 0.12 * step(0.5, vnoise(vec2(s * 0.13, lat * 0.5)));
        } else {
          float crack = smoothstep(0.03, 0.0, abs(vnoise(vW.xz * 0.22) - 0.5)) * 0.35;
          rd = mix(rd, vec3(0.93, 0.97, 1.0), smoothstep(0.45, 0.7, wideN + (mid - 0.5) * 0.3) * 0.75) + crack * 0.1;
        }
        // Rubber where everybody drives
        float off = lat - vInfo.x;
        float rubber = (exp(-off * off * 0.38) * 0.75 + 0.35 * exp(-off * off * 0.05)) * (uKind > 2.5 ? 0.12 : 0.34);
        rd *= 1.0 - rubber * (0.85 + 0.3 * mid);
        // Edges, start line, grid
        float edge = band(wide - uHalf + 0.16, 0.09, aa);
        float fromLine = mod(s + uLen * 0.5, uLen) - uLen * 0.5;
        vec2 ch = floor(vec2(fromLine / 0.55, (lat + 40.0) / 0.55));
        float start = step(abs(fromLine), 1.1);
        vec3 paintC = vec3(0.9, 0.9, 0.86);
        rd = mix(rd, paintC, edge * (0.8 + 0.2 * fine) * (uKind > 2.5 ? 0.3 : 1.0));
        rd = mix(rd, mod(ch.x + ch.y, 2.0) < 0.5 ? paintC : vec3(0.05), start);
        float slot = -fromLine - 7.0 + 2.9, si = floor(slot / 8.5), into = mod(slot, 8.5), sideOf = mod(si, 2.0) < 0.5 ? 1.0 : -1.0;
        float on = step(0.0, slot) * step(si, 11.0), across = abs(lat - sideOf * uHalf * 0.42);
        rd = mix(rd, paintC, on * max(band(into - 0.1, 0.08, sa) * step(across, 1.25), band(across - 1.25, 0.06, aa) * step(into, 1.6)));
        // The guide: blue while there is speed to gain, red where you are too fast for what is coming
        float ahead = mod(s - uAt + uLen, uLen);
        float over = uSpeed - vInfo.y;
        vec3 gc = over > 2.0 ? vec3(0.85, 0.16, 0.1) : over > -3.0 ? vec3(0.95, 0.68, 0.1) : vec3(0.35, 0.68, 0.95);
        float chev = step(fract((s - abs(off) * 1.0) / 3.2), 0.5);
        rd = mix(rd, gc, uGuide * band(off, 0.26, aa) * chev * step(ahead, 190.0) * smoothstep(2.0, 9.0, ahead) * (1.0 - smoothstep(130.0, 190.0, ahead)) * 0.85);
        }
        // Kerbs and what lies past them
        if (wide > uHalf - aa) {
        float block = step(0.5, fract(s / 3.0));
        vec3 kb = mix(vec3(0.8, 0.13, 0.08), vec3(0.93, 0.93, 0.9), block) * (0.92 + 0.12 * fine);
        vec3 landC = landAt(vW, 1.0);
        float outside = step(0.0, -vInfo.w * lat);
        float trap = smoothstep(0.35, 0.7, vInfo.z) * mix(0.0, 1.0, outside) * (1.0 - uTown);
        vec3 run = uRun * (0.9 + 0.16 * fine + 0.1 * step(0.5, fract(s / 1.4 + mid)) * near);
        vec3 pave = uRun * 0.92 * (0.94 + 0.1 * step(0.5, vnoise(floor(vW.xz / 1.2) * 5.3)));
        vec3 beyond = mix(mix(landC, run, trap), pave, uTown);
        beyond = mix(beyond, beyond * 0.82, smoothstep(uHalf + 3.0, uHalf + 1.0, wide) * 0.6);
        float inKerb = step(wide, uHalf + 1.1);
        past = mix(beyond, kb, inKerb * step(0.4, vInfo.z));
        }
        float isRoad = 1.0 - smoothstep(uHalf - aa, uHalf + aa, wide), lane = 0.0;
        // The pit lane, off the start straight and back on to it
        if (uPit.x * lat > uHalf - aa) {
          float fl = mod(s + uLen * 0.5, uLen) - uLen * 0.5, x = wide, h = ${LANE_HALF.toFixed(1)};
          float in0 = smoothstep(uPit.z + 6.0, uPit.z + 34.0, fl) * (1.0 - smoothstep(uPit.w - 34.0, uPit.w - 6.0, fl));
          float out0 = smoothstep(uPit.z - 16.0, uPit.z + 12.0, fl) * (1.0 - smoothstep(uPit.w - 12.0, uPit.w + 16.0, fl));
          float a = mix(uHalf, uPit.y - h, in0), b = mix(uHalf, uPit.y + h + 1.9 * in0, out0);
          lane = smoothstep(a - aa, a + aa, x) * (1.0 - smoothstep(b - aa, b + aa, x)) * step(uPit.z - 16.0, fl) * step(fl, uPit.w + 16.0);
          vec3 lc = uTone * (0.82 + 0.1 * mid + (fine - 0.5) * 0.12 * near), white = vec3(0.9, 0.9, 0.86);
          lc = mix(lc, white, max(band(x - a - 0.18, 0.08, aa), band(x - b + 0.18, 0.08, aa)) * step(0.02, in0));
          float bx = fl - ${(boxOf(0) - BOX_GAP / 2).toFixed(2)}, slotN = floor(bx / ${BOX_GAP.toFixed(1)}), q = mod(bx, ${BOX_GAP.toFixed(1)});
          float inBox = step(0.0, slotN) * step(slotN, 7.0) * step(uPit.y - 0.9, x);
          lc = mix(lc, vec3(0.95, 0.72, 0.17), inBox * max(band(q - 1.4, 0.1, sa) + band(q - 8.1, 0.1, sa), band(x - uPit.y + 0.8, 0.08, aa) * step(1.4, q) * step(q, 8.1)));
          past = mix(past, lc, lane);
        }
        vec3 c = mix(past, rd, isRoad);
        float hard = max(isRoad, max(max(step(wide, uHalf + 1.1) * step(0.4, vInfo.z), uTown), lane));
        // Rain darkens, and lies in the hollows as a mirror of the sky
        if (uWet > 0.01) {
        c *= 1.0 - uWet * 0.42 * hard;
        float pool = smoothstep(0.5, 0.72, vnoise(vec2(s * 0.07, lat * 0.24)) + (mid - 0.5) * 0.2);
        vec3 V = normalize(cameraPosition - vW);
        float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
        float ripple = vnoise(vW.xz * 5.0 + uTime * 3.0);
        c = mix(c, uSkyC * (0.82 + 0.2 * ripple), uWet * hard * clamp(fres * 0.65 + pool * (0.16 + 0.4 * fres), 0.0, 0.8));
        }
        // Floodlights stand every 32 metres
        c *= mix(1.0, 0.72 + 0.5 * pow(max(0.0, 0.5 + 0.5 * cos(s * 0.19635)), 1.5), uNight);
        diffuseColor.rgb = c;`);
    };
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Two barriers in blocks of colour, and a wire fence above them in town */
  private barriers(): THREE.Mesh {
    const t = this.track, town = t.spec.walls, H = town ? 1.15 : 0.85, pos: number[] = [], col: number[] = [], pal = this.look.walls.map((c) => new THREE.Color(c)), c = new THREE.Color();
    const block = Math.max(2, Math.round((town ? 8 : 16) / t.ds));
    for (const side of [1, -1]) {
      const w = side > 0 ? t.wallL : t.wallR;
      const P = (i: number, out: number, up: number) => {
        const a = t.i(i), lat = side * (w[a] + 0.25 + out), x = t.x[a] + Math.cos(t.yaw[a]) * lat, z = t.z[a] - Math.sin(t.yaw[a]) * lat;
        return [x, t.ground(x, z) + up, z];
      };
      const quad = (a: number[], b: number[], d: number[], e: number[], tone: THREE.Color) => {
        const q = side > 0 ? [a, d, b, b, d, e] : [a, b, d, b, e, d];
        for (const v of q) pos.push(...v), col.push(tone.r, tone.g, tone.b);
      };
      for (let i = 0; i < t.n; i++) {
        c.copy(pal[Math.floor(i / block) % pal.length]);
        const lip = c.clone().multiplyScalar(0.82);
        quad(P(i, 0, -0.1), P(i + 1, 0, -0.1), P(i, 0, H), P(i + 1, 0, H), c);
        quad(P(i, 0, H), P(i + 1, 0, H), P(i, 0.4, H), P(i + 1, 0.4, H), lip);
        quad(P(i + 1, 0.4, -0.6), P(i, 0.4, -0.6), P(i + 1, 0.4, H), P(i, 0.4, H), lip);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, paint({ side: THREE.DoubleSide }));
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  private beside(s: number, lat: number): Spot {
    const p = this.track.place(s, lat);
    return { x: p.x, z: p.z, y: this.height(p.x, p.z), yaw: p.yaw, s: 1 };
  }

  private dress(setup: RaceSetup, coach: Coach): void {
    const { scene, track: t, look, detail } = this, { half } = t.spec, r = rng(t.spec.seed * 71 + 5), L = t.length;
    const wall = (s: number, side: number) => t.at(side > 0 ? t.wallL : t.wallR, s) + 0.6;
    const road = (s: number, lat: number) => {
      const p = t.place(s, lat);
      return { x: p.x, y: t.ground(p.x, p.z), z: p.z, yaw: p.yaw, s: 1 };
    };

    // ── Start: a gantry with five lamps, stands, and the pit wall's flags
    const k = new Kit(), wl = wall(4, 1), wr = wall(4, -1);
    k.box(0.5, 7.4, 0.5, INK.white, { at: [wl, 3.4, 0] }).box(0.5, 7.4, 0.5, INK.white, { at: [-wr, 3.4, 0] }).box(wl + wr + 0.5, 0.9, 0.5, INK.black, { at: [(wl - wr) / 2, 6.7, 0] });
    const g0 = road(4, 0);
    for (let i = 0; i < 5; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x3a1410 }), lamp = new THREE.Mesh(new THREE.CircleGeometry(0.34, 20), m), x = (2 - i) * 1.15;
      k.box(0.95, 1.15, 0.3, INK.black, { at: [x, 5.9, -0.1] });
      lamp.position.set(x, 5.9, -0.27);
      lamp.rotation.y = Math.PI;
      this.lamps.push(m);
      const holder = new THREE.Group();
      holder.add(lamp);
      holder.position.set(g0.x, g0.y, g0.z);
      holder.rotation.y = g0.yaw;
      scene.add(holder);
    }
    const gantry = k.mesh();
    gantry.position.set(g0.x, g0.y, g0.z);
    gantry.rotation.y = g0.yaw;
    scene.add(gantry);
    const crowd = [0xd8402f, 0xf2b92c, 0x23579b, 0xf2f1ea, 0x2f7d5b, 0x18272b, 0xe57c23, 0xc99a7a], stand = new Kit();
    for (let row = 0; row < 6; row++) {
      stand.box(22, 0.6 + row * 0.62, 1.1, 0xb9bdb8, { at: [0, (0.6 + row * 0.62) / 2, row * 1.1] });
      for (let i = 0; i < 28; i++) if (r() < 0.82) stand.box(0.44, 0.72, 0.4, crowd[Math.floor(r() * crowd.length)], { at: [-10.4 + i * 0.77 + (r() - 0.5) * 0.2, 1 + row * 0.62 + r() * 0.12, row * 1.1] });
    }
    stand.box(22.6, 0.25, 7.6, look.walls[1] ?? INK.red, { at: [0, 6.6, 3], rot: [0.09, 0, 0] });
    for (const x of [-10.8, 0, 10.8]) stand.box(0.25, 6.6, 0.25, INK.steel, { at: [x, 3.3, 6.2] });
    const stands: Spot[] = [];
    for (const s of [-46, -20, 32, 58]) {
      const lat = wall(s, -1) + 4.5, p = this.beside(s, -lat);
      if (this.near(p.x, p.z) > half + 3.5) stands.push({ ...p, y: t.ground(p.x, p.z) - 0.4, yaw: p.yaw - Math.PI / 2 });
    }
    if (stands.length) scene.add(scatter(stand.geometry(), stands));

    // ── Flags: the island's alphabet, all along the straight and at every corner
    const poles: Spot[] = [], flags: THREE.Color[] = [], tones = [0xd8402f, 0xf2b92c, 0x23579b, 0xf6f8f5];
    for (let s = -110; s < 130; s += 15) poles.push(road(s, wall(s, 1) + 1));
    const flagKit = new Kit().tube(0.06, 0.04, 6, 5, INK.white, { at: [0, 3, 0] });
    scene.add(scatter(flagKit.geometry(), poles));
    const cloth = new THREE.PlaneGeometry(1.7, 1.15, 6, 1).translate(0.92, 5.3, 0), fm = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    fm.onBeforeCompile = (s) => {
      s.uniforms.uT = this.time;
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT;").replace("#include <begin_vertex>", "#include <begin_vertex>\nfloat fw = position.x; transformed.z += sin(fw*3.4 - uT*7.0 + instanceMatrix[3].x)*0.16*fw; transformed.y += sin(fw*2.0 - uT*5.0)*0.05*fw;");
    };
    const cloths = new THREE.InstancedMesh(cloth, fm, poles.length), o = new THREE.Object3D();
    poles.forEach((p, i) => {
      o.position.set(p.x, p.y, p.z);
      o.rotation.y = p.yaw + 0.9;
      o.updateMatrix();
      cloths.setMatrixAt(i, o.matrix);
      flags.push(new THREE.Color(tones[i % 4]));
      cloths.setColorAt(i, flags[i]);
    });
    cloths.computeBoundingSphere();
    scene.add(cloths);

    // ── Corners: countdown boards on the way in, arrows on the way round
    const count: Spot[][] = [[], [], []], arrows: Record<number, Spot[]> = { 1: [], [-1]: [] };
    for (const c of t.corners) {
      const before = coach.speedAt(c.from - 160), at = coach.speedAt(c.apex);
      const side = -c.dir;
      if (before - at > 9 && c.radius < 110) {
        for (let q = 0; q < 3; q++) {
          const s = c.from - 50 * (q + 1);
          count[q].push({ ...road(s, side * (Math.min(wall(s, side), half + 6) + (t.spec.walls ? 0.6 : -1.6))), s: 1 });
        }
      }
      if (c.radius < 75) for (let s = c.apex - Math.min(26, (c.apex - c.from) * 0.8); s < c.to; s += 13) {
        const p = road(s, side * (wall(s, side) + 0.5));
        arrows[c.dir].push({ ...p, yaw: p.yaw + Math.PI + c.dir * 0.55 });
      }
    }
    count.forEach((spots, q) => {
      if (!spots.length) return;
      const b = new Kit().box(0.12, 2.4, 0.12, INK.steel, { at: [0, 1.2, 0] }).box(1, 1.8, 0.08, INK.white, { at: [0, 2, 0] });
      for (let i = 0; i <= q; i++) b.box(1.05, 0.26, 0.1, INK.red, { at: [0, 1.5 + i * 0.5, -0.01], rot: [0, 0, 0.5] });
      scene.add(scatter(b.geometry(), spots));
    });
    for (const dir of [1, -1]) {
      if (!arrows[dir].length) continue;
      const b = new Kit().box(2.6, 1.1, 0.1, INK.yellow, { at: [0, 1.9, 0] }).box(0.1, 2, 0.1, INK.steel, { at: [0.9, 0.9, -0.1] }).box(0.1, 2, 0.1, INK.steel, { at: [-0.9, 0.9, -0.1] });
      for (const off of [-0.8, 0, 0.8]) b.slab([[off + 0.32 * -dir, 0], [off - 0.02 * -dir, 0.42], [off - 0.3 * -dir, 0.42], [off + 0.04 * -dir, 0], [off - 0.3 * -dir, -0.42], [off - 0.02 * -dir, -0.42]], 0.06, INK.black, { at: [0, 1.9, 0.06] });
      scene.add(scatter(b.geometry(), arrows[dir].map((p) => ({ ...p }))));
    }

    // ── What grows or stands there
    const spots = (many: number, from: number, to: number, clear: number): Spot[] => {
      const out: Spot[] = [];
      for (let i = 0; i < many * 3 && out.length < many; i++) {
        const s = r() * L, side = r() < 0.5 ? 1 : -1, lat = wall(s, side) + from + r() ** 1.6 * (to - from), p = this.beside(s, side * lat);
        if (p.y < this.seaY + 1.6 || this.near(p.x, p.z) < half + clear) continue;
        out.push({ ...p, y: p.y - 0.15, yaw: r() * 6.28, s: 0.75 + r() * 0.65 });
      }
      return out;
    };
    const size = Math.sqrt(L / 2000), trees = spots(Math.round(620 * look.trees * detail * size), 3, 130, t.spec.walls ? 8 : 15);
    if (trees.length) for (const [i, geo] of tree(look).entries()) {
      const mine = trees.filter((_, j) => j % 2 === i);
      if (mine.length) scene.add(scatter(geo, mine));
    }
    if (look.tree !== "crate") {
      const rocks = spots(Math.round(150 * detail * size), 4, 90, 14);
      if (rocks.length) scene.add(scatter(new Kit().ball(1, look.rock, { scale: [1.2, 0.8, 1] }).geometry(), rocks.map((p) => ({ ...p, s: p.s * p.s * 1.5 }))));
    }
    if (setup.theme === "coast") {
      const flock = spots(Math.round(46 * detail), 6, 60, 16);
      if (flock.length) scene.add(scatter(sheep(), flock));
    }
    if (setup.theme === "coast" || setup.theme === "moor") {
      const homes = new Kit(), at = spots(9, 14, 60, 30);
      at.forEach((p) => cottage(homes, [p.x, p.y, p.z], p.yaw, 1.3, r() < 0.7 ? INK.white : 0xd9b98a, r() < 0.5 ? 0x5b6468 : INK.red));
      if (at.length) scene.add(homes.mesh());
      const top = spots(1, 70, 110, 60)[0];
      if (top && setup.theme === "coast") {
        const lh = lighthouse(new Kit().ball(9, look.rock, { scale: [1.2, 0.35, 1.2] }), [0, 1.5, 0], 1.7).mesh();
        lh.position.set(top.x, top.y, top.z);
        scene.add(lh);
      }
    }
    if (setup.theme === "harbour" || t.spec.walls) this.town(spots(Math.round(70 * size), 9, 80, 17), r);
    if (look.night) {
      const poles: Spot[] = [];
      for (let s = 0; s < L; s += 32) poles.push({ ...road(s, (Math.floor(s / 32) % 2 ? 1 : -1) * (wall(s, Math.floor(s / 32) % 2 ? 1 : -1) + 0.8)), yaw: t.place(s, 0).yaw + (Math.floor(s / 32) % 2 ? Math.PI : 0) });
      scene.add(scatter(new Kit().tube(0.12, 0.08, 9, 6, 0x9aa3ab, { at: [0, 4.5, 0] }).box(2.2, 0.12, 0.12, 0x9aa3ab, { at: [1, 9, 0] }).geometry(), poles));
      scene.add(scatter(new Kit().box(0.9, 0.16, 0.5, 0xffeec2, { at: [2, 8.9, 0] }).geometry(), poles, new THREE.MeshBasicMaterial({ vertexColors: true })));
    }
  }

  private town(at: Spot[], r: () => number): void {
    const night = this.look.night, k = new Kit(), glow = new Kit(), tones = night ? [0x7a4438, 0x5d6b78, 0x8b7350, 0x4c5a66] : [0xc9775d, 0xdedad0, 0xc9a96a, 0x7f97a3];
    for (const p of at) {
      const w = 9 + r() * 9, d = 8 + r() * 8, h = 5 + r() * 9, c = Math.cos(p.yaw), n = Math.sin(p.yaw), rot: [number, number, number] = [0, p.yaw, 0], tone = tones[Math.floor(r() * tones.length)];
      const P = (x: number, y: number, z: number): [number, number, number] => [p.x + x * c + z * n, p.y + y, p.z - x * n + z * c];
      if (this.near(p.x, p.z) < this.track.spec.half + 4 + Math.hypot(w, d) / 2) continue;
      k.box(w, h + 2, d, tone, { at: P(0, h / 2 - 1, 0), rot }).slab([[-w / 2 - 0.3, 0], [w / 2 + 0.3, 0], [0, w * 0.22]], d + 0.6, night ? 0x2c343d : 0x5b6468, { at: P(0, h, 0), rot });
      if (night) for (let x = -w / 2 + 1.4; x < w / 2 - 0.8; x += 2.1) for (let y = 2; y < h - 1; y += 2.6) for (const z of [-1, 1]) if (r() < 0.42) glow.box(0.9, 1.1, 0.06, r() < 0.8 ? 0xffd27a : 0xbfe0ff, { at: P(x, y, z * (d / 2 + 0.03)), rot });
    }
    this.scene.add(k.mesh());
    if (night) this.scene.add(new THREE.Mesh(glow.geometry(), new THREE.MeshBasicMaterial({ vertexColors: true })));
  }

  /** Awnings, tyres and a crew, beside the lane */
  private pits(l: PitLane): void {
    const t = this.track, k = new Kit(), S = l.side, tones = [INK.red, INK.blue, INK.yellow, 0x2f7d5b];
    const spot = (s: number, lat: number): Spot => {
      const p = t.place(s, lat);
      return { x: p.x, y: t.ground(p.x, p.z), z: p.z, yaw: p.yaw, s: 1 };
    };
    k.box(1.9, 0.14, 8.2, 0xffffff, { at: [S * 0.6, 3, 0], rot: [0, 0, S * 0.12] }).box(0.05, 0.42, 8.2, 0xe8e8e2, { at: [-S * 0.36, 2.72, 0] });
    for (const z of [-3.9, 3.9]) k.box(0.1, 3, 0.1, INK.steel, { at: [S * 1.35, 1.5, z] });
    for (const z of [-3, -2.2, 2.4]) for (let i = 0; i < 4; i++) k.tube(0.34, 0.34, 0.27, 14, i % 2 ? 0x2b3134 : 0x23292c, { at: [S * 1.05, 0.14 + i * 0.28, z] }).tube(0.2, 0.2, 0.275, 10, i % 2 ? 0x6f7779 : 0x5b6265, { at: [S * 1.05, 0.14 + i * 0.28, z] });
    k.box(0.7, 1, 1.6, INK.steel, { at: [S * 1.1, 0.5, 0.4] }).box(0.72, 0.12, 1.62, INK.red, { at: [S * 1.1, 0.95, 0.4] });
    const m = scatter(k.geometry(), Array.from({ length: 8 }, (_, i) => spot(boxOf(i), l.lat + S * 5))), c = new THREE.Color();
    for (let i = 0; i < 8; i++) m.setColorAt(i, c.set(tones[i % 4]).lerp(new THREE.Color(0xffffff), 0.35));
    this.scene.add(m);
    const man = new Kit().box(0.4, 0.62, 0.26, 0xffffff, { at: [0, 1.06, 0] }).box(0.42, 0.09, 0.28, INK.yellow, { at: [0, 1.12, 0] }).box(0.15, 0.78, 0.18, INK.black, { at: [-0.11, 0.39, 0] }).box(0.15, 0.78, 0.18, INK.black, { at: [0.11, 0.39, 0] })
      .box(0.12, 0.56, 0.14, 0xffffff, { at: [-0.27, 1.05, 0.12], rot: [-0.7, 0, 0] }).box(0.12, 0.56, 0.14, 0xffffff, { at: [0.27, 1.05, 0.12], rot: [-0.7, 0, 0] }).ball(0.17, INK.white, { at: [0, 1.55, 0] }, 1).box(0.24, 0.09, 0.1, INK.black, { at: [0, 1.55, 0.13] });
    this.people = new THREE.InstancedMesh(man.geometry(), paint(), 7);
    this.people.castShadow = true;
    this.people.frustumCulled = false;
    for (let i = 0; i < 7; i++) this.people.setColorAt(i, c.set([INK.red, INK.white][i % 2]));
    this.marker.visible = false;
    this.scene.add(this.people, this.marker);
  }

  /** Where the crew is: 0 waiting under the awning, 1 round the car */
  crew(at: number, busy: number, t: number, call: boolean): void {
    const m = this.people, l = this.lane;
    if (!m || !l) return;
    const S = l.side, car = l.lat + S * 0.75, o = new THREE.Object3D();
    // Beside each wheel, one at each jack, and one watching
    const work: [number, number][] = [[1.55, 1.9], [-1.55, 1.9], [1.55, -1.6], [-1.55, -1.6], [0, 3.6], [0, -3.2], [2.1, 0.4]];
    work.forEach(([wx, wz], i) => {
      const f = clamp01(busy * 1.25 - (i % 3) * 0.1), g = f * f * (3 - 2 * f), restX = l.lat + S * (3.5 + (i % 2) * 0.55), restZ = -2.8 + i * 0.95;
      const p = this.track.place(at + lerp(restZ, wz, g), lerp(restX, car + S * wx, g));
      o.position.set(p.x, this.track.ground(p.x, p.z) - g * (i < 6 ? 0.3 : 0) + Math.abs(Math.sin(t * 11 + i)) * 0.07 * Math.sin(g * Math.PI), p.z);
      const face = g > 0.5 ? (Math.abs(wx) > 0.5 ? -Math.sign(S * wx) * (Math.PI / 2) : wz > 0 ? Math.PI : 0) : -S * (Math.PI / 2);
      o.rotation.set(g * (i < 6 ? 0.35 : 0) + (g > 0.9 ? Math.sin(t * 26 + i * 2) * 0.03 : 0), p.yaw + face, 0, "YXZ");
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    this.marker.visible = call;
    if (call) {
      const p = this.track.place(at, car);
      this.marker.position.set(p.x, this.track.ground(p.x, p.z) + 4.6 + Math.sin(t * 4) * 0.25, p.z);
      this.marker.rotation.y = t * 1.5;
    }
  }

  private makeRain(half: boolean): THREE.LineSegments {
    const n = Math.round(1500 * this.detail * (half ? 0.7 : 1)), r = rng(4), pos = new Float32Array(n * 6), g = new THREE.BufferGeometry();
    for (let i = 0; i < n; i++) {
      const x = r() * 36, y = r() * 36, z = r() * 36;
      pos.set([x, y, z, x, y, z], i * 6);
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("tip", new THREE.BufferAttribute(Float32Array.from({ length: n * 2 }, (_, i) => i & 1), 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uT: this.time, uCam: { value: new THREE.Vector3() }, uV: { value: new THREE.Vector3() } },
      vertexShader: `attribute float tip; uniform float uT; uniform vec3 uCam, uV; void main(){ vec3 fall = vec3(1.5,-20.0,0.8); vec3 p = mod(position + fall*uT - uCam, 36.0) - 18.0 + uCam; p -= (fall - uV*0.8) * 0.028 * tip; gl_Position = projectionMatrix * viewMatrix * vec4(p,1.0); }`,
      fragmentShader: `void main(){ gl_FragColor = vec4(0.78,0.86,0.92,0.26); }`,
    });
    const o = new THREE.LineSegments(g, m);
    o.frustumCulled = false;
    return o;
  }

  private makeSnow(half: boolean): THREE.Points {
    const n = Math.round(700 * this.detail * (half ? 0.7 : 1)), r = rng(6), g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(Float32Array.from({ length: n * 3 }, () => r() * 40), 3));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uT: this.time, uCam: { value: new THREE.Vector3() }, uV: { value: new THREE.Vector3() }, uPx: { value: 800 } },
      vertexShader: `uniform float uT, uPx; uniform vec3 uCam; void main(){ vec3 b = position + vec3(sin(uT*0.7+position.y)*0.6, -1.7*uT, cos(uT*0.5+position.x)*0.6); vec3 p = mod(b - uCam, 40.0) - 20.0 + uCam; vec4 mv = viewMatrix * vec4(p,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(uPx*0.045/-mv.z, 1.0, 7.0); }`,
      fragmentShader: `void main(){ if (length(gl_PointCoord-0.5) > 0.5) discard; gl_FragColor = vec4(1.0,1.0,1.0,0.75); }`,
    });
    const o = new THREE.Points(g, m);
    o.frustumCulled = false;
    return o;
  }

  /** Start lamps: how many are lit, or none once the race is on */
  lights(n: number): void {
    this.lamps.forEach((m, i) => m.color.set(i < n ? 0xff3b22 : 0x3a1410));
  }

  update(dt: number, x: number, y: number, z: number): void {
    this.time.value += dt;
    this.sea.update(this.time.value);
    aimSun(this.sun, x, y, z);
  }

  /** What differs per view: two people share one world */
  view(camera: THREE.PerspectiveCamera, v: THREE.Vector3, guide: number, speed: number, at: number, pixels: number): void {
    this.sky.update(this.time.value, camera);
    this.road.uGuide.value = guide;
    this.road.uSpeed.value = speed;
    this.road.uAt.value = at;
    if (this.rain) {
      const u = (this.rain.material as THREE.ShaderMaterial).uniforms;
      u.uCam.value.copy(camera.position);
      u.uV.value.copy(v);
      if (u.uPx) u.uPx.value = pixels;
    }
  }
}

function tree(look: Look): THREE.BufferGeometry[] {
  const a = new Kit(), b = new Kit();
  switch (look.tree) {
    case "gorse":
      a.ball(1, 0x54702f, { at: [0, 0.6, 0], scale: [1.3, 0.8, 1.1] }).ball(0.7, 0xd8b32e, { at: [0.5, 1, 0.2], scale: [1, 0.7, 1] });
      b.ball(1, 0x66803a, { at: [0, 0.5, 0], scale: [1.1, 0.7, 1.4] }).ball(0.6, 0x4c6630, { at: [-0.6, 0.9, 0.3] });
      break;
    case "pine":
      for (const [k, h] of [[a, 1], [b, 1.35]] as const) {
        k.tube(0.22, 0.16, 1.4, 5, 0x4f3a2a, { at: [0, 0.6, 0] });
        for (let i = 0; i < 3; i++) k.tube((1.7 - i * 0.42), 0.05, 2 * h, 7, i % 2 ? 0x2f5a4a : 0x274c40, { at: [0, 1.9 * h + i * 1.25 * h, 0] }).tube((1.2 - i * 0.32), 0.05, 1.2 * h, 7, 0xeaf1f5, { at: [0, 2.4 * h + i * 1.25 * h, 0] });
      }
      break;
    case "palm":
      for (const [k, h] of [[a, 5.5], [b, 4]] as const) {
        k.tube(0.22, 0.15, h, 6, 0x9a7a52, { at: [0, h / 2, 0], rot: [0, 0, 0.06] });
        for (let i = 0; i < 7; i++) k.slab([[0, 0], [1.1, 0.5], [2.4, -0.4], [1.1, 0.2]], 0.35, i % 2 ? 0x5b8c3e : 0x6fa04a, { at: [-0.18, h, 0], rot: [0, i * 0.9, 0] });
      }
      break;
    case "birch":
      for (const [k, tone, two] of [[a, 0xd98c2b, 0xc96a26], [b, 0xb8452a, 0xe0a63a]] as const) {
        k.tube(0.16, 0.1, 3.4, 5, 0xe9e6dc, { at: [0, 1.7, 0] }).ball(1.35, tone, { at: [0, 3.9, 0], scale: [1, 1.25, 1] }).ball(0.85, two, { at: [0.75, 3.1, 0.3] }).ball(0.7, tone, { at: [-0.6, 3, -0.5] });
      }
      break;
    case "crate":
      a.box(2.4, 2.4, 6, 0xb5482f, { at: [0, 1.2, 0] }).box(2.4, 2.4, 6, 0x3b6c8f, { at: [0.2, 3.6, 0.4] });
      b.box(2.4, 2.4, 6, 0xd9a334, { at: [0, 1.2, 0] });
      break;
    case "vent":
      a.tube(2.2, 0.7, 3.4, 7, 0x3a343a, { at: [0, 1.6, 0] }).tube(0.6, 0.5, 0.3, 7, 0xff7a2a, { at: [0, 3.3, 0] });
      b.ball(1.6, 0x2f2b31, { at: [0, 0.6, 0], scale: [1, 1.7, 0.8] }).ball(1.1, 0x453c40, { at: [1.1, 0.3, 0.4] });
  }
  return [a.geometry(), b.geometry()];
}
