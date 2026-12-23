import type { Action, Input } from "../engine/input.ts";
import { h, svg } from "./dom.ts";

const ICON: Partial<Record<Action, string>> = {
  left: `<path d="M15 5l-8 7 8 7z"/>`, right: `<path d="M9 5l8 7-8 7z"/>`, up: `<path d="M5 15l7-8 7 8z"/>`, down: `<path d="M5 9l7 8 7-8z"/>`,
};
/** Right thumb, per game: the big button first */
const RIGHT: Record<string, [Action, string][]> = {
  shoreleave: [["up", "Go"], ["down", "Brake"], ["act", "Jump"], ["reset", "Reset"]],
  headwind: [["up", "Go"], ["down", "Brake"], ["act", "Boost"], ["wing", "Wing"], ["gearUp", "+"], ["gearDown", "−"], ["pit", "Pit"]],
  redline: [["up", "Go"], ["down", "Brake"], ["act", "Drift"], ["reset", "Rewind"], ["gearUp", "+"], ["gearDown", "−"]],
  freewheel: [["up", "Pedal"], ["down", "Brake"], ["act", "Hop"], ["gearUp", "Sprint"]],
  washboard: [["up", "Go"], ["down", "Brake"], ["act", "Drift"], ["gearUp", "Nitro"]],
  lamplighter: [["act", "Jump"], ["down", ""]],
  deadweight: [["act", "Let go"], ["up", ""], ["down", ""]],
};

/** On-screen buttons. Each follows its own finger, and sliding between left and right works without lifting. */
export function touchPad(game: string, input: Input): HTMLElement {
  const button = (a: Action, label: string, cls = "") => h("div", { class: `tb ${cls}`, "data-a": a }, label || svg("0 0 24 24", ICON[a]!));
  const left = h("div", { class: "tleft" }, button("left", ""), button("right", ""));
  const right = h("div", { class: `tright g-${game}` }, RIGHT[game].map(([a, l], i) => button(a, l, i ? "" : "main")));
  // Out of the way of the thumbs: nobody changes their view in a bend
  const pad = h("div", { class: "touch" }, left, right, (game === "freewheel" || game === "redline") && button("camera", "View", "tview"));
  const held = new Map<number, Action>();
  const apply = (id: number, a: Action | null) => {
    const was = held.get(id);
    if (was === a) return;
    if (a) held.set(id, a);
    else held.delete(id);
    for (const k of [was, a]) {
      if (!k) continue;
      const on = [...held.values()].includes(k);
      input.setTouch(k, on ? 1 : 0);
      pad.querySelector(`[data-a="${k}"]`)?.classList.toggle("on", on);
    }
  };
  const under = (e: PointerEvent): Action | null => (document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-a]")?.dataset.a as Action) ?? null;
  pad.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const a = under(e);
    if (!a) return;
    // So lifting anywhere on the page still ends the press
    pad.setPointerCapture(e.pointerId);
    apply(e.pointerId, a);
  });
  pad.addEventListener("pointermove", (e) => {
    if (held.has(e.pointerId)) apply(e.pointerId, under(e) ?? held.get(e.pointerId)!);
  });
  for (const t of ["pointerup", "pointercancel"]) pad.addEventListener(t, (e) => apply((e as PointerEvent).pointerId, null));
  pad.addEventListener("contextmenu", (e) => e.preventDefault());
  return pad;
}
