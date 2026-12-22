import { formatTime } from "../../app/dom.ts";
import { wrapAngle } from "../../engine/math.ts";
import type { Card, Intro } from "../types.ts";
import { describe, freeSetup, type Launch, type RaceLink } from "./launch.ts";
import type { FreeChoice } from "./profile.ts";
import type { Livery, Race, Seat } from "./race.ts";
import { ordinal } from "./setup.ts";
import { STOCK, type Aids } from "./spec.ts";
import { pack, PROTOCOL, SEND_HZ, unpack, type CarState, type FromServer, type RoomState, type ToServer } from "./wire.ts";

/** A connection to a room. It outlives each race: the lobby and the race both hold on to it */
export class RoomClient {
  state: RoomState | null = null;
  id = -1;
  onChange: () => void = () => {};
  onStart: (l: Launch, i: Intro) => void = () => {};
  onEnd: (why: string) => void = () => {};
  link: Link | null = null;
  private readonly ws: WebSocket;
  /** Server clock minus this one, from the quickest answer so far */
  private offset = 0;
  private quickest = Infinity;
  private readonly timer: number;
  private over = false;
  private readonly me: { name: string; livery: Livery; aids: Aids; guide: boolean };

  constructor(code: string | null, me: RoomClient["me"], choice: FreeChoice) {
    this.me = me;
    const url = new URL("rooms", document.baseURI);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    this.ws = new WebSocket(url);
    this.ws.binaryType = "arraybuffer";
    let opened = false;
    this.ws.onopen = () => {
      opened = true;
      this.send({ t: "hello", v: PROTOCOL, name: me.name === "You" ? "Driver" : me.name, livery: me.livery, code, choice });
      for (let i = 0; i < 5; i++) setTimeout(() => this.ping(), i * 150);
    };
    this.ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => (typeof e.data === "string" ? this.hear(JSON.parse(e.data) as FromServer) : this.link?.positions(e.data));
    this.ws.onclose = () => this.end(opened ? "The connection to the room was lost." : "This copy of Skerry has no online rooms. You can still race side by side on one keyboard.");
    this.timer = window.setInterval(() => this.ping(), 4000);
  }

  get now(): number {
    return Date.now() + this.offset;
  }
  get host(): boolean {
    return this.state?.host === this.id;
  }
  send(m: ToServer): void {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  bytes(b: ArrayBuffer): void {
    // A blocked line: skip this one, the next is newer anyway
    if (this.ws.readyState === 1 && this.ws.bufferedAmount < 8192) this.ws.send(b);
  }
  private ping(): void {
    this.send({ t: "ping", at: Date.now() });
  }

  private hear(m: FromServer): void {
    switch (m.t) {
      case "you": this.id = m.id; break;
      case "room": this.state = m.room; this.onChange(); break;
      case "pong": {
        const trip = Date.now() - m.at;
        if (trip < this.quickest + 5) {
          this.quickest = Math.min(trip, this.quickest);
          this.offset = m.now + trip / 2 - Date.now();
        }
        break;
      }
      case "error": this.end(m.why); break;
      case "gone": this.link?.gone(m.id); break;
      case "home": this.link?.home(m); break;
      case "start": {
        const members = m.order.map((id) => this.state!.members.find((p) => p.id === id)!).filter(Boolean), setup = freeSetup({ ...m.choice, kind: m.choice.kind === "trial" ? "race" : m.choice.kind });
        const lap = setup.kind === "knockout" ? { laps: Math.min(8, setup.rivals + members.length) } : {}, full = { ...setup, rivals: Math.min(setup.rivals, 8 - members.length), ...lap };
        const tyre = full.wet > 0.3 ? "wet" : "medium", seat = (p: { name: string; livery: Livery }): Seat => ({ name: p.name, livery: p.livery, tyre, tune: STOCK, aids: this.me.aids });
        const you = members.findIndex((p) => p.id === this.id);
        if (you < 0) break;
        this.link = new Link(this, m.go, members.map((p) => p.id), full.rivals, this.host);
        const mine = seat(members[you]);
        this.onStart({ mode: "room", setup: full, seats: [mine], remotes: members.filter((_, i) => i !== you).map(seat), you, elsewhere: !this.host, room: this.link, guide: this.me.guide }, { kicker: `Room ${this.state!.code}`, title: full.name, hint: describe(full) });
      }
    }
  }

  private end(why: string): void {
    if (this.over) return;
    this.over = true;
    clearInterval(this.timer);
    this.link?.lost();
    this.ws.close();
    this.onEnd(why);
  }
  /** On purpose, so nothing is reported */
  close(): void {
    this.onEnd = () => {};
    this.end("");
  }
  get closed(): boolean {
    return this.over;
  }
}

/** Keeps a race in step with the others in the room */
class Link implements RaceLink {
  private readonly room: RoomClient;
  /** Server time at which the lights go out */
  private readonly go: number;
  private readonly people: number[];
  private readonly rivals: number;
  private drivesRivals: boolean;
  private race: Race | null = null;
  private readonly last = new Map<number, { s: CarState; at: number }>();
  private wait = 0;
  private told = new Set<number>();
  private done: (() => void) | null = null;

  constructor(room: RoomClient, go: number, people: number[], rivals: number, drivesRivals: boolean) {
    this.room = room;
    this.go = go;
    this.people = people;
    this.rivals = rivals;
    this.drivesRivals = drivesRivals;
  }

  attach(race: Race): void {
    this.race = race;
    race.time = this.time;
  }
  private get time(): number {
    return (this.room.now - this.go) / 1000;
  }

  positions(b: ArrayBuffer): void {
    const m = unpack(b);
    if (!m) return;
    for (const s of m.cars) {
      // People may only move their own car; the host also moves the rivals
      if (s.entry >= this.rivals ? this.people[s.entry - this.rivals] !== m.from : m.from !== this.hostId) continue;
      const was = this.last.get(s.entry);
      if (!was || s.v[0] >= was.s.v[0]) this.last.set(s.entry, { s, at: this.time });
    }
  }
  private get hostId(): number {
    return this.room.state?.host ?? -1;
  }

  /** Others' cars are drawn where they should be by now, and slid there so corrections don't show */
  receive(race: Race, dt: number): void {
    // The room's clock is the truth: a computer that stalls loses the time, not the others
    const t = this.time;
    if (race.phase === "lights" || t - race.time > 0.25) race.time = Math.max(race.time, t);
    for (const e of race.entries) {
      if (e.kind !== "remote" || e.out) continue;
      const got = this.last.get(e.id);
      if (!got) continue;
      const [st, x, z, yaw, vx, vz, spin, steer, revs, throttle] = got.s.v, late = Math.min(0.4, Math.max(0, race.time - st)), { car } = e;
      const tx = x + vx * late, tz = z + vz * late, ty = yaw + spin * late, far = Math.hypot(tx - car.x, tz - car.z), k = far > 12 ? 1 : 1 - Math.exp(-dt * 11);
      car.vx = vx; car.vz = vz; car.spinRate = spin;
      car.x += vx * dt * (1 - k) + (tx - car.x) * k;
      car.z += vz * dt * (1 - k) + (tz - car.z) * k;
      car.yaw = wrapAngle(car.yaw + wrapAngle(ty - car.yaw) * k);
      car.steer = steer; car.revs = revs; car.throttle = throttle;
      car.flap = (got.s.flags & 1) > 0;
      car.brake = got.s.flags & 2 ? 1 : 0;
      car.boosting = (got.s.flags & 4) > 0;
    }
  }

  send(race: Race, dt: number): void {
    for (const e of race.entries) {
      const mine = e.kind === "you" || (e.kind === "rival" && this.drivesRivals);
      if (!mine || this.told.has(e.id) || (e.finish === null && !e.out)) continue;
      this.told.add(e.id);
      this.room.send({ t: "home", entry: e.kind === "you" ? -1 : e.id, time: e.finish ?? 0, best: Number.isFinite(e.best) ? e.best : 0, out: e.out });
    }
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = 1 / SEND_HZ;
    const cars = race.entries.filter((e) => e.kind === "you" || (e.kind === "rival" && this.drivesRivals)).map((e): CarState => {
      const c = e.car;
      return { entry: e.id, flags: (c.flap ? 1 : 0) | (c.brake > 0.1 ? 2 : 0) | (c.boosting ? 4 : 0), v: [race.time, c.x, c.z, c.yaw, c.vx, c.vz, c.spinRate, c.steer, c.revs, c.throttle, e.seen.dist] };
    });
    this.room.bytes(pack(cars));
  }

  home(m: Extract<FromServer, { t: "home" }>): void {
    const id = m.entry < 0 ? this.rivals + this.people.indexOf(m.from) : m.from === this.hostId ? m.entry : -1, e = this.race?.entries[id];
    if (!e || e.kind !== "remote") return;
    if (m.best > 0) e.best = m.best;
    if (m.out) e.out = true;
    else e.finish = m.time;
  }
  gone(id: number): void {
    const race = this.race;
    if (!race) return;
    const e = race.entries[this.rivals + this.people.indexOf(id)];
    if (e && e.kind === "remote" && e.finish === null) e.out = true;
    if (this.hostId !== id) return;
    // The host drove the rivals. The room hands on to its longest-standing member, and so do they
    const next = Math.min(...this.room.state!.members.map((p) => p.id).filter((p) => p !== id));
    if (next !== this.room.id) return;
    this.drivesRivals = true;
    race.adopt();
  }
  lost(): void {
    for (const e of this.race?.entries ?? []) if (e.kind === "remote" && e.finish === null) e.out = true;
    this.done?.();
  }

  async results(race: Race): Promise<Card> {
    const me = race.you(0)!, first = race.standings[0];
    return {
      kicker: this.room.closed ? "The connection was lost" : `Room ${this.room.state?.code ?? ""}`, title: me.out ? "Knocked out" : me.place === 1 ? "You won" : `You came ${ordinal(me.place)}`,
      table: race.standings.map((e, i) => ({ cells: [ordinal(i + 1), e.name, e.out ? "out" : i === 0 || first.finish === null ? formatTime(e.finish ?? 0) : `+${Math.max(0, (e.finish ?? 0) - first.finish).toFixed(2)}`], me: e.kind === "you" })),
      lines: Number.isFinite(me.best) ? [["Your best lap", formatTime(me.best)]] : [], pay: [["Raced with others", 40], ...(me.place === 1 ? ([["Won", 40]] as [string, number][]) : [])],
      actions: [{ label: "Back to the room", run: (s) => s.hub("together") }],
    };
  }
  detach(): void {
    this.race = null;
    if (this.room.link === this) this.room.link = null;
  }
}

/** The room somebody is in, kept while the menus and races come and go */
export const online: { room: RoomClient | null; error: string } = { room: null, error: "" };
