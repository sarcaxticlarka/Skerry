import type { PageRules, Save } from "../engine/save.ts";

/** Best results in the modes that never end, by `game/mode` */
export type Feats = Record<string, number>;
export const FEATS = "feats";
export const featRules: PageRules<Feats> = {
  parse(raw) {
    const out: Feats = {};
    if (raw && typeof raw === "object") for (const [k, v] of Object.entries(raw)) if (typeof v === "number" && v >= 0 && Number.isFinite(v)) out[k] = v;
    return out;
  },
  merge(a, b) {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = Math.max(out[k] ?? 0, v);
    return out;
  },
};
export const feat = (save: Save, id: string): number => save.page<Feats>(FEATS)[id] ?? 0;
/** True if it beats what was there */
export function setFeat(save: Save, id: string, value: number): boolean {
  if (value <= feat(save, id)) return false;
  save.page<Feats>(FEATS)[id] = value;
  save.write();
  return true;
}
/** What is fitted or worn, by slot: `washboard/car` and so on */
export const PICKS = "picks";
export const pickRules: PageRules<Record<string, string>> = {
  parse: (raw) => (raw && typeof raw === "object" ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string")) : {}),
  merge: (a, b) => ({ ...b, ...a }),
};
/** The first is free and always there */
export function picked(save: Save, slot: string, items: { id: string }[]): string {
  const id = save.page<Record<string, string>>(PICKS)[slot];
  return items.some((i) => i.id === id) && (id === items[0].id || save.owns(`${slot}/${id}`)) ? id : items[0].id;
}
export function pick(save: Save, slot: string, id: string): void {
  save.page<Record<string, string>>(PICKS)[slot] = id;
  save.write();
}

/** The same for everyone all day, so a run can be compared, and new tomorrow */
export const today = (): number => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
