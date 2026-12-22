/** What the cars, tyres, roads and aids are. Plain data, so the menus can use it without loading the physics */
export type ClassId = "skiff" | "cutter" | "clipper";
export interface CarClass {
  id: ClassId;
  name: string;
  about: string;
  mass: number;
  /** W */
  power: number;
  /** Extra from the battery, W; 0 for none */
  hybrid: number;
  /** Newtons per (m/s)² */
  down: number;
  drag: number;
  grip: number;
  /** Speed at the limiter in top gear, m/s */
  top: number;
  gears: number;
  /** Has a wing that opens */
  flap: boolean;
}
export const CLASSES: Record<ClassId, CarClass> = {
  skiff: { id: "skiff", name: "Skiff", about: "Light and honest. Little downforce, so it slides early and gently.", mass: 620, power: 235e3, hybrid: 0, down: 1.15, drag: 0.62, grip: 1.42, top: 75, gears: 6, flap: false },
  cutter: { id: "cutter", name: "Cutter", about: "Twice the power, a battery and a wing that opens on the straights.", mass: 700, power: 420e3, hybrid: 60e3, down: 2.15, drag: 0.8, grip: 1.55, top: 86, gears: 7, flap: true },
  clipper: { id: "clipper", name: "Clipper", about: "The fastest thing on the island. Glued down at speed, wild when it isn't.", mass: 780, power: 640e3, hybrid: 120e3, down: 3.1, drag: 0.98, grip: 1.66, top: 97, gears: 8, flap: true },
};

export type TyreId = "soft" | "medium" | "hard" | "wet";
export const TYRES: Record<TyreId, { name: string; grip: number; wear: number; color: number; about: string }> = {
  soft: { name: "Soft", grip: 1.028, wear: 1.75, color: 0xd8402f, about: "Quickest, and first to go" },
  medium: { name: "Medium", grip: 1, wear: 1, color: 0xf2b92c, about: "A bit of both" },
  hard: { name: "Hard", grip: 0.976, wear: 0.6, color: 0xf2f1ea, about: "Slower, lasts longest" },
  wet: { name: "Wet", grip: 0.86, wear: 1.3, color: 0x3a7bd0, about: "Grooved. Only for rain" },
};

export type RoadId = "asphalt" | "concrete" | "brick" | "ice";
export const ROADS: Record<RoadId, { name: string; about: string; grip: number; bump: number; joint: number }> = {
  asphalt: { name: "Asphalt", about: "Smooth and grippy", grip: 1, bump: 0.0008, joint: 0 },
  concrete: { name: "Old concrete", about: "Slabs that shake the car", grip: 0.96, bump: 0.0018, joint: 0.007 },
  brick: { name: "Harbour brick", about: "Uneven. Loads come and go", grip: 0.9, bump: 0.0042, joint: 0 },
  ice: { name: "Packed ice", about: "Studded tyres, half the grip", grip: 0.52, bump: 0.0024, joint: 0 },
};

/** What the car does for the driver, 0 to 1 or on and off */
export interface Aids {
  steer: number;
  traction: number;
  abs: number;
  gears: boolean;
  flap: boolean;
}
export const ALL_AIDS: Aids = { steer: 1, traction: 1, abs: 1, gears: true, flap: true };

/** Shares of the class's own figures, from parts and set-up */
export interface Tune {
  power: number;
  down: number;
  drag: number;
  grip: number;
  battery: number;
}
export const STOCK: Tune = { power: 1, down: 1, drag: 1, grip: 1, battery: 1 };

export interface Conditions {
  road: RoadId;
  /** 0 dry .. 1 soaked */
  wet: number;
  /** °C */
  air: number;
  /** How strongly heat and wear count, 0 off .. 1 full. Wear is per lap-kilometre, so short races can use more. */
  heat: number;
  wear: number;
  damage: number;
}

export interface CarInput {
  throttle: number;
  brake: number;
  /** -1 right .. 1 left */
  steer: number;
  /** A road-wheel angle instead of `steer`, for drivers that work it out themselves */
  angle: number | null;
  boost: boolean;
  up: boolean;
  down: boolean;
  flap: boolean;
}
export const newInput = (): CarInput => ({ throttle: 0, brake: 0, steer: 0, angle: null, boost: false, up: false, down: false, flap: false });
