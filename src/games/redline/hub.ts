import { h, svg } from "../../app/dom.ts";
import { flag, pennants } from "../../app/flags.ts";
import { Track } from "../gp/track.ts";
import type { Hub, HubContext, HubModule } from "../types.ts";
import { asClass, carById, CARS, classOf, HELPS, LEVELS, PAINTS, partCost, PARTS, power, rating, STAGES, tuneOf, type CarId, type PartId } from "./cars.ts";
import { duelLeg, EVENTS, type RoadEvent } from "./events.ts";
import { describe, duelLaunch, goal } from "./launch.ts";
import { carItem, keep, myCar, myRating, owned, paintItem, partItem, partsOf, profile, RL } from "./profile.ts";
import { Showroom } from "./showroom.ts";

const TABS = [["races", "Races"], ["duels", "Gauntlet"], ["cars", "Cars"], ["parts", "Upgrades"], ["driving", "Driving"]] as const;
type Tab = (typeof TABS)[number][0];
const css = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const badge = (r: number): HTMLElement => h("span", { class: `rl-class c-${classOf(r)}`, "aria-label": `Class ${classOf(r)}, rated ${r}` }, h("b", null, classOf(r)), String(r));

const drawn = new Map<string, SVGSVGElement>();
/** The road seen from above, with the part that is driven picked out */
function plan(e: RoadEvent): Node {
  const key = JSON.stringify([e.circuit, e.laps]), had = drawn.get(key);
  if (had) return had.cloneNode(true);
  const t = new Track(e.circuit), x0 = Math.min(...t.x), z0 = Math.min(...t.z), w = Math.max(...t.x) - x0, d = Math.max(...t.z) - z0, k = 100 / Math.max(w, d), end = Math.min(1, e.laps) * t.n;
  let all = "", run = "";
  for (let i = 0; i < t.n; i += 3) {
    const at = `${((w - (t.x[i] - x0)) * k).toFixed(1)} ${((d - (t.z[i] - z0)) * k).toFixed(1)}`;
    all += `${i ? "L" : "M"}${at}`;
    if (i <= end) run += `${i ? "L" : "M"}${at}`;
  }
  const s = svg(`-6 -6 ${(w * k + 12).toFixed(0)} ${(d * k + 12).toFixed(0)}`, `<path class="faint" d="${all}Z"/><path d="${run}${end >= t.n ? "Z" : ""}"/><circle cx="${((w - (t.x[0] - x0)) * k).toFixed(1)}" cy="${((d - (t.z[0] - z0)) * k).toFixed(1)}" r="4"/>`, "rl-plan");
  drawn.set(key, s);
  return s.cloneNode(true);
}

class Garage implements Hub {
  readonly el: HTMLElement;
  readonly view: Showroom;
  private readonly ctx: HubContext;
  private readonly body = h("div", { class: "pad-body" });
  private readonly tabs = h("nav", { class: "pad-tabs", role: "tablist", "aria-label": "Garage" });
  private tab: Tab;
  /** The car being looked at, which may not be bought yet */
  private seen: CarId;
  private tried: string | null = null;
  private gone = false;

  constructor(ctx: HubContext) {
    this.ctx = ctx;
    this.view = new Showroom(ctx.stage, matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.tab = TABS.find(([id]) => id === ctx.tab)?.[0] ?? "races";
    this.seen = myCar(ctx.save);
    this.el = h("main", { class: `board paddock g-${RL}` },
      h("header", null, h("button", { class: "back", type: "button", "data-back": true, onclick: () => ctx.leave() }, svg("0 0 24 24", `<path d="M14 5l-7 7 7 7M7 12h14"/>`), "Island"), flag("R"), h("h1", null, "Redline")),
      this.tabs, this.body);
    this.draw();
  }
  close(): void {
    this.gone = true;
  }

  private draw(focus?: string): void {
    if (this.gone) return;
    const at = this.body.scrollTop, { save } = this.ctx;
    this.tabs.replaceChildren(...TABS.map(([id, name]) => h("button", { type: "button", role: "tab", "aria-selected": String(id === this.tab), onclick: () => this.go(id) }, name)));
    this.body.className = `pad-body t-${this.tab}`;
    this.body.replaceChildren(...this[this.tab]());
    this.body.scrollTop = at;
    if (focus) this.body.querySelector<HTMLElement>(`[data-id="${focus}"]`)?.focus({ preventScroll: true });
    const car = this.tab === "cars" ? this.seen : myCar(save);
    this.view.show(car, (this.tab === "cars" && this.tried) || profile(save).paint[car]);
    this.ctx.refresh();
  }
  private go(tab: Tab): void {
    this.tab = tab;
    this.seen = myCar(this.ctx.save);
    this.tried = null;
    this.body.scrollTop = 0;
    this.draw();
    this.tabs.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
  }
  private set(change: Parameters<typeof keep>[1], focus?: string): void {
    keep(this.ctx.save, change);
    this.draw(focus);
  }
  private buy(item: string, cost: number, then: () => void, el: HTMLElement): void {
    const { audio, save } = this.ctx;
    if (save.buy(item, cost)) {
      audio.tone({ from: 523, dur: 0.3, level: 0.12, type: "triangle" });
      audio.tone({ from: 784, dur: 0.5, level: 0.12, type: "triangle", delay: 0.09 });
      then();
    } else {
      audio.tone({ from: 196, dur: 0.2, level: 0.12, type: "triangle" });
      const lack = el.querySelector(".cost");
      if (lack) lack.textContent = `${cost - save.points} short`;
      el.classList.add("short");
    }
  }

  private mine(): HTMLElement {
    const id = myCar(this.ctx.save), r = myRating(this.ctx.save);
    return h("div", { class: "rl-mine" }, badge(r), h("b", null, carById(id).name), h("button", { class: "link", type: "button", onclick: () => this.go("cars") }, "Change car"));
  }

  private races(): HTMLElement[] {
    const { save } = this.ctx, g = save.game(RL), now = Math.min(g.unlocked, EVENTS.length - 1), r = myRating(save), e = EVENTS[now];
    return [
      this.mine(),
      h("div", { class: "next" }, plan(e), h("div", null, h("h3", null, e.name), h("p", null, `${describe(e)}.`), h("p", null, e.hint), r > e.cap ? h("p", { class: "flagged" }, `Your car is rated ${r}. It is held to ${e.cap} here.`) : null)),
      h("ol", { class: "levels" }, EVENTS.map((v, i) => {
        const locked = i > g.unlocked, rec = g.levels[v.id];
        return h("li", { class: i === now ? "now" : "" }, h("button", { type: "button", disabled: locked, "data-first": i === now, onclick: () => this.ctx.level(i) },
          h("b", null, String(i + 1)), h("span", null, h("em", null, v.name), h("small", null, locked ? `Pass ${EVENTS[i - 1].name} to open` : `${goal(v)}. Up to ${v.cap === 999 ? "any class" : `class ${classOf(v.cap)}`}. ${describe(v)}`)), pennants(rec?.marks ?? 0)));
      })),
    ];
  }

  private duels(): HTMLElement[] {
    const p = profile(this.ctx.save), [run, intro] = duelLaunch(), first = duelLeg(run.day, 1);
    return [
      this.mine(),
      h("p", { class: "lead" }, "One rival at a time, each on a new road and each a little quicker. Win and the next one is waiting. Lose once and it is over. The roads change every day."),
      h("div", { class: "next" }, plan(first), h("div", null, h("h3", null, first.name), h("p", null, `${describe(first)}.`), h("p", null, h("b", null, p.duels ? `Your best: ${p.duels} in a row` : "Nobody beaten yet")))),
      h("button", { class: "btn yellow big", type: "button", "data-first": true, onclick: () => this.ctx.start(run, intro) }, h("b", null, "Meet the first"), h("span", null, `${first.prize} points, and more each time`)),
    ];
  }

  private cars(): HTMLElement[] {
    const { save } = this.ctx, p = profile(save), id = this.seen, c = carById(id), own = owned(save, id), using = myCar(save) === id, parts = partsOf(save, id), t = tuneOf(parts), r = rating(c, t), k = asClass(c, t);
    const bar = (name: string, v: number, text: string) => h("div", null, h("dt", null, name), h("dd", null, h("i", { style: `transform:scaleX(${Math.max(0.03, Math.min(1, v)).toFixed(3)})` })), h("span", null, text));
    const hp = (power(c) * t.power) / 745.7, main: HTMLElement = h("button", { class: "btn yellow big", type: "button", "data-id": "main", disabled: using, onclick: () => (own ? this.set({ car: id }, "main") : this.buy(carItem(id), c.cost, () => this.set({ car: id }, "main"), main)) },
      h("b", null, using ? "In use" : own ? `Use the ${c.name}` : `Buy the ${c.name}`), !own && h("span", { class: "cost" }, `${c.cost} points`));
    return [
      h("div", { class: "rl-cars" }, CARS.map((o) => {
        const has = owned(save, o.id);
        return h("button", { type: "button", class: `${o.id === id ? "on" : ""} ${has ? "" : "shut"}`, "data-id": `car-${o.id}`, "aria-pressed": String(o.id === id), onclick: () => { this.seen = o.id; this.tried = null; this.draw(`car-${o.id}`); } },
          h("b", null, o.name), badge(rating(o, tuneOf(partsOf(save, o.id)))), h("small", null, has ? (myCar(save) === o.id ? "In use" : "Yours") : `${o.cost} points`));
      })),
      h("div", null, h("h3", null, c.name), h("p", null, c.about), h("p", { class: "fine" }, `${c.front === 1 ? "Front" : c.front === 0 ? "Rear" : "Four"}-wheel drive, ${c.cylinders} cylinders${c.turbo ? ", turbo" : ""}, ${c.gears.length} gears`)),
      h("dl", { class: "bars rl-bars" }, bar("Power", hp / 1150, `${Math.round(hp)} hp`), bar("Weight", 1 - (c.mass * t.mass - 850) / 1000, `${Math.round(c.mass * t.mass)} kg`), bar("Grip", (c.grip * t.grip - 0.85) / 0.75, `${(c.grip * t.grip).toFixed(2)} g`), bar("Top speed", (k.top * 3.6 - 150) / 270, `${Math.round(k.top * 3.6)} km/h`), bar("Rating", r / 999, `${classOf(r)} ${r}`)),
      main,
      h("h3", null, "Paint"),
      h("div", { class: "paints" }, h("span", null, ""), PAINTS.map((q) => {
        const has = q.cost === 0 || save.owns(paintItem(q.id)), on = p.paint[id] === q.id, use = () => { this.tried = null; this.set({ paint: { ...p.paint, [id]: q.id } }, `paint-${q.id}`); };
        const el: HTMLElement = h("button", { type: "button", class: `${on ? "on" : ""} ${has ? "" : "shut"} f-${q.finish}`, "data-id": `paint-${q.id}`, title: q.name, "aria-label": `${q.name}${has ? "" : `, ${q.cost} points`}`, "aria-pressed": String(on), style: `--p:${css(q.color)}`, onclick: () => (has ? use() : this.tried === q.id ? this.buy(paintItem(q.id), q.cost, use, el) : ((this.tried = q.id), this.draw(`paint-${q.id}`))) }, !has && h("span", { class: "cost" }, this.tried === q.id ? "Buy" : String(q.cost)));
        return el;
      })),
      h("p", { class: "fine" }, "The first press shows a paint on the car, the second buys it. A paint fits every car."),
    ];
  }

  private parts(): HTMLElement[] {
    const { save } = this.ctx, id = myCar(save), c = carById(id), have = partsOf(save, id), r = rating(c, tuneOf(have));
    return [
      this.mine(),
      h("p", { class: "fine" }, `Fitted to the ${c.name} only. A higher rating brings quicker rivals, up to what a race allows.`),
      h("div", { class: "parts" }, (Object.keys(PARTS) as PartId[]).map((part) => {
        const n = have[part], cost = partCost(c, n + 1), full = n >= STAGES, more = full ? 0 : rating(c, tuneOf({ ...have, [part]: n + 1 })) - r;
        const el: HTMLElement = h("button", { type: "button", "data-id": part, disabled: full, onclick: () => this.buy(partItem(id, part, n + 1), cost, () => this.draw(part), el) }, h("b", null, PARTS[part].name), h("small", null, PARTS[part].about),
          h("span", { class: "steps", "aria-label": `${n} of ${STAGES}` }, [0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" }))), full ? h("span", null, "Complete") : h("span", { class: "cost" }, `${cost} points`), !full && h("em", { class: "rl-more" }, more > 0 ? `+${more}` : "Feel, not rating"));
        return el;
      })),
    ];
  }

  private driving(): HTMLElement[] {
    const p = profile(this.ctx.save), set = (what: "help" | "level", list: { id: string; name: string; about?: string; pay: number }[], label: string) => h("div", { class: "aids", role: "radiogroup", "aria-label": label }, list.map((o) => h("button", { type: "button", role: "radio", "aria-checked": String(p[what] === o.id), class: p[what] === o.id ? "on" : "", "data-id": `${what}-${o.id}`, onclick: () => this.set({ [what]: o.id }, `${what}-${o.id}`) }, h("b", null, o.name), o.about && h("small", null, o.about), h("span", null, o.pay ? `${o.pay > 0 ? "+" : "−"}${Math.abs(o.pay * 100)}%` : ""))));
    return [
      h("h3", null, "Help from the car"), h("p", { class: "fine" }, "Less help pays more. Hold Space in a bend to swing the tail out, and steer to hold the drift."), set("help", HELPS, "Help from the car"),
      h("h3", null, "Rivals"), h("p", { class: "fine" }, "How well they drive. Their cars are matched to yours."), set("level", LEVELS, "Rivals"),
      h("label", { class: "row" }, h("span", null, "Racing line", h("small", null, "Arrows on the road: blue to go, red to brake")), h("input", { type: "checkbox", class: "switch", role: "switch", checked: p.guide, "data-id": "guide", onchange: () => this.set({ guide: !p.guide }, "guide") })),
    ];
  }
}

export default { open: (ctx) => new Garage(ctx) } satisfies HubModule;
