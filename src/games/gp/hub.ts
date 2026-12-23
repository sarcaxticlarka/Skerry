import { flag, pennants } from "../../app/flags.ts";
import { formatTime, h, svg } from "../../app/dom.ts";
import { cleanName, services } from "../../services/index.ts";
import type { Hub, HubContext, HubModule } from "../types.ts";
import { themeArt, trackArt, trackFacts } from "./art.ts";
import { Garage } from "./garage.ts";
import { boardFor, careerGoal, dailyLaunch, describe, freeLaunch, freeSetup, seasonLaunch, splitLaunch } from "./launch.ts";
import { PATTERNS } from "./model.ts";
import { online, RoomClient } from "./net.ts";
import { BADGES, GP, keep, PAINTS, parts, profile, type FreeChoice } from "./profile.ts";
import type { Livery } from "./race.ts";
import { CAREER, daily, dayNumber, LICENCES, licenceOf, newSeason, ordinal, PARTS, realism, ROAD_COST, seasonRound, STYLE_NAMES, THEMES, type PartId, type RaceKind, type Style, type ThemeId } from "./setup.ts";
import { CLASSES, ROADS, TYRES, type Aids, type ClassId, type RoadId, type TyreId } from "./spec.ts";
import { cleanCode, ROOM_MAX } from "./wire.ts";

const TABS = [["career", "Career"], ["season", "Season"], ["daily", "Today"], ["free", "Free race"], ["together", "Together"], ["garage", "Garage"]] as const;
type Tab = (typeof TABS)[number][0];
const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const AID_SETS: { name: string; about: string; aids: Aids }[] = [
  { name: "Guided", about: "The car steers out of slides, brakes without locking, and changes gear", aids: { steer: 1, traction: 1, abs: 1, gears: true, flap: true } },
  { name: "Assisted", about: "Half the help. You open the wing", aids: { steer: 0.5, traction: 0.5, abs: 0.5, gears: true, flap: false } },
  { name: "Manual", about: "Half the help, and you change gear", aids: { steer: 0.5, traction: 0.5, abs: 0.5, gears: false, flap: false } },
  { name: "Bare", about: "Nothing between you and the car", aids: { steer: 0, traction: 0, abs: 0, gears: false, flap: false } },
];

class Paddock implements Hub {
  readonly el: HTMLElement;
  readonly view: Garage;
  private readonly ctx: HubContext;
  private readonly body = h("div", { class: "pad-body" });
  private readonly tabs: HTMLElement;
  private tab: Tab;
  private gone = false;

  constructor(ctx: HubContext) {
    this.ctx = ctx;
    this.view = new Garage(ctx.stage, matchMedia("(prefers-reduced-motion: reduce)").matches);
    const asked = TABS.find(([id]) => id === ctx.tab)?.[0];
    this.tab = online.room ? "together" : (asked ?? "career");
    this.tabs = h("nav", { class: "pad-tabs", role: "tablist", "aria-label": "Paddock" });
    this.el = h("main", { class: `board paddock g-${GP}` },
      h("header", null, h("button", { class: "back", type: "button", "data-back": true, onclick: () => this.leave() }, svg("0 0 24 24", `<path d="M14 5l-7 7 7 7M7 12h14"/>`), "Island"), flag("H"), h("h1", null, "Headwind")),
      this.tabs, this.body);
    this.draw();
  }

  private leave(): void {
    online.room?.close();
    online.room = null;
    this.ctx.leave();
  }
  close(): void {
    this.gone = true;
    if (online.room) online.room.onChange = () => {};
  }

  private go(tab: Tab): void {
    this.tab = tab;
    this.body.scrollTop = 0;
    this.draw();
    this.tabs.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
  }

  /** Everything is drawn again from the save after a change: there is only ever one truth */
  private draw(focus?: string): void {
    if (this.gone) return;
    const at = this.body.scrollTop;
    this.tabs.replaceChildren(...TABS.map(([id, name]) => h("button", { type: "button", role: "tab", "aria-selected": String(id === this.tab), onclick: () => this.go(id) }, name)));
    this.body.className = `pad-body t-${this.tab}`;
    this.body.replaceChildren(...this[this.tab]().filter((e): e is HTMLElement => !!e));
    this.body.scrollTop = at;
    if (focus) this.body.querySelector<HTMLElement>(`[data-id="${focus}"]`)?.focus({ preventScroll: true });
    const p = this.me;
    this.view.show(this.tab === "free" || this.tab === "together" ? (online.room?.state?.choice ?? p.free).theme : this.tab === "daily" ? daily(dayNumber()).theme : "coast", p.livery, p.tyre);
    this.ctx.refresh();
  }

  private get me() {
    return profile(this.ctx.save);
  }
  private set(change: Parameters<typeof keep>[1], focus?: string): void {
    keep(this.ctx.save, change);
    this.draw(focus);
  }
  /** Buys something, or says how far off it is */
  private buy(item: string, cost: number, then: () => void, el: HTMLElement): void {
    if (this.ctx.save.buy(item, cost)) {
      this.ctx.audio.tone({ from: 523, dur: 0.3, level: 0.12, type: "triangle" });
      this.ctx.audio.tone({ from: 784, dur: 0.5, level: 0.12, type: "triangle", delay: 0.09 });
      then();
    } else {
      this.ctx.audio.tone({ from: 196, dur: 0.2, level: 0.12, type: "triangle" });
      const lack = el.querySelector(".cost");
      if (lack) lack.textContent = `${cost - this.ctx.save.points} short`;
      el.classList.add("short");
    }
  }

  // ── Career ────────────────────────────────────────────────────────────────

  private career(): (HTMLElement | null)[] {
    const { save } = this.ctx, g = save.game(GP), now = Math.min(g.unlocked, CAREER.length - 1);
    const rows: HTMLElement[] = [];
    CAREER.forEach((e, i) => {
      if (i % 3 === 0 && i / 3 < LICENCES.length) {
        const l = LICENCES[licenceOf(i)], open = i <= g.unlocked;
        rows.push(h("li", { class: `licence ${open ? "" : "shut"}` }, h("b", null, l.name), h("span", null, l.about)));
      }
      const rec = g.levels[e.id], locked = i > g.unlocked;
      rows.push(h("li", { class: i === now ? "now" : "" }, h("button", { type: "button", disabled: locked, "data-first": i === now, onclick: () => this.ctx.level(i) },
        h("b", null, String(i + 1)),
        h("span", null, h("em", null, e.name), h("small", null, locked ? `Finish ${CAREER[i - 1].name} to open` : i === now && !rec ? e.hint : `${careerGoal(i)}. ${describe(e)}`)), pennants(rec?.marks ?? 0))));
    });
    return [this.tyres(CAREER[now].rules.wear > 0 && CAREER[now].wet < 0.3), h("ol", { class: "levels" }, rows)];
  }

  // ── The endless season ────────────────────────────────────────────────────

  private season(): (HTMLElement | null)[] {
    const p = this.me, s = p.season, r = seasonRound(s ?? newSeason(1, p.rating), p.style), begin = () => this.ctx.start(...seasonLaunch(this.ctx.save));
    const usual: Style = { slow: 0.09, fast: 0.25, brake: 0.33, exit: 0.29 };
    return [
      h("p", { class: "lead" }, "It never ends, and it never gets easier. Every circuit is new. The rivals are matched to how you've been driving, and a little quicker every round. The rules tighten as you go."),
      s && h("div", { class: "next" }, trackArt(r.setup.circuit), h("div", null,
        h("h3", null, `Round ${s.round + 1}: ${r.setup.name}`), h("p", null, `${describe(r.setup)}. ${trackFacts(r.setup.circuit)}.`),
        r.news && h("p", { class: "flagged" }, r.news), r.tests && h("p", null, `Shaped to test your ${STYLE_NAMES[r.tests]}, where you lose the most time.`), h("p", null, h("b", null, `${ordinal(r.target)} or better goes through.`)))),
      h("button", { class: "btn yellow big", type: "button", "data-first": true, onclick: begin }, h("b", null, s ? (s.round ? "Next round" : "Race") : "Start a season"), h("span", null, s ? `${s.lives} ${s.lives === 1 ? "life" : "lives"} left` : "Three lives")),
      this.tyres(!!s && r.setup.rules.wear > 0 && r.setup.wet < 0.3),
      h("dl", { class: "facts" }, h("div", null, h("dt", null, "Furthest"), h("dd", null, p.bestRound ? `${p.bestRound} ${p.bestRound === 1 ? "round" : "rounds"}` : "Not yet")), h("div", null, h("dt", null, "Your level"), h("dd", null, `${Math.round(s?.rating ?? p.rating)} of 100`)), h("div", null, h("dt", null, "Races won"), h("dd", null, `${p.wins} of ${p.races}`))),
      p.races > 0 ? h("section", null, h("h3", null, "Where you lose time"), h("dl", { class: "bars" }, (Object.keys(usual) as (keyof Style)[]).map((k) => {
        const lost = Math.max(0, (p.style[k] - 1) / usual[k]);
        return h("div", null, h("dt", null, STYLE_NAMES[k][0].toUpperCase() + STYLE_NAMES[k].slice(1)), h("dd", null, h("i", { style: `transform:scaleX(${Math.min(1, lost / 2).toFixed(2)})`, class: r.tests === k ? "worst" : "" })), h("span", null, `+${Math.round((p.style[k] - 1) * 100)}%`));
      })), h("p", { class: "fine" }, "Compared with the quickest this car could go. The next circuit is built around the longest bar.")) : null,
    ];
  }

  // ── Today ─────────────────────────────────────────────────────────────────

  private daily(): (HTMLElement | null)[] {
    const day = dayNumber(), s = daily(day), d = this.me.daily, done = d.day === day && d.best > 0, streak = d.day >= day - 1 ? d.streak : 0;
    const list = h("ol", { class: "times" });
    this.board(`time.daily.${day}`, list);
    return [
      h("p", { class: "lead" }, "One circuit a day, the same for everyone who plays. Three laps in a standard car, and your best one counts."),
      h("div", { class: "next" }, trackArt(s.circuit), h("div", null, h("h3", null, s.name), h("p", null, `${describe(s)}. ${trackFacts(s.circuit)}.`), h("p", null, h("b", null, done ? `Your best today: ${formatTime(d.best)}` : "You haven't set a time today.")))),
      h("button", { class: "btn yellow big", type: "button", "data-first": true, onclick: () => this.ctx.start(...dailyLaunch(this.ctx.save)) }, h("b", null, done ? "Beat it" : "Set a time"), h("span", null, streak > 1 ? `${streak} days running` : "60 points for your first time each day")),
      h("section", null, h("h3", null, "Best on this device"), list),
    ];
  }
  private board(name: string, into: HTMLElement): void {
    void services.leaderboards.top(name, 5).then((all) => into.replaceChildren(...(all.length ? all.map((t, i) => h("li", null, h("b", null, String(i + 1)), h("span", null, t.player.name), h("i", null, formatTime(t.value)))) : [h("li", { class: "none" }, "No times yet")])));
  }

  // ── Free race ─────────────────────────────────────────────────────────────

  private pick<T extends string | number>(name: string, label: string, options: [T, string][], value: T, set: (v: T) => void): HTMLElement {
    return h("fieldset", { class: "row choice", style: `--n:${options.length}` }, h("legend", null, label), options.map(([v, text]) => h("label", null, h("input", { type: "radio", name, value: String(v), checked: v === value, "data-id": `${name}-${v}`, onchange: () => set(v) }), h("span", null, text))));
  }

  /** The race somebody is putting together, for one person, two, or a room */
  private builder(f: FreeChoice, change: (c: Partial<FreeChoice>, focus: string) => void, o: { trial: boolean; people: number }): HTMLElement[] {
    const { save } = this.ctx, open = (item: string, cost: number) => cost === 0 || save.owns(item);
    const tile = (id: string, on: boolean, item: string, cost: number, art: Node | null, name: string, about: string, set: () => void) => {
      const el: HTMLElement = h("button", { class: `tile ${on ? "on" : ""} ${open(item, cost) ? "" : "shut"}`, type: "button", "data-id": id, "aria-pressed": String(on), onclick: () => (open(item, cost) ? set() : this.buy(item, cost, set, el)) },
        art, h("b", null, name), h("small", null, about), !open(item, cost) && h("span", { class: "cost" }, `${cost} points`));
      return el;
    };
    const setup = freeSetup(f), kinds: [RaceKind, string][] = [["race", "Race"], ["knockout", "Knockout"], ...(o.trial ? ([["trial", "Time trial"]] as [RaceKind, string][]) : [])];
    return [
      h("div", { class: "next" }, trackArt(setup.circuit), h("div", null, h("h3", null, setup.name), h("p", null, `${trackFacts(setup.circuit)}. Every number is a different circuit, and the same number is always the same one.`),
        h("div", { class: "pair" }, h("button", { class: "btn ink", type: "button", "data-id": "reroll", onclick: () => change({ seed: 1 + Math.floor(Math.random() * 9999) }, "reroll") }, "Another circuit"),
          h("label", { class: "field" }, h("span", null, "Number"), h("input", { type: "number", min: 1, max: 999999, value: String(f.seed), "data-id": "seed", onchange: (e: Event) => change({ seed: Math.max(1, Math.min(999999, Math.round(Number((e.target as HTMLInputElement).value)) || 1)) }, "seed") }))))),
      this.pick("shape", "Corners", [["flowing", "Flowing"], ["mixed", "Mixed"], ["twisty", "Twisty"]], f.shape, (v) => change({ shape: v }, `shape-${v}`)),
      h("h3", null, "Place"),
      h("div", { class: "tiles" }, (Object.keys(THEMES) as ThemeId[]).map((id) => tile(`theme-${id}`, f.theme === id, `theme:${id}`, THEMES[id].cost, themeArt(id), THEMES[id].name, THEMES[id].about, () => change({ theme: id }, `theme-${id}`)))),
      h("h3", null, "Road"),
      h("div", { class: "tiles roads" }, (Object.keys(ROADS) as RoadId[]).map((id) => tile(`road-${id}`, f.road === id, `road:${id}`, ROAD_COST[id], h("i", { class: `sample r-${id}` }), ROADS[id].name, ROADS[id].about, () => change({ road: id }, `road-${id}`)))),
      h("h3", null, "Race"),
      this.pick("kind", "Kind", kinds, o.trial || f.kind !== "trial" ? f.kind : "race", (v) => change({ kind: v }, `kind-${v}`)),
      this.pick("cls", "Car", (Object.keys(CLASSES) as ClassId[]).map((c) => [c, CLASSES[c].name]), f.cls, (v) => change({ cls: v }, `cls-${v}`)),
      h("p", { class: "fine" }, CLASSES[f.cls].about),
      f.kind !== "knockout" && this.pick("laps", "Laps", [[2, "2"], [3, "3"], [5, "5"], [8, "8, with a stop"], [12, "12, with stops"]], f.laps, (v) => change({ laps: v }, `laps-${v}`)),
      f.kind !== "trial" && this.pick("rivals", "Rivals", ([1, 3, 5, 7] as const).filter((n) => n + o.people <= 8).map((n) => [n, String(n)]), f.rivals, (v) => change({ rivals: v }, `rivals-${v}`)),
      f.kind !== "trial" && this.pick("skill", "How quick they are", [[20, "Gentle"], [45, "Fair"], [70, "Quick"], [95, "Merciless"]], f.skill, (v) => change({ skill: v }, `skill-${v}`)),
      f.road !== "ice" && this.pick("rain", "Weather", [[0, "Dry"], [1, "Rain"]], f.rain ? 1 : 0, (v) => change({ rain: v === 1 }, `rain-${v}`)),
    ].filter((e): e is HTMLElement => !!e);
  }
  private free(): (HTMLElement | null)[] {
    const f = this.me.free, change = (c: Partial<FreeChoice>, focus: string) => this.set({ free: { ...f, ...c } }, focus), setup = freeSetup(f), list = h("ol", { class: "times" });
    if (f.kind === "trial") this.board(boardFor(setup), list);
    return [
      h("button", { class: "btn yellow big", type: "button", "data-first": true, onclick: () => this.ctx.start(...freeLaunch(this.ctx.save)) }, h("b", null, f.kind === "trial" ? "Start the clock" : "Race"), h("span", null, describe(setup))),
      ...this.builder(f, change, { trial: true, people: 1 }),
      this.tyres(setup.rules.wear > 0 && setup.wet < 0.3),
      f.kind === "trial" ? h("section", null, h("h3", null, "Best here on this device"), list) : null,
    ];
  }

  // ── Together ──────────────────────────────────────────────────────────────

  private together(): (HTMLElement | null)[] {
    const room = online.room;
    if (room) return this.room(room);
    const f = this.me.free, change = (c: Partial<FreeChoice>, focus: string) => this.set({ free: { ...f, ...c } }, focus);
    const name = h("input", { type: "text", maxlength: 14, value: services.identity.current().name === "You" ? "" : services.identity.current().name, placeholder: "Your name", autocomplete: "off", spellcheck: "false", onchange: () => services.identity.rename(cleanName(name.value)) });
    const code = h("input", { type: "text", maxlength: 4, placeholder: "Code", autocomplete: "off", spellcheck: "false", class: "code", oninput: () => (code.value = cleanCode(code.value)), onkeydown: (e: KeyboardEvent) => e.key === "Enter" && enter(code.value) });
    const enter = (c: string | null) => {
      if (c !== null && c.length < 4) return code.focus();
      services.identity.rename(cleanName(name.value));
      const p = this.me, r = new RoomClient(c, { name: services.identity.current().name, livery: p.livery, aids: p.aids, guide: p.guide }, { ...p.free, kind: p.free.kind === "trial" ? "race" : p.free.kind });
      online.error = "";
      online.room = r;
      r.onEnd = (why) => {
        online.room = null;
        online.error = why;
        this.draw();
      };
      this.draw();
    };
    return [
      online.error ? h("p", { class: "flagged", role: "alert" }, online.error) : null,
      h("section", { class: "way local" }, h("h3", null, "On this computer"), h("p", null, "Two people, one screen split in two. Player 1 drives with WASD and Space, player 2 with the arrow keys and right Shift. Two gamepads work as well."),
        h("button", { class: "btn yellow", type: "button", "data-first": true, onclick: () => this.ctx.start(...splitLaunch(this.ctx.save)) }, "Race side by side")),
      h("section", { class: "way" }, h("h3", null, "On different computers"), h("p", null, `Up to ${ROOM_MAX} people. One opens a room and reads out its code; the others type it in. Everyone drives a standard car.`),
        h("label", { class: "field wide" }, h("span", null, "Your name"), name),
        h("div", { class: "pair" }, h("button", { class: "btn ink", type: "button", onclick: () => enter(null) }, "Open a room"), h("span", { class: "or" }, "or"), code, h("button", { class: "btn ink", type: "button", onclick: () => enter(code.value) }, "Join"))),
      h("h2", null, "The race"), ...this.builder(f, change, { trial: false, people: 2 }),
    ];
  }

  private room(r: RoomClient): (HTMLElement | null)[] {
    r.onChange = () => this.tab === "together" && this.draw((document.activeElement as HTMLElement | null)?.dataset.id);
    r.onStart = (l, i) => this.ctx.start(l, i);
    r.onEnd = (why) => {
      online.room = null;
      online.error = why;
      this.draw();
    };
    const s = r.state, out = () => {
      r.close();
      online.room = null;
      this.draw();
    };
    if (!s) return [h("p", { class: "lead" }, "Opening the door"), h("button", { class: "btn plain", type: "button", onclick: out }, "Cancel")];
    const me = s.members.find((m) => m.id === r.id), waiting = s.members.filter((m) => m.id !== s.host && !m.ready), setup = freeSetup(s.choice);
    return [
      h("div", { class: "roomcode" }, h("span", null, "Room"), h("b", null, s.code), h("div", null, h("p", null, r.host ? "Read this out to the others." : "Waiting for the host to start."), h("button", { class: "link", type: "button", onclick: out }, "Leave the room"))),
      h("ul", { class: "crew" }, s.members.map((m) => h("li", null, h("i", { style: `background:${css(m.livery.body)};border-color:${css(m.livery.trim)}` }), h("b", null, m.name), h("span", null, [m.id === s.host ? "host" : m.ready ? "ready" : "not ready", m.id === r.id ? "you" : ""].filter(Boolean).join(", "))))),
      s.racing ? h("p", { class: "flagged" }, "The others are still racing.")
        : r.host ? h("button", { class: "btn yellow big", type: "button", "data-first": true, "data-id": "start", disabled: waiting.length > 0, onclick: () => r.send({ t: "start" }) }, h("b", null, "Start the race"), h("span", null, waiting.length ? `Waiting for ${waiting.map((m) => m.name).join(", ")}` : s.members.length > 1 ? "Everyone's ready" : "You're alone so far, but you can still race the rivals"))
          : h("button", { class: `btn ${me?.ready ? "ink" : "yellow"} big`, type: "button", "data-first": true, "data-id": "ready", onclick: () => r.send({ t: "ready", on: !me?.ready }) }, h("b", null, me?.ready ? "Ready" : "I'm ready"), h("span", null, me?.ready ? "Press again if you're not" : "The race starts when everyone is")),
      ...(r.host && !s.racing ? this.builder(s.choice, (c, focus) => { r.send({ t: "choice", choice: { ...s.choice, ...c } }); r.state = { ...s, choice: { ...s.choice, ...c } }; this.draw(focus); }, { trial: false, people: s.members.length })
        : [h("div", { class: "next" }, trackArt(setup.circuit), h("div", null, h("h3", null, setup.name), h("p", null, `${describe(setup)}. ${trackFacts(setup.circuit)}.`)))]),
    ];
  }

  // ── The garage ────────────────────────────────────────────────────────────

  private tyres(on: boolean): HTMLElement | null {
    if (!on) return null;
    return h("div", { class: "rubber" }, this.pick("tyre", "Start on", (["soft", "medium", "hard"] as TyreId[]).map((t) => [t, TYRES[t].name]), this.me.tyre === "wet" ? "medium" : this.me.tyre, (v) => this.set({ tyre: v }, `tyre-${v}`)), h("p", { class: "fine" }, `${TYRES[this.me.tyre].about}. In the wet you get wets.`));
  }

  private garage(): (HTMLElement | null)[] {
    const { save } = this.ctx, p = this.me, l = p.livery, fitted = parts(save);
    const paintRow = (which: "body" | "trim", label: string) => h("div", { class: "paints" }, h("span", null, label), PAINTS.map((c) => {
      const item = `paint:${c.color.toString(16)}`, own = c.cost === 0 || save.owns(item), id = `${which}-${c.color}`, set = () => this.set({ livery: { ...l, [which]: c.color } as Livery }, id);
      const el: HTMLElement = h("button", { type: "button", class: `${l[which] === c.color ? "on" : ""} ${own ? "" : "shut"}`, "data-id": id, "aria-label": `${c.name}${own ? "" : `, ${c.cost} points`}`, title: c.name, "aria-pressed": String(l[which] === c.color), style: `--p:${css(c.color)}`, onclick: () => (own ? set() : this.buy(item, c.cost, set, el)) }, !own && h("span", { class: "cost" }, String(c.cost)));
      return el;
    }));
    const set = AID_SETS.findIndex((s) => JSON.stringify(s.aids) === JSON.stringify(p.aids)), event = CAREER[Math.min(save.game(GP).unlocked, CAREER.length - 1)];
    return [
      h("h3", null, "Paint"), paintRow("body", "Body"), paintRow("trim", "Trim"),
      h("div", { class: "chips" }, Object.entries(PATTERNS).map(([id, pat]) => {
        const item = `pattern:${id}`, own = pat.cost === 0 || save.owns(item), pick = () => this.set({ livery: { ...l, pattern: id } }, item);
        const el: HTMLElement = h("button", { type: "button", class: `${l.pattern === id ? "on" : ""} ${own ? "" : "shut"}`, "data-id": item, "aria-pressed": String(l.pattern === id), onclick: () => (own ? pick() : this.buy(item, pat.cost, pick, el)) }, pat.name, !own && h("span", { class: "cost" }, `${pat.cost} points`));
        return el;
      })),
      h("h3", null, "Parts"), h("p", { class: "fine" }, "Used in the career, the season and free races. Time trials, the daily lap and races with other people are always in standard cars."),
      h("div", { class: "parts" }, (Object.keys(PARTS) as PartId[]).map((id) => {
        const part = PARTS[id], n = fitted[id], cost = part.costs[n], item = `part:${id}:${n + 1}`;
        const el: HTMLElement = h("button", { type: "button", "data-id": id, disabled: n >= 3, onclick: () => this.buy(item, cost, () => this.draw(id), el) }, h("b", null, part.name), h("small", null, part.about), h("span", { class: "steps", "aria-label": `${n} of 3` }, [0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" }))), h("span", { class: "cost" }, n >= 3 ? "Complete" : `${cost} points`));
        return el;
      })),
      h("h3", null, "Driving"), h("p", { class: "fine" }, "Less help pays more. Career licences and later rounds of a season also set a limit of their own."),
      h("div", { class: "aids", role: "radiogroup", "aria-label": "Help from the car" }, AID_SETS.map((s, i) => h("button", { type: "button", role: "radio", "aria-checked": String(set === i), class: set === i ? "on" : "", "data-id": `aid-${i}`, onclick: () => this.set({ aids: { ...s.aids } }, `aid-${i}`) }, h("b", null, s.name), h("small", null, s.about), h("span", null, `×${realism({ ...event.rules, aids: s.aids, wear: 0, heat: false, damage: false }, s.aids).toFixed(2)}`)))),
      h("label", { class: "row" }, h("span", null, "Racing line", h("small", null, "Arrows on the road: blue to go, red to brake")), h("input", { type: "checkbox", class: "switch", role: "switch", checked: p.guide, "data-id": "guide", onchange: () => this.set({ guide: !p.guide }, "guide") })),
      h("h3", null, "Badges"),
      h("ul", { class: "badges" }, BADGES.map((b) => h("li", { class: save.owns(`badge:${b.id}`) ? "won" : "" }, flag(b.flag), h("span", null, h("b", null, b.name), h("small", null, b.how))))),
    ];
  }
}

export default { open: (ctx) => new Paddock(ctx) } satisfies HubModule;
