import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { WebSocket } from "ws";
import { attachRooms } from "../server/rooms.ts";
import { pageRules } from "../src/games/gp/profile.ts";
import { CAR_BYTES, pack, PROTOCOL, unpack, type FromServer, type RoomState, type ToServer } from "../src/games/gp/wire.ts";

let server: Server, port = 0, rooms: ReturnType<typeof attachRooms>;
before(async () => {
  server = createServer();
  rooms = attachRooms(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
after(() => {
  rooms.close();
  server.close();
});

class Person {
  readonly ws: WebSocket;
  readonly heard: FromServer[] = [];
  readonly bytes: ArrayBuffer[] = [];
  constructor(origin = `http://127.0.0.1:${port}`) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/rooms`, { origin });
    this.ws.binaryType = "arraybuffer";
    this.ws.on("error", () => {});
    this.ws.on("message", (d, bin) => (bin ? this.bytes.push(d as ArrayBuffer) : this.heard.push(JSON.parse(String(d)) as FromServer)));
  }
  send(m: ToServer): void {
    this.ws.send(JSON.stringify(m));
  }
  async until<T>(f: () => T | undefined | false): Promise<T> {
    for (let i = 0; i < 200; i++) {
      const v = f();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`Never happened. Heard: ${JSON.stringify(this.heard)}`);
  }
  get room(): RoomState | undefined {
    return (this.heard.filter((m) => m.t === "room").at(-1) as { room: RoomState } | undefined)?.room;
  }
  async join(name: string, code: string | null): Promise<this> {
    await this.until(() => this.ws.readyState === 1);
    this.send({ t: "hello", v: PROTOCOL, name, livery: { body: 1, trim: 2, pattern: "band" }, code, choice: pageRules.parse(null).free });
    await this.until(() => this.heard.some((m) => m.t === "room" || m.t === "error"));
    return this;
  }
}
const car = (entry: number) => ({ entry, flags: 1, v: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] });

test("two people meet, race and come back to the room", async () => {
  const a = await new Person().join("Asha", null), code = a.room!.code, b = await new Person().join("Asha", code.toLowerCase());
  await a.until(() => a.room!.members.length === 2);
  assert.deepEqual(a.room!.members.map((m) => m.name), ["Asha", "Asha 2"]);
  // Not until everybody is ready, and only on the host's word
  a.send({ t: "start" });
  b.send({ t: "start" });
  b.send({ t: "ready", on: true });
  await a.until(() => a.room!.members[1].ready);
  assert.ok(!a.heard.some((m) => m.t === "start"));
  a.send({ t: "start" });
  const go = await b.until(() => b.heard.find((m) => m.t === "start"));
  assert.ok(go.t === "start" && go.go > Date.now() && go.order.length === 2);

  b.ws.send(pack([car(3)]));
  const got = unpack(await a.until(() => a.bytes[0]))!;
  assert.equal(got.from, 1);
  assert.deepEqual(got.cars, [car(3)]);
  // A guest can't move two cars, or send half a one
  b.ws.send(pack([car(3), car(4)]));
  b.ws.send(new Uint8Array(CAR_BYTES - 1));

  a.send({ t: "home", entry: -1, time: 90, best: 30, out: false });
  b.send({ t: "home", entry: -1, time: 95, best: 31, out: false });
  await a.until(() => a.room!.racing === false);
  assert.equal(a.bytes.length, 1);
  assert.ok(a.heard.some((m) => m.t === "home" && m.from === 1 && m.time === 95));
  // The host leaves: the other person takes over
  a.ws.close();
  await b.until(() => b.room!.members.length === 1 && b.room!.host === 1);
  b.ws.close();
  await b.until(() => rooms.count() === 0);
});

test("a wrong code, another site and nonsense are all turned away without harm", async () => {
  const a = await new Person().join("A", "ZZZZ");
  assert.ok(a.heard.some((m) => m.t === "error"));
  const stranger = new Person("https://elsewhere.example");
  await stranger.until(() => stranger.ws.readyState === 3);
  for (const s of ["", "null", "[]", "{\"t\":\"hello\"", "{\"t\":\"hello\",\"v\":1,\"name\":{},\"livery\":5,\"choice\":\"x\",\"code\":null}", "{\"t\":\"choice\",\"choice\":{\"laps\":1e99}}"]) a.ws.send(s);
  await a.until(() => a.room);
  assert.equal(a.room!.members[0].name, "Driver");
  a.ws.close();
  assert.equal(unpack(new ArrayBuffer(7)), null);
});

test("a full room says so", async () => {
  const host = await new Person().join("H", null), rest = [];
  for (let i = 0; i < 7; i++) rest.push(await new Person().join(`P${i}`, host.room!.code));
  const late = await new Person().join("Late", host.room!.code);
  assert.ok(late.heard.some((m) => m.t === "error" && /full/.test(m.why)));
  for (const p of [host, late, ...rest]) p.ws.close();
});

test("behind a proxy, one caller's limit is not everybody's", async () => {
  const site = createServer(), r = attachRooms(site, "/rooms", true, 2);
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
  const at = (site.address() as AddressInfo).port, call = (who: string) => new Promise<string>((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${at}/rooms`, { origin: `http://127.0.0.1:${at}`, headers: { "x-forwarded-for": `${who}, 10.0.0.1` } });
    ws.on("error", () => {});
    ws.on("close", () => done("refused"));
    ws.on("open", () => setTimeout(() => done("in"), 60));
  });
  assert.deepEqual([await call("1.1.1.1"), await call("1.1.1.1"), await call("1.1.1.1"), await call("2.2.2.2")], ["in", "in", "refused", "in"]);
  r.close();
  site.close();
});
