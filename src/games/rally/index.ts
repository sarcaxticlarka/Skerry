import * as THREE from "three";
import { Clock, h, Live, svg } from "../../app/dom.ts";
import { clamp01, damp, lerp, rng, wrapAngle } from "../../engine/math.ts";
import { FixedStep } from "../../engine/loop.ts";
import { Marks } from "../../engine/marks.ts";
import { GroundShade, Kit, Parcels, scatter, skyCube } from "../../engine/kit.ts";
import { aimSun, disposeScene } from "../../engine/stage.ts";
import { Particles, Rainfall, Sea, Sky, Snowfall } from "../../engine/world.ts";
import type { StyleEvent } from "./style.ts";
import { feat, picked, setFeat, today } from "../feats.ts";
import { carModel, cottage, INK, lighthouse, sheep, type CarModel } from "../models.ts";
import { RALLY_CARS } from "../registry.ts";
import { CRAFT, type Kind } from "../roam/craft.ts";
import { carOf } from "../roam/models.ts";
import { firstLeg, isLong, longLeg, type LongRun } from "./long.ts";
import { driftLeg, firstDrift, GRADES, BONUS, isDrift, type DriftRun } from "./trial.ts";
import type { GameContext, GameModule, GameSession } from "../types.ts";
import { CAR_HZ } from "./car.ts";
import { STAGES } from "./levels.ts";
import type { Note, Road } from "./road.ts";
import { GHOST_EVERY, RallySim } from "./sim.ts";
import { buildTerrain, type Terrain } from "./terrain.ts";

const HUBS = [[0.76, -0.33, 1.24], [-0.76, -0.33, 1.24], [0.76, -0.33, -1.2], [-0.76, -0.33, -1.2]];
const UP = new THREE.Vector3(0, 1, 0);

class RallySession implements GameSession {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1400);
  private readonly ctx: GameContext;
  private readonly sim: RallySim;
  private readonly clock = new FixedStep(CAR_HZ);
  private readonly car: CarModel;
  private readonly run: LongRun | null;
  private readonly trial: DriftRun | null;
  private readonly marks = new Marks(900);
  private readonly flame = new Particles(90, true);
  private kick = 0;
  private readonly ghost = carModel(INK.white, true);
  private readonly ghostPath: number[] | null;
  private readonly terrain: Terrain;
  private grass!: Parcels;
  private readonly sky: Sky;
  private readonly sea: Sea;
  private readonly sun: THREE.DirectionalLight;
  private readonly dust = new Particles(420);
  private readonly rain: Rainfall | null = null;
  private readonly snow: Snowfall | null = null;
  private readonly hud: RallyHud;
  private readonly prev = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  private readonly now = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  private readonly look = new THREE.Vector3();
  private readonly shade = new GroundShade(1, 2.7, 5);
  private readonly footing = new THREE.Object3D();
  /** The camera hangs back when the car pulls away, and swings out in bends */
  private lag = 0;
  private sway = 0;
  private readonly was = { fwd: 0, yaw: 0 };
  private camYaw: number;
  private camY = 0;
  private shake = 0;
  private t = 0;
  private dustDue = 0;
  private endFor = 0;
  private beeps = 3;
  private resets = 0;
  private readonly engine;
  private readonly tyres;
  private readonly wind;

  constructor(ctx: GameContext, level: number) {
    this.ctx = ctx;
    const run = (this.run = isLong(ctx.custom) ? ctx.custom : ctx.custom === "long" ? firstLeg(today()) : null), kind = picked(ctx.save, "washboard/car", RALLY_CARS) as Kind;
    const trial = (this.trial = isDrift(ctx.custom) ? ctx.custom : ctx.custom === "drift" ? firstDrift(today()) : null);
    const stage = run ? longLeg(run.day, run.leg) : trial ? driftLeg(trial.day, trial.leg) : STAGES[level], l = stage.look;
    this.car = carOf(kind, { hopper: INK.red, mule: 0x3f6f7a, swift: INK.yellow }[kind as "hopper"]);
    this.sim = new RallySim(stage, CRAFT[kind].spec, run, trial);
    this.sim.car.steerHelp = ctx.settings.steerHelp;
    const { scene, sim } = this, { road } = sim;
    scene.fog = new THREE.Fog(l.fog, l.fogNear, l.fogFar);
    this.sky = new Sky(l.sky);
    this.sea = new Sea(l.sea);
    this.sea.mesh.position.set(road.gx + road.nx, 0, road.gz + road.nz);
    this.terrain = buildTerrain(road);
    this.sun = ctx.stage.sun(l.sun, l.sunPower, l.sky.sun[1] < 0.3 ? [l.sky.sun[0], 0.42, l.sky.sun[2]] : l.sky.sun, 38);
    scene.add(this.sky.mesh, this.sea.mesh, this.terrain.root, this.sun, this.sun.target, new THREE.HemisphereLight(l.ambientSky, l.ambientGround, l.ambient));
    this.dress(road, ctx.stage.spec.detail);
    scene.add(this.car.root, this.dust.points, this.flame.points, this.marks.mesh, this.shade.mesh);
    const shine = skyCube(ctx.stage.renderer, this.sky, l.grass);
    scene.userData.free = [shine];
    this.car.paint.envMap = shine.texture;
    if (stage.night) {
      const lamp = new THREE.SpotLight(0xffe7b8, 420, 75, 0.52, 0.55, 1.5);
      lamp.position.set(0, 0.45, 1.6);
      lamp.target.position.set(0, -1.4, 18);
      this.car.body.add(lamp, lamp.target);
    }
    this.ghostPath = run || trial ? null : ctx.loadGhost();
    this.ghost.root.visible = false;
    if (this.ghostPath) scene.add(this.ghost.root);
    if (stage.weather === "rain") scene.add((this.rain = new Rainfall(ctx.stage.spec.detail)).mesh);
    if (stage.weather === "snow") scene.add((this.snow = new Snowfall(ctx.stage.spec.detail)).mesh);
    this.hud = new RallyHud(ctx.hud, sim, this.ghostPath !== null, run, trial, ctx.touch);
    this.pose(this.now);
    this.pose(this.prev);
    this.camYaw = sim.car.yaw;
    this.camY = sim.car.y;
    this.engine = ctx.audio.engineVoice();
    this.tyres = ctx.audio.noiseVoice("bandpass", 900, 0.6);
    this.wind = ctx.audio.noiseVoice("lowpass", 400);
  }

  /** Posts, boards, grass, rocks, houses: everything that isn't the ground */
  private dress(road: Road, detail: number): void {
    const { scene } = this, l = road.level, r = rng(l.seed + 99), half = l.width / 2;
    const beside = (s: number, off: number) => {
      const p = road.at(s);
      const x = p.x + Math.cos(p.yaw) * off, z = p.z - Math.sin(p.yaw) * off;
      return { x, z, y: road.heightAt(x, z), yaw: p.yaw };
    };
    // Solid rocks stay at every quality: they are part of the course
    scene.add(scatter(new Kit().ball(1, l.look.rock, { scale: [1, 0.85, 1.1] }).geometry(), road.rocks.map((k) => ({ x: k.x, y: k.y + k.r * 0.2, z: k.z, yaw: k.yaw, s: k.r }))));

    const posts = [];
    for (let s = 10; s < road.finish + 40; s += 16) for (const side of [-1, 1]) posts.push({ ...beside(s, side * (half + 1.3)), s: 1 });
    scene.add(scatter(new Kit().box(0.12, 1.1, 0.12, INK.white, { at: [0, 0.45, 0] }).box(0.14, 0.2, 0.14, INK.red, { at: [0, 0.82, 0] }).geometry(), posts));

    // Corner boards, on the outside, facing the driver
    const boards = [];
    for (const n of road.notes) {
      if (!n.dir || n.severity > 4) continue;
      for (let s = n.at + 4; s < n.end; s += 9) {
        const b = beside(s, -n.dir * (half + 2.6));
        boards.push({ ...b, yaw: b.yaw + Math.PI + n.dir * 0.5, s: n.dir });
      }
    }
    for (const dir of [-1, 1]) {
      // Seen from the front, a left-hander's arrow points to the viewer's left
      const k = new Kit().box(1.5, 0.8, 0.08, INK.yellow, { at: [0, 1.15, 0] });
      for (const x of [-1, 1]) k.box(0.08, 1.2, 0.08, INK.black, { at: [x * 0.5, 0.4, -0.08] });
      for (const o of [-0.35, 0.15]) {
        const x0 = o + 0.1, d = dir;
        k.slab([[x0 - 0.18 * d, 0], [x0 + 0.14 * d, 0.3], [x0 + 0.34 * d, 0.3], [x0 + 0.02 * d, 0], [x0 + 0.34 * d, -0.3], [x0 + 0.14 * d, -0.3]], 0.04, INK.black, { at: [0, 1.15, 0.06] });
      }
      const mine = boards.filter((b) => b.s === dir).map((b) => ({ ...b, s: 1 }));
      if (mine.length) scene.add(scatter(k.geometry(), mine));
    }

    for (const [s, color] of [[road.start + 3, INK.blue], [road.finish, INK.red], ...this.sim.gates.slice(0, -1).map((g) => [g.at, INK.yellow] as const)] as const) {
      const p = beside(s, 0), k = new Kit(), w = half + 2;
      for (const x of [-1, 1]) {
        k.box(0.5, 6, 0.5, INK.white, { at: [x * w, 2.6, 0] });
        k.box(0.54, 1, 0.54, color, { at: [x * w, 3, 0] });
      }
      k.box(w * 2 + 1, 1.3, 0.4, color, { at: [0, 5.4, 0] });
      for (let i = -4; i <= 4; i++) for (const y of [0, 1]) if ((i + y) & 1) k.box(w / 5.2, 0.4, 0.44, INK.white, { at: [(i * w) / 5.2, 5.2 + y * 0.4, 0] });
      const m = k.mesh();
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.yaw;
      scene.add(m);
    }

    // The corners of the drift trial: cones round the outside, and a line across the road where each one starts and ends
    if (this.sim.zones.length) {
      const cones = [], lines = [];
      for (const z of this.sim.zones) {
        for (let s = z.at; s <= z.end; s += 5) cones.push({ ...beside(s, -z.dir * (half + 0.6)), s: 1 });
        for (const s of [z.at, z.end]) for (let off = -half + 0.6; off < half; off += 1.2) if (Math.round((off + half) / 1.2) & 1) lines.push({ ...beside(s, off), s: 1 });
      }
      scene.add(scatter(new Kit().box(0.44, 0.05, 0.44, INK.black, { at: [0, 0.03, 0] }).tube(0.17, 0.035, 0.62, 10, 0xe8622c, { at: [0, 0.35, 0] }).tube(0.125, 0.09, 0.14, 10, INK.white, { at: [0, 0.4, 0] }).geometry(), cones));
      const paint = scatter(new Kit().box(1.2, 0.02, 0.7, INK.yellow, { at: [0, 0.035, 0] }).geometry(), lines);
      paint.castShadow = false;
      scene.add(paint);
    }

    const tuft = new Kit();
    for (let i = 0; i < 5; i++) {
      const a = i * 1.256;
      tuft.tube(0.075, 0, 0.55 + (i % 2) * 0.2, 3, i % 2 ? l.look.grass : l.look.grassDry, { at: [Math.cos(a) * 0.12, 0.24, Math.sin(a) * 0.12], rot: [Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45] });
    }
    const grass = [], flocks = [], homes = new Kit();
    let homeCount = 0;
    for (let i = 0; i < 5200 * detail; i++) {
      const p = beside(r() * (road.finish + 50), (r() < 0.5 ? -1 : 1) * (half + 1.2 + r() * r() * 32));
      if (p.y < 1.3 || road.distAt(p.x, p.z) < half + 0.7) continue;
      grass.push({ ...p, yaw: r() * 6, s: 0.6 + r() * 0.9 });
    }
    this.grass = new Parcels(tuft.geometry(), grass);
    scene.add(this.grass.root);
    for (let s = 60; s < road.finish; s += 46 + r() * 60) {
      const side = r() < 0.5 ? -1 : 1, c = beside(s, side * (half + 15 + r() * 14));
      if (road.distAt(c.x, c.z) < half + 10 || c.y < 1.5) continue;
      if (r() < 0.45) {
        cottage(homes, [c.x, c.y, c.z], c.yaw + (r() - 0.5), 1.15, r() < 0.6 ? INK.white : 0xd9b98a, r() < 0.5 ? 0x5b6468 : INK.red);
        homeCount++;
      } else {
        for (let i = 0; i < 4; i++) {
          const q = beside(s + r() * 14, side * (half + 12 + r() * 14));
          if (road.distAt(q.x, q.z) > half + 8 && q.y > 1.5) flocks.push({ ...q, yaw: r() * 6, s: 0.9 + r() * 0.3 });
        }
      }
    }
    if (homeCount) scene.add(homes.mesh());
    if (flocks.length) scene.add(scatter(sheep(), flocks));

    // The island's lighthouse, standing off the end of the road
    const e = beside(road.finish + 40, 46), rock = new Kit().ball(13, l.look.rock, { scale: [1.3, 0.55, 1.2] });
    const lh = lighthouse(rock, [0, 5.5, 0], 1.5).mesh();
    lh.position.set(e.x, 0, e.z);
    scene.add(lh);
  }

  private pose(into: { p: THREE.Vector3; q: THREE.Quaternion }): void {
    const c = this.sim.car;
    into.p.set(c.x, c.y, c.z);
    into.q.set(c.qx, c.qy, c.qz, c.qw);
  }

  frame(dt: number): void {
    const { sim, ctx } = this, { car } = sim;
    this.t += dt;
    const alpha = this.clock.advance(dt, (h) => {
      this.pose(this.prev);
      sim.step(h, ctx.input);
      this.pose(this.now);
    });
    if (sim.resets !== this.resets) {
      this.resets = sim.resets;
      this.prev.p.copy(this.now.p);
      this.prev.q.copy(this.now.q);
      this.camYaw = car.yaw;
      this.camY = car.y;
      ctx.audio.burst({ freq: 900, to: 200, dur: 0.25, level: 0.2 });
    }

    const root = this.car.root;
    root.position.lerpVectors(this.prev.p, this.now.p, alpha);
    root.quaternion.slerpQuaternions(this.prev.q, this.now.q, alpha);
    for (let i = 0; i < 4; i++) {
      const w = this.car.wheels[i], h0 = HUBS[i];
      w.position.set(h0[0], damp(w.position.y, h0[1] + car.squash[i], 40, dt), h0[2]);
      w.rotation.y = i < 2 ? car.steer : 0;
      w.children[0].rotation.x = car.wheelAngle[i];
    }
    this.car.brakeLights.color.set(ctx.input.value("down") > 0.1 ? 0xff4a30 : 0x7a1610);

    const f = this.footing, n = 1.2, h = (x: number, z: number) => sim.road.heightAt(x, z), { x, z } = root.position, high = root.position.y - 0.62 - h(x, z);
    f.position.set(x, h(x, z), z);
    f.rotation.set(Math.atan2(h(x, z - n) - h(x, z + n), n * 2) , 0, Math.atan2(h(x + n, z) - h(x - n, z), n * 2));
    f.rotateY(Math.atan2(this.look.set(0, 0, 1).applyQuaternion(root.quaternion).x, this.look.z));
    f.updateMatrixWorld();
    this.shade.place(0, f, clamp01(1 - high * 0.45));
    this.shade.mesh.instanceMatrix.needsUpdate = true;
    this.moveGhost();
    this.spray(dt);
    this.burn(dt);
    this.moveCamera(dt);
    this.sounds();
    this.sky.update(this.t, this.camera);
    this.sea.update(this.t);
    this.terrain.time.value = this.t;
    this.grass.near(this.camera.position, 150);
    aimSun(this.sun, root.position.x, root.position.y, root.position.z);
    this.dust.update(dt, ctx.stage.renderer.domElement.height);
    this.flame.update(dt, ctx.stage.renderer.domElement.height);
    this.rain?.update(this.t, 1, this.camera, car);
    this.snow?.update(this.t, this.camera, ctx.stage.renderer.domElement.height);
    for (const e of sim.style.events.splice(0)) this.flourish(e);
    const g = sim.graded;
    if (g) {
      sim.graded = null;
      this.hud.say(GRADES[g.grade], g.grade ? `+${BONUS[g.grade]}` : "Slide it from line to line", g.grade ? "bank" : "drop");
      for (let i = 0; i < g.grade; i++) ctx.audio.tone({ from: 660 * [1, 1.26, 1.5][i], dur: 0.25, level: 0.12, type: "triangle", delay: i * 0.07 });
    }
    if (sim.gave) {
      this.hud.say(`+${sim.gave} seconds`, "", "bank");
      sim.gave = 0;
      for (const [i, n] of [7, 12].entries()) ctx.audio.tone({ from: 523 * 2 ** (n / 12), dur: 0.35, level: 0.14, type: "triangle", delay: i * 0.08 });
    }
    this.hud.update(dt);

    const beep = Math.ceil(sim.countdown);
    if (sim.phase === "countdown" && beep !== this.beeps && beep > 0) {
      this.beeps = beep;
      ctx.audio.tone({ from: 440, dur: 0.16, level: 0.16, type: "triangle" });
    } else if (sim.phase === "driving" && this.beeps !== 0) {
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

  private flourish(e: StyleEvent): void {
    const { audio } = this.ctx;
    if (e.t === "trick") {
      this.hud.say(e.name === "Drift" ? (e.points > 160 ? "Huge drift" : e.points > 80 ? "Long drift" : "Drift") : e.name, `${this.sim.style.worth}${e.links > 1 ? `, ${e.links} in a row` : ""}`, "");
      audio.tone({ from: 440 * 2 ** (Math.min(e.links, 8) / 6), dur: 0.12, level: 0.07, type: "triangle" });
    } else if (e.t === "bank") {
      this.hud.say(`+${e.points} style`, "", "bank");
      if (e.points > 60) audio.tone({ from: 880, dur: 0.3, level: 0.09, type: "triangle" });
    } else this.hud.say("Chain lost", `${e.points} gone`, "drop");
  }

  /** One leg of the long road is over: on to the next, or that's the end of it */
  private onward(run: LongRun): void {
    this.ctx.count("long", Math.round(Math.max(0, Math.min(this.sim.car.s, this.sim.road.finish) - this.sim.road.start)));
    const { sim, ctx } = this, metres = run.metres + Math.round(Math.max(0, Math.min(sim.car.s, sim.road.finish) - sim.road.start)), style = run.style + sim.style.total, time = run.time + sim.time;
    if (sim.phase === "finished") {
      const next: LongRun = { ...run, leg: run.leg + 1, clock: sim.clock, metres, style, time }, to = longLeg(next.day, next.leg);
      return ctx.go(next, { kicker: `The Long Road, ${(metres / 1000).toFixed(1)} km so far`, title: to.name, hint: to.hint });
    }
    const id = "washboard/long", before = feat(ctx.save, id), best = setFeat(ctx.save, id, metres);
    ctx.done({
      kicker: "The Long Road", title: best && before ? "Further than ever" : "Out of time", big: `${(metres / 1000).toFixed(2)} km`,
      note: best ? "Your longest run. There's a new road tomorrow." : `Your best is ${(before / 1000).toFixed(2)} km. There's a new road tomorrow.`,
      lines: [["Islands crossed", String(run.leg - 1)], ["Style", style.toLocaleString("en-GB")], ["Average speed", `${Math.round((metres / Math.max(1, time)) * 3.6)} km/h`]],
      pay: ([["Distance", Math.round(metres / 40)], ["Style", Math.round(style / 25)], ["New best", best && before ? 50 : 0]] as [string, number][]).filter((p) => p[1]),
      actions: [{ label: "Drive again", run: (s) => s.start("long", { kicker: "Washboard", title: "The Long Road", hint: "Each gate buys you time." }) }, { label: "All stages", run: (s) => s.hub() }],
    });
  }

  /** One road of the drift trial: enough points for the next, or that's the run */
  private judged(was: DriftRun): void {
    const { sim, ctx } = this, passed = sim.phase === "finished" && sim.score >= sim.goal, score = was.score + sim.score, perfect = was.perfect + sim.perfect, n = (x: number) => x.toLocaleString("en-GB");
    ctx.count("corner", sim.perfect);
    if (passed) {
      const next: DriftRun = { ...was, leg: was.leg + 1, score, perfect }, to = driftLeg(next.day, next.leg);
      return ctx.go(next, { kicker: `Drift Trial, ${n(score)} points so far`, title: to.name, hint: to.hint });
    }
    const id = "washboard/drift", before = feat(ctx.save, id), best = setFeat(ctx.save, id, score);
    ctx.done({
      kicker: "Drift Trial", title: best && before ? "Your best trial" : sim.phase === "finished" ? "Not enough smoke" : "Out of time", big: `${n(score)} points`,
      note: `This road asked for ${n(sim.goal)} and you scored ${n(sim.score)}. ${best ? "That's your best run." : `Your best run is ${n(before)}.`} New roads tomorrow.`,
      lines: [["Roads passed", String(was.leg - 1)], ["Perfect corners", String(perfect)], ["Best chain on this road", n(sim.style.best)]],
      pay: ([["Score", Math.round(score / 60)], ["Perfect corners", perfect * 4], ["New best", best && before ? 50 : 0]] as [string, number][]).filter((p) => p[1]),
      actions: [{ label: "Drift again", run: (s) => s.start("drift", { kicker: "Washboard", title: "Drift Trial", hint: "Handbrake and steer to start a slide. Steer to hold it." }) }, { label: "All stages", run: (s) => s.hub() }],
    });
  }

  private finish(): void {
    const { sim, ctx } = this, l = sim.road.level;
    ctx.count("drift", sim.style.drifted);
    ctx.count("nitro", Math.round(sim.boosted));
    if (this.trial) return this.judged(this.trial);
    if (this.run) return this.onward(this.run);
    if (sim.phase === "timeout") {
      ctx.lose("Out of time", `The stage closes at ${l.limit} seconds. You were ${Math.round(sim.progress * 100)}% of the way.`);
      return;
    }
    ctx.saveGhost(sim.ghost);
    ctx.win({
      time: sim.time, marks: sim.marks,
      lines: [["Average speed", `${Math.round(((sim.road.finish - sim.road.start) / sim.time) * 3.6)} km/h`], ["Recoveries", String(sim.resets)], ["Style", `${sim.style.total}${sim.style.best ? `, best chain ${sim.style.best}` : ""}`]],
      pay: sim.style.total >= 25 ? [["Style", Math.min(120, Math.round(sim.style.total / 25))]] : [],
    });
  }

  private moveGhost(): void {
    const g = this.ghostPath, { sim } = this;
    if (!g) return;
    const f = sim.time / GHOST_EVERY, i = Math.floor(f) * 4, t = f % 1;
    const show = sim.phase === "driving" && sim.time > 0.4 && i + 7 < g.length;
    this.ghost.root.visible = show;
    if (!show) return;
    const p = this.ghost.root.position.set(lerp(g[i], g[i + 4], t), lerp(g[i + 1], g[i + 5], t), lerp(g[i + 2], g[i + 6], t));
    this.ghost.root.rotation.y = g[i + 3] + wrapAngle(g[i + 7] - g[i + 3]) * t;
    // Out of the way when it would cover your own car
    this.ghost.root.visible = p.distanceTo(this.car.root.position) > 3.2;
    this.ghost.wheels.forEach((w, k) => w.position.set(HUBS[k][0], -0.24, HUBS[k][2]));
  }

  private spray(dt: number): void {
    const { car, road } = this.sim;
    // Rubber, or a rut: from any back wheel that is sliding
    for (const i of [2, 3]) {
      const w = HUBS[i], m = car.m, x = car.x + m[0] * w[0] + m[6] * w[2], z = car.z + m[2] * w[0] + m[8] * w[2], tar = road.surfaceNameAt(car.s) === "tarmac", on = car.load[i] > 200 && !car.offRoad ? clamp01((Math.max(car.slide[i], Math.abs(car.angle) > 0.2 ? 1.6 : 0) - 1.1) * 1.4) : 0;
      this.marks.lay(i, on * (tar ? 1 : 0.45), x, road.heightAt(x, z) + 0.03, z, m[0], m[2], tar ? 0.04 : 0.16);
    }
    this.dustDue -= dt;
    if (this.dustDue > 0 || car.airborne) return;
    this.dustDue = 0.022;
    const name = car.offRoad ? "grass" : road.surfaceNameAt(car.s), wet = road.level.weather === "rain";
    if (name === "tarmac" && !wet && car.slide[2] < 1.4 && !car.drift) return;
    const color = wet ? 0xa9bccb : { tarmac: 0xeceeec, gravel: 0xd8c096, sand: 0xe8d3a0, snow: 0xffffff, grass: 0x9a8a5a }[name];
    const m = car.m;
    for (const i of [2, 3]) {
      const smoke = car.drift !== 0 && name !== "snow", go = smoke ? 0.5 : 0.22, force = clamp01((car.speed - 5) / 22) * 0.6 + clamp01(car.slide[i] - 0.7) * 0.7 + (car.drift ? 0.5 : 0);
      if (Math.random() > force || car.load[i] < 200) continue;
      const w = HUBS[i], x = car.x + m[0] * w[0] + m[6] * (w[2] - 0.4), z = car.z + m[2] * w[0] + m[8] * (w[2] - 0.4);
      this.dust.emit(x, road.heightAt(x, z) + 0.15, z, car.vx * go + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.6, car.vz * go + (Math.random() - 0.5) * 2, {
        color, size: smoke ? 0.6 : 0.3, grow: wet ? 1.1 : smoke ? 3.4 : 1.9, life: wet ? 0.45 : smoke ? 1.25 : 0.95, opacity: smoke ? 0.62 : 0.5, gravity: wet ? 5 : 0.4,
      });
    }
  }

  /** Nitro: blue flame from two pipes, a shove in the back and a hiss */
  private burn(dt: number): void {
    const { car, boosting } = this.sim, { m } = car;
    if (boosting && this.kick < 0.05) this.ctx.audio.burst({ freq: 400, to: 2600, dur: 0.4, level: 0.3 });
    this.kick = damp(this.kick, boosting ? 1 : 0, boosting ? 9 : 4, dt);
    if (!boosting) return;
    for (const side of [0.42, -0.42]) for (let k = 0; k < 2; k++) {
      const back = -2.02 - Math.random() * 0.5, x = car.x + m[0] * side + m[3] * -0.28 + m[6] * back, y = car.y + m[1] * side + m[4] * -0.28 + m[7] * back, z = car.z + m[2] * side + m[5] * -0.28 + m[8] * back;
      this.flame.emit(x, y, z, car.vx * 0.86, car.vy, car.vz * 0.86, { color: k ? 0x4aa8ff : 0xffc46a, size: 0.34, grow: -0.7, life: 0.16 + Math.random() * 0.1, opacity: 0.9 });
    }
  }

  private moveCamera(dt: number): void {
    const { car, road } = this.sim, { camera } = this, p = this.car.root.position, ahead = this.look.set(0, 0, 1).applyQuaternion(this.car.root.quaternion), yaw = Math.atan2(ahead.x, ahead.z);
    // Behind the way the car is travelling, not the way it points: a slide shows its side
    const moving = clamp01((car.speed - 3) / 8);
    const travel = yaw + wrapAngle(Math.atan2(car.vx, car.vz) - yaw) * moving * 0.55;
    const fwd = car.vx * car.m[6] + car.vz * car.m[8];
    const into = clamp01((car.speed - 6) / 14) * wrapAngle(road.at(car.s + 9 + car.speed * 0.5).yaw - road.at(car.s).yaw) * 0.22;
    this.camYaw += wrapAngle((fwd < -1 ? yaw : travel) + into - this.camYaw) * (1 - Math.exp(-6.4 * dt));
    this.camY = damp(this.camY, p.y, car.airborne ? 5 : 11, dt);
    if (dt > 0) {
      const turn = Math.max(-2.5, Math.min(2.5, wrapAngle(this.camYaw - this.was.yaw) / dt));
      this.lag = damp(this.lag, Math.max(-9, Math.min(7, (fwd - this.was.fwd) / dt)), 3.2, dt);
      this.sway = damp(this.sway, turn * clamp01(car.speed / 20), 3.5, dt);
      this.was.fwd = fwd;
      this.was.yaw = this.camYaw;
    }
    const fast = clamp01(car.speed / 38), back = lerp(6.3, 7.5, fast) + this.lag * 0.09 + this.kick * 0.5, out = this.sway * -0.55;
    const x = p.x - Math.sin(this.camYaw) * back + Math.cos(this.camYaw) * out, z = p.z - Math.cos(this.camYaw) * back - Math.sin(this.camYaw) * out;
    const y = Math.max(this.camY + 2.6, road.heightAt(x, z) + 1.1);
    this.shake = damp(this.shake, 0, 7, dt);
    if (car.impact > 2) {
      this.shake = Math.min(1, this.shake + car.impact * 0.07);
      this.ctx.audio.burst({ freq: 700, to: 90, dur: 0.3, level: Math.min(0.7, car.impact * 0.06) });
    }
    if (car.landing > 9000) {
      this.shake = Math.min(1, this.shake + 0.35);
      this.ctx.audio.burst({ freq: 260, to: 60, dur: 0.22, level: 0.4 });
    }
    car.impact = car.landing = 0;
    const s = this.ctx.settings.shake ? this.shake * 0.22 + fast * fast * 0.012 + this.kick * 0.014 : 0;
    camera.position.set(x + Math.sin(this.t * 71) * s, y + Math.sin(this.t * 83) * s, z + Math.cos(this.t * 67) * s);
    this.look.set(p.x + Math.sin(this.camYaw) * 5, this.camY + 1.05, p.z + Math.cos(this.camYaw) * 5);
    camera.up.copy(UP);
    camera.lookAt(this.look);
    camera.rotateZ(this.sway * -0.022);
    const portrait = camera.aspect < 1 ? 14 : 0;
    camera.fov = damp(camera.fov, lerp(56, 74, fast) + portrait + this.kick * 9, 4, dt);
    camera.updateProjectionMatrix();
  }

  private sounds(): void {
    const { car, road, phase } = this.sim;
    const gas = phase === "driving" ? this.ctx.input.value("up") : 0;
    this.engine.set(0.1 + gas * 0.12, (car.rpm / 60) * 2, clamp01(gas * 0.65 + car.rpm / 14000));
    const slip = Math.max(car.slide[2], car.slide[3], car.slide[0]), tar = road.surfaceNameAt(car.s) === "tarmac" && !car.offRoad;
    const roll = clamp01(car.speed / 32);
    if (car.airborne) this.tyres.set(0);
    else if (tar) this.tyres.set(roll * 0.05 + clamp01(slip - 0.9) * (car.drift ? 0.3 : 0.22) * roll, 700 + clamp01(slip - 0.9) * 700);
    else this.tyres.set(roll * 0.3 + clamp01(slip - 0.7) * 0.16 * roll, 1300 + roll * 1500);
    this.wind.set(roll * roll * 0.28 + this.kick * 0.22, 300 + roll * 900 + this.kick * 1500);
  }

  dispose(): void {
    this.engine.stop();
    this.tyres.stop();
    this.wind.stop();
    disposeScene(this.scene);
  }
}

const ARROW = `<path d="M34 92V58c0-17 9-26 24-26h8V14l28 26-28 26V50h-8c-4 0-6 2-6 8v34z"/>`;
const JUMP = `<path d="M8 84l34-34 14 0 0 34zM62 40l12-26 14 24-9 1c1 16 6 26 14 33-17-3-27-14-28-31z"/>`;

class RallyHud {
  private readonly sim: RallySim;
  private readonly time = new Clock();
  private readonly target = new Live("rally-target");
  private readonly speed = new Live("rally-speed");
  private readonly note = h("div", { class: "rally-note" });
  private readonly noteDist = new Live("rally-note-dist");
  private readonly noteSeverity = new Live("rally-note-sev");
  private readonly arrow = svg("0 0 100 100", ARROW);
  private readonly jump = svg("0 0 100 100", JUMP);
  private readonly bar = h("i", null);
  private readonly big = new Live("hud-big", "div");
  private shown: Note | null | undefined;
  private goFor = 0.9;

  private readonly trick = h("div", { class: "rally-trick" });
  private readonly trickName = h("b", null);
  private readonly trickWorth = h("span", null);
  private trickFor = 0;
  private readonly run: LongRun | null;
  private readonly trial: DriftRun | null;
  private readonly tank = h("i", null);
  private readonly nitro: HTMLElement;
  private readonly meter: HTMLElement;
  private readonly needle = h("i", null);
  private readonly angle = new Live("drift-angle");
  private readonly worth = new Live("drift-worth");
  private readonly times = new Live("drift-times");

  /** One line above the dash: the slide, the jump, the time a gate gave */
  say(name: string, worth: string, kind: string): void {
    this.trickName.textContent = name;
    this.trickWorth.textContent = worth;
    this.trick.className = `rally-trick ${kind}`;
    void this.trick.offsetWidth;
    this.trick.classList.add("on");
    this.trickFor = kind ? 1.6 : 2.4;
  }

  constructor(root: HTMLElement, sim: RallySim, ghost: boolean, run: LongRun | null, trial: DriftRun | null, touch: boolean) {
    this.sim = sim;
    this.run = run;
    this.trial = trial;
    this.nitro = h("div", { class: "rally-nitro", title: "Nitro: slides, jumps and close shaves fill it" }, h("span", null, touch ? "Nitro" : "Nitro, E"), h("div", null, this.tank));
    this.meter = h("div", { class: "drift", "aria-hidden": "true" }, h("div", null, this.angle.el, this.worth.el, this.times.el), h("div", { class: "drift-arc" }, h("b", null), this.needle));
    root.append(this.meter, this.nitro);
    this.trick.append(this.trickName, this.trickWorth);
    root.append(this.trick);
    this.note.append(this.arrow, this.jump, h("div", null, this.noteSeverity.el, this.noteDist.el));
    root.append(
      h("div", { class: "hud-tl" }, this.time.el, this.target.el, ghost && h("span", { class: "rally-ghost" }, "White car: your best run")),
      this.note,
      h("div", { class: "rally-dash" }, this.speed.el, h("span", null, "km/h")),
      h("div", { class: "rally-road", title: "How far along the stage you are" }, this.bar),
      this.big.el,
    );
  }

  update(dt: number): void {
    const { sim } = this, { car, road } = sim, l = road.level;
    if (this.trickFor > 0 && (this.trickFor -= dt) <= 0) this.trick.classList.remove("on");
    const timed = !!this.run || !!this.trial, { style } = sim, wide = Math.abs(car.angle) * 57.3, sliding = style.live > 0;
    this.time.set(timed ? Math.max(0, sim.clock) : sim.time);
    this.time.el.classList.toggle("low", timed && sim.clock < 6);
    this.tank.style.transform = `scaleX(${sim.nitro.toFixed(3)})`;
    this.nitro.classList.toggle("on", sim.boosting);
    this.nitro.classList.toggle("full", sim.nitro > 0.99);
    // Up while a slide or a chain is alive, and gone the moment it isn't
    this.meter.classList.toggle("on", sim.phase === "driving" && (sliding || style.links > 0));
    this.meter.classList.toggle("sliding", sliding);
    this.angle.set(sliding ? `${Math.round(wide)}°` : "Chain");
    this.worth.set((Math.round(style.points + style.live)).toLocaleString("en-GB"));
    this.times.set(style.links || sliding ? `×${(sliding ? 1 + style.links * 0.5 : Math.max(1, 1 + (style.links - 1) * 0.5)).toFixed(1)}` : "");
    this.needle.style.left = `${(50 - Math.max(-1, Math.min(1, car.angle / 0.75)) * 50).toFixed(1)}%`;
    const [goal, name] = sim.time <= l.fast ? [l.fast, "fast time"] : sim.time <= l.quick ? [l.quick, "quick time"] : [l.limit, "stage closes"];
    this.target.set(this.trial ? `${sim.score.toLocaleString("en-GB")} of ${sim.goal.toLocaleString("en-GB")} points` : this.run ? `leg ${this.run.leg}, ${((this.run.metres + Math.max(0, car.s - road.start)) / 1000).toFixed(1)} km` : `${name} ${goal}s`);
    this.speed.set(String(Math.round(car.speed * 3.6)));
    this.target.el.classList.toggle("met", !!this.trial && sim.score >= sim.goal);
    this.bar.style.transform = `scaleX(${sim.progress.toFixed(3)})`;
    if (sim.phase === "countdown") this.big.set(String(Math.max(1, Math.ceil(sim.countdown))));
    else if (sim.phase === "driving") {
      this.goFor -= dt;
      this.big.set(this.goFor > 0 ? "Go" : "");
    } else this.big.set(sim.phase === "finished" ? "Finish" : "");

    // The next corner, read out in time to act on it
    const reach = 45 + car.speed * 2.6;
    const next = road.notes.find((n) => n.at + 6 > car.s) ?? null;
    const show = next && next.at - car.s < reach && sim.phase !== "finished" ? next : null;
    if (show !== this.shown) {
      this.shown = show;
      this.note.classList.toggle("on", show !== null);
      if (show) {
        this.arrow.style.display = show.dir ? "" : "none";
        this.jump.style.display = show.dir ? "none" : "";
        this.arrow.style.transform = show.dir > 0 ? "scaleX(-1)" : "";
        this.noteSeverity.set(show.dir ? ["", "Hairpin", "Tight", "Medium", "Open", "Fast", "Flat"][show.severity] : "Jump");
        this.note.dataset.level = String(show.severity);
      }
    }
    if (show) this.noteDist.set(`${Math.max(0, Math.round((show.at - car.s) / 10) * 10)} m`);
  }
}

export default { create: (ctx, level) => new RallySession(ctx, level) } satisfies GameModule;
