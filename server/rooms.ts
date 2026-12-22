import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { cleanCode, CAR_BYTES, PROTOCOL, ROOM_MAX, type FromServer, type Member, type RoomState, type ToServer } from "../src/games/gp/wire.ts";
import { pageRules, parseLivery, type FreeChoice } from "../src/games/gp/profile.ts";
import { cleanName } from "../src/services/names.ts";

/**
 * Rooms for up to eight people. It keeps who is in which room, starts races at one agreed moment and passes positions on.
 * Nothing is stored: a room is gone when the last person leaves. Everything that arrives is checked, because anybody can
 * open a socket.
 */
interface Client {
  ws: WebSocket;
  room: Room | null;
  id: number;
  me: Member | null;
  /** Messages and bytes allowed until the next second */
  calls: number;
  bytes: number;
  alive: boolean;
}
interface Room extends Omit<RoomState, "members"> {
  clients: Map<number, Client>;
  home: Set<number>;
  used: number;
}

const LETTERS = "BCDFGHJKLMNPQRSTVWXZ"; // No vowels: codes can't spell anything
const MAX_ROOMS = 2000, PER_ADDRESS = 250 /* a whole office can sit behind one address */, MOST = 5000;

/**
 * Who is calling. Behind a host's proxy every socket comes from the proxy, which names the caller in a header. Anybody
 * can write that header, so it's only read where there is such a proxy, and MOST holds whatever it says.
 */
const caller = (req: IncomingMessage, proxied: boolean): string => (proxied && String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim().slice(0, 64)) || (req.socket.remoteAddress ?? "");

export function attachRooms(server: Server, path = "/rooms", proxied = false, perAddress = PER_ADDRESS): { close(): void; count(): number } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false }), rooms = new Map<string, Room>(), clients = new Set<Client>(), from = new Map<string, number>();
  const say = (c: Client, m: FromServer) => c.ws.readyState === 1 && c.ws.send(JSON.stringify(m));
  const all = (r: Room, m: FromServer, but?: Client) => r.clients.forEach((c) => c !== but && say(c, m));
  const tell = (r: Room) => all(r, { t: "room", room: { code: r.code, host: r.host, racing: r.racing, choice: r.choice, members: [...r.clients.values()].map((c) => c.me!) } });
  const choiceOf = (v: unknown): FreeChoice => pageRules.parse({ free: v }).free;

  const leave = (c: Client) => {
    const r = c.room;
    if (!r) return;
    r.clients.delete(c.id);
    c.room = null;
    if (!r.clients.size) return void rooms.delete(r.code);
    if (r.host === c.id) r.host = Math.min(...r.clients.keys());
    all(r, { t: "gone", id: c.id });
    settle(r);
    tell(r);
  };
  /** Once everyone still here is home the room can race again */
  const settle = (r: Room) => {
    if (!r.racing || ![...r.clients.keys()].every((id) => r.home.has(id))) return;
    r.racing = false;
    r.clients.forEach((c) => (c.me!.ready = false));
  };

  const join = (c: Client, m: Extract<ToServer, { t: "hello" }>) => {
    if (c.room) return;
    if (m.v !== PROTOCOL) return say(c, { t: "error", why: "This page is out of date. Reload it and try again." });
    let r: Room | undefined;
    if (m.code) {
      r = rooms.get(cleanCode(String(m.code)));
      if (!r) return say(c, { t: "error", why: "There is no room with that code." });
      if (r.clients.size >= ROOM_MAX) return say(c, { t: "error", why: "That room is full." });
      if (r.racing) return say(c, { t: "error", why: "They're racing. Try again when the race is over." });
    } else {
      if (rooms.size >= MAX_ROOMS) return say(c, { t: "error", why: "All the rooms are taken. Try again in a minute." });
      let code = "";
      do code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join(""); while (rooms.has(code));
      r = { code, host: 0, choice: choiceOf(m.choice), racing: false, clients: new Map(), home: new Set(), used: 0 };
      rooms.set(code, r);
    }
    let id = 0;
    while (r.clients.has(id)) id++;
    c.id = id;
    c.room = r;
    const want = cleanName(m.name) || "Driver", taken = new Set([...r.clients.values()].map((o) => o.me!.name));
    let name = want;
    for (let i = 2; taken.has(name); i++) name = `${want.slice(0, 11)} ${i}`;
    c.me = { id, name, livery: parseLivery(m.livery), ready: false };
    r.clients.set(id, c);
    if (r.clients.size === 1) r.host = id;
    say(c, { t: "you", id });
    tell(r);
  };

  const heard = (c: Client, m: ToServer) => {
    if (m.t === "ping") return say(c, { t: "pong", at: Number(m.at) || 0, now: Date.now() });
    if (m.t === "hello") return join(c, m);
    const r = c.room;
    if (!r || !c.me) return;
    if (m.t === "ready" && !r.racing) {
      c.me.ready = m.on === true;
      tell(r);
    } else if (m.t === "choice" && r.host === c.id && !r.racing) {
      r.choice = choiceOf(m.choice);
      tell(r);
    } else if (m.t === "start" && r.host === c.id && !r.racing && [...r.clients.values()].every((o) => o.id === c.id || o.me!.ready)) {
      r.racing = true;
      r.home.clear();
      const order = [...r.clients.keys()].map((id) => ({ id, k: Math.random() })).sort((a, b) => a.k - b.k).map((o) => o.id);
      // Long enough for a slow laptop to build the circuit
      all(r, { t: "start", go: Date.now() + 11000, order, choice: r.choice, seed: r.choice.seed });
      tell(r);
    } else if (m.t === "home" && r.racing && Number.isFinite(m.time) && Number.isInteger(m.entry)) {
      // Rivals finish too, on the host's word; people only speak for themselves
      if (m.entry === -1) r.home.add(c.id);
      else if (r.host !== c.id) return;
      all(r, { t: "home", from: c.id, entry: m.entry, time: Math.max(0, Math.min(1e5, m.time)), best: Number.isFinite(m.best) ? m.best : 0, out: m.out === true }, c);
      if (m.entry === -1) {
        settle(r);
        if (!r.racing) tell(r);
      }
    }
  };

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const where = caller(req, proxied), c: Client = { ws, room: null, id: 0, me: null, calls: 60, bytes: 60000, alive: true };
    if (clients.size >= MOST || (from.get(where) ?? 0) >= perAddress) return ws.close(1013, "Too many connections");
    from.set(where, (from.get(where) ?? 0) + 1);
    clients.add(c);
    ws.binaryType = "nodebuffer";
    ws.on("message", (data, binary) => {
      const buf = data as Buffer;
      c.bytes -= buf.length;
      if (--c.calls < -200 || c.bytes < -200000) return ws.close(1008, "Too fast");
      if (c.calls < 0 || c.bytes < 0) return;
      if (binary) {
        const n = buf.length / CAR_BYTES;
        if (!c.room?.racing || !Number.isInteger(n) || n < 1 || n > (c.room.host === c.id ? 8 : 1)) return;
        const out = Buffer.allocUnsafe(buf.length + 1);
        out[0] = c.id;
        buf.copy(out, 1);
        // Somebody whose line is blocked misses a frame rather than getting a queue of old ones
        c.room.clients.forEach((o) => o !== c && o.ws.readyState === 1 && o.ws.bufferedAmount < 32768 && o.ws.send(out, { binary: true }));
        return;
      }
      try {
        const m = JSON.parse(buf.toString("utf8")) as ToServer;
        if (m && typeof m === "object") heard(c, m);
      } catch { /* Not JSON: ignored */ }
    });
    ws.on("pong", () => (c.alive = true));
    ws.on("error", () => ws.terminate());
    ws.on("close", () => {
      leave(c);
      clients.delete(c);
      const left = (from.get(where) ?? 1) - 1;
      if (left > 0) from.set(where, left);
      else from.delete(where);
    });
  });

  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if ((req.url ?? "").split("?")[0] !== path) return;
    // Only pages served from this same host may connect
    const origin = req.headers.origin;
    let ok = false;
    try {
      ok = !!origin && new URL(origin).host === req.headers.host;
    } catch { /* Not an address */ }
    if (!ok) return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  };
  server.on("upgrade", upgrade);
  let beat = 0;
  const timer = setInterval(() => {
    beat++;
    for (const c of clients) {
      c.calls = 60;
      c.bytes = 60000;
      if (beat % 15) continue;
      if (!c.alive) c.ws.terminate();
      else (c.alive = false), c.ws.ping();
    }
  }, 1000);
  timer.unref();
  return {
    count: () => rooms.size,
    close: () => {
      clearInterval(timer);
      server.off("upgrade", upgrade);
      clients.forEach((c) => c.ws.terminate());
      wss.close();
    },
  };
}
