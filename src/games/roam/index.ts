import * as THREE from "three";
import type { Score } from "../../engine/audio.ts";
import { keyName, type Action } from "../../engine/input.ts";
import { GroundShade, Kit } from "../../engine/kit.ts";
import { FixedStep } from "../../engine/loop.ts";
import { clamp, clamp01, damp, lerp, wrapAngle } from "../../engine/math.ts";
import { aimSun, disposeScene } from "../../engine/stage.ts";
import { Particles, Rainfall, seaHeight } from "../../engine/world.ts";
import { INK, sheep, type CarModel } from "../models.ts";
import type { GameContext, GameModule, GameSession } from "../types.ts";
import { CRAFT, type Kind } from "./craft.ts";
import { RoamHud, type Pin } from "./hud.ts";
import { ERRANDS, FLOATS, oddJob } from "./jobs.ts";
import { Island } from "./map.ts";
import { boatModel, carOf, Figure, folkParts, gliderModel, LOOSE_Y, looseGeometry, trafficGeometry } from "./models.ts";
import { ROAM, type Log } from "./page.ts";
import { PAINT_NAMES, PAINTS } from "./paints.ts";
import { Scenery } from "./scene.ts";
import { ROAM_HZ, RoamSim, THERMALS, type Craft, type Loose, type RoamEvent } from "./sim.ts";

const HUBS = [[0.76, -0.33, 1.24], [-0.76, -0.33, 1.24], [0.76, -0.33, -1.2], [-0.76, -0.33, -1.2]];
const UP = new THREE.Vector3(0, 1, 0), V = new THREE.Vector3(), W = new THREE.Vector3(), Q = new THREE.Quaternion(), O = new THREE.Object3D();
const COATS = [0x23579b, 0xd8402f, 0xf2f1ea, 0x3d6b45, 0xe07a3c, 0x7a5c86, 0xf2b92c, 0x4c6167], CARS = [0xf2f1ea, 0x6f9fb0, 0x3d6b45, 0xd9b98a, 0xc9594a, 0x55606a];
const DOORS: { game: string; name: string; x: number; z: number }[] = [{ game: "headwind", name: "Headwind", x: 222, z: -138 }, { game: "redline", name: "Redline", x: 128, z: -127 }, { game: "washboard", name: "Washboard", x: 66, z: 70 }, { game: "freewheel", name: "Freewheel", x: -152, z: -56 }, { game: "lamplighter", name: "Lamplighter", x: 102, z: -252 }, { game: "deadweight", name: "Deadweight", x: 302, z: 188 }];
const SHED = { x: 158, z: 58 };
const NIGHT_WATCH: Score = { bpm: 62, root: 110, chords: [[0, 3, 7, 14], [-4, 3, 8, 12], [-7, 0, 5, 8], [-5, 2, 5, 11]], pattern: "x.....x...x.....", density: 0.8, decay: 2.2, lead: "sine", pad: "sine" };
const CEILIDH: Score = { bpm: 126, root: 146.8, chords: [[0, 4, 7, 12], [-5, 2, 7, 11], [-3, 0, 4, 9], [-7, 0, 5, 9]], pattern: "x.xx.xx.x.xx.xxx", density: 0.86, decay: 0.24, lead: "triangle", pad: "triangle" };
const SLACK: Score = { bpm: 88, root: 130.8, chords: [[0, 4, 11, 14], [-3, 4, 7, 12], [-10, -3, 5, 9], [-5, 2, 5, 11]], pattern: "x..x.x..x.x...x.", density: 0.7, decay: 0.7, lead: "triangle", pad: "sine" };
const STATIONS: [string, Score | null][] = [["Slack Water FM", SLACK], ["The Long Ceilidh", CEILIDH], ["Night Watch", NIGHT_WATCH], ["Radio off", null]];

/** Everything that moves is recorded after each step, so what is drawn can sit between the last two */
const PER = 7;

class RoamSession implements GameSession {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.3, 2400);
  private readonly ctx: GameContext;
  private readonly sim: RoamSim;
  private readonly clock = new FixedStep(ROAM_HZ);
  private readonly look: Scenery;
  private readonly hud: RoamHud;
  private readonly log: Log;
  private readonly cars = new Map<Kind, CarModel>();
  private readonly boat = boatModel();
  private readonly glider = gliderModel();
  private readonly me = new Figure();
  private readonly rain: Rainfall;
  private readonly dust = new Particles(320);
  private readonly shade = new GroundShade(24, 2.9, 5.2);
  private readonly headlight = new THREE.SpotLight(0xffe7b8, 0, 85, 0.55, 0.6, 1.4);
  private readonly bodies: THREE.InstancedMesh[];
  private readonly people: THREE.InstancedMesh[];
  private readonly flock: THREE.InstancedMesh;
  private readonly things = new Map<Loose["kind"], THREE.InstancedMesh>();
  private readonly balls: THREE.InstancedMesh;
  private readonly gulls: THREE.InstancedMesh;
  private readonly post = new THREE.Group();
  private readonly column: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly gate = new THREE.Group();
  private readonly hoop: THREE.Mesh;
  private readonly posts: THREE.InstancedMesh;
  private readonly pins: Pin[] = [];
  private was: Float64Array;
  private is: Float64Array;
  private readonly now: Float64Array;
  private readonly movers: number;
  /** -1 when free to roam */
  private readonly errand: number;
  private route: [number, number][] = [];
  private routeFor = "";
  private routeIn = 0;
  private yaw = 0;
  private camY = 0;
  private dist = 5;
  private fast = 0;
  private lag = 0;
  private sway = 0;
  private lastFwd = 0;
  private lastYaw = 0;
  private turned = 0;
  private tilt = 0;
  private sinceDrag = 9;
  private shake = 0;
  private view = 0;
  private t = 0;
  private due = 0;
  private over = -1;
  private streak = 0;
  private sure = 0;
  private station = 0;
  private cut = true;
  private readonly engine;
  private readonly tyres;
  private readonly air;
  private readonly surf;

  constructor(ctx: GameContext, level: number) {
    this.ctx = ctx;
    this.errand = ctx.custom ? -1 : level;
    this.log = ctx.save.page<Log>(ROAM);
    const land = new Island(), sim = (this.sim = new RoamSim(land)), { scene } = this;
    sim.steerHelp = ctx.settings.steerHelp;
    for (const i of this.log.floats) sim.floats.add(i);
    for (const i of this.log.ramps) sim.ramps.add(i);
    this.look = new Scenery(scene, land, ctx.stage);
    this.hud = new RoamHud(ctx.hud, land, (a) => { ctx.input.setTouch(a, 1); ctx.input.setTouch(a, 0); });
    this.rain = new Rainfall(ctx.stage.spec.detail);

    ["hopper", "mule", "swift"].forEach((k, i) => {
      const m = carOf(k as Kind, PAINTS[this.log.paint[k as Kind] ?? i]);
      this.cars.set(k as Kind, m);
      scene.add(m.root);
    });
    this.look.onCube = (t) => {
      for (const m of this.cars.values()) m.paint.envMap = t;
    };
    this.headlight.position.set(0, 0.5, 1.7);
    this.headlight.target.position.set(0, -1.6, 20);
    scene.add(this.boat, this.glider, this.me.root, this.dust.points, this.shade.mesh, this.rain.mesh);

    const many = (g: THREE.BufferGeometry, n: number, mat: THREE.Material, colors?: number[]): THREE.InstancedMesh => {
      const m = new THREE.InstancedMesh(g, mat, n);
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      const c = new THREE.Color();
      if (colors) for (let i = 0; i < n; i++) m.setColorAt(i, c.set(colors[i % colors.length]));
      scene.add(m);
      return m;
    };
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.bodies = ([0, 1, 2] as const).map((m) => many(trafficGeometry(m), sim.traffic.filter((o) => o.model === m).length, plain, CARS));
    const f = folkParts();
    this.people = [many(f.body, sim.folk.length, plain, COATS), many(f.leg, sim.folk.length, plain), many(f.leg, sim.folk.length, plain)];
    this.flock = many(sheep(), sim.sheep.length, plain);
    for (const k of ["cone", "crate", "churn"] as const) this.things.set(k, many(looseGeometry(k), sim.loose.filter((o) => o.kind === k).length, plain));
    this.balls = many(new Kit().ball(0.34, 0x4fb3a5, {}, 2).add(new THREE.TorusGeometry(0.35, 0.03, 4, 14), 0xc68b4f).add(new THREE.TorusGeometry(0.35, 0.03, 4, 14), 0xc68b4f, { rot: [0, Math.PI / 2, 0] }).tube(0.07, 0.06, 0.12, 10, 0xc68b4f, { at: [0, 0.38, 0] }).geometry(), FLOATS.length, new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 110, specular: 0xaaaaaa, emissive: 0x0d3a35 }));
    const wing = new THREE.BufferGeometry();
    wing.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.18, 0.9, 0.16, -0.1, 0, 0, -0.2, 0, 0, 0.18, 0, 0, -0.2, -0.9, 0.16, -0.1], 3));
    this.gulls = many(wing, 21, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    this.gulls.castShadow = false;

    // Markers: a pennant on a pole for a place, a pair of poles for a gate, a hoop in the air
    this.column = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color(0xf2b92c) }, uT: { value: 0 } },
      vertexShader: "varying vec2 u; void main(){ u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: "uniform vec3 uC; uniform float uT; varying vec2 u; void main(){ float a = pow(1.0-u.y, 2.0)*0.42 + smoothstep(0.05, 0.0, u.y)*0.5; a *= 0.72 + 0.28*step(0.5, fract(u.x*20.0 + uT*0.4)); gl_FragColor = vec4(uC, a);\n#include <colorspace_fragment>\n }",
    }));
    this.post.add(this.column, new Kit().slab([[-0.9, 0], [0.9, 0], [0, -1.7]], 0.16, INK.red, { at: [0, 0.9, 0] }).mesh());
    const poles = new Kit();
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) poles.tube(0.16, 0.16, 1, 12, i % 2 ? INK.white : INK.red, { at: [s * 6.6, 0.4 + i, 0] });
      poles.ball(0.62, INK.red, { at: [s * 6.6, -0.05, 0], scale: [1, 0.6, 1] }, 2).slab([[0, 0], [0, 1.2], [-s * 2, 0.6]], 0.08, INK.yellow, { at: [s * 6.5, 3.7, 0] });
    }
    this.gate.add(poles.mesh());
    this.hoop = new Kit().add(new THREE.TorusGeometry(9, 0.42, 10, 48), INK.yellow).add(new THREE.TorusGeometry(9, 0.44, 10, 8, 0.5), INK.red).add(new THREE.TorusGeometry(9, 0.44, 10, 8, 0.5), INK.red, { rot: [0, 0, Math.PI] }).mesh();
    this.posts = many(new Kit().tube(0.09, 0.09, 3.4, 10, INK.white, { at: [0, 1.7, 0] }).slab([[0, 3.3], [1.5, 2.85], [0, 2.4]], 0.07, 0xffffff).geometry(), ERRANDS.length + DOORS.length + 1, plain);
    scene.add(this.post, this.gate, this.hoop);

    this.movers = sim.crafts.length + 1 + sim.traffic.length + sim.folk.length + sim.sheep.length + sim.loose.length;
    this.was = new Float64Array(this.movers * PER);
    this.is = new Float64Array(this.movers * PER);
    this.now = new Float64Array(this.movers * PER);

    if (this.errand >= 0) sim.begin(ERRANDS[this.errand], true);
    else {
      sim.stand(292.4, 135.3, -0.35);
      sim.hour = 8.6;
    }
    this.signposts();
    land.rain(sim.rain);
    this.record(this.is);
    this.was.set(this.is);
    this.engine = ctx.audio.engineVoice();
    this.tyres = ctx.audio.noiseVoice("bandpass", 900, 0.6);
    this.air = ctx.audio.noiseVoice("lowpass", 400);
    this.surf = ctx.audio.noiseVoice("lowpass", 300);
    ctx.stage.renderer.domElement.addEventListener("pointerdown", this.dragStart);
    addEventListener("pointermove", this.dragMove);
    addEventListener("pointerup", this.dragEnd);
    this.yaw = this.lastYaw = sim.at === sim.me ? sim.me.yaw : sim.poseOf(sim.riding!).yaw;
    this.camY = sim.at.y;
    const first = ERRANDS[this.errand];
    if (first) this.hud.tell(first.from, first.hint, 6);
    else this.hud.tell("The island is yours", this.log.jobs ? `${this.log.floats.length} of ${FLOATS.length} glass floats found. Ask for work whenever you like` : "Walk, drive, sail or fly. Ask for work whenever you like", 6);
  }

  // ── Looking round with a finger or the mouse ──────────────────────────────

  private drag: { id: number; x: number; y: number } | null = null;
  private dragStart = (e: PointerEvent): void => void (this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY });
  private dragMove = (e: PointerEvent): void => {
    if (this.drag?.id !== e.pointerId) return;
    this.turned -= (e.clientX - this.drag.x) * 0.0052;
    this.tilt = clamp(this.tilt + (e.clientY - this.drag.y) * 0.004, -0.35, 0.9);
    this.drag.x = e.clientX;
    this.drag.y = e.clientY;
    this.sinceDrag = 0;
  };
  private dragEnd = (): void => void (this.drag = null);

  // ── Work ──────────────────────────────────────────────────────────────────

  private open(i: number): boolean {
    return this.errand < 0 && i <= this.ctx.save.game("shoreleave").unlocked;
  }
  private signposts(): void {
    this.pins.length = 0;
    const c = new THREE.Color(), set = (i: number, x: number, z: number, color: number, on: boolean) => {
      O.position.set(x, Math.max(0, this.sim.land.ground(x, z)), z);
      O.rotation.set(0, i * 0.7, 0);
      O.scale.setScalar(on ? 1 : 0);
      O.updateMatrix();
      this.posts.setMatrixAt(i, O.matrix);
      this.posts.setColorAt(i, c.set(color));
    };
    const at = this.errandSpots;
    ERRANDS.forEach((_, i) => {
      const on = this.open(i);
      set(i, at[i][0], at[i][1], INK.yellow, on);
      if (on) this.pins.push({ x: at[i][0], z: at[i][1], kind: "errand" });
    });
    DOORS.forEach((d, i) => {
      set(ERRANDS.length + i, d.x, d.z, 0x6fa8e8, this.errand < 0);
      if (this.errand < 0) this.pins.push({ x: d.x, z: d.z, kind: "game" });
    });
    set(ERRANDS.length + DOORS.length, SHED.x, SHED.z, INK.white, this.errand < 0);
    if (this.errand < 0) this.pins.push({ x: SHED.x, z: SHED.z, kind: "paint" });
    this.posts.instanceMatrix.needsUpdate = true;
    if (this.posts.instanceColor) this.posts.instanceColor.needsUpdate = true;
  }
  /** Where each errand is asked for: beside the road, and for the boat on the quay */
  private readonly errandSpots: [number, number][] = ERRANDS.map((e) => (e.id === "crab-pots" ? [311, 162] : e.kind === "boat" ? [311, 150] : e.id === "first-boat" ? [299, 121] : e.id === "coast-road" ? [222, 128] : e.id === "daylight" ? [44, -116] : [e.start.x + Math.cos(e.start.yaw) * 5.5, e.start.z - Math.sin(e.start.yaw) * 5.5]));

  /** What can be done here, and the key for it */
  private offers(): { act: Action; text: string; run?: () => void }[] {
    const { sim } = this, out: { act: Action; text: string; run?: () => void }[] = [], { x, z } = sim.at, near = (px: number, pz: number, r: number) => Math.hypot(px - x, pz - z) < r;
    const craft = sim.nearest, v = sim.riding;
    if (craft) out.push({ act: "wing", text: craft.kind === "glider" ? "Take off" : `Get in the ${CRAFT[craft.kind].name}` });
    else if (v && !v.glider && sim.speed < 1.5) out.push({ act: "wing", text: "Get out" });
    if (this.errand >= 0) return out;
    if (sim.task) {
      if (sim.speed < 3 || this.sure > 0) out.push({ act: "gearUp", text: this.sure > 0 ? "Press again to give up the job" : "Give up the job", run: () => {
        if (this.sure > 0) {
          sim.drop();
          this.streak = 0;
          this.sure = 0;
        } else this.sure = 3;
      } });
      return out;
    }
    const e = this.errandSpots.findIndex(([px, pz], i) => this.open(i) && near(px, pz, 6)), d = DOORS.find((o) => near(o.x, o.z, 6));
    if (sim.speed > 6) return out;
    if (e >= 0) out.push({ act: "gearUp", text: `${ERRANDS[e].name}, for ${ERRANDS[e].from[0].toLowerCase()}${ERRANDS[e].from.slice(1)}`.replace("for ada", "for Ada").replace("for tor", "for Tor").replace("for mo", "for Mo").replace("for ines", "for Ines"), run: () => {
      sim.begin(ERRANDS[e], true);
      this.jump();
      this.hud.tell(ERRANDS[e].from, ERRANDS[e].hint, 6);
    } });
    else if (d) out.push({ act: "gearUp", text: `Go to ${d.name}`, run: () => this.ctx.visit(d.game) });
    else if (v?.car && near(SHED.x, SHED.z, 7)) {
      const next = ((this.log.paint[v.kind] ?? sim.crafts.indexOf(v)) + 1) % PAINTS.length;
      out.push({ act: "gearUp", text: this.ctx.save.points >= 25 ? `Paint it ${PAINT_NAMES[next].toLowerCase()}, 25 points` : "A new colour costs 25 points", run: () => this.repaint(v, next) });
    } else if (v?.car) out.push({ act: "gearUp", text: this.streak ? `Next job (${this.streak} in a row)` : "Ask for work", run: () => {
      const job = oddJob(Math.floor(Math.random() * 1e6), this.streak, x, z);
      sim.begin(job, false);
      this.hud.tell(job.from, job.steps[0].say);
      this.chime([0, 7]);
    } });
    return out;
  }

  private repaint(v: Craft, next: number): void {
    if (!this.ctx.save.spend(25)) return;
    this.log.paint[v.kind] = next;
    this.ctx.save.write();
    const old = this.cars.get(v.kind)!, m = carOf(v.kind, PAINTS[next]);
    this.scene.remove(old.root);
    disposeScene(old.root);
    m.paint.envMap = old.paint.envMap;
    this.cars.set(v.kind, m);
    this.scene.add(m.root);
    this.chime([0, 4, 7]);
    for (let i = 0; i < 26; i++) this.dust.emit(v.car!.x + (Math.random() - 0.5) * 3, v.car!.y + Math.random(), v.car!.z + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2, { color: PAINTS[next], size: 0.5, grow: 1.4, life: 0.8, opacity: 0.6 });
  }

  /** Moved somewhere at once: nothing slides across the island to get there */
  private jump(): void {
    this.hud.blink();
    this.record(this.is);
    this.was.set(this.is);
    this.cut = true;
    this.routeFor = "";
  }

  private chime(notes: number[]): void {
    notes.forEach((n, i) => this.ctx.audio.tone({ from: 523 * 2 ** (n / 12), dur: 0.42, level: 0.13, type: "triangle", delay: i * 0.085 }));
  }

  private hear(e: RoamEvent): void {
    const { ctx, sim, hud, log } = this, a = ctx.audio, { x, z } = sim.at, near = (ex: number, ez: number) => clamp01(1.2 - Math.hypot(ex - x, ez - z) / 60);
    if (e.t === "float") {
      log.floats = [...sim.floats];
      ctx.save.earn(e.n === FLOATS.length ? 1000 : 15);
      hud.tell("Glass float", e.n === FLOATS.length ? "That is every one of them. 1,000 points" : `${e.n} of ${FLOATS.length}. 15 points`, 3);
      this.chime([12, 16, 19]);
      const [fx, fz] = FLOATS[e.i];
      for (let i = 0; i < 14; i++) this.dust.emit(fx, sim.land.ground(fx, fz) + 0.8, fz, (Math.random() - 0.5) * 5, 2 + Math.random() * 3, (Math.random() - 0.5) * 5, { color: 0x8fe0d2, size: 0.22, life: 0.7, gravity: 7 });
    } else if (e.t === "jump") {
      log.ramps = [...sim.ramps];
      const best = e.metres > log.jump + 0.5;
      log.jump = Math.max(log.jump, e.metres);
      const points = Math.round(e.metres / 3) + (e.first ? 40 : 0);
      ctx.save.earn(points);
      hud.tell(e.first ? "A ramp you hadn't tried" : best ? "Your longest yet" : "Off the ground", `${e.metres.toFixed(1)} metres. ${points} points`, 3);
      this.chime(e.first ? [0, 5, 9, 12] : [0, 5]);
    } else if (e.t === "gate") {
      this.chime([7, 12]);
    } else if (e.t === "step") {
      this.chime([0, 7, 12]);
      hud.tell(sim.task!.errand.name, sim.objective, 3.5);
    } else if (e.t === "knock") {
      this.shake = Math.min(1, this.shake + e.hard * 0.07);
      a.burst({ freq: 700, to: 90, dur: 0.3, level: Math.min(0.7, e.hard * 0.06) });
      if (e.hard > 3) for (let i = 0; i < Math.min(16, e.hard * 1.6); i++) this.dust.emit(e.x + (Math.random() - 0.5) * 2, e.y, e.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 7, 1 + Math.random() * 4, (Math.random() - 0.5) * 7, { color: i % 3 ? 0x7b7466 : 0xffc56b, size: i % 3 ? 0.5 : 0.12, grow: i % 3 ? 1.6 : 0, life: 0.6, opacity: 0.6, gravity: 6 });
    } else if (e.t === "clatter") a.burst({ freq: 1500, to: 380, q: 1.4, dur: 0.13, level: 0.3 });
    else if (e.t === "splash") {
      a.burst({ freq: 900, to: 160, dur: 0.7, level: 0.5 });
      for (let i = 0; i < 34; i++) this.dust.emit(e.x + (Math.random() - 0.5) * 3, 0.2, e.z + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6, 3 + Math.random() * 6, (Math.random() - 0.5) * 6, { color: 0xe8f4f2, size: 0.5, grow: 0.8, life: 1, opacity: 0.7, gravity: 9 });
    } else if (e.t === "horn") for (const f of [370, 466]) a.tone({ from: f, dur: 0.5, level: 0.09 * near(e.x, e.z), type: "sawtooth", delay: 0.25 });
    else if (e.t === "footfall") a.burst({ freq: 420 + Math.random() * 160, to: 180, dur: 0.06, level: 0.07 });
    else if (e.t === "leap") a.burst({ freq: 700, to: 300, dur: 0.09, level: 0.08 });
    else if (e.t === "refused") hud.tell("", e.text, 1.6);
    else if (e.t === "recover") this.jump();
    else if (e.t === "in") {
      a.burst({ freq: 300, to: 110, dur: 0.1, level: 0.35 });
      this.view = 0;
      hud.tell(CRAFT[e.kind].name, CRAFT[e.kind].about, 2.8);
    } else if (e.t === "out") a.burst({ freq: 260, to: 100, dur: 0.1, level: 0.3 });
    else if (e.t === "end") this.ending(e.won, e.why);
  }

  private ending(won: boolean, why: string): void {
    const { sim, ctx, hud, log } = this, k = sim.ended!, i = ERRANDS.indexOf(k.errand);
    if (won) this.chime([0, 4, 7, 12]);
    else ctx.audio.tone({ from: 220, to: 130, dur: 0.7, level: 0.16, type: "triangle" });
    if (this.errand >= 0) {
      // On its own card, once you have seen what happened
      hud.tell(won ? k.errand.from : "That's that", won ? k.errand.done : why, 5);
      this.over = 1.9;
      this.lost = won ? "" : why;
      return;
    }
    if (!won) {
      this.streak = 0;
      hud.tell("Job lost", why);
      return;
    }
    let pay = Math.round(k.errand.pay * (0.4 + 0.6 * (k.care / 100)) * (k.time <= k.errand.fast ? 1.3 : 1));
    if (i >= 0) {
      const fresh = ctx.save.record("shoreleave", k.errand.id) ? 0 : 50;
      ctx.save.complete("shoreleave", k.errand.id, i, ERRANDS.length, sim.marks, k.time);
      pay += fresh;
      this.signposts();
    } else {
      this.streak++;
      log.jobs++;
      log.streak = Math.max(log.streak, this.streak);
    }
    ctx.save.earn(pay);
    ctx.count("job");
    hud.tell(k.errand.from, `${k.errand.done} ${pay} points`, 4.5);
  }
  private lost = "";

  private settle(): void {
    const { sim, ctx } = this, k = sim.ended!;
    if (this.lost) return ctx.lose("Job lost", this.lost);
    ctx.save.write();
    ctx.win({ time: k.time, marks: sim.marks, lines: [[k.errand.care, `${Math.round(k.care)}%`], ["Asked for in", `${k.errand.fast} s`]], pay: [["The fee", Math.round(k.errand.pay * (0.4 + 0.6 * (k.care / 100)))]] });
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  private record(a: Float64Array): void {
    const { sim } = this;
    let i = 0;
    const put = (x: number, y: number, z: number, p: number, q: number, r: number, s: number) => {
      a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = p; a[i + 4] = q; a[i + 5] = r; a[i + 6] = s;
      i += PER;
    };
    for (const c of sim.crafts) {
      if (c.car) put(c.car.x, c.car.y, c.car.z, c.car.qx, c.car.qy, c.car.qz, c.car.qw);
      else {
        const p = c.boat ?? c.glider!;
        put(p.x, p.y, p.z, p.yaw, p.pitch, p.roll, 0);
      }
    }
    put(sim.me.x, sim.me.y, sim.me.z, sim.me.yaw, sim.me.stride, 0, 0);
    for (const o of sim.traffic) put(o.x, o.y, o.z, o.yaw, o.pitch, 0, 0);
    for (const o of sim.folk) put(o.x, o.y, o.z, o.yaw, o.stride, 0, 0);
    for (const o of sim.sheep) put(o.x, o.y, o.z, o.yaw, o.v, 0, 0);
    for (const o of sim.loose) put(o.x, o.y, o.z, o.yaw, o.tip, 0, 0);
  }

  frame(dt: number): void {
    const { sim, ctx, was, is, now } = this;
    this.t += dt;
    this.sinceDrag += dt;
    this.sure -= dt;
    const quiet = this.over >= 0;
    const offers = quiet ? [] : this.offers();
    for (const o of offers) if (o.run && ctx.input.take(o.act)) {
      o.run();
      break;
    }
    if (ctx.input.take("camera")) this.view = (this.view + 1) % 3;
    if (ctx.input.take("gearDown")) {
      this.station = (this.station + 1) % STATIONS.length;
      ctx.audio.play(STATIONS[this.station][1]);
      this.hud.tell("Radio", STATIONS[this.station][0], 2);
    }
    sim.look = this.yaw;
    const alpha = this.clock.advance(dt, (h) => {
      was.set(is);
      sim.step(h, quiet ? STILL : ctx.input);
      this.record(is);
    });
    for (let i = 0; i < is.length; i++) now[i] = was[i] + (is[i] - was[i]) * alpha;
    for (const e of sim.events.splice(0)) this.hear(e);

    if (!sim.task && this.errand < 0) sim.rain = clamp01(Math.sin(this.t * 0.011 - 1.2) * 1.7 - 0.72);
    sim.waves = lerp(0.28, 0.72, sim.rain);
    if (Math.abs(sim.rain - sim.land.wet) > 0.05) sim.land.rain(sim.rain);

    this.placeCraft(dt);
    this.placeOthers();
    this.moveCamera(dt);
    this.look.update(dt, sim.hour, sim.rain, sim.waves, this.camera);
    const p = sim.at;
    aimSun(this.look.sun, V.x + Math.sin(this.yaw) * 16, V.y, V.z + Math.cos(this.yaw) * 16);
    this.rain.update(this.t, sim.rain, this.camera, sim.riding?.car ?? NOWHERE);
    this.spray(dt);
    this.dust.update(dt, ctx.stage.renderer.domElement.height);
    this.sounds(p);
    this.guide(dt);

    const b = ctx.settings.bindings, prompts = offers.map((o): [string, string, Action] => [keyName(b[o.act][0]), o.text, o.act]), r = sim.riding;
    this.hud.update(dt, sim, this.yaw, this.pins, this.route, prompts, r?.glider ? Math.max(0, Math.round(r.glider.y - 1)) : Math.round(sim.speed * 3.6), r ? (r.glider ? "m up" : "km/h") : "");
    if (this.over >= 0 && (this.over -= dt) < 0) {
      this.over = 1e9;
      this.settle();
    }
  }

  private placeCraft(dt: number): void {
    const { sim, now } = this;
    sim.crafts.forEach((c, i) => {
      const o = i * PER;
      if (c.car) {
        const m = this.cars.get(c.kind)!, car = c.car, mine = c === sim.riding;
        m.root.position.set(now[o], now[o + 1], now[o + 2]);
        m.root.quaternion.set(now[o + 3], now[o + 4], now[o + 5], now[o + 6]).normalize();
        for (let k = 0; k < 4; k++) {
          const w = m.wheels[k], h = HUBS[k];
          w.position.set(h[0], damp(w.position.y, h[1] + car.squash[k], 40, dt), h[2]);
          w.rotation.y = k < 2 ? car.steer : 0;
          w.children[0].rotation.x = car.wheelAngle[k];
        }
        m.brakeLights.color.setHex(mine && sim.inp.brake > 0.1 ? 0xff4a30 : 0x7a1610);
        if (mine && this.headlight.parent !== m.body) m.body.add(this.headlight, this.headlight.target);
        this.ground(i, m.root, 0.62);
        V.set(0, 0, 0);
      } else {
        const g = c.boat ? this.boat : this.glider;
        g.position.set(now[o], now[o + 1], now[o + 2]);
        g.rotation.set(-now[o + 4], now[o + 3], -now[o + 5], "YXZ");
        this.ground(i, g, 9);
      }
    });
    this.headlight.intensity = sim.riding?.car ? 460 * clamp01(this.look.night * 1.6 - 0.35) : 0;
    const r = sim.riding, me = this.me, o = sim.crafts.length * PER, inside = !!r?.car || (this.view === 2 && !!r);
    me.root.visible = !inside;
    if (!r) {
      me.root.position.set(now[o], now[o + 1], now[o + 2]);
      me.root.rotation.set(0, now[o + 3], 0);
      me.pose(now[o + 4], Math.hypot(sim.me.vx, sim.me.vz), !sim.me.ground && !sim.me.swim, sim.me.swim, this.t);
      this.ground(5, me.root, 0);
    } else if (r.boat) {
      me.root.position.set(0.1, -0.22, -0.55).applyEuler(this.boat.rotation).add(this.boat.position);
      me.root.rotation.copy(this.boat.rotation);
      me.sit(false);
    } else if (r.glider) {
      me.root.position.set(0, -0.62, 0.1).applyEuler(this.glider.rotation).add(this.glider.position);
      me.root.rotation.copy(this.glider.rotation);
      me.sit(true);
    }
    if (r) this.ground(5, me.root, 99);
    this.shade.mesh.instanceMatrix.needsUpdate = true;
    const at = r ? sim.crafts.indexOf(r) * PER : o;
    V.set(now[at], now[at + 1], now[at + 2]);
  }

  /** The soft shadow under something, laid along the slope */
  private ground(i: number, of: THREE.Object3D, rest: number): void {
    const { land } = this.sim, { x, z } = of.position, n = 1.2, h = land.heightAt(x, z), high = of.position.y - rest - h;
    O.position.set(x, h, z);
    O.rotation.set(Math.atan2(land.ground(x, z - n) - land.ground(x, z + n), n * 2), 0, Math.atan2(land.ground(x + n, z) - land.ground(x - n, z), n * 2));
    W.set(0, 0, 1).applyQuaternion(of.quaternion);
    O.rotateY(Math.atan2(W.x, W.z));
    O.scale.setScalar(1);
    O.updateMatrixWorld();
    this.shade.place(i, O, high > 20 || h < 0 ? 0 : clamp01(1 - high * 0.45) * (rest ? 1 : 0.24));
  }

  private placeOthers(): void {
    const { sim, now } = this;
    let o = (sim.crafts.length + 1) * PER;
    const n = [0, 0, 0];
    O.scale.setScalar(1);
    sim.traffic.forEach((c, i) => {
      O.position.set(now[o], now[o + 1], now[o + 2]);
      O.rotation.set(now[o + 4], lerpYaw(this.was[o + 3], this.is[o + 3], now[o + 3]), 0, "YXZ");
      O.updateMatrix();
      this.bodies[c.model].setMatrixAt(n[c.model]++, O.matrix);
      O.updateMatrixWorld();
      this.shade.place(6 + i, O);
      o += PER;
    });
    for (const b of this.bodies) b.instanceMatrix.needsUpdate = true;
    sim.folk.forEach((_, i) => {
      const s = now[o + 4], y = now[o + 1] + Math.abs(Math.cos(s)) * 0.04;
      O.position.set(now[o], y, now[o + 2]);
      O.rotation.set(0, lerpYaw(this.was[o + 3], this.is[o + 3], now[o + 3]), 0, "XYZ");
      O.updateMatrix();
      this.people[0].setMatrixAt(i, O.matrix);
      for (const [k, e] of [[1, 1], [2, -1]]) {
        LEG.makeRotationX(Math.sin(s) * 0.55 * e).setPosition(0.1 * e, 0.84, 0);
        this.people[k].setMatrixAt(i, LEG.premultiply(O.matrix));
      }
      o += PER;
    });
    for (const b of this.people) b.instanceMatrix.needsUpdate = true;
    sim.sheep.forEach((s, i) => {
      O.position.set(now[o], now[o + 1] + Math.abs(Math.sin(this.t * 9 + i)) * Math.min(0.16, s.v * 0.04), now[o + 2]);
      O.rotation.set(Math.sin(this.t * 9 + i) * Math.min(0.09, s.v * 0.02), lerpYaw(this.was[o + 3], this.is[o + 3], now[o + 3]), 0, "YXZ");
      O.updateMatrix();
      this.flock.setMatrixAt(i, O.matrix);
      o += PER;
    });
    this.flock.instanceMatrix.needsUpdate = true;
    const at = { cone: 0, crate: 0, churn: 0 };
    for (const l of sim.loose) {
      O.position.set(now[o], now[o + 1] + LOOSE_Y[l.kind], now[o + 2]);
      O.rotation.set(now[o + 4], now[o + 3], 0, "YXZ");
      O.updateMatrix();
      this.things.get(l.kind)!.setMatrixAt(at[l.kind]++, O.matrix);
      o += PER;
    }
    for (const b of this.things.values()) b.instanceMatrix.needsUpdate = true;
    FLOATS.forEach(([x, z], i) => {
      O.position.set(x, sim.land.ground(x, z) + 0.75 + Math.sin(this.t * 1.8 + i) * 0.12, z);
      O.rotation.set(0, this.t * 0.8 + i, 0);
      O.scale.setScalar(sim.floats.has(i) ? 0 : 1);
      O.updateMatrix();
      this.balls.setMatrixAt(i, O.matrix);
    });
    this.balls.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < 21; i++) {
      const [x, z] = THERMALS[i % 3], a = this.t * (0.42 + (i % 5) * 0.03) + i * 0.9, r = 8 + (i % 4) * 4.5;
      O.position.set(x + Math.cos(a) * r, 26 + sim.land.ground(x, z) + ((i * 7.3 + this.t * 1.6) % 42), z + Math.sin(a) * r);
      O.rotation.set(0, -a, 0.4);
      O.scale.set(1.3, 1 + Math.sin(this.t * 6 + i * 2) * (i % 4 ? 0.4 : 2.2), 1.3);
      O.updateMatrix();
      this.gulls.setMatrixAt(i, O.matrix);
    }
    this.gulls.instanceMatrix.needsUpdate = true;
    O.scale.setScalar(1);
  }

  /** The way there on the chart, and what stands at the end of it */
  private guide(dt: number): void {
    const { sim } = this, t = sim.target, step = sim.task?.errand.steps[sim.task.step], waiting = !!sim.task?.vehicle && sim.riding !== sim.task.vehicle;
    const gate = !waiting && step?.do === "gates", hoop = !waiting && step?.do === "rings";
    this.gate.visible = !!t && gate;
    this.hoop.visible = !!t && hoop;
    this.post.visible = !!t && !gate && !hoop;
    this.routeIn -= dt;
    if (t) {
      const y = t.y ?? Math.max(sim.land.heightAt(t.x, t.z), 0);
      if (gate) {
        const s = step as { gates: [number, number][] }, i = sim.task!.n, a = i ? s.gates[i - 1] : [sim.at.x, sim.at.z], b = s.gates[i + 1] ?? s.gates[i];
        this.gate.position.set(t.x, sim.land.ground(t.x, t.z) < 0 ? seaHeight(t.x, t.z, sim.t, sim.waves) : y, t.z);
        this.gate.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]);
      } else if (hoop) {
        this.hoop.position.set(t.x, y, t.z);
        this.hoop.rotation.y = Math.atan2(t.x - V.x, t.z - V.z);
      } else {
        this.post.position.set(t.x, y, t.z);
        this.column.scale.set(t.r, 14, t.r);
        if (step?.do === "land" || step?.do === "herd") this.column.scale.set(t.r, 9, t.r);
        this.column.material.uniforms.uT.value = this.t;
        this.post.children[1].position.y = 5.5 + Math.sin(this.t * 2.4) * 0.35;
        this.post.children[1].rotation.y = this.t * 1.4;
      }
    }
    const key = t && !gate && !hoop && !sim.riding?.glider && !sim.riding?.boat ? `${Math.round(t.x)},${Math.round(t.z)}` : "";
    if (key !== this.routeFor || (key && this.routeIn <= 0)) {
      this.routeFor = key;
      this.routeIn = 1.5;
      this.route = key && t ? sim.land.route(sim.at.x, sim.at.z, t.x, t.z) : [];
    }
  }

  private moveCamera(dt: number): void {
    const { sim, camera } = this, { land } = sim, r = sim.riding, car = r?.car, body = r ? sim.poseOf(r) : sim.me, speed = sim.speed;
    const face = this.now[(r ? sim.crafts.indexOf(r) : sim.crafts.length) * PER + 3];
    let yaw = face;
    if (car) {
      W.set(0, 0, 1).applyQuaternion(Q.copy(this.cars.get(r!.kind)!.root.quaternion));
      yaw = Math.atan2(W.x, W.z);
    }
    const vx = car?.vx ?? r?.boat?.vx ?? sim.me.vx, vz = car?.vz ?? r?.boat?.vz ?? sim.me.vz, fwd = vx * Math.sin(yaw) + vz * Math.cos(yaw);
    // On foot you steer the view; in anything else it follows, unless you have just moved it yourself
    let to = this.yaw, rate = 0;
    if (r) {
      const moving = clamp01((speed - 3) / 8);
      to = car ? (fwd < -1.5 ? yaw + Math.PI * 0 : yaw + wrapAngle(Math.atan2(vx, vz) - yaw) * moving * 0.5) : yaw;
      rate = r.glider ? 3.6 : 6.2;
    } else if (speed > 0.8 && this.sinceDrag > 1.2) {
      // Walking off to one side slowly brings the view round behind you, but walking towards it doesn't spin it
      const off = wrapAngle(face - this.yaw);
      to = this.yaw + clamp(off, -1.2, 1.2) * (Math.abs(off) > 2.4 ? 0 : 1);
      rate = 1.5;
    }
    if (this.cut) {
      this.yaw = this.lastYaw = yaw;
      this.camY = body.y;
      this.lag = this.sway = this.turned = 0;
      this.lastFwd = fwd;
    } else this.yaw += wrapAngle(to - this.yaw) * (1 - Math.exp(-rate * dt));
    if (r) {
      if (this.sinceDrag > 1.6) {
        this.turned = damp(wrapAngle(this.turned), 0, 3, dt);
        this.tilt = damp(this.tilt, 0, 3, dt);
      }
    } else {
      this.yaw += this.turned;
      this.turned = 0;
    }
    if (dt > 0) {
      const turn = clamp(wrapAngle(this.yaw - this.lastYaw) / dt, -2.5, 2.5);
      this.lag = damp(this.lag, r ? clamp((fwd - this.lastFwd) / dt, -9, 7) : 0, 3.2, dt);
      this.sway = damp(this.sway, car || r?.boat ? turn * clamp01(speed / 18) : 0, 3.5, dt);
    }
    this.lastFwd = fwd;
    this.lastYaw = this.yaw;
    this.fast = damp(this.fast, clamp01(speed / 40), 3, dt);
    this.camY = damp(this.camY, V.y, car?.airborne ? 5 : r?.glider ? 8 : 11, dt);

    const [back, high, aim] = !r ? [5.4, 2.05, 1.2] : car ? [r.kind === "mule" ? 7.4 : 6.5, 2.5, 1] : r.boat ? [8.2, 3, 1.1] : [8.4, 2.2, 0.4];
    const close = this.view === 1 ? 0.62 : 1, a = this.yaw + this.turned, up = this.tilt;
    let want = back * close * (1 + this.fast * 0.14) + this.lag * 0.08;
    if (this.view === 2 && r) {
      // From the bonnet, the prow or the bar
      const model = car ? this.cars.get(r.kind)!.root : r.boat ? this.boat : this.glider, q = Q.copy(model.quaternion);
      camera.position.set(0, car ? (r.kind === "mule" ? 1.28 : 0.86) : r.boat ? 1.5 : 0.05, car ? 0.5 : r.boat ? 0.35 : 0.7).applyQuaternion(q).add(model.position);
      W.set(Math.sin(this.turned), -0.06 + this.tilt * 0.3, Math.cos(this.turned)).multiplyScalar(12).applyQuaternion(q).add(camera.position);
      camera.up.copy(UP).applyQuaternion(q).lerp(UP, 0.5).normalize();
      camera.lookAt(W);
    } else {
      // Pulled in when a wall would come between
      const flat = Math.cos(up), sx = -Math.sin(a), sz = -Math.cos(a), y0 = this.camY + high * close;
      for (let i = 1; i <= 6; i++) {
        const d = (want * i) / 6, h = land.hit(V.x + sx * d * flat, V.z + sz * d * flat, 0.35, y0);
        if (h) {
          want = Math.max(1.6, d - want / 6);
          break;
        }
      }
      this.dist = want < this.dist ? damp(this.dist, want, 16, dt) : damp(this.dist, want, 4, dt);
      if (this.cut) this.dist = want;
      const out = this.sway * -0.5, d = this.dist * flat, x = V.x + sx * d - sz * out * -1, z = V.z + sz * d + sx * out * -1;
      this.shake = damp(this.shake, 0, 7, dt);
      const s = this.ctx.settings.shake ? this.shake * 0.2 + this.fast * this.fast * 0.008 : 0;
      const y = Math.max(y0 + Math.sin(up) * this.dist, land.heightAt(x, z) + 0.7, 0.6);
      camera.position.set(x + Math.sin(this.t * 71) * s, y + Math.sin(this.t * 83) * s, z + Math.cos(this.t * 67) * s);
      const lead = r ? 4 : 0.6;
      W.set(V.x + Math.sin(a) * lead, this.camY + aim, V.z + Math.cos(a) * lead);
      camera.up.copy(UP);
      camera.lookAt(W);
      camera.rotateZ(this.sway * -0.02 - (r?.glider ? r.glider.roll * 0.28 : 0));
    }
    this.cut = false;
    const fov = lerp(r ? 57 : 60, r?.glider ? 72 : 76, this.fast) + (camera.aspect < 1 ? 14 : 0);
    camera.fov = damp(camera.fov, fov, 4, dt);
    camera.updateProjectionMatrix();
  }

  private spray(dt: number): void {
    const { sim } = this, r = sim.riding, { land } = sim;
    this.due -= dt;
    if (this.due > 0) return;
    this.due = 0.022;
    if (r?.boat && r.boat.wet) {
      const b = r.boat, f = clamp01(b.speed / 18), s = Math.sin(b.yaw), c = Math.cos(b.yaw);
      if (Math.random() < f) for (const e of [-1, 1]) this.dust.emit(b.x + s * 1.2 + c * e, 0.25, b.z + c * 1.2 - s * e, b.vx * 0.35 + c * e * 3.4, 1.4 + Math.random() * 2.2 * f, b.vz * 0.35 - s * e * 3.4, { color: 0xeaf6f3, size: 0.28, grow: 1.3, life: 0.65, opacity: 0.65, gravity: 7 });
      if (Math.random() < f + 0.1) this.dust.emit(b.x - s * 2.8 + (Math.random() - 0.5), 0.12, b.z - c * 2.8 + (Math.random() - 0.5), 0, 0.15, 0, { color: 0xeaf6f3, size: 0.8, grow: 1.6, life: 1.9, opacity: 0.4 });
    }
    const car = r?.car;
    if (!car || car.airborne) return;
    const { m } = car;
    for (const i of [2, 3]) {
      const h = HUBS[i], x = car.x + m[0] * h[0] + m[6] * (h[2] - 0.4), z = car.z + m[2] * h[0] + m[8] * (h[2] - 0.4), off = land.edgeAt(x, z) > 0.4, kind = off ? "grass" : land.roads[land.roadAt(x, z)].surface, wet = sim.rain > 0.3;
      const hard = kind === "tarmac" && !wet, force = hard ? clamp01(car.slide[i] - 1.3) : clamp01((car.speed - 5) / 22) * 0.6 + clamp01(car.slide[i] - 0.7) * 0.7;
      if (Math.random() > force || car.load[i] < 200) continue;
      this.dust.emit(x, land.heightAt(x, z) + 0.15, z, car.vx * 0.22 + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.4, car.vz * 0.22 + (Math.random() - 0.5) * 2, {
        color: wet ? 0xa9bccb : { tarmac: 0xdadad6, gravel: 0xd3bb90, sand: 0xe8d3a0, snow: 0xffffff, grass: 0x94864f }[kind], size: 0.34, grow: wet ? 1.1 : 2, life: wet ? 0.45 : 1, opacity: 0.42, gravity: wet ? 5 : 0.3,
      });
    }
  }

  private sounds(p: { x: number; y: number; z: number }): void {
    const { sim } = this, r = sim.riding, car = r?.car, gas = this.over >= 0 ? 0 : this.ctx.input.value("up"), fast = clamp01(sim.speed / 34);
    if (car) this.engine.set(0.09 + gas * 0.11, (car.rpm / 60) * (r!.kind === "mule" ? 1.45 : r!.kind === "swift" ? 2.5 : 2), clamp01(gas * 0.65 + car.rpm / 14000));
    else if (r?.boat) this.engine.set(0.09 + gas * 0.1, 34 + r.boat.speed * 3.1 + gas * 22, 0.25 + gas * 0.35);
    else this.engine.set(0, 60, 0);
    if (car && !car.airborne) {
      const slip = Math.max(car.slide[2], car.slide[3], car.slide[0]), tar = !car.offRoad && sim.land.roads[sim.land.roadAt(car.x, car.z)].surface === "tarmac";
      if (tar) this.tyres.set(fast * 0.05 + clamp01(slip - 0.9) * 0.2 * fast, 700 + clamp01(slip - 0.9) * 700);
      else this.tyres.set(fast * 0.28 + clamp01(slip - 0.7) * 0.15 * fast, 1300 + fast * 1500);
    } else this.tyres.set(r?.boat?.wet ? fast * 0.3 : 0, 900 + fast * 900);
    this.air.set((r?.glider ? 0.12 + clamp01((r.glider.v - 8) / 20) * 0.45 : fast * fast * 0.26) + sim.rain * 0.09, 300 + fast * 900 + sim.rain * 1800);
    const shore = clamp01(1 - sim.land.ground(p.x, p.z) / 12) * clamp01(1.2 - p.y / 30);
    this.surf.set(shore * (0.06 + 0.05 * Math.sin(this.t * 0.7)) * (1 + sim.rain), 380 + 160 * Math.sin(this.t * 0.7));
  }

  dispose(): void {
    for (const v of [this.engine, this.tyres, this.air, this.surf]) v.stop();
    this.ctx.stage.renderer.domElement.removeEventListener("pointerdown", this.dragStart);
    removeEventListener("pointermove", this.dragMove);
    removeEventListener("pointerup", this.dragEnd);
    this.ctx.save.write();
    this.look.dispose();
    disposeScene(this.scene);
  }
}

const LEG = new THREE.Matrix4(), NOWHERE = { vx: 0, vy: 0, vz: 0 };
const STILL = { value: (a: Action) => (a === "down" ? 0.4 : 0), take: () => false };
/** Between two headings the short way round, at the same point the plain blend `mid` was taken */
const lerpYaw = (a: number, b: number, mid: number): number => (Math.abs(b - a) < 3 ? mid : b);

export default { create: (ctx, level) => new RoamSession(ctx, level) } satisfies GameModule;
