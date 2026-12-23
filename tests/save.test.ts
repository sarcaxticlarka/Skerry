import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSave, Save, type Store } from "../src/engine/save.ts";

class Memory implements Store {
  [k: string]: unknown;
  getItem(k: string): string | null {
    return Object.hasOwn(this, k) ? (this[k] as string) : null;
  }
  setItem(k: string, v: string): void {
    this[k] = v;
  }
  removeItem(k: string): void {
    delete this[k];
  }
}
const win = (s: Save, level = 0, marks = 1, time = 50) => s.complete("washboard", `l${level}`, level, 6, marks, time);

test("a new visitor has no progress and level 1 open", () => {
  const s = new Save(new Memory());
  assert.equal(s.hasProgress, false);
  assert.deepEqual(s.game("washboard"), { unlocked: 0, levels: {} });
});

test("winning opens the next level, and a reload continues there", () => {
  const m = new Memory();
  win(new Save(m));
  const back = new Save(m);
  assert.equal(back.game("washboard").unlocked, 1);
  assert.deepEqual(back.data.last, { game: "washboard", level: 1 });
  assert.equal(back.record("washboard", "l0")?.best, 50);
});

test("replaying an early level never locks a later one or worsens a record", () => {
  const s = new Save(new Memory());
  for (const l of [0, 1, 2]) win(s, l, 5, 40);
  assert.equal(win(s, 0, 2, 60).newBest, false);
  assert.equal(s.game("washboard").unlocked, 3);
  assert.deepEqual(s.record("washboard", "l0"), { marks: 7, best: 40 });
});

test("the last level doesn't open one that isn't there", () => {
  const s = new Save(new Memory());
  win(s, 5);
  assert.equal(s.game("washboard").unlocked, 5);
});

test("starting level 1 again keeps everything earned", () => {
  const m = new Memory(), s = new Save(m);
  win(s, 0);
  win(s, 1);
  s.checkpoint(null);
  s.visit("washboard", 0);
  assert.equal(new Save(m).game("washboard").unlocked, 2);
});

test("a checkpoint survives a reload and ends with the level", () => {
  const m = new Memory(), s = new Save(m);
  s.checkpoint({ game: "washboard", level: "l0", data: { at: 3 } });
  assert.deepEqual(new Save(m).data.resume?.data, { at: 3 });
  win(s);
  assert.equal(new Save(m).data.resume, null);
});

test("reset erases progress and ghosts, keeps settings", () => {
  const m = new Memory(), s = new Save(m);
  s.data.settings.master = 0.2;
  win(s);
  s.saveGhost("washboard", "l0", [1, 2]);
  s.reset();
  const back = new Save(m);
  assert.equal(back.hasProgress, false);
  assert.equal(back.data.settings.master, 0.2);
  assert.equal(back.loadGhost("washboard", "l0"), null);
});

test("two tabs add up instead of overwriting each other", () => {
  const m = new Memory(), a = new Save(m), b = new Save(m);
  win(a, 0);
  b.complete("lamplighter", "x", 0, 6, 1, 9);
  const back = new Save(m);
  assert.equal(back.game("washboard").unlocked, 1);
  assert.equal(back.game("lamplighter").unlocked, 1);
});

test("an old tab can't bring back progress erased in another", () => {
  const m = new Memory(), a = new Save(m);
  win(a);
  const old = new Save(m);
  a.reset();
  old.write();
  assert.deepEqual(new Save(m).data.games, {});
});

test("a broken save falls back to the one before it", () => {
  const m = new Memory(), s = new Save(m);
  win(s, 0);
  win(s, 1);
  m.setItem("skerry.save", '{"v":1,"games":{"wash');
  assert.equal(new Save(m).game("washboard").unlocked, 1);
});

test("nonsense in a save is dropped, not trusted", () => {
  const s = parseSave(JSON.stringify({ v: 1, last: 4, games: { a: { unlocked: -3, levels: { x: { marks: 99, best: "fast" }, y: { marks: 99, best: 3 } } }, b: 7 }, settings: { master: 9, quality: "ultra", bindings: { left: [] } } }))!;
  assert.equal(s.last, null);
  assert.deepEqual(s.games, { a: { unlocked: 0, levels: { y: { marks: 7, best: 3 } } } });
  assert.equal(s.settings.master, 0.8);
  assert.equal(s.settings.quality, "auto");
  assert.ok(s.settings.bindings.left.length > 0);
  for (const bad of [null, "", "[]", "null", '{"v":2}']) assert.equal(parseSave(bad), null);
});

test("storage that refuses still lets you play", () => {
  const no = () => {
    throw new Error("denied");
  };
  for (const store of [null, { getItem: no, setItem: no, removeItem: no }]) {
    const s = new Save(store);
    win(s);
    assert.equal(s.persistent, false);
    assert.equal(s.game("washboard").unlocked, 1);
    s.saveGhost("washboard", "l0", [1]);
    s.reset();
    assert.equal(s.hasProgress, false);
  }
});

test("points are earned, spent once, and can't be overspent", () => {
  const store = new Memory(), s = new Save(store);
  s.earn(500);
  assert.equal(s.buy("theme:dunes", 600), false);
  assert.equal(s.buy("theme:dunes", 400), true);
  assert.equal(s.buy("theme:dunes", 400), false, "never charged twice");
  assert.equal(s.points, 100);
  const again = new Save(store);
  assert.ok(again.owns("theme:dunes") && again.points === 100);
});

test("points earned and spent in two tabs both count", () => {
  const store = new Memory(), a = new Save(store), b = new Save(store);
  a.earn(300);
  b.earn(200);
  assert.equal(new Save(store).points, 500);
  a.buy("paint:x", 250);
  b.earn(50);
  const c = new Save(store);
  assert.ok(c.owns("paint:x"));
  assert.equal(c.points, 300);
});

test("a player who had finished a game finds the levels added since open", () => {
  const m = new Memory(), s = new Save(m), levels = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `l${i}` }));
  for (let l = 0; l < 6; l++) win(s, l);
  assert.equal(s.game("washboard").unlocked, 5);
  s.catchUp([{ id: "washboard", levels: levels(10) }, { id: "never-played", levels: levels(4) }]);
  assert.equal(new Save(m).game("washboard").unlocked, 6);
  assert.equal(s.game("never-played").unlocked, 0);
  // Somebody half way through gets nothing for free
  const half = new Save(new Memory());
  win(half, 0);
  half.catchUp([{ id: "washboard", levels: levels(10) }]);
  assert.equal(half.game("washboard").unlocked, 1);
});
