import type { Action } from "../../engine/input.ts";
import { formatTime, h, Live } from "../../app/dom.ts";
import { clamp01 } from "../../engine/math.ts";
import { CELL, GRID, PLACES, type Island } from "./map.ts";
import type { RoamSim } from "./sim.ts";

export interface Pin { x: number; z: number; kind: "errand" | "game" | "paint" | "goal" }
const VIEW = 216;

/** The chart in the corner: the island drawn once, then turned under you */
class Chart {
  readonly el = h("canvas", { class: "roam-chart", width: VIEW, height: VIEW, "aria-hidden": "true" });
  private readonly c = this.el.getContext("2d")!;
  private readonly map = document.createElement("canvas");

  constructor(land: Island) {
    const { nx, nz } = GRID, m = this.map, k = 2;
    m.width = nx * k;
    m.height = nz * k;
    const c = m.getContext("2d")!, img = c.createImageData(nx * k, nz * k);
    for (let z = 0; z < nz * k; z++) for (let x = 0; x < nx * k; x++) {
      const wx = GRID.x + (x / k) * CELL, wz = GRID.z + (z / k) * CELL, y = land.ground(wx, wz), e = land.edgeAt(wx, wz), i = (z * nx * k + x) * 4;
      const [r, g, b] = e < 0.6 ? [243, 247, 244] : y < 0.1 ? [35, 87, 155] : y < 2.4 ? [226, 204, 150] : [118 - Math.min(40, y * 0.5), 140 - Math.min(44, y * 0.55), 92 - Math.min(20, y * 0.3)];
      img.data.set([r, g, b, 255], i);
    }
    c.putImageData(img, 0, 0);
    c.fillStyle = "#4c6167";
    for (const o of land.houses) c.fillRect(((o.x - GRID.x) / CELL) * k - 2, ((o.z - GRID.z) / CELL) * k - 2, 4, 4);
  }

  draw(x: number, z: number, yaw: number, speed: number, pins: Pin[], route: [number, number][]): void {
    const { c } = this, s = VIEW / (190 + Math.min(110, speed * 3.4)), half = VIEW / 2, sn = Math.sin(yaw), cs = Math.cos(yaw), cy = half + 26;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = "#23579b";
    c.fillRect(0, 0, VIEW, VIEW);
    // Up the page is the way you look: x east is left of z south when facing south
    c.setTransform(-cs * s, -sn * s, sn * s, -cs * s, half + (x * cs - z * sn) * s, cy + (x * sn + z * cs) * s);
    c.drawImage(this.map, GRID.x - CELL / 4, GRID.z - CELL / 4, GRID.nx * CELL, GRID.nz * CELL);
    if (route.length > 1) {
      c.beginPath();
      for (const [px, pz] of route) c.lineTo(px, pz);
      c.lineWidth = 7;
      c.lineJoin = "round";
      c.strokeStyle = "#d8402f";
      c.stroke();
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    for (const p of pins) {
      const dx = p.x - x, dz = p.z - z;
      let px = half - (dx * cs - dz * sn) * s, py = cy - (dx * sn + dz * cs) * s;
      if (p.kind === "goal") {
        px = Math.max(12, Math.min(VIEW - 12, px));
        py = Math.max(12, Math.min(VIEW - 12, py));
      } else if (px < 4 || py < 4 || px > VIEW - 4 || py > VIEW - 4) continue;
      c.fillStyle = "#14262b";
      c.fillRect(px - 9, py - 8, 18, 16);
      c.fillStyle = { goal: "#d8402f", errand: "#f2b92c", game: "#23579b", paint: "#f3f7f4" }[p.kind];
      c.fillRect(px - 7, py - 6, 14, 12);
      if (p.kind === "game") {
        c.fillStyle = "#f3f7f4";
        c.fillRect(px - 3, py - 3, 6, 6);
      }
    }
    c.beginPath();
    c.moveTo(half, cy - 11);
    c.lineTo(half + 8, cy + 9);
    c.lineTo(half, cy + 4);
    c.lineTo(half - 8, cy + 9);
    c.closePath();
    c.fillStyle = "#f3f7f4";
    c.strokeStyle = "#14262b";
    c.lineWidth = 3;
    c.stroke();
    c.fill();
  }
}

export class RoamHud {
  private readonly chart: Chart;
  private readonly where = new Live("roam-where");
  private readonly hour = new Live("roam-hour");
  private readonly job = h("div", { class: "roam-job" });
  private readonly jobName = new Live("roam-name", "div");
  private readonly say = new Live("roam-say", "div");
  private readonly left = new Live("roam-left");
  private readonly careName = new Live("roam-care-name");
  private readonly care = h("i", null);
  private readonly dist = new Live("roam-dist");
  private readonly prompt = h("div", { class: "roam-prompt" });
  private readonly note = h("div", { class: "roam-note", role: "status" });
  private readonly noteWho = new Live("", "span");
  private readonly noteText = new Live("", "div");
  private readonly speed = new Live("rally-speed");
  private readonly unit = new Live("");
  private readonly dash = h("div", { class: "rally-dash roam-dash" });
  private readonly shade = h("div", { class: "roam-fade" });
  private prompts = "";
  private noteFor = 0;
  private tick = 0;

  constructor(root: HTMLElement, land: Island, tap: (a: Action) => void) {
    // With a finger, what is offered is also the button for it
    this.prompt.addEventListener("pointerdown", (e) => {
      const act = (e.target as Element).closest<HTMLElement>("[data-act]")?.dataset.act;
      if (!act) return;
      e.preventDefault();
      tap(act as Action);
    });
    this.chart = new Chart(land);
    this.job.append(this.jobName.el, this.say.el, h("div", { class: "roam-row" }, this.left.el, this.dist.el), h("div", { class: "roam-care" }, this.careName.el, h("span", { class: "bar" }, this.care)));
    this.note.append(this.noteWho.el, this.noteText.el);
    this.dash.append(this.speed.el, this.unit.el);
    root.append(this.shade, h("div", { class: "hud-tl roam-tl" }, h("div", { class: "roam-place" }, this.hour.el, this.where.el), this.job), this.note, this.prompt, this.dash, this.chart.el);
  }

  tell(who: string, text: string, seconds = 4.5): void {
    this.noteWho.set(who);
    this.noteText.set(text);
    this.note.classList.add("on");
    this.noteFor = seconds;
  }
  /** Black, and slowly back: covers being moved somewhere */
  blink(): void {
    this.shade.style.transition = "none";
    this.shade.style.opacity = "1";
    requestAnimationFrame(() => requestAnimationFrame(() => {
      this.shade.style.transition = "opacity 0.7s";
      this.shade.style.opacity = "0";
    }));
  }

  update(dt: number, sim: RoamSim, look: number, pins: Pin[], route: [number, number][], prompts: [string, string, Action][], shown: number, unit: string): void {
    const k = sim.task, { x, z } = sim.at, t = sim.target, mins = Math.floor((sim.hour % 1) * 6) * 10;
    this.hour.set(`${String(Math.floor(sim.hour)).padStart(2, "0")}:${String(mins).padStart(2, "0")}`);
    if (this.tick % 20 === 0) {
      let best = "", d = 85;
      for (const p of Object.values(PLACES)) {
        const e = Math.hypot(p.x - x, p.z - z);
        if (e < d) [best, d] = [p.name, e];
      }
      this.where.set(best || (sim.land.ground(x, z) < 0 ? "Open water" : "Out in the weather"));
    }
    if (this.tick++ % 2 === 0) this.chart.draw(x, z, look, sim.speed, t ? [...pins, { x: t.x, z: t.z, kind: "goal" }] : pins, route);
    this.job.classList.toggle("on", !!k);
    if (k) {
      const left = Math.max(0, k.errand.limit - k.time);
      this.jobName.set(k.errand.name);
      this.say.set(sim.objective);
      this.left.set(formatTime(left).slice(0, -3));
      this.left.el.classList.toggle("low", left < 15);
      this.dist.set(t ? `${Math.round(Math.hypot(t.x - x, t.z - z) / 10) * 10} m` : "");
      this.careName.set(k.errand.care);
      this.care.style.transform = `scaleX(${clamp01(k.care / 100).toFixed(3)})`;
      this.care.classList.toggle("low", k.care < 70);
    }
    const key = prompts.map((p) => p.join("|")).join("/");
    if (key !== this.prompts) {
      this.prompts = key;
      this.prompt.replaceChildren(...prompts.map(([b, text, act]) => h("span", { "data-act": act }, h("kbd", null, b), text)));
    }
    this.dash.classList.toggle("on", unit !== "");
    this.speed.set(String(shown));
    if (unit) this.unit.set(unit);
    if (this.noteFor > 0 && (this.noteFor -= dt) <= 0) this.note.classList.remove("on");
  }
}
