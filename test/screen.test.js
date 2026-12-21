/* Screen: mirror-backed overlays, held output, status bar, region hygiene.
 * A fake IO captures what would hit the terminal and replays it into a
 * headless xterm "viewer" so we can assert on what a user would see. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Terminal } = require("@xterm/headless");
const { Screen } = require("../dist/screen.js");

function harness(cols = 40, rows = 10) {
  const viewer = new Terminal({ cols, rows, scrollback: 0, allowProposedApi: true, convertEol: true });
  const writes = [];
  const io = {
    write: (s) => {
      writes.push(s);
      viewer.write(s);
    },
    size: () => ({ cols, rows }),
  };
  const screen = new Screen(io);
  const view = () =>
    new Promise((res) =>
      viewer.write("", () => {
        const b = viewer.buffer.active;
        const out = [];
        for (let y = 0; y < rows; y++) out.push(b.getLine(y).translateToString(true));
        res(out);
      })
    );
  return { screen, view, writes, viewer };
}

test("screen: status bar lives on the last row, outside the scroll region", async () => {
  const { screen, view, writes } = harness();
  await screen.reserveStatus();
  screen.setStatus("STATUS");
  for (let i = 0; i < 20; i++) screen.child(`line ${i}\r\n`);
  await screen.flush();
  const v = await view();
  assert.equal(v[9], "STATUS");
  assert.equal(v[8], "");
  assert.equal(v[7], "line 19");
  assert.ok(writes.join("").includes("\x1b[1;9r"), "scroll region 1..rows-1");
});

test("screen: overlay restores the exact cells (colours included) beneath it", async () => {
  const { screen, view, viewer } = harness();
  await screen.reserveStatus();
  for (let i = 0; i < 9; i++) screen.child(`\x1b[3${i % 8}mrow ${i}\x1b[0m\r\n`);
  screen.child("> typing");
  await screen.flush();
  const before = await view();
  const cellBefore = viewer.buffer.active.getLine(7).getCell(0).getFgColor();

  await screen.showOverlay(["╭── overlay ──╮", "│ hi          │", "╰─────────────╯"]);
  const during = await view();
  assert.match(during[6], /overlay/);
  await screen.showOverlay(["just one line"]); // shrinking repaints the rows it no longer covers
  const shrunk = await view();
  assert.equal(shrunk[6], before[6]);
  await screen.hideOverlay();
  assert.deepEqual(await view(), before);
  assert.equal(viewer.buffer.active.getLine(7).getCell(0).getFgColor(), cellBefore);
});

test("screen: output arriving while an overlay is open is held, then flushed in order", async () => {
  const { screen, view } = harness();
  await screen.reserveStatus();
  screen.child("first\r\n");
  await screen.showOverlay(["OVERLAY"]);
  screen.child("second\r\n");
  screen.child("third\r\n");
  await screen.flush();
  let v = await view();
  assert.ok(!v.some((l) => l === "second"), "held while open");
  await screen.hideOverlay();
  v = await view();
  assert.deepEqual(v.slice(0, 3), ["first", "second", "third"]);
  assert.ok(!v.some((l) => /OVERLAY/.test(l)));
});

test("screen: agy resetting the scroll region can't swallow the status bar", async () => {
  const { screen, writes, view } = harness();
  await screen.reserveStatus();
  screen.setStatus("BAR");
  screen.child("\x1b[r"); // "full screen" from agy's point of view
  screen.child("\x1b[2J");
  for (let i = 0; i < 15; i++) screen.child(`x${i}\r\n`);
  await screen.flush();
  const out = writes.join("");
  assert.ok(!/\x1b\[r(?!\x1b)/.test(out.replace(/\x1b\[\d+;\d+r/g, "")), "bare reset rewritten");
  assert.equal((await view())[9], "BAR", "status re-drawn after clear");
});

test("screen: uses CUP instead of DECSC once agy saves its own cursor", async () => {
  const { screen, writes } = harness();
  await screen.reserveStatus();
  screen.child("\x1b7hello\x1b8");
  await screen.flush();
  const mark = writes.length;
  screen.setStatus("S");
  await screen.flush();
  const after = writes.slice(mark).join("");
  assert.ok(!after.includes("\x1b7"), "must not clobber agy's saved cursor");
});

test("screen: printBlock starts on a fresh line", async () => {
  const { screen, view } = harness();
  screen.child("prompt> ");
  await screen.printBlock(["record"]);
  const v = await view();
  assert.equal(v[0].trimEnd(), "prompt>");
  assert.equal(v[1], "record");
});

test("screen: status redraws cannot interrupt fragmented child sequences", async () => {
  const { screen, view, writes } = harness();
  await screen.reserveStatus();
  for (const seq of ["\x1b[r", "\x1b[1;99r", "\x1b[2J", "\x1b[?25l", "\x1b7"]) {
    for (const c of seq) {
      screen.child(c);
      screen.setStatus("BAR");
    }
  }
  await screen.showOverlay(["dialog"]);
  screen.child("\x1b[");
  screen.child("r");
  await screen.hideOverlay();
  for (let i = 0; i < 15; i++) screen.child("line " + i + "\r\n");
  await screen.flush();
  assert.equal((await view())[9], "BAR");
  assert.equal((await view())[7], "line 14");
  assert.ok(writes.includes("\x1b[2J"));
  assert.ok(writes.includes("\x1b[?25l"));
  assert.ok(!writes.join("").includes("\x1b[?25h"));
  assert.ok(!writes.join("").includes("\x1b[r"));
  assert.ok(!writes.join("").includes("\x1b[1;99r"));
  assert.ok(!writes.at(-1).includes("\x1b7"));
});

test("screen: incomplete escape bytes cannot leak into a replacement process", async () => {
  const { screen, view } = harness();
  screen.child("first\x1b[");
  screen.resetChild();
  screen.child("resume");
  await screen.flush();
  assert.equal((await view())[0], "firstresume");
});
