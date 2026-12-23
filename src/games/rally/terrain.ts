import * as THREE from "three";
import { GLSL_NOISE } from "../../engine/world.ts";
import { CELL, type Road } from "./road.ts";
import type { StageLevel, Surface } from "./levels.ts";

const ROAD_COLOR: Record<Surface, number> = { tarmac: 0x565d61, gravel: 0xc7a878, sand: 0xe0c58c, snow: 0xf3f7fa };
const TILE = 36;

/** What the picture needs to know: a rally road has it, and so has a mountain path */
export type Ground = Pick<Road, "gx" | "gz" | "nx" | "nz" | "height" | "dist" | "along" | "finish" | "surfaceNameAt"> & { level: Pick<StageLevel, "width" | "look" | "weather"> };
export interface GroundLook {
  /** Worn in a single line down the middle, by feet and bicycles, rather than in two ruts */
  path?: boolean;
  /** Metres above the sea at which snow lies */
  snowline?: number;
  /** Grass all over: the path is drawn by somebody else */
  bare?: boolean;
}

export interface Terrain {
  root: THREE.Group;
  time: { value: number };
}

/**
 * The land and the road in one material. The road isn't a separate strip: each grid point carries its distance to the
 * road's middle, and the shader paints edges, wheel ruts and centre lines from that, sharp at any distance.
 */
export function buildTerrain(road: Ground, o: GroundLook = {}): Terrain {
  const l = road.level, time = { value: 0 };
  const mat = new THREE.MeshLambertMaterial();
  mat.onBeforeCompile = (s) => {
    const c = (v: number) => ({ value: new THREE.Color(v) });
    Object.assign(s.uniforms, {
      uHalf: { value: l.width / 2 }, uGrass: c(l.look.grass), uDry: c(l.look.grassDry), uRock: c(l.look.rock), uTime: time,
      uPath: { value: o.path ? 1 : 0 }, uBare: { value: o.bare ? 0 : 1 }, uSnow: { value: o.snowline ?? 1e6 }, uFoam: c(l.look.sea.foam), uBeach: c(l.weather === "snow" ? 0xb9b6ae : 0xd9c793), uWet: { value: l.weather === "rain" ? 1 : 0 },
    });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
        attribute vec2 aRoad; attribute vec4 aSurf; varying vec2 vRoad; varying vec4 vSurf; varying vec3 vWorld;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vRoad = aRoad; vSurf = aSurf; vWorld = (modelMatrix * vec4(position,1.0)).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uHalf, uTime, uWet, uPath, uSnow, uBare; uniform vec3 uGrass, uDry, uRock, uFoam, uBeach;
        varying vec2 vRoad; varying vec4 vSurf; varying vec3 vWorld; ${GLSL_NOISE}`)
      .replace("#include <color_fragment>", `
        float d = vRoad.x, along = vRoad.y, tar = vSurf.a;
        vec2 wp = vWorld.xz;
        float fine = vnoise(wp * 2.3), mid = vnoise(wp * 0.35), wide = vfbm(wp * 0.045);
        vec3 facet = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        vec3 land = mix(uGrass, uDry, smoothstep(0.42, 0.6, wide + (mid - 0.5) * 0.18));
        land *= 0.92 + 0.13 * step(0.5, mid) + (fine - 0.5) * 0.1;
        float steep = smoothstep(0.86 - uPath * 0.1, 0.74 - uPath * 0.12, facet.y);
        land = mix(land, uRock * (0.85 + 0.3 * mid), steep);
        land = mix(land, vec3(0.88, 0.92, 0.96), smoothstep(uSnow - 9.0, uSnow + 5.0, vWorld.y + (wide - 0.5) * 34.0) * smoothstep(0.6, 0.74, facet.y));
        land = mix(land, uBeach * (0.95 + 0.1 * fine), smoothstep(1.7, 1.1, vWorld.y + mid * 0.7));
        float lap = vWorld.y - 0.16 - 0.16 * sin(uTime * 0.9 + mid * 5.0 + along * 0.02);
        land = mix(land, land * 0.72, smoothstep(0.42, 0.3, lap));
        land = mix(land, uFoam, smoothstep(0.13, 0.06, lap));
        float edge = uHalf + (1.0 - tar) * (1.0 - 0.5 * uPath) * ((mid - 0.5) * 1.1 + (fine - 0.5) * 0.5);
        float aa = fwidth(d) + 0.03;
        float on = 1.0 - smoothstep(edge - aa, edge + aa, d);
        vec3 rd = vSurf.rgb * (0.95 + (fine - 0.5) * 0.14 * (1.4 - tar) + (mid - 0.5) * 0.09);
        float rut = (smoothstep(0.55, 0.1, abs(d - 0.95)) + 0.6 * smoothstep(0.5, 0.1, abs(d - 2.5))) * (0.7 + 0.5 * mid);
        rut = mix(rut, 0.5 * smoothstep(0.9, 0.1, d) * (0.6 + 0.6 * mid), uPath);
        rd *= 1.0 - rut * 0.2 * (1.0 - tar * 0.6);
        rd = mix(rd, land, (1.0 - uPath) * (1.0 - tar) * smoothstep(0.45, 0.2, d) * step(0.45, mid + fine * 0.3) * 0.55);
        float dash = step(fract(along / 9.0), 0.36) * (1.0 - smoothstep(0.08 - aa * 0.3, 0.08 + aa * 0.5, d));
        float side = 1.0 - smoothstep(0.06, 0.06 + aa, abs(d - uHalf + 0.35));
        // Nobody paints lines on a lane too narrow for two
        rd = mix(rd, vec3(0.86, 0.85, 0.8), max(dash * (1.0 - uPath), side * step(2.5, uHalf)) * tar * (0.75 + 0.25 * fine));
        rd *= 1.0 - uWet * 0.3;
        land *= 1.0 - 0.16 * uBare * smoothstep(edge + 1.6, edge, d);
        diffuseColor.rgb = mix(land, rd, on * uBare);`)
      .replace("#include <normal_fragment_begin>", `#include <normal_fragment_begin>
        vec3 fv = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        normal = normalize(mix(fv, normal, smoothstep(uHalf + 7.0, uHalf + 1.0, d)));`);
  };

  const { nx, nz } = road;
  const at = (ix: number, iz: number) => road.height[Math.min(iz, nz - 1) * nx + Math.min(ix, nx - 1)];
  const root = new THREE.Group();
  const col = new THREE.Color();
  const surf = (s: number): [number, number, number, number] => {
    const name = road.surfaceNameAt(s);
    col.set(ROAD_COLOR[name]);
    return [col.r, col.g, col.b, name === "tarmac" ? 1 : 0];
  };
  for (let tz = 0; tz < nz - 1; tz += TILE) {
    for (let tx = 0; tx < nx - 1; tx += TILE) {
      const w = Math.min(TILE, nx - 1 - tx), d = Math.min(TILE, nz - 1 - tz);
      let top = -99;
      for (let z = 0; z <= d; z++) for (let x = 0; x <= w; x++) top = Math.max(top, at(tx + x, tz + z));
      if (top < -1.5) continue; // All under water
      const count = (w + 1) * (d + 1);
      const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), rd = new Float32Array(count * 2), sf = new Float32Array(count * 4);
      let v = 0;
      for (let z = 0; z <= d; z++) {
        for (let x = 0; x <= w; x++, v++) {
          const ix = tx + x, iz = tz + z, c = iz * nx + ix;
          pos.set([road.gx + ix * CELL, road.height[c], road.gz + iz * CELL], v * 3);
          const dx = at(Math.max(0, ix - 1), iz) - at(ix + 1, iz), dz = at(ix, Math.max(0, iz - 1)) - at(ix, iz + 1), n = Math.hypot(dx, CELL * 2, dz);
          nor.set([dx / n, (CELL * 2) / n, dz / n], v * 3);
          rd.set([road.dist[c], road.along[c]], v * 2);
          sf.set(surf(road.along[c]), v * 4);
        }
      }
      const idx: number[] = [];
      for (let z = 0; z < d; z++) {
        for (let x = 0; x < w; x++) {
          const a = z * (w + 1) + x, b = a + 1, c = a + w + 1;
          idx.push(a, c, b, b, c, c + 1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      g.setAttribute("aRoad", new THREE.BufferAttribute(rd, 2));
      g.setAttribute("aSurf", new THREE.BufferAttribute(sf, 4));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      root.add(m);
    }
  }
  return { root, time };
}
