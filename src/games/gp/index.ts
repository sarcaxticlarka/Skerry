import * as THREE from "three";
import { GroundShade, skyCube } from "../../engine/kit.ts";
import { FixedStep } from "../../engine/loop.ts";
import { clamp, clamp01, damp, lerp, wrapAngle } from "../../engine/math.ts";
import { disposeScene } from "../../engine/stage.ts";
import { Particles } from "../../engine/world.ts";
import { formatTime } from "../../app/dom.ts";
import { SecondInput, type Controls } from "../../engine/input.ts";
import type { GameContext, GameModule, GameSession } from "../types.ts";
import { CAR_HZ, HUBS } from "./car.ts";
import { Hud } from "./hud.ts";
import { Marks } from "../../engine/marks.ts";
import { racer, Wheels, type RacerModel } from "./model.ts";
import { Race, readControls, type Entry, type RaceEvent } from "./race.ts";
import { Circuit } from "./scene.ts";
import { boxOf, fromLine, lifted, PIT_IN, tyreToFit } from "./pits.ts";
import { TYRES, type TyreId } from "./spec.ts";
import type { Launch } from "./launch.ts";
import { careerLaunch, finishRace } from "./launch.ts";

const UP = new THREE.Vector3(0, 1, 0);
const CAMS = ["close", "far", "driver"] as const;
/** x, z, yaw, heave, pitch, roll, steer, four wheel angles */
const FIELDS = 11;

interface View {
  me: Entry;
  hud: Hud;
  input: Controls;
  camera: THREE.PerspectiveCamera;
  yaw: number;
  y: number;
  shake: number;
  kick: number;
  sway: number;
  cam: number;
  guide: number;
  /** Seconds until the pit wall may talk again, and what it has said already */
  hush: number;
  said: Set<string>;
  /** How far the camera has stood back for a pit stop, 0 to 1 */
  stand: number;
}

class RaceSession implements GameSession {
  readonly scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  readonly race: Race;
  private readonly ctx: GameContext;
  private readonly launch: Launch;
  private readonly clock = new FixedStep(CAR_HZ);
  private readonly world: Circuit;
  private readonly models: RacerModel[];
  private readonly wheels: Wheels;
  private readonly marks = new Marks();
  private readonly shade: GroundShade;
  private readonly dust: Particles;
  private readonly sparks = new Particles(160, true);
  private readonly was: Float64Array;
  private readonly now: Float64Array;
  private readonly at: Float64Array;
  private readonly views: View[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private readonly ghost: RacerModel | null = null;
  private readonly ghostPath: number[] | null = null;
  private lapPath: number[] = [];
  private bestPath: number[] = [];
  private t = 0;
  private ended = 0;
  private spray = 0;
  private readonly engines: { voice: ReturnType<GameContext["audio"]["engineVoice"]>; hz: number }[] = [];
  private readonly squeal;
  private readonly wind;
  private readonly rumble;
  private readonly second: SecondInput | null;
  readonly live: boolean;

  constructor(ctx: GameContext, launch: Launch) {
    this.ctx = ctx;
    this.launch = launch;
    const race = (this.race = new Race(launch.setup, launch.seats, launch.remotes ?? [], launch.you ?? 0, launch.elsewhere)), split = launch.seats.length > 1;
    race.everyone = this.live = launch.mode === "room";
    this.second = split ? new SecondInput() : null;
    if (split) ctx.input.lent = Object.values(SecondInput.keys).flat();
    this.world = new Circuit(race.track, launch.setup, race.coach, ctx.stage, split);
    this.scene = this.world.scene;
    this.models = race.entries.map((e) => racer(e.livery));
    this.wheels = new Wheels(race.entries.map((e) => e.car.tyre));
    this.dust = new Particles(split ? 260 : 420);
    this.shade = new GroundShade(race.entries.length, 2.5, 6.2);
    const shine = skyCube(ctx.stage.renderer, this.world.sky, this.world.look.land[0]);
    this.scene.userData.free = [shine];
    for (const m of this.models) m.paint.envMap = shine.texture;
    this.scene.add(this.shade.mesh, ...this.models.map((m) => m.root), this.wheels.mesh, this.marks.mesh, this.dust.points, this.sparks.points);
    const n = race.entries.length * FIELDS;
    this.was = new Float64Array(n);
    this.now = new Float64Array(n);
    this.at = new Float64Array(n);
    this.pose(this.now);
    this.was.set(this.now);
    for (const [i] of launch.seats.entries()) {
      const me = race.you(i)!;
      this.views.push({
        me, hud: new Hud(ctx.hud, race, me, split ? (i ? "b" : "a") : ""), input: i === 0 ? ctx.input : this.second!, camera: new THREE.PerspectiveCamera(66, 1, 0.12, 2400),
        yaw: me.car.yaw, y: race.track.ground(me.car.x, me.car.z), shake: 0, kick: 0, sway: 0, cam: launch.cam ?? 0, guide: launch.guide ? 1 : 0, hush: 9, said: new Set(), stand: 0,
      });
    }
    this.camera = this.views[0].camera;
    if (launch.setup.kind === "trial") {
      this.ghostPath = ctx.loadGhost();
      if (this.ghostPath) {
        this.ghost = racer(launch.seats[0].livery, true);
        this.scene.add(this.ghost.root);
      }
    }
    const hz = { skiff: 235, cutter: 340, clipper: 455 }[launch.setup.cls];
    for (let i = 0; i < 2; i++) this.engines.push({ voice: ctx.audio.engineVoice(), hz: hz * (split || !i ? 1 : 0.96) });
    this.squeal = ctx.audio.noiseVoice("bandpass", 900, 5);
    this.wind = ctx.audio.noiseVoice("lowpass", 400);
    this.rumble = ctx.audio.noiseVoice("lowpass", 140, 2);
    launch.room?.attach(race);
    // On-screen buttons only for what this car leaves to the driver
    const { aids, spec } = this.views[0].me.car;
    ctx.hud.classList.toggle("no-gears", aids.gears);
    ctx.hud.classList.toggle("no-wing", aids.flap || !spec.flap);
    ctx.hud.classList.toggle("no-boost", !spec.hybrid);
    ctx.hud.classList.toggle("no-pit", !race.lane);
    this.lifts = race.entries.map(() => 0);
  }

  /** How far each car is up on its jacks */
  private readonly lifts: number[];

  /** Each press asks for the next kind of tyre, and the last one calls it off */
  private callIn(v: View): void {
    const { me } = v, { race, ctx } = this;
    if (!race.lane || me.pit || me.finish !== null) return void (race.lane || v.hud.tell("No stops in this race."));
    // First what the pit wall would fit, then the others, then none
    const best = tyreToFit(race.setup, race.setup.laps - me.lap - 1), dry: TyreId[] = ["soft", "medium", "hard"], at = dry.indexOf(best);
    const all: (TyreId | null)[] = at < 0 ? [best, null] : [...dry.slice(at), ...dry.slice(0, at), null];
    me.box = me.box ? all[(all.indexOf(me.box) + 1) % all.length] : best;
    ctx.audio.tone({ from: me.box ? 620 : 400, dur: 0.1, level: 0.1, type: "square" });
    v.hud.tell(me.box ? `${TYRES[me.box].name}s ready. ${me.lap + 1 >= race.setup.laps ? "But this is the last lap." : `Pit lane is on the ${race.lane.side > 0 ? "left" : "right"}, after the last corner.`}` : "Copy, staying out.");
  }

  /** What a good engineer would say, and only when it matters */
  private advise(v: View, dt: number): void {
    const { race } = this, e = v.me, { car } = e, left = race.setup.laps - e.lap - 1, worn = Math.max(...car.wear);
    v.hush -= dt;
    if (v.hush > 0 || race.phase !== "racing" || e.finish !== null || e.out || e.pit || e.lap < 0 || race.entries.length < 2) return;
    const say = (id: string, text: string) => {
      if (v.said.has(id)) return false;
      v.said.add(id);
      v.hush = 11;
      v.hud.tell(text);
      this.ctx.audio.burst({ freq: 2200, to: 1500, dur: 0.07, level: 0.1 });
      return true;
    };
    const order = race.standings, ahead = order[e.place - 2], behind = order[e.place], gap = (o: Entry) => Math.abs(o.seen.dist - e.seen.dist) / Math.max(20, car.speed);
    if (race.lane && !e.box && left > 0) {
      if (car.wing > 0.55 && say(`wing${e.stops}`, "Front wing's gone. Box for a new one.")) return;
      if (worn > 0.66 && left > 1 && say(`tyres${e.stops}`, "Those tyres are nearly done. Think about a stop.")) return;
    } else if (worn > 0.8 && say(`worn${e.stops}`, "Tyres are going. Be gentle with them.")) return;
    if (left === 0 && ahead && gap(ahead) < 1.5 && say("last", `Last lap. ${ahead.name} is right there.`)) return;
    if (left === 0 && e.place === 1 && say("lead", "Last lap, and you lead. Bring it home.")) return;
    if (ahead?.pit && say(`stop${ahead.id}${ahead.stops}`, `${ahead.name} is in the pits. Push now.`)) return;
    if (car.spec.hybrid && car.battery > 0.97 && e.lap > 0 && say(`full${e.lap}`, "Battery's full. Use it on the straight.")) return;
    if (behind && gap(behind) < 0.7 && say(`behind${behind.id}`, `${behind.name} is on your tail.`)) return;
    if (ahead && gap(ahead) < 0.9 && car.tow < 0.9) say(`tow${ahead.id}`, "Stay in the slipstream, then pull out.");
  }

  private pose(into: Float64Array): void {
    this.race.entries.forEach(({ car }, i) => {
      const o = i * FIELDS;
      into[o] = car.x; into[o + 1] = car.z; into[o + 2] = car.yaw; into[o + 3] = car.heave; into[o + 4] = car.pitch; into[o + 5] = car.roll; into[o + 6] = car.steer;
      for (let j = 0; j < 4; j++) into[o + 7 + j] = car.angle[j];
    });
  }

  frame(dt: number): void {
    const { race, ctx } = this;
    this.t += dt;
    for (const v of this.views) {
      const e = v.me;
      if (race.phase !== "done" && e.finish === null && !e.out) readControls(v.input, e.input);
      if (v.input.take("reset") && race.phase === "racing") race.recover(e);
      if (v.input.take("pit")) this.callIn(v);
      if (v.input.take("camera")) v.cam = (v.cam + 1) % CAMS.length;
    }
    this.launch.room?.receive(race, dt);
    const a = this.clock.advance(dt, (h) => {
      this.was.set(this.now);
      race.step(h);
      this.pose(this.now);
      this.record();
    });
    for (let i = 0; i < this.at.length; i++) this.at[i] = i % FIELDS === 2 ? this.was[i] + wrapAngle(this.now[i] - this.was[i]) * a : lerp(this.was[i], this.now[i], a);
    this.launch.room?.send(race, dt);
    for (const e of race.events.splice(0)) this.hear(e);
    this.place(dt);
    this.moveGhost();
    this.effects(dt);
    for (const v of this.views) {
      this.follow(v, dt);
      v.hud.update(dt);
      this.advise(v, dt);
    }
    const c = this.models[this.views[0].me.id].root.position;
    if (this.views.length > 1) c.clone().add(this.models[this.views[1].me.id].root.position).multiplyScalar(0.5);
    this.world.update(dt, c.x, c.y, c.z);
    const at = this.crewAt, near = this.views[0].me, mind = at?.pit ? at : near.pit || near.box ? near : at;
    this.crewIn = damp(this.crewIn, at?.pit?.stage === "stop" && at.pit.held < at.pit.needs - 0.2 ? 1 : 0, 9, dt);
    if (race.lane) this.world.crew(mind ? boxOf(mind.id) : boxOf(near.id), this.crewIn, this.t, near.box !== null && fromLine(race.track, near.car.s) > PIT_IN - 420);
    if (this.views.length === 1) this.world.view(this.camera, this.vel(this.views[0].me), this.views[0].guide, this.views[0].me.car.speed, this.views[0].me.car.s, ctx.stage.renderer.domElement.height);
    const px = ctx.stage.renderer.domElement.height * (this.views.length > 1 && ctx.stage.aspect <= 1.2 ? 0.5 : 1);
    this.dust.update(dt, px);
    this.sparks.update(dt, px);
    this.sounds();
    if (race.phase === "done" && this.ended >= 0) {
      this.ended += dt;
      if (this.ended > 2.2) {
        this.ended = -1;
        if (this.bestPath.length) ctx.saveGhost(this.bestPath);
        finishRace(ctx, this.launch, race);
      }
    }
  }

  private vel(e: Entry): THREE.Vector3 {
    return this.tmp.set(e.car.vx, 0, e.car.vz);
  }

  private hear(e: RaceEvent): void {
    const { audio } = this.ctx, all = (text: string, tone = "", s?: number) => this.views.forEach((v) => v.hud.say(text, tone, s));
    const mine = (x: Entry) => this.views.find((v) => v.me === x);
    switch (e.type) {
      case "light":
        this.world.lights(e.n);
        audio.tone({ from: 392, dur: 0.14, level: 0.14, type: "triangle" });
        break;
      case "go":
        this.world.lights(0);
        audio.tone({ from: 784, dur: 0.5, level: 0.2, type: "triangle" });
        all("Go", "go", 0.9);
        break;
      case "lap": {
        const v = mine(e.entry);
        if (!v || this.launch.setup.laps === e.entry.laps.length) break;
        const left = this.launch.setup.laps - e.entry.laps.length;
        v.hud.say(e.best && e.entry.laps.length > 1 ? `Fastest lap ${formatTime(e.time)}` : formatTime(e.time), e.best ? "good" : "");
        if (left === 1) v.hud.say("Last lap", "warn");
        audio.tone({ from: 660, dur: 0.2, level: 0.1, type: "triangle" });
        break;
      }
      case "warning": mine(e.entry)?.hud.say(this.launch.setup.kind === "trial" ? "Off the road: this lap won't count" : e.left ? `Track limits: ${e.left} warnings left` : "Track limits: next one costs 3 seconds", "warn"); break;
      case "penalty": mine(e.entry)?.hud.say(`${e.seconds} second penalty`, "bad"); break;
      case "knockout": all(mine(e.entry) ? "You're out" : `${e.entry.name} is out`, mine(e.entry) ? "bad" : "warn"); break;
      case "finish": {
        const v = mine(e.entry);
        if (!v) break;
        v.hud.say(this.race.entries.length > 1 ? "Chequered flag" : "Finished", "good", 3);
        for (const [i, n] of [0, 4, 7, 12].entries()) audio.tone({ from: 523 * 2 ** (n / 12), dur: 0.5, level: 0.12, type: "triangle", delay: i * 0.09 });
        break;
      }
      case "pit": {
        const v = mine(e.entry);
        if (e.stage === "out" && e.entry.pit) this.wheels.tyre(e.entry.id, e.entry.car.tyre);
        if (e.stage === "stop") this.crewAt = v ? e.entry : this.crewAt?.pit ? this.crewAt : e.entry;
        if (!v) break;
        if (e.stage === "in") audio.tone({ from: 300, to: 220, dur: 0.25, level: 0.14, type: "square" });
        // Four guns, off and on again
        if (e.stage === "stop") for (let i = 0; i < 8; i++) audio.burst({ freq: 2600 + (i % 3) * 300, to: 1700, dur: 0.16, level: 0.2, delay: 0.3 + (i % 4) * 0.06 + (i > 3 ? 1.1 : 0) });
        if (e.stage === "out" && e.entry.pit) audio.tone({ from: 880, dur: 0.3, level: 0.18, type: "triangle" });
        break;
      }
      case "recover": if (mine(e.entry)) audio.burst({ freq: 900, to: 200, dur: 0.25, level: 0.2 });
    }
  }

  /** Puts every car on the lie of the land */
  private place(dt: number): void {
    const t = this.race.track;
    this.race.entries.forEach((e, i) => {
      const o = i * FIELDS, P = this.at, m = this.models[i], x = P[o], z = P[o + 1], yaw = P[o + 2], sn = Math.sin(yaw), cs = Math.cos(yaw), y = t.ground(x, z);
      const up = (t.ground(x + sn * 1.6, z + cs * 1.6) - t.ground(x - sn * 1.6, z - cs * 1.6)) / 3.2, tilt = (t.ground(x + cs, z - sn) - t.ground(x - cs, z + sn)) / 2;
      m.root.position.set(x, y + 0.03 + (this.lifts[i] = lifted(this.lifts[i], e.pit, dt)), z);
      m.root.rotation.set(-Math.atan(up), yaw, Math.atan(tilt), "YXZ");
      m.root.updateMatrixWorld(true);
      m.body.position.y = P[o + 3];
      // Leans a little more than it does: from behind, the true angles of so stiff a car can't be seen
      m.body.rotation.set(P[o + 4] * 1.9, 0, P[o + 5] * 2.4);
      this.shade.place(i, m.root);
      for (let j = 0; j < 4; j++) this.wheels.set(i * 4 + j, m.root, HUBS[j][0], 0.34, HUBS[j][1], j < 2 ? P[o + 6] : 0, P[o + 7 + j], j > 1);
      const { car } = e;
      m.flap.rotation.x = damp(m.flap.rotation.x, car.flap ? 0.12 : -0.62, 14, dt);
      m.nose.visible = car.wing < 0.55;
      m.glow.color.set(car.brake > 0.1 ? 0xff3a22 : this.race.setup.wet > 0.3 && Math.floor(this.t * 6) % 2 ? 0xd02a18 : 0x5a1210);
      // Just put back on the road: it blinks, and can't be touched
      m.root.visible = e.ghost <= 0 || Math.floor(this.t * 9) % 2 === 0;
    });
    this.wheels.mesh.instanceMatrix.needsUpdate = true;
    this.shade.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Whose stop the crew is working on, and how far round the car they have come */
  private crewAt: Entry | null = null;
  private crewIn = 0;

  private effects(dt: number): void {
    const { race, dust } = this, wet = race.setup.wet, t = race.track, half = t.spec.half, look = this.world.look;
    this.spray += dt;
    const go = this.spray > 0.03;
    if (go) this.spray = 0;
    const eye = this.camera.position;
    race.entries.forEach((e, i) => {
      const { car } = e, seat = e.kind === "you";
      if (car.strike > 0) {
        if (car.strike > 0.3 && wet < 0.3) for (let q = 0; q < 5; q++) this.sparks.emit(car.x, t.ground(car.x, car.z) + 0.1, car.z, car.vx * 0.7 + (Math.random() - 0.5) * 4, 1 + Math.random() * 2, car.vz * 0.7 + (Math.random() - 0.5) * 4, { color: 0xffb04a, size: 0.09, life: 0.35, gravity: -9 });
        car.strike = 0;
      }
      if (car.impact > 0) {
        const v = this.views.find((w) => w.me === e);
        if (v && car.impact > 1.5) {
          v.shake = Math.min(1, v.shake + car.impact * 0.06);
          this.ctx.audio.burst({ freq: 800, to: 90, dur: 0.28, level: Math.min(0.7, car.impact * 0.06) });
        }
        if (car.impact > 6) for (let q = 0; q < 9; q++) this.sparks.emit(car.x, t.ground(car.x, car.z) + 0.4, car.z, car.vx * 0.5 + (Math.random() - 0.5) * 9, 1 + Math.random() * 4, car.vz * 0.5 + (Math.random() - 0.5) * 9, { color: 0xffc46a, size: 0.12, life: 0.5, gravity: -9 });
        car.impact = 0;
      }
      if (!go || (car.x - eye.x) ** 2 + (car.z - eye.z) ** 2 > 130 ** 2) return;
      const sn = Math.sin(car.yaw), cs = Math.cos(car.yaw);
      for (let w = seat ? 0 : 2; w < 4; w++) {
        const [lx, lz] = HUBS[w], x = car.x + sn * lz + cs * lx, z = car.z + cs * lz - sn * lx, y = t.ground(x, z), off = Math.abs(car.lat + lx) > half + 1.1;
        const slip = car.slide[w], hot = clamp01((slip - 1.35) * 0.9) * clamp01(car.speed / 12);
        this.marks.lay(i * 4 + w, off || wet > 0.3 || race.setup.road === "ice" ? 0 : hot, x, y, z, cs, -sn, 0.05);
        if (off && car.speed > 6 && Math.random() < 0.6) dust.emit(x, y + 0.1, z, car.vx * 0.25, 1 + Math.random(), car.vz * 0.25, { color: look.runoff, size: 0.5, grow: 2.6, life: 0.7, opacity: 0.4 });
        else if (wet > 0.3 && w > 1 && car.speed > 12) dust.emit(x, y + 0.2, z, car.vx * 0.45 + (Math.random() - 0.5), 1.6 + car.speed * 0.035, car.vz * 0.45, { color: look.night ? 0x8fa4c4 : 0xd5dee2, size: 0.4, grow: 3.4, life: 0.55, opacity: 0.1 + clamp01(car.speed / 80) * 0.14 });
        else if (hot > 0.25 && wet < 0.3 && Math.random() < hot) dust.emit(x, y + 0.15, z, car.vx * 0.15, 0.7, car.vz * 0.15, { color: 0xe9ebe8, size: 0.4, grow: 2.2, life: 0.8, opacity: 0.22 });
      }
    });
  }

  private follow(v: View, dt: number): void {
    const { camera } = v, { car } = v.me, t = this.race.track, root = this.models[v.me.id].root, p = root.position, yaw = this.at[v.me.id * FIELDS + 2], fast = clamp01(car.speed / 90), kind = CAMS[v.cam];
    const s = this.ctx.settings.shake ? 1 : 0;
    v.shake = damp(v.shake, 0, 7, dt);
    const buzz = s * (v.shake * 0.2 + fast * fast * 0.012 + (car.onKerb ? 0.018 * fast : 0) + (car.off > 1 ? 0.03 * clamp01(car.speed / 20) : 0));
    const jx = Math.sin(this.t * 71) * buzz, jy = Math.sin(this.t * 83) * buzz;
    v.kick = damp(v.kick, clamp(car.gz, -3, 1.5), 5, dt);
    v.sway = damp(v.sway, clamp(car.gx, -3.5, 3.5), 4, dt);
    const portrait = camera.aspect < 1 ? 16 : 0;
    if (kind === "driver") {
      const body = this.models[v.me.id].body;
      body.updateMatrixWorld(true);
      camera.position.set(0, 1.08, -0.42).applyMatrix4(body.matrixWorld);
      camera.position.y += jy * 0.5;
      this.look.set(car.steer * 9 - car.gx * 0.05, 0.86 + v.kick * 0.03, 12).applyMatrix4(root.matrixWorld);
      camera.up.set(0, 1, 0);
      camera.lookAt(this.look);
      camera.rotateZ(clamp(-car.gx * 0.006, -0.03, 0.03));
      camera.fov = damp(camera.fov, lerp(70, 82, fast) + portrait, 4, dt);
    } else {
      // Behind the way it is going more than the way it points, so a slide shows as a slide
      const course = car.speed > 5 ? Math.atan2(car.vx, car.vz) : yaw, want = yaw + wrapAngle(course - yaw) * 0.55;
      v.yaw = wrapAngle(v.yaw + wrapAngle(want - v.yaw) * (1 - Math.exp(-dt * lerp(7, 13, fast))));
      v.y = damp(v.y, p.y, 16, dt);
      v.stand = damp(v.stand, v.me.pit && v.me.pit.stage !== "out" && car.speed < 9 ? 1 : 0, 2.6, dt);
      const far = kind === "far", back = (far ? 7.6 : 5.5) + v.stand * 2.6 - v.kick * 0.22 + fast * 0.5, high = (far ? 2.9 : 1.85) + v.stand * 1.5;
      // Thrown a little to the outside of the bend, so grip can be seen as well as steered
      const out = v.sway * -0.09, x = p.x - Math.sin(v.yaw) * back + Math.cos(v.yaw) * out, z = p.z - Math.cos(v.yaw) * back - Math.sin(v.yaw) * out;
      camera.position.set(x + jx, Math.max(v.y + high, t.ground(x, z) + 0.9) + jy, z);
      this.look.set(p.x + Math.sin(v.yaw) * 6, v.y + (far ? 0.9 : 0.95), p.z + Math.cos(v.yaw) * 6);
      camera.up.copy(UP);
      camera.lookAt(this.look);
      camera.rotateZ(v.sway * -0.0065);
      camera.fov = damp(camera.fov, lerp(58, 78, fast) + portrait, 4, dt);
    }
    camera.updateProjectionMatrix();
  }

  private sounds(): void {
    const { race, views } = this, one = views[0].me.car;
    const voice = (i: number, car: typeof one, level: number, bend = 1) => this.engines[i].voice.set(level * (0.1 + car.throttle * 0.1), this.engines[i].hz * car.revs * bend, clamp01(car.throttle * 0.55 + car.revs * 0.4));
    voice(0, one, views.length > 1 ? 0.75 : 1);
    if (views.length > 1) voice(1, views[1].me.car, 0.75);
    else {
      // The closest rival, bent by its speed towards or away from you
      let best: Entry | null = null, d = 70;
      for (const e of race.entries) {
        const q = e === views[0].me ? Infinity : Math.hypot(e.car.x - one.x, e.car.z - one.z);
        if (q < d) (d = q), (best = e);
      }
      if (best) {
        const { car } = best, away = ((car.x - one.x) * (car.vx - one.vx) + (car.z - one.z) * (car.vz - one.vz)) / Math.max(1, d);
        voice(1, car, 0.55 * (1 - d / 70) ** 1.5, 343 / (343 + clamp(away, -90, 90)));
      } else this.engines[1].voice.set(0);
    }
    const slip = Math.max(...one.slide), roll = clamp01(one.speed / 60), dry = race.setup.wet < 0.3 && race.setup.road !== "ice" && one.off < 2;
    this.squeal.set(dry ? clamp01((slip - 1.05) * 1.3) * 0.2 * clamp01(one.speed / 10) : 0, 780 + clamp01(slip - 1) * 420);
    this.wind.set(roll * roll * 0.3 + race.setup.wet * 0.08, 300 + roll * 1300 + race.setup.wet * 900);
    this.rumble.set(one.onKerb ? 0.42 * roll : one.off > 1 ? 0.34 * roll : race.setup.road === "brick" ? 0.16 * roll : 0, one.onKerb ? 95 + one.speed * 2.2 : 150);
  }

  // ── The ghost: ten places a second of the best lap, time trials only ──────────

  private tick = 0;
  private record(): void {
    const { race } = this, e = this.views[0]?.me;
    if (race.setup.kind !== "trial" || !e || e.lap < 0 || ++this.tick % 24) return;
    if (this.lapNo !== e.lap) {
      const t = e.laps[e.laps.length - 1];
      if (this.lapNo >= 0 && t === e.best && t < (this.ghostPath?.[0] ?? Infinity)) this.bestPath = [Math.round(t * 1000) / 1000, ...this.lapPath];
      this.lapNo = e.lap;
      this.lapPath = [];
    }
    if (e.finish === null) this.lapPath.push(Math.round(e.car.x * 100) / 100, Math.round(e.car.z * 100) / 100, Math.round(e.car.yaw * 1000) / 1000);
  }
  private lapNo = -1;

  private moveGhost(): void {
    const g = this.ghost, path = this.ghostPath, me = this.views[0].me;
    if (!g || !path) return;
    const f = (this.race.time - me.lapFrom) * 10, i = Math.floor(f), o = 1 + i * 3;
    g.root.visible = me.lap >= 0 && me.finish === null && i >= 0 && o + 5 < path.length;
    if (!g.root.visible) return;
    const u = f - i, x = lerp(path[o], path[o + 3], u), z = lerp(path[o + 1], path[o + 4], u);
    g.root.position.set(x, this.race.track.ground(x, z) + 0.03, z);
    g.root.rotation.set(0, path[o + 2] + wrapAngle(path[o + 5] - path[o + 2]) * u, 0);
    g.root.visible = Math.hypot(x - me.car.x, z - me.car.z) > 3.2;
  }

  resize(aspect: number): void {
    const n = this.views.length;
    for (const v of this.views) {
      v.camera.aspect = n === 1 ? aspect : aspect > 1.2 ? aspect / 2 : aspect * 2;
      v.camera.updateProjectionMatrix();
    }
    this.ctx.hud.classList.toggle("stacked", n > 1 && aspect <= 1.2);
  }

  /** Two people: the same world drawn twice, side by side on a wide screen and one above the other on a tall one */
  draw(r: THREE.WebGLRenderer): void {
    if (this.views.length === 1) return void r.render(this.scene, this.camera);
    const size = r.getSize(new THREE.Vector2()), wide = size.x / size.y > 1.2;
    r.setScissorTest(true);
    this.views.forEach((v, i) => {
      const w = wide ? size.x / 2 : size.x, h = wide ? size.y : size.y / 2, x = wide ? i * w : 0, y = wide ? 0 : (1 - i) * h;
      r.setViewport(x, y, w, h);
      r.setScissor(x, y, w, h);
      this.world.view(v.camera, this.vel(v.me), v.guide, v.me.car.speed, v.me.car.s, h);
      // The second view can use the first one's shadows
      r.shadowMap.autoUpdate = !i;
      r.render(this.scene, v.camera);
    });
    r.shadowMap.autoUpdate = true;
    r.setScissorTest(false);
    r.setViewport(0, 0, size.x, size.y);
  }

  dispose(): void {
    for (const e of this.engines) e.voice.stop();
    this.squeal.stop();
    this.wind.stop();
    this.rumble.stop();
    this.second?.dispose();
    this.ctx.input.lent = [];
    this.launch.room?.detach();
    disposeScene(this.scene);
  }
}

export default { create: (ctx, level) => new RaceSession(ctx, (ctx.custom as Launch | undefined) ?? careerLaunch(ctx, level)) } satisfies GameModule;
