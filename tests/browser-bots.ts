/**
 * Plays the running game in a browser tab, for checking the picture and the frame cost by eye:
 *   const b = await import("/tests/browser-bots.ts"); b.attach(skerry.session); skerry.step(10)
 */
import type { TowerLevel } from "../src/games/lamp/levels.ts";
import { ClimbHands, driveCrane, driveRally, Hands, planLoad, PLANS } from "./drivers.ts";
import { solve } from "./solver.ts";

// Reaches into the session on purpose: this is a test tool
export function attach(session: any, pace = 0.6): void {
  const { sim, ctx } = session, hands = sim.bike ? new ClimbHands(sim, pace) : new Hands(), step = sim.step.bind(sim);
  let plan: { dir: number; jump: boolean }[] = [], k = 0, stop = 0, was = false;
  const level: TowerLevel | undefined = sim.map?.level, stops = level ? [...level.lamps, level.goal] : [];
  ctx.input.value = (a: string) => hands.value(a as never);
  sim.step = (dt: number) => {
    if (hands instanceof ClimbHands) hands.think(dt);
    else if (sim.car) driveRally(sim, hands, pace);
    else if (sim.ship) driveCrane(sim, hands, PLANS[sim.level.id]);
    else if (level) {
      if (k >= plan.length * 9 && stop < stops.length && sim.state.p.ground) {
        const p = sim.state.p, r = solve(level, [p.x, p.y], stops[stop++], sim.state.t, 200000);
        plan = (r?.inputs ?? []).map((i) => ({ dir: Math.floor(i / 2) - 1, jump: i % 2 === 1 }));
        k = 0;
      }
      const a = plan[Math.floor(k++ / 9)];
      hands.held = a ? { left: a.dir < 0 ? 1 : 0, right: a.dir > 0 ? 1 : 0, act: a.jump ? 1 : 0 } : {};
      if (a?.jump && !was) hands.pressed.add("act");
      was = a?.jump ?? false;
    }
    step(dt, hands);
  };
}

/** Milliseconds per frame with the GPU made to finish each one */
export function bench(skerry: any, frames = 60): { median: number; p95: number; cpu: number; calls: number; triangles: number } {
  const r = skerry.stage.renderer, gl = r.getContext(), px = new Uint8Array(4), all: number[] = [], cpu: number[] = [];
  for (let i = 0; i < frames && skerry.session; i++) {
    const t = performance.now();
    skerry.session.frame(1 / 60);
    r.render(skerry.session.scene, skerry.session.camera);
    cpu.push(performance.now() - t);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    all.push(performance.now() - t);
  }
  const at = (a: number[], q: number) => +a.sort((x, y) => x - y)[Math.floor(a.length * q)].toFixed(2);
  return { median: at(all, 0.5), p95: at(all, 0.95), cpu: at(cpu, 0.5), calls: r.info.render.calls, triangles: r.info.render.triangles };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Clicks through the real menus to a level, then hands the controls to the bot */
export async function play(game: number, level: number, pace?: number): Promise<string> {
  const now = () => (window as any).skerry;
  if (now().mode === "playing") document.querySelector<HTMLElement>(".pause")!.click();
  if (now().mode !== "island") [...document.querySelectorAll<HTMLElement>(".card .stack button")].at(-1)!.click();
  await wait(150);
  document.querySelector<HTMLElement>(".back")?.click();
  await wait(100);
  document.querySelectorAll<HTMLElement>(".sign")[game].click();
  await wait(100);
  document.querySelectorAll<HTMLElement>(".levels button")[level].click();
  for (let i = 0; i < 80 && now().mode !== "playing"; i++) await wait(100);
  if (now().session) attach(now().session, pace);
  return now().mode;
}

/** Starts any Headwind race and puts a driver of the given skill in the player's seat. Leave `skill` out to drive yourself */
export async function race(free: Record<string, unknown>, skill?: number, more: Record<string, unknown> = {}): Promise<void> {
  const [{ freeSetup, mySeat }, { profile }] = await Promise.all([import("../src/games/gp/launch.ts"), import("../src/games/gp/profile.ts")]);
  const now = () => (window as any).skerry, save = now().save, base = profile(save).free, setup = { ...freeSetup({ ...base, ...free }), ...((more.setup as object) ?? {}) };
  const old = now().session, { setup: _, ...rest } = more;
  now().launch({ mode: "free", seats: [mySeat(save, setup)], guide: true, ...rest, setup });
  for (let i = 0; i < 150 && (now().mode !== "playing" || now().session === old); i++) await wait(100);
  if (skill !== undefined) await drive(now().session, skill);
}
export async function drive(session: any, skill: number, seat = 0): Promise<void> {
  const { Driver } = await import("../src/games/gp/driver.ts"), race = session.race, me = race.you(seat), bot = new Driver(me.car, skill, 5), step = race.step.bind(race);
  let n = 0;
  race.step = (h: number) => {
    // The session reads the real controls into me.input every frame, so hand it a copy to spoil
    if (race.phase === "racing") {
      if (n++ % 4 === 0) bot.think(4 * h, race.seen, me.seen, Math.max(0, me.lap), 1);
      me.input = { ...bot.input };
    }
    step(h);
  };
}

/** The graphics chip's time per frame, one frame in full with shadows and one without, by timer query. For tuning quality levels */
export async function gpu(skerry: any, frames = 24): Promise<{ ms: number; size: string }> {
  const r = skerry.stage.renderer, gl = r.getContext() as WebGL2RenderingContext, T = gl.getExtension("EXT_disjoint_timer_query_webgl2"), all: number[] = [];
  if (!T) return { ms: 0, size: "no timer" };
  for (let i = 0; i < frames; i++) {
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = i % 2 === 0;
    const q = gl.createQuery()!;
    gl.beginQuery(T.TIME_ELAPSED_EXT, q);
    r.render(skerry.session.scene, skerry.session.camera);
    gl.endQuery(T.TIME_ELAPSED_EXT);
    gl.flush();
    for (let k = 0; k < 60 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); k++) await wait(4);
    all.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
    gl.deleteQuery(q);
  }
  const half = (odd: number) => all.filter((_, i) => i % 2 === odd).sort((a, b) => a - b)[Math.floor(frames / 4)];
  return { ms: +((half(0) + half(1)) / 2).toFixed(2), size: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}` };
}

/** How even the motion is: draws for a while and reports the spread of frame times and of how far the car moved on screen between frames */
export async function smooth(skerry: any, seconds = 3): Promise<string> {
  const s = skerry.session, was = s.frame.bind(s), dts: number[] = [], real: number[] = [], jump: number[] = [];
  let last = 0, before: any = null, step = 0;
  s.frame = (dt: number) => {
    was(dt);
    const now = performance.now(), root = s.car?.root ?? s.models?.[s.views[0].me.id].root;
    if (last) real.push(now - last);
    last = now;
    dts.push(dt * 1000);
    if (root) {
      const p = root.position.clone().sub(s.camera.position).applyQuaternion(s.camera.quaternion.clone().invert());
      if (before) {
        const d = p.distanceTo(before);
        if (dts.length > 2) jump.push(Math.abs(d - step));
        step = d;
      }
      before = p;
    }
  };
  await wait(seconds * 1000);
  s.frame = was;
  const q = (a: number[], f: number) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * f)]?.toFixed(2);
  return `${dts.length} frames, step ${q(dts, 0.05)}/${q(dts, 0.5)}/${q(dts, 0.95)} ms, real gaps p50 ${q(real, 0.5)} p95 ${q(real, 0.95)} p99 ${q(real, 0.99)}, car's jitter on screen p95 ${(+(q(jump, 0.95) ?? 0) * 1000).toFixed(0)} mm`;
}

/** Hands Shore Leave to its bot. With `errand` it starts that one from the list; otherwise it roams */
export async function roam(errand = -1, care = 0.4): Promise<any> {
  const now = () => (window as any).skerry, [{ RoamBot }, { ERRANDS }] = await Promise.all([import("./roam-bot.ts"), import("../src/games/roam/jobs.ts")]);
  now().open("shoreleave", errand < 0 ? "free" : errand);
  for (let i = 0; i < 100 && now().mode !== "playing"; i++) await wait(100);
  const s = now().session, bot = new RoamBot(s.sim, care), input = s.ctx.input;
  let last = performance.now();
  input.value = (a: any) => {
    const t = performance.now();
    if (t - last > 4) {
      bot.tick(0.04);
      last = t;
    }
    return bot.value(a);
  };
  input.take = (a: any) => bot.take(a);
  return { s, bot, sim: s.sim, begin: (i: number) => s.sim.begin(ERRANDS[i], true) };
}

/** Works the night shift: takes over each new ship as she comes in */
export function night(session: any): void {
  const frame = session.frame.bind(session);
  let on: any = null;
  session.frame = (dt: number) => {
    const { sim } = session;
    if (sim !== on) {
      on = sim;
      const hands = new Hands(), plan = planLoad(sim.level), step = sim.step.bind(sim);
      sim.step = (d: number) => {
        driveCrane(sim, hands, plan);
        step(d, hands);
      };
    }
    frame(dt);
  };
}

/** Runs a race on, frame by frame, until something is true. Seconds of game time it took, or -1 */
export function until(session: any, most: number, ok: (s: any) => boolean): number {
  for (let i = 0; i < most * 60; i++) {
    if (ok(session)) return i / 60;
    session.frame(1 / 60);
  }
  return -1;
}
