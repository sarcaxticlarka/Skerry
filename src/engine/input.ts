import { clamp01 } from "./math.ts";
import { stick } from "./steer.ts";

/** Every game reads the same actions; what they do is up to the game. The last three are for driving only. */
export const ACTIONS = ["left", "right", "up", "down", "act", "reset", "pause", "gearUp", "gearDown", "wing", "camera", "pit"] as const;
export type Action = (typeof ACTIONS)[number];
export type Bindings = Record<Action, string[]>;
export type Device = "keyboard" | "gamepad" | "touch";

export const DEFAULT_BINDINGS: Bindings = {
  left: ["ArrowLeft", "KeyA"],
  right: ["ArrowRight", "KeyD"],
  up: ["ArrowUp", "KeyW"],
  down: ["ArrowDown", "KeyS"],
  act: ["Space", "KeyK"],
  reset: ["KeyR", "Backspace"],
  pause: ["Escape", "KeyP"],
  gearUp: ["KeyE", "ShiftRight"],
  gearDown: ["KeyQ", "ShiftLeft"],
  wing: ["KeyF"],
  camera: ["KeyC"],
  pit: ["KeyX"],
};

/** What a simulation step reads. Headless tests implement it with a plain object. */
export interface Controls {
  /** 0..1, analogue on a gamepad */
  value(a: Action): number;
  /** True once per press; reading it uses it up, so no press is lost between frames or counted twice */
  take(a: Action): boolean;
}

function readPad(pad: Gamepad, driving: boolean): [Action, number][] {
  const b = (i: number) => pad.buttons[i]?.value ?? 0;
  const dead = (v: number) => clamp01((Math.abs(v) - 0.14) / 0.82) * Math.sign(v);
  const lean = dead(pad.axes[0] ?? 0), x = driving ? stick(lean) : lean, y = dead(pad.axes[1] ?? 0);
  return ([
    ["left", Math.max(b(14), -x)],
    ["right", Math.max(b(15), x)],
    ["up", Math.max(b(12), b(7), driving ? 0 : -y)],
    ["down", Math.max(b(13), b(6), driving ? 0 : y)],
    ["act", b(0)],
    ["reset", b(3)],
    ["gearUp", b(5)],
    ["gearDown", b(4)],
    ["wing", b(2)],
    ["camera", b(1)],
    ["pit", b(8)],
  ] as [Action, number][]).map(([a, v]) => [a, Math.max(0, v)]);
}

/** Frames an unused press is kept */
const STALE = 4;

export class Input implements Controls {
  device: Device = "keyboard";
  bindings: Bindings = DEFAULT_BINDINGS;
  /** While two people share the keyboard, the keys the second one has */
  lent: string[] = [];
  /** In a car the stick only steers: the triggers are the pedals */
  driving = false;
  /** Off while menus are up, so the games don't swallow the menu's keys */
  active = false;
  onPause: () => void = () => {};
  onDevice: (d: Device) => void = () => {};

  private readonly keys = new Set<string>();
  private readonly touch = new Map<Action, number>();
  private readonly pad = new Map<Action, number>();
  /** Presses nobody has used yet, and how many frames ago each was made */
  private readonly edges = new Map<Action, number>();
  private padPause = false;

  constructor() {
    addEventListener("keydown", this.keyDown);
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.release());
  }

  private keyDown = (e: KeyboardEvent): void => {
    if (!this.active || e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.lent.includes(e.code)) return e.preventDefault();
    const action = ACTIONS.find((a) => this.bindings[a].includes(e.code));
    if (!action) return;
    e.preventDefault();
    if (e.repeat) return;
    this.setDevice("keyboard");
    this.keys.add(e.code);
    if (action === "pause") this.onPause();
    else this.edges.set(action, 0);
  };

  private setDevice(d: Device): void {
    if (this.device === d) return;
    this.device = d;
    this.onDevice(d);
  }

  /** Touch buttons and sliders write here */
  setTouch(a: Action, v: number): void {
    const was = this.touch.get(a) ?? 0;
    this.setDevice("touch");
    if (v > 0.3 && was <= 0.3) this.edges.set(a, 0);
    this.touch.set(a, v);
  }

  /** Once per frame: browsers only expose gamepads by polling */
  poll(): void {
    // A press that meant nothing when it was made is forgotten, not saved up for whatever comes next
    for (const [a, age] of this.edges) if (age >= STALE) this.edges.delete(a);
      else this.edges.set(a, age + 1);
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === "standard");
    if (!pad) {
      if (this.pad.size) this.pad.clear();
      return;
    }
    for (const [a, v] of readPad(pad, this.driving)) {
      if (v > 0.5 && (this.pad.get(a) ?? 0) <= 0.5) {
        this.setDevice("gamepad");
        this.edges.set(a, 0);
      }
      this.pad.set(a, v);
    }
    const start = (pad.buttons[9]?.value ?? 0) > 0.5;
    if (start && !this.padPause && this.active) this.onPause();
    this.padPause = start;
  }

  value(a: Action): number {
    for (const code of this.bindings[a]) if (this.keys.has(code)) return 1;
    return Math.max(this.touch.get(a) ?? 0, this.pad.get(a) ?? 0);
  }

  take(a: Action): boolean {
    return this.edges.delete(a);
  }

  release(): void {
    this.keys.clear();
    this.touch.clear();
    this.edges.clear();
  }
}

/** The second person at one computer: their own keys, or their own gamepad if two are connected */
export class SecondInput implements Controls {
  static readonly keys: Partial<Bindings> = {
    left: ["ArrowLeft"], right: ["ArrowRight"], up: ["ArrowUp"], down: ["ArrowDown"], act: ["ShiftRight", "Slash"], reset: ["Backspace"], gearUp: ["Period"], gearDown: ["Comma"], wing: ["Enter"], camera: ["KeyL"], pit: ["Quote"],
  };
  private readonly held = new Set<string>();
  private readonly edges = new Set<Action>();
  private readonly pad = new Map<Action, number>();

  constructor() {
    addEventListener("keydown", this.down);
    addEventListener("keyup", this.up);
    addEventListener("blur", this.clear);
  }
  private down = (e: KeyboardEvent): void => {
    const a = (Object.keys(SecondInput.keys) as Action[]).find((k) => SecondInput.keys[k]!.includes(e.code));
    if (!a || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!e.repeat) this.edges.add(a);
    this.held.add(e.code);
  };
  private up = (e: KeyboardEvent): void => void this.held.delete(e.code);
  private clear = (): void => {
    this.held.clear();
    this.edges.clear();
  };
  private poll(): void {
    const pad = navigator.getGamepads?.().filter((p) => p?.connected && p.mapping === "standard")[1];
    if (!pad) return void this.pad.clear();
    for (const [a, v] of readPad(pad, true)) {
      if (v > 0.5 && (this.pad.get(a) ?? 0) <= 0.5) this.edges.add(a);
      this.pad.set(a, v);
    }
  }
  value(a: Action): number {
    // Read once a frame, just before the first thing asked for
    if (a === "left") this.poll();
    return SecondInput.keys[a]?.some((k) => this.held.has(k)) ? 1 : (this.pad.get(a) ?? 0);
  }
  take(a: Action): boolean {
    return this.edges.delete(a);
  }
  dispose(): void {
    removeEventListener("keydown", this.down);
    removeEventListener("keyup", this.up);
    removeEventListener("blur", this.clear);
  }
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Space: "Space", Escape: "Esc", Backspace: "Backspace",
};
export const keyName = (code: string): string =>
  KEY_NAMES[code] ?? code.replace(/^Key|^Digit/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
