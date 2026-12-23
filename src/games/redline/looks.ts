import type { Hour, Land } from "./events.ts";

/** Light in real proportions: the sun is brighter than the sky, and the sky is brighter than anything it falls on */
export interface HourLook {
  /** Height of the sun or moon, degrees, and its direction from the start straight */
  up: number;
  round: number;
  sun: number;
  power: number;
  zenith: number;
  horizon: number;
  /** Radiance of the whole sky */
  sky: number;
  /** The glow around the sun, and what the haze takes from it */
  glow: number;
  haze: number;
  stars: number;
  clouds: number;
  exposure: number;
  /** Street lamps and head lamps lit */
  dark: number;
}
export const HOURS: Record<Hour, HourLook> = {
  dawn: { up: 9, round: 62, sun: 0xffb98a, power: 3.1, zenith: 0x3f6da8, horizon: 0xf2c3a4, sky: 0.72, glow: 0xffa368, haze: 0.0019, stars: 0, clouds: 0.42, exposure: 1.02, dark: 0 },
  noon: { up: 48, round: 38, sun: 0xfff1dc, power: 4.4, zenith: 0x1f5cb4, horizon: 0xa9c9e2, sky: 0.98, glow: 0xffefd4, haze: 0.0009, stars: 0, clouds: 0.4, exposure: 0.82, dark: 0 },
  gold: { up: 13, round: 20, sun: 0xffae62, power: 4.2, zenith: 0x37639f, horizon: 0xf6c388, sky: 0.8, glow: 0xffa045, haze: 0.0013, stars: 0, clouds: 0.38, exposure: 0.92, dark: 0 },
  dusk: { up: 5, round: -24, sun: 0xff7a48, power: 1.7, zenith: 0x1c2c5c, horizon: 0xe88a63, sky: 0.42, glow: 0xff6a35, haze: 0.0015, stars: 0.35, clouds: 0.5, exposure: 1.25, dark: 0.7 },
  night: { up: 38, round: 70, sun: 0x9fb9ea, power: 0.34, zenith: 0x070d22, horizon: 0x1d2d4c, sky: 0.2, glow: 0x5570a8, haze: 0.0019, stars: 1, clouds: 0.35, exposure: 1.55, dark: 1 },
  grey: { up: 42, round: 60, sun: 0xe9eef2, power: 1.5, zenith: 0x7b8c9b, horizon: 0xb9c3c9, sky: 0.78, glow: 0xdfe6ea, haze: 0.0017, stars: 0, clouds: 1, exposure: 0.98, dark: 0.25 },
};
export interface LandLook {
  grassA: number;
  grassB: number;
  /** Heather, flowers or dry stalks, in patches */
  bloom: number;
  rock: number;
  shore: number;
  /** How high the land climbs away from the road, m, and how much of it stays above the sea */
  rise: number;
  lift: number;
  /** Trees for each hundred metres of road, and the share of them that are pines */
  trees: number;
  pines: number;
  rail: "steel" | "wall";
  tuft: number;
}
export const LANDS: Record<Land, LandLook> = {
  coast: { grassA: 0x4f6d2b, grassB: 0x7a8038, bloom: 0xb99b2a, rock: 0x6e6a62, shore: 0xb7a888, rise: 75, lift: -13, trees: 9, pines: 0.2, rail: "wall", tuft: 0.36 },
  strand: { grassA: 0x7d8447, grassB: 0xa89f62, bloom: 0xd0c08a, rock: 0x8d8371, shore: 0xd9c79f, rise: 26, lift: -10, trees: 5, pines: 0.35, rail: "steel", tuft: 0.55 },
  moor: { grassA: 0x5d6331, grassB: 0x85703a, bloom: 0x7b4a72, rock: 0x65625e, shore: 0x9c9078, rise: 95, lift: 12, trees: 8, pines: 0.55, rail: "wall", tuft: 0.42 },
  pines: { grassA: 0x3f5a26, grassB: 0x5c6a2e, bloom: 0x74602f, rock: 0x6b6963, shore: 0x8f866f, rise: 150, lift: 32, trees: 60, pines: 0.86, rail: "steel", tuft: 0.4 },
};
