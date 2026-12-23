import { DOCKS } from "./cargo/levels.ts";
import { TRAILS } from "./climb/levels.ts";
import { TOWERS } from "./lamp/levels.ts";
import { CAREER } from "./gp/setup.ts";
import { STAGES } from "./rally/levels.ts";
import { EVENTS } from "./redline/events.ts";
import { ERRAND_INFO } from "./roam/jobs.ts";
import type { Choice, GameInfo, LevelInfo } from "./types.ts";

export const RALLY_CARS: Choice[] = [
  { id: "hopper", name: "Hopper", about: "Four driven wheels, light and forgiving", cost: 0 },
  { id: "mule", name: "Mule", about: "A pick-up. Heavy, but rough ground doesn't trouble it", cost: 500 },
  { id: "swift", name: "Swift", about: "Rear drive and twice the power. Fast, if you can hold it", cost: 1200 },
];
export const COATS: Choice[] = [
  { id: "yellow", name: "Oilskin", about: "The one everybody has", cost: 0, color: 0xf2b92c },
  { id: "red", name: "Lifeboat", about: "You can be seen in it", cost: 150, color: 0xd8402f },
  { id: "blue", name: "Harbour", about: "Lent by Tor", cost: 150, color: 0x23579b },
  { id: "white", name: "Haar", about: "Lost in any fog", cost: 300, color: 0xeef0ea },
];

const info = (l: LevelInfo): LevelInfo => ({ id: l.id, name: l.name, hint: l.hint });

/**
 * Every game on the island. To add one: write a module with a `create` function (see types.ts), list it here, and give
 * it a place on the island in app/island.ts. Menus, saving, settings, pausing and results come with it.
 */
export const GAMES: GameInfo[] = [
  {
    id: "shoreleave", name: "Shore Leave", genre: "Open island", driving: true,
    blurb: "A whole island to walk, drive, sail and fly over, with people on it who need things done.",
    marks: ["Get the job done", "Keep it in good shape", "Beat the time"],
    controls: [[["left", "right"], "Steer, or walk"], [["up"], "Go, or dive"], [["down"], "Brake, or pull up"], [["act"], "Jump, or drift: tap while turning"], [["wing"], "Get in or out"], [["gearUp"], "Take a job"], [["gearDown"], "Radio"], [["camera"], "Change view"], [["reset"], "Back to the road"]],
    levels: ERRAND_INFO,
    modes: [{ id: "free", name: "Roam the island", hint: "No clock. Odd jobs, ramps, hidden floats, and the way in to every other game" }],
    score: { bpm: 88, root: 130.8, chords: [[0, 4, 11, 14], [-3, 4, 7, 12], [-10, -3, 5, 9], [-5, 2, 5, 11]], pattern: "x..x.x..x.x...x.", density: 0.7, decay: 0.7, lead: "triangle", pad: "sine" },
    load: async () => (await import("./roam/index.ts")).default,
  },
  {
    id: "redline", name: "Redline", genre: "Road racing", driving: true,
    blurb: "Fast road cars on real island roads, in sun, dusk, rain and the dark. Race, wind time back, build a better car.",
    marks: ["Reach the place asked for", "Win", "Win clean, with no rewinds"],
    controls: [[["left", "right"], "Steer"], [["up"], "Accelerate"], [["down"], "Brake, then reverse"], [["act"], "Handbrake: tap in a bend to drift"], [["reset"], "Hold: wind time back"], [["gearDown", "gearUp"], "Change gear, when that's up to you"], [["camera"], "Change view"], [["pit"], "Photo mode"]],
    levels: EVENTS.map(info),
    score: { bpm: 112, root: 123.5, chords: [[0, 7, 10, 14], [-4, 3, 8, 12], [-5, 2, 7, 10], [-2, 5, 9, 14]], pattern: "x.xxx.xxx.xx.xx.", density: 0.5, decay: 0.3, lead: "triangle", pad: "sine" },
    load: async () => (await import("./redline/index.ts")).default,
    hub: async () => (await import("./redline/hub.ts")).default,
  },
  {
    id: "headwind", name: "Headwind", genre: "Open-wheel racing", driving: true,
    blurb: "Open-wheel racing on circuits that never run out. The better you get, the less the car does for you.",
    marks: ["Reach the place asked for", "Win", "Win without a scratch"],
    controls: [[["left", "right"], "Steer"], [["up"], "Accelerate"], [["down"], "Brake"], [["act"], "Battery boost"], [["wing"], "Open the wing"], [["gearDown", "gearUp"], "Change gear"], [["pit"], "Pit stop: press again to choose tyres"], [["camera"], "Change view"], [["reset"], "Back to the road"]],
    levels: CAREER.map(info),
    score: { bpm: 104, root: 138.6, chords: [[0, 7, 10, 15], [-4, 3, 8, 12], [-2, 5, 10, 14], [-5, 2, 7, 12]], pattern: "x.xxx.x.x.xxx.xx", density: 0.55, decay: 0.32, lead: "triangle", pad: "triangle" },
    load: async () => (await import("./gp/index.ts")).default,
    hub: async () => (await import("./gp/hub.ts")).default,
  },
  {
    id: "freewheel", name: "Freewheel", genre: "Mountain cycling", driving: true,
    blurb: "A bicycle, a ridge one wheel wide, and a very long way down on both sides. Then you have to ride back up.",
    marks: ["Reach the end", "Never come off", "Beat the time"],
    controls: [[["left", "right"], "Steer"], [["up"], "Pedal"], [["gearUp", "gearDown"], "Hold to sprint, or Shift: it burns your legs"], [["down"], "Brake"], [["act"], "Hop, and again in the air for a trick"], [["camera"], "Change view"], [["reset"], "Back to the path"]],
    levels: TRAILS.map(info),
    modes: [{ id: "climb", name: "The Long Climb", hint: "A mountain with no top, and a broom wagon behind you. A new one every day", unit: "m" }],
    score: { bpm: 84, root: 155.6, chords: [[0, 4, 7, 14], [-5, 2, 7, 11], [-3, 4, 9, 12], [-7, 0, 5, 9]], pattern: "x.x.xx.x..x.x.x.", density: 0.62, decay: 0.6, lead: "triangle", pad: "sine" },
    load: async () => (await import("./climb/index.ts")).default,
  },
  {
    id: "washboard", name: "Washboard", genre: "Rally driving", driving: true,
    blurb: "Ten stages against the clock, on gravel, sand, ice and wet tarmac. Slide the corners, fill the nitro, and use it.",
    marks: ["Finish the stage", "Beat the quick time", "Beat the fast time"],
    controls: [[["left", "right"], "Steer"], [["up"], "Accelerate"], [["down"], "Brake, then reverse"], [["act"], "Tap while turning: drift. Steer to hold it"], [["gearUp", "gearDown"], "Nitro"], [["reset"], "Back to the road"]],
    levels: STAGES.map(info),
    picks: { slot: "washboard/car", title: "Car", items: RALLY_CARS },
    modes: [{ id: "drift", name: "Drift Trial", hint: "Nothing but corners, and only sliding counts. Each road asks for more points than the last", unit: "points" }, { id: "long", name: "The Long Road", hint: "Island after island until the clock runs out. A new road every day", unit: "m" }],
    score: { bpm: 92, root: 146.8, chords: [[0, 7, 10, 14], [-4, 3, 7, 10], [-7, 0, 5, 9], [-2, 5, 10, 14]], pattern: "x.xx.xx.x.x.xx.x", density: 0.6, decay: 0.5, lead: "triangle", pad: "triangle" },
    load: async () => (await import("./rally/index.ts")).default,
  },
  {
    id: "lamplighter", name: "Lamplighter", genre: "Platformer",
    blurb: "Climb the old towers at night and light every lamp to the top. Run, jump, and kick off the walls.",
    marks: ["Light the great lamp", "Find all five oil cans", "Beat the time"],
    controls: [[["left", "right"], "Run"], [["act"], "Jump, or kick off a wall"], [["act"], "Again in the air, and hold: float"], [["down"], "Drop through planks"], [["reset"], "Back to the last lamp"]],
    levels: TOWERS.map(info),
    picks: { slot: "lamplighter/coat", title: "Coat", items: COATS },
    modes: [{ id: "stair", name: "The Long Stair", hint: "One life, a rising sea and a tower with no top. A new one every day", unit: "m" }],
    score: { bpm: 68, root: 130.8, chords: [[0, 3, 7, 14], [-4, 0, 3, 10], [-5, 2, 7, 10], [-2, 3, 5, 12]], pattern: "x...x..x..x.x...", density: 0.7, decay: 1.6, lead: "sine", pad: "sine" },
    load: async () => (await import("./lamp/index.ts")).default,
  },
  {
    id: "deadweight", name: "Deadweight", genre: "Physics puzzle",
    blurb: "Load the ship by crane without tipping her over. The weight is real, and so is the swing.",
    marks: ["Load everything", "Lose nothing overboard", "Finish within 2° of level"],
    controls: [[["left", "right"], "Move the crane"], [["up", "down"], "Raise and lower"], [["act"], "Let go"]],
    levels: DOCKS.map(info),
    modes: [{ id: "shift", name: "The Night Shift", hint: "Ship after ship, each one harder and none of them waiting. Three losses for the whole night", unit: "t" }],
    score: { bpm: 80, root: 164.8, chords: [[0, 4, 7, 11], [-3, 0, 4, 9], [-7, 0, 4, 9], [-5, 2, 7, 11]], pattern: "x..x..x.x..x.x..", density: 0.65, decay: 0.8, lead: "triangle", pad: "sine" },
    load: async () => (await import("./cargo/index.ts")).default,
  },
];

export const gameById = (id: string): GameInfo | undefined => GAMES.find((g) => g.id === id);
