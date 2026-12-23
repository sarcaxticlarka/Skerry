import { formatTime } from "../../app/dom.ts";
import type { Save } from "../../engine/save.ts";
import type { GameContext, Intro } from "../types.ts";
import { ordinal } from "../gp/setup.ts";
import { classOf, HELPS, LEVELS } from "./cars.ts";
import { duelEdge, duelLeg, EVENTS, firstDuel, isDuel, type DuelRun, type RoadEvent } from "./events.ts";
import { keep, mySeat, profile } from "./profile.ts";
import { Race } from "./race.ts";

export const goal = (e: RoadEvent): string => `Finish ${ordinal(e.pass)} or better`;
export const weather = (e: RoadEvent): string => (e.wet[0] > 0.3 ? "rain" : e.wet[1] > 0.3 ? "rain on the way" : "dry");
const HOUR = { dawn: "dawn", noon: "midday", gold: "golden hour", dusk: "dusk", night: "night", grey: "overcast" };
export const describe = (e: RoadEvent): string => `${e.laps < 2 ? "Sprint" : `${e.laps} laps`}, ${e.rivals} ${e.rivals === 1 ? "rival" : "rivals"}, ${HOUR[e.hour]}, ${weather(e)}`;

/** Which race this is, made from whatever the menus handed over */
export function setUp(ctx: Pick<GameContext, "save" | "custom">, level: number, name: string): { race: Race; duel: DuelRun | null } {
  const seat = mySeat(ctx.save, name), p = profile(ctx.save);
  if (isDuel(ctx.custom)) return { race: new Race(duelLeg(ctx.custom.day, ctx.custom.leg), seat, { edge: duelEdge(ctx.custom.leg) }), duel: ctx.custom };
  return { race: new Race(EVENTS[level], seat, { skill: LEVELS.find((l) => l.id === p.level)!.skill }), duel: null };
}
export function duelLaunch(run: DuelRun = firstDuel(Math.floor(Date.now() / 864e5))): [DuelRun, Intro] {
  const e = duelLeg(run.day, run.leg);
  return [run, { kicker: `The Gauntlet, rival ${run.leg}`, title: e.name, hint: `${e.hint} ${describe(e)}.` }];
}

/** Points for a finished race, itemised */
export function pay(save: Save, race: Race): [string, number][] {
  const p = profile(save), { place } = race.me, prize = Math.round(race.event.prize * ([1, 0.7, 0.5, 0.3, 0.2][place - 1] ?? 0.12)), out: [string, number][] = [[`${ordinal(place)} place`, prize]];
  const skill = Math.min(120, Math.round(race.banked / 25)), more = HELPS.find((h) => h.id === p.help)!.pay + LEVELS.find((l) => l.id === p.level)!.pay;
  if (skill) out.push([`Skill: ${race.banked.toLocaleString("en-GB")}`, skill]);
  if (more > 0) out.push([`Harder settings: +${Math.round(more * 100)}%`, Math.round(prize * more)]);
  if (race.event.rivals > 1 && place === 1 && !race.rewinds && !race.hits && !race.rails) out.push(["Clean win, no rewinds", Math.round(prize * 0.25)]);
  return out;
}

export function finish(ctx: GameContext, race: Race, duel: DuelRun | null): void {
  const { save } = ctx, { me } = race, order = race.standings, won = me.place === 1, items = pay(save, race), first = order[0].finish!;
  const lines: [string, string][] = [["Place", `${ordinal(me.place)} of ${race.entries.length}`], ["Time", formatTime(me.finish!)], ["Top speed", `${Math.round(race.topSpeed * 3.6)} km/h`]];
  if (race.laps > 1) lines.push(["Best lap", formatTime(race.bestLap)]);
  if (won && order[1]) lines.push(["Won by", `${(order[1].finish! - me.finish!).toFixed(2)} s`]);
  else if (!won) lines.push(["Behind the winner", `${(me.finish! - first).toFixed(2)} s`]);
  if (race.rewinds) lines.push(["Rewinds", String(race.rewinds)]);
  ctx.count("skill", race.banked);
  if (won) ctx.count("rl/win");
  if (duel) {
    const total = duel.pay + (won ? race.event.prize : 0);
    if (won) {
      ctx.count("duel");
      keep(save, { duels: Math.max(profile(save).duels, duel.leg) });
      const [next, intro] = duelLaunch({ ...duel, leg: duel.leg + 1, pay: total });
      return ctx.done({ kicker: `The Gauntlet, rival ${duel.leg}`, title: "You win", note: `Next is a quicker car: ${intro.title}.`, lines, pay: [[`Rival ${duel.leg} beaten`, race.event.prize], ...items.slice(1)], actions: [{ label: "Next rival", sub: intro.title, run: (s) => s.start(next, intro) }, { label: "Stop here", run: (s) => s.hub("duels") }] });
    }
    return ctx.done({ kicker: "The Gauntlet", title: duel.leg === 1 ? "Beaten by the first" : `Beaten by rival ${duel.leg}`, big: `${duel.leg - 1} won`, note: `Your best is ${Math.max(profile(save).duels, duel.leg - 1)}. A quicker car goes further.`, lines, pay: items.slice(1), actions: [{ label: "Start again", run: (s) => s.start(...duelLaunch()) }, { label: "Back to the garage", run: (s) => s.hub("duels") }] });
  }
  if (me.place <= race.event.pass) ctx.win({ time: me.finish!, marks: race.marks, lines, pay: items });
  else ctx.lose(`${ordinal(me.place)}: not quite`, `${goal(race.event)} to go on. Tuck in behind the car ahead, brake before the bend, and spend your points on the car.`, items);
}
export { classOf };
