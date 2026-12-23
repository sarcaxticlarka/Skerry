import assert from "node:assert/strict";
import { test } from "node:test";
import { damp, wrapAngle } from "../src/engine/math.ts";
import { stick, wheel } from "../src/engine/steer.ts";
import { Car, CAR_HZ, type Ground } from "../src/games/rally/car.ts";
import { SURFACES } from "../src/games/rally/road.ts";
import { Boat, CRAFT, Glider } from "../src/games/roam/craft.ts";
import { ERRANDS } from "../src/games/roam/jobs.ts";
import { Island, PLACES } from "../src/games/roam/map.ts";
import { RoamSim } from "../src/games/roam/sim.ts";
import type { Surface } from "../src/games/rally/levels.ts";
import { Bike, BIKE_HZ } from "../src/games/climb/bike.ts";
import { TRAILS } from "../src/games/climb/levels.ts";
import { Trail } from "../src/games/climb/trail.ts";
import { DOCKS } from "../src/games/cargo/levels.ts";
import { DOCK_HZ, DockSim } from "../src/games/cargo/sim.ts";
import { Car as Racer, CAR_HZ as RACE_HZ } from "../src/games/gp/car.ts";
import { circuit } from "../src/games/gp/setup.ts";
import { ALL_AIDS, CLASSES, newInput, STOCK } from "../src/games/gp/spec.ts";
import { Track } from "../src/games/gp/track.ts";
import { Hands } from "./drivers.ts";

/** What players complained of once the game was online. Each of these went wrong for somebody */

const H = 1 / CAR_HZ;
const flat = (s: Surface): Ground => ({ heightAt: () => 0, surfaceAt: () => SURFACES[s], project: () => 0, eachRock() {} }) as unknown as Ground;

/** A car on endless flat ground, driven with keys that are either up or down */
function rig(kind: "hopper" | "mule" | "swift", surface: Surface) {
  const car = new Car(flat(surface), CRAFT[kind].spec), pedals = { steer: 0, throttle: 0, brake: 0, handbrake: false };
  car.put(0, 0, 0);
  const drive = (secs: number, keys: { up?: number; down?: number; left?: number }, until?: () => boolean): number => {
    for (let t = 0; t < secs; t += H) {
      pedals.steer = wheel(pedals.steer, keys.left ?? 0, H);
      pedals.throttle = damp(pedals.throttle, keys.up ?? 0, 18, H);
      pedals.brake = damp(pedals.brake, keys.down ?? 0, 18, H);
      car.step(H, pedals);
      if (until?.()) return t;
    }
    return secs;
  };
  drive(0.5, {});
  return { car, drive, reach: (kmh: number) => assert.ok(drive(30, { up: 1 }, () => car.speed * 3.6 > kmh) < 30, `${kind} never reached ${kmh}`) };
}

for (const kind of ["hopper", "mule", "swift"] as const) for (const surface of ["tarmac", "gravel"] as const) test(`brakes, ${kind} on ${surface}: stop short, never lock, and still steer`, () => {
  const a = rig(kind, surface);
  a.reach(70);
  const from = a.car.z;
  let locked = 0, n = 0;
  a.drive(8, { down: 1 }, () => (n++, a.car.spin[0] * 0.33 < a.car.speed * 0.3 && a.car.speed > 2 && locked++, a.car.vz < 0.5));
  assert.ok(a.car.z - from < (surface === "tarmac" ? 20 : 26), `${(a.car.z - from).toFixed(1)} m from 70 km/h`);
  assert.ok(locked / n < 0.05, `locked for ${((locked / n) * 100).toFixed(0)}% of it`);

  const turned = (down: number) => {
    const b = rig(kind, surface);
    b.reach(70);
    b.drive(1, { left: 1, down });
    return b.car.yaw;
  };
  assert.ok(turned(1) > turned(0) * 0.7, "braking took the steering away");
});

test("letting go of everything slows the car, and it stands still before it reverses", () => {
  const a = rig("hopper", "tarmac");
  a.reach(50);
  a.drive(3, {});
  assert.ok(a.car.speed * 3.6 < 42 && a.car.speed * 3.6 > 20, `${(a.car.speed * 3.6).toFixed(0)} km/h after three seconds`);
  a.drive(8, { down: 1 }, () => a.car.vz < 0.3);
  a.drive(0.3, { down: 1 });
  assert.ok(Math.abs(a.car.vz) < 0.5, `already backing at ${a.car.vz.toFixed(1)} m/s`);
  a.drive(1.5, { down: 1 });
  assert.ok(a.car.vz < -1, "never reversed");
});

const land = new Island(), idle = new Hands();

test("people on foot run out of the way: nobody ever jumps from one place to another", () => {
  for (const j of [0, 3, 6, 9]) for (const kmh of [30, 70]) {
    const sim = new RoamSim(land), f = sim.folk[j], car = (sim.riding = sim.crafts[0]).car!;
    for (let i = 0; i < 20; i++) sim.step(H, idle);
    const yaw = f.yaw + Math.PI, v = kmh / 3.6;
    car.put(f.x - Math.sin(yaw) * 22, f.z - Math.cos(yaw) * 22, yaw);
    Object.assign(car, { vx: Math.sin(yaw) * v, vz: Math.cos(yaw) * v });
    car.spin.fill(v / 0.33);
    for (let t = 0, x = f.x, z = f.z; t < 6; t += H) {
      sim.step(H, idle);
      const pace = Math.hypot(f.x - x, f.z - z) / H;
      assert.ok(pace < 8, `walker ${j} moved at ${pace.toFixed(0)} m/s`);
      [x, z] = [f.x, f.z];
    }
  }
});

test("traffic that is hit drives back to its lane, and doesn't snap to it", () => {
  const sim = new RoamSim(land), car = (sim.riding = sim.crafts[0]).car!, o = sim.traffic[4];
  for (let i = 0; i < 10; i++) sim.step(H, idle);
  const v = o.v + 15;
  car.put(o.x - Math.sin(o.yaw) * 7, o.z - Math.cos(o.yaw) * 7, o.yaw);
  Object.assign(car, { vx: Math.sin(o.yaw) * v, vz: Math.cos(o.yaw) * v });
  car.spin.fill(v / 0.33);
  for (let t = 0, x = o.x, z = o.z; t < 12; t += H) {
    sim.step(H, idle);
    assert.ok(Math.hypot(o.x - x, o.z - z) < 0.2, `moved ${Math.hypot(o.x - x, o.z - z).toFixed(1)} m in one step`);
    const aside = Math.abs((o.x - x) * Math.cos(o.yaw) - (o.z - z) * Math.sin(o.yaw)) / H;
    assert.ok(t < 4 || aside < 1.5, `slid sideways at ${aside.toFixed(1)} m/s`);
    [x, z] = [o.x, o.z];
  }
});

test("a stop is made by driving through it", () => {
  const sim = new RoamSim(land), errand = ERRANDS.find((e) => e.id === "late-again")!, to = PLACES.school, v = 14;
  sim.begin(errand, true);
  const car = sim.riding!.car!, yaw = to.yaw + Math.PI / 2;
  car.put(to.x - Math.sin(yaw) * 13 + Math.cos(yaw) * 6, to.z - Math.cos(yaw) * 13 - Math.sin(yaw) * 6, yaw);
  Object.assign(car, { vx: Math.sin(yaw) * v, vz: Math.cos(yaw) * v });
  car.spin.fill(v / 0.33);
  let slowest = v;
  for (let t = 0; t < 1.5 && sim.task!.step === 0; t += H) {
    sim.step(H, idle);
    slowest = Math.min(slowest, car.speed);
  }
  assert.equal(sim.task!.step, 1);
  assert.ok(slowest > 6, `had to slow to ${slowest.toFixed(1)} m/s`);
});

test("a glider errand starts where letting go still flies", () => {
  for (const e of ERRANDS.filter((e) => e.kind === "glider")) {
    const sim = new RoamSim(land);
    sim.begin(e, true);
    for (let t = 0; t < 5; t += H) sim.step(H, idle);
    assert.ok(sim.task?.vehicle?.glider?.flying, `${e.name}: down again at once`);
  }
});

test("a press that did nothing isn't saved up for later", async () => {
  const on: Record<string, (e: unknown) => void> = {};
  const g = globalThis as Record<string, unknown>, was = g.addEventListener;
  g.addEventListener = (k: string, f: (e: unknown) => void) => void (on[k] = f);
  try {
    const { Input } = await import("../src/engine/input.ts"), input = new Input();
    input.active = true;
    const press = () => on.keydown({ code: "Space", repeat: false, preventDefault() {} });
    press();
    input.poll();
    assert.equal(input.take("act"), true, "a fresh press counts");
    press();
    for (let i = 0; i < 12; i++) input.poll();
    assert.equal(input.take("act"), false, "an old one doesn't");
  } finally {
    g.addEventListener = was;
  }
});

// ── Steering: quick to answer, quick to straighten, and never more of it than was asked for ──

/** Holds left, then lets go. Seconds to half the turn it settles at, and seconds to a tenth of it afterwards */
function answer(hz: number, step: (left: number) => number): { half: number; still: number; full: number; back: number } {
  const hold = (left: number, secs: number) => Array.from({ length: Math.round(secs * hz) }, () => step(left));
  const on = hold(1, 1.6), tail = on.slice(-Math.round(hz * 0.4)), full = tail.reduce((a, b) => a + b, 0) / tail.length, off = hold(0, 1.5);
  return { full, half: on.findIndex((v) => v > full / 2) / hz, still: off.reduce((last, v, i) => (v > full * 0.1 ? i : last), 0) / hz, back: -Math.min(...off) / full };
}

for (const kind of ["hopper", "mule", "swift"] as const) for (const surface of ["tarmac", "gravel"] as const) test(`steering, ${kind} on ${surface}: answers at once, straightens, and a held key never spins it`, () => {
  for (const kmh of [50, 80, 120]) {
    const a = rig(kind, surface), slip = () => Math.abs(wrapAngle(Math.atan2(a.car.vx, a.car.vz) - a.car.yaw));
    a.car.vz = kmh / 3.6;
    a.car.spin.fill(a.car.vz / 0.33);
    let most = 0;
    const r = answer(CAR_HZ, (left) => {
      a.drive(H / 2, { left, up: 0.4 });
      most = Math.max(most, slip());
      return a.car.wy;
    });
    assert.ok(r.half < 0.13, `${kmh}: half way round after ${r.half.toFixed(2)} s`);
    assert.ok(r.still < 0.25, `${kmh}: still turning ${r.still.toFixed(2)} s after letting go`);
    assert.ok(r.back < 0.24, `${kmh}: swung back ${(r.back * 100).toFixed(0)}%`);
    assert.ok(most < 0.45, `${kmh}: ${(most * 57.3).toFixed(0)} degrees sideways`);
  }
});

test("the bicycle, the boat and the glider answer without a wait", () => {
  for (const kmh of [15, 35, 60]) {
    const trail = Object.assign(new Trail(TRAILS.find((l) => l.id === "club-run")!), { heightAt: () => 5, distAt: () => 0, eachLump() {} }), bike = new Bike(trail), i = { pedal: 0, brake: 0, steer: 0, sprint: false, hop: false };
    bike.place(40);
    bike.help = false;
    const r = answer(BIKE_HZ, (left) => {
      const was = bike.yaw;
      bike.v = kmh / 3.6;
      i.steer = wheel(i.steer, left, 1 / BIKE_HZ);
      bike.step(1 / BIKE_HZ, i);
      return wrapAngle(bike.yaw - was) * BIKE_HZ;
    });
    assert.ok(r.half < 0.12 && r.still < 0.3, `bicycle at ${kmh}: ${r.half.toFixed(2)} and ${r.still.toFixed(2)} s`);
  }
  const deep = { ground: () => -500 } as unknown as Island, boat = new Boat(), glider = new Glider();
  let s = 0;
  boat.put(0, 0, 0);
  boat.vz = 15;
  const b = answer(CAR_HZ, (left) => (boat.step(H, (s = wheel(s, left, H)), 0.8, 0, deep, () => 0), boat.turn));
  assert.ok(b.half < 0.2 && b.still < 0.4, `boat ${b.half.toFixed(2)} and ${b.still.toFixed(2)} s`);
  s = 0;
  glider.put(0, 300, 0, 0);
  glider.launch();
  const g = answer(CAR_HZ, (left) => (glider.step(H, (s = wheel(s, left, H)), 0, 0, deep, 0), glider.roll));
  assert.ok(g.half < 0.3 && g.still < 0.7, `glider ${g.half.toFixed(2)} and ${g.still.toFixed(2)} s`);
});

test("the racing car straightens when the key comes up", () => {
  for (const cls of ["skiff", "clipper"] as const) for (const kmh of [80, 160, 260]) {
    const track = new Track(circuit(7)), dt = 1 / RACE_HZ, v = kmh / 3.6;
    track.locate = (_x, _z, at, into) => void ((into[0] = at), (into[1] = 0));
    for (const a of [track.wallL, track.wallR]) a.fill(1e6);
    for (const a of [track.grade, track.crest]) a.fill(0);
    const car = new Racer(track, CLASSES[cls], { road: "asphalt", wet: 0, air: 20, heat: 0, wear: 0, damage: 0 }, "medium", STOCK, ALL_AIDS), i = newInput();
    car.put(0, 0, v);
    const r = answer(RACE_HZ, (left) => {
      i.steer = left;
      i.throttle = Math.max(0, Math.min(1, (v - car.speed) * 0.5 + 0.2));
      car.step(dt, i);
      return car.spinRate;
    });
    assert.ok(r.half < 0.1 && r.still < 0.45, `${cls} at ${kmh}: ${r.half.toFixed(2)} and ${r.still.toFixed(2)} s`);
  }
});

test("a load on the crane stops swinging while you watch", () => {
  const sim = new DockSim(DOCKS[0]), hands = new Hands(), run = (secs: number, each?: () => void) => {
    for (let t = 0; t < secs; t += 1 / DOCK_HZ) sim.step(1 / DOCK_HZ, hands), each?.();
  };
  while (sim.phase !== "carrying") sim.step(1 / DOCK_HZ, hands);
  run(2);
  hands.held = { right: 1 };
  const from = sim.trolley;
  run(1);
  assert.ok(sim.trolley - from > 4.8, `only ${(sim.trolley - from).toFixed(1)} m in a second`);
  hands.held = {};
  run(3.5);
  let swing = 0;
  run(2, () => (swing = Math.max(swing, Math.abs(sim.current!.body.x - sim.trolley))));
  assert.ok(swing < 0.3, `still swinging ${swing.toFixed(2)} m`);
});

test("hands on the wheel: a tap is small, holding gives everything, and a stick is fine in the middle", () => {
  const hold = (from: number, to: number, secs: number) => {
    for (let t = 0; t < secs; t += H) from = wheel(from, to, H);
    return from;
  };
  assert.ok(hold(0, 1, 0.03) < 0.45);
  assert.equal(hold(0, 1, 0.6), 1);
  assert.equal(hold(1, 0, 0.4), 0);
  assert.ok(hold(1, -1, 0.05) < 0, "slow to change sides");
  assert.ok(stick(0.3) < 0.2 && stick(1) === 1 && stick(-0.5) === -stick(0.5));
});
