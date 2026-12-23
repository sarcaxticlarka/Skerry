import type { Save } from "../engine/save.ts";
import { fullPay, log, MEDALS, MEDAL_PAY, rank, todays } from "../games/daily.ts";
import { feat, today } from "../games/feats.ts";
import { GAMES } from "../games/registry.ts";
import { h, svg } from "./dom.ts";

const n = (x: number): string => Math.floor(x).toLocaleString("en-GB");
const bar = (have: number, need: number): HTMLElement => {
  const i = h("i", null);
  i.style.transform = `scaleX(${Math.min(1, have / need).toFixed(3)})`;
  return h("div", { class: "log-bar" }, i);
};

/** Today's three tasks, the rank, the badges and the best runs */
export function logbook(save: Save, on: { close(): void; go(game: string): void }): HTMLElement {
  const l = log(save, today()), earned = save.data.wallet.earned, r = rank(earned), won = MEDALS.filter((m) => save.owns(`medal:${m.id}`)).length;
  const bests = GAMES.flatMap((g) => (g.modes ?? []).filter((m) => m.unit && feat(save, `${g.id}/${m.id}`)).map((m) => [m.name, `${n(feat(save, `${g.id}/${m.id}`))} ${m.unit}`] as const));
  return h("div", { class: "sheet logbook", role: "dialog", "aria-modal": "true", "aria-label": "Logbook" },
    h("header", null, h("h2", null, "Logbook"), h("button", { class: "btn yellow", type: "button", "data-back": true, "data-first": true, onclick: on.close }, "Close")),
    h("div", { class: "cols" },
      h("section", null,
        h("div", { class: "log-rank" }, h("small", null, `Rank ${r.level}`), h("b", null, r.name), r.next ? bar(earned - r.from, r.next - r.from) : null, h("span", null, r.next ? `${n(r.next - earned)} points to the next` : "The highest there is")),
        h("h3", null, "Today"),
        h("ul", { class: "log-tasks" }, todays(l.day).map((t) => {
          const done = l.done.includes(t.id), have = Math.min(t.need, l.now[t.count] ?? 0);
          return h("li", { class: done ? "done" : "" }, h("button", { type: "button", onclick: () => on.go(t.game) }, h("span", null, t.text), h("em", null, done ? "Done" : `+${t.pay}`), bar(done ? 1 : have, done ? 1 : t.need), h("small", null, done ? "" : `${n(have)} of ${n(t.need)}`)));
        })),
        h("p", { class: "log-streak" }, l.full === l.day ? `All done. ${l.streak > 1 ? `${l.streak} days in a row. ` : ""}Three more tomorrow.` : `Do all three for ${fullPay(l.streak + 1)} more${l.streak ? `, and keep a ${l.streak}-day run going` : ""}.`),
        bests.length ? h("h3", null, "Best runs") : null,
        bests.length ? h("dl", { class: "log-bests" }, bests.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v)))) : null),
      h("section", null,
        h("h3", null, `Badges, ${won} of ${MEDALS.length}`),
        h("p", { class: "log-streak" }, `${MEDAL_PAY} points each.`),
        h("ul", { class: "log-medals" }, MEDALS.map((m) => {
          const have = save.owns(`medal:${m.id}`), now = Math.min(m.need, m.have(l, save));
          return h("li", { class: have ? "won" : "" }, svg("0 0 24 28", `<path d="M2 1h20v26l-10-7-10 7z"/>`), h("div", null, h("b", null, m.name), h("span", null, m.about), !have && now > 0 ? bar(now, m.need) : null));
        })))));
}
