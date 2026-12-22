import { browserStore, type Store } from "../engine/save.ts";
import { cleanName } from "./names.ts";

export { cleanName };

/**
 * The seams where online features plug in. Games only ever talk to these interfaces. Today they are kept on this device;
 * to add accounts or a world-wide leaderboard, write another class with the same methods and swap it in `services`
 * below. No game code changes. Every method is async already, so a network version doesn't change its callers.
 */
export interface Player {
  /** Stable and random. It says nothing about who someone is */
  id: string;
  name: string;
}
export interface Identity {
  current(): Player;
  rename(name: string): void;
  /** False while there is nobody to sign in with: menus show no account button until this is true */
  readonly accounts: boolean;
}
export interface Score {
  player: Player;
  /** Lower is better for times, higher for everything else: the board's name says which, see `order` */
  value: number;
  at: number;
  /** Anything a server would need to check the claim, such as the ghost or the setup's seed */
  proof?: string;
}
export interface Leaderboards {
  submit(board: string, value: number, proof?: string): Promise<{ rank: number }>;
  top(board: string, count: number): Promise<Score[]>;
}

const ID = "skerry.player", BOARD = "skerry.board.";

export class LocalIdentity implements Identity {
  readonly accounts = false;
  private readonly store: Store | null;
  private me: Player;

  constructor(store: Store | null) {
    this.store = store;
    let saved: Partial<Player> = {};
    try {
      saved = (JSON.parse(store?.getItem(ID) ?? "{}") as Partial<Player>) ?? {};
    } catch { /* Damaged: a new one is made below */ }
    this.me = { id: typeof saved.id === "string" && saved.id.length > 8 ? saved.id.slice(0, 40) : crypto.randomUUID(), name: cleanName(saved.name) || "You" };
    this.write();
  }
  current(): Player {
    return this.me;
  }
  rename(name: string): void {
    this.me = { ...this.me, name: cleanName(name) || "You" };
    this.write();
  }
  private write(): void {
    try {
      this.store?.setItem(ID, JSON.stringify(this.me));
    } catch { /* A full disk only means the name isn't remembered */ }
  }
}

/** Boards whose name starts with "time" count up from the smallest; the rest from the largest */
export const order = (board: string): 1 | -1 => (board.startsWith("time") ? 1 : -1);

/** The best ten on this device */
export class LocalLeaderboards implements Leaderboards {
  private readonly store: Store | null;
  private readonly who: Identity;
  constructor(store: Store | null, who: Identity) {
    this.store = store;
    this.who = who;
  }
  private read(board: string): Score[] {
    try {
      const raw = JSON.parse(this.store?.getItem(BOARD + board) ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.filter((s): s is Score => typeof s?.value === "number" && Number.isFinite(s.value) && typeof s.at === "number" && typeof s.player?.name === "string") : [];
    } catch {
      return [];
    }
  }
  async submit(board: string, value: number): Promise<{ rank: number }> {
    const mine: Score = { player: this.who.current(), value, at: Date.now() }, all = [...this.read(board), mine].sort((a, b) => (a.value - b.value) * order(board) || a.at - b.at).slice(0, 10);
    try {
      this.store?.setItem(BOARD + board, JSON.stringify(all));
    } catch { /* Full: the race still counted, it just isn't listed */ }
    return { rank: all.indexOf(mine) + 1 };
  }
  async top(board: string, count: number): Promise<Score[]> {
    return this.read(board).slice(0, count);
  }
}

const store = browserStore(), identity: Identity = new LocalIdentity(store);
export const services: { identity: Identity; leaderboards: Leaderboards } = { identity, leaderboards: new LocalLeaderboards(store, identity) };
