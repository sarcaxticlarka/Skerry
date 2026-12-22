import { formatTime } from "../../app/dom.ts";
import type { Save } from "../../engine/save.ts";
import { services } from "../../services/index.ts";
import type { Card, GameContext, Intro } from "../types.ts";
import { CLASSES, ROADS, STOCK, type TyreId } from "./spec.ts";
import { BADGE_PAY, BADGES, keep, learn, parts, profile, type FreeChoice } from "./profile.ts";
import type { Race, Seat } from "./race.ts";
import { capAids, CAREER, circuit, daily, dayNumber, EASY, LICENCES, licenceOf, newSeason, ordinal, payout, rate, seasonRound, STYLE_NAMES, THEMES, tuneFrom, tyreFor, weakest, type RaceSetup, type Style, type ThemeId } from "./setup.ts";

export type Mode = "career" | "season" | "daily" | "free" | "split" | "room";
/** The link to an online room, as the race sees it. net.ts has the real one */
export interface RaceLink {
  attach(race: Race): void;
  receive(race: Race, dt: number): void;
  send(race: Race, dt: number): void;
  /** Once this device's race is over */
  results(race: Race): Promise<Card>;
  detach(): void;
}
export interface Launch {
  mode: Mode;
  setup: RaceSetup;
  seats: Seat[];
  remotes?: Seat[];
  /** Where the local seats sit among the remotes, so every device builds the same grid */
  you?: number;
  /** The rivals are driven by another computer in the room */
  elsewhere?: boolean;
  room?: RaceLink;
  cam?: number;
  guide?: boolean;
  /** Which event or round this is, and the place that counts as a pass */
  event?: number;
  target?: number;
  tests?: keyof Style | null;
}

/** The player's own car as it would line up now */
export function mySeat(save: Save, setup: RaceSetup, stock = false, tyre?: TyreId): Seat {
  const p = profile(save), wet = tyreFor(setup) === "wet";
  return { name: services.identity.current().name, livery: p.livery, tyre: tyre ?? (wet ? "wet" : setup.rules.wear > 0 && p.tyre !== "wet" ? p.tyre : "medium"), tune: stock ? STOCK : tuneFrom(parts(save)), aids: p.aids };
}

const intro = (kicker: string, setup: RaceSetup, hint: string): Intro => ({ kicker, title: setup.name, hint });
export const describe = (s: RaceSetup): string =>
  [CLASSES[s.cls].name, s.kind === "knockout" ? "knockout" : `${s.laps} laps`, s.rivals ? `${s.rivals} rivals` : null, THEMES[s.theme].name, s.road === "asphalt" ? null : ROADS[s.road].name.toLowerCase(), s.wet > 0.3 ? "rain" : null].filter(Boolean).join(", ");

const CAREER_TARGET = (event: number): number => (event < 3 ? 4 : 3);
export const careerLaunch = (ctx: Pick<GameContext, "save">, level: number): Launch => ({ mode: "career", setup: CAREER[level], seats: [mySeat(ctx.save, CAREER[level])], event: level, target: CAREER_TARGET(level), guide: profile(ctx.save).guide });
export const careerGoal = (level: number): string => (CAREER[level].kind === "knockout" ? `Be one of the last ${CAREER_TARGET(level)}` : `Finish ${ordinal(CAREER_TARGET(level))} or better`);

export function seasonLaunch(save: Save): [Launch, Intro] {
  const p = profile(save);
  if (!p.season) keep(save, { season: newSeason(Math.floor(Math.random() * 1e6) + 1, p.rating) });
  const s = profile(save).season!, r = seasonRound(s, p.style);
  const hint = r.news ?? (r.tests ? `Built to test your ${STYLE_NAMES[r.tests]}. ${ordinal(r.target)} or better goes through.` : `${ordinal(r.target)} or better goes through.`);
  const leave = {
    warning: s.lives > 1 ? "Leaving a round costs a life." : "This is your last life. Leaving ends the season.",
    run: () => keep(save, { season: s.lives > 1 ? { ...s, lives: s.lives - 1 } : null, bestRound: Math.max(p.bestRound, s.round) }),
  };
  return [{ mode: "season", setup: r.setup, seats: [mySeat(save, r.setup)], event: s.round, target: r.target, tests: r.tests, guide: p.guide }, { ...intro(`Endless season, round ${s.round + 1}`, r.setup, hint), leave }];
}
export function dailyLaunch(save: Save): [Launch, Intro] {
  const setup = daily(dayNumber());
  return [{ mode: "daily", setup, seats: [mySeat(save, setup, true)], guide: profile(save).guide }, intro("Today's lap", setup, `${CLASSES[setup.cls].name}, ${THEMES[setup.theme].name.toLowerCase()}. Three laps, and only the best one counts.`)];
}
export function freeSetup(f: FreeChoice): RaceSetup {
  const twist = { flowing: 0.12, mixed: 0.45, twisty: 0.85 }[f.shape], walls = f.theme === "harbour";
  return {
    name: circuitName(f.seed), kind: f.kind, circuit: circuit(f.seed, { twist, walls, ...(walls ? { half: 6.5 } : {}) }), theme: f.theme, road: f.road, wet: f.rain && f.road !== "ice" ? 0.8 : 0, cls: f.cls,
    laps: f.kind === "knockout" ? f.rivals + 1 : f.laps, rivals: f.kind === "trial" ? 0 : f.rivals, skill: f.skill, spread: 16, seed: f.seed, rules: { ...EASY, limits: true, wear: f.kind !== "race" || f.laps < 4 ? 0 : f.laps < 8 ? 0.6 : 0.2 * f.laps },
  };
}
const circuitName = (seed: number): string => daily(seed).name;
export function freeLaunch(save: Save): [Launch, Intro] {
  const p = profile(save), setup = freeSetup(p.free);
  return [{ mode: "free", setup, seats: [mySeat(save, setup, setup.kind === "trial")], guide: p.guide }, intro(setup.kind === "trial" ? "Time trial" : setup.kind === "knockout" ? "Knockout" : "Free race", setup, describe(setup))];
}
const SECOND_CAR = { body: 0x58b0c4, trim: 0x14262b, pattern: "stripe" };
export function splitLaunch(save: Save): [Launch, Intro] {
  const p = profile(save), setup = { ...freeSetup({ ...p.free, kind: p.free.kind === "trial" ? "race" : p.free.kind }) }, a = mySeat(save, setup, true);
  return [{ mode: "split", setup, seats: [{ ...a, name: a.name === "You" ? "Player 1" : a.name }, { ...a, name: "Player 2", livery: SECOND_CAR }], guide: p.guide }, intro("Two players", setup, "Player 1 on the left with WASD, player 2 on the right with the arrow keys")];
}

// ── After the race ──────────────────────────────────────────────────────────

const theme = (t: ThemeId) => THEMES[t].name;
function badges(ctx: GameContext, launch: Launch, race: Race, place: number, licence: number, streak: number): string[] {
  const facts = { race, place, won: place === 1 && race.entries.length > 1, aids: capAids(launch.seats[0].aids, launch.setup.rules.aids), round: launch.mode === "season" ? (launch.event ?? 0) + 1 : 0, streak, licence, mode: launch.mode };
  const out: string[] = [];
  for (const b of BADGES) if (b.test(facts) && ctx.save.give(`badge:${b.id}`)) out.push(b.name);
  if (out.length) ctx.save.earn(out.length * BADGE_PAY);
  return out.map((n) => `Badge: ${n}, +${BADGE_PAY} points`);
}
const table = (race: Race): Card["table"] =>
  race.standings.map((e, i) => ({ cells: [ordinal(i + 1), e.name, e.out ? "out" : i === 0 || race.standings[0].finish === null ? formatTime(e.finish ?? 0) : `+${((e.finish ?? 0) - race.standings[0].finish).toFixed(2)}`], me: e.kind === "you" }));

export function finishRace(ctx: GameContext, launch: Launch, race: Race): void {
  const { save } = ctx, p = profile(save), me = race.you(0)!, { setup, mode } = launch;
  const aids = capAids(launch.seats[0].aids, setup.rules.aids), field = race.entries.length, clean = me.hits === 0 && me.warnings === 0 && me.recoveries === 0;
  const pay = payout(setup, { place: me.place, field, clean, fastest: field > 1 && Number.isFinite(me.best) && me.best <= race.fastest, aids, passed: Math.max(0, me.grid - me.place), km: (race.track.length * setup.laps) / 1000 });
  const won = me.place === 1 && field > 1, best = Number.isFinite(me.best) ? formatTime(me.best) : "none that counted";

  if (mode === "room" && launch.room) {
    void launch.room.results(race).then((c) => ctx.done(c));
    return;
  }
  if (mode === "split") {
    const b = race.you(1)!, first = me.place < b.place ? me : b;
    ctx.done({
      kicker: setup.name, title: `${first.name} wins`, note: Math.abs(me.place - b.place) === 1 && !me.out && !b.out ? `By ${Math.abs((me.finish ?? 0) - (b.finish ?? 0)).toFixed(2)} seconds` : undefined, table: table(race),
      actions: [{ label: "Race again", run: (s) => s.start(...splitLaunch(save)) }, { label: "Change something", run: (s) => s.hub("together") }],
    });
    return;
  }

  const style = learn(p, race);
  keep(save, { style, races: p.races + 1, wins: p.wins + (won ? 1 : 0) });
  if (mode === "career") {
    const target = launch.target!, level = launch.event!, licence = licenceOf(level + 1);
    if (me.place > target) {
      const consolation = pay.slice(0, 1);
      badges(ctx, launch, race, me.place, 0, 0);
      keep(save, { rating: rate(p.rating, me.place, field, setup.skill, setup.spread) });
      ctx.lose(me.out ? "Knocked out" : `You came ${ordinal(me.place)}`, me.out ? `You needed to be one of the last ${target}.` : `You needed ${ordinal(target)} or better. ${advice(race)}`, consolation);
      return;
    }
    const marks = 1 | (me.place === 1 ? 2 : 0) | (me.place === 1 && clean ? 4 : 0);
    const news = badges(ctx, launch, race, me.place, level === CAREER.length - 1 ? 4 : licence, 0);
    if (level % 3 === 2 && level < CAREER.length - 1 && save.give(`licence:${licence}`)) news.unshift(`${LICENCES[licence].name} licence. ${LICENCES[licence].about}`);
    if (save.give(`theme:${setup.theme}`) && THEMES[setup.theme].cost) news.push(`${theme(setup.theme)} is now open in free races`);
    if (save.give(`road:${setup.road}`) && setup.road !== "asphalt") news.push(`${ROADS[setup.road].name} is now open in free races`);
    keep(save, { rating: rate(p.rating, me.place, field, setup.skill, setup.spread) });
    ctx.win({ time: me.finish ?? race.time, marks, lines: [["Finished", `${ordinal(me.place)} of ${field}`], ["Best lap", best]], pay, won: news });
    return;
  }
  if (mode === "season") {
    const s = p.season!, through = me.place <= launch.target!, rating = rate(s.rating, me.place, field, setup.skill, setup.spread), lives = s.lives - (through ? 0 : 1), round = s.round + (through ? 1 : 0);
    const won = badges(ctx, launch, race, me.place, 0, 0);
    keep(save, { rating, bestRound: Math.max(p.bestRound, round), season: lives > 0 ? { seed: s.seed, round, lives, rating } : null });
    if (lives <= 0) void services.leaderboards.submit("rounds.season", round);
    ctx.done({
      kicker: `Endless season, round ${s.round + 1}`, title: through ? `${ordinal(me.place)}: through` : lives > 0 ? `${ordinal(me.place)}: not enough` : "Season over", table: table(race), pay, won,
      note: through ? `Rivals next round: ${Math.round(rating + 4 + round * 0.5)} out of 100. ${advice(race)}` : lives > 0 ? `You needed ${ordinal(launch.target!)}. ${lives === 1 ? "One life" : `${lives} lives`} left. ${advice(race)}` : `You passed ${round} ${round === 1 ? "round" : "rounds"}. Your best is ${Math.max(p.bestRound, round)}.`,
      actions: [
        lives > 0 ? { label: through ? "Next round" : "Try this round again", run: (sh) => sh.start(...seasonLaunch(save)) } : { label: "Start a new season", run: (sh) => sh.start(...seasonLaunch(save)) },
        { label: "Back to the paddock", run: (sh) => sh.hub("season") },
      ],
    });
    return;
  }
  if (mode === "daily") {
    const day = dayNumber(), was = p.daily, valid = Number.isFinite(me.best), first = was.day !== day, record = valid && (first || !was.best || me.best < was.best);
    const streak = first ? (valid ? (was.day === day - 1 ? was.streak + 1 : 1) : was.day === day - 1 ? was.streak : 0) : was.streak;
    if (valid) keep(save, { daily: { day, best: record ? me.best : was.best, streak } });
    if (valid) void services.leaderboards.submit(`time.daily.${day}`, me.best);
    const bonus: [string, number][] = valid && first ? [["Today's lap", 60], ...(streak > 1 ? ([[`${streak} days running`, Math.min(streak, 10) * 10]] as [string, number][]) : [])] : [];
    ctx.done({
      kicker: "Today's lap", title: setup.name, big: valid ? formatTime(me.best) : "No lap", pay: bonus, won: badges(ctx, launch, race, 1, 0, streak),
      note: !valid ? "Every lap went off the road, so none of them counts. Keep two wheels on it." : record ? (first ? "Your first time today. It can still be beaten until midnight." : `${(was.best - me.best).toFixed(2)} seconds better than before.`) : `Your best today is ${formatTime(was.best)}.`,
      lines: me.laps.map((t, i): [string, string] => [`Lap ${i + 1}`, formatTime(t)]),
      actions: [{ label: "Go again", run: (s) => s.start(...dailyLaunch(save)) }, { label: "Back to the paddock", run: (s) => s.hub("daily") }],
    });
    return;
  }
  const trial = setup.kind === "trial";
  if (trial && Number.isFinite(me.best)) void services.leaderboards.submit(boardFor(setup), me.best);
  ctx.done({
    kicker: trial ? "Time trial" : "Free race", title: trial ? setup.name : won ? "You won" : `You came ${ordinal(me.place)}`, big: trial ? best : undefined, note: trial ? undefined : advice(race), table: trial ? undefined : table(race),
    lines: trial ? me.laps.map((t, i): [string, string] => [`Lap ${i + 1}`, formatTime(t)]) : undefined, pay: trial ? [["Laps driven", 20]] : pay, won: badges(ctx, launch, race, me.place, 0, 0),
    actions: [{ label: "Race again", run: (s) => s.start(...freeLaunch(save)) }, { label: "Change something", run: (s) => s.hub("free") }],
  });
}
export const boardFor = (s: RaceSetup): string => `time.${s.cls}.${s.road}.${s.wet > 0.3 ? "wet" : "dry"}.${s.circuit.seed}.${Math.round(s.circuit.twist * 100)}`;

/** One sentence on where the time went, from what the coach measured */
export function advice(race: Race): string {
  const s = race.coach.style();
  if (!s) return "";
  const worst = weakest(s);
  return {
    slow: "Most time went in the slow corners: brake a little earlier and let the car turn before you go.",
    fast: "Most time went in the fast corners: the wings hold you harder the faster you go, so lift less.",
    brake: "Most time went under braking: stay on the power longer, then brake hard in a straight line.",
    exit: "Most time went leaving corners: straighten the wheel first, then feed the power in.",
  }[worst];
}
