import { svg } from "./dom.ts";

/** International maritime signal flags, one per letter: Skerry's alphabet for its logo and its games */
const R = "#d8402f", Y = "#f2b92c", B = "#23579b", W = "#f6f8f5", K = "#14262b";
const box = (x: number, y: number, w: number, h: number, c: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`;
const FLAGS: Record<string, string> = {
  S: box(0, 0, 60, 48, W) + box(18, 14, 24, 20, B),
  K: box(0, 0, 30, 48, Y) + box(30, 0, 30, 48, B),
  E: box(0, 0, 60, 24, B) + box(0, 24, 60, 24, R),
  R: box(0, 0, 60, 48, R) + box(25, 0, 10, 48, Y) + box(0, 19, 60, 10, Y),
  Y: box(0, 0, 60, 48, Y) + [0, 1, 2, 3, 4].map((i) => `<path d="M${i * 24 - 12} 0h12L${i * 24 - 48} 48h-12z" fill="${R}"/>`).join(""),
  W: box(0, 0, 60, 48, B) + box(10, 9, 40, 30, W) + box(21, 17, 18, 14, R),
  L: box(0, 0, 30, 24, Y) + box(30, 0, 30, 24, K) + box(0, 24, 30, 24, K) + box(30, 24, 30, 24, Y),
  H: box(0, 0, 30, 48, W) + box(30, 0, 30, 48, R),
  F: box(0, 0, 60, 48, W) + `<path d="M30 0l30 24-30 24L0 24z" fill="${R}"/>`,
  D: box(0, 0, 60, 48, Y) + box(0, 12, 60, 24, B),
};
export const flag = (letter: string, cls = "flag"): SVGSVGElement => svg("0 0 60 48", FLAGS[letter], cls);

/** The three marks, as pennants: filled once earned */
export function pennants(marks: number, cls = "pennants"): SVGSVGElement {
  const p = (i: number) => `<path class="${marks & (1 << i) ? "won" : ""}" d="M${2 + i * 22} 2h18l-9 20z"/>`;
  return svg("0 0 68 24", p(0) + p(1) + p(2), cls);
}
