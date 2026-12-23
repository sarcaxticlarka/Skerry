import { ACTIONS, DEFAULT_BINDINGS, type Bindings } from "./input.ts";

/**
 * Everything Skerry remembers, kept in localStorage.
 *
 * Why not IndexedDB: the save is a few kilobytes and has to survive the tab being closed the instant a level is won.
 * localStorage writes are synchronous, so a write that returned has happened; an IndexedDB transaction may be cut off.
 *
 * Three things guard it: every field is validated on load, the previous good save is kept as a backup, and each write
 * first merges what is already stored, so two open tabs can't undo each other's progress. `epoch` counts deliberate
 * resets: a higher epoch wins outright, so an old tab can't resurrect progress that was erased on purpose.
 */
export interface LevelRecord {
  /** Bit per mark earned; bit 0 is "completed" */
  marks: number;
  /** Best time in seconds */
  best: number;
}
export interface GameProgress {
  /** Highest level index open, from 0 */
  unlocked: number;
  levels: Record<string, LevelRecord>;
}
export type Quality = "auto" | "low" | "medium" | "high";
/** Frames a second at most; 0 is whatever the screen does, -1 leaves it to the game */
export type FrameCap = -1 | 30 | 60 | 0;
export interface Settings {
  quality: Quality;
  rate: FrameCap;
  master: number;
  music: number;
  effects: number;
  muted: boolean;
  shake: boolean;
  steerHelp: boolean;
  bindings: Bindings;
}
export interface Resume {
  game: string;
  level: string;
  data: Record<string, unknown>;
}
/** Points. What has been earned and what has been spent only ever go up, so two tabs can be merged without losing either */
export interface Wallet {
  earned: number;
  spent: number;
  /** Everything bought or won, by id: "theme:dunes", "part:engine:2", "badge:clean" */
  owned: string[];
}
/** A game's own page in the save. The game says how to read it safely and how two copies are joined */
export interface PageRules<T = unknown> {
  parse(raw: unknown): T;
  merge(mine: T, stored: T): T;
}
export interface SaveData {
  v: 1;
  epoch: number;
  last: { game: string; level: number } | null;
  games: Record<string, GameProgress>;
  /** A checkpoint inside an unfinished level */
  resume: Resume | null;
  wallet: Wallet;
  pages: Record<string, unknown>;
  settings: Settings;
}

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const KEY = "skerry.save";
const BACKUP = "skerry.save.backup";
const GHOST = "skerry.ghost.";

export const defaultSettings = (): Settings => ({
  quality: "auto", rate: -1, master: 0.8, music: 0.5, effects: 0.9, muted: false, shake: true, steerHelp: true,
  bindings: structuredClone(DEFAULT_BINDINGS),
});
const blank = (): SaveData => ({ v: 1, epoch: 0, last: null, games: {}, resume: null, wallet: { earned: 0, spent: 0, owned: [] }, pages: {}, settings: defaultSettings() });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const int = (v: unknown, max: number): number => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, max) : 0);
const unit = (v: unknown, or: number): number => (typeof v === "number" && v >= 0 && v <= 1 ? v : or);
const bool = (v: unknown, or: boolean): boolean => (typeof v === "boolean" ? v : or);

/** Reads whatever is there and keeps only what makes sense. Null when it isn't a save at all. */
export function parseSave(text: string | null): SaveData | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.v !== 1) return null;
  const out = blank();
  out.epoch = int(raw.epoch, 1e9);
  if (isObj(raw.last) && typeof raw.last.game === "string") out.last = { game: raw.last.game, level: int(raw.last.level, 99) };
  if (isObj(raw.games)) {
    for (const [id, g] of Object.entries(raw.games)) {
      if (!isObj(g)) continue;
      const levels: Record<string, LevelRecord> = {};
      if (isObj(g.levels)) {
        for (const [lid, l] of Object.entries(g.levels)) {
          if (isObj(l) && typeof l.best === "number" && l.best > 0) levels[lid] = { marks: int(l.marks, 7), best: l.best };
        }
      }
      out.games[id] = { unlocked: int(g.unlocked, 99), levels };
    }
  }
  if (isObj(raw.resume) && typeof raw.resume.game === "string" && typeof raw.resume.level === "string" && isObj(raw.resume.data)) {
    out.resume = { game: raw.resume.game, level: raw.resume.level, data: raw.resume.data };
  }
  if (isObj(raw.wallet)) {
    const w = raw.wallet, ids = Array.isArray(w.owned) ? w.owned.filter((o): o is string => typeof o === "string" && o.length < 40) : [];
    out.wallet = { earned: int(w.earned, 1e9), spent: 0, owned: [...new Set(ids)].slice(0, 500) };
    out.wallet.spent = Math.min(int(w.spent, 1e9), out.wallet.earned);
  }
  if (isObj(raw.pages)) out.pages = raw.pages;
  if (isObj(raw.settings)) {
    const s = raw.settings, d = out.settings;
    if (["auto", "low", "medium", "high"].includes(s.quality as string)) d.quality = s.quality as Quality;
    if (s.rate === -1 || s.rate === 30 || s.rate === 60 || s.rate === 0) d.rate = s.rate;
    else if (s.fps === 30) d.rate = 30; // From before there was an Auto
    d.master = unit(s.master, d.master);
    d.music = unit(s.music, d.music);
    d.effects = unit(s.effects, d.effects);
    d.muted = bool(s.muted, d.muted);
    d.shake = bool(s.shake, d.shake);
    d.steerHelp = bool(s.steerHelp, d.steerHelp);
    if (isObj(s.bindings)) {
      for (const a of ACTIONS) {
        const b = s.bindings[a];
        if (Array.isArray(b) && b.length && b.every((c) => typeof c === "string")) d.bindings[a] = b as string[];
      }
    }
  }
  return out;
}

const mergeRecord = (a: LevelRecord | undefined, b: LevelRecord): LevelRecord =>
  a ? { marks: a.marks | b.marks, best: Math.min(a.best, b.best) } : b;

function mergeProgress(into: SaveData, other: SaveData): void {
  for (const [id, g] of Object.entries(other.games)) {
    const mine = (into.games[id] ??= { unlocked: 0, levels: {} });
    mine.unlocked = Math.max(mine.unlocked, g.unlocked);
    for (const [lid, l] of Object.entries(g.levels)) mine.levels[lid] = mergeRecord(mine.levels[lid], l);
  }
  const a = into.wallet, b = other.wallet;
  a.earned = Math.max(a.earned, b.earned);
  a.spent = Math.max(a.spent, b.spent);
  a.owned = [...new Set([...a.owned, ...b.owned])];
}

export class Save {
  data: SaveData;
  /** False in private modes that refuse storage: the game still plays, and the settings screen says so */
  persistent = true;
  private readonly store: Store | null;
  private readonly rules: Record<string, PageRules>;

  constructor(store: Store | null, rules: Record<string, PageRules> = {}) {
    this.store = store;
    this.rules = rules;
    this.data = this.read(KEY) ?? this.read(BACKUP) ?? blank();
    if (!store) this.persistent = false;
  }

  private read(key: string): SaveData | null {
    try {
      return parseSave(this.store?.getItem(key) ?? null);
    } catch {
      this.persistent = false;
      return null;
    }
  }

  write(): void {
    if (!this.store) return;
    try {
      const text = this.store.getItem(KEY);
      const stored = parseSave(text);
      if (stored) {
        if (stored.epoch > this.data.epoch) {
          this.data.epoch = stored.epoch;
          this.data.games = {};
          this.data.last = null;
          this.data.resume = null;
          this.data.wallet = stored.wallet;
          this.data.pages = stored.pages;
        }
        if (stored.epoch === this.data.epoch) {
          mergeProgress(this.data, stored);
          for (const [id, r] of Object.entries(this.rules)) this.data.pages[id] = r.merge(this.page(id), r.parse(stored.pages[id]));
        }
        this.store.setItem(BACKUP, text!);
      }
      this.store.setItem(KEY, JSON.stringify(this.data));
      this.persistent = true;
    } catch {
      this.persistent = false;
    }
  }

  /** A game's own page, read safely; change it and call write() */
  page<T>(id: string): T {
    const r = this.rules[id];
    if (!this.known.has(id)) {
      this.known.add(id);
      this.data.pages[id] = r?.parse(this.data.pages[id]) ?? {};
    }
    return this.data.pages[id] as T;
  }
  private readonly known = new Set<string>();

  get points(): number {
    return this.data.wallet.earned - this.data.wallet.spent;
  }
  owns(item: string): boolean {
    return this.data.wallet.owned.includes(item);
  }
  earn(points: number): void {
    this.write(); // Takes in what another tab has earned since, so the two add up
    this.data.wallet.earned += Math.max(0, Math.round(points));
    this.write();
  }
  /** Something won rather than bought. True the first time */
  give(item: string): boolean {
    if (this.owns(item)) return false;
    this.data.wallet.owned.push(item);
    this.write();
    return true;
  }
  /** For things that are used up. False, and nothing changes, if there isn't enough */
  spend(cost: number): boolean {
    this.write();
    if (cost > this.points || cost < 0) return false;
    this.data.wallet.spent += cost;
    this.write();
    return true;
  }
  /** False, and nothing changes, if it costs more than there is */
  buy(item: string, cost: number): boolean {
    this.write();
    if (this.owns(item) || cost > this.points || cost < 0) return false;
    this.data.wallet.spent += cost;
    this.data.wallet.owned.push(item);
    this.write();
    return true;
  }

  get hasProgress(): boolean {
    return this.data.last !== null;
  }

  game(id: string): GameProgress {
    return this.data.games[id] ?? { unlocked: 0, levels: {} };
  }

  record(game: string, level: string): LevelRecord | undefined {
    return this.game(game).levels[level];
  }

  /** Called on entering a level */
  visit(game: string, level: number): void {
    this.data.last = { game, level };
    this.write();
  }

  checkpoint(resume: Resume | null): void {
    this.data.resume = resume;
    this.write();
  }

  /** A level won: marks add up over attempts, the best time only ever improves, the next level opens */
  complete(game: string, level: string, index: number, count: number, marks: number, time: number): { newBest: boolean } {
    const g = (this.data.games[game] ??= { unlocked: 0, levels: {} });
    const before = g.levels[level];
    g.levels[level] = mergeRecord(before, { marks: marks | 1, best: time });
    g.unlocked = Math.max(g.unlocked, Math.min(index + 1, count - 1));
    this.data.last = { game, level: Math.min(index + 1, count - 1) };
    this.data.resume = null;
    this.write();
    return { newBest: !before || time < before.best };
  }

  /** Opens what comes after every level already won: a game that gained levels since would otherwise keep them shut */
  catchUp(games: { id: string; levels: { id: string }[] }[]): void {
    let more = false;
    for (const { id, levels } of games) {
      const g = this.data.games[id];
      if (!g) continue;
      const open = levels.reduce((n, l, i) => (g.levels[l.id]?.marks ? Math.max(n, Math.min(i + 1, levels.length - 1)) : n), g.unlocked);
      more ||= open > g.unlocked;
      g.unlocked = open;
    }
    if (more) this.write();
  }

  /** The only thing that erases progress. Settings stay. */
  reset(): void {
    const games = Object.keys(this.data.games);
    this.data = { ...blank(), epoch: this.data.epoch + 1, settings: this.data.settings };
    this.known.clear();
    if (!this.store) return;
    try {
      for (const g of new Set([...games, ...Object.keys(this.rules)])) this.eachGhost(g, (k) => this.store!.removeItem(k));
      this.store.setItem(KEY, JSON.stringify(this.data));
      this.store.removeItem(BACKUP);
    } catch {
      this.persistent = false;
    }
  }

  private eachGhost(game: string, fn: (key: string) => void): void {
    const ids = Object.keys((this.store as unknown as Record<string, string>) ?? {});
    for (const k of ids) if (k.startsWith(`${GHOST}${game}.`)) fn(k);
  }

  /** Ghosts live beside the save: big, replaceable, and never worth losing progress over */
  saveGhost(game: string, level: string, points: number[]): void {
    try {
      this.store?.setItem(`${GHOST}${game}.${level}`, points.join(","));
    } catch {
      /* Storage full: play on without a ghost */
    }
  }

  loadGhost(game: string, level: string): number[] | null {
    try {
      const text = this.store?.getItem(`${GHOST}${game}.${level}`);
      if (!text) return null;
      const out = text.split(",").map(Number);
      return out.every(Number.isFinite) ? out : null;
    } catch {
      return null;
    }
  }
}

export function browserStore(): Store | null {
  try {
    const s = window.localStorage;
    s.setItem("skerry.probe", "1");
    s.removeItem("skerry.probe");
    return s;
  } catch {
    return null;
  }
}
