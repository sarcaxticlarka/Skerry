import { rng } from "../../engine/math.ts";
import type { LevelInfo } from "../types.ts";
import type { Kind } from "./craft.ts";
import { PLACES } from "./map.ts";

export type Spot = [number, number];
export type Step =
  /** Get somewhere: driving through is enough, nobody has to stop. `load` and `drop` are what changes hands */
  | { do: "go"; to: string; say: string; load?: string; drop?: true }
  | { do: "gates"; gates: Spot[]; say: string }
  | { do: "rings"; rings: [number, number, number][]; say: string }
  | { do: "land"; at: Spot; r: number; say: string }
  | { do: "herd"; from: Spot; pen: Spot; n: number; say: string }
  | { do: "jumps"; n: number; metres: number; say: string };

/** What has to be looked after on the way: it falls with knocks, or with how rough the ride is */
export type Care = "Cargo" | "Nerves" | "Bodywork" | "Hull";
export interface Errand {
  id: string;
  name: string;
  hint: string;
  /** Who asks, and what they say when it is done */
  from: string;
  done: string;
  kind: Kind | null;
  start: { x: number; z: number; yaw: number; foot?: boolean };
  care: Care;
  /** Seconds: too late, and good */
  limit: number;
  fast: number;
  /** Fixed for this job; otherwise the island's own clock and weather go on */
  hour?: number;
  rain?: number;
  steps: Step[];
  pay: number;
}

export const ERRANDS: Errand[] = [
  {
    id: "first-boat", name: "First boat", hint: "Walk to the red Hopper, get in, and take the mail round", from: "Ada at the post office", done: "All three? Before noon? You'll do.",
    kind: "hopper", start: { x: 288, z: 128, yaw: 0.6, foot: true }, care: "Bodywork", limit: 150, fast: 36, hour: 8.5, rain: 0, pay: 60,
    steps: [{ do: "go", to: "post", say: "Get in the Hopper and collect the mail", load: "Mail" }, { do: "go", to: "church", say: "Letters for the church" }, { do: "go", to: "pub", say: "And one for The Slack Tide", drop: true }],
  },
  {
    id: "on-ice", name: "On ice", hint: "The fish keeps, the boxes don't. Knocks cost you", from: "Tor at the fish market", done: "Still cold. Hotel's already asking who you are.",
    kind: "mule", start: { x: 296, z: 160, yaw: -1.57 }, care: "Cargo", limit: 100, fast: 41, hour: 7, rain: 0, pay: 80,
    steps: [{ do: "go", to: "fish", say: "Load up at the fish market", load: "Four boxes" }, { do: "go", to: "hotel", say: "Two boxes for the Hotel Halyard" }, { do: "go", to: "camp", say: "The last two to the beach huts", drop: true }],
  },
  {
    id: "late-again", name: "Late again", hint: "A nervous passenger. Brake early and turn gently", from: "The minister", done: "I kept my eyes open for some of that.",
    kind: "hopper", start: { x: 74, z: 50, yaw: 2.06 }, care: "Nerves", limit: 95, fast: 41, hour: 10.5, pay: 90,
    steps: [{ do: "go", to: "school", say: "Pick up the minister at the school", load: "The minister" }, { do: "go", to: "farm", say: "A christening at Gull Farm, ten minutes ago", drop: true }],
  },
  {
    id: "coast-road", name: "Coast road", hint: "Once round the island in the Swift, through every gate", from: "Ines at the airstrip", done: "I heard you from here. The whole way.",
    kind: "swift", start: { x: 215, z: 140, yaw: -1.05 }, care: "Bodywork", limit: 120, fast: 78, hour: 15, rain: 0, pay: 110,
    steps: [{ do: "gates", say: "Follow the gates round the coast", gates: [[130, 190], [30, 215], [-80, 205], [-180, 185], [-280, 130], [-335, 40], [-325, -70], [-260, -180], [-150, -240], [-20, -250], [110, -245], [220, -205], [285, -120], [282, -10], [238, 70]] }],
  },
  {
    id: "buoys", name: "Between the buoys", hint: "Take the launch out. It turns late, so turn early", from: "The harbour master", done: "You brought it back the same shape. Good.",
    kind: "boat", start: { x: 322, z: 172, yaw: 0 }, care: "Hull", limit: 115, fast: 62, hour: 13, rain: 0, pay: 110,
    steps: [{ do: "gates", say: "Through the buoys, out and back", gates: [[352, 236], [310, 290], [232, 306], [150, 322], [60, 338], [-10, 366], [70, 384], [180, 366], [290, 338], [372, 270], [400, 190], [350, 150]] }],
  },
  {
    id: "stray", name: "Strays", hint: "Sheep run from you. Get behind them", from: "Mo at Gull Farm", done: "That's all of them. The dog is embarrassed.",
    kind: null, start: { x: -106, z: 100, yaw: 2.6, foot: true }, care: "Nerves", limit: 150, fast: 45, hour: 17.5, rain: 0, pay: 100,
    steps: [{ do: "herd", from: [-60, 134], pen: [-116, 112], n: 6, say: "Drive the sheep into the pen" }],
  },
  {
    id: "daylight", name: "Daylight under it", hint: "Three jumps of fifteen metres or more, anywhere with a ramp", from: "Ines at the airstrip", done: "The insurance people don't need to hear about this.",
    kind: "swift", start: { x: 50, z: -133, yaw: 1.571 }, care: "Bodywork", limit: 90, fast: 34, hour: 19.2, rain: 0, pay: 120,
    steps: [{ do: "jumps", n: 3, metres: 15, say: "Find a ramp and leave the ground" }],
  },
  {
    id: "air-mail", name: "Air mail", hint: "Off the summit and through the rings. Dive to go faster, pull up to climb", from: "Ada at the post office", done: "It arrived before the van. Twice.",
    kind: "glider", start: { x: -238, z: -106, yaw: -0.6 }, care: "Bodywork", limit: 70, fast: 30, hour: 12, rain: 0, pay: 120,
    steps: [{ do: "rings", say: "Fly through the rings", rings: [[-268, 66, -58], [-290, 54, 24], [-272, 44, 96], [-222, 34, 162]] }, { do: "land", at: [-150, 256], r: 32, say: "Put it down on Long Sand" }],
  },
  {
    id: "seed-eggs", name: "Two hundred eggs", hint: "Down the hill road from the summit, on gravel, with eggs", from: "Mo at Gull Farm", done: "A hundred and … I'll stop counting.",
    kind: "mule", start: { x: -160, z: -62, yaw: -2.0 }, care: "Cargo", limit: 170, fast: 80, hour: 6.4, rain: 0.6, pay: 140,
    steps: [{ do: "go", to: "light", say: "The keeper's hens have been busy. Collect the eggs", load: "200 eggs" }, { do: "go", to: "quarry", say: "Gently now. Half for the quarry" }, { do: "go", to: "pub", say: "The rest to The Slack Tide", drop: true }],
  },
  {
    id: "storm-light", name: "Storm light", hint: "Night, rain, and the great light is out. Get oil to the summit", from: "The keeper", done: "There. They can see us again.",
    kind: "hopper", start: { x: 290, z: 150, yaw: -1.57 }, care: "Cargo", limit: 190, fast: 93, hour: 23.2, rain: 1, pay: 200,
    steps: [{ do: "go", to: "dock", say: "Fetch the oil from the crane dock", load: "Lamp oil" }, { do: "go", to: "light", say: "Up the hill road, to the summit light", drop: true }],
  },
  {
    id: "last-orders", name: "Last orders", hint: "Three regulars, three beds. They have all had the fish. Drive gently", from: "The landlord", done: "Nobody was sick? Free lemonade for life.",
    kind: "hopper", start: { x: 34, z: 92, yaw: 0.2 }, care: "Nerves", limit: 190, fast: 90, hour: 22.6, pay: 160,
    steps: [{ do: "go", to: "pub", say: "Collect the regulars from The Slack Tide", load: "Three regulars" }, { do: "go", to: "hotel", say: "The first one is staying at the hotel" }, { do: "go", to: "farm", say: "Mo's brother, to Gull Farm" }, { do: "go", to: "school", say: "And the teacher, to the school", drop: true }],
  },
  {
    id: "crab-pots", name: "Crab pots", hint: "Out past the point in the launch. Line up the next pot before you reach this one", from: "Tor at the fish market", done: "Forty crabs and no dents. I'll be honest, I'd bet on dents.",
    kind: "boat", start: { x: 322, z: 172, yaw: 0 }, care: "Hull", limit: 140, fast: 76, hour: 5.8, rain: 0.3, pay: 170,
    steps: [{ do: "gates", say: "Lift every pot, then home", gates: [[352, 226], [392, 262], [360, 310], [300, 296], [252, 330], [292, 368], [222, 392], [150, 356], [92, 392], [40, 350], [120, 322], [204, 346], [300, 330], [380, 296], [402, 222], [352, 150]] }],
  },
  {
    id: "second-post", name: "Second post", hint: "Off the summit the other way. Keep your height, the airstrip is further than it looks", from: "Ada at the post office", done: "Two deliveries by air. I'm ordering you a hat.",
    kind: "glider", start: { x: -170, z: -151, yaw: 1.85 }, care: "Bodywork", limit: 70, fast: 27, hour: 16.5, rain: 0, pay: 170,
    steps: [{ do: "rings", say: "Fly through the rings", rings: [[-128, 66, -178], [-60, 54, -226], [8, 42, -216], [54, 31, -174]] }, { do: "land", at: [104, -130], r: 38, say: "Put it down on the old airstrip" }],
  },
  {
    id: "grand-round", name: "The grand round", hint: "Every letter box on the island, in one go, against the ferry's clock", from: "Ada at the post office", done: "That's the whole island. Sit down. No, really, sit down.",
    kind: "hopper", start: { x: 112, z: 46, yaw: 1.19 }, care: "Bodywork", limit: 330, fast: 185, hour: 14, rain: 0, pay: 260,
    steps: [{ do: "go", to: "post", say: "Collect the lot from the post office", load: "All the post" }, { do: "go", to: "tower", say: "Across to the old tower" }, { do: "go", to: "north", say: "North Stores" }, { do: "go", to: "cove", say: "Kelp Cove" }, { do: "go", to: "point", say: "West Point" }, { do: "go", to: "farm", say: "Gull Farm" }, { do: "go", to: "hotel", say: "And the hotel, before the ferry goes", drop: true }],
  },
];
export const ERRAND_INFO: LevelInfo[] = ERRANDS.map(({ id, name, hint }) => ({ id, name, hint }));

const FOLK = ["Ada", "Tor", "Mo", "Ines", "the keeper", "the minister", "a ferry passenger", "Old Peder", "the hotel"];
const THINGS = ["Spare rope", "A cake", "Window glass", "Hens, two", "A mended net", "Paint", "Somebody's piano stool", "Bread", "Lamp wicks", "A very small boat"];

/** A place as it is said: "the fish market", but "Gull Farm" */
const said = (id: string): string => {
  const { name } = PLACES[id];
  return ["farm", "beach", "point", "cove", "north"].includes(id) ? name : id === "hotel" ? `the ${name}` : `the ${name.replace(/^The /, "").replace(/^[A-Z]/, (c) => (id === "pub" ? c : c.toLowerCase()))}`;
};

/**
 * Work that never runs out. Each job finished in a row pays more and leaves less time, so the island gets harder
 * exactly as fast as you do.
 */
export function oddJob(seed: number, streak: number, x: number, z: number): Errand {
  const r = rng(seed * 7919 + 13), pick = <T>(a: T[]): T => a[Math.floor(r() * a.length)];
  const spots = Object.values(PLACES).filter((p) => p.id !== "ferry" && p.id !== "dock"), far = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
  const near = spots.slice().sort((a, b) => far(a, { x, z }) - far(b, { x, z })), first = near[Math.floor(r() * 3)], ride = r() < 0.42, who = pick(ride ? FOLK.filter((f) => f !== "the hotel") : FOLK);
  const stops = [pick(spots.filter((p) => far(p, first) > 130))];
  if (r() < 0.25 + streak * 0.04) stops.push(pick(spots.filter((p) => p !== first && far(p, stops[0]) > 110)));
  let metres = far({ x, z }, first), at = first;
  for (const s of stops) {
    metres += far(at, s);
    at = s;
  }
  const tight = Math.max(0.72, 1.25 - streak * 0.045), time = (metres * 1.55) / 17 + 12 + stops.length * 5, thing = pick(THINGS), Who = who[0].toUpperCase() + who.slice(1);
  return {
    id: `odd-${seed}`, name: ride ? `A lift for ${who}` : thing, hint: "", from: Who, done: pick(["Quicker than the van.", "You're a wonder.", "Same again tomorrow?", "I'd have been all day."]),
    kind: null, start: { x, z, yaw: 0 }, care: ride ? "Nerves" : "Cargo", limit: Math.round(time * tight * 1.35), fast: Math.round(time * tight * 0.82), pay: Math.round(18 + metres * 0.045 + streak * 6),
    steps: [{ do: "go", to: first.id, say: ride ? `Pick up ${who} at ${said(first.id)}` : `Collect: ${thing.toLowerCase()}, from ${said(first.id)}`, load: ride ? Who : thing }, ...stops.map((p, i): Step => ({ do: "go", to: p.id, say: ride ? `Take them to ${said(p.id)}` : `Deliver to ${said(p.id)}`, drop: i === stops.length - 1 || undefined }))],
  };
}

/** Glass floats washed up round the island, some easy to see and some not */
export const FLOATS: Spot[] = [[308, 104], [312, 200], [262, 176], [203, 116], [128, 74], [92, 62], [52, 90], [70, 14], [20, 60], [-30, 70], [-70, 20], [-148, 66], [-128, -30], [-84, -46], [-170, -40], [-212, -160], [-236, -130], [-180, -168], [-46, -98], [22, -148], [84, -108], [150, -144], [250, -150], [300, -60], [262, 10], [118, -278], [-90, -272], [-296, -150], [-356, 20], [-306, 110], [-216, 246], [-186, 268], [-100, 272], [-8, 244], [92, 232], [176, 206]];
