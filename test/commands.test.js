/* Tests for v2 command implementations via CmdEnv. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const kv = new Map();
const mockKeytar = {
  getPassword: async (s, a) => (kv.has(`${s}:${a}`) ? kv.get(`${s}:${a}`) : null),
  setPassword: async (s, a, p) => {
    kv.set(`${s}:${a}`, p);
  },
  deletePassword: async (s, a) => {
    kv.delete(`${s}:${a}`);
  },
};
const keytarPath = require.resolve("keytar");
if (!require.cache[keytarPath]) {
  require.cache[keytarPath] = { id: keytarPath, filename: keytarPath, loaded: true, exports: mockKeytar };
}

const { loadState, saveState } = require("../dist/store.js");
const { runCommand, commandRegistry } = require("../dist/commands.js");
const { setVaultToken, setActiveToken } = require("../dist/keyring.js");

/** A fake env whose ui answers from a script: ui.answers.pick/confirm/prompt are queues. */
function makeEnv(state, answers = {}) {
  const calls = [];
  const q = (k) => (answers[k] && answers[k].length ? answers[k].shift() : null);
  const ui = {
    pick: async (o) => {
      calls.push(["pick", o.items.map((i) => i.label.trim())]);
      const a = q("pick");
      if (typeof a === "function") return a(o.items);
      return a;
    },
    confirm: async (title) => {
      calls.push(["confirm"]);
      return q("confirm") === true;
    },
    prompt: async (o) => {
      calls.push(["prompt"]);
      const v = q("prompt");
      if (v && o.validate) {
        const e = o.validate(v);
        if (e) {
          calls.push(["invalid", e]);
          return null;
        }
      }
      return v;
    },
    card: async (title, lines) => calls.push(["card", lines.length]),
    toggles: async (title, items) => calls.push(["toggles", items.map((i) => i.label)]),
    toast: (text, kind) => calls.push(["toast", text, kind]),
    width: 80,
  };
  return {
    env: {
      state,
      ui,
      switchTo: async (a, reason) => calls.push(["switchTo", a.name, reason]),
      addAccount: async () => calls.push(["addAccount"]),
      removeAccount: async (a) => {
        state.accounts = state.accounts.filter((x) => x.id !== a.id);
        calls.push(["removeAccount", a.name]);
      },
      setAutoswitch: (on) => {
        state.settings.autoswitch = on;
        saveState(state);
        calls.push(["setAutoswitch", on]);
      },
      writeHandoff: (reason) => {
        calls.push(["writeHandoff", reason]);
        return "/tmp/handoff.md";
      },
      forwardToAgy: (t) => {
        calls.push(["forwardToAgy", t]);
        return true;
      },
      save: () => saveState(state),
      sessionLines: () => ["a", "b"],
      quit: async () => calls.push(["quit"]),
    },
    calls,
  };
}

async function seedState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsw-cmd-"));
  process.env.GEMINISWITCHER_DIR = dir;
  const state = loadState();
  for (const [name, token] of [["personal", "TOKEN_A"], ["work", "TOKEN_B"]]) {
    state.accounts.push({
      id: `id-${name}`,
      name,
      email: `${name}@gmail.com`,
      plan: "AI Pro",
      addedAt: new Date().toISOString(),
      lastUsed: null,
      lastQuota: null,
    });
    await setVaultToken(`id-${name}`, token);
  }
  state.activeAccountId = "id-personal";
  state.settings.autoswitch = true;
  saveState(state);
  await setActiveToken("TOKEN_A");
  return { state, dir };
}

function cleanup(dir) {
  delete process.env.GEMINISWITCHER_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
}

function withState(fn) {
  return async () => {
    const { state, dir } = await seedState();
    try {
      await fn(state);
    } finally {
      cleanup(dir);
    }
  };
}

test("registry: all required commands present, completion lists accounts", withState(async (state) => {
  const { env } = makeEnv(state);
  const names = commandRegistry(env).map((c) => c.name);
  for (const c of ["add", "accounts", "usage", "switch", "autoswitch", "autoswitch-on", "autoswitch-off", "remove", "rename", "config", "status", "handoff", "help", "quit"]) {
    assert.ok(names.includes(c), c);
  }
  const sw = commandRegistry(env).find((c) => c.name === "switch");
  assert.deepEqual(sw.completeArg("per").map((c) => c.value), ["personal"]);
  assert.deepEqual(sw.completeArg("").map((c) => c.value), ["work", "personal"], "active account last");
}));

test("commands: /accounts, /list, /usage, /status, /help open cards", withState(async (state) => {
  const { env, calls } = makeEnv(state);
  for (const c of ["accounts", "list", "status", "help"]) await runCommand(c, [], env);
  assert.equal(calls.filter((c) => c[0] === "card").length, 4);
}));

test("commands: autoswitch toggle / on / off persist", withState(async (state) => {
  const { env, calls } = makeEnv(state);
  await runCommand("autoswitch-off", [], env);
  assert.equal(loadState().settings.autoswitch, false);
  await runCommand("autoswitch", [], env); // toggle
  assert.equal(loadState().settings.autoswitch, true);
  await runCommand("autoswitch", ["off"], env);
  assert.equal(loadState().settings.autoswitch, false);
  await runCommand("autoswitch-on", [], env);
  assert.equal(loadState().settings.autoswitch, true);
  assert.ok(calls.some((c) => c[0] === "toast" && /autoswitch on/.test(c[1])));
}));

test("commands: /switch dispatches with fuzzy match", withState(async (state) => {
  const { env, calls } = makeEnv(state);
  await runCommand("switch", ["wor"], env);
  assert.ok(calls.some((c) => c[0] === "switchTo" && c[1] === "work"));
}));

test("commands: /switch with no name opens a picker (active account disabled)", withState(async (state) => {
  const { env, calls } = makeEnv(state, { pick: [(items) => {
    assert.equal(items.find((i) => i.value.name === "personal").disabled, true);
    return items.find((i) => i.value.name === "work").value;
  }] });
  await runCommand("switch", [], env);
  assert.ok(calls.some((c) => c[0] === "pick"));
  assert.ok(calls.some((c) => c[0] === "switchTo" && c[1] === "work"));
}));

test("commands: /switch unknown name falls back to the picker; esc = nothing", withState(async (state) => {
  const { env, calls } = makeEnv(state, { pick: [null] });
  await runCommand("switch", ["nope"], env);
  assert.ok(calls.some((c) => c[0] === "toast" && /no account matches/.test(c[1])));
  assert.ok(!calls.some((c) => c[0] === "switchTo"));
}));

test("commands: /switch to the active account is a no-op", withState(async (state) => {
  const { env, calls } = makeEnv(state);
  await runCommand("switch", ["personal"], env);
  assert.ok(!calls.some((c) => c[0] === "switchTo"));
}));

test("commands: /usage shows a card then forwards to agy", withState(async (state) => {
  const { env, calls } = makeEnv(state);
  state.settings.forwardUsageToAgy = true;
  await runCommand("usage", [], env);
  assert.deepEqual(calls.map((c) => c[0]).slice(0, 2), ["card", "forwardToAgy"]);
  assert.ok(calls.some((c) => c[0] === "forwardToAgy" && c[1] === "/usage\r"));
}));

test("commands: /remove asks first, refuses the active account", withState(async (state) => {
  const { env, calls } = makeEnv(state, { confirm: [false, true] });
  await runCommand("remove", ["personal"], env);
  assert.ok(!calls.some((c) => c[0] === "removeAccount"));
  await runCommand("remove", ["work"], env); // confirm → false
  assert.ok(!calls.some((c) => c[0] === "removeAccount"));
  await runCommand("remove", ["work"], env); // confirm → true
  assert.ok(calls.some((c) => c[0] === "removeAccount" && c[1] === "work"));
}));

test("commands: /rename validates and saves", withState(async (state) => {
  const { env, calls } = makeEnv(state, { prompt: ["personal", "day-job"] });
  await runCommand("rename", ["work"], env); // taken
  assert.ok(calls.some((c) => c[0] === "invalid"));
  await runCommand("rename", ["work"], env);
  assert.ok(loadState().accounts.some((a) => a.name === "day-job"));
}));

test("commands: /config, /handoff, /quit, unknown", withState(async (state) => {
  const { env, calls } = makeEnv(state);
  await runCommand("config", [], env);
  await runCommand("handoff", [], env);
  await runCommand("quit", [], env);
  await runCommand("frobnicate", [], env);
  const kinds = calls.map((c) => c[0]);
  for (const k of ["toggles", "writeHandoff", "quit"]) assert.ok(kinds.includes(k), k);
  assert.ok(calls.some((c) => c[0] === "toast" && /no \/frobnicate/.test(c[1])));
}));
