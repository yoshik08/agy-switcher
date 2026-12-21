/* Tests for accounts.ts helpers and store.ts v2 roundtrip. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { slugify, findAccounts, pickNextAccount, dirAccount } = require("../dist/accounts.js");

function mkAccount(id, name, lastUsed) {
  return { id, name, email: null, plan: null, addedAt: "2026-01-01T00:00:00.000Z", lastUsed, lastQuota: null };
}

test("slugify", () => {
  assert.equal(slugify("My Work Account!"), "my-work-account");
  assert.equal(slugify("!!!"), "account");
});

test("findAccounts: fuzzy match", () => {
  const state = { accounts: [mkAccount("a1", "personal", null), mkAccount("b2", "work", null)] };
  assert.equal(findAccounts(state, "pers").length, 1);
  assert.equal(findAccounts(state, "WORK")[0].name, "work");
  assert.equal(findAccounts(state, "zzz").length, 0);
});

test("pickNextAccount: least recently used, excludes current", () => {
  const state = {
    activeAccountId: "a1",
    accounts: [
      mkAccount("a1", "personal", "2026-10-01T00:00:00.000Z"),
      mkAccount("b2", "work", "2026-09-01T00:00:00.000Z"),
      mkAccount("c3", "side", "2026-09-15T00:00:00.000Z"),
    ],
  };
  assert.equal(pickNextAccount(state).id, "b2");
});

test("pickNextAccount: none available", () => {
  const state = { activeAccountId: "a1", accounts: [mkAccount("a1", "personal", null)] };
  assert.equal(pickNextAccount(state), null);
});

test("dirAccount: remembered per directory", () => {
  const state = {
    settings: { rememberDirAccount: true },
    accounts: [mkAccount("a1", "personal", null), mkAccount("b2", "work", null)],
    dirPrefs: { "/proj/foo": { accountId: "b2", updatedAt: "2026-10-01T00:00:00.000Z" } },
  };
  assert.equal(dirAccount(state, "/proj/foo").id, "b2");
  assert.equal(dirAccount(state, "/proj/other"), null);
  state.settings.rememberDirAccount = false;
  assert.equal(dirAccount(state, "/proj/foo"), null);
});

test("store: v2 save/load roundtrip", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsw-test-"));
  process.env.GEMINISWITCHER_DIR = dir;
  try {
    const { loadState, saveState } = require("../dist/store.js");
    const s = loadState();
    assert.equal(s.version, 2);
    assert.equal(s.accounts.length, 0);
    assert.equal(s.settings.autoswitch, true);
    assert.deepEqual(s.settings.loginCommand, ["login"]);
    assert.deepEqual(s.dirPrefs, {});
    s.accounts.push(mkAccount("x1", "testy", null));
    s.settings.autoswitch = false;
    s.dirPrefs["/tmp/x"] = { accountId: "x1", updatedAt: "2026-10-11T00:00:00.000Z" };
    saveState(s);
    const s2 = loadState();
    assert.equal(s2.accounts.length, 1);
    assert.equal(s2.settings.autoswitch, false);
    assert.equal(s2.dirPrefs["/tmp/x"].accountId, "x1");
    const mode = fs.statSync(path.join(dir, "state.json")).mode & 0o777;
    assert.equal(mode, 0o600);
  } finally {
    delete process.env.GEMINISWITCHER_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findAccounts: exact name beats prefix matches", () => {
  const state = { accounts: [mkAccount("a1", "work", null), mkAccount("b2", "work2", null)] };
  const m = findAccounts(state, "work");
  assert.equal(m.length, 1);
  assert.equal(m[0].id, "a1");
});

test("store: migrate only the old default once and preserve custom login arguments", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gsw-migrate-"));
  const previous = process.env.GEMINISWITCHER_DIR;
  process.env.GEMINISWITCHER_DIR = dir;
  try {
    const { loadState, saveState } = require("../dist/store.js");
    const seed = (loginCommand) => fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ settings: { loginCommand } }));
    seed(["login", "--no-browser"]);
    assert.deepEqual(loadState().settings.loginCommand, ["login", "--no-browser"]);
    seed(["auth", "login"]);
    const state = loadState();
    assert.deepEqual(state.settings.loginCommand, ["login"]);
    saveState(state);
    const legacy = loadState();
    legacy.settings.loginCommand = ["auth", "login"];
    saveState(legacy);
    assert.deepEqual(loadState().settings.loginCommand, ["auth", "login"]);
  } finally {
    if (previous === undefined) delete process.env.GEMINISWITCHER_DIR;
    else process.env.GEMINISWITCHER_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
