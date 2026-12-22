import * as THREE from "three";
import { Clock, h, Live, svg } from "../../app/dom.ts";
import { Kit, paint } from "../../engine/kit.ts";
import { FixedStep } from "../../engine/loop.ts";
import { clamp, clamp01, damp, lerp, rng } from "../../engine/math.ts";
import { disposeScene } from "../../engine/stage.ts";
import { GLSL_NOISE, Particles, Sea, Sky } from "../../engine/world.ts";
import { INK } from "../models.ts";
import { feat, picked, setFeat, today } from "../feats.ts";
import { COATS } from "../registry.ts";
import type { GameContext, GameModule, GameSession } from "../types.ts";
import { TOWERS, type TowerLevel } from "./levels.ts";
import { longStair } from "./stair.ts";
import { FLOAT_T, LAMP_HZ, LampSim, moverAt, SOLID, type LampEvent, type TowerMap, ventAt, windOn } from "./sim.ts";

/** Soft additive light, drawn as a disc facing the camera */
function halo(color: number, size: number): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uC: { value: new THREE.Color(color) }, uP: { value: 0 } },
    vertexShader: `varying vec2 vU; void main(){ vU = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uC; uniform float uP; varying vec2 vU; void main(){ float d = length(vU)*2.0; float a = pow(max(0.0, 1.0-d), 2.4); gl_FragColor = vec4(uC * a * uP, 1.0); }`,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(size, size), m);
}

/** Masonry: every open face of every stone tile, with the front split into courses of uneven blocks */
function masonry(map: TowerMap, color: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], r = rng(seed), c = new THREE.Color(), base = new THREE.Color(color);
  const quad = (a: number[], b: number[], d: number[], e: number[], n: number[], k: number) => {
    c.copy(base).multiplyScalar(k);
    for (const v of [a, b, d, a, d, e]) {
      pos.push(...v);
      nor.push(...n);
      col.push(c.r, c.g, c.b);
    }
  };
  // How deep inside the rock each tile is: the heart of a wall fades to shadow
  const depth = (x: number, y: number): number => {
    for (let d = 1; d < 5; d++) for (let i = -d; i <= d; i++) for (const [a, b] of [[i, d], [i, -d], [d, i], [-d, i]]) {
      const tx = x + a, ty = y + b;
      if (tx >= 0 && tx < map.w && ty >= 0 && map.tile(tx, ty) !== SOLID) return d;
    }
    return 5;
  };
  const F = 1.2, B = -1.6;
  for (let y = 0; y < map.h; y++) {
    for (let x = 0; x < map.w; x++) {
      if (map.tile(x, y) !== SOLID) continue;
      const shade = [0, 1, 0.8, 0.6, 0.45, 0.36][depth(x, y)];
      quad([x, y, F - 0.05], [x + 1, y, F - 0.05], [x + 1, y + 1, F - 0.05], [x, y + 1, F - 0.05], [0, 0, 1], shade * 0.5);
      for (let row = 0; row < 2; row++) {
        const cut = (y * 2 + row) % 2 ? 0.5 : 0.02, g = 0.028, y0 = y + row / 2 + g, y1 = y + row / 2 + 0.5 - g;
        for (const [a, b] of cut < 0.1 ? [[0, 1]] : [[0, 0.5], [0.5, 1]]) {
          const x0 = x + a + (a || cut < 0.1 ? g : 0), x1 = x + b - (b < 1 || cut < 0.1 ? g : 0);
          quad([x0, y0, F], [x1, y0, F], [x1, y1, F], [x0, y1, F], [(r() - 0.5) * 0.3, 0.12 + (r() - 0.5) * 0.3, 0.95], shade * (0.88 + r() * 0.24));
        }
      }
      const open = (dx: number, dy: number) => x + dx >= 0 && x + dx < map.w && map.tile(x + dx, y + dy) !== SOLID;
      if (open(0, 1)) {
        quad([x, y + 1, F], [x + 1, y + 1, F], [x + 1, y + 1, B], [x, y + 1, B], [0, 1, 0], 1.12);
        quad([x, y + 0.86, F + 0.05], [x + 1, y + 0.86, F + 0.05], [x + 1, y + 1.01, F + 0.05], [x, y + 1.01, F + 0.05], [0, 0.5, 0.86], 1.3);
      }
      if (open(0, -1)) quad([x, y, B], [x + 1, y, B], [x + 1, y, F], [x, y, F], [0, -1, 0], 0.4);
      if (open(-1, 0)) quad([x, y, B], [x, y, F], [x, y + 1, F], [x, y + 1, B], [-1, 0, 0], 0.72);
      if (open(1, 0)) quad([x + 1, y, F], [x + 1, y, B], [x + 1, y + 1, B], [x + 1, y + 1, F], [1, 0, 0], 0.72);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** The tower's far wall, with arched windows you can see the night through */
function backWall(level: TowerLevel): THREE.Mesh {
  const [w, hgt] = level.size;
  const m = new THREE.MeshLambertMaterial({ color: level.look.back });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = (modelMatrix * vec4(position,1.0)).xy;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec2 vP; ${GLSL_NOISE}`).replace("#include <color_fragment>", `
      vec2 cell = vec2(8.0, 12.0); vec2 id = floor(vP / cell); vec2 q = vP - (id + 0.5) * cell; q.x += (mod(id.y, 2.0) - 0.5) * 2.0;
      float win = max(abs(q.x) - 1.05, q.y > 1.4 ? length(vec2(q.x, q.y - 1.4)) - 1.05 : abs(q.y + 0.2) - 1.6);
      if (win < 0.0 && min(abs(q.x), abs(q.y - 0.4)) > 0.06) discard;
      float row = floor(vP.y / 0.7); vec2 bk = vec2(vP.x / 1.5 + mod(row, 2.0) * 0.5, vP.y / 0.7);
      vec2 f = fract(bk); float gap = step(0.035, f.x) * step(0.07, f.y);
      float shade = 0.8 + 0.3 * hash(floor(bk) + 7.0);
      diffuseColor.rgb *= mix(0.62, shade, gap);
      diffuseColor.rgb *= win < 0.28 ? 1.55 : 1.0;`);
  };
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(w, hgt + 30), m);
  wall.position.set(w / 2, hgt / 2 + 5, -1.6);
  return wall;
}

/** The keeper: yellow oilskin, sou'wester, a lantern that swings */
class Keeper {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly legs: THREE.Object3D[] = [];
  private readonly arm = new THREE.Group();
  private readonly lantern = new THREE.Group();
  readonly light = new THREE.PointLight(0xffc56b, 16, 12, 1.6);
  private readonly brolly = new THREE.Group();
  private up = 0;
  private stride = 0;
  private squash = 0;
  private turn = 1;
  private swing = 0;

  constructor(coatColor: number) {
    const mat = paint(), dark = new THREE.Color(coatColor).multiplyScalar(0.72);
    const coat = new Kit()
      .tube(0.34, 0.17, 0.62, 14, coatColor, { at: [0, 0.56, 0] }).tube(0.36, 0.33, 0.08, 14, dark, { at: [0, 0.29, 0] })
      .box(0.05, 0.5, 0.04, dark, { at: [0.26, 0.55, 0], rot: [0, 0, 0.27] })
      .ball(0.2, 0xf0c9a0, { at: [0.02, 0.97, 0] }, 2)
      .tube(0.34, 0.2, 0.09, 14, coatColor, { at: [-0.04, 1.06, 0], rot: [0, 0, 0.16] }).ball(0.21, coatColor, { at: [-0.03, 1.1, 0], scale: [1, 0.72, 1] }, 2)
      .box(0.05, 0.07, 0.05, INK.black, { at: [0.19, 0.98, 0.08] }).box(0.05, 0.07, 0.05, INK.black, { at: [0.19, 0.98, -0.08] })
      .box(0.17, 0.09, 0.2, INK.red, { at: [0.1, 0.84, 0] });
    this.body.add(coat.mesh(mat));
    for (const z of [-0.11, 0.11]) {
      const leg = new THREE.Group();
      leg.position.set(0, 0.3, z);
      leg.add(new Kit().box(0.13, 0.26, 0.13, 0x2c3f52, { at: [0, -0.1, 0] }).box(0.24, 0.12, 0.15, INK.black, { at: [0.04, -0.24, 0] }).mesh(mat));
      this.legs.push(leg);
      this.root.add(leg);
    }
    this.arm.position.set(0.05, 0.74, 0.24);
    this.arm.add(new Kit().box(0.11, 0.36, 0.12, dark, { at: [0, -0.15, 0] }).mesh(mat));
    this.lantern.position.set(0, -0.33, 0.02);
    this.lantern.add(new Kit().box(0.17, 0.04, 0.17, INK.black, { at: [0, -0.32, 0] }).tube(0.1, 0.03, 0.08, 6, INK.black, { at: [0, -0.06, 0] }).mesh(mat));
    const flame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.12), new THREE.MeshBasicMaterial({ color: INK.lamp }));
    flame.position.y = -0.2;
    const glow = halo(0xffa648, 2.6);
    glow.material.uniforms.uP.value = 0.4;
    glow.position.y = -0.2;
    this.lantern.add(flame, glow);
    this.arm.add(this.lantern);
    const cloth = new Kit();
    for (let i = 0; i < 8; i++) cloth.add(new THREE.SphereGeometry(0.92, 3, 4, (i / 8) * Math.PI * 2, Math.PI / 4, 0, Math.PI * 0.42), i % 2 ? INK.white : INK.red, { scale: [1, 0.62, 1] });
    const top = cloth.mesh(paint({ side: THREE.DoubleSide }));
    top.position.y = 0.72;
    this.brolly.add(top, new Kit().tube(0.025, 0.025, 1.5, 6, INK.black, { at: [0, 0.6, 0] }).mesh(mat));
    this.brolly.position.set(0.16, 0.95, 0.1);
    this.body.add(this.brolly);
    this.body.add(this.arm);
    this.root.add(this.body, this.light);
    this.light.position.set(0.9, 0.9, 3);
  }

  bounce(v: number): void {
    this.squash = v;
  }

  pose(dt: number, p: LampSim["state"]["p"], t: number): void {
    this.turn = damp(this.turn, p.face, 18, dt);
    this.root.scale.x = Math.abs(this.turn) < 0.15 ? 0.15 * (p.face as number) : this.turn;
    const run = p.ground ? clamp01(Math.abs(p.vx) / 7) : 0;
    this.stride += Math.abs(p.vx) * dt * 2.1;
    this.squash = damp(this.squash, 0, 13, dt);
    const stretch = p.ground ? 0 : clamp(p.vy * 0.011, -0.12, 0.16);
    const sy = 1 + stretch - this.squash + (run < 0.1 && p.ground ? Math.sin(t * 2.6) * 0.012 : 0);
    this.body.scale.set(1 / Math.sqrt(sy), sy, 1 / Math.sqrt(sy));
    this.body.position.y = run * Math.abs(Math.sin(this.stride)) * 0.07;
    this.up = damp(this.up, p.open ? 1 : 0, p.open ? 26 : 16, dt);
    this.brolly.visible = this.up > 0.04;
    this.brolly.scale.set(this.up, 0.4 + this.up * 0.6, this.up);
    this.brolly.rotation.z = -p.vx * p.face * 0.025 + Math.sin(t * 5) * 0.04;
    const sliding = p.wall !== 0 && !p.ground;
    this.body.rotation.z = damp(this.body.rotation.z, sliding ? 0.12 : -run * 0.16 - (p.ground ? 0 : 0.06), 14, dt);
    this.legs.forEach((l, i) => {
      const s = i ? 1 : -1;
      l.rotation.z = p.ground ? Math.sin(this.stride) * s * 0.95 * run : damp(l.rotation.z, s * (p.vy > 0 ? 0.75 : 0.3), 12, dt);
    });
    const raise = sliding ? 1.9 : p.ground ? 0.75 + Math.sin(this.stride) * run * 0.25 : clamp(1.0 - p.vy * 0.05, 0.6, 2.2);
    this.arm.rotation.z = damp(this.arm.rotation.z, raise, 12, dt);
    this.swing = damp(this.swing, clamp(-p.vx * p.face * 0.05, -0.6, 0.6), 6, dt);
    this.lantern.rotation.z = -this.arm.rotation.z + this.swing + Math.sin(t * 3) * 0.05;
  }
}

interface LampProp {
  glow: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  glass: THREE.MeshBasicMaterial;
  power: number;
}

class LampSession implements GameSession {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 1, 1200);
  private readonly ctx: GameContext;
  private readonly sim: LampSim;
  private readonly level: TowerLevel;
  private readonly clock = new FixedStep(LAMP_HZ);
  private readonly keeper: Keeper;
  private readonly sky: Sky;
  private readonly sea: Sea;
  private readonly tide: THREE.Mesh | null = null;
  private readonly dust = new Particles(220);
  private readonly sparks = new Particles(160, true);
  private readonly lamps: LampProp[] = [];
  private readonly goal: LampProp;
  private readonly beam: THREE.Mesh;
  /** A fixed set of lights, handed to whichever lit lamps are nearest: the count never changes, so nothing recompiles */
  private readonly lights: THREE.PointLight[];
  private readonly cans: THREE.Object3D[] = [];
  private readonly movers: THREE.Object3D[] = [];
  private readonly boards: THREE.Object3D[] = [];
  private readonly hud: LampHud;
  private readonly prev = { x: 0, y: 0 };
  private readonly now = { x: 0, y: 0 };
  private camX = 0;
  private camY = 0;
  private groundY = 0;
  private zoom = 1;
  private t = 0;
  private won = 0;
  private stepDue = 0;
  private readonly wind;
  private readonly surf;
  private readonly steam;

  constructor(ctx: GameContext, index: number, resume: Record<string, unknown> | null) {
    this.ctx = ctx;
    const coat = picked(ctx.save, "lamplighter/coat", COATS);
    this.keeper = new Keeper(COATS.find((c) => c.id === coat)!.color!);
    const level = (this.level = ctx.custom === "stair" ? longStair(today()) : TOWERS[index]), l = level.look, { scene } = this;
    this.sim = new LampSim(level, (e) => this.event(e), resume);
    scene.fog = new THREE.Fog(l.fog, 60, 400);
    this.sky = new Sky(l.sky);
    this.sea = new Sea(l.sea);
    this.sea.mesh.position.set(level.size[0] / 2, level.tide ? -6 : 0.7, -20);
    const moon = new THREE.DirectionalLight(l.moon, 1.5);
    moon.position.set(-6, 10, 9);
    scene.add(this.sky.mesh, this.sea.mesh, moon, new THREE.HemisphereLight(l.ambientSky, l.ambientGround, l.ambient));

    const stone = new THREE.Mesh(masonry(this.sim.map, l.stone, index + 3), new THREE.MeshLambertMaterial({ vertexColors: true }));
    scene.add(stone);
    if (level.indoors) scene.add(backWall(level));
    else this.cliffs(level);
    this.furnish(level);

    this.lights = [0, 1, 2].map(() => {
      const p = new THREE.PointLight(0xffb45a, 0, 15, 1.5);
      scene.add(p);
      return p;
    });
    for (const [x, y] of level.lamps) {
      const k = new Kit().box(0.12, 1.5, 0.12, INK.black, { at: [0, 0.75, 0] }).box(0.5, 0.1, 0.5, INK.black, { at: [0, 0.05, 0] })
        .box(0.5, 0.08, 0.5, INK.black, { at: [0, 1.5, 0] }).tube(0.36, 0.05, 0.3, 4, INK.black, { at: [0, 2.2, 0], rot: [0, Math.PI / 4, 0] });
      this.lamps.push(this.lampProp(k, x, y, 0.42, 0.52, 1.8, 7));
    }
    const [gx, gy] = level.goal;
    const g = new Kit().tube(1.1, 0.9, 0.7, 10, INK.red, { at: [0, 0.35, 0] }).tube(0.95, 0.95, 0.12, 10, INK.white, { at: [0, 0.74, 0] }).tube(1.15, 0.1, 0.8, 10, INK.red, { at: [0, 3.5, 0] }).ball(0.18, INK.red, { at: [0, 3.98, 0] });
    for (let i = 0; i < 6; i++) g.box(0.08, 2.3, 0.08, INK.black, { at: [Math.cos(i * 1.047) * 0.85, 1.95, Math.sin(i * 1.047) * 0.85] });
    this.goal = this.lampProp(g, gx, gy, 0.85, 1.9, 1.95, 20);
    const bm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uP: { value: 0 } },
      vertexShader: `varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform float uP; varying vec2 vU; void main(){ float x = abs(vU.x-0.5)*2.0; float e = abs(vU.y-0.5)*2.0; float w = 0.1 + x*0.9; float a = smoothstep(w, w*0.5, e) * pow(1.0-x, 1.4); gl_FragColor = vec4(vec3(1.0,0.82,0.5)*a*uP, 1.0); }`,
    });
    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(70, 9), bm);
    this.beam.position.set(gx, gy + 1.95, 0.2);
    scene.add(this.beam);

    scene.add(this.keeper.root, this.dust.points, this.sparks.points);
    if (level.tide) {
      const m = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms: { uT: { value: 0 }, uC: { value: new THREE.Color(l.sea.shallow) }, uF: { value: new THREE.Color(l.sea.foam) } },
        vertexShader: `uniform float uT; varying vec2 vP; void main(){ vP = position.xy; vec3 p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0); }`,
        fragmentShader: `uniform float uT; uniform vec3 uC, uF; varying vec2 vP; void main(){ float top = 20.0 + sin(vP.x*0.9+uT*2.2)*0.16 + sin(vP.x*2.1-uT*3.0)*0.07; float d = top - vP.y; if (d < 0.0) discard;
          vec3 c = mix(uC, uC*0.35, clamp(d/9.0,0.0,1.0)); c = mix(uF, c, smoothstep(0.1,0.16,d)); gl_FragColor = vec4(c, mix(0.95, 0.86, smoothstep(0.1,0.2,d)));
          #include <colorspace_fragment>
        }`,
      });
      this.tide = new THREE.Mesh(new THREE.PlaneGeometry(level.size[0] + 40, 41), m);
      this.tide.position.set(level.size[0] / 2, 0, 1.5);
      scene.add(this.tide);
    }
    this.hud = new LampHud(ctx.hud, this.sim);
    const p = this.sim.state.p;
    this.now.x = this.prev.x = this.camX = p.x;
    this.now.y = this.prev.y = this.camY = this.groundY = p.y;
    this.wind = ctx.audio.noiseVoice("bandpass", 500, 1.2);
    this.surf = ctx.audio.noiseVoice("lowpass", 420);
    this.steam = ctx.audio.noiseVoice("highpass", 2600);
  }

  private lampProp(k: Kit, x: number, y: number, r: number, tall: number, at: number, size: number): LampProp {
    const g = new THREE.Group(), glass = new THREE.MeshBasicMaterial({ color: 0x31435c });
    const pane = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.6, tall, 8), glass);
    pane.position.y = at;
    const glow = halo(0xff9d3c, size);
    glow.position.set(0, at, 0.6);
    g.add(k.mesh(), pane, glow);
    g.position.set(x, y, -0.55);
    this.scene.add(g);
    return { glow, glass, power: 0 };
  }

  private cliffs(level: TowerLevel): void {
    const r = rng(level.size[0]), k = new Kit(), c = new THREE.Color(level.look.fog).multiplyScalar(0.72);
    for (let x = -30; x < level.size[0] + 30; x += 7 + r() * 9) {
      const hgt = 5 + r() * 13, w = 5 + r() * 7;
      k.slab([[-w, -4], [w, -4], [w * 0.75, hgt * 0.6], [w * 0.35, hgt], [-w * 0.3, hgt * 0.92], [-w * 0.8, hgt * 0.45]], 6, c.clone().multiplyScalar(0.8 + r() * 0.35), { at: [x, 0, -22 - r() * 22] });
    }
    this.scene.add(k.mesh());
  }

  /** Planks, boards, spikes, springs, vents, movers, cans */
  private furnish(level: TowerLevel): void {
    const { scene } = this, k = new Kit(), r = rng(8);
    for (const [x, y, w] of level.planks ?? []) {
      for (let i = 0; i < w; i++) k.box(0.94, 0.16, 2.1, i % 2 ? INK.wood : 0x9b6638, { at: [x + i + 0.5, y + 0.92, 0.05] });
      for (const e of [0.3, w - 0.3]) k.box(0.13, 0.75, 0.13, INK.woodDark, { at: [x + e, y + 0.6, -0.9], rot: [0.75, 0, 0] });
      k.box(w, 0.1, 0.12, INK.woodDark, { at: [x + w / 2, y + 0.8, 1] });
    }
    for (const [x, y, w] of level.spikes ?? []) {
      for (let i = 0; i < w * 3; i++) for (const z of [-0.6, 0.35]) k.tube(0.13, 0, 0.62 + r() * 0.16, 4, i % 2 ? 0xc9d3da : 0x93a2ad, { at: [x + (i + 0.5) / 3, y + 0.3, z + (i % 2) * 0.3], rot: [0, r(), (r() - 0.5) * 0.25] });
    }
    for (const [x, y] of level.springs ?? []) {
      k.tube(0.46, 0.46, 0.42, 12, INK.red, { at: [x + 0.5, y + 0.22, 0] }).tube(0.49, 0.49, 0.08, 12, INK.white, { at: [x + 0.5, y + 0.44, 0] }).tube(0.49, 0.49, 0.07, 12, INK.black, { at: [x + 0.5, y + 0.05, 0] });
    }
    for (const v of level.vents ?? []) k.box(0.9, 0.12, 1.4, INK.black, { at: [v.at[0] + 0.5, v.at[1] + 0.05, 0.1] }).tube(0.3, 0.34, 0.24, 10, INK.rust, { at: [v.at[0] + 0.5, v.at[1] + 0.12, 0.1] });
    for (const w of level.wind ?? []) if (w.up) k.box(w.box[2], 0.2, 1.8, INK.black, { at: [w.box[0] + w.box[2] / 2, w.box[1] + 0.9, 0] });
    scene.add(k.mesh());

    const bg = new Kit().box(0.94, 0.17, 1.9, 0xd9c7a0, { at: [0, 0.9, 0] }).box(0.05, 0.02, 1.9, 0x8d7a58, { at: [0.12, 0.985, 0], rot: [0, 0.2, 0] }).box(0.94, 0.03, 0.04, 0x8d7a58, { at: [0, 0.9, 0.96] }).geometry(), bm = paint();
    for (const [x, y] of this.sim.map.boards) {
      const m = new THREE.Mesh(bg, bm);
      m.position.set(x + 0.5, y, 0);
      this.boards.push(m);
      scene.add(m);
    }
    for (const m of level.movers ?? []) {
      const g = new Kit().box(m.w, 0.3, 2, INK.steel, { at: [m.w / 2, 0.85, 0] }).box(m.w + 0.04, 0.1, 2.04, INK.yellow, { at: [m.w / 2, 0.93, 0] });
      for (const e of [0.4, m.w - 0.4]) g.tube(0.22, 0.22, 0.2, 10, INK.black, { at: [e, 0.68, 1], rot: [Math.PI / 2, 0, 0] });
      const mesh = g.mesh();
      this.movers.push(mesh);
      scene.add(mesh);
      // The rail it runs on, so you can see where it will go
      const len = Math.hypot(...m.by), rail = new Kit().box(len + 0.6, 0.09, 0.09, INK.black).mesh();
      rail.position.set(m.at[0] + m.w / 2 + m.by[0] / 2, m.at[1] + 0.6 + m.by[1] / 2, -1.35);
      rail.rotation.z = Math.atan2(m.by[1], m.by[0]);
      scene.add(rail);
    }
    const cg = new Kit().tube(0.24, 0.2, 0.34, 10, INK.red, { at: [0, -0.04, 0] }).tube(0.2, 0.04, 0.16, 10, INK.red, { at: [0, 0.21, 0] }).box(0.34, 0.05, 0.05, INK.yellow, { at: [0.24, 0.16, 0], rot: [0, 0, 0.7] }).add(new THREE.TorusGeometry(0.13, 0.03, 4, 10), INK.yellow, { at: [-0.25, 0.02, 0] }).tube(0.245, 0.225, 0.09, 10, INK.white, { at: [0, -0.02, 0] }).geometry(), cm = paint({ emissive: 0x40180c });
    level.cans.forEach(([x, y], i) => {
      const m = new THREE.Mesh(cg, cm);
      m.position.set(x, y, 0);
      m.visible = !this.sim.got[i];
      this.cans.push(m);
      scene.add(m);
    });
  }

  private event(e: LampEvent): void {
    const { audio } = this.ctx, p = this.sim?.state.p;
    if (!p) return;
    const puff = (n: number, color: number, up: number) => {
      for (let i = 0; i < n; i++) this.dust.emit(p.x + (Math.random() - 0.5) * 0.5, p.y + 0.08, 0.3, (Math.random() - 0.5) * 3.5, Math.random() * up, Math.random(), { color, size: 0.18, grow: 0.5, life: 0.4, opacity: 0.5 });
    };
    switch (e) {
      case "jump": audio.tone({ from: 250, to: 470, dur: 0.12, level: 0.1, type: "triangle" }); puff(4, 0xc9d2e6, 1); break;
      case "walljump": audio.tone({ from: 310, to: 590, dur: 0.12, level: 0.11, type: "triangle" }); puff(6, 0xc9d2e6, 2); break;
      case "land": audio.burst({ freq: 420, to: 120, dur: 0.09, level: 0.26 }); this.keeper.bounce(0.2); puff(6, 0xc9d2e6, 1); break;
      case "spring": audio.tone({ from: 160, to: 640, dur: 0.3, level: 0.2, type: "sine" }); this.keeper.bounce(-0.25); puff(8, 0xffffff, 4); break;
      case "open": audio.burst({ freq: 300, to: 900, dur: 0.14, level: 0.24, type: "bandpass" }); break;
      case "crack": audio.burst({ freq: 1900, to: 500, q: 2, dur: 0.12, level: 0.22, type: "bandpass" }); break;
      case "die":
        audio.burst({ freq: 1100, to: 140, dur: 0.4, level: 0.4 });
        audio.tone({ from: 330, to: 90, dur: 0.4, level: 0.14, type: "triangle" });
        for (let i = 0; i < 26; i++) this.dust.emit(p.x, p.y + 0.6, 0.6, (Math.random() - 0.5) * 9, Math.random() * 9, Math.random() * 2, { color: i % 3 ? 0xdfeaf5 : INK.yellow, size: 0.22, life: 0.6, gravity: 18, opacity: 0.9 });
        break;
      case "can": audio.tone({ from: 988, dur: 0.1, level: 0.12, type: "triangle" }); audio.tone({ from: 1319, dur: 0.28, level: 0.13, type: "triangle", delay: 0.07 }); break;
      case "lamp":
        audio.burst({ freq: 500, to: 2600, dur: 0.35, level: 0.16, type: "bandpass" });
        for (const [i, n] of [0, 7, 12].entries()) audio.tone({ from: 392 * 2 ** (n / 12), dur: 0.9, level: 0.09, type: "sine", delay: 0.05 + i * 0.08 });
        if (!this.level.chase) this.ctx.checkpoint(this.sim.snapshot());
        break;
      case "win":
        for (const [i, n] of [0, 4, 7, 12, 16].entries()) audio.tone({ from: 392 * 2 ** (n / 12), dur: 1.4, level: 0.11, type: "triangle", delay: i * 0.11 });
        break;
    }
  }

  frame(dt: number): void {
    const { sim, ctx, level } = this;
    this.t += dt;
    const alpha = this.clock.advance(dt, (h) => {
      this.prev.x = this.now.x;
      this.prev.y = this.now.y;
      sim.step(h, ctx.input);
      const p = sim.state.p;
      if (Math.hypot(p.x - this.now.x, p.y - this.now.y) > 2) {
        this.prev.x = p.x;
        this.prev.y = p.y;
      }
      this.now.x = p.x;
      this.now.y = p.y;
    });
    const s = sim.state, p = s.p, k = this.keeper;
    const x = lerp(this.prev.x, this.now.x, alpha), y = lerp(this.prev.y, this.now.y, alpha);
    k.root.position.set(x, y, 0.25);
    k.root.visible = s.dead <= 0 && s.phase !== "over";
    k.pose(dt, p, this.t);
    if (p.ground && Math.abs(p.vx) > 3) {
      this.stepDue -= dt * Math.abs(p.vx);
      if (this.stepDue < 0) {
        this.stepDue = 1.5;
        ctx.audio.burst({ freq: 900, to: 300, dur: 0.045, level: 0.09 });
      }
    }

    // World time runs on the simulation's clock, so what you see is what the rules see
    level.movers?.forEach((m, i) => this.movers[i].position.set(...moverAt(m, s.t - (1 - alpha) / LAMP_HZ), 0));
    this.boards.forEach((b, i) => {
      const v = s.boards[i], [, by] = sim.map.boards[i];
      b.position.y = v < 0 ? by - Math.max(0, 2.6 + v) ** 2 * 14 : by + (v > 0 ? Math.sin(this.t * 70 + i) * 0.035 : 0);
      b.rotation.z = v < 0 ? (2.6 + v) * (i % 2 ? 1.4 : -1.4) : 0;
      b.visible = v >= 0 || v < -1.9;
    });
    this.cans.forEach((c, i) => {
      c.visible = !sim.got[i];
      c.position.y = level.cans[i][1] + Math.sin(this.t * 2.4 + i) * 0.1;
      c.rotation.y = Math.sin(this.t * 1.3 + i) * 0.5;
    });
    this.weather(dt);
    this.shine(dt, x, y);
    this.follow(dt, x, y);

    if (this.tide) {
      this.tide.position.y = s.tide - 20;
      (this.tide.material as THREE.ShaderMaterial).uniforms.uT.value = this.t;
    }
    this.sky.update(this.t, this.camera);
    this.sea.update(this.t);
    const px = ctx.stage.renderer.domElement.height;
    this.dust.update(dt, px);
    this.sparks.update(dt, px);
    this.hud.update();
    this.surf.set(level.tide ? clamp01(0.5 - (p.y - s.tide) * 0.03) * 0.5 : 0.1, 420);

    if (s.phase === "over" && this.won === 0) {
      this.won = 100;
      this.finish();
    }
    if (s.phase === "won") {
      this.won += dt;
      if (this.won > 2.1 && this.won < 100) {
        this.won = 100;
        ctx.win({ time: sim.time, marks: sim.marks, lines: [["Oil cans", `${sim.got.filter(Boolean).length} of ${sim.got.length}`], ["Falls", String(sim.falls)]] });
      }
    }
  }

  /** The end of the climb that has no end */
  private finish(): void {
    const { sim, ctx } = this, m = sim.best, before = feat(ctx.save, "lamplighter/stair"), best = setFeat(ctx.save, "lamplighter/stair", m), oil = sim.got.filter(Boolean).length;
    ctx.done({
      kicker: "The Long Stair", title: best && before ? "Higher than ever" : "The sea wins", big: `${m} m`,
      note: best ? "Your best climb. There's a new stair tomorrow." : `Your best is ${before} m. There's a new stair tomorrow.`,
      lines: [["Lamps lit", String(sim.lit.filter(Boolean).length)], ["Oil cans", String(oil)], ["Time", `${Math.floor(sim.time / 60)}:${String(Math.floor(sim.time % 60)).padStart(2, "0")}`]],
      pay: [["Height", m], ["Oil", oil * 5], ...(best && before ? ([["New best", 50]] as [string, number][]) : [])].filter((p) => p[1]) as [string, number][],
      actions: [{ label: "Climb again", run: (s) => s.start("stair", { kicker: "Lamplighter", title: "The Long Stair", hint: this.level.hint }) }, { label: "All levels", run: (s) => s.hub() }],
    });
  }

  private weather(dt: number): void {
    const { level, sim } = this, t = sim.state.t, p = sim.state.p;
    let near = 0, hiss = 0;
    for (const w of level.wind ?? []) {
      if (!windOn(w, t)) continue;
      const [bx, by, bw, bh] = w.box;
      if (Math.random() < dt * bw * bh * 0.22) {
        const x = bx + Math.random() * bw, y = by + Math.random() * bh;
        this.dust.emit(x, y, Math.random() * 1.2, w.x * 2.4, w.up ? 11 : (Math.random() - 0.5) * 0.4, 0, { color: 0xe4eefb, size: 0.1, life: 0.55, opacity: 0.55 });
      }
      const dx = Math.max(bx - p.x, 0, p.x - bx - bw);
      near = Math.max(near, 1 - dx / 10);
    }
    for (const v of level.vents ?? []) {
      const on = ventAt(v, t), d = Math.abs(v.at[0] - p.x) + Math.abs(v.at[1] - p.y);
      if (on > 0 && Math.random() < dt * (on === 1 ? 70 : 16)) {
        const hot = on === 1;
        this.dust.emit(v.at[0] + 0.5 + (Math.random() - 0.5) * 0.3, v.at[1] + 0.25, 0.1, (Math.random() - 0.5) * 0.8, hot ? 11 : 1.8, 0, { color: 0xffffff, size: 0.35, grow: 1.5, life: hot ? (v.h - 0.4) / 11 : 0.35, opacity: hot ? 0.75 : 0.35 });
      }
      hiss = Math.max(hiss, on * clamp01(1 - d / 14));
    }
    this.wind.set(near * 0.4, 460 + Math.sin(this.t * 1.7) * 160);
    this.steam.set(hiss * 0.16);
  }

  private shine(dt: number, x: number, y: number): void {
    const { level, sim } = this;
    this.lamps.forEach((l, i) => {
      const on = sim.lit[i];
      if (on && l.power === 0 && this.t > 0.2) {
        const [lx, ly] = level.lamps[i];
        for (let n = 0; n < 24; n++) this.sparks.emit(lx, ly + 1.8, 0.2, (Math.random() - 0.5) * 7, (Math.random() - 0.2) * 7, Math.random() * 2, { color: 0xffb040, size: 0.16, life: 0.7, gravity: 7, opacity: 1 });
      }
      l.power = damp(l.power, on ? 1 : 0, 6, dt);
      l.glow.material.uniforms.uP.value = l.power * (0.85 + Math.sin(this.t * 9 + i * 3) * 0.05);
      l.glass.color.set(0x31435c).lerp(new THREE.Color(0xffe2a0), l.power);
    });
    const won = sim.state.phase === "won";
    this.goal.power = damp(this.goal.power, won ? 1 : 0, 3, dt);
    this.goal.glow.material.uniforms.uP.value = 0.1 + Math.sin(this.t * 2) * 0.03 + this.goal.power;
    this.goal.glass.color.set(0x4a6488).lerp(new THREE.Color(0xfff0c4), this.goal.power);
    (this.beam.material as THREE.ShaderMaterial).uniforms.uP.value = this.goal.power * 0.8;
    this.beam.rotation.z = Math.sin(this.won * 0.9) * 0.22;

    const near = level.lamps.map((l, i) => ({ l, i, d: Math.hypot(l[0] - x, l[1] - y) })).filter((n) => sim.lit[n.i]).sort((a, b) => a.d - b.d);
    this.lights.forEach((light, i) => {
      const n = near[i];
      light.intensity = n ? this.lamps[n.i].power * 46 * clamp01((26 - n.d) / 8) : 0;
      if (n) light.position.set(n.l[0], n.l[1] + 1.9, 1.3);
    });
    if (won) {
      this.lights[2].position.set(level.goal[0], level.goal[1] + 2, 2.5);
      this.lights[2].intensity = this.goal.power * 130;
    }
  }

  private follow(dt: number, x: number, y: number): void {
    const { camera, level, sim } = this, p = sim.state.p, [w, hgt] = level.size;
    if (p.ground || p.y < this.groundY || p.wall) this.groundY = p.y;
    // Rises only when you land somewhere higher (or climb well past it), so hopping doesn't rock the view
    const ty = Math.max(this.groundY, y - 3.2) + (p.vy < -12 ? -1.5 : 0);
    this.camX = damp(this.camX, x + p.face * 1.4 + p.vx * 0.22, 3.6, dt);
    this.camY = damp(this.camY, ty, p.vy < -8 ? 9 : 5, dt);
    this.zoom = damp(this.zoom, sim.state.phase === "won" ? 1.25 : 1, 2, dt);
    const tall = (camera.aspect < 1 ? Math.max(14, 13.5 / camera.aspect) : 13.5) * this.zoom, wide = tall * camera.aspect;
    const cx = wide > w ? w / 2 : clamp(this.camX, wide / 2 - 1, w - wide / 2 + 1), cy = clamp(this.camY + 1.9, tall / 2 - 1.5, hgt + 4);
    const dist = tall / 2 / Math.tan((camera.fov * Math.PI) / 360);
    camera.position.set(cx + (x - cx) * 0.12, cy + 1.4, dist + 1.2);
    camera.lookAt(cx, cy, 0);
  }

  dispose(): void {
    this.wind.stop();
    this.surf.stop();
    this.steam.stop();
    disposeScene(this.scene);
  }
}

const CAN = `<path d="M7 10h10v10H7zM8 10l3-4h2l3 4M17 12l5-5M7 13H4v4h3" stroke-width="2" stroke-linejoin="round"/>`;

class LampHud {
  private readonly sim: LampSim;
  private readonly time = new Clock();
  private readonly target = new Live("rally-target");
  private readonly cans: SVGSVGElement[];
  private readonly far = new Live("lamp-far");
  private readonly fuel = h("i", { class: "lamp-fuel" });
  private fuelWas = -1;

  constructor(root: HTMLElement, sim: LampSim) {
    this.sim = sim;
    this.cans = (sim.map.level.chase ? [] : sim.got).map(() => svg("0 0 24 24", CAN, "can"));
    root.append(h("div", { class: "hud-tl" }, this.time.el, this.target.el), h("div", { class: "hud-tr lamp-cans", "aria-label": sim.map.level.chase ? "Height" : "Oil cans" }, sim.map.level.chase ? this.far.el : this.cans), this.fuel);
  }

  update(): void {
    const { sim } = this, q = sim.map.level.quick;
    this.time.set(sim.time);
    const { p } = sim.state, f = p.open || p.float < FLOAT_T - 0.01 ? Math.max(0, Math.round((p.float / FLOAT_T) * 50)) : 50;
    if (f !== this.fuelWas) {
      this.fuel.style.setProperty("--f", String(f / 50));
      this.fuel.classList.toggle("on", f < 50);
      this.fuelWas = f;
    }
    if (sim.map.level.chase) {
      this.far.set(`${sim.best} m`);
      const gap = p.y - sim.state.tide;
      this.target.set(gap < 5 ? "The sea is at your heels" : `sea ${Math.round(gap)} m below`);
      return;
    }
    this.target.set(sim.time <= q ? `beat ${q}s` : sim.falls ? `${sim.falls} ${sim.falls === 1 ? "fall" : "falls"}` : `over ${q}s`);
    this.cans.forEach((c, i) => c.classList.toggle("got", sim.got[i]));
  }
}

export default { create: (ctx, level, resume) => new LampSession(ctx, level, resume) } satisfies GameModule;
