import type * as THREE from "three";
import { Audio, type Score } from "../engine/audio.ts";
import { Input, keyName, type Action } from "../engine/input.ts";
import { FrameLoop } from "../engine/loop.ts";
import { damp } from "../engine/math.ts";
import { browserStore, Save, type PageRules } from "../engine/save.ts";
import { GP, pageRules } from "../games/gp/profile.ts";
import { RL, pageRules as redlineRules } from "../games/redline/profile.ts";
import { count, log, LOG, logRules, type News } from "../games/daily.ts";
import { FEATS, feat, featRules, pick, picked, PICKS, pickRules, today } from "../games/feats.ts";
import { ROAM, roamRules } from "../games/roam/page.ts";
import { Stage } from "../engine/stage.ts";
import { gameById, GAMES } from "../games/registry.ts";
import type { Card, GameInfo, GameSession, Hub, Intro, Result } from "../games/types.ts";
import { formatTime, h, svg } from "./dom.ts";
import { flag, pennants } from "./flags.ts";
import { Island } from "./island.ts";
import { logbook } from "./logbook.ts";
import { settingsSheet } from "./settings.ts";
import { touchPad } from "./touch.ts";

type Mode = "island" | "loading" | "playing" | "paused" | "over";
const LETTER: Record<string, string> = { washboard: "W", lamplighter: "L", deadweight: "D", headwind: "H", shoreleave: "S", freewheel: "F", redline: "R" };
/** What a game was started with: one of its numbered levels, or something its own screen put together */
type What = { index: number } | { custom: unknown; intro: Intro };
const ISLAND_SCORE: Score = { bpm: 74, root: 146.8, chords: [[0, 4, 7, 14], [-3, 0, 4, 12], [-7, 0, 5, 9], [-5, 2, 7, 11]], pattern: "x..x.x..x..x..x.", density: 0.55, decay: 1.1, lead: "triangle", pad: "sine" };
const PAUSE_ICON = `<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>`;
const GEAR = `<path d="M3 6h10M17 6h4M3 12h3M10 12h11M3 18h11M18 18h3"/><circle cx="15" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>`;
const FULL = `<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>`;
const SOUND = `<path d="M4 9h4l5-4v14l-5-4H4z"/><path class="wave" d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/><path class="cross" d="M17 9.5l5 5M22 9.5l-5 5"/>`;

/** Ties the engine, the menus and whichever game is running together */
export class Shell {
  private readonly save = new Save(browserStore(), { [GP]: pageRules as PageRules, [RL]: redlineRules as PageRules, [ROAM]: roamRules as PageRules, [FEATS]: featRules as PageRules, [PICKS]: pickRules as PageRules, [LOG]: logRules as PageRules });
  private readonly input = new Input();
  private readonly audio = new Audio();
  private readonly stage: Stage;
  private readonly loop: FrameLoop;
  private readonly hud = h("div", { class: "hud" });
  private readonly screen = h("div", { class: "screen" });
  private readonly overlay = h("div", { class: "overlay" });
  private readonly live = h("div", { class: "sr", "aria-live": "polite" });
  private readonly toasts = h("div", { class: "toasts", role: "status" });
  private island: Island | null = null;
  private session: GameSession | null = null;
  private mode: Mode = "island";
  private place: string | null = null;
  private game: GameInfo | null = null;
  private level = 0;
  private what: What = { index: 0 };
  private hub: Hub | null = null;
  private signs: { id: string; el: HTMLElement; lift: number; dx: number; dy: number; aside: number }[] = [];
  private signsDue = 0;
  private pendingGhost: number[] | null = null;
  /** Goes up on every navigation, so a slow load that was cancelled can't barge in */
  private ticket = 0;
  private padWas = 0;
  private readonly calm = matchMedia("(prefers-reduced-motion: reduce)");

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.stage = new Stage(canvas);
    this.loop = new FrameLoop((dt, now) => this.frame(dt, now));
    ui.append(this.hud, this.screen, this.overlay, this.toasts, this.live);
    this.save.catchUp(GAMES);
    this.applySettings();
    this.stage.onResize = (a) => {
      this.fit(a);
      if (this.mode === "paused" || this.mode === "over") this.draw();
    };
    this.stage.onRate = () => this.pace();
    this.stage.onContextLost = () => this.crash("The graphics card stopped responding", "Reload the page to carry on. Your progress is saved.");
    this.input.onPause = () => (this.mode === "playing" ? this.pause() : undefined);
    this.input.onDevice = (d) => (document.documentElement.dataset.device = d);
    document.documentElement.dataset.device = matchMedia("(pointer: coarse)").matches ? "touch" : "keyboard";
    for (const t of ["pointerdown", "keydown"]) addEventListener(t, () => this.audio.unlock(), { capture: true });
    addEventListener("keydown", (e) => this.menuKeys(e));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        if (this.mode === "playing" && !this.session?.live) this.pause();
        this.loop.stop();
        this.audio.suspend();
      } else {
        this.audio.resume();
        if ((this.mode !== "paused" && this.mode !== "over") || (this.mode === "paused" && this.session?.live)) this.loop.start();
      }
    });
    addEventListener("blur", () => this.mode === "playing" && !this.session?.live && document.hasFocus() === false && this.pause());
    this.home();
  }

  private applySettings(): void {
    const s = this.save.data.settings;
    this.input.bindings = s.bindings;
    this.audio.setLevels(s);
    this.stage.setQuality(s.quality);
    this.pace();
    document.documentElement.classList.toggle("muted", s.muted);
  }

  /** How often to draw: as chosen, or on Auto as often as this computer can without working hard */
  private pace(): void {
    const cap = this.save.data.settings.rate;
    this.stage.autoRate = cap < 0;
    this.loop.cap = cap < 0 ? (this.session ? this.stage.rate : 60) : cap;
    this.stage.cap = this.loop.cap;
  }

  private fit(aspect = innerWidth / innerHeight): void {
    this.island?.resize(aspect);
    if (this.hub) {
      this.hub.view.camera.aspect = aspect;
      this.hub.view.camera.updateProjectionMatrix();
    }
    if (!this.session) return;
    if (this.session.resize) return this.session.resize(aspect);
    this.session.camera.aspect = aspect;
    this.session.camera.updateProjectionMatrix();
  }

  private draw(): void {
    const v: { scene: THREE.Scene; camera: THREE.Camera } | null = this.session ?? this.hub?.view ?? this.island, r = this.stage.renderer;
    if (v) this.stage.render(() => (this.session?.draw ? this.session.draw(r) : r.render(v.scene, v.camera)));
  }

  private frame(dt: number, _now: number): void {
    this.input.poll();
    this.padMenu();
    this.stage.screen = 1000 / this.loop.beat;
    if ((this.mode === "playing" || this.session?.live) && this.session) {
      this.session.frame(dt);
      this.stage.watch(dt);
    } else if (this.hub) {
      this.hub.view.frame(Math.min(dt, 0.05));
      this.stage.watch(dt);
    } else if (this.island) {
      this.island.frame(Math.min(dt, 0.05), this.calm.matches);
      this.placeSigns(dt);
      this.stage.watch(dt);
    }
    this.draw();
  }

  // ── The island ────────────────────────────────────────────────────────────

  private toIsland(): void {
    this.ticket++;
    this.endSession();
    this.closeHub();
    this.input.active = false;
    this.mode = "island";
    this.pace();
    if (!this.island) {
      this.island = new Island(this.stage);
      this.fit();
      this.stage.settle();
    }
    this.audio.resume();
    this.audio.play(ISLAND_SCORE);
    this.loop.start();
  }

  private closeHub(): void {
    this.hub?.close();
    this.hub?.view.dispose();
    this.hub = null;
  }

  /** What "Continue" means: the level last reached, if its game still exists */
  private next(): { game: GameInfo; level: number } | null {
    const last = this.save.data.last, game = last && gameById(last.game);
    return game ? { game, level: Math.min(last.level, this.save.game(game.id).unlocked, game.levels.length - 1) } : null;
  }

  private home(): void {
    this.toIsland();
    this.place = null;
    this.game = null;
    this.island!.go("home");
    const next = this.next();
    this.signsDue = 0;
    this.signs = GAMES.map((g) => {
      const p = this.save.game(g.id), done = Object.values(p.levels).length;
      return {
        id: g.id, lift: 0, dx: 0, dy: 0, aside: 0,
        el: h("button", { class: "sign", type: "button", onclick: () => this.open(g) }, flag(LETTER[g.id]), h("span", null, h("b", null, g.name), h("i", null, g.genre, done ? h("small", { "aria-label": `${done} of ${g.levels.length} done` }, `${done}/${g.levels.length}`) : null))),
      };
    });
    const actions = next
      ? [
          h("button", { class: "btn yellow big", type: "button", "data-first": true, onclick: () => this.start(next.game, next.level) }, h("b", null, "Continue playing"), h("span", null, `${next.game.name}, level ${next.level + 1}: ${next.game.levels[next.level].name}`)),
          h("button", { class: "btn plain-light", type: "button", onclick: () => this.askNew() }, "New game"),
          this.logButton(),
        ]
      : [h("button", { class: "btn yellow big", type: "button", "data-first": true, onclick: () => this.start(GAMES[0], 0) }, h("b", null, "Start playing"), h("span", null, "or pick a place on the island")), this.logButton()];
    this.show(h("main", { class: "home" },
      h("div", { class: "title" }, h("div", { class: "hoist", "aria-hidden": "true" }, [..."SKERRY"].map((c) => flag(c))), h("h1", null, "Skerry"), h("p", null, "Seven games on one small, wet, windy island.")),
      this.signs.map((s) => s.el),
      h("div", { class: "actions" }, actions),
      this.tools()));
  }

  private logButton(): HTMLElement {
    const l = log(this.save, today()), left = 3 - l.done.length;
    return h("button", { class: "btn ink logbtn", type: "button", onclick: () => this.logbook() }, h("b", null, "Logbook"), h("span", null, left ? `Today: ${l.done.length} of 3 done` : l.streak > 1 ? `${l.streak} days in a row` : "Today's three are done"));
  }
  private logbook(): void {
    const close = () => {
      this.closeOverlay();
      if (!this.place) this.home();
    };
    this.openOverlay(logbook(this.save, { close, go: (id) => { this.closeOverlay(); this.open(gameById(id)!); } }));
  }

  /** Something a game says happened: it may finish one of today's tasks, or earn a badge */
  private count(what: string, n = 1): void {
    this.tell(count(this.save, what, n, today()));
  }
  private tell(news: News[]): void {
    news.forEach((e, i) => setTimeout(() => {
      const el = h("div", { class: "toast" }, h("b", null, e.title), h("span", null, e.about), e.pay ? h("em", null, `+${e.pay}`) : null);
      this.toasts.append(el);
      this.audio.tone({ from: 784, dur: 0.3, level: 0.1, type: "triangle" });
      this.audio.tone({ from: 1175, dur: 0.4, level: 0.1, type: "triangle", delay: 0.09 });
      setTimeout(() => el.classList.add("off"), 4200);
      setTimeout(() => el.remove(), 4600);
    }, 300 + i * 700));
  }

  /** A new game never erases anything by itself: it only goes back to level 1 */
  private askNew(): void {
    const close = () => this.closeOverlay();
    this.openOverlay(h("div", { class: "card", role: "dialog", "aria-modal": "true", "aria-label": "New game" },
      h("h2", null, "New game"), h("p", null, "Start again from level 1. Your marks, best times and open levels stay unless you erase them."),
      h("div", { class: "stack" },
        GAMES.map((g) => h("button", { class: "btn ink", type: "button", onclick: () => { close(); this.save.checkpoint(null); this.start(g, 0); } }, `${g.name} from level 1`)),
        h("button", { class: "btn plain", type: "button", onclick: () => { close(); this.settings(); this.overlay.querySelector<HTMLElement>("[data-reset]")?.click(); } }, "Erase all progress"),
        h("button", { class: "btn plain", type: "button", "data-back": true, onclick: close }, "Cancel"))));
  }

  private purse(): HTMLElement {
    return h("p", { class: "purse", title: "Points, earned in every game and spent in Headwind's garage" }, h("b", null, this.save.points.toLocaleString("en")), " points");
  }

  private tools(): HTMLElement {
    const s = this.save.data.settings;
    const mute = h("button", { class: "tool", type: "button", "aria-label": "Mute", "aria-pressed": String(s.muted), onclick: () => {
      s.muted = !s.muted;
      this.save.write();
      this.applySettings();
      mute.setAttribute("aria-pressed", String(s.muted));
    } }, svg("0 0 24 24", SOUND, "sound"));
    return h("nav", { class: "tools", "aria-label": "Options" }, this.save.data.wallet.earned > 0 && this.purse(), mute,
      document.fullscreenEnabled && h("button", { class: "tool", type: "button", "aria-label": "Full screen", onclick: () => this.fullscreen() }, svg("0 0 24 24", FULL)),
      h("button", { class: "tool", type: "button", "aria-label": "Settings", onclick: () => this.settings() }, svg("0 0 24 24", GEAR)));
  }

  private fullscreen(): void {
    void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  }

  /**
   * Each sign stands over its place. Where another sign, the title or a button is in the way it goes to the nearest free
   * spot: up on a longer pole if it can, to the side without one if it can't.
   */
  private placeSigns(dt: number): void {
    if (this.place || !this.island) return;
    const island = this.island, gap = 8, first = this.signsDue === 0;
    const all = this.signs.map((s) => {
      const p = island.project(s.id), w = s.el.offsetWidth, h = s.el.offsetHeight, edge = w / 2 + 10;
      return { s, w, h, x: Math.min(innerWidth - edge, Math.max(edge, p.x * innerWidth)), y: p.y * innerHeight };
    }).sort((a, b) => b.y - a.y);
    type Box = [number, number, number, number];
    const box = (a: (typeof all)[number], dx: number, dy: number, m: number): Box => [a.x + dx - a.w / 2 - m, a.y - dy - a.h - m, a.x + dx + a.w / 2 + m, a.y - dy + m];
    if ((this.signsDue -= dt) <= 0) {
      this.signsDue = 0.4;
      const taken: Box[] = [...document.querySelectorAll(".title h1, .title p, .tools > *, .home .actions > *")].map((e) => {
        const r = e.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom];
      });
      for (const a of all) {
        let best = Infinity, to: [number, number] = [0, Math.max(0, a.s.dy)];
        for (let row = -40; row < 60; row++) for (let col = -40; col <= 40; col++) {
          // Where it already is counts for a little, so signs don't hop about as the view drifts
          const stay = row === 59 && col === 0, dx = stay ? a.s.dx : col * 16, dy = stay ? a.s.dy : row * 8, cost = Math.abs(dx) * 1.6 + (dx ? 60 : 0) + (dy < 0 ? -dy * 2.2 : dy) - (stay ? 26 : 0);
          if (cost >= best) continue;
          const q = box(a, dx, dy, 0);
          if (q[0] < 8 || q[2] > innerWidth - 8 || q[1] < 8 || q[3] > innerHeight - 8) continue;
          if (taken.some((t) => q[0] < t[2] + gap && q[2] > t[0] - gap && q[1] < t[3] + gap && q[3] > t[1] - gap)) continue;
          (best = cost), (to = [dx, dy]);
        }
        [a.s.dx, a.s.dy] = to;
        taken.push(box(a, to[0], to[1], 0));
      }
    }
    all.forEach((a) => {
      const { s } = a;
      s.lift = first ? s.dy : damp(s.lift, s.dy, 9, dt);
      s.aside = first ? s.dx : damp(s.aside, s.dx, 9, dt);
      s.el.style.transform = `translate(${(a.x + s.aside).toFixed(1)}px, ${(a.y - s.lift).toFixed(1)}px) translate(-50%, -100%)`;
      // Poles pass behind the signs below them
      s.el.style.zIndex = String(1 + all.filter((b) => b.y - b.s.dy < a.y - s.dy).length);
      s.el.style.setProperty("--pole", `${(s.dx ? 0 : Math.max(0, 34 + s.lift)).toFixed(0)}px`);
    });
  }

  private open(g: GameInfo, tab?: string): void {
    if (g.hub) return void this.openHub(g, tab);
    if (!this.island || this.mode !== "island" || this.hub) this.toIsland();
    this.place = g.id;
    this.game = g;
    this.island!.go(g.id);
    const p = this.save.game(g.id), now = Math.min(p.unlocked, g.levels.length - 1);
    const rows = g.levels.map((l, i) => {
      const rec = p.levels[l.id], locked = i > p.unlocked;
      return h("li", { class: i === now ? "now" : "" }, h("button", { type: "button", disabled: locked, "data-first": i === now, onclick: () => this.start(g, i) },
        h("b", null, String(i + 1)), h("span", null, h("em", null, l.name), h("small", null, locked ? `Finish level ${i} to open` : i === now && !rec ? l.hint : rec ? `Best ${formatTime(rec.best)}` : l.hint)), pennants(rec?.marks ?? 0)));
    });
    this.show(h("main", { class: `board g-${g.id}` },
      h("header", null, h("button", { class: "back", type: "button", "data-back": true, onclick: () => this.home() }, svg("0 0 24 24", `<path d="M14 5l-7 7 7 7M7 12h14"/>`), "Island"), flag(LETTER[g.id]), h("h1", null, g.name), h("p", null, g.blurb)),
      g.modes && h("div", { class: "modes" }, g.modes.map((m) => h("button", { type: "button", onclick: () => this.start(g, { custom: m.id, intro: { kicker: g.name, title: m.name, hint: m.hint } }) }, h("b", null, m.name), h("span", null, m.hint), m.unit && feat(this.save, `${g.id}/${m.id}`) ? h("em", null, `Best ${feat(this.save, `${g.id}/${m.id}`).toLocaleString("en-GB")} ${m.unit}`) : null))),
      g.picks && this.choices(g),
      h("ol", { class: "levels" }, rows),
      h("dl", { class: "legend" }, h("dt", null, "Three marks a level"), g.marks.map((m) => h("dd", null, m)))), this.tools());
    this.screen.querySelector(".now")?.scrollIntoView({ block: "nearest" });
  }

  /** Cars, coats: bought once with points, then picked with one press */
  private choices(g: GameInfo): HTMLElement {
    const { slot, title, items } = g.picks!, now = picked(this.save, slot, items);
    return h("div", { class: "picks", role: "group", "aria-label": title }, items.map((c) => {
      const mine = !c.cost || this.save.owns(`${slot}/${c.id}`), short = !mine && c.cost > this.save.points;
      const b = h("button", { type: "button", class: c.id === now ? "on" : "", "aria-pressed": String(c.id === now), disabled: short, onclick: () => {
        if (!mine && !this.save.buy(`${slot}/${c.id}`, c.cost)) return;
        pick(this.save, slot, c.id);
        this.screen.querySelector(".tools")?.replaceWith(this.tools());
        const next = this.choices(g);
        b.closest(".picks")!.replaceWith(next);
        next.querySelector<HTMLElement>(".on")?.focus();
      } }, h("b", null, c.name), h("small", null, c.about), h("em", null, c.id === now ? "In use" : mine ? "Yours" : `${c.cost.toLocaleString("en-GB")} points`));
      if (c.color !== undefined) b.style.setProperty("--swatch", `#${c.color.toString(16).padStart(6, "0")}`);
      return b;
    }));
  }

  /** A game's own screen, with its own scene behind it in place of the island */
  private async openHub(g: GameInfo, tab?: string): Promise<void> {
    if (this.mode !== "island") this.toIsland();
    this.closeHub();
    this.place = g.id;
    this.game = g;
    this.island?.go(g.id);
    this.show(h("main", { class: `board g-${g.id}` }, h("header", null, h("h1", null, g.name), h("p", null, "Opening the doors"))), this.tools());
    const ticket = this.ticket;
    try {
      const mod = await g.hub!();
      if (ticket !== this.ticket || this.place !== g.id) return;
      const hub = mod.open({
        save: this.save, stage: this.stage, audio: this.audio, input: this.input, tab,
        start: (custom, intro) => void this.start(g, { custom, intro }),
        level: (index) => void this.start(g, { index }),
        leave: () => this.home(),
        refresh: () => this.screen.querySelector(".tools")?.replaceWith(this.tools()),
      });
      this.hub = hub;
      this.island?.dispose();
      this.island = null;
      this.show(hub.el, this.tools());
      this.fit();
      this.pace();
      this.stage.settle();
      this.audio.play(g.score);
    } catch (e) {
      console.error(e);
      if (ticket === this.ticket) this.crash(`${g.name} didn't load`, "Check your connection and try again. Your progress is saved.");
    }
  }

  // ── Playing ───────────────────────────────────────────────────────────────

  private async start(g: GameInfo, to: number | What): Promise<void> {
    const what = typeof to === "number" ? { index: to } : to, custom = "custom" in what ? what : null, index = "index" in what ? what.index : 0;
    const ticket = ++this.ticket;
    this.endSession();
    this.mode = "loading";
    this.game = g;
    this.level = index;
    this.what = what;
    const level = g.levels[index], intro = custom?.intro ?? { kicker: `${g.name}, level ${index + 1}`, title: level.name, hint: level.hint };
    const touch = document.documentElement.dataset.device === "touch";
    this.closeOverlay();
    this.show(h("div", { class: `loading g-${g.id}` },
      h("div", null, h("div", { class: "hoist up", "aria-hidden": "true" }, [..."SKERRY"].map((c) => flag(c))), h("p", null, intro.kicker), h("h1", null, intro.title), h("p", { class: "hint" }, intro.hint), touch ? null : this.controls(g))));
    this.live.textContent = `Loading ${intro.title}`;
    const shown = performance.now();
    try {
      const mod = await g.load();
      // Two frames so the loading screen is up before the level is built on this thread
      await new Promise((r) => setTimeout(r, 60));
      if (ticket !== this.ticket) return;
      this.closeHub();
      this.island?.dispose();
      this.island = null;
      if (!custom) this.save.visit(g.id, index);
      const saved = this.save.data.resume, resume = !custom && saved?.game === g.id && saved.level === level.id ? saved.data : null;
      this.pendingGhost = null;
      this.hud.replaceChildren();
      this.hud.className = `hud g-${g.id}`;
      this.session = mod.create({
        stage: this.stage, input: this.input, audio: this.audio, settings: this.save.data.settings, hud: this.hud, touch,
        save: this.save, custom: custom?.custom ?? null,
        win: (r) => this.win(r), lose: (t, w, pay) => this.lose(t, w, pay), done: (c) => this.done(c), go: (custom, intro) => void this.start(g, { custom, intro }), visit: (id) => { this.toIsland(); this.open(gameById(id)!); },
        count: (what, n) => this.count(what, n),
        checkpoint: (data) => this.save.checkpoint({ game: g.id, level: level.id, data }),
        loadGhost: () => this.save.loadGhost(g.id, custom ? custom.intro.title : level.id),
        saveGhost: (points) => (custom ? this.save.saveGhost(g.id, custom.intro.title, points) : (this.pendingGhost = points)),
      }, index, resume);
      this.fit();
      this.pace();
      this.session.frame(0);
      await this.stage.renderer.compileAsync(this.session.scene, this.session.camera).catch(() => {});
      if (ticket !== this.ticket) return;
      this.draw();
      // Long enough to read the hint once; a tap skips the wait
      const wait = Math.max(0, 1500 - (performance.now() - shown));
      await new Promise<void>((r) => {
        const go = () => {
          removeEventListener("pointerdown", go);
          removeEventListener("keydown", go);
          clearTimeout(timer);
          r();
        };
        const timer = setTimeout(go, wait);
        addEventListener("pointerdown", go);
        addEventListener("keydown", go);
      });
      if (ticket !== this.ticket) return;
    } catch (e) {
      console.error(e);
      if (ticket === this.ticket) this.crash("That level didn't load", "Check your connection and try again. Your progress is saved.");
      return;
    }
    this.lift();
    this.hud.append(h("button", { class: "tool pause", type: "button", "aria-label": "Pause", onclick: () => this.pause() }, svg("0 0 24 24", PAUSE_ICON, "solid")), touchPad(g.id, this.input));
    this.audio.play(g.score);
    this.live.textContent = `${intro.title}. ${intro.hint}`;
    this.play();
  }

  private controls(g: GameInfo): HTMLElement {
    const b = this.save.data.settings.bindings, pad = document.documentElement.dataset.device === "gamepad";
    const PAD: Record<Action, string> = { left: "Stick", right: "", up: g.driving ? "RT" : "Stick up", down: g.driving ? "LT" : "Stick down", act: "A", reset: "Y", pause: "Start", gearUp: "RB", gearDown: "LB", wing: "X", camera: "B", pit: "Back" };
    return h("dl", { class: "controls" }, g.controls.map(([acts, what]) => h("div", null, h("dt", null, acts.map((a) => (pad ? PAD[a] : keyName(b[a][0]))).filter(Boolean).map((k) => h("kbd", null, k))), h("dd", null, what))));
  }

  private play(): void {
    this.mode = "playing";
    this.input.release();
    this.input.active = true;
    this.input.driving = !!this.game?.driving;
    this.hud.classList.add("on");
    this.stage.restart();
    this.audio.resume();
    this.loop.start();
    (document.activeElement as HTMLElement | null)?.blur();
    if (document.hidden && !this.session?.live) this.pause();
  }

  private stopPlaying(mode: Mode): void {
    this.mode = mode;
    this.input.active = false;
    this.input.release();
    this.hud.classList.remove("on");
    // Nothing moves behind a pause or result card, so nothing is drawn: menus on top cost no GPU at all.
    // A gamepad can only be read by polling, so that keeps a slow timer of its own.
    if (!(mode === "paused" && this.session?.live)) this.loop.stop();
  }

  private pause(): void {
    if (this.mode !== "playing" || !this.game) return;
    this.stopPlaying("paused");
    const g = this.game, what = this.what, custom = "custom" in what ? what.intro : null, live = this.session?.live;
    if (!live) this.audio.suspend();
    const out = () => {
      custom?.leave?.run();
      this.closeOverlay();
      this.leave(g);
    };
    this.openOverlay(h("div", { class: "card", role: "dialog", "aria-modal": "true", "aria-label": "Paused" },
      h("h2", null, live ? "Still racing" : "Paused"), h("p", null, live ? "Others are on the road with you, so the race goes on." : custom ? `${custom.kicker}: ${custom.title}` : `${g.name}, level ${this.level + 1}: ${g.levels[this.level].name}`),
      custom?.leave && h("p", null, custom.leave.warning),
      h("div", { class: "stack" },
        h("button", { class: "btn yellow", type: "button", "data-first": true, "data-back": true, onclick: () => this.resume() }, "Carry on"),
        !live && !custom?.leave && h("button", { class: "btn ink", type: "button", onclick: () => this.restart() }, g.hub ? "Restart race" : custom ? "Start again" : "Restart level"),
        h("button", { class: "btn ink", type: "button", onclick: () => this.settings() }, "Settings"),
        h("button", { class: "btn plain", type: "button", onclick: out }, g.hub ? "Leave race" : custom ? "Leave" : "Leave level")),
      this.controls(g)));
  }

  private resume(): void {
    this.closeOverlay();
    this.play();
  }

  /** From the very start of the level, dropping any checkpoint in it. Marks and best times are untouched. */
  private restart(): void {
    if (!this.game) return;
    if ("index" in this.what) this.save.checkpoint(null);
    void this.start(this.game, this.what);
  }

  private leave(g: GameInfo): void {
    this.toIsland();
    this.open(g);
  }

  /** Adds points and shows where they came from */
  private pay(items: [string, number][] = []): HTMLElement | null {
    const sum = items.reduce((a, [, n]) => a + n, 0);
    if (!sum) return null;
    this.save.earn(sum);
    return h("dl", { class: "pay" }, items.map(([k, n]) => h("div", null, h("dt", null, k), h("dd", null, `+${n}`))), h("div", { class: "sum" }, h("dt", null, "Points"), h("dd", null, `+${sum}`)));
  }
  private won(items: string[] = []): HTMLElement | null {
    return items.length ? h("ul", { class: "news" }, items.map((t) => h("li", null, t))) : null;
  }

  /** The end of anything that isn't a numbered level */
  private done(c: Card): void {
    const g = this.game!;
    this.count(`play/${g.id}`);
    this.stopPlaying("over");
    const shell = { start: (custom: unknown, intro: Intro) => void this.start(g, { custom, intro }), hub: (tab?: string) => { this.closeOverlay(); this.toIsland(); this.open(g, tab); } };
    this.openOverlay(h("div", { class: `card result ${c.table ? "wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": c.title },
      h("p", null, c.kicker), h("h2", null, c.title), c.big && h("div", { class: "time" }, h("b", null, c.big)), c.note && h("p", { class: "note" }, c.note),
      h("div", { class: c.table ? "two" : "" },
        c.table && h("ol", { class: "finish" }, c.table.map((r) => h("li", { class: r.me ? "me" : "" }, h("b", null, r.cells[0]), h("span", null, r.cells[1]), h("i", null, r.cells[2])))),
        h("div", null, c.lines?.length ? h("dl", null, c.lines.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v)))) : null, this.pay(c.pay), this.won(c.won))),
      h("div", { class: "stack" }, c.actions.map((a, i) => h("button", { class: `btn ${i ? "ink" : "yellow"}`, type: "button", "data-first": i === 0, "data-back": i === c.actions.length - 1, onclick: () => a.run(shell) }, i ? a.label : h("b", null, a.label), a.sub && h("span", null, a.sub))))));
    this.live.textContent = `${c.title}. ${c.note ?? ""}`;
  }

  private win(r: Result): void {
    const g = this.game!, l = g.levels[this.level];
    const before = this.save.record(g.id, l.id)?.marks ?? 0, fresh = [0, 1, 2].filter((i) => (r.marks | 1) & (1 << i) & ~before).length;
    const pay = this.pay([...(fresh ? ([[fresh === 1 ? "A new mark" : `${fresh} new marks`, fresh * 50]] as [string, number][]) : r.pay ? [] : ([["Finished again", 15]] as [string, number][])), ...(r.pay ?? [])]);
    const { newBest } = this.save.complete(g.id, l.id, this.level, g.levels.length, r.marks, r.time);
    this.count("win");
    this.count(`win/${g.id}`);
    this.count(`play/${g.id}`);
    if (newBest && this.pendingGhost) this.save.saveGhost(g.id, l.id, this.pendingGhost);
    this.stopPlaying("over");
    const last = this.level === g.levels.length - 1, rec = this.save.record(g.id, l.id)!;
    const other = last ? GAMES.find((o) => o.id !== g.id && this.save.game(o.id).unlocked < o.levels.length - 1) : undefined;
    const primary = !last
      ? h("button", { class: "btn yellow", type: "button", "data-first": true, onclick: () => this.start(g, this.level + 1) }, h("b", null, "Next level"), h("span", null, g.levels[this.level + 1].name))
      : other
        ? h("button", { class: "btn yellow", type: "button", "data-first": true, onclick: () => { this.toIsland(); this.closeOverlay(); this.open(other); } }, h("b", null, `Go to ${other.name}`), h("span", null, `You've finished ${g.name}`))
        : h("button", { class: "btn yellow", type: "button", "data-first": true, onclick: () => { this.closeOverlay(); this.home(); } }, h("b", null, "Back to the island"));
    this.openOverlay(h("div", { class: "card result", role: "dialog", "aria-modal": "true", "aria-label": "Level complete" },
      h("p", null, `${g.name}, level ${this.level + 1}`), h("h2", null, l.name),
      h("div", { class: "time" }, h("b", null, formatTime(r.time)), h("span", null, newBest ? (before ? "New best time" : "First finish") : `Best ${formatTime(rec.best)}`)),
      h("ul", { class: "marks" }, g.marks.map((m, i) => h("li", { class: r.marks & (1 << i) ? "won" : rec.marks & (1 << i) ? "had" : "" }, svg("0 0 20 24", `<path d="M1 1h18l-9 22z"/>`), h("span", null, m)))),
      h("dl", null, r.lines.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v)))), pay, this.won(r.won),
      h("div", { class: "stack" }, primary, h("button", { class: "btn ink", type: "button", onclick: () => this.restart() }, "Play again"), h("button", { class: "btn plain", type: "button", "data-back": true, onclick: () => { this.closeOverlay(); this.leave(g); } }, g.id === "redline" ? "Back to the garage" : g.hub ? "Back to the paddock" : "All levels"))));
    this.live.textContent = `${l.name} complete in ${formatTime(r.time)}`;
  }

  private lose(title: string, why: string, pay?: [string, number][]): void {
    const g = this.game!;
    this.count(`play/${g.id}`);
    this.stopPlaying("over");
    this.openOverlay(h("div", { class: "card", role: "dialog", "aria-modal": "true", "aria-label": title },
      h("p", null, `${g.name}, level ${this.level + 1}`), h("h2", null, title), h("p", null, why), this.pay(pay),
      h("div", { class: "stack" }, h("button", { class: "btn yellow", type: "button", "data-first": true, onclick: () => this.restart() }, "Try again"), h("button", { class: "btn plain", type: "button", "data-back": true, onclick: () => { this.closeOverlay(); this.leave(g); } }, g.id === "redline" ? "Back to the garage" : g.hub ? "Back to the paddock" : "All levels"))));
    this.live.textContent = `${title}. ${why}`;
  }

  private crash(title: string, why: string): void {
    this.stopPlaying("over");
    this.openOverlay(h("div", { class: "card", role: "alertdialog", "aria-label": title }, h("h2", null, title), h("p", null, why), h("div", { class: "stack" }, h("button", { class: "btn yellow", type: "button", "data-first": true, onclick: () => location.reload() }, "Reload"))));
  }

  private endSession(): void {
    this.session?.dispose();
    this.session = null;
    this.input.active = false;
    this.hud.classList.remove("on");
    this.hud.replaceChildren();
    this.stage.renderer.renderLists.dispose();
  }

  // ── Menus ─────────────────────────────────────────────────────────────────

  private settings(): void {
    const under = [...this.overlay.childNodes], playing = this.session !== null;
    this.openOverlay(settingsSheet(this.save, {
      playing,
      change: () => {
        this.applySettings();
        if (playing) this.draw();
      },
      close: () => {
        if (under.length) {
          this.overlay.replaceChildren(...under);
          this.focusFirst(this.overlay);
        } else {
          this.closeOverlay();
          if (this.hub) this.show(this.hub.el, this.tools());
          else if (this.place) this.open(gameById(this.place)!);
          else this.home();
        }
      },
      reset: () => this.save.reset(),
    }));
  }

  private show(...els: (HTMLElement | null)[]): void {
    this.screen.replaceChildren(...els.filter((e) => e !== null));
    this.focusFirst(this.screen);
  }

  /** The title card goes up like a hoist, and the game is already running behind it */
  private lift(): void {
    const card = this.screen.querySelector<HTMLElement>(".loading");
    this.show(null);
    if (!card || this.calm.matches) return;
    card.classList.add("off");
    card.inert = true;
    this.screen.after(card);
    setTimeout(() => card.remove(), 460);
  }

  /** A result adds itself up: marks land one by one, then the points run up to their total */
  private tally(card: HTMLElement): void {
    const marks = [...card.querySelectorAll<HTMLElement>(".marks .won")], sums = [...card.querySelectorAll<HTMLElement>(".pay dd")], calm = this.calm.matches;
    marks.forEach((m, i) => {
      if (!calm) m.style.animation = `stamp .32s ${0.25 + i * 0.22}s cubic-bezier(.2,.9,.3,1.3) backwards`;
      this.audio.tone({ from: 523 * [1, 1.26, 1.5][i], dur: 0.35, level: 0.12, type: "triangle", delay: 0.28 + i * 0.22 });
    });
    if (calm || !sums.length) return;
    const ends = sums.map((d) => Number(d.textContent!.replace(/\D/g, ""))), from = performance.now() + 250 + marks.length * 220, all = 650;
    let ticks = 0;
    const step = (now: number) => {
      if (!card.isConnected) return;
      const t = Math.min(1, Math.max(0, (now - from) / all)), e = 1 - (1 - t) ** 3;
      sums.forEach((d, i) => (d.textContent = `+${Math.round(ends[i] * e)}`));
      if (t > ticks / 7 && t < 1) this.audio.tone({ from: 900 + ticks++ * 60, dur: 0.05, level: 0.05, type: "square" });
      if (t < 1) requestAnimationFrame(step);
      else this.audio.tone({ from: 1175, dur: 0.4, level: 0.1, type: "triangle" });
    };
    requestAnimationFrame(step);
  }

  private openOverlay(el: HTMLElement): void {
    this.overlay.replaceChildren(el);
    this.overlay.classList.add("on");
    if (this.mode === "over") this.tally(el);
    this.screen.inert = true;
    this.hud.inert = true;
    this.focusFirst(this.overlay);
    if (this.mode === "paused" || this.mode === "over") this.watchPad();
  }

  private closeOverlay(): void {
    this.overlay.replaceChildren();
    this.overlay.classList.remove("on");
    this.screen.inert = false;
    this.hud.inert = false;
  }

  private focusFirst(root: HTMLElement): void {
    root.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
  }

  private get layer(): HTMLElement {
    return this.overlay.childElementCount ? this.overlay : this.screen;
  }

  private move(step: number): void {
    const all = [...this.layer.querySelectorAll<HTMLElement>("button:not(:disabled), input")].filter((e) => e.offsetParent !== null);
    const i = all.indexOf(document.activeElement as HTMLElement);
    all[i < 0 ? 0 : (i + step + all.length) % all.length]?.focus();
  }

  private back(): void {
    this.layer.querySelector<HTMLElement>("[data-back]")?.click();
  }

  private menuKeys(e: KeyboardEvent): void {
    if (this.input.active || this.mode === "loading" || e.defaultPrevented) return;
    const typing = document.activeElement instanceof HTMLInputElement;
    if (e.code === "Escape" && !e.repeat) {
      e.preventDefault();
      this.back();
    } else if (e.code === "ArrowDown" || (e.code === "ArrowRight" && !typing)) {
      e.preventDefault();
      this.move(1);
    } else if (e.code === "ArrowUp" || (e.code === "ArrowLeft" && !typing)) {
      e.preventDefault();
      this.move(-1);
    } else if (e.code === "Tab" && this.overlay.childElementCount) {
      e.preventDefault();
      this.move(e.shiftKey ? -1 : 1);
    }
  }

  /** While a card is up the frame loop is off; only if a gamepad is connected does a light timer watch its buttons */
  private watchPad(): void {
    if (!navigator.getGamepads?.().some(Boolean)) return;
    const id = setInterval(() => {
      if (this.loop.running || !this.overlay.childElementCount) clearInterval(id);
      else this.padMenu();
    }, 50);
  }

  private padMenu(): void {
    if (this.input.active || this.mode === "loading") return;
    const p = navigator.getGamepads?.().find((g) => g?.connected && g.mapping === "standard");
    if (!p) return;
    const y = p.axes[1] ?? 0, x = p.axes[0] ?? 0, on = (i: number) => p.buttons[i]?.pressed;
    const now = on(12) || on(14) || y < -0.6 || x < -0.6 ? 1 : on(13) || on(15) || y > 0.6 || x > 0.6 ? 2 : on(0) ? 3 : on(1) || on(9) ? 4 : 0;
    if (now === this.padWas) return;
    this.padWas = now;
    if (now === 1) this.move(-1);
    else if (now === 2) this.move(1);
    else if (now === 3) (document.activeElement as HTMLElement | null)?.click();
    else if (now === 4) this.back();
  }

  /** For automated checks in development */
  get debug(): { mode: Mode; session: GameSession | null; stage: Stage; save: Save; step(s: number): void; launch(custom: unknown): void; open(game: string, to: number | string): void } {
    return { mode: this.mode, session: this.session, stage: this.stage, save: this.save, open: (game, to) => void this.start(gameById(game)!, typeof to === "number" ? to : { custom: to, intro: { kicker: "Test", title: "Test", hint: "" } }), launch: (custom) => void this.start(gameById(GP)!, { custom, intro: { kicker: "Test", title: "Test", hint: "" } }), step: (s) => {
      for (let t = 0; t < s && this.mode === "playing"; t += 1 / 60) this.session?.frame(1 / 60);
      this.draw();
    } };
  }
}
