import * as THREE from "three";
import { formatTime } from "../../app/dom.ts";
import { keyName } from "../../engine/input.ts";
import { GroundShade } from "../../engine/kit.ts";
import { FixedStep } from "../../engine/loop.ts";
import { Marks } from "../../engine/marks.ts";
import { clamp, clamp01, damp, lerp, wrapAngle } from "../../engine/math.ts";
import { disposeScene } from "../../engine/stage.ts";
import { Particles } from "../../engine/world.ts";
import { services } from "../../services/index.ts";
import type { GameContext, GameModule, GameSession } from "../types.ts";
import { ordinal } from "../gp/setup.ts";
import { carBody, Wheels, type CarBody } from "./body.ts";
import { CAR_HZ } from "./car.ts";
import type { DuelRun } from "./events.ts";
import { Hud } from "./hud.ts";
import { finish, setUp } from "./launch.ts";
import { Film } from "./post.ts";
import { keep, profile } from "./profile.ts";
import type { Entry, Race, RaceEvent } from "./race.ts";
import { glowTex } from "./textures.ts";
import { LAMPS, World } from "./world.ts";

/** x, z, yaw, heave, pitch, roll, steer, four wheel turns */
const FIELDS = 11;
const CAMS = ["close", "far", "bonnet"] as const;
const UP = new THREE.Vector3(0, 1, 0);

class RoadRace implements GameSession {
  readonly scene: THREE.Scene;
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.15, 3000);
  readonly race: Race;
  private readonly ctx: GameContext;
  private readonly duel: DuelRun | null;
  private readonly clock = new FixedStep(CAR_HZ);
  private readonly world: World;
  private readonly film: Film | null;
  private readonly bodies: CarBody[];
  private readonly wheels: Wheels;
  private readonly shade: GroundShade;
  private readonly marks = new Marks(900);
  private readonly smoke = new Particles(520);
  private readonly fire = new Particles(150, true);
  private readonly glow: THREE.Points;
  private readonly beams: THREE.InstancedMesh | null = null;
  private readonly hud: Hud;
  private readonly was: Float64Array;
  private readonly now: Float64Array;
  private readonly at: Float64Array;
  private readonly look = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly mirror: { rt: THREE.WebGLCubeRenderTarget; cam: THREE.CubeCamera; face: number } | null = null;
  private cam: number;
  private yaw: number;
  private y: number;
  private kick = 0;
  private sway = 0;
  private shake = 0;
  private lift = 0;
  private t = 0;
  private ended = 0;
  private puff = 0;
  private guide: number;
  private guided: Float64Array | null = null;
  private winding = false;
  private told = 0;
  /** Standing still to take a picture: where the camera is round the car */
  private photo: { turn: number; up: number; back: number; shoot: boolean } | null = null;
  private readonly engine;
  private readonly other;
  private readonly intake;
  private readonly whistle;
  private readonly squeal;
  private readonly wind;
  private readonly rumble;
  private readonly off: (() => void)[] = [];

  constructor(ctx: GameContext, level: number) {
    this.ctx = ctx;
    const me = services.identity.current().name, { race, duel } = setUp(ctx, level, me || "You"), p = profile(ctx.save);
    this.race = race;
    this.duel = duel;
    this.cam = p.cam;
    this.guide = p.guide ? 1 : 0;
    const world = (this.world = new World(race.track, race.event, race.length, ctx.stage));
    this.scene = world.scene;
    this.film = ctx.stage.tier === "low" ? null : new Film(4);
    this.bodies = race.entries.map((e) => carBody(e.car.spec, e.paint, e.finishing));
    this.wheels = new Wheels(race.entries.map((e) => e.car.spec));
    this.shade = new GroundShade(race.entries.length, 2.5, 5.4);
    const n = race.entries.length;
    this.glow = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ map: glowTex(), size: 1.5, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    for (const k of ["position", "color"]) this.glow.geometry.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage));
    this.glow.frustumCulled = false;
    if (world.hour.dark > 0.5) {
      // The light rivals throw on the road ahead of them
      const g = new THREE.PlaneGeometry(9, 26, 1, 5).rotateX(-Math.PI / 2).translate(0, 0.07, 15.5);
      this.beams = new THREE.InstancedMesh(g, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
        vertexShader: "varying vec2 q; void main(){ q = uv; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }",
        fragmentShader: "varying vec2 q; void main(){ float x = abs(q.x - 0.5) * 2.0, y = 1.0 - q.y, w = mix(0.3, 1.0, y); float a = (1.0 - smoothstep(0.35 * w, w, x)) * smoothstep(0.0, 0.12, y) * pow(1.0 - y, 1.4); gl_FragColor = vec4(vec3(1.0, 0.9, 0.74) * a * 0.16, 1.0); }",
      }), n);
      this.beams.frustumCulled = false;
      this.scene.add(this.beams);
    }
    this.scene.add(this.shade.mesh, this.marks.mesh, ...this.bodies.map((b) => b.root), this.wheels.root, this.smoke.points, this.fire.points, this.glow);
    if (ctx.stage.tier === "high") {
      const rt = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
      this.mirror = { rt, cam: new THREE.CubeCamera(0.5, 500, rt), face: 0 };
      const { u } = this.bodies[race.me.id];
      u.uLive.value = rt.texture;
    }
    this.was = new Float64Array(n * FIELDS);
    this.now = new Float64Array(n * FIELDS);
    this.at = new Float64Array(n * FIELDS);
    this.pose(this.now);
    this.was.set(this.now);
    this.yaw = race.me.car.yaw;
    this.y = race.track.ground(race.me.car.x, race.me.car.z);
    this.hud = new Hud(ctx.hud, race, ctx.touch ? "the button" : keyName(ctx.input.bindings.reset[0]));
    const { audio } = ctx;
    this.engine = audio.engineVoice();
    this.other = audio.engineVoice();
    this.intake = audio.noiseVoice("bandpass", 500, 1.2);
    this.whistle = audio.noiseVoice("bandpass", 5200, 26);
    this.squeal = audio.noiseVoice("bandpass", 900, 6);
    this.wind = audio.noiseVoice("lowpass", 400);
    this.rumble = audio.noiseVoice("lowpass", 140, 2);
    ctx.hud.classList.toggle("no-gears", race.me.car.help.gears);
    this.world.lights(0);
    if (race.held) this.hud.say(`Held back from ${race.held.is} to ${race.held.to}`, "warn", 3);
    const drag = (e: PointerEvent) => {
      if (!this.photo || !e.buttons) return;
      this.photo.turn -= e.movementX * 0.006;
      this.photo.up = clamp(this.photo.up + e.movementY * 0.005, 0.03, 1.3);
    };
    addEventListener("pointermove", drag);
    this.off.push(() => removeEventListener("pointermove", drag));
  }

  private pose(into: Float64Array): void {
    this.race.entries.forEach(({ car }, i) => {
      const o = i * FIELDS;
      into[o] = car.x; into[o + 1] = car.z; into[o + 2] = car.yaw; into[o + 3] = car.heave; into[o + 4] = car.pitch; into[o + 5] = car.roll; into[o + 6] = car.steer;
      for (let j = 0; j < 4; j++) into[o + 7 + j] = car.turn[j];
    });
  }

  frame(dt: number): void {
    const { race, ctx, clock } = this, { input } = ctx;
    this.t += dt;
    if (input.take("pit") && race.phase === "racing") this.photo = this.photo ? null : { turn: this.yaw + Math.PI + 0.6, up: 0.22, back: 6.5, shoot: false };
    if (this.photo) return this.pictures(dt);
    if (input.take("camera")) {
      this.cam = (this.cam + 1) % CAMS.length;
      keep(ctx.save, { cam: this.cam });
    }
    if (race.phase !== "done") race.read(input);
    input.take("reset");
    const back = race.phase === "racing" && input.value("reset") > 0.4 && race.past > 0.1;
    race.wind(back, dt);
    if (back !== this.winding) {
      this.winding = back;
      if (back) this.hud.close(0, true);
      ctx.audio.tone({ from: back ? 900 : 300, to: back ? 260 : 700, dur: 0.22, level: 0.12, type: "triangle" });
      clock.reset();
    }
    let a = 1;
    if (back) {
      this.pose(this.now);
      // From one kept picture to the next, without the jumps between them
      const k = 1 - Math.exp(-dt * 30);
      for (let i = 0; i < this.at.length; i++) this.at[i] = i % FIELDS === 2 ? wrapAngle(this.at[i] + wrapAngle(this.now[i] - this.at[i]) * k) : i % FIELDS > 6 ? this.now[i] : lerp(this.at[i], this.now[i], k);
      this.was.set(this.now);
    } else {
      a = clock.advance(dt, (step) => {
        this.was.set(this.now);
        race.step(step);
        this.pose(this.now);
      });
      for (let i = 0; i < this.at.length; i++) {
        const f = i % FIELDS, d = this.now[i] - this.was[i];
        this.at[i] = f === 2 ? this.was[i] + wrapAngle(d) * a : f > 6 && Math.abs(d) > 100 ? this.now[i] : this.was[i] + d * a;
      }
    }
    for (const e of race.events.splice(0)) this.hear(e);
    if (race.guide !== this.guided) this.world.guide((this.guided = race.guide));
    this.place(dt);
    if (!back) this.effects(dt);
    this.follow(dt);
    this.surroundings(dt);
    this.hud.update(dt, back);
    this.advise(dt);
    this.sounds();
    if (race.phase === "done" && this.ended >= 0 && (this.ended += dt) > 3) {
      this.ended = -1;
      finish(ctx, race, this.duel);
    }
  }

  private surroundings(dt: number): void {
    const { race, camera } = this, { car } = race.me, p = this.bodies[race.me.id].root.position, px = this.ctx.stage.renderer.domElement.height;
    this.world.update(dt, { x: p.x, y: p.y, z: p.z, vx: car.vx, vz: car.vz, yaw: this.at[race.me.id * FIELDS + 2], s: car.s, speed: car.speed, wet: race.road.wet, guide: race.phase === "done" ? 0 : this.guide, camera, lamp: 1 });
    this.smoke.update(dt, px);
    this.fire.update(dt, px);
    const { film } = this;
    if (!film) return;
    const fast = clamp01((car.speed - 22) / 55), { look } = film;
    look.rush = damp(look.rush, this.photo ? 0.12 : fast * fast * (this.ctx.settings.shake ? 1 : 0.35), 5, dt);
    look.rewind = damp(look.rewind, this.winding ? 1 : 0, 10, dt);
    look.exposure = this.world.exposure;
    look.time = this.t % 60;
    look.glare = lerp(0.045, 0.1, this.world.hour.dark) + race.road.wet * 0.02;
    // The rush runs out from where the car is going, not from the middle of the picture
    this.tmp.set(p.x + car.vx * 3, p.y + 1, p.z + car.vz * 3).project(camera);
    if (this.tmp.z < 1 && car.speed > 6) look.at.set(damp(look.at.x, clamp(this.tmp.x * 0.5 + 0.5, 0.2, 0.8), 6, dt), damp(look.at.y, clamp(this.tmp.y * 0.5 + 0.5, 0.3, 0.8), 6, dt));
  }

  /** Time stands still; the keys and the mouse walk the camera round the car */
  private pictures(dt: number): void {
    const p = this.photo!, { input } = this.ctx, { camera } = this, root = this.bodies[this.race.me.id].root.position;
    p.turn += (input.value("right") - input.value("left")) * dt * 1.3;
    p.back = clamp(p.back + (input.value("down") - input.value("up")) * dt * 6, 2.6, 22);
    if (input.take("gearUp")) p.up = Math.min(1.3, p.up + 0.1);
    if (input.take("gearDown")) p.up = Math.max(0.03, p.up - 0.1);
    if (input.take("act")) p.shoot = true;
    this.hud.root.classList.add("away");
    this.hud.tell("");
    const flat = Math.cos(p.up) * p.back;
    camera.position.set(root.x + Math.sin(p.turn) * flat, root.y + 0.35 + Math.sin(p.up) * p.back, root.z + Math.cos(p.turn) * flat);
    camera.position.y = Math.max(camera.position.y, this.race.track.ground(camera.position.x, camera.position.z) + 0.25);
    camera.up.copy(UP);
    camera.lookAt(root.x, root.y + 0.6, root.z);
    camera.fov = 38;
    camera.updateProjectionMatrix();
    this.surroundings(0);
    for (const v of [this.engine, this.other, this.intake, this.whistle, this.squeal, this.wind, this.rumble]) v.set(0);
    if (!this.framed) this.framed = this.sign();
  }
  private framed: HTMLElement | null = null;
  private sign(): HTMLElement {
    const el = document.createElement("div"), key = (a: "act" | "pit") => keyName(this.ctx.input.bindings[a][0]);
    el.className = "rl-photo";
    el.textContent = `Photo mode. Drag, or steer, to walk round. ${key("act")} saves the picture, ${key("pit")} drives on.`;
    this.ctx.hud.append(el);
    return el;
  }

  private hear(e: RaceEvent): void {
    const { hud, ctx, race } = this, { audio } = ctx;
    switch (e.t) {
      case "beep":
        this.world.lights(4 - e.n);
        audio.tone({ from: 392, dur: 0.16, level: 0.15, type: "triangle" });
        hud.say(String(e.n), "go", 0.75);
        break;
      case "go":
        this.world.lights(-1);
        audio.tone({ from: 784, dur: 0.5, level: 0.2, type: "triangle" });
        hud.say("Go", "go", 0.8);
        break;
      case "lap":
        hud.say(e.best ? `Best lap ${formatTime(e.time)}` : formatTime(e.time), e.best ? "good" : "");
        if (e.left === 1) hud.say("Last lap", "warn");
        audio.tone({ from: 660, dur: 0.2, level: 0.1, type: "triangle" });
        break;
      case "skill":
        hud.skill(e.name, e.points);
        audio.tone({ from: 440 * 2 ** (Math.min(12, e.chain * 2) / 12), dur: 0.16, level: 0.07, type: "triangle" });
        break;
      case "bank":
        hud.close(e.points, true);
        for (const [i, n] of [0, 7, 12].entries()) audio.tone({ from: 587 * 2 ** (n / 12), dur: 0.22, level: 0.06, type: "triangle", delay: i * 0.06 });
        break;
      case "lost":
        hud.close(0, false);
        break;
      case "rain": hud.say("Rain: brake earlier", "warn", 3); break;
      case "finish":
        hud.say(e.place === 1 ? "You win" : `${ordinal(e.place)} place`, e.place <= race.event.pass ? "good" : "warn", 3);
        for (const [i, n] of [0, 4, 7, 12].entries()) audio.tone({ from: 523 * 2 ** (n / 12), dur: 0.5, level: 0.12, type: "triangle", delay: i * 0.09 });
        break;
      case "pass": break;
    }
  }

  /** Said once, when it would help */
  private advise(dt: number): void {
    const { race, hud, ctx } = this, { car } = race.me;
    if (race.phase !== "racing" || race.rewinds || ctx.touch) return void (this.told && hud.tell(""));
    const lost = car.off > 3 || Math.abs(car.angle) > 0.9 || car.scrape > 0;
    if (lost) this.told = 4;
    this.told = Math.max(0, this.told - dt);
    hud.tell(this.told ? `Hold ${keyName(ctx.input.bindings.reset[0])} to rewind` : "");
  }

  /** Puts every car on the lie of the land, on its springs, with its lamps lit */
  private place(dt: number): void {
    const { race, world, glow } = this, t = race.track, dark = world.hour.dark, wet = race.road.wet, lit = dark > 0.2 || wet > 0.25, pos = glow.geometry.getAttribute("position") as THREE.BufferAttribute, col = glow.geometry.getAttribute("color") as THREE.BufferAttribute;
    const near = [...race.entries].sort((a, b) => Math.abs(a.seen.dist - race.me.seen.dist) - Math.abs(b.seen.dist - race.me.seen.dist));
    race.entries.forEach((e, i) => {
      const o = i * FIELDS, P = this.at, m = this.bodies[i], { car } = e, { spec } = car, x = P[o], z = P[o + 1], yaw = P[o + 2], sn = Math.sin(yaw), cs = Math.cos(yaw), y = t.ground(x, z);
      const up = (t.ground(x + sn * 1.4, z + cs * 1.4) - t.ground(x - sn * 1.4, z - cs * 1.4)) / 2.8, tilt = (t.ground(x + cs, z - sn) - t.ground(x - cs, z + sn)) / 2;
      m.root.position.set(x, y, z);
      m.root.rotation.set(-Math.atan(up), yaw, Math.atan(tilt), "YXZ");
      m.root.updateMatrixWorld(true);
      m.body.position.y = P[o + 3];
      m.body.rotation.set(P[o + 4] * 1.35, 0, P[o + 5] * 1.35);
      this.shade.place(i, m.root);
      for (let j = 0; j < 4; j++) this.wheels.set(i, j, m.root.matrixWorld, spec, spec.radius, j < 2 ? P[o + 6] : 0, P[o + 7 + j], car.spin[j]);
      const brake = car.brake > 0.05 && !car.reversing ? 1 : 0;
      m.u.uTail.value = damp(m.u.uTail.value, brake ? 7 : lit ? 1.6 : 0.3, 18, dt);
      m.u.uHead.value = lit ? 3 + dark * 5 : 0.25;
      if (dark > 0.5) world.lampAt(car.s, m.u.uLamp.value);
      m.root.visible = e.ghost <= 0 || Math.floor(this.t * 9) % 2 === 0;
      if (this.beams) this.beams.setMatrixAt(i, e === race.me || e.ghost > 0 ? ZERO : m.root.matrixWorld);
      // Glows show only from the side they shine to
      const cam = this.camera.position, facing = ((cam.x - x) * sn + (cam.z - z) * cs) / Math.max(1, Math.hypot(cam.x - x, cam.z - z)), h = m.shape.head[0], b = m.shape.back[0];
      const head = lit ? Math.max(0, facing) ** 2 * (0.5 + dark) : 0, tail = Math.max(0, -facing) ** 1.5 * (brake ? 1 : lit ? 0.35 : 0) * (0.35 + 0.65 * dark + wet * 0.3);
      for (let k = 0; k < 4; k++) {
        const front = k < 2, side = k & 1 ? -1 : 1, [lx, ly] = front ? h : b;
        this.tmp.set((lx + (front ? 0.16 : 0.2)) * side, ly - 0.02, front ? m.shape.nose - 0.02 : m.shape.tail - 0.06).applyMatrix4(m.body.matrix).applyMatrix4(m.root.matrixWorld);
        pos.setXYZ(i * 4 + k, this.tmp.x, this.tmp.y, this.tmp.z);
        if (front) col.setXYZ(i * 4 + k, head, head * 0.93, head * 0.8);
        else col.setXYZ(i * 4 + k, tail, tail * 0.06, tail * 0.03);
      }
      const rank = near.indexOf(e);
      if (rank < LAMPS) {
        const s = lit ? 1 : 0;
        world.mirror(rank, [x - sn * -m.shape.tail, y + 0.8, z - cs * -m.shape.tail, brake ? 1.5 : s * 0.45], [x + sn * m.shape.nose, y + 0.62, z + cs * m.shape.nose, facing > 0 ? s * (0.5 + dark * 1.6) : 0]);
      }
    });
    pos.needsUpdate = col.needsUpdate = true;
    if (this.beams) this.beams.instanceMatrix.needsUpdate = true;
    this.wheels.done();
    this.shade.mesh.instanceMatrix.needsUpdate = true;
    this.marks.mesh.visible = race.road.wet < 0.5;
  }

  private effects(dt: number): void {
    const { race, smoke, fire, world } = this, wet = race.road.wet, t = race.track, half = t.spec.half, eye = this.camera.position, dim = 1 - world.hour.dark * 0.82;
    this.puff += dt;
    const go = this.puff > 0.025;
    if (go) this.puff = 0;
    const grey = (v: number, warm = 0) => (Math.round(v * dim + warm * 4) << 16) | (Math.round(v * dim) << 8) | Math.round(v * dim * (1 + world.hour.dark * 0.15));
    race.entries.forEach((e, i) => {
      const { car } = e, me = e === race.me, y0 = t.ground(car.x, car.z);
      if (car.scrape > 14 && Math.random() < 0.5) {
        const side = Math.sign(car.lat) * 0.95;
        fire.emit(car.x + Math.cos(car.yaw) * side, y0 + 0.4, car.z - Math.sin(car.yaw) * side, car.vx * 0.8 + (Math.random() - 0.5) * 3, 1 + Math.random() * 2, car.vz * 0.8 + (Math.random() - 0.5) * 3, { color: 0xffa040, size: 0.07, life: 0.4, gravity: 9 });
      }
      if (car.impact > 0) {
        if (me && car.impact > 1.2) {
          this.shake = Math.min(1, this.shake + car.impact * 0.07);
          this.ctx.audio.burst({ freq: 900, to: 90, dur: 0.3, level: Math.min(0.7, car.impact * 0.07) });
        }
        car.impact = 0;
      }
      if (!go || (car.x - eye.x) ** 2 + (car.z - eye.z) ** 2 > 140 ** 2) return;
      const sn = Math.sin(car.yaw), cs = Math.cos(car.yaw);
      if (car.bang > 0 && Math.random() < 0.7) for (const [px, py] of this.bodies[i].shape.pipes) {
        const z = this.bodies[i].shape.tail - 0.1;
        fire.emit(car.x + sn * z + cs * px, y0 + py, car.z + cs * z - sn * px, car.vx - sn * 3, 0, car.vz - cs * 3, { color: Math.random() < 0.5 ? 0xff8a30 : 0x5f86ff, size: 0.2, grow: -1.2, life: 0.09, opacity: 0.9 });
      }
      for (let w = 0; w < 4; w++) {
        const lx = car.hubs[w][0], lz = car.hubs[w][1], x = car.x + sn * lz + cs * lx, z = car.z + cs * lz - sn * lx, y = t.ground(x, z), off = Math.abs(car.lat + lx) > half + 0.9;
        const hot = clamp01((car.slide[w] - 1.15) * 1.1) * clamp01(car.speed / 10 + Math.abs(car.spin[w]) / 60), dry = clamp01(1 - wet * 2.2);
        this.marks.lay(i * 4 + w, off ? 0 : hot * dry, x, y, z, cs, -sn, 0.012);
        if (off && car.speed > 6) {
          if (Math.random() < 0.7) smoke.emit(x, y + 0.1, z, car.vx * 0.25, 1 + Math.random(), car.vz * 0.25, { color: wet > 0.4 ? grey(90) : grey(150, 8), size: 0.5, grow: 2.8, life: 0.8, opacity: 0.32 });
        } else if (wet > 0.15 && car.speed > 12) {
          // Spray: thrown up behind, and hanging there for whoever follows
          if (w > 1 || car.pool > 0.3) smoke.emit(x, y + 0.15, z, car.vx * 0.5 + (Math.random() - 0.5) * 1.6, 1.3 + car.speed * 0.035, car.vz * 0.5 + (Math.random() - 0.5) * 1.6, { color: grey(205), size: 0.4, grow: 4.2, life: 0.75, opacity: (0.05 + clamp01(car.speed / 70) * 0.12) * clamp01(wet * 1.5) * (1 + car.pool) });
        } else if (hot > 0.12 && Math.random() < hot + 0.25) smoke.emit(x, y + 0.12, z, car.vx * 0.12 + (Math.random() - 0.5), 0.6 + Math.random() * 0.5, car.vz * 0.12 + (Math.random() - 0.5), { color: grey(222), size: 0.45, grow: 2.9, life: 1.1, opacity: 0.1 + hot * 0.2 });
      }
    });
  }

  private follow(dt: number): void {
    const { camera, race } = this, { car } = race.me, t = race.track, o = race.me.id * FIELDS, m = this.bodies[race.me.id], p = m.root.position, yaw = this.at[o + 2], fast = clamp01(car.speed / 75), kind = CAMS[this.cam], s = this.ctx.settings.shake ? 1 : 0;
    this.shake = damp(this.shake, 0, 7, dt);
    const buzz = s * (this.shake * 0.18 + fast * fast * 0.007 + (car.onKerb ? 0.014 * fast : 0) + (car.off > 1 ? 0.03 * clamp01(car.speed / 20) : 0)), jx = Math.sin(this.t * 71) * buzz, jy = Math.sin(this.t * 83) * buzz;
    this.kick = damp(this.kick, clamp(car.gz, -1.4, 0.9), 4.5, dt);
    this.sway = damp(this.sway, clamp(car.gx, -1.5, 1.5), 3.6, dt);
    const portrait = camera.aspect < 1 ? 16 : 0;
    if (race.phase === "done" && this.ended > 0.7) {
      // Over the line: the camera goes round to the front of the car
      this.lift = damp(this.lift, 1, 1.3, dt);
    }
    if (kind === "bonnet" && !this.lift) {
      m.body.updateMatrixWorld(true);
      camera.position.set(0, m.shape.roof[0][1] + 0.27, m.shape.roof[0][0] - 0.1).applyMatrix4(m.body.matrixWorld);
      camera.position.y += jy * 0.5;
      this.look.set(car.steer * 7, m.shape.roof[0][1] + 0.05 + this.kick * 0.05, 14).applyMatrix4(m.root.matrixWorld);
      camera.up.copy(UP);
      camera.lookAt(this.look);
      camera.rotateZ(clamp(-car.gx * 0.012, -0.03, 0.03));
      camera.fov = damp(camera.fov, lerp(64, 78, fast) + portrait, 4, dt);
      this.yaw = yaw;
      this.y = p.y;
    } else {
      // Behind the way it is going more than the way it points, so a slide shows as a slide
      const course = car.speed > 5 && !car.reversing ? Math.atan2(car.vx, car.vz) : yaw, want = yaw + wrapAngle(course - yaw) * 0.6 + this.lift * 2.5;
      this.yaw = wrapAngle(this.yaw + wrapAngle(want - this.yaw) * (1 - Math.exp(-dt * lerp(5.5, 10, fast))));
      this.y = damp(this.y, p.y, 14, dt);
      const far = kind === "far", back = (far ? 7.9 : 5.75) - this.kick * 0.5 + fast * 0.55, high = (far ? 2.45 : 1.7) - this.lift * 0.6, out = this.sway * -0.2;
      const x = p.x - Math.sin(this.yaw) * back + Math.cos(this.yaw) * out, z = p.z - Math.cos(this.yaw) * back - Math.sin(this.yaw) * out;
      camera.position.set(x + jx, Math.max(this.y + high, t.ground(x, z) + 0.7) + jy, z);
      this.look.set(p.x + Math.sin(this.yaw) * 5 * (1 - this.lift), this.y + lerp(far ? 0.95 : 0.98, 0.6, this.lift), p.z + Math.cos(this.yaw) * 5 * (1 - this.lift));
      camera.up.copy(UP);
      camera.lookAt(this.look);
      camera.rotateZ(this.sway * -0.013);
      camera.fov = damp(camera.fov, lerp(lerp(50, 68, fast), 42, this.lift) + portrait, 4, dt);
    }
    camera.updateProjectionMatrix();
  }

  private sounds(): void {
    const { race } = this, { car } = race.me, firing = (c: typeof car) => (c.rpm / 60) * (c.spec.cylinders / 2), revs = car.rpm / car.spec.redline, quiet = this.winding ? 0.35 : 1, cut = car.shift > 0 ? 0.35 : 1;
    this.engine.set((0.075 + car.throttle * 0.085 * cut) * quiet, firing(car), clamp01(car.throttle * 0.55 + revs * 0.45));
    this.intake.set((0.02 + car.throttle * revs * 0.12) * quiet * cut, 260 + revs * 1500);
    this.whistle.set(car.spec.turbo ? car.boost * 0.1 * car.spec.turbo * quiet : 0, 3800 + car.boost * 4200);
    let best: Entry | null = null, d = 60;
    for (const e of race.entries) {
      const q = e === race.me ? Infinity : Math.hypot(e.car.x - car.x, e.car.z - car.z);
      if (q < d) (d = q), (best = e);
    }
    if (best) {
      const c = best.car, away = ((c.x - car.x) * (c.vx - car.vx) + (c.z - car.z) * (c.vz - car.vz)) / Math.max(1, d);
      this.other.set(0.11 * (1 - d / 60) ** 1.4 * quiet, firing(c) * (343 / (343 + clamp(away, -90, 90))), clamp01(c.throttle * 0.5 + 0.4));
    } else this.other.set(0);
    const slip = Math.max(...car.slide), roll = clamp01(car.speed / 60), wet = race.road.wet, dry = wet < 0.35 && car.off < 2;
    this.squeal.set(dry ? clamp01((slip - 0.98) * 1.2) * 0.17 * clamp01(car.speed / 9) : 0, 760 + clamp01(slip - 1) * 380);
    this.wind.set(roll * roll * 0.3 + wet * (0.06 + roll * 0.22), 320 + roll * 1200 + wet * 1500);
    this.rumble.set(car.onKerb ? 0.4 * roll : car.off > 1 ? 0.36 * roll : 0.05 * roll, car.onKerb ? 95 + car.speed * 2.2 : 140);
    if (car.bang > 0.11) this.ctx.audio.burst({ freq: 1500, to: 300, dur: 0.09, level: 0.16 });
  }

  draw(r: THREE.WebGLRenderer): void {
    this.reflect(r);
    if (this.film) this.film.render(r, this.scene, this.camera);
    else {
      const was = r.toneMapping;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = this.world.exposure;
      r.render(this.scene, this.camera);
      r.toneMapping = was;
      r.toneMappingExposure = 1;
    }
    if (this.photo?.shoot) {
      this.photo.shoot = false;
      r.domElement.toBlob((b) => {
        if (!b) return;
        const a = document.createElement("a"), url = URL.createObjectURL(b);
        a.href = url;
        a.download = `redline-${this.race.event.id}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      });
    }
    if (!this.photo && this.framed) {
      this.framed.remove();
      this.framed = null;
      this.hud.root.classList.remove("away");
    }
  }

  /** What stands beside the road slides over the player's paint: one side of a small cube each frame */
  private reflect(r: THREE.WebGLRenderer): void {
    const m = this.mirror, me = this.race.me.id;
    if (!m) return;
    const { root } = this.bodies[me], hide = [root, this.wheels.root, this.shade.mesh, this.glow, this.smoke.points, this.fire.points].filter((o) => o.visible);
    for (const o of hide) o.visible = false;
    m.cam.position.copy(root.position).y += 0.75;
    m.cam.updateMatrixWorld(true);
    if (!m.cam.coordinateSystem) {
      m.cam.coordinateSystem = r.coordinateSystem;
      m.cam.updateCoordinateSystem();
      m.cam.updateMatrixWorld(true);
    }
    const auto = r.shadowMap.autoUpdate, first = m.face < 6;
    r.shadowMap.autoUpdate = false;
    for (let i = 0; i < (first ? 6 : 1); i++) {
      r.setRenderTarget(m.rt, m.face % 6);
      r.clear();
      r.render(this.scene, m.cam.children[m.face % 6] as THREE.PerspectiveCamera);
      m.face++;
    }
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = auto;
    for (const o of hide) o.visible = true;
    this.bodies[me].u.uMirror.value = 1;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
  dispose(): void {
    for (const v of [this.engine, this.other, this.intake, this.whistle, this.squeal, this.wind, this.rumble]) v.stop();
    for (const f of this.off) f();
    this.film?.dispose();
    this.mirror?.rt.dispose();
    disposeScene(this.scene);
  }
}
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export default { create: (ctx, level) => new RoadRace(ctx, level) } satisfies GameModule;
