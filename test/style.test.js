/* style.ts + ui.ts: measuring, boxes, status bar fit, colour levels, widgets. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const style = require("../dist/style.js");
const ui = require("../dist/ui.js");
const { Picker, TextInput, Card, ToggleList, Progress, confirm } = require("../dist/widgets.js");

style.setColorLevel(3);

test("style: width ignores ANSI and counts wide chars", () => {
  assert.equal(style.width(style.gradient("hello")), 5);
  assert.equal(style.width("日本"), 4);
  assert.equal(style.width("✦ ▰▱ ⎿"), 6);
});

test("style: truncate/fit keep exact widths", () => {
  const s = style.paint("#ff0000", "abcdefghij");
  assert.equal(style.width(style.truncate(s, 5)), 5);
  assert.equal(style.width(style.fit("ab", 6)), 6);
  assert.equal(style.width(style.fit("日本語テキスト", 5)), 5);
});

test("style: box lines are exactly the requested width", () => {
  const lines = style.box(["one", style.bold("two"), "x".repeat(200)], 30, { title: "title", footer: "foot" });
  assert.equal(lines.length, 5);
  for (const l of lines) assert.equal(style.width(l), 30);
});

test("style: colour levels degrade, NO_COLOR disables", () => {
  assert.equal(style.detectColorLevel({ NO_COLOR: "1" }, true), 0);
  assert.equal(style.detectColorLevel({ COLORTERM: "truecolor" }, true), 3);
  assert.equal(style.detectColorLevel({ TERM: "xterm-256color" }, true), 2);
  assert.equal(style.detectColorLevel({ TERM: "xterm" }, true), 1);
  assert.equal(style.detectColorLevel({}, false), 0);
  for (const lvl of [0, 1, 2, 3]) {
    style.setColorLevel(lvl);
    const p = style.paint("#4796E3", "x");
    assert.equal(style.stripAnsi(p), "x");
    if (lvl === 0) assert.equal(p, "x");
  }
  style.setColorLevel(3);
});

test("style: meter + quotaPct", () => {
  assert.equal(style.quotaPct("72% remaining"), 72);
  assert.equal(style.quotaPct("lots"), null);
  assert.equal(style.width(style.meter(50, 6)), 6);
});

const now = new Date().toISOString();
const state = {
  activeAccountId: "a",
  accounts: [
    { id: "a", name: "personal", email: "p@gmail.com", plan: "AI Pro", addedAt: now, lastUsed: now, lastQuota: { text: "40% remaining", at: now } },
    { id: "b", name: "a-very-long-account-name-indeed", email: null, plan: null, addedAt: now, lastUsed: null, lastQuota: null },
  ],
  settings: { autoswitch: true },
};

test("ui: status bar never exceeds the terminal width", () => {
  for (const cols of [20, 40, 60, 80, 120]) {
    for (const toast of [null, { kind: "warn", text: "limit on personal (RESOURCE_EXHAUSTED) · autoswitch is off · /switch to hop" }]) {
      const bar = ui.statusBar({ state, cols, toast });
      assert.ok(style.width(bar) <= cols - 1, `cols=${cols} width=${style.width(bar)}`);
    }
  }
  assert.match(style.stripAnsi(ui.statusBar({ state, cols: 100 })), /personal · Pro · ▰+▱* 40%.*⇄ auto · \/ commands/);
});

test("ui: account rows, welcome card, records", () => {
  const rows = ui.accountRows(state, 90);
  assert.equal(rows.length, 2);
  for (const r of rows) assert.ok(style.width(r) <= 90);
  const card = ui.welcomeCard({ version: "9.9.9", cwd: "/tmp/x", account: state.accounts[0], remembered: true, autoswitch: true, accounts: 2, cols: 80, tip: "tip!" });
  assert.ok(card.some((l) => /geminiswitcher v9\.9\.9/.test(style.stripAnsi(l))));
  assert.deepEqual(ui.record("head", ["d1", "d2"]).map(style.stripAnsi), ["✦ head", "  ⎿  d1", "     d2"]);
});

test("widgets: picker skips disabled items, numbers select, esc cancels", () => {
  const items = [
    { label: "here", value: 1, disabled: true },
    { label: "work", value: 2 },
    { label: "side", value: 3 },
  ];
  const p = new Picker({ title: "t", items, numbered: true });
  assert.deepEqual(p.key("\r"), { done: true, value: 2 });
  const p2 = new Picker({ title: "t", items });
  p2.key("\x1b[B");
  p2.key("\x1b[B"); // wraps past the disabled one
  assert.deepEqual(p2.key("\r"), { done: true, value: 2 });
  assert.deepEqual(new Picker({ title: "t", items, numbered: true }).key("3"), { done: true, value: 3 });
  assert.deepEqual(new Picker({ title: "t", items }).key("\x1b"), { done: true, value: null });
  assert.deepEqual(confirm("t", ["sure?"]).key("2"), { done: true, value: false });
});

test("widgets: text input validates, tab takes the suggestion", () => {
  const t = new TextInput({ title: "t", placeholder: "suggested", validate: (v) => (v === "bad" ? "nope" : null) });
  for (const k of "bad") t.key(k);
  assert.deepEqual(t.key("\r"), { done: false });
  assert.ok(t.render(40).some((l) => /nope/.test(style.stripAnsi(l))));
  const t2 = new TextInput({ title: "t", placeholder: "suggested" });
  t2.key("\t");
  assert.deepEqual(t2.key("\r"), { done: true, value: "suggested" });
});

test("widgets: card scrolls, toggles toggle, progress renders steps", () => {
  const c = new Card("t", Array.from({ length: 30 }, (_, i) => `line ${i}`));
  const first = c.render(40, 8).map(style.stripAnsi);
  c.key("\x1b[B");
  const second = c.render(40, 8).map(style.stripAnsi);
  assert.notDeepEqual(first, second);
  assert.equal(first.length, 8);

  let v = false;
  const tl = new ToggleList("t", [{ label: "x", detail: "", get: () => v, set: (n) => (v = n) }]);
  tl.key(" ");
  assert.equal(v, true);

  const pr = new Progress("title", ["a", "b"], "Doing");
  pr.at(1);
  const r = pr.render(50, 10, 0).map(style.stripAnsi);
  assert.ok(r.some((l) => /✓ a/.test(l)));
  assert.ok(r.some((l) => /Doing…/.test(l)));
});
