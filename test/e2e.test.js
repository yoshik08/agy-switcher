/* End-to-end: the real compiled binary in a PTY, a mock agy, a file-backed
 * fake keytar, and a headless xterm rendering what a user would see.
 *
 * Covers: startup card + status bar, palette over agy and exact restore,
 * hard-limit autoswitch (token swap + `agy -c` relaunch), autoswitch off,
 * and the full /add flow (agy login → name dialog → switch → resume).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const pty = require("node-pty");
const { Terminal } = require("@xterm/headless");

const ROOT = path.join(__dirname, "..");
const DIST = path.join(ROOT, "dist", "index.js");
const COLS = 100;
const ROWS = 30;

function writeMockAgy(dir) {
  const p = path.join(dir, "agy");
  fs.writeFileSync(
    p,
    [
      "#!/bin/bash",
      'echo "mock-agy args: $*" >> "$MOCK_AGY_LOG"',
      'if [ "$1" = "login" ]; then',
      '  echo "mock login: opening browser"',
      `  node -e 'const fs=require("fs");const F=process.env.KEYTAR_FILE;const kv=JSON.parse(fs.readFileSync(F,"utf8"));kv["gemini:antigravity"]=JSON.stringify({email:"fresh.face@gmail.com"});fs.writeFileSync(F,JSON.stringify(kv))'`,
      '  exit "${MOCK_LOGIN_EXIT:-0}"',
      "fi",
      'echo "mock-agy ready ($*) Google AI Pro 64% remaining"',
      "printf '> '",
      "while IFS= read -r line; do",
      '  clean=$(echo "$line" | tr -d "\\r")',
      '  if [ "$clean" = "TRIGGER_LIMIT" ]; then',
      '    echo "Error: RESOURCE_EXHAUSTED: quota exceeded for model"',
      "  else",
      '    echo "echo: $clean"',
      "  fi",
      "  printf '> '",
      "done",
      "",
    ].join("\n"),
    { mode: 0o755 }
  );
  return p;
}

function writeFakeKeytar(dir) {
  const modDir = path.join(dir, "fake-nm", "keytar");
  fs.mkdirSync(modDir, { recursive: true });
  fs.writeFileSync(path.join(modDir, "package.json"), JSON.stringify({ name: "keytar", main: "index.js" }));
  fs.writeFileSync(
    path.join(modDir, "index.js"),
    [
      "const fs = require('fs');",
      "const F = process.env.KEYTAR_FILE;",
      "const log = process.env.MOCK_KEYRING_LOG;",
      "const rd = () => { try { return JSON.parse(fs.readFileSync(F, 'utf8')); } catch { return {}; } };",
      "const wr = (kv) => fs.writeFileSync(F, JSON.stringify(kv));",
      "function note(op, s, a) { if (log) fs.appendFileSync(log, op + ' ' + s + ':' + a + '\\n'); }",
      "module.exports = {",
      "  getPassword: async (s, a) => { const kv = rd(); return (s + ':' + a) in kv ? kv[s + ':' + a] : null; },",
      "  setPassword: async (s, a, p) => { if (process.env.FAIL_RESTORE && p === 'TOKEN_A') throw new Error('locked'); const kv = rd(); kv[s + ':' + a] = p; wr(kv); note('set', s, a); },",
      "  deletePassword: async (s, a) => { const kv = rd(); delete kv[s + ':' + a]; wr(kv); note('del', s, a); },",
      "};",
      "",
    ].join("\n")
  );
  return path.join(dir, "fake-nm");
}

function seed(dir, { autoswitch }) {
  const cfg = path.join(dir, "cfg");
  fs.mkdirSync(cfg, { recursive: true });
  const now = new Date().toISOString();
  fs.writeFileSync(
    path.join(cfg, "state.json"),
    JSON.stringify({
      version: 2,
      activeAccountId: "id-personal",
      autoswitch,
      accounts: [
        { id: "id-personal", name: "personal", email: "p@gmail.com", plan: "AI Pro", addedAt: now, lastUsed: now, lastQuota: null },
        { id: "id-work", name: "work", email: "w@gmail.com", plan: "AI Pro", addedAt: now, lastUsed: null, lastQuota: null },
      ],
      settings: { agyPath: "configured-agy", autoswitch, forwardUsageToAgy: false, limitCooldownMs: 1000, switchLoopMax: 5, switchLoopWindowMs: 60000 },
      dirPrefs: {},
    }),
    { mode: 0o600 }
  );
  const keyring = path.join(dir, "keyring.json");
  fs.writeFileSync(
    keyring,
    JSON.stringify({
      "geminiswitcher:account:id-personal": "TOKEN_A",
      "geminiswitcher:account:id-work": "TOKEN_B",
      "gemini:antigravity": "TOKEN_A",
    })
  );
  return { cfg, keyring };
}

/** Spawn the app; returns helpers to type and to read the rendered screen. */
async function session(opts, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsw-e2e-"));
  const agy = writeMockAgy(dir);
  const fakeNm = writeFakeKeytar(dir);
  const { cfg, keyring } = seed(dir, opts);
  if (opts.firstRun) {
    fs.writeFileSync(path.join(cfg, "state.json"), JSON.stringify({ settings: { agyPath: "configured-agy" } }));
    fs.writeFileSync(keyring, "{}");
  }
  const agyLog = path.join(dir, "agy.log");
  const keyringLog = path.join(dir, "keyring.log");
  fs.writeFileSync(agyLog, "");
  fs.writeFileSync(keyringLog, "");

  // Point `require("keytar")` in the child at our fake without touching the
  // real node_modules (other test files run in parallel and need it).
  const preload = path.join(dir, "fake-keytar-preload.js");
  fs.writeFileSync(
    preload,
    `const M = require("module"); const orig = M._resolveFilename;
M._resolveFilename = function (req, ...rest) {
  if (req === "keytar") return ${JSON.stringify(path.join(fakeNm, "keytar", "index.js"))};
  return orig.call(this, req, ...rest);
};`
  );

  const term = new Terminal({ cols: COLS, rows: ROWS, scrollback: 500, allowProposedApi: true });
  const child = pty.spawn("node", ["-r", preload, DIST, "--agy-path", agy, ...(opts.addOnly ? ["--add"] : [])], {
    name: "xterm-256color",
    cols: COLS,
    rows: ROWS,
    cwd: dir,
    env: {
      ...process.env,
      GEMINISWITCHER_DIR: cfg,
      KEYTAR_FILE: keyring,
      MOCK_AGY_LOG: agyLog,
      MOCK_KEYRING_LOG: keyringLog,
      FAIL_RESTORE: opts.failRestore ? "1" : "",
      MOCK_LOGIN_EXIT: String(opts.loginExit ?? 0),
      NO_COLOR: "",
    },
  });
  child.onData((d) => term.write(d));
  const exited = new Promise((resolve) => child.onExit(resolve));
  const waitForExit = async () => {
    let timer;
    try {
      return await Promise.race([
        exited,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("CLI failed to exit")), 6000); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  const screen = () =>
    new Promise((res) =>
      term.write("", () => {
        const b = term.buffer.active;
        const lines = [];
        for (let y = 0; y < ROWS; y++) lines.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? "");
        res(lines);
      })
    );
  const text = async () => (await screen()).join("\n");
  const waitFor = async (re, label, timeoutMs = 10000) => {
    const start = Date.now();
    for (;;) {
      const t = await text();
      if (re.test(t)) return t;
      if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${label}; screen:\n${t}`);
      await new Promise((r) => setTimeout(r, 80));
    }
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    await body({ child, waitForExit, screen, text, waitFor, sleep, cfg, agyLog, keyringLog, keyring });
  } finally {
    try {
      child.kill();
    } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("e2e: startup, palette overlays agy and restores it exactly", async () => {
  await session({ autoswitch: true }, async ({ child, screen, waitFor, sleep }) => {
    await waitFor(/mock-agy ready/, "agy startup");
    await waitFor(/geminiswitcher v\d/, "welcome card");
    let s = await screen();
    assert.match(s[ROWS - 1], /personal · Pro.*⇄ auto · \/ commands/, "status bar pinned to the last row");

    child.write("hello\r");
    await waitFor(/echo: hello/, "agy echo");
    await sleep(200);
    const before = await screen();

    child.write("/");
    await waitFor(/✦ commands/, "palette");
    s = await screen();
    assert.ok(s.some((l) => /\/switch \[name\]/.test(l)));
    child.write("\x1b");
    await sleep(500);
    assert.deepEqual(await screen(), before, "screen restored cell-for-cell after esc");

    child.write("/accounts\r");
    await waitFor(/✦ accounts/, "accounts card");
    s = await screen();
    assert.ok(s.some((l) => /● personal/.test(l)) && s.some((l) => /○ work/.test(l)));
    child.write("\x1b");
    await sleep(500);
    assert.deepEqual(await screen(), before, "restored after card");
  });
}, { timeout: 60000 });

test("e2e: hard limit triggers autoswitch, token swap, agy -c relaunch", async () => {
  await session({ autoswitch: true }, async ({ child, waitFor, cfg, agyLog, keyringLog, keyring }) => {
    await waitFor(/mock-agy ready/, "agy startup");
    child.write("TRIGGER_LIMIT\r");
    await waitFor(/RESOURCE_EXHAUSTED\)/, "limit panel title");
    await waitFor(/switched personal → work/, "switch record", 15000);
    await waitFor(/mock-agy ready \(-c\)/, "agy relaunch with -c", 15000);
    await waitFor(/now on work/, "toast");

    assert.ok(fs.readFileSync(keyringLog, "utf8").includes("set gemini:antigravity"));
    assert.equal(JSON.parse(fs.readFileSync(keyring, "utf8"))["gemini:antigravity"], "TOKEN_B");
    const state = JSON.parse(fs.readFileSync(path.join(cfg, "state.json"), "utf8"));
    assert.equal(state.activeAccountId, "id-work");
    assert.match(fs.readFileSync(agyLog, "utf8"), /args: -c/);
  });
}, { timeout: 60000 });

test("e2e: autoswitch off leaves account and process alone", async () => {
  await session({ autoswitch: false }, async ({ child, waitFor, sleep, agyLog, keyringLog, screen }) => {
    await waitFor(/mock-agy ready/, "agy startup");
    const before = fs.readFileSync(agyLog, "utf8");
    child.write("TRIGGER_LIMIT\r");
    await waitFor(/autoswitch is off/, "status toast");
    await sleep(2000);
    const s = await screen();
    assert.match(s[ROWS - 1], /limit on personal/);
    assert.equal(fs.readFileSync(agyLog, "utf8"), before, "agy must not relaunch when autoswitch is off");
    assert.ok(!fs.readFileSync(keyringLog, "utf8").includes("set gemini:antigravity"), "keyring untouched");
  });
}, { timeout: 60000 });

test("e2e: /add runs agy login, names the account, switches, resumes", async () => {
  await session({ autoswitch: true }, async ({ child, waitFor, sleep, cfg, agyLog, keyring }) => {
    await waitFor(/mock-agy ready/, "agy startup");
    child.write("/add\r");
    await waitFor(/hands the terminal to agy login/, "confirm dialog");
    child.write("1");
    await waitFor(/name this account/, "name dialog", 15000);
    await waitFor(/signed in as fresh\.face@gmail\.com/, "email parsed");
    child.write("\t\r"); // take the suggestion
    await waitFor(/Switch to fresh-face/, "switch-now dialog");
    child.write("1");
    await waitFor(/added fresh-face/, "added record", 15000);
    await waitFor(/mock-agy ready \(-c\)/, "agy resumed");
    await sleep(300);

    const state = JSON.parse(fs.readFileSync(path.join(cfg, "state.json"), "utf8"));
    const added = state.accounts.find((a) => a.name === "fresh-face");
    assert.ok(added, "account stored");
    assert.equal(added.email, "fresh.face@gmail.com");
    assert.equal(state.activeAccountId, added.id);
    assert.equal(state.settings.agyPath, "configured-agy");
    const kv = JSON.parse(fs.readFileSync(keyring, "utf8"));
    assert.ok(kv[`geminiswitcher:account:${added.id}`], "token in vault");
    assert.match(fs.readFileSync(agyLog, "utf8"), /args: login/);
  });
}, { timeout: 60000 });

test("e2e: /quit exits the wrapper without another keystroke", async () => {
  await session({ autoswitch: true }, async ({ child, waitFor, waitForExit }) => {
    await waitFor(/mock-agy ready/, "agy startup");
    child.write("/quit\r");
    assert.equal((await waitForExit()).exitCode, 0);
  });
});

test("e2e: cancelling /add leaves the original slot and config intact", async () => {
  await session({ autoswitch: true }, async ({ child, waitFor, cfg, keyring }) => {
    await waitFor(/mock-agy ready/, "agy startup");
    child.write("/add\r");
    await waitFor(/hands the terminal to agy login/, "confirmation");
    child.write("1");
    await waitFor(/name this account/, "name dialog");
    const slot = () => JSON.parse(fs.readFileSync(keyring, "utf8"))["gemini:antigravity"];
    assert.equal(slot(), "TOKEN_A");
    child.write("\x1b");
    await waitFor(/mock-agy ready \(-c\)/, "agy resumed");
    assert.equal(slot(), "TOKEN_A");
    const state = JSON.parse(fs.readFileSync(path.join(cfg, "state.json"), "utf8"));
    assert.equal(state.activeAccountId, "id-personal");
    assert.equal(state.accounts.length, 2);
    assert.equal(state.settings.agyPath, "configured-agy");
  });
});

test("e2e: a keyring failure stops /add without relaunching agy under the wrong account", async () => {
  await session({ autoswitch: true, failRestore: true }, async ({ child, waitFor, waitForExit, agyLog }) => {
    await waitFor(/mock-agy ready/, "agy startup");
    child.write("/add\r");
    await waitFor(/hands the terminal to agy login/, "confirmation");
    child.write("1");
    await waitFor(/Could not restore the original keyring slot/, "restore failure");
    assert.equal((await waitForExit()).exitCode, 1);
    assert.doesNotMatch(fs.readFileSync(agyLog, "utf8"), /args: -c/);
  });
});

test("e2e: --add on an empty keyring activates the first account and keeps the configured binary", async () => {
  await session({ firstRun: true, addOnly: true }, async ({ child, waitFor, waitForExit, cfg, keyring }) => {
    await waitFor(/name this account/, "name prompt");
    assert.deepEqual(JSON.parse(fs.readFileSync(keyring, "utf8")), {});
    child.write("first\r");
    assert.equal((await waitForExit()).exitCode, 0);
    const state = JSON.parse(fs.readFileSync(path.join(cfg, "state.json"), "utf8"));
    assert.equal(state.settings.agyPath, "configured-agy");
    assert.equal(state.accounts[0].name, "first");
    assert.equal(state.activeAccountId, state.accounts[0].id);
    const kv = JSON.parse(fs.readFileSync(keyring, "utf8"));
    assert.match(kv["gemini:antigravity"], /fresh\.face/);
    assert.equal(kv["gemini:antigravity"], kv[`geminiswitcher:account:${state.activeAccountId}`]);
  });
});

test("e2e: --add restores the prior slot if login changes it and then fails", async () => {
  await session({ addOnly: true, loginExit: 2 }, async ({ waitForExit, cfg, keyring }) => {
    assert.equal((await waitForExit()).exitCode, 1);
    assert.equal(JSON.parse(fs.readFileSync(keyring, "utf8"))["gemini:antigravity"], "TOKEN_A");
    const state = JSON.parse(fs.readFileSync(path.join(cfg, "state.json"), "utf8"));
    assert.equal(state.accounts.length, 2);
    assert.equal(state.settings.agyPath, "configured-agy");
  });
});
