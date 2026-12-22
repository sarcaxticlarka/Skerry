import * as THREE from "three";
import { Clock, h, Live, svg } from "../../app/dom.ts";
import { Kit, paint } from "../../engine/kit.ts";
import { FixedStep } from "../../engine/loop.ts";
import { clamp, clamp01, damp, lerp, rng } from "../../engine/math.ts";
import { aimSun, disposeScene } from "../../engine/stage.ts";
import { Particles, Sea, Sky } from "../../engine/world.ts";
import { cottage, INK, lighthouse } from "../models.ts";
import type { GameContext, GameModule, GameSession } from "../types.ts";
import { CARGO, DOCKS, type CargoKind } from "./levels.ts";
import { cargoModel, shipModel } from "./models.ts";
import { ALLOWED, shiftShip, startShift, type Shift } from "./shift.ts";
import { feat, setFeat, today } from "../feats.ts";
import { DOCK_HZ, DockSim, QUAY_X, QUAY_Y, RAIL_Y, type Piece } from "./sim.ts";

interface Drawn {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  a: number;
}

class DockSession implements GameSession {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 1, 1400);
  private readonly ctx: GameContext;
  private sim: DockSim;
  private shift: Shift | null = null;
  /** The ship just loaded, on her way out, and how far off the next one still is */
  private leaving: { things: THREE.Mesh[]; hull: THREE.BufferGeometry; x: number; v: number } | null = null;
  private away = 0;
  private readonly clock = new FixedStep(DOCK_HZ);
  private readonly sky: Sky;
  private readonly sea: Sea;
  private readonly sun: THREE.DirectionalLight;
  private ship: Drawn;
  private readonly pieces = new Map<Piece, Drawn>();
  private readonly shapes = new Map<CargoKind, THREE.BufferGeometry>();
  private readonly mat = paint();
  private readonly trolley: THREE.Mesh;
  private readonly hook: THREE.Mesh;
  private readonly ropes: THREE.Mesh[];
  private readonly plumb: THREE.Line;
  private readonly sock = new THREE.Group();
  private readonly spray = new Particles(220);
  private readonly rain: Particles | null;
  private hud: DockHud;
  private readonly was = { trolley: 0, rope: 0 };
  private camX = 0;
  private camY = 6;
  private t = 0;
  private done = 0;
  private readonly winch;
  private readonly wind;
  private readonly water;

  constructor(ctx: GameContext, index: number) {
    this.ctx = ctx;
    this.shift = ctx.custom === "shift" ? startShift(today()) : null;
    const level = this.shift ? shiftShip(this.shift) : DOCKS[index], l = level.look, { scene } = this;
    this.sim = new DockSim(level);
    scene.fog = new THREE.Fog(l.fog, this.shift ? 62 : 70, this.shift ? 230 : 480);
    this.sky = new Sky(l.sky);
    this.sea = new Sea(l.sea);
    this.sea.mesh.position.z = -30;
    this.sun = ctx.stage.sun(l.sun, l.sunPower, [-0.35, 0.8, 0.55], 21);
    aimSun(this.sun, -3, 6, 0);
    scene.add(this.sky.mesh, this.sea.mesh, this.sun, this.sun.target, new THREE.HemisphereLight(l.ambientSky, l.ambientGround, l.ambient));
    this.harbour();
    if (this.shift) this.lamps();
    this.ship = this.launch();

    this.trolley = new Kit().box(2.2, 0.7, 2, INK.yellow, { at: [0, 0.75, 0] }).box(1.1, 1, 1, INK.white, { at: [0.2, 0, 1.2] }).box(0.9, 0.5, 0.06, INK.glass, { at: [0.2, 0.1, 1.72] }).tube(0.35, 0.35, 0.9, 10, INK.black, { at: [0, 0.35, 0], rot: [Math.PI / 2, 0, 0] }).mesh(this.mat);
    this.hook = new Kit().box(0.7, 0.4, 0.5, INK.red, { at: [0, 0.4, 0] }).box(0.12, 0.3, 0.12, INK.black, { at: [0, 0.12, 0] }).box(0.3, 0.1, 0.12, INK.black).mesh(this.mat);
    const rg = new THREE.CylinderGeometry(0.035, 0.035, 1, 5).translate(0, -0.5, 0), rm = new THREE.MeshLambertMaterial({ color: INK.black });
    this.ropes = [-0.2, 0.2].map(() => new THREE.Mesh(rg, rm));
    this.plumb = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, dashSize: 0.3, gapSize: 0.25 }));
    scene.add(this.trolley, this.hook, ...this.ropes, this.plumb, this.spray.points);
    this.rain = l.rain ? new Particles(500) : null;
    if (this.rain) scene.add(this.rain.points);
    this.hud = new DockHud(ctx.hud, this.sim, this.shift);
    this.winch = ctx.audio.engineVoice();
    this.wind = ctx.audio.noiseVoice("bandpass", 480, 0.9);
    this.water = ctx.audio.noiseVoice("lowpass", 380);
    this.remember();
  }

  /** After dark: lit windows across the bay, and lamps on the quay and the crane */
  private lamps(): void {
    const k = new Kit(), r = rng(40), warm = 0xffcf78;
    for (let i = 0; i < 17; i++) {
      const x = -44 + i * 7.4 + r() * 2;
      k.box(0.25, 3.4, 0.25, 0x20303a, { at: [x, 3, -93.8] }).ball(0.42, warm, { at: [x, 5, -93.8] }, 1);
      for (let y = 0; y < 3; y++) k.box(0.5, 0.12, 0.1, 0x9a7a4a, { at: [x + Math.sin(y * 2 + i) * 0.4, 0.9 - y * 0.75, -92.9] });
    }
    for (let i = 0; i < 16; i++) k.box(0.7, 0.8, 0.1, warm, { at: [-46 + i * 7.1 + r() * 3, 9 + r() * 5, -118 - r() * 3] });
    for (const x of [-34, 12.5]) k.ball(0.32, 0xff6a50, { at: [x, RAIL_Y + 5, 0] }, 1);
    for (let x = -11; x < 11; x += 5.5) k.box(1, 0.18, 0.5, 0xfff1cc, { at: [x, RAIL_Y + 1.2, 0.95] });
    this.scene.add(new THREE.Mesh(k.geometry(), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
  }

  private launch(): Drawn {
    const { level } = this.sim, mesh = new THREE.Mesh(shipModel(level.deck, level.bulwark, level.look.hull), this.mat);
    mesh.castShadow = mesh.receiveShadow = true;
    this.scene.add(mesh);
    return { mesh, x: 0, y: 0, a: 0 };
  }

  /** She's away: count what she took, and bring the next one in */
  private castOff(s: Shift): void {
    const { sim, ctx } = this;
    this.leaving?.things.forEach((m) => this.scene.remove(m));
    this.leaving?.hull.dispose();
    const next: Shift = (this.shift = { ...s, ships: s.ships + 1, lost: s.lost + sim.lost + sim.left, tonnes: s.tonnes + sim.tonnes, care: s.care + sim.care, chain: sim.chain, time: s.time + sim.time });
    if (next.lost > ALLOWED) return this.knockOff(next, "Too much left behind");
    const things = [this.ship.mesh];
    for (const [p, d] of this.pieces) p.state === "waiting" ? this.scene.remove(d.mesh) : things.push(d.mesh);
    this.leaving = { things, hull: this.ship.mesh.geometry, x: 0, v: 0 };
    this.pieces.clear();
    this.sim = new DockSim(shiftShip(next), next.chain);
    this.sim.trolley = sim.trolley;
    this.sim.rope.length = sim.rope.length;
    this.ship = this.launch();
    this.away = 1;
    this.done = 0;
    this.hud.root.remove();
    this.hud = new DockHud(ctx.hud, this.sim, next);
    this.hud.say(next.ships % 5 ? this.sim.level.name : `${next.ships} ships sent off`, sim.left ? `${sim.left} left on the quay` : "comes alongside", sim.left ? "drop" : "");
    this.remember();
  }

  private knockOff(s: Shift, title: string): void {
    const { ctx } = this, id = "deadweight/shift", t = Math.round(s.tonnes), before = feat(ctx.save, id), best = setFeat(ctx.save, id, t);
    ctx.done({
      kicker: "The Night Shift", title: best && before ? "Your best night yet" : title, big: `${t} tonnes`,
      note: best ? "More than you've ever loaded. There are new ships tomorrow night." : `Your best is ${before} tonnes. There are new ships tomorrow night.`,
      lines: [["Ships sent off", String(s.ships)], ["Lost or left behind", String(s.lost)], ["Time worked", `${Math.floor(s.time / 60)}:${String(Math.floor(s.time % 60)).padStart(2, "0")}`]],
      pay: ([["Tonnage", t * 3], ["Soft landings", Math.min(300, s.care)], ["New best", best && before ? 50 : 0]] as [string, number][]).filter((p) => p[1]),
      actions: [{ label: "Work another", run: (c) => c.start("shift", { kicker: "Deadweight", title: "The Night Shift", hint: "She sails on time, loaded or not." }) }, { label: "All ships", run: (c) => c.hub() }],
    });
  }

  /** Quay, gantry, warehouses: the harbour never moves, so it is all one mesh */
  private harbour(): void {
    const k = new Kit(), r = rng(12), edge = QUAY_X + 1.1;
    const quayW = 60;
    k.box(quayW, QUAY_Y + 6, 26, 0x9a978a, { at: [edge - quayW / 2, (QUAY_Y - 6) / 2, -6] }).box(quayW + 0.4, 0.4, 26.4, 0xc4c0b0, { at: [edge - quayW / 2 + 0.2, QUAY_Y - 0.19, -6] });
    for (let i = 0; i < 40; i++) k.box(1.7, 0.55, 0.1, r() < 0.5 ? 0x8b887c : 0xa8a598, { at: [edge - 1 - r() * 34, -1.4 + Math.floor(r() * 4) * 0.62, 7.02] });
    for (const y of [-0.5, 0.4]) k.add(new THREE.TorusGeometry(0.5, 0.2, 6, 12), INK.black, { at: [edge + 0.15, y, 2], rot: [0, Math.PI / 2, 0] });
    for (const z of [5, -1, -6]) k.tube(0.28, 0.22, 0.7, 10, INK.yellow, { at: [edge - 0.8, QUAY_Y + 0.3, z] }).tube(0.36, 0.36, 0.12, 10, INK.yellow, { at: [edge - 0.8, QUAY_Y + 0.66, z] });
    // Gantry: a rail over the water, legs behind the ship
    const rail = RAIL_Y + 1.5;
    for (const z of [-0.8, 0.8]) k.box(60, 0.35, 0.35, INK.red, { at: [-17, rail, z] }).box(60, 0.2, 0.3, INK.red, { at: [-17, rail + 1.7, z] });
    for (let x = -46; x < 13; x += 2) for (const z of [-0.8, 0.8]) k.box(0.13, 2.1, 0.13, INK.red, { at: [x + 1, rail + 0.85, z], rot: [0, 0, (x / 2) % 2 ? 0.68 : -0.68] });
    for (const x of [-34, 12.5]) {
      for (const s of [-1, 1]) k.box(0.7, 24, 0.7, INK.red, { at: [x + s * 1.6, 6, -7], rot: [0, 0, s * 0.09] });
      for (const y of [2, 7, 12]) k.box(3.6, 0.35, 0.4, INK.red, { at: [x, y, -7] });
      k.box(1, 1, 9, INK.red, { at: [x, rail + 2, -3.4] });
    }
    k.box(4, 2, 4, 0x8d8a7e, { at: [12.5, -0.3, -7] }).box(0.12, 1.2, 0.12, INK.white, { at: [13, rail + 2.4, 0.8] });
    k.box(60, 0.05, 0.05, INK.white, { at: [-17, rail + 2.6, 0.8] });
    // Across the bay
    const hill = (x: number, z: number, w: number, hgt: number, c: number) => k.ball(1, c, { at: [x, -2, z], scale: [w, hgt, w * 0.5] }, 2);
    hill(-70, -150, 75, 22, 0x7f8f4f);
    hill(15, -175, 70, 15, 0x8b9a58);
    hill(75, -140, 46, 26, 0x74854a);
    for (let i = 0; i < 9; i++) cottage(k, [-34 + i * 11 + r() * 4, 1.5, -104 - r() * 14], r() * 1.2 - 0.6, 1.5, [INK.white, 0xe2b04a, 0xc9594a, 0x6f9fb0][i % 4], i % 3 ? 0x55606a : 0x8a3b2e);
    k.box(130, 3, 8, 0x8f8c80, { at: [8, 0, -98] });
    lighthouse(k, [64, 20, -140], 1.3);
    // Sheds on the quay
    for (const [x, c] of [[-24, INK.blue], [-37, INK.rust], [-50, 0x2f6b57]] as const) {
      k.slab([[-5.4, 0], [5.4, 0], [5.4, 5], [0, 7.2], [-5.4, 5]], 9, c, { at: [x, QUAY_Y, -13] }).box(3.6, 3.8, 0.2, INK.white, { at: [x, QUAY_Y + 1.9, -8.45] });
      for (let i = -1; i <= 1; i++) k.box(0.1, 3.8, 0.24, INK.steel, { at: [x + i * 0.9, QUAY_Y + 1.9, -8.43] });
    }
    const m = k.mesh(this.mat);
    this.scene.add(m);

    // Windsock on the crane, showing exactly the wind the cargo feels
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.34 - i * 0.06, 0.4 - i * 0.06, 0.75, 8).rotateZ(-Math.PI / 2).translate(0.4 + i * 0.75, 0, 0), new THREE.MeshLambertMaterial({ color: i % 2 ? INK.white : INK.red }));
      this.sock.add(s);
    }
    this.sock.position.set(13, RAIL_Y + 4.5, 0.8);
    this.scene.add(this.sock);
  }

  private remember(): void {
    const { sim } = this;
    this.was.trolley = sim.trolley;
    this.was.rope = sim.rope.length;
    Object.assign(this.ship, { x: sim.ship.x, y: sim.ship.y, a: sim.ship.a });
    for (const p of sim.pieces) {
      let d = this.pieces.get(p);
      if (!d) {
        let g = this.shapes.get(p.kind);
        if (!g) this.shapes.set(p.kind, (g = cargoModel(p.kind)));
        const mesh = new THREE.Mesh(g, this.mat);
        mesh.castShadow = mesh.receiveShadow = true;
        this.scene.add(mesh);
        this.pieces.set(p, (d = { mesh, x: 0, y: 0, a: 0 }));
      }
      d.x = p.body.x;
      d.y = p.body.y;
      d.a = p.body.a;
    }
  }

  frame(dt: number): void {
    const { sim, ctx } = this, { audio } = ctx;
    this.t += dt;
    // The next ship slows into her berth; nothing starts until she is there
    this.away = Math.max(0, this.away - dt / 2.6);
    const off = this.away ** 2 * 52;
    const alpha = this.clock.advance(dt, (step) => {
      if (this.away > 0) return void ctx.input.take("act");
      this.remember();
      sim.step(step, ctx.input);
      if (sim.clunk > 0) audio.burst({ freq: 340, to: 70, dur: 0.2, level: clamp(sim.clunk * 0.06, 0.05, 0.6) });
      if (sim.splash) this.splash(sim.splash);
      if (sim.landed) this.praise(sim.landed);
    });
    const draw = (d: Drawn, x: number, y: number, a: number) => {
      d.mesh.position.set(lerp(d.x, x, alpha), lerp(d.y, y, alpha), 0);
      d.mesh.rotation.z = lerp(d.a, a, alpha);
    };
    draw(this.ship, sim.ship.x, sim.ship.y, sim.ship.a);
    this.ship.mesh.position.x += off;
    this.sail(dt);
    for (const [p, d] of this.pieces) {
      if (!sim.pieces.includes(p)) {
        this.scene.remove(d.mesh);
        this.pieces.delete(p);
        continue;
      }
      draw(d, p.body.x, p.body.y, p.body.a);
      if (p.state === "waiting" && Math.abs(d.x - p.body.x) > 0.01) d.mesh.position.x = p.body.x;
      if (p.state === "waiting") d.mesh.position.x -= off * 0.55;
    }

    const tx = lerp(this.was.trolley, sim.trolley, alpha), len = lerp(this.was.rope, sim.rope.length, alpha);
    this.trolley.position.set(tx, RAIL_Y, 0);
    const held = sim.rope.body && sim.current ? this.pieces.get(sim.current) : null;
    let hx = tx, hy = RAIL_Y - len;
    if (held) {
      const g = sim.rope.grip, a = held.mesh.rotation.z;
      hx = held.mesh.position.x - Math.sin(a) * g;
      hy = held.mesh.position.y + Math.cos(a) * g;
    }
    this.hook.position.set(hx, hy, 0);
    const lean = Math.atan2(hx - tx, RAIL_Y - hy);
    this.hook.rotation.z = lean;
    this.ropes.forEach((r, i) => {
      const o = i ? 0.2 : -0.2;
      r.position.set(tx + o, RAIL_Y + 0.4, 0);
      r.scale.y = Math.hypot(hx - tx, RAIL_Y - hy - 0.2);
      r.rotation.z = lean;
    });
    this.plumb.visible = held !== null && held !== undefined;
    if (held) {
      const c = CARGO[sim.current!.kind], y = held.mesh.position.y - c.h / 2;
      const floor = sim.floor(sim.current!);
      this.plumb.position.set(held.mesh.position.x, y, 0.9);
      this.plumb.scale.y = Math.max(0.01, y - floor);
      this.plumb.computeLineDistances();
      (this.plumb.material as THREE.LineDashedMaterial).scale = this.plumb.scale.y;
    }
    this.sock.rotation.z = -Math.PI / 2 + (Math.PI / 2) * clamp01(Math.abs(sim.windNow) / 75) * 0.95 + Math.sin(this.t * 6) * 0.05;
    this.sock.rotation.y = sim.windNow < 0 ? Math.PI : 0;

    this.view(dt, held?.mesh.position.y ?? 5, tx);
    this.weather(dt);
    this.sky.update(this.t, this.camera);
    this.sea.mesh.position.y = sim.waterAt(0) * 0.5;
    this.sea.update(this.t);
    this.spray.update(dt, ctx.stage.renderer.domElement.height);
    this.rain?.update(dt, ctx.stage.renderer.domElement.height);
    this.hud.update(dt);

    const speed = Math.abs(sim.trolley - this.was.trolley) * DOCK_HZ, hoist = Math.abs(sim.rope.length - this.was.rope) * DOCK_HZ;
    this.winch.set(clamp01(speed * 0.007 + hoist * 0.012), 46 + speed * 5 + hoist * 9, 0.1);
    this.wind.set(clamp01(Math.abs(sim.windNow) / 100) * 0.4, 420 + Math.abs(sim.windNow) * 4);
    this.water.set(0.09 + sim.level.swell * 0.4, 380);

    if (sim.phase === "won" || sim.phase === "lost") this.end(dt);
  }

  private end(dt: number): void {
    const { sim, ctx } = this;
    if (this.done === 0 && sim.phase === "won") {
      // The ship's own horn
      for (const f of [147, 185]) ctx.audio.tone({ from: f, dur: 1.5, level: 0.16, type: "sawtooth", attack: 0.08 });
    }
    this.done += dt;
    if (this.shift && sim.phase === "won") return this.done > 0.7 ? this.castOff(this.shift) : undefined;
    if (this.done < 1.7 || this.done > 100) return;
    this.done = 101;
    if (this.shift) {
      const s = this.shift;
      return this.knockOff({ ...s, lost: s.lost + sim.lost, tonnes: s.tonnes, care: s.care + sim.care, time: s.time + sim.time }, sim.capsized ? "Capsized" : "Too much overboard");
    }
    if (sim.phase === "lost") {
      if (sim.capsized) ctx.lose("Capsized", "Too much weight on one side. Spread the heavy pieces across the deck.");
      else ctx.lose("Too much overboard", `${sim.lost} pieces in the harbour. The harbour master has seen enough.`);
    } else ctx.win({ time: sim.time, marks: sim.marks, lines: [["Lost overboard", String(sim.lost)], ["Final list", `${Math.abs(sim.list).toFixed(1)}°`]], pay: sim.care ? [["Soft landings", Math.min(120, sim.care)]] : [] });
  }

  /** The loaded ship draws away to the right, cargo and all */
  private sail(dt: number): void {
    const s = this.leaving;
    if (!s) return;
    s.v = Math.min(26, s.v + 17 * dt);
    s.x += s.v * dt;
    for (const m of s.things) m.position.x += s.v * dt;
    if (Math.random() < dt * 40) this.spray.emit(s.x - 5, 0.15, 1.5 + Math.random(), 4, 1 + Math.random() * 2, 0, { color: 0xdfeaec, size: 0.35, grow: 1, life: 0.8, gravity: 5, opacity: 0.6 });
    if (s.x < 60) return;
    for (const m of s.things) this.scene.remove(m);
    s.hull.dispose();
    this.leaving = null;
  }

  private praise(l: NonNullable<DockSim["landed"]>): void {
    const { audio } = this.ctx;
    if (l.grade === "hard") {
      if (l.chain === 0) this.jolt = 1;
      return;
    }
    if (!l.points) return;
    this.hud.say(l.grade === "feather" ? "Like a feather" : "Set down soft", `+${l.points}${l.chain > 1 ? `, ${l.chain} in a row` : ""}`, l.grade === "feather" ? "bank" : "");
    audio.tone({ from: 392 * 2 ** (Math.min(4, l.chain - 1) / 6), dur: 0.35, level: 0.1, type: "triangle" });
    for (let i = 0; i < 6; i++) this.spray.emit(l.x + (i - 2.5) * 0.4, l.y - 0.6, 0.9, (i - 2.5) * 0.6, 0.5, 0.4, { color: 0xe8e2cf, size: 0.25, grow: 0.8, life: 0.5, opacity: 0.4 });
  }
  /** A heavy landing is felt, 1 to 0 */
  private jolt = 0;

  private splash(p: Piece): void {
    this.ctx.audio.burst({ freq: 1600, to: 200, dur: 0.7, level: 0.55 });
    for (let i = 0; i < 40; i++) this.spray.emit(p.body.x + (Math.random() - 0.5) * 1.6, 0.1, (Math.random() - 0.3) * 1.6, (Math.random() - 0.5) * 5, 3 + Math.random() * 7, (Math.random() - 0.3) * 3, { color: 0xf4fbf8, size: 0.3, grow: 0.4, life: 0.9, gravity: 13, opacity: 0.85 });
  }

  private view(dt: number, loadY: number, tx: number): void {
    const { camera, sim } = this, a = camera.aspect;
    // Wide enough for the ship and the hook; on a tall phone, the quay is left out of shot
    const wide = a > 1.2 ? 29 : 21, tall = Math.max(19.6, wide / a);
    const fetching = sim.phase === "fetching";
    this.camX = damp(this.camX, (a > 1.2 ? -2.6 : 0) + (a > 1.2 ? clamp(tx, -16, 8) * 0.12 : fetching ? clamp(tx, -10, 0) * 0.3 : 0), 2.2, dt);
    this.camY = damp(this.camY, 7 + (loadY - 6) * 0.06, 2, dt);
    const dist = tall / 2 / Math.tan((camera.fov * Math.PI) / 360);
    this.jolt = damp(this.jolt, 0, 9, dt);
    const j = this.ctx.settings.shake ? Math.sin(this.t * 60) * this.jolt * 0.12 : 0;
    camera.position.set(this.camX + 3.5, this.camY + 3.6 + j, dist);
    camera.lookAt(this.camX, this.camY, 0);
  }

  private weather(dt: number): void {
    if (!this.rain) return;
    const w = this.sim.windNow * 0.12;
    for (let i = 0; i < Math.min(30, dt * 620); i++) this.rain.emit(-20 + Math.random() * 40, 21, Math.random() * 9 - 2, w, -30, 0, { color: 0xd7e4e6, size: 0.075, life: 0.72, opacity: 0.6 });
  }

  dispose(): void {
    this.leaving?.hull.dispose();
    this.winch.stop();
    this.wind.stop();
    this.water.stop();
    for (const g of this.shapes.values()) g.dispose();
    disposeScene(this.scene);
  }
}

class DockHud {
  private readonly sim: DockSim;
  private readonly time = new Clock();
  private readonly spare = new Live("rally-target");
  private readonly list = h("ol", { class: "dock-list" });
  private readonly items: HTMLElement[];
  private readonly needle: SVGElement;
  private readonly degrees = new Live("dock-deg");
  private readonly call = new Live("dock-call", "div");
  private readonly tons = new Live("dock-tons");
  private readonly shift: Shift | null;
  readonly root = h("div", { style: "display:contents" });
  private readonly trick = h("div", { class: "rally-trick" });
  private readonly trickName = h("b", null);
  private readonly trickWorth = h("span", null);
  private trickFor = 0;

  constructor(parent: HTMLElement, sim: DockSim, shift: Shift | null) {
    const { root } = this;
    parent.append(root);
    this.trick.append(this.trickName, this.trickWorth);
    root.append(this.trick);
    this.shift = shift;
    this.sim = sim;
    this.items = sim.level.manifest.map((k) => h("li", null, CARGO[k].name));
    this.list.append(...this.items);
    const dial = svg("0 0 120 66", `<path class="arc" d="M10 60a50 50 0 0 1 100 0"/><path class="ok" d="M54.8 10.3a50 50 0 0 1 10.4 0"/><path class="ticks" d="M60 10v7M35 16.7l3.5 6M85 16.7l-3.5 6M16.7 35l6 3.5M103.3 35l-6 3.5"/><path class="needle" d="M60 60V16"/><circle cx="60" cy="60" r="5"/>`, "dial");
    this.needle = dial.querySelector(".needle")!;
    root.append(h("div", { class: "hud-tl" }, this.time.el, this.spare.el, shift ? this.tons.el : ""), h("div", { class: "hud-tr dock-manifest" }, this.list), h("div", { class: "dock-dial" }, dial, this.degrees.el), this.call.el);
  }

  say(name: string, worth: string, kind: string): void {
    this.trickName.textContent = name;
    this.trickWorth.textContent = worth;
    this.trick.className = `rally-trick ${kind}`;
    void this.trick.offsetWidth;
    this.trick.classList.add("on");
    this.trickFor = 2;
  }

  update(dt: number): void {
    const { sim } = this, { sails } = sim.level;
    if (this.trickFor > 0 && (this.trickFor -= dt) <= 0) this.trick.classList.remove("on");
    this.time.set(sails === undefined ? sim.time : Math.max(0, sails - sim.time));
    this.time.el.classList.toggle("low", sails !== undefined && sails - sim.time < 12);
    if (this.shift) this.tons.set(`Ship ${this.shift.ships + 1}, ${Math.round(this.shift.tonnes + sim.tonnes)} t loaded`);
    const left = sim.level.spare - sim.lost;
    this.spare.set(left < 0 ? "none to spare" : sim.lost === 0 ? "nothing lost" : `${left} more ${left === 1 ? "loss" : "losses"} allowed`);
    this.items.forEach((el, i) => {
      const p = sim.pieces.find((q) => q.order === i && q.state !== "lost");
      const c = p?.state === "aboard" || p?.state === "dropped" ? "aboard" : p && p === sim.current ? "now" : "";
      if (el.className !== c) el.className = c;
    });
    // Ten degrees of list is a lot, so the dial shows five for every one
    this.needle.style.transform = `rotate(${clamp(-sim.list * 5, -85, 85).toFixed(1)}deg)`;
    this.degrees.set(`${Math.abs(sim.list).toFixed(0)}° list`);
    this.call.set(sim.phase === "settling" && sim.steady > 0.2 ? `Hold steady ${Math.ceil(sim.holdFor - sim.steady)}` : sim.phase === "won" ? "Cast off" : sim.phase === "lost" ? "Stop" : "");
  }
}

export default { create: (ctx, level) => new DockSession(ctx, level) } satisfies GameModule;
