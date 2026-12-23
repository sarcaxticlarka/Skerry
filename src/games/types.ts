import type * as THREE from "three";
import type { Audio, Score } from "../engine/audio.ts";
import type { Action, Input } from "../engine/input.ts";
import type { Save, Settings } from "../engine/save.ts";
import type { Stage } from "../engine/stage.ts";

export interface LevelInfo {
  id: string;
  name: string;
  /** One line on what is new here */
  hint: string;
}

/** What the menus know about a game before its code is loaded */
export interface GameInfo {
  id: string;
  name: string;
  genre: string;
  blurb: string;
  /** What each of the three marks is for; the first is always finishing */
  marks: [string, string, string];
  /** What the shared actions do here, in the order they are explained */
  controls: [Action[], string][];
  levels: LevelInfo[];
  /** The stick only steers and the triggers are the pedals */
  driving?: boolean;
  score: Score;
  /** Something to choose before you play, bought with points once and then yours */
  picks?: { slot: string; title: string; items: Choice[] };
  /** Ways to play besides the levels, offered above them */
  modes?: Mode[];
  load(): Promise<GameModule>;
  /** A game with more to it than a list of levels brings its own screen, and what is drawn behind it */
  hub?(): Promise<HubModule>;
}

export interface Choice {
  id: string;
  name: string;
  about: string;
  cost: number;
  /** A colour to show, for things that differ only in that */
  color?: number;
}

export interface Mode {
  /** Handed to the game as `ctx.custom` */
  id: string;
  name: string;
  hint: string;
  /** For modes that keep a best result: what it is counted in */
  unit?: string;
}

/** What to show while something other than a numbered level loads */
export interface Intro {
  kicker: string;
  title: string;
  hint: string;
  /** For something that can't be tried again at will: what walking away costs, and doing it */
  leave?: { warning: string; run(): void };
}
export interface HubContext {
  save: Save;
  stage: Stage;
  audio: Audio;
  input: Input;
  /** Which part of the screen to open on */
  tab?: string;
  start(custom: unknown, intro: Intro): void;
  level(index: number): void;
  leave(): void;
  /** Draws the shell's own parts again, such as the points */
  refresh(): void;
}
export interface HubModule {
  open(ctx: HubContext): Hub;
}
export interface Hub {
  el: HTMLElement;
  view: Pick<GameSession, "scene" | "camera" | "frame" | "dispose">;
  /** Closes connections and listeners */
  close(): void;
}

/** The card after anything that isn't a numbered level */
export interface Card {
  kicker: string;
  title: string;
  big?: string;
  note?: string;
  /** Left, middle, right; `me` marks a person's own row */
  table?: { cells: [string, string, string]; me?: boolean }[];
  lines?: [string, string][];
  pay?: [string, number][];
  /** Things won, shown as a short list */
  won?: string[];
  actions: CardAction[];
}
export interface CardAction {
  label: string;
  sub?: string;
  run(s: CardShell): void;
}
export interface CardShell {
  start(custom: unknown, intro: Intro): void;
  hub(tab?: string): void;
}

export interface GameModule {
  create(ctx: GameContext, level: number, resume: Record<string, unknown> | null): GameSession;
}

export interface Result {
  time: number;
  marks: number;
  /** Shown on the result card */
  lines: [string, string][];
  /** Points beyond those for the marks, itemised */
  pay?: [string, number][];
  won?: string[];
}

export interface GameContext {
  stage: Stage;
  input: Input;
  audio: Audio;
  settings: Settings;
  /** The game draws its own HUD in here */
  hud: HTMLElement;
  touch: boolean;
  save: Save;
  /** Set when the game was started from its own screen rather than from a level */
  custom: unknown;
  win(r: Result): void;
  lose(title: string, why: string, pay?: [string, number][]): void;
  /** Ends something that isn't a numbered level */
  done(card: Card): void;
  /** Straight on to something else in this game, with its own title card */
  go(custom: unknown, intro: Intro): void;
  /** Leaves for another game's own place on the island */
  visit(game: string): void;
  /** Saves a place to pick up from after closing the tab mid-level */
  checkpoint(data: Record<string, unknown>): void;
  /** Something worth counting happened: the day's tasks and the badges are made of these. See daily.ts */
  count(what: string, n?: number): void;
  loadGhost(): number[] | null;
  saveGhost(points: number[]): void;
}

export interface GameSession {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Advances by a real frame's time; the game runs its own fixed steps inside */
  frame(dt: number): void;
  /** For games that draw more than one view */
  draw?(r: THREE.WebGLRenderer): void;
  resize?(aspect: number): void;
  /** True while others are playing along: the menu opens, but the game can't stop */
  readonly live?: boolean;
  dispose(): void;
}
