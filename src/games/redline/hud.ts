import { Clock, formatTime, h, Live, svg } from "../../app/dom.ts";
import { clamp01 } from "../../engine/math.ts";
import type { Entry, Race } from "./race.ts";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
/** The dial runs from lower left, over the top, to lower right */
const FROM = -220, SWEEP = 260;
const polar = (r: number, deg: number): [number, number] => [100 + Math.cos((deg * Math.PI) / 180) * r, 100 + Math.sin((deg * Math.PI) / 180) * r];
const arc = (r: number, a: number, b: number): string => {
  const [x0, y0] = polar(r, a), [x1, y1] = polar(r, b);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
};

/** What the driver sees over the road */
export class Hud {
  readonly root = h("div", { class: "gp rl" });
  private readonly race: Race;
  private readonly place = new Live("gp-place");
  private readonly of = new Live("gp-of");
  private readonly lap = new Live("gp-lap");
  private readonly clock = new Clock();
  private readonly rows: { el: HTMLElement; chip: HTMLElement; name: Live; gap: Live }[] = [];
  private readonly dots: SVGCircleElement[] = [];
  private spot: (e: Entry) => void = () => {};
  private readonly dial: SVGSVGElement;
  private readonly sweep: SVGPathElement;
  private readonly needle: SVGGElement;
  private readonly gear = new Live("rl-gear");
  private readonly speed = new Live("rl-speed");
  private readonly banner = new Live("gp-banner", "div");
  private readonly chain = h("div", { class: "rl-chain" });
  private readonly points = new Live("rl-points", "div");
  private readonly times = new Live("rl-times");
  private readonly names = h("div", { class: "rl-names" });
  private readonly wind = h("div", { class: "rl-wind" });
  private readonly bar = h("i", null);
  private readonly hint = new Live("rl-hint", "div");
  private readonly most: number;
  private show = 0;
  private slow = 0;
  private queue: [string, string, number][] = [];
  private hold = 0;

  constructor(parent: HTMLElement, race: Race, rewindKey: string) {
    this.race = race;
    const list = h("ol", { class: "gp-order" });
    for (let i = 0; i < race.entries.length; i++) {
      const chip = h("i", null), name = new Live(""), gap = new Live(""), el = h("li", null, chip, name.el, gap.el);
      this.rows.push({ el, chip, name, gap });
      list.append(el);
    }
    const { spec } = race.me.car;
    this.most = Math.ceil(spec.redline / 1000 + 0.4);
    let marks = "";
    for (let i = 0; i <= this.most; i++) {
      const a = FROM + (SWEEP * i) / this.most, [x0, y0] = polar(86, a), [x1, y1] = polar(76, a), [tx, ty] = polar(64, a), hot = i * 1000 >= spec.redline;
      marks += `<path class="tick${hot ? " hot" : ""}" d="M${x0.toFixed(1)} ${y0.toFixed(1)}L${x1.toFixed(1)} ${y1.toFixed(1)}"/><text class="${hot ? "hot" : ""}" x="${tx.toFixed(1)}" y="${(ty + 4.5).toFixed(1)}">${i}</text>`;
    }
    this.dial = svg("0 0 200 178", `<circle class="face" cx="100" cy="100" r="96"/><path class="rim" d="${arc(91, FROM, FROM + SWEEP)}"/><path class="red" d="${arc(91, FROM + (SWEEP * spec.redline) / this.most / 1000, FROM + SWEEP)}"/><path class="live" pathLength="100" d="${arc(91, FROM, FROM + SWEEP)}"/>${marks}<g class="needle"><path d="M100 97.6L183 100L100 102.4Z"/><circle cx="100" cy="100" r="0"/></g>`);
    this.sweep = this.dial.querySelector(".live")!;
    this.needle = this.dial.querySelector(".needle")!;
    this.chain.append(this.points.el, this.times.el, this.names);
    this.wind.append(h("b", null, "Rewind"), h("span", null, this.bar), h("small", null, `Let go of ${rewindKey} to drive on`));
    this.root.append(
      h("div", { class: "gp-tl" }, h("div", { class: "gp-pos" }, this.place.el, h("div", null, this.of.el, this.lap.el)), this.clock.el),
      race.entries.length > 2 ? list : "", this.map(), this.banner.el, this.chain, this.wind, this.hint.el,
      h("div", { class: "rl-dash" }, this.dial, h("div", { class: "rl-nums" }, this.gear.el, this.speed.el, h("small", null, "km/h"))),
    );
    parent.append(this.root);
  }

  private map(): HTMLElement {
    const t = this.race.track, x0 = Math.min(...t.x), z0 = Math.min(...t.z), w = Math.max(...t.x) - x0, d = Math.max(...t.z) - z0, k = 100 / Math.max(w, d), end = Math.min(t.n, Math.round(this.race.length / t.ds)), whole = this.race.length >= t.length;
    let all = "", run = "";
    // The world's x runs to the left of z, so left on the map is left on the road
    for (let i = 0; i < t.n; i += 3) {
      const at = `${((w - (t.x[i] - x0)) * k).toFixed(1)} ${((d - (t.z[i] - z0)) * k).toFixed(1)}`;
      all += `${i ? "L" : "M"}${at}`;
      if (i <= end) run += `${i ? "L" : "M"}${at}`;
    }
    const s = svg(`-7 -7 ${(w * k + 14).toFixed(0)} ${(d * k + 14).toFixed(0)}`, whole ? `<path class="u" d="${all}Z"/><path d="${all}Z"/>` : `<path class="faint" d="${all}Z"/><path class="u" d="${run}"/><path d="${run}"/>`, "gp-map");
    for (const e of [...this.race.entries].sort((a, b) => (a === this.race.me ? 1 : 0) - (b === this.race.me ? 1 : 0))) {
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle"), me = e === this.race.me;
      c.setAttribute("r", me ? "4.8" : "3.3");
      c.setAttribute("fill", me ? "#f2b92c" : hex(e.paint));
      s.append(c);
      this.dots[e.id] = c;
    }
    this.spot = (e) => {
      this.dots[e.id].setAttribute("cx", ((w - (e.car.x - x0)) * k).toFixed(1));
      this.dots[e.id].setAttribute("cy", ((d - (e.car.z - z0)) * k).toFixed(1));
    };
    return h("div", { class: "gp-mapbox" }, s);
  }

  say(text: string, tone = "", seconds = 2.2): void {
    if (this.queue.length > 2) this.queue.shift();
    this.queue.push([text, tone, seconds]);
  }
  tell(text: string): void {
    this.hint.set(text);
    this.hint.el.classList.toggle("on", !!text);
  }
  /** A new link in the chain */
  skill(name: string, points: number): void {
    this.names.prepend(h("span", null, `${name} +${points}`));
    while (this.names.children.length > 3) this.names.lastChild!.remove();
    this.chain.className = "rl-chain on";
    this.hold = 9;
  }
  /** The chain is over: paid out or thrown away */
  close(points: number, kept: boolean): void {
    this.points.set(kept ? `+${points.toLocaleString("en-GB")}` : "Lost it");
    this.times.set("");
    this.chain.className = `rl-chain on ${kept ? "won" : "lost"}`;
    this.names.replaceChildren();
    this.hold = 1.3;
  }

  update(dt: number, winding: boolean): void {
    const { race } = this, { me } = race, { car } = me, share = clamp01(car.rpm / 1000 / this.most);
    this.sweep.style.strokeDasharray = `${(share * 100).toFixed(1)} 200`;
    this.needle.style.transform = `rotate(${(FROM + share * SWEEP).toFixed(1)}deg)`;
    this.dial.classList.toggle("hot", car.rpm > car.spec.redline * 0.93);
    this.gear.set(car.reversing ? "R" : race.phase === "grid" ? "N" : String(car.gear));
    this.speed.set(String(Math.round(car.speed * 3.6)));
    this.clock.set(me.finish ?? race.time);
    for (const e of race.entries) this.spot(e);
    this.wind.classList.toggle("on", winding);
    if (winding) this.bar.style.transform = `scaleX(${clamp01(race.past / 12).toFixed(3)})`;
    this.hold -= dt;
    if (race.links || race.live) {
      this.points.set(Math.round(race.chain + race.live).toLocaleString("en-GB"));
      this.times.set(race.links > 1 ? `x${race.times.toFixed(2).replace(/0$/, "").replace(/\.0$/, "")}` : "");
      if (!this.chain.classList.contains("on") || this.chain.classList.contains("won") || this.chain.classList.contains("lost")) this.chain.className = "rl-chain on";
      this.hold = Math.max(this.hold, 0.2);
    } else if (this.hold <= 0) this.chain.className = "rl-chain";
    if ((this.show -= dt) <= 0) {
      const n = this.queue.shift();
      this.banner.el.className = n ? `gp-banner on ${n[1]}` : "gp-banner";
      if (n) this.banner.set(n[0]), (this.show = n[2]);
    }
    if ((this.slow -= dt) > 0) return;
    this.slow = 0.2;
    this.place.set(String(me.place));
    this.of.set(`of ${race.entries.length}`);
    this.lap.set(race.laps > 1 ? `Lap ${Math.min(race.laps, race.lap + 1)}/${race.laps}` : `${Math.max(0, (race.length - me.seen.dist) / 1000).toFixed(1)} km`);
    race.standings.forEach((e, i) => {
      const r = this.rows[i], gap = (e.seen.dist - me.seen.dist) / Math.max(18, car.speed);
      r.chip.style.background = hex(e.paint);
      r.name.set(e.name);
      r.gap.set(e === me ? "" : e.finish !== null && me.finish !== null ? formatTime(e.finish) : `${gap > 0 ? "+" : "−"}${Math.min(99, Math.abs(gap)).toFixed(1)}`);
      // A short screen has room for the leader and whoever is close
      r.el.className = e === me ? "me" : i > 0 && Math.abs(i - (me.place - 1)) > 2 ? "far" : "";
    });
  }
}
