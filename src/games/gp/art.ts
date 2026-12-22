import { h, svg } from "../../app/dom.ts";
import { LOOKS } from "./themes.ts";
import type { CircuitSpec } from "./track.ts";
import { Track } from "./track.ts";
import type { ThemeId } from "./setup.ts";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** A place as a small flat painting, in the same colours the game uses */
export function themeArt(id: ThemeId): SVGSVGElement {
  const l = LOOKS[id], [a, b, rock] = l.land.map(hex), sx = 22 + l.sky.sun[0] * 14 + 60 * (l.sky.sun[0] > 0 ? 1 : 0);
  const far: Record<ThemeId, string> = {
    coast: `<path d="M0 44l14-7 20 4 14-6 24 9 48-4v20H0z" fill="${b}"/><path d="M96 40v-16h5v16z" fill="#f2f1ea"/><path d="M95 24h7l-1-4h-5z" fill="#d8402f"/>`,
    fjord: `<path d="M0 46L22 14l14 18 18-26 20 30 14-12 32 22v14H0z" fill="${rock}"/><path d="M22 14l-9 13 8-3 6 4 5-3zM54 6L42 23l10-4 7 5 8-3z" fill="#fff"/>`,
    dunes: `<path d="M0 46q22-20 46-4 26-20 74 0v18H0z" fill="${b}"/><path d="M46 42q22-14 40-4-22 0-40 4z" fill="${rock}"/>`,
    moor: `<path d="M0 42q30-16 60-4 30-12 60 2v20H0z" fill="${b}"/>${[12, 24, 88, 100, 110].map((x, i) => `<path d="M${x} 46v-9" stroke="#f2f1ea" stroke-width="1.6"/><circle cx="${x}" cy="${34 - (i % 2) * 2}" r="5" fill="${i % 2 ? "#b8452a" : "#d98c2b"}"/>`).join("")}`,
    harbour: `<path d="M0 46V24h18v-8h16v14h12V12h20v18h14V20h22v10h18v16z" fill="#1c2a44"/>${[4, 10, 22, 28, 50, 57, 70, 84, 92, 108].map((x, i) => `<path d="M${x} ${22 + (i % 3) * 7}h3v4h-3z" fill="#ffd27a"/>`).join("")}`,
    caldera: `<path d="M0 46L20 20l18 8 16-14 12 12 20-8 34 24v18H0z" fill="${rock}"/><path d="M0 50q30-5 60 0t60 0v6H0z" fill="#e8581a"/>`,
  };
  return svg("0 0 120 72", `<path d="M0 0h120v72H0z" fill="${hex(l.sky.horizon)}"/><path d="M0 0h120v20H0z" fill="${hex(l.sky.top)}"/><circle cx="${sx.toFixed(0)}" cy="${(34 - l.sky.sun[1] * 26).toFixed(0)}" r="6" fill="${hex(l.sky.sunColor)}"/>${far[id]}<path d="M0 50h120v22H0z" fill="${a}"/><path d="M48 50h7l37 22H18z" fill="#4c5358"/><path d="M50 50h1.6l-12 22h-6z" fill="#f2f1ea" opacity=".7"/>`, "solid art");
}

const cache = new Map<string, SVGSVGElement>();
/** A circuit's outline, with its start line */
export function trackArt(spec: CircuitSpec, cls = "trackart"): HTMLElement {
  const key = JSON.stringify(spec);
  let s = cache.get(key);
  if (!s) {
    const t = new Track(spec), x0 = Math.min(...t.x), z0 = Math.min(...t.z), w = Math.max(...t.x) - x0, d = Math.max(...t.z) - z0, k = 100 / Math.max(w, d), X = (i: number) => (w - (t.x[i] - x0)) * k, Y = (i: number) => (d - (t.z[i] - z0)) * k;
    let path = "";
    for (let i = 0; i < t.n; i += 2) path += `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(i).toFixed(1)}`;
    const nx = -Math.cos(t.yaw[0]) * 5, ny = Math.sin(t.yaw[0]) * 5;
    s = svg(`-7 -7 ${(w * k + 14).toFixed(0)} ${(d * k + 14).toFixed(0)}`, `<path d="${path}Z"/><path class="line" d="M${X(0) - nx} ${Y(0) - ny}L${X(0) + nx} ${Y(0) + ny}"/>`);
    s.dataset.length = (t.length / 1000).toFixed(1);
    s.dataset.corners = String(t.corners.length);
    if (cache.size > 40) cache.clear();
    cache.set(key, s);
  }
  return h("div", { class: cls }, s.cloneNode(true));
}
export function trackFacts(spec: CircuitSpec): string {
  const s = trackArt(spec).firstChild as SVGSVGElement;
  return `${s.dataset.length} km, ${s.dataset.corners} corners`;
}
