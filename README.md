# Skerry

Seven games on one small, wet, windy island. Runs in a browser, needs no account, saves on your device.

| Game | What it is | Content |
| --- | --- | --- |
| **Shore Leave** | The whole island, open: walk, drive three cars, take a boat out or glide off the summit, and do jobs for the people who live there | 14 errands, endless odd jobs, hidden floats, jumps |
| **Redline** | Road racing in fast cars, on island roads in sun, dusk, fog, rain and the dark. Six cars to buy, upgrade and paint, four levels of help, a rewind, a photo mode | 12 races, and the Gauntlet: one rival after another, on new roads every day |
| **Headwind** | Open-wheel racing: career, endless season, a daily lap, free races, pit stops, two on one keyboard, up to eight online | 15 career events, then no end |
| **Freewheel** | Mountain cycling, seen over the handlebars: down a ridge one wheel wide with air on both sides, under a town that hangs upside down, then up the zigzags on your own legs. Backflips, spins and more off the jumps | 15 levels, and the Long Climb: a new mountain with no top every day |
| **Washboard** | Rally driving against the clock on gravel, sand, snow and wet tarmac. Drifts you can steer, nitro to earn and burn, three cars | 10 levels, the Drift Trial, and the Long Road: new roads every day |
| **Lamplighter** | A platformer: climb old towers and light their lamps. An umbrella to float on | 9 levels, and the Long Stair: a new endless tower every day |
| **Deadweight** | A crane puzzle: load a boat without tipping it over. Gentle landings pay | 12 levels, and the Night Shift: ships until you've lost three pieces |

## Run it

Needs Node 22.18 or newer.

```bash
npm install
```

```bash
npm run dev
```

`npm test` plays every level and career event with bots, and opens real rooms (about 10 seconds). `npm run lint` checks the types.

### Put it online

There are two ways, from the same build:

- **As plain files.** `npm run build` writes `dist/`. Put it on any web host. Everything works except online rooms.
- **With online rooms.** Run the small server instead. It serves the game and the rooms from one port:

```bash
npm run build
```

```bash
npm run host
```

It listens on port 8080, or whatever `PORT` says, and prints the addresses others on your network can use. On the internet, put it behind something that provides HTTPS and passes WebSockets on, and keep the `Host` header as it was: rooms only accept pages from their own address. `/health` answers when it's up. Set `TRUST_PROXY=1` there too, so callers are told apart (Render needs nothing set). Rooms live in memory, so run one copy, and expect open rooms to close when it restarts.

## Controls

|  | Shore Leave | Redline | Headwind | Freewheel | Washboard | Lamplighter | Deadweight |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Left / right (A, D) | Turn | Steer | Steer | Steer | Steer | Walk | Move the crane |
| Up / down (W, S) | Go / brake or back | Accelerate / brake | Accelerate / brake | Pedal / brake | Accelerate / brake | – / drop through planks | Raise / lower |
| Space (K) | Jump, or drift | Handbrake: tap in a bend to drift | Battery boost | Hop. Again in the air: a trick | Drift | Jump. Hold in the air to float | Let go |
| Q / E | E: take or give up a job, use a door | Gear down / up, if you change your own | Gear down / up | Sprint (or Shift) | Nitro (or Shift) |  |  |
| F | Get in or out |  | Open the wing |  |  |  |  |
| X |  | Photo mode | Call a pit stop, and choose tyres |  |  |  |  |
| C |  | Change camera | Change camera | Over the bars, or from behind |  |  |  |
| R | Back to the road | Hold: wind time back | Back to the road | Back to the path | Back to the road | Back to the last lamp |  |
| Esc (P) | Pause | Pause | Pause | Pause | Pause | Pause | Pause |

Keys can be changed in Settings. Gamepads and touch screens work too. Settings also has the picture quality and a frame limit: 30 a second keeps a laptop coolest.

In the cars, hold brake to stop. Keep holding, or press it again, to go backwards. **Driving help** in Settings stops the brakes locking and steadies the wheel; turn it off for the bare car.

**Drifting** (Washboard, and the cars in Shore Leave): tap Space while turning, then keep turning to hold the slide. Steer further in to tighten it, steer out with Space held to open it up, and let go to straighten. In Washboard slides, jumps and close shaves fill the nitro. Drifting needs the driving help on; without it Space is a plain handbrake.

**Tricks** (Freewheel): hop off the lip of a jump, then press Space again in the air. With the brake held it is a backflip, with left or right a full spin, and on its own a Superman, for as long as you hold it. Landing one rests your legs. Two in one jump are worth more than two.

**The logbook**, on the first screen, has three tasks a day, 18 badges, your rank and your best runs.

## How it's put together

```
src/engine/   loop, input, save, audio, renderer, sky, sea, particles, model kit
src/games/    one folder per game, plus registry.ts, which lists them
src/app/      the island menu, settings, touch buttons and the shell that runs a game
src/services/ who the player is and where scores go: on this device for now, behind two small interfaces
server/       optional: serves the build and passes messages between people in a room
tests/        bots that play the games, plus save and room tests
```

- **Every game has its own physics.** Its `sim.ts` knows nothing about graphics or the browser, so tests can run it far faster than real time. Its `index.ts` draws the result.
- **Physics runs in fixed steps** (240 a second for the cars, 120 for the others), and drawing blends the last two. The game plays the same at 30 or 144 frames a second.
- **Games load when you open them.** The menu never downloads a game's code.
- **The picture stops redrawing while a pause or result card is up.**
- **All sound is synthesised** and all models are built in code, so there are no audio, texture or model files.

### Headwind, file by file

| File in `src/games/gp/` | What it does |
| --- | --- |
| `track.ts` | Makes a closed circuit from a number: corners, hills, walls and the racing line |
| `car.ts`, `spec.ts` | The car: springs, downforce, tyres that heat and wear, gearbox, battery, damage, driving aids |
| `driver.ts` | Rivals. They sit in the same car with the same physics and only have the wheel and pedals |
| `pits.ts` | The pit lane, stops, and when a rival makes one |
| `race.ts` | Lights, laps, places, penalties, knockouts, contact |
| `setup.ts` | Career, season, daily lap, prices, pay. Change the game's balance here |
| `profile.ts`, `launch.ts` | What is saved, and how a race starts and ends |
| `hub.ts`, `garage.ts`, `art.ts` | The paddock's screens |
| `scene.ts`, `themes.ts`, `model.ts`, `hud.ts`, `index.ts` | Everything you see and hear while driving |
| `net.ts`, `wire.ts` | Online rooms |

**The endless season** keeps a level for the driver from 1 to 100, moved by each result. Rivals are set to that level plus a little more every round. The game also measures where time is lost (slow corners, fast corners, braking, corner exits) and builds the next circuit around the worst. Rules tighten on a schedule: tyre wear, track limits, damage, then the driving aids go one by one.

**Online rooms** agree on one starting moment. Each computer drives its own car and sends its position 20 times a second; the host's computer also drives the rivals, and if the host leaves the next person's takes them over. The server checks and passes messages on, and stores nothing.

### Redline, file by file

| File in `src/games/redline/` | What it does |
| --- | --- |
| `cars.ts` | The six cars, parts, prices, paints, driving help, and the rating that sorts cars into classes. Change the game's balance here |
| `car.ts` | The car: suspension, tyres that heat and slide, engine, turbo, gearbox, water on the road |
| `driver.ts` | Rivals, in the same car with only the wheel and pedals. Also plans the speeds the racing line shows |
| `events.ts` | The twelve races and the Gauntlet |
| `race.ts` | Start, laps, places, slipstream, contact, skill chains, weather, rewind |
| `shapes.ts`, `body.ts` | What the cars look like: outlines turned into bodywork, and the paint |
| `looks.ts`, `world.ts`, `textures.ts`, `post.ts` | Light for each hour, the land and road, drawn textures, and the camera's response: glow, exposure, speed blur |
| `profile.ts`, `launch.ts`, `hub.ts`, `showroom.ts` | What is saved, how a race starts and ends, and the garage |
| `hud.ts`, `index.ts` | What the driver sees and hears |

To add a race, add a line to `EVENTS`. `npm test` drives a sample of them.

### Add a place, a road or a career event

- A place: an entry in `THEMES` (`setup.ts`), its colours in `LOOKS` (`themes.ts`) and a small picture in `art.ts`.
- A road: an entry in `ROADS` (`spec.ts`), a price in `ROAD_COST` and its pattern in the road shader (`scene.ts`).
- An event: a line in `CAREER`. `npm test` drives it.

### Accounts, shared leaderboards and more

`src/services/index.ts` has two interfaces, `Identity` and `Leaderboards`. The game only talks to those, and both are kept on the device today. To add accounts or shared times, write a version that calls your server and swap it in there; no game code changes. Before trusting times from the internet, have the server check them: a lap can be replayed from its inputs, because the physics gives the same answer every time.

### Add a daily task or a badge

Both are lists in `src/games/daily.ts`. A game reports what happened with `ctx.count("drift", 240)` and knows nothing about tasks; the list says which count it watches and how much is needed. `win/<game>` and `play/<game>` are counted for every game already.

### Add a level

Add an entry to that game's `levels.ts`, then run `npm test`. The bots will say if it can't be finished. A new dock also needs a loading plan in `tests/drivers.ts`, and a new tower needs a `checkTower` line in a tower test file.

- Shore Leave's errands are steps in `jobs.ts` (go here, herd these, fly through those), and `npm test` does each one.
- The rest of this list is for the four level-based games. Washboard roads and Freewheel trails are written as pace notes (a trail adds the slope of each piece), Lamplighter towers as blocks on a grid, Deadweight docks as a cargo list and a boat.
- Keep a level's `id` once it has shipped: saves use it. Put new levels at the end of the list: anyone who had finished the last one finds the next open.

### Add a game

1. Make `src/games/<name>/` with `levels.ts`, `sim.ts` and an `index.ts` whose default export has `create()`. The contract is in `src/games/types.ts`.
2. List it in `src/games/registry.ts`.
3. Give it a sign position and a camera shot in `src/app/island.ts`, a flag letter in `src/app/shell.ts` and touch buttons in `src/app/touch.ts`.

## Saves

Progress is in `localStorage` under `skerry.save`.

- It saves on entering a level, at every checkpoint and on finishing.
- Points and everything bought with them are in the same save, and each game can keep a page of its own.
- Each save keeps the one before it as a backup, which is used if the main one is damaged.
- Two open tabs merge their progress. Erasing progress in one tab is not undone by the other.
- Each browser on each device has its own progress. People who share a browser profile share a save. Clearing site data erases it.

## Fonts

Bowlby One and Familjen Grotesk, both under the SIL Open Font License. The licences are in `src/fonts/`.
