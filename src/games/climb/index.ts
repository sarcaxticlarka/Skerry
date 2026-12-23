import * as THREE from "three";
import { Clock, h, Live, svg } from "../../app/dom.ts";
import { FixedStep } from "../../engine/loop.ts";
import { GroundShade, Kit, Parcels, scatter, skyCube } from "../../engine/kit.ts";
import { clamp, clamp01, damp, lerp, rng, wrapAngle } from "../../engine/math.ts";
import { aimSun, disposeScene } from "../../engine/stage.ts";
import { Particles, Rainfall, Sea, Sky, Snowfall } from "../../engine/world.ts";
import { feat, pick, PICKS, setFeat, today } from "../feats.ts";
import { cottage, INK, lighthouse, sheep } from "../models.ts";
import { buildTerrain, type Terrain } from "../rally/terrain.ts";
import { trafficGeometry, treeGeometry } from "../roam/models.ts";
import type { GameContext, GameModule, GameSession } from "../types.ts";
import { BIKE_HZ, type Bike, type TrickName } from "./bike.ts";
import { TRAILS } from "./levels.ts";
import { broom, climbLeg, firstClimb, isClimb, type ClimbRun } from "./long.ts";
import { bottleGeometry, cairnGeometry, Cyclist } from "./models.ts";
import { cloudsBelow, hangingTown, kickers, wornLine } from "./town.ts";
import { ClimbSim, GHOST_EVERY } from "./sim.ts";
import type { Trail } from "./trail.ts";

const TRICK: Record<TrickName, string> = { flip: "Backflip", spin: "Full spin", fly: "Superman" };
const JERSEYS = [0x23579b, 0x3d7a4d, 0x8c3f7a, 0xe8622c];
const UP = new THREE.Vector3(0, 1, 0);
/** Where the choice of view is kept */
const VIEW = "freewheel/view";
/** x, y, z, yaw, pitch, lean, crank, roll */
const PER = 8;
const read = (b: Bike, into: Float64Array, at: number): void => void into.set([b.x, b.y, b.z, b.yaw, b.pitch, b.lean, b.crank, b.roll], at);

class ClimbSession implements GameSession {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(62, 1, 0.12, 1900);
  private readonly ctx: GameContext;
  private readonly sim: ClimbSim;
  private readonly clock = new FixedStep(BIKE_HZ);
  private readonly run: ClimbRun | null;
  private readonly riders: Cyclist[];
  private readonly ghost = new Cyclist(INK.white, INK.white, true);
  private readonly ghostPath: number[] | null;
  private readonly wagon = new THREE.Group();
  private readonly terrain: Terrain;
  private readonly grass: Parcels[] = [];
  private readonly bottles: THREE.InstancedMesh;
  private readonly sky: Sky;
  private readonly sea: Sea;
  private readonly sun: THREE.DirectionalLight;
  private readonly dust = new Particles(160);
  private readonly rain: Rainfall | null = null;
  private readonly snow: Snowfall | null = null;
  private readonly hud: ClimbHud;
  private readonly shade: GroundShade;
  private readonly was: Float64Array;
  private readonly now: Float64Array;
  private readonly look = new THREE.Vector3();
  private readonly tmp = new THREE.Object3D();
  /** Through the rider's eyes, or from behind */
  private eyes: boolean;
  /** Seen from behind while a trick is on, whatever the view: from the saddle there would be nothing to see */
  private watching = 0;
  /** What is left of the last change of view, and where the camera was from the rider before it */
  private blend = 0;
  private readonly from = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly eye = new THREE.Vector3();
  private readonly over = new THREE.Vector3();
  private camYaw: number;
  private camY: number;
  private tip = 0;
  private shake = 0;
  private t = 0;
  private dustDue = 0;
  private tick = 0;
  private endFor = 0;
  private beeps = 3;
  private readonly wind;
  private readonly tyres;
  private readonly chain;

  constructor(ctx: GameContext, level: number, resume: Record<string, unknown> | null) {
    this.ctx = ctx;
    const run = (this.run = isClimb(ctx.custom) ? ctx.custom : ctx.custom === "climb" ? firstClimb(today()) : null), stage = run ? climbLeg(run.day, run.leg) : TRAILS[level], l = stage.look, { detail } = ctx.stage.spec;
    const sim = (this.sim = new ClimbSim(stage, run, resume)), { trail } = sim, { scene } = this;
    sim.bike.help = ctx.settings.steerHelp;
    scene.fog = new THREE.Fog(l.fog, l.fogNear, l.fogFar);
    this.sky = new Sky(l.sky, 1200);
    this.sea = new Sea(l.sea, 3000);
    this.sea.mesh.position.set(trail.gx + trail.nx, 0, trail.gz + trail.nz);
    this.terrain = buildTerrain(trail, { path: true, snowline: stage.snowline, bare: !!stage.line });
    this.sun = ctx.stage.sun(l.sun, l.sunPower, l.sky.sun[1] < 0.3 ? [l.sky.sun[0], 0.42, l.sky.sun[2]] : l.sky.sun, 30);
    scene.add(this.sky.mesh, this.sea.mesh, this.terrain.root, this.sun, this.sun.target, new THREE.HemisphereLight(l.ambientSky, l.ambientGround, l.ambient), this.dust.points);
    this.dress(trail, detail);
    if (stage.line) scene.add(wornLine(trail, stage.line), cloudsBelow(trail));
    if (trail.jumps.length) scene.add(kickers(trail));
    if (stage.town) scene.add(hangingTown(trail, detail, l.sky.sun[1] < 0.3));
    this.bottles = scatter(bottleGeometry(), trail.bottles.map((b) => ({ ...trail.beside(b.s, b.off), s: 1 })));
    this.bottles.frustumCulled = false;
    scene.add(this.bottles);

    this.riders = sim.bikes.map((_, i) => new Cyclist(i ? INK.white : INK.red, i ? JERSEYS[(i - 1) % JERSEYS.length] : INK.yellow));
    const shine = skyCube(ctx.stage.renderer, this.sky, l.grass);
    scene.userData.free = [shine];
    for (const r of this.riders) {
      (r.paint as THREE.MeshPhongMaterial).envMap = shine.texture;
      scene.add(r.root);
    }
    if (stage.night) {
      const lamp = new THREE.SpotLight(0xffe7b8, 260, 60, 0.5, 0.6, 1.5);
      lamp.position.set(0, 1.05, 0.7);
      lamp.target.position.set(0, -0.6, 12);
      this.riders[0].root.add(lamp, lamp.target);
    }
    this.shade = new GroundShade(this.riders.length, 0.9, 2.2);
    scene.add(this.shade.mesh);
    this.ghostPath = run || stage.riders ? null : ctx.loadGhost();
    if (this.ghostPath) scene.add(this.ghost.root);
    if (run) {
      const van = new THREE.Mesh(trafficGeometry(1), new THREE.MeshLambertMaterial({ vertexColors: true, color: INK.yellow })), broomstick = new Kit().tube(0.04, 0.04, 2.4, 8, INK.wood, { at: [0.6, 2.6, -1.4] }).tube(0.28, 0.1, 0.6, 10, INK.lamp, { at: [0.6, 4, -1.4], rot: [Math.PI, 0, 0] }).mesh();
      van.castShadow = true;
      this.wagon.add(van, broomstick);
      scene.add(this.wagon);
    }
    if (stage.weather === "rain") scene.add((this.rain = new Rainfall(detail)).mesh);
    if (stage.weather === "snow") scene.add((this.snow = new Snowfall(detail)).mesh);
    this.hud = new ClimbHud(ctx.hud, sim, this.ghostPath !== null, ctx.touch);
    this.now = new Float64Array(sim.bikes.length * PER);
    sim.bikes.forEach((b, i) => read(b, this.now, i * PER));
    this.was = this.now.slice();
    this.eyes = ctx.save.page<Record<string, string>>(PICKS)[VIEW] !== "behind";
    this.riders[0].through(this.eyes, INK.yellow);
    this.camYaw = sim.bike.yaw;
    this.camY = sim.bike.y;
    this.wind = ctx.audio.noiseVoice("lowpass", 400);
    this.tyres = ctx.audio.noiseVoice("bandpass", 1500, 0.6);
    this.chain = ctx.audio.noiseVoice("bandpass", 3200, 5);
  }

  /** Trees, rocks, trunks, cairns, houses at the bottom: everything that isn't the ground */
  private dress(trail: Trail, detail: number): void {
    const { scene } = this, l = trail.level, r = rng(l.seed + 99), half = l.width / 2, snowy = (y: number) => l.weather === "snow" || y > (l.snowline ?? 1e6);
    const stone = new Kit().ball(1, l.look.rock, { scale: [1, 0.85, 1.1] }).geometry(12), lie = (k: { x: number; y: number; z: number; r: number; yaw: number }) => ({ x: k.x, y: k.y + k.r * 0.2, z: k.z, yaw: k.yaw, s: k.r });
    scene.add(scatter(stone, trail.rocks.map(lie)));
    // The ones to steer round are paler, so they are seen in time
    if (trail.stones.length) scene.add(scatter(new Kit().ball(1, 0xd8d3c4, { scale: [1, 0.85, 1.1] }).geometry(12), trail.stones.map(lie)));

    if (trail.logs.length) {
      const k = new Kit().tube(0.2, 0.17, l.width + 1.5, 12, 0x7a5638, { rot: [0, 0, Math.PI / 2] });
      for (const s of [-1, 1]) k.tube(0.172 + (s < 0 ? 0.03 : 0), 0.172 + (s < 0 ? 0.03 : 0), 0.04, 12, 0xd9b98a, { at: [s * (l.width / 2 + 0.76), 0, 0], rot: [0, 0, Math.PI / 2] });
      for (const [x, a] of [[-1.1, 0.5], [0.9, -0.7], [1.9, 0.9]]) k.tube(0.04, 0.02, 0.5, 6, 0x6b4c34, { at: [x, 0.05, 0.28 * Math.sign(a)], rot: [a * 1.6, 0, 0.2] });
      // A white band where it crosses, painted by whoever walks the path
      k.tube(0.205, 0.2, 0.5, 12, INK.white, { rot: [0, 0, Math.PI / 2] });
      scene.add(scatter(k.geometry(), trail.logs.map((s) => {
        const p = trail.at(s);
        return { x: p.x, y: p.y + 0.13, z: p.z, yaw: p.yaw, s: 1 };
      })));
    }
    if (trail.cairns.length) scene.add(scatter(cairnGeometry(), trail.cairns.map((s) => ({ ...trail.beside(s, half + 0.9), s: 1 }))));

    // Boards on the outside of the bends worth braking for
    for (const dir of [-1, 1] as const) {
      const boards = trail.bends.filter((b) => b.dir === dir && b.radius < 32).flatMap((b) => Array.from({ length: Math.max(2, Math.round((b.end - b.at) / 11)) }, (_, i) => {
        const p = trail.beside(lerp(b.at + 3, b.end - 3, i / (Math.max(2, Math.round((b.end - b.at) / 11)) - 1)), -dir * (half + 1.5));
        return { ...p, yaw: p.yaw + Math.PI + dir * 0.5, s: 0.75 };
      }));
      if (!boards.length) continue;
      const k = new Kit().box(1.3, 0.72, 0.07, INK.yellow, { at: [0, 1.1, 0] });
      for (const x of [-1, 1]) k.box(0.08, 1.4, 0.08, INK.black, { at: [x * 0.45, 0.35, -0.08] });
      k.slab([[-0.18 * dir, 0], [0.14 * dir, 0.28], [0.36 * dir, 0.28], [0.04 * dir, 0], [0.36 * dir, -0.28], [0.14 * dir, -0.28]], 0.04, INK.black, { at: [-0.08 * dir, 1.1, 0.05] });
      scene.add(scatter(k.geometry(), boards));
    }

    for (const [s, color] of [[trail.start + 3, INK.blue], [trail.finish, INK.red]] as const) {
      const p = trail.at(s), w = half + 0.8, k = new Kit();
      for (const x of [-1, 1]) k.box(0.22, 4.4, 0.22, INK.white, { at: [x * w, 1.8, 0] }).box(0.25, 0.7, 0.25, color, { at: [x * w, 2.6, 0] });
      k.box(w * 2 + 0.6, 0.85, 0.16, color, { at: [0, 3.9, 0] });
      for (let i = -4; i <= 4; i++) for (const y of [0, 1]) if ((i + y) & 1) k.box(w / 5.2, 0.26, 0.2, INK.white, { at: [(i * w) / 5.2, 3.77 + y * 0.26, 0] });
      const m = k.mesh();
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.yaw;
      scene.add(m);
    }

    const tuft = new Kit();
    for (let i = 0; i < 5; i++) {
      const a = i * 1.256;
      tuft.tube(0.07, 0, 0.5 + (i % 2) * 0.2, 3, i % 2 ? l.look.grass : l.look.grassDry, { at: [Math.cos(a) * 0.12, 0.22, Math.sin(a) * 0.12], rot: [Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45] });
    }
    const grass = [], pines = [], gorse = [], flock = [], steep = (x: number, z: number) => Math.hypot(trail.heightAt(x + 1.5, z) - trail.heightAt(x - 1.5, z), trail.heightAt(x, z + 1.5) - trail.heightAt(x, z - 1.5)) / 3;
    const spot = (out: number, away: number) => {
      const s = r() * (trail.finish + 40), p = trail.beside(s, (r() < 0.5 ? -1 : 1) * (half + away + r() ** 1.6 * out));
      return p.y > 1.6 && trail.distAt(p.x, p.z) > half + away * 0.85 ? { ...p, yaw: r() * 6, s: 1 } : null;
    };
    for (let i = 0; i < 6500 * detail; i++) {
      const p = spot(26, 0.7);
      if (p && steep(p.x, p.z) < 0.9 && !(snowy(p.y) && l.weather !== "snow")) grass.push({ ...p, s: 0.45 + r() * 0.8 });
    }
    for (let i = 0; i < 1500 * l.trees * Math.max(0.5, detail); i++) {
      const p = spot(60, 3.2);
      if (!p || steep(p.x, p.z) > 0.85) continue;
      if (r() < 0.24) gorse.push({ ...p, s: 0.7 + r() * 0.8 });
      else if (!snowy(p.y - 6)) pines.push({ ...p, y: p.y - 0.15, s: 0.75 + r() * 0.75 });
    }
    for (let i = 0; i < (l.line ? 130 : 40); i++) {
      const p = spot(l.line ? 12 : 24, l.line ? 2.4 : 5);
      if (p && !snowy(p.y) && l.edge > 10 && l.crags < 12 && steep(p.x, p.z) < (l.line ? 0.6 : 0.4)) flock.push({ ...p, s: 0.85 + r() * 0.3 });
    }
    this.grass.push(new Parcels(tuft.geometry(), grass), new Parcels(treeGeometry("gorse"), gorse, 70));
    const trees = new Parcels(treeGeometry("pine"), pines, 90, undefined, true);
    scene.add(trees.root, ...this.grass.map((g) => g.root));
    if (flock.length) scene.add(scatter(sheep(), flock));

    // Whichever end is lower has the village, and the lighthouse stands off the other
    const lowEnd = trail.y[0] < trail.y[trail.n - 1], homes = new Kit();
    let n = 0;
    for (let i = 0; i < 26 && n < 6; i++) {
      const s = lowEnd ? r() * 90 : trail.finish - r() * 90, p = trail.beside(s, (r() < 0.5 ? -1 : 1) * (half + 8 + r() * 16));
      if (trail.distAt(p.x, p.z) < half + 6 || p.y < 2 || steep(p.x, p.z) > 0.35) continue;
      cottage(homes, [p.x, p.y - 0.2, p.z], p.yaw + (r() - 0.5), 1, r() < 0.6 ? INK.white : 0xd9b98a, r() < 0.5 ? 0x5b6468 : INK.red);
      n++;
    }
    if (n) scene.add(homes.mesh());
    const top = trail.at(lowEnd ? trail.finish + 30 : 0), lh = lighthouse(new Kit(), [0, 0, 0], 0.9).mesh();
    lh.position.set(top.x + Math.cos(top.yaw) * 9, 0, top.z - Math.sin(top.yaw) * 9);
    lh.position.y = trail.heightAt(lh.position.x, lh.position.z) - 0.6;
    scene.add(lh);
  }

  frame(dt: number): void {
    const { sim, ctx } = this, { bike, trail } = sim;
    this.t += dt;
    if (ctx.input.take("camera")) {
      this.eyes = !this.eyes;
      pick(ctx.save, VIEW, this.eyes ? "eyes" : "behind");
      this.riders[0].through(this.eyes, INK.yellow);
    }
    const alpha = this.clock.advance(dt, (step) => {
      this.was.set(this.now);
      sim.step(step, ctx.input);
      sim.bikes.forEach((b, i) => {
        const at = i * PER, x = this.now[at], z = this.now[at + 2];
        read(b, this.now, at);
        // Put back on the trail after a fall: cut there, don't slide
        if (Math.hypot(b.x - x, b.z - z) > 1.2) {
          read(b, this.was, at);
          if (!i) {
            this.camYaw = b.yaw;
            this.camY = b.y;
          }
        }
      });
    });
    sim.bikes.forEach((b, i) => this.show(i, b, alpha, dt));
    this.shade.mesh.instanceMatrix.needsUpdate = true;
    this.moveGhost(dt);
    this.moveWagon();
    this.happenings();
    this.dustDue -= dt;
    if (this.dustDue <= 0) {
      this.dustDue = 0.03;
      for (const b of sim.bikes) this.spray(b);
    }
    this.moveCamera(dt);
    this.sounds(dt);
    const p = this.riders[0].root.position;
    this.sky.update(this.t, this.camera);
    this.sea.update(this.t);
    this.terrain.time.value = this.t;
    for (const g of this.grass) g.near(this.camera.position, 120);
    aimSun(this.sun, p.x, p.y, p.z);
    const px = ctx.stage.renderer.domElement.height, v = { vx: Math.sin(bike.yaw) * bike.v, vy: bike.vy, vz: Math.cos(bike.yaw) * bike.v };
    this.dust.update(dt, px);
    this.rain?.update(this.t, 1, this.camera, v);
    this.snow?.update(this.t, this.camera, px);
    trail.bottles.forEach((b, i) => {
      const q = trail.beside(b.s, b.off);
      this.tmp.position.set(q.x, q.y + 0.42 + Math.sin(this.t * 2.6 + i) * 0.08, q.z);
      this.tmp.rotation.set(0.25, this.t * 1.7, 0);
      this.tmp.scale.setScalar(sim.drunk.has(i) ? 0 : 1.35);
      this.tmp.updateMatrix();
      this.bottles.setMatrixAt(i, this.tmp.matrix);
    });
    this.bottles.instanceMatrix.needsUpdate = true;
    this.hud.update(dt);

    const beep = Math.ceil(sim.countdown);
    if (sim.phase === "countdown" && beep !== this.beeps && beep > 0) {
      this.beeps = beep;
      ctx.audio.tone({ from: 440, dur: 0.16, level: 0.16, type: "triangle" });
    } else if (sim.phase === "riding" && this.beeps !== 0) {
      this.beeps = 0;
      ctx.audio.tone({ from: 880, dur: 0.5, level: 0.2, type: "triangle" });
    }
    if (sim.phase === "finished" || sim.phase === "timeout") {
      if (this.endFor === 0 && sim.phase === "finished") for (const [i, n] of [0, 4, 7, 12].entries()) ctx.audio.tone({ from: 523 * 2 ** (n / 12), dur: 0.5, level: 0.14, type: "triangle", delay: i * 0.09 });
      this.endFor += dt;
      if (this.endFor > 1.6 && this.endFor < 100) {
        this.endFor = 100;
        this.finish();
      }
    }
  }

  private show(i: number, b: Bike, k: number, dt: number): void {
    const r = this.riders[i], at = i * PER, v = (n: number) => lerp(this.was[at + n], this.now[at + n], k), y = v(1), fallen = b.down > 0 ? Math.min(1, (1.35 - b.down) * 4) : 0;
    r.root.position.set(v(0), y, v(2));
    r.root.rotation.set(-v(4), this.was[at + 3] + wrapAngle(this.now[at + 3] - this.was[at + 3]) * k, 0, "YXZ");
    // Leaning to the left is turning about the way ahead, backwards; a fall is the same and doesn't stop
    r.tilt.rotation.z = -v(5) - fallen * 1.25;
    r.pose(b, v(6), v(7), dt);
    r.root.updateMatrixWorld();
    const ground = this.sim.trail.heightAt(r.root.position.x, r.root.position.z);
    this.tmp.position.set(r.root.position.x, ground, r.root.position.z);
    this.tmp.rotation.set(-b.pitch, r.root.rotation.y, 0, "YXZ");
    this.tmp.scale.setScalar(1);
    this.tmp.updateMatrixWorld();
    this.shade.place(i, this.tmp, clamp01(1 - (y - ground) * 0.5));
    this.tmp.rotation.order = "XYZ";
  }

  private happenings(): void {
    const { sim, ctx } = this, { audio } = ctx, { bike } = sim;
    for (const e of bike.events.splice(0)) {
      if (e.t === "hop") audio.burst({ freq: 900, to: 300, dur: 0.12, level: 0.14 });
      else if (e.t === "land" && e.hard > 1.5) {
        this.shake = Math.min(1, this.shake + e.hard * 0.05);
        audio.burst({ freq: 320, to: 70, dur: 0.18, level: Math.min(0.45, e.hard * 0.06) });
      } else if (e.t === "knock" || e.t === "clip") {
        this.shake = Math.min(1, this.shake + 0.4);
        audio.burst({ freq: 700, to: 100, dur: 0.2, level: 0.35 });
      } else if (e.t === "off") {
        this.shake = 1;
        audio.burst({ freq: 800, to: 60, dur: 0.45, level: 0.6 });
        audio.tone({ from: 240, to: 90, dur: 0.4, level: 0.1, type: "triangle" });
        this.hud.say({ trunk: "Into the trunk", stone: "Into a stone", fall: "Landed badly", cliff: "Off the edge", trick: "Not finished in time" }[e.why], e.why === "trunk" ? "Hop just before it" : e.why === "trick" ? "Start it sooner" : "", "drop");
      } else if (e.t === "trick") {
        this.hud.say(e.names.map((n) => TRICK[n]).join(" + "), `+${e.points}`, "bank");
        ctx.count("trick", e.names.length);
        ctx.count("trick/flip", e.names.filter((n) => n === "flip").length);
        if (e.names.length > 1) ctx.count("trick/combo");
        for (const [i, n] of [0, 4, 7, 12].slice(0, 1 + e.names.length).entries()) audio.tone({ from: 587 * 2 ** (n / 12), dur: 0.3, level: 0.13, type: "triangle", delay: i * 0.07 });
      } else if (e.t === "spent") this.hud.say("Legs gone", "Ease off until they come back", "drop");
    }
    for (const o of sim.others) o.bike.events.length = 0;
    for (const e of sim.events.splice(0)) {
      if (e.t === "drink") {
        this.hud.say("A drink", "Legs half back", "bank");
        for (const [i, n] of [7, 12].entries()) audio.tone({ from: 523 * 2 ** (n / 12), dur: 0.3, level: 0.13, type: "triangle", delay: i * 0.08 });
      } else {
        const keep = !this.run && !sim.trail.level.riders;
        if (keep) ctx.checkpoint(sim.snapshot());
        this.hud.say(`Cairn ${e.n}`, keep ? "Saved: you can stop here and come back" : "", "");
        audio.tone({ from: 660, dur: 0.35, level: 0.12, type: "triangle" });
      }
    }
  }

  private moveGhost(dt: number): void {
    const g = this.ghostPath, { sim } = this, root = this.ghost.root;
    if (!g) return;
    const f = sim.time / GHOST_EVERY, i = Math.floor(f) * 4, t = f % 1;
    root.visible = sim.phase === "riding" && sim.time > 0.4 && i + 7 < g.length;
    if (!root.visible) return;
    root.position.set(lerp(g[i], g[i + 4], t), lerp(g[i + 1], g[i + 5], t), lerp(g[i + 2], g[i + 6], t));
    root.rotation.y = g[i + 3] + wrapAngle(g[i + 7] - g[i + 3]) * t;
    root.visible = root.position.distanceTo(this.riders[0].root.position) > 2.4;
    this.ghost.pose(sim.bike, this.t * 8, this.t * 20, dt);
  }

  private moveWagon(): void {
    if (!this.run) return;
    const { trail, wagon } = this.sim, p = trail.at(Math.max(0, wagon)), q = trail.at(Math.max(0, wagon) + 2.5);
    this.wagon.visible = wagon > 0;
    this.wagon.position.set(p.x, p.y, p.z);
    this.wagon.rotation.set(-Math.atan2(q.y - p.y, 2.5), p.yaw, 0, "YXZ");
  }

  private spray(b: Bike): void {
    const { trail } = this.sim, mine = b === this.sim.bike;
    if (b.airborne || b.v < 4 || b.down > 0) return;
    // Your own is behind you; what is seen from the saddle is everybody else's
    if (mine && this.eyes && !b.wide && !b.braking) return;
    const off = trail.distAt(b.x, b.z) > trail.level.width / 2 + 0.3, name = off ? "grass" : trail.surfaceNameAt(b.s), wet = trail.level.weather === "rain";
    if (name === "tarmac" && !wet) return;
    if (Math.random() > clamp01(b.v / 16) * 0.5 + b.braking * 0.6 + (b.wide ? 0.4 : 0)) return;
    const x = b.x - Math.sin(b.yaw) * 0.6, z = b.z - Math.cos(b.yaw) * 0.6;
    this.dust.emit(x, trail.heightAt(x, z) + 0.08, z, (Math.random() - 0.5) * 1.5, 0.5 + Math.random(), (Math.random() - 0.5) * 1.5, { color: wet ? 0xa9bccb : { tarmac: 0xd8d8d4, gravel: 0xd8c096, sand: 0xe8d3a0, snow: 0xffffff, grass: 0x9a8a5a }[name], size: mine ? 0.16 : 0.3, grow: mine ? 1.1 : 1.9, life: mine ? 0.7 : 1.3, opacity: mine ? 0.42 : 0.36, gravity: wet ? 5 : 0.4 });
  }

  /** Through the rider's eyes. The head rides out the bumps that the bars don't, and leans with less than the bicycle */
  private seeOut(dt: number): void {
    const { bike: b, trail } = this.sim, { camera, eye, over } = this, r = this.riders[0], fast = clamp01(b.v / 20), at = r.root.rotation.y;
    const into = wrapAngle(trail.at(b.s + 5 + b.v * 0.55).yaw - trail.at(b.s).yaw) * 0.38 * clamp01(b.v / 5);
    this.camYaw += wrapAngle(at + into - this.camYaw) * (1 - Math.exp(-8 * dt));
    this.camY = damp(this.camY, r.root.position.y, b.airborne ? 26 : 17, dt);
    this.tip = damp(this.tip, clamp((trail.at(b.s + 11).y - trail.at(b.s).y) / 11, -0.4, 0.3), 3.2, dt);
    this.shake = damp(this.shake, 0, 6, dt);
    r.tilt.updateWorldMatrix(true, false);
    r.tilt.localToWorld(eye.set(0, 1.47 + (b.sprinting ? 0.05 : 0) - b.braking * 0.03, -0.27 - b.braking * 0.05));
    over.set(0, 1, 0).transformDirection(r.tilt.matrixWorld);
    const s = this.ctx.settings.shake ? this.shake * 0.07 + (b.airborne ? 0 : fast * fast * 0.006) : 0;
    camera.position.set(eye.x + Math.sin(this.t * 71) * s, eye.y + this.camY - r.root.position.y + Math.sin(this.t * 83) * s, eye.z);
    const pitch = Math.atan(this.tip) * 0.85 - 0.17;
    this.look.set(Math.sin(this.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.camYaw) * Math.cos(pitch)).add(camera.position);
    camera.up.copy(UP).lerp(over, b.down > 0 ? 0.9 : 0.55).normalize();
    camera.lookAt(this.look);
    camera.fov = damp(camera.fov, lerp(70, 90, fast) + (camera.aspect < 1 ? 8 : 0), 4, dt);
    camera.updateProjectionMatrix();
  }

  private moveCamera(dt: number): void {
    const { camera } = this, me = this.riders[0].root.position, before = this.watching > 0, tricky = this.sim.bike.trick !== null;
    this.watching = tricky ? 0.3 : Math.max(0, this.watching - dt);
    const away = this.watching > 0;
    if (this.eyes && away !== before) {
      this.riders[0].through(!away, INK.yellow);
      this.from.copy(camera.position).sub(this.stood);
      this.turn.copy(camera.quaternion);
      this.blend = 1;
    }
    if (this.eyes && !away) this.seeOut(dt);
    else this.follow(dt);
    if (this.blend > 0) {
      this.blend = Math.max(0, this.blend - dt / 0.22);
      const k = this.blend * this.blend * (3 - 2 * this.blend);
      camera.position.lerp(this.eye.copy(me).add(this.from), k);
      camera.quaternion.slerp(this.turn, k);
    }
    this.stood.copy(me);
  }
  private readonly stood = new THREE.Vector3();

  private follow(dt: number): void {
    const { bike: b, trail } = this.sim, { camera } = this, p = this.riders[0].root.position, fast = clamp01(b.v / 18);
    // Looks a little into the bend, and up or down the hill, so what is coming is always on the screen
    const into = wrapAngle(trail.at(b.s + 6 + b.v * 0.7).yaw - trail.at(b.s).yaw) * 0.3 * clamp01(b.v / 5);
    this.camYaw += wrapAngle(this.riders[0].root.rotation.y + into - this.camYaw) * (1 - Math.exp(-4.6 * dt));
    this.camY = damp(this.camY, p.y, b.airborne ? 5 : 12, dt);
    const ahead = trail.at(b.s + 9).y - trail.at(b.s).y;
    this.tip = damp(this.tip, ahead / 9, 2.6, dt);
    const back = lerp(4.1, 5.2, fast), x = p.x - Math.sin(this.camYaw) * back, z = p.z - Math.cos(this.camYaw) * back;
    const y = Math.max(this.camY + 2.05 - this.tip * back * 0.62, trail.heightAt(x, z) + 1.05);
    this.shake = damp(this.shake, 0, 6, dt);
    const s = this.ctx.settings.shake ? this.shake * 0.14 + fast * fast * 0.008 : 0;
    camera.position.set(x + Math.sin(this.t * 71) * s, y + Math.sin(this.t * 83) * s, z + Math.cos(this.t * 67) * s);
    this.look.set(p.x + Math.sin(this.camYaw) * 4.5, this.camY + 1.05 + this.tip * 4, p.z + Math.cos(this.camYaw) * 4.5);
    camera.up.copy(UP);
    camera.lookAt(this.look);
    camera.rotateZ(b.lean * 0.12);
    camera.fov = damp(camera.fov, lerp(58, 78, fast) + (camera.aspect < 1 ? 12 : 0), 4, dt);
    camera.updateProjectionMatrix();
  }

  private sounds(dt: number): void {
    const { bike: b, trail } = this.sim, roll = clamp01(b.v / 18), soft = trail.surfaceNameAt(b.s) !== "tarmac";
    this.wind.set(roll * roll * 0.34, 300 + roll * 1000);
    this.tyres.set(b.airborne ? 0 : roll * (soft ? 0.2 : 0.06) + (b.braking > 0.1 ? 0.07 * roll : 0) + (b.wide ? 0.1 : 0), 900 + roll * 1300);
    this.chain.set(b.pedalling && b.down <= 0 ? 0.012 + (b.sprinting ? 0.02 : 0) : 0, 2600 + Math.sin(b.crank * 2) * 500);
    // The sound the game is named after
    if (b.pedalling || b.v < 0.8 || b.down > 0) return;
    this.tick += dt * Math.min(26, 5 + b.v * 1.7);
    if (this.tick < 1) return;
    this.tick %= 1;
    this.ctx.audio.burst({ freq: 5200, q: 6, type: "bandpass", dur: 0.018, level: 0.09 });
  }

  /** One stretch of the long climb is behind you: on to the next, or into the broom wagon */
  private onward(run: ClimbRun): void {
    const { sim, ctx } = this, { trail } = sim, up = run.up + sim.up, time = run.time + sim.time;
    if (sim.phase === "finished") {
      const pace = broom(run.leg, 0.06), next: ClimbRun = { ...run, leg: run.leg + 1, up, time, legs: sim.bike.legs, gap: Math.min(26, 6 + (trail.finish - Math.max(trail.start - 90, sim.wagon)) / pace) }, to = climbLeg(next.day, next.leg);
      return ctx.go(next, { kicker: `The Long Climb, ${Math.round(up)} m up so far`, title: to.name, hint: to.hint });
    }
    const id = "freewheel/climb", metres = Math.round(up), before = feat(ctx.save, id), best = setFeat(ctx.save, id, metres);
    ctx.done({
      kicker: "The Long Climb", title: best && before ? "Higher than ever" : "Swept up", big: `${metres} m`,
      note: best ? "Your highest yet. There's a new mountain tomorrow." : `Your best is ${before} m. There's a new mountain tomorrow.`,
      lines: [["Stretches ridden", String(run.leg - 1)], ["Time in the saddle", `${Math.floor(time / 60)} min ${Math.round(time % 60)} s`], ["Came off", `${sim.bike.offs} on the last stretch`]],
      pay: ([["Height", Math.round(metres / 3)], ["New best", best && before ? 50 : 0]] as [string, number][]).filter((p) => p[1]),
      actions: [{ label: "Ride again", run: (s) => s.start("climb", { kicker: "Freewheel", title: "The Long Climb", hint: "Stay ahead of the broom wagon." }) }, { label: "All trails", run: (s) => s.hub() }],
    });
  }

  private finish(): void {
    const { sim, ctx } = this, l = sim.trail.level;
    if (this.run) return this.onward(this.run);
    if (sim.phase === "timeout") return ctx.lose("Too slow", `They stop waiting after ${l.limit} seconds. You were ${Math.round(sim.progress * 100)}% of the way.`);
    ctx.saveGhost(sim.ghost);
    const of = sim.bikes.length, first = of > 1 && sim.rank === 1;
    ctx.win({
      time: sim.time, marks: sim.marks,
      lines: [...(of > 1 ? ([["Place", `${sim.rank} of ${of}`]] as [string, string][]) : []), ["Average speed", `${Math.round(((sim.trail.finish - sim.trail.start) / sim.time) * 3.6)} km/h`], ["Climbed", `${Math.round(sim.up)} m`], ["Tricks", sim.show ? `${sim.show}, best ${sim.best}` : "none"], ["Came off", sim.bike.offs === 1 ? "once" : sim.bike.offs ? `${sim.bike.offs} times` : "never"]],
      pay: ([["First home", first ? 60 : 0], ["Tricks", Math.min(120, Math.round(sim.show / 12))]] as [string, number][]).filter((p) => p[1]),
    });
  }

  dispose(): void {
    this.wind.stop();
    this.tyres.stop();
    this.chain.stop();
    disposeScene(this.scene);
  }
}

const ICONS = {
  bend: `<path d="M34 92V58c0-17 9-26 24-26h8V14l28 26-28 26V50h-8c-4 0-6 2-6 8v34z"/>`,
  jump: `<path d="M8 84l34-34 14 0 0 34zM62 40l12-26 14 24-9 1c1 16 6 26 14 33-17-3-27-14-28-31z"/>`,
  trunk: `<path d="M8 62h84v20H8zM22 50c6-26 50-26 56 0h12L74 66 58 50h9c-6-13-29-13-34 0z"/>`,
  stones: `<path d="M12 82c0-20 34-22 36 0zM56 82c2-14 32-16 34 0zM34 52c0-18 32-20 34 0z"/>`,
};
type Kind = keyof typeof ICONS;
interface Ahead { at: number; kind: Kind; dir: number; say: string; level: string }

class ClimbHud {
  private readonly sim: ClimbSim;
  private readonly time = new Clock();
  private readonly target = new Live("rally-target");
  private readonly place = new Live("rally-ghost");
  private readonly speed = new Live("rally-speed");
  private readonly grade = new Live("climb-grade");
  private readonly legs = h("i", null);
  private readonly legBox: HTMLElement;
  private readonly big = new Live("hud-big", "div");
  private readonly trick = h("div", { class: "rally-trick" });
  private readonly trickName = h("b", null);
  private readonly trickWorth = h("span", null);
  private readonly note = h("div", { class: "rally-note" });
  private readonly noteSay = new Live("rally-note-sev");
  private readonly noteDist = new Live("rally-note-dist");
  private readonly icons: Record<Kind, SVGSVGElement>;
  private readonly aheads: Ahead[];
  private readonly dots: HTMLElement[];
  private readonly low: number;
  private readonly high: number;
  private shown: Ahead | null | undefined;
  private trickFor = 0;
  private goFor = 0.9;

  constructor(root: HTMLElement, sim: ClimbSim, ghost: boolean, touch: boolean) {
    this.sim = sim;
    const { trail } = sim;
    this.aheads = [
      ...trail.bends.filter((b) => b.radius < 40).map((b) => ({ at: b.at, kind: "bend" as const, dir: b.dir, say: b.radius < 22 ? "Hairpin" : b.radius < 31 ? "Tight" : "Open", level: b.radius < 22 ? "1" : "4" })),
      ...trail.logs.map((s) => ({ at: s, kind: "trunk" as const, dir: 0, say: "Hop it", level: "0" })),
      ...trail.jumps.map((s) => ({ at: s, kind: "jump" as const, dir: 0, say: "Jump", level: "0" })),
      ...trail.stones.filter((s, i, a) => !i || s.s - a[i - 1].s > 30).map((s) => ({ at: s.s, kind: "stones" as const, dir: 0, say: "Stones", level: "0" })),
    ].sort((a, b) => a.at - b.at);
    this.icons = Object.fromEntries(Object.entries(ICONS).map(([k, d]) => [k, svg("0 0 100 100", d)])) as Record<Kind, SVGSVGElement>;
    this.note.append(...Object.values(this.icons), h("div", null, this.noteSay.el, this.noteDist.el));
    this.trick.append(this.trickName, this.trickWorth);

    // The whole ride as a hill, seen from the side
    this.low = Math.min(...trail.y) - 1;
    this.high = Math.max(...trail.y) + 3;
    const pts: string[] = [];
    for (let i = 0; i <= 120; i++) {
      const s = lerp(trail.start, trail.finish, i / 120);
      pts.push(`${(i / 1.2).toFixed(1)},${(100 - this.rise(trail.at(s).y)).toFixed(1)}`);
    }
    const hill = svg("0 0 100 100", `<polygon points="0,100 ${pts.join(" ")} 100,100"/>`);
    hill.setAttribute("preserveAspectRatio", "none");
    this.dots = [...sim.bikes.map((_, i) => h("i", { class: i ? "other" : "me" })), ...(sim.run ? [h("i", { class: "wagon" })] : [])];
    this.legBox = h("div", { class: "climb-legs", title: "What your legs have left" }, h("span", null, "Legs"), h("div", { class: "bar" }, this.legs));
    root.append(
      h("div", { class: "hud-tl" }, this.time.el, this.target.el, sim.others.length > 0 && this.place.el, ghost && h("span", { class: "rally-ghost" }, "White rider: your best run")),
      this.trick, this.note,
      h("div", { class: "climb-hill", title: "The hill, and where you are on it" }, hill, trail.cairns.map((s) => this.pin(h("i", { class: "cairn" }), s)), this.dots),
      h("div", { class: "rally-dash climb-dash" }, this.legBox, h("div", null, this.speed.el, h("span", null, "km/h"), this.grade.el)),
      this.big.el,
    );
    if (!touch) this.legBox.classList.add("wide");
  }
  private rise(y: number): number {
    return ((y - this.low) / Math.max(18, this.high - this.low)) * 84 + 8;
  }
  private pin(el: HTMLElement, s: number): HTMLElement {
    const { trail } = this.sim, f = clamp01((s - trail.start) / (trail.finish - trail.start));
    el.style.left = `${(f * 100).toFixed(2)}%`;
    el.style.bottom = `${this.rise(trail.at(lerp(trail.start, trail.finish, f)).y).toFixed(1)}%`;
    return el;
  }

  say(name: string, worth: string, kind: string): void {
    this.trickName.textContent = name;
    this.trickWorth.textContent = worth;
    this.trick.className = `rally-trick ${kind}`;
    void this.trick.offsetWidth;
    this.trick.classList.add("on");
    this.trickFor = 2.2;
  }

  update(dt: number): void {
    const { sim } = this, { bike, trail, run } = sim, l = trail.level;
    if (this.trickFor > 0 && (this.trickFor -= dt) <= 0) this.trick.classList.remove("on");
    this.time.set(sim.time);
    const lead = Math.max(0, bike.s - sim.wagon);
    this.target.set(run ? `stretch ${run.leg}, ${Math.round(run.up + sim.up)} m up. Wagon ${Math.round(lead)} m behind` : sim.time <= l.fast ? `fast time ${l.fast}s` : `they wait ${l.limit}s`);
    this.time.el.classList.toggle("low", !!run && lead < 30);
    if (sim.others.length) this.place.set(`${sim.rank} of ${sim.bikes.length}${bike.draft > 0.35 ? ", out of the wind" : ""}`);
    this.speed.set(String(Math.round(Math.abs(bike.v) * 3.6)));
    const g = Math.round(trail.gradeAt(bike.s) * 100);
    this.grade.set(g > 0 ? `${g}% up` : g < 0 ? `${-g}% down` : "flat");
    this.legs.style.transform = `scaleX(${bike.legs.toFixed(3)})`;
    this.legBox.classList.toggle("spent", bike.spent);
    this.legBox.classList.toggle("low", bike.legs < 0.25);
    sim.bikes.forEach((b, i) => this.pin(this.dots[i], b.s));
    if (run) this.pin(this.dots[sim.bikes.length], sim.wagon);
    if (sim.phase === "countdown") this.big.set(String(Math.max(1, Math.ceil(sim.countdown))));
    else if (sim.phase === "riding") {
      this.goFor -= dt;
      this.big.set(this.goFor > 0 ? "Go" : "");
    } else this.big.set(sim.phase === "finished" ? (sim.others.length && sim.rank === 1 ? "First" : "Finish") : "");

    const next = this.aheads.find((a) => a.at + 2 > bike.s) ?? null, show = next && next.at - bike.s < 22 + bike.v * 3 && sim.phase !== "finished" ? next : null;
    if (show !== this.shown) {
      this.shown = show;
      this.note.classList.toggle("on", show !== null);
      if (show) {
        for (const [k, el] of Object.entries(this.icons)) el.style.display = k === show.kind ? "" : "none";
        this.icons.bend.style.transform = show.dir > 0 ? "scaleX(-1)" : "";
        this.noteSay.set(show.say);
        this.note.dataset.level = show.level;
      }
    }
    if (show) this.noteDist.set(`${Math.max(0, Math.round((show.at - bike.s) / 5) * 5)} m`);
  }
}

export default { create: (ctx, level, resume) => new ClimbSession(ctx, level, resume) } satisfies GameModule;
