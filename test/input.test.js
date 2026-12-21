/* Tests for input router modes and palette. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { InputRouter } = require("../dist/input.js");
const { Palette } = require("../dist/widgets.js");

function makeRouter() {
  const events = { agy: [], paletteOpened: [], paletteKeys: [], blocking: [] };
  const r = new InputRouter({
    onAgyKey: (ch) => events.agy.push(ch),
    onPaletteOpen: (pre) => events.paletteOpened.push(pre),
    onOverlayKey: (ch) => events.paletteKeys.push(ch),
    onBlockingKey: (ch) => events.blocking.push(ch),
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

test("router: overlay mode routes to the overlay", () => {
  const { r, events } = makeRouter();
  r.setMode("overlay");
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
    onOverlayKey: () => {},
    onLineSubmit: (l) => submitted.push(l),
  });
  for (const ch of "hello 429\r") r.handleKey(ch);
  assert.deepEqual(submitted, ["hello 429"]);
});


const CMDS = [
  { name: "switch", usage: "/switch [name]", description: "switch account", completeArg: (p) => ["personal", "work"].filter((n) => n.startsWith(p)).map((value) => ({ value })) },
  { name: "accounts", usage: "/accounts", description: "list accounts", aliases: ["list"] },
  { name: "usage", usage: "/usage", description: "quota" },
  { name: "autoswitch-on", usage: "/autoswitch-on", description: "hidden alias", hidden: true },
];

function run(p, keys) {
  let last = { done: false };
  for (const k of keys) {
    last = p.key(k);
    if (last.done) return last;
  }
  return last;
}

test("palette: filters as you type", () => {
  const p = new Palette(CMDS);
  assert.deepEqual(run(p, ["s", "w", "\r"]), { done: true, value: { cmd: "switch", args: [] } });
});

test("palette: tab completes command name, then account arg", () => {
  const p = new Palette(CMDS);
  run(p, ["s", "w", "\t"]);
  assert.equal(p.text, "/switch ");
  run(p, ["p", "\t"]);
  assert.equal(p.text, "/switch personal");
  assert.deepEqual(run(p, ["\r"]), { done: true, value: { cmd: "switch", args: ["personal"] } });
});

test("palette: enter in arg mode picks the highlighted account", () => {
  const p = new Palette(CMDS);
  run(p, [..."switch ", "\x1b[B"]);
  assert.deepEqual(run(p, ["\r"]), { done: true, value: { cmd: "switch", args: ["work"] } });
});

test("palette: esc and ctrl+c cancel", () => {
  assert.deepEqual(run(new Palette(CMDS), ["x", "\x1b"]), { done: true, value: null });
  assert.deepEqual(run(new Palette(CMDS), ["\x03"]), { done: true, value: null });
});

test("palette: backspacing past the slash closes it", () => {
  const p = new Palette(CMDS);
  assert.deepEqual(run(p, ["a", "\x7f"]), { done: false });
  assert.deepEqual(run(p, ["\x7f"]), { done: true, value: null });
});

test("palette: unknown command still submits", () => {
  assert.deepEqual(run(new Palette(CMDS), [..."frobnicate", "\r"]), { done: true, value: { cmd: "frobnicate", args: [] } });
});

test("palette: arrow keys move the selection instead of cancelling", () => {
  const p = new Palette(CMDS);
  assert.deepEqual(run(p, ["\x1b[B"]), { done: false });
  assert.deepEqual(run(p, ["\r"]), { done: true, value: { cmd: "accounts", args: [] } });
});

test("palette: fuzzy command keeps its arguments", () => {
  assert.deepEqual(run(new Palette(CMDS), [..."sw work", "\r"]), { done: true, value: { cmd: "switch", args: ["work"] } });
});

test("palette: aliases resolve, hidden commands appear only when typed", () => {
  assert.deepEqual(run(new Palette(CMDS), [..."list", "\r"]), { done: true, value: { cmd: "accounts", args: [] } });
  assert.ok(!new Palette(CMDS).matches().some((c) => c.name === "autoswitch-on"));
  const p = new Palette(CMDS);
  run(p, [..."autoswitch-o"]);
  assert.ok(p.matches().some((c) => c.name === "autoswitch-on"));
});

test("palette: renders a box exactly as wide as asked", () => {
  const { width } = require("../dist/style.js");
  const lines = new Palette(CMDS).render(60, 12, 0);
  assert.ok(lines.length >= 4 && lines.length <= 12);
  for (const l of lines) assert.equal(width(l), 60);
});

test("router: overlay mode turns pasted newlines into spaces", () => {
  const { r, events } = makeRouter();
  r.setMode("overlay");
  for (const k of tokenizeKeys("\x1b[200~a\rb\x1b[201~\r")) r.handleKey(k);
  assert.deepEqual(events.paletteKeys, ["a", " ", "b", "\r"]);
});

test("router: ctrl+g mid-line keeps the line (slash after it still goes to agy)", () => {
  const { r, events } = makeRouter();
  for (const ch of "abc") r.handleKey(ch);
  r.handleKey("\x07");
  r.setMode("overlay");
  r.setMode("agy");
  r.handleKey("/");
  assert.deepEqual(events.paletteOpened, ["/"]); // only the ctrl+g
  assert.ok(events.agy.includes("/"));
  assert.equal(r.lineEmpty, false);
  r.resetLine();
  assert.equal(r.lineEmpty, true);
});

test("palette: Enter follows the highlight even after typing an exact account or command", () => {
  const { stripAnsi } = require("../dist/style.js");
  const commands = [
    { ...CMDS[0], completeArg: (p) => ["work2", "work"].filter((n) => n.startsWith(p)).map((value) => ({ value })) },
    { name: "switcher", usage: "/switcher", description: "other command" },
  ];
  const p = new Palette(commands);
  run(p, [..."switch work"]);
  const selected = () => p.render(60, 10).map(stripAnsi).find((line) => line.includes("❯"));
  assert.match(selected(), /❯ work\s/);
  p.key("\x1b[B");
  assert.match(selected(), /❯ work2\s/);
  assert.deepEqual(p.key("\r").value, { cmd: "switch", args: ["work2"] });
  assert.equal(run(new Palette(commands), [..."switch", "\x1b[B", "\r"]).value.cmd, "switcher");
});
