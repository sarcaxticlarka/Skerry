import "./style.css";
import { h } from "./app/dom.ts";
import { Shell } from "./app/shell.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#view")!, ui = document.querySelector<HTMLElement>("#ui")!;

function hasWebGL2(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

// The faces are needed before the first paint of the title; half a second is the most it waits for them
await Promise.race([Promise.all([document.fonts.load("1em 'Bowlby One'"), document.fonts.load("1em 'Familjen Grotesk'")]), new Promise((r) => setTimeout(r, 500))]).catch(() => {});

if (hasWebGL2()) {
  const shell = new Shell(canvas, ui);
  if (import.meta.env.DEV) Object.defineProperty(window, "skerry", { get: () => shell.debug });
} else {
  ui.append(h("div", { class: "overlay on" }, h("div", { class: "card" }, h("h2", null, "This browser can't draw Skerry"), h("p", null, "The games need WebGL 2. Turn on hardware acceleration in your browser's settings, or open this page in a current version of Chrome, Edge, Firefox or Safari."))));
}
document.querySelector("#boot")?.remove();
