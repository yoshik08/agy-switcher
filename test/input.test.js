/* Tests for input router modes and palette. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { InputRouter } = require("../dist/input.js");
const { Palette } = require("../dist/palette.js");

function makeRouter() {
  const events = { agy: [], paletteOpened: [], paletteKeys: [], blocking: [] };
  const r = new InputRouter({
    onAgyKey: (ch) => events.agy.push(ch),
    onPaletteOpen: (pre) => events.paletteOpened.push(pre),
    onPaletteKey: (ch) => events.paletteKeys.push(ch),
    onBlockingKey: (ch) => {
      events.blocking.push(ch);
      return true;
    },
  });
  return { r, events };
}

test("router: normal typing goes to agy", () => {
  const { r, events } = makeRouter();
  for (const ch of "hello") r.handleKey(ch);
  assert.deepEqual(events.agy, ["h", "e", "l", "l", "o"]);
  assert.equal(events.paletteOpened.length, 0);
});

test("router: slash on empty line opens palette (swallowed)", () => {
  const { r, events } = makeRouter();
  r.handleKey("/");
  assert.deepEqual(events.paletteOpened, ["/"]);
  assert.deepEqual(events.agy, []);
});

test("router: slash mid-line goes to agy", () => {
  const { r, events } = makeRouter();
  for (const ch of "a/b") r.handleKey(ch);
  assert.ok(events.agy.includes("/"));
  assert.equal(events.paletteOpened.length, 0);
});

test("router: ctrl+g opens palette anytime", () => {
  const { r, events } = makeRouter();
  for (const ch of "partial") r.handleKey(ch);
  r.handleKey("\x07");
  assert.deepEqual(events.paletteOpened, ["/"]);
});

test("router: palette mode routes to palette", () => {
  const { r, events } = makeRouter();
  r.setMode("palette");
  r.handleKey("x");
  assert.deepEqual(events.paletteKeys, ["x"]);
  assert.deepEqual(events.agy, []);
});

test("router: blocking mode swallows", () => {
  const { r, events } = makeRouter();
  r.setMode("blocking");
  r.handleKey("x");
  assert.deepEqual(events.blocking, ["x"]);
  assert.deepEqual(events.agy, []);
});

test("router: enter resets line tracking", () => {
  const { r, events } = makeRouter();
  for (const ch of "hi") r.handleKey(ch);
  r.handleKey("\r");
  r.handleKey("/");
  assert.deepEqual(events.paletteOpened, ["/"]);
});

const CMDS = [
  { name: "switch", usage: "/switch <name>", description: "switch account", completeArg: (p) => ["personal", "work"].filter((n) => n.startsWith(p)) },
  { name: "accounts", usage: "/accounts", description: "list accounts" },
  { name: "usage", usage: "/usage", description: "quota" },
];

function makePalette() {
  const out = [];
  const fakeTerm = { write: (s) => out.push(s) };
  return { p: new Palette(fakeTerm, CMDS), out };
}

test("palette: filters as you type", () => {
  const { p } = makePalette();
  p.open("/");
  assert.equal(p.handleKey("s"), "open");
  assert.equal(p.handleKey("w"), "open");
  const res = p.handleKey("\r");
  assert.equal(res, "done");
  assert.deepEqual(p.result, { cmd: "switch", args: [] });
});

test("palette: tab completes command name", () => {
  const { p } = makePalette();
  p.open("/");
  p.handleKey("s");
  p.handleKey("w");
  p.handleKey("\t");
  const res = p.handleKey("\r");
  assert.equal(res, "done");
  assert.deepEqual(p.result, { cmd: "switch", args: [] });
});

test("palette: tab completes account arg", () => {
  const { p } = makePalette();
  p.open("/");
  for (const ch of "switch ") p.handleKey(ch);
  p.handleKey("p");
  p.handleKey("\t");
  const res = p.handleKey("\r");
  assert.equal(res, "done");
  assert.deepEqual(p.result, { cmd: "switch", args: ["personal"] });
});

test("palette: esc cancels", () => {
  const { p } = makePalette();
  p.open("/");
  p.handleKey("x");
  assert.equal(p.handleKey("\x1b"), "cancelled");
  assert.equal(p.result, null);
  assert.equal(p.isOpen, false);
});

test("palette: unknown command still submits", () => {
  const { p } = makePalette();
  p.open("/");
  for (const ch of "frobnicate") p.handleKey(ch);
  assert.equal(p.handleKey("\r"), "done");
  assert.deepEqual(p.result, { cmd: "frobnicate", args: [] });
});

/* ---- regression tests ---- */
const { tokenizeKeys } = require("../dist/input.js");

test("tokenizeKeys: whole escape sequences, lone esc, plain chars", () => {
  assert.deepEqual(tokenizeKeys("a\x1b[Ab"), ["a", "\x1b[A", "b"]);
  assert.deepEqual(tokenizeKeys("\x1bOB"), ["\x1bOB"]);
  assert.deepEqual(tokenizeKeys("\x1b"), ["\x1b"]);
  assert.deepEqual(tokenizeKeys("\x1b[200~hi\x1b[201~"), ["\x1b[200~", "h", "i", "\x1b[201~"]);
});

test("router: esc then slash on empty line still opens palette path correctly", () => {
  const { r, events } = makeRouter();
  r.handleKey("\x1b"); // bare Esc to agy
  r.handleKey("\r");
  r.handleKey("/");
  assert.deepEqual(events.paletteOpened, ["/"]);
});

test("router: pasted slash and newline go to agy, not the palette", () => {
  const { r, events } = makeRouter();
  for (const k of tokenizeKeys("\x1b[200~/etc\r/x\x1b[201~")) r.handleKey(k);
  assert.equal(events.paletteOpened.length, 0);
  assert.ok(events.agy.includes("/"));
});

test("router: submitted line is reported", () => {
  const submitted = [];
  const r = new InputRouter({
    onAgyKey: () => {},
    onPaletteOpen: () => {},
    onPaletteKey: () => {},
    onBlockingKey: () => true,
    onLineSubmit: (l) => submitted.push(l),
  });
  for (const ch of "hello 429\r") r.handleKey(ch);
  assert.deepEqual(submitted, ["hello 429"]);
});

test("palette: arrow keys move the selection instead of cancelling", () => {
  const { p } = makePalette();
  p.open("/");
  assert.equal(p.handleKey("\x1b[B"), "open");
  assert.equal(p.isOpen, true);
  assert.equal(p.handleKey("\r"), "done");
  assert.deepEqual(p.result, { cmd: "accounts", args: [] });
});

test("palette: fuzzy command keeps its arguments", () => {
  const { p } = makePalette();
  p.open("/");
  for (const ch of "sw work") p.handleKey(ch);
  assert.equal(p.handleKey("\r"), "done");
  assert.deepEqual(p.result, { cmd: "switch", args: ["work"] });
});
