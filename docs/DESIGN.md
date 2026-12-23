# How Skerry is designed

What was decided, and why. For running the game and adding to it, see the [README](../README.md).

## Choices

| Choice | Reason |
| --- | --- |
| Vite, TypeScript and three.js in the browser, plus `ws` on the optional server | No React: menus are small, and nothing should re-render during play |
| One physics model per genre | A car, a jumping person and a swinging crate need different things |
| Physics on the main thread | A second of racing with eight cars costs about 2 ms of work. A worker would add delay and save nothing |
| `localStorage`, not IndexedDB | The save is a few kilobytes, and a finished write survives the tab closing at once |
| Models, sound and textures made in code | Nothing to download, and one look for everything |

### Physics

- **Washboard**, 240 steps a second. Rigid body on four sprung wheels. Each tyre shares its grip between turning and driving, so braking hard costs steering. Every surface has its own grip and slide.
- **Lamplighter**, 120 steps a second. Not a rigid body: jumping has to feel exact. Jump height follows how long you hold, with short grace periods for late and early presses.
- **Deadweight**, 120 steps a second. Rigid boxes and barrels that stack, a rope that swings, and a boat that floats by the water it pushes aside, so a badly placed load really tips it.
- **Freewheel**, 120 steps a second. A bicycle that goes where it is pointed: steering asks for a circle and gets the tightest the tyres can hold. Legs are the fuel, and slope, wind and the rider ahead decide how fast they go.
- **Headwind**, 240 steps a second. A racing car deep enough to learn, on a keyboard or a pad:
  - A sprung body on four wheels, so braking dives, turning leans, and kerbs and concrete joints unsettle the car.
  - Downforce that grows with the square of speed: fast corners reward commitment, slow ones don't.
  - Tyres with a grip peak, a surface and a core temperature, wear, and dirt picked up off the road.
  - Slipstream on the straights, and less downforce behind another car in corners.
  - A battery to spend and refill, a rear wing that opens, a gearbox, and damage to the front wing and steering.
  - Driving aids that can each be turned down or off. Rivals use the same car and the same physics.

### Look

Maritime signal flags: flat red, yellow, blue, white and ink, with square corners. Bowlby One for names and numbers, like paint on a hull, and Familjen Grotesk for everything else. The menu is the island itself.

## Version 2: Headwind

The aim was a game to come back to, not only one to finish.

| Question | Answer |
| --- | --- |
| Why start? | No account, no download. The first race is three laps with every aid on |
| Why come back tomorrow? | One new lap a day, the same for everyone, with a streak |
| Why stay for weeks? | An endless season that follows the driver's level and builds circuits around their weak spots |
| What is there to earn? | Points buy places, roads, paint and parts; badges mark things worth telling a friend |
| Why bring friends? | One keyboard for two, or a four-letter code for up to eight |
| Is it fair? | Parts never count in time trials, the daily lap or with other people. Less help from the car pays more |

What was left out on purpose: paid currency, loot boxes, timers that make you wait, and adverts. The points already give a place to add cosmetic sales later, without touching fairness.

### Keeping laptops cool

- Frames are capped at 60 a second, or 30 by choice. On a fast screen Auto goes up to 120 only when plugged in and the graphics chip has time to spare, and drops back for good in that level if it hasn't. Menus settle to 30.
- Where the browser can time the graphics chip, quality steps down if frames use too much of it, not only when they arrive late.
- A race is about 35 to 50 draw calls, and nothing is drawn while a pause or result card is up, or the tab is hidden.
- Low quality has no shadows, fewer trees and one pixel per pixel.

### How it can grow

| Later | Where it goes |
| --- | --- |
| Accounts | A class behind `Identity` in `src/services/`. The save is already merged field by field, so two devices can be joined |
| World leaderboards | A class behind `Leaderboards`. Laps can be checked on the server by replaying them |
| Matchmaking | The room server, by handing out codes to strangers of similar level |
| More room servers | A shared store of which code lives where. Today it is one process with rooms in memory |
| Seasons with rules of their own | `setup.ts`, which is data |

## Version 3: smoother, and an open island

The feedback on version 2 was that it looked good but didn't feel smooth. Measured first, then fixed:

| What was wrong | What changed |
| --- | --- |
| Frames were spaced unevenly on fast screens | The loop follows the screen's own rhythm, and drawing blends between physics steps |
| Cameras shook with the car | Each camera follows a smoothed path, with no jitter against what it follows |
| Shadows crawled as the view moved | Shadows move in whole texels |
| The dock's rope dropped its load in jerks | The rope pays out at the winch's speed and slows near the deck |
| Levels started and ended with a hard cut | The title card lifts away, and results add themselves up |

**Shore Leave** joins the games together: one island to walk, drive, sail and fly over, with errands, odd jobs that tighten the longer the run, things to find, and doors into the other games. Its map is one height field read by both the physics and the picture, so what you see is what you hit.

**An endless mode for every game.** The Long Road, the Long Stair and the Night Shift are made from the date, so everyone gets the same one that day. A bot or a solver checks what they are made of.

**Headwind has pit stops.** In long races tyres wear enough that stopping is quicker than not, which a test checks. Rivals decide for themselves when to stop.

## Version 4: what players said

The first people to play it online had four complaints. Each was reproduced with a script first, and `tests/feel.test.ts` keeps it fixed.

| What they said | What was wrong | What changed |
| --- | --- | --- |
| The controls feel strange | A press that did nothing was kept and used seconds later. Letting go of the throttle hardly slowed the car | Unused presses are forgotten after a few frames. Lifting off slows the car |
| The brakes feel bad | A key is all or nothing, so the wheels locked and the car slid straight on. It went into reverse the moment it stopped | Driving help keeps the wheels turning, so the car stops shorter and still steers. It stands still first; keep holding or press again to reverse |
| People and cars teleport in front of you | Walkers were moved out of the car's way in one step | They run, at a speed a person can. Traffic that is hit steers back to its lane |
| You have to stop at every checkpoint | A stop counted only when standing still | Driving through is enough |

**Steering** was then measured in every game: how long from the key to half the turn, and from letting go to straight.

| | Before | Now |
| --- | --- | --- |
| Cars at speed | A held key threw the tail out, and on gravel it wagged for a second after letting go | Never asked for more than the front tyres hold. A slide stops growing at about 20 degrees; the handbrake allows more |
| Headwind | Went on turning for 0.7 s after the key came up | Straight in 0.3 to 0.4 s. "Assisted" catches more slides |
| Bicycle | Smoothed twice, so always a little late | About twice as quick |
| Boat, glider | 0.7 and 1 s to a full turn | About half that |
| Crane | A load swung for 12 s | 3 s, and the trolley sets off faster |
| Lamplighter | Turned round as slowly as setting off | Turning and stopping are half as quick again |

`engine/steer.ts` is the one place that turns a key into a pair of hands. The limits are in `tests/feel.test.ts`.

**Things to do for show** came next.

- **Drift.** Handbrake and wheel together start it (`hold()` in `rally/car.ts`). From then on the wheel sets the angle, 12 to 35 degrees, and how tightly the slide bends. The tyres still do the sliding: the help only trims the forces on them, by no more than a tyre could give. It costs a little speed, so on a stage the clean line is still quickest unless the nitro it earns is used.
- **Nitro.** Slides, jumps and close shaves fill it; a full tank burns for 2.6 s. It starts empty, and no stage needs it.
- **Drift Trial.** Roads that are nearly all corners. A corner is graded by how much of it is driven sideways, the right way round: 35% good, 60% great, 85% perfect. What a road asks for grows with the square of its number, so every run ends. A bot that slides well scores 5,000 to 14,000 on a road; one that never slides fails the first.
- **Tricks.** A trick takes as long as the jump allows, so there is no timing to learn beyond starting soon enough. One pressed in the last moment before landing is ignored, because it was meant as a hop. A hop off the lip of a kicker gives about 1.5 s, enough for two. The view goes behind the rider while it lasts: a flip through the rider's own eyes makes people ill.
- **Logbook.** Three tasks a day from three different games, the same for everybody, and every one of them open to somebody who started today. Missing a day costs the run of days and nothing else. Rank goes by points ever earned, so spending never costs one.

**Freewheel** is the sixth game. The other driving games are about grip; this one is about effort. The climb asks when to spend your legs, the descent asks when to brake, and the same path does both. Its bots ride with the player's own controls, and the riders you chase are those bots.

It is seen through the rider's eyes: hands on the bars, one worn line in the grass, somebody just ahead to catch. Five of the fifteen trails are ridge descents, where each side of the path is a cliff, a slope or a rock wall, and the first trail is one of them. Overskerry, a town that hangs upside down on arches over two of them, is there for scale. The head leans less than the bicycle, bumps move the hands more than the eyes, and **C** (or View on a phone) gives the view from behind, because first person makes some people ill. The Long Climb borrows only from the trails that go up.

**Redline** is the seventh game: the fast road car, for people who want the big console racers. Headwind is about a season and its strategy; this is about one car you own, make better and show off.

- **The car** runs at 240 steps a second with four sprung corners. Each tyre has a heat, a load and a slip angle past which it lets go; downforce, drivetrain and engine come from the car's own figures. Measured: 0 to 100 km/h in 7.2 s for the first car and 2.8 s for the last, 36 to 28 m to stop from 100, 0.95 to 1.46 g in a bend. A test holds them there.
- **Help** is four settings, from one that catches every slide to none. Less help and quicker rivals pay more. A tap of the handbrake starts a drift that the help then holds at about 31 degrees.
- **Rating and class.** One number from 100 to 999, worked out from power, weight, grip and top speed. Rivals' cars are matched to the player's, and a car too good for a race is held back to its limit, so buying the best car never makes a race pointless.
- **Rewind** keeps 12 seconds of the whole race, rivals and weather too. It costs only the "clean win" mark: a crash should cost pride, not five minutes.
- **Skill chains** pay for drifts, passes, slipstream and flat-out driving, and break on a hit. Being run into from behind doesn't count against anybody.
- **The picture** is lit in real proportions (a sun, a sky, lamps) into a high-range image, then taken by a camera with a film curve, glow and blur at the edges at speed. One side of a small cube is drawn each frame so that the player's paint reflects what is really beside the road. Medium leaves the reflection out, Low the camera as well.
- **Difficulty** was set with a crude keyboard player who brakes early, holds keys fully down and decides six times a second. In the first car it passes the first two races, which a test checks. In cars upgraded along the way it comes 2nd to 6th in the middle races and 6th to 8th in the last four, never rewinding: those are for somebody who has learnt the roads, or who sets the rivals to Calm.

**More levels everywhere:** four more errands, three career events, four stages, three towers and four docks. New ones go at the end of each list. A player who had finished a game finds the next one open.

## Next steps

1. Watch new players on the first event and first round, and adjust difficulty. It was tuned with bots.
2. Measure frame rate and heat on real low-end laptops and phones, then tune Low.
3. Shared leaderboards, with laps checked on the server.
4. More people and places on the open island, and driving it together online.
5. Export and import a save as a file. Work offline after the first visit.
