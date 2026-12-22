import { clamp, clamp01 } from "../../engine/math.ts";
import { Clock, formatTime, h, Live, svg } from "../../app/dom.ts";
import { heatGrip } from "./car.ts";
import { LIGHTS, type Entry, type Race } from "./race.ts";
import { ordinal } from "./setup.ts";
import { TYRES } from "./spec.ts";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const gap = (s: number) => (s >= 100 ? "1:40+" : s.toFixed(1));

/** What a driver sees over the road. One per person: split screen has two */
export class Hud {
  readonly root = h("div", { class: "gp" });
  private readonly race: Race;
  private readonly me: Entry;
  private readonly place = new Live("gp-place");
  private readonly of = new Live("gp-of");
  private readonly lap = new Live("gp-lap");
  private readonly clock = new Clock();
  private readonly delta = new Live("gp-delta");
  private readonly speed = new Live("gp-speed");
  private readonly gear = new Live("gp-gear");
  private readonly revs = h("i", null);
  private readonly charge = h("i", null);
  private readonly wing = new Live("gp-wing");
  private readonly banner = new Live("gp-banner", "div");
  private readonly rows: { el: HTMLElement; chip: HTMLElement; name: Live; gap: Live }[] = [];
  private readonly tyres: { el: HTMLElement; fill: HTMLElement }[] = [];
  private readonly lamps: HTMLElement[] = [];
  private readonly lampRow = h("div", { class: "gp-lights" });
  private readonly dots: SVGCircleElement[] = [];
  private readonly near = [h("i", { class: "gp-near l" }), h("i", { class: "gp-near r" })];
  private readonly hurt = new Live("gp-hurt");
  private readonly box = new Live("gp-box");
  private readonly radio = h("div", { class: "gp-radio" });
  private readonly words = h("span", null);
  private talk = 0;
  private slow = 0;
  private show = 0;
  private queue: [string, string, number][] = [];

  constructor(parent: HTMLElement, race: Race, me: Entry, split: "" | "a" | "b") {
    this.race = race;
    this.me = me;
    if (split) this.root.classList.add("split", split);
    const list = h("ol", { class: "gp-order" }), field = Math.min(race.entries.length, 8);
    for (let i = 0; i < field; i++) {
      const chip = h("i", null), name = new Live(""), g = new Live(""), el = h("li", null, chip, name.el, g.el);
      this.rows.push({ el, chip, name, gap: g });
      list.append(el);
    }
    const tyres = h("div", { class: "gp-tyres", "aria-label": "Tyre heat and wear" });
    for (let i = 0; i < 4; i++) {
      const fill = h("b", null), el = h("i", null, fill);
      this.tyres.push({ el, fill });
      tyres.append(el);
    }
    for (let i = 0; i < LIGHTS; i++) {
      const l = h("i", null);
      this.lamps.push(l);
      this.lampRow.append(l);
    }
    const { rules, kind } = race.setup, hybrid = me.car.spec.hybrid > 0;
    this.root.append(
      h("div", { class: "gp-tl" },
        race.entries.length > 1 ? h("div", { class: "gp-pos" }, this.place.el, h("div", null, this.of.el, this.lap.el)) : h("div", { class: "gp-pos solo" }, this.lap.el),
        this.clock.el, this.delta.el),
      race.entries.length > 1 && !split ? list : "",
      this.map(),
      this.lampRow, this.banner.el, race.lane ? this.box.el : "", this.radio,
      h("div", { class: "gp-dash" },
        h("div", { class: "gp-revs" }, this.revs),
        h("div", { class: "gp-nums" }, this.gear.el, this.speed.el, h("small", null, "km/h")),
        hybrid ? h("div", { class: "gp-charge", title: "Battery" }, this.charge) : "",
        h("div", { class: "gp-foot" }, me.car.spec.flap ? this.wing.el : "", this.hurt.el)),
      rules.wear > 0 || rules.heat ? tyres : "",
      ...this.near,
    );
    this.radio.append(h("i", null), h("i", null), h("i", null), this.words);
    if (kind === "trial") this.root.classList.add("trial");
    parent.append(this.root);
  }

  private map(): HTMLElement {
    const t = this.race.track, x0 = Math.min(...t.x), z0 = Math.min(...t.z), w = Math.max(...t.x) - x0, d = Math.max(...t.z) - z0, k = 100 / Math.max(w, d);
    let path = "";
    // Left on the map is left on the road: the world's x runs to the left of z
    for (let i = 0; i < t.n; i += 3) path += `${i ? "L" : "M"}${((w - (t.x[i] - x0)) * k).toFixed(1)} ${((d - (t.z[i] - z0)) * k).toFixed(1)}`;
    const s = svg(`-6 -6 ${(w * k + 12).toFixed(0)} ${(d * k + 12).toFixed(0)}`, `<path class="u" d="${path}Z"/><path d="${path}Z"/>`, "gp-map");
    for (const e of [...this.race.entries].sort((a, b) => (a.kind === "you" ? 1 : 0) - (b.kind === "you" ? 1 : 0))) {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("r", e === this.me ? "4.6" : "3.2");
      c.setAttribute("fill", e === this.me ? "#f2b92c" : hex(e.livery.body));
      if (e === this.me) c.classList.add("me");
      s.append(c);
      this.dots[e.id] = c;
    }
    this.spot = (e) => {
      this.dots[e.id].setAttribute("cx", ((w - (e.car.x - x0)) * k).toFixed(1));
      this.dots[e.id].setAttribute("cy", ((d - (e.car.z - z0)) * k).toFixed(1));
    };
    return h("div", { class: "gp-mapbox" }, s);
  }
  private spot: (e: Entry) => void = () => {};

  /** A short message over the road; `tone` is a class for its colour */
  say(text: string, tone = "", seconds = 2.2): void {
    if (this.queue.length > 2) this.queue.shift();
    this.queue.push([text, tone, seconds]);
  }

  /** The pit wall, in the driver's ear */
  tell(text: string): void {
    this.words.textContent = text;
    this.radio.classList.add("on");
    this.talk = 2 + text.length * 0.05;
  }

  update(dt: number): void {
    if (this.talk > 0 && (this.talk -= dt) <= 0) this.radio.classList.remove("on");
    const { race, me } = this, { car } = me;
    this.revs.style.transform = `scaleX(${clamp01((car.revs - 0.25) / 0.75).toFixed(3)})`;
    this.revs.className = car.revs > 0.965 ? "max" : car.revs > 0.86 ? "high" : "";
    this.show -= dt;
    if (this.show <= 0) {
      const next = this.queue.shift();
      this.banner.set(next?.[0] ?? "");
      this.banner.el.className = `gp-banner ${next ? "on" : ""} ${next?.[1] ?? ""}`;
      this.show = next?.[2] ?? 0;
    }
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.066;

    const lit = race.phase === "lights" ? race.lit : 0;
    this.lampRow.classList.toggle("on", race.phase === "lights");
    this.lamps.forEach((l, i) => l.classList.toggle("on", i < lit));
    this.place.set(ordinal(me.place));
    this.of.set(`of ${race.entries.length}`);
    this.lap.set(`Lap ${clamp(me.lap + 1, 1, race.setup.laps)} of ${race.setup.laps}`);
    this.clock.set(me.finish !== null ? me.finish : me.lap >= 0 && race.setup.kind === "trial" ? Math.max(0, race.time - me.lapFrom) : Math.max(0, race.time));
    this.delta.set(me.penalty ? `+${me.penalty}s penalty` : Number.isFinite(me.best) ? `Best lap ${formatTime(me.best)}` : "");
    this.speed.set(String(Math.round(car.speed * 3.6)));
    this.gear.set(car.speed < 0.6 && race.phase === "lights" ? "N" : String(car.gear));
    this.gear.el.classList.toggle("man", !car.aids.gears);
    this.charge.style.transform = `scaleX(${car.battery.toFixed(3)})`;
    this.charge.className = car.boosting ? "on" : "";
    this.wing.set(car.flap ? "Wing open" : "Wing shut");
    this.wing.el.classList.toggle("on", car.flap);
    this.hurt.set(car.wing > 0.55 ? "Front wing broken" : car.wing > 0.12 ? "Front wing bent" : car.bent > 0.2 ? "Steering bent" : "");
    const p = me.pit;
    this.box.set(p ? (p.stage === "stop" ? `${p.held.toFixed(1)} s` : p.stage === "in" ? "Limiter on" : "Go") : me.box ? `Box this lap: ${TYRES[me.box].name.toLowerCase()}` : "");
    this.box.el.classList.toggle("on", !!p || !!me.box);
    this.tyres.forEach((t, i) => {
      const heat = car.heat[i] * 0.45 + car.core[i] * 0.55, good = heatGrip(heat);
      t.el.className = race.cond.heat < 0.5 || good > 0.965 ? "" : heat < 92 ? "cold" : "hot";
      t.fill.style.transform = `scaleY(${(1 - car.wear[i]).toFixed(2)})`;
    });
    for (const e of race.entries) this.spot(e);
    let l = false, r = false;
    if (race.phase === "racing") for (const e of race.entries) {
      if (e === me || e.out) continue;
      const dx = e.car.x - car.x, dz = e.car.z - car.z, sn = Math.sin(car.yaw), cs = Math.cos(car.yaw), along = dx * sn + dz * cs, side = dx * cs - dz * sn;
      if (along > -7 && along < 1.5 && Math.abs(side) < 5) side > 0 ? (l = true) : (r = true);
    }
    this.near[0].classList.toggle("on", l);
    this.near[1].classList.toggle("on", r);
    this.order();
  }

  private order(): void {
    const { race, me } = this, all = race.standings, lead = all[0], n = this.rows.length;
    // Always the leader, then whoever is around you
    const from = clamp(me.place - 1 - Math.floor(n / 2), 0, Math.max(0, all.length - n));
    this.rows.forEach((row, i) => {
      const e = all[from + i];
      if (!e) return;
      row.name.set(e.name);
      row.chip.style.background = hex(e.livery.body);
      row.el.className = `${e === me ? "me" : ""} ${e.out ? "out" : ""}`;
      const behind = (lead.seen.dist - e.seen.dist) / Math.max(14, e.car.speed);
      row.gap.set(e.out ? "out" : e === lead ? (e.finish !== null ? "home" : "leads") : race.time < 1 ? "" : `+${gap(e.finish !== null && lead.finish !== null ? e.finish - lead.finish : behind)}`);
    });
  }
}
