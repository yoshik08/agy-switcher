/* Account management: metadata in state.json, tokens in the OS keyring vault,
 * plus per-directory account memory.
 */
import * as crypto from "crypto";
import { Account, State } from "./types";
import { saveState } from "./store";
import {
  deleteVaultToken,
  getActiveToken,
  getVaultToken,
  setActiveToken,
  setVaultToken,
} from "./keyring";

export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return s || "account";
}

export function newAccountId(name: string): string {
  return `${slugify(name)}-${crypto.randomBytes(3).toString("hex")}`;
}

export function getAccount(state: State, id: string): Account | undefined {
  return state.accounts.find((a) => a.id === id);
}

export function activeAccount(state: State): Account | null {
  if (!state.activeAccountId) return null;
  return getAccount(state, state.activeAccountId) ?? null;
}

export function findAccounts(state: State, query: string): Account[] {
  const q = query.toLowerCase();
  // An exact name / email / id wins, so "work" isn't ambiguous next to "work2".
  const exact = state.accounts.filter(
    (a) => a.name.toLowerCase() === q || (a.email ?? "").toLowerCase() === q || a.id === query
  );
  if (exact.length > 0) return exact;
  return state.accounts.filter(
    (a) =>
      a.name.toLowerCase().includes(q) ||
      (a.email ?? "").toLowerCase().includes(q) ||
      a.id.toLowerCase().startsWith(q)
  );
}

/**
 * Make `account` the active one: copy its vault token into the agy keyring slot.
 */
export async function activate(state: State, account: Account, dir?: string): Promise<void> {
  const token = await getVaultToken(account.id);
  if (!token) {
    throw new Error(
      `No stored credential for "${account.name}" in the OS keyring vault. Re-add it with /add.`
    );
  }
  await setActiveToken(token);
  account.lastUsed = new Date().toISOString();
  state.activeAccountId = account.id;
  if (dir && state.settings.rememberDirAccount) {
    state.dirPrefs[dir] = { accountId: account.id, updatedAt: new Date().toISOString() };
  }
  saveState(state);
}

export async function removeAccount(state: State, account: Account): Promise<void> {
  if (state.activeAccountId === account.id) {
    throw new Error(`"${account.name}" is the active account — /switch away from it first.`);
  }
  await deleteVaultToken(account.id);
  state.accounts = state.accounts.filter((a) => a.id !== account.id);
  for (const [dir, pref] of Object.entries(state.dirPrefs)) {
    if (pref.accountId === account.id) delete state.dirPrefs[dir];
  }
  saveState(state);
}

export async function registerAccount(
  state: State,
  name: string,
  token: string
): Promise<Account> {
  const now = new Date().toISOString();
  const account: Account = {
    id: newAccountId(name),
    name: name.trim() || "account",
    email: extractEmail(token),
    plan: null,
    addedAt: now,
    lastUsed: null,
    lastQuota: null,
  };
  await setVaultToken(account.id, token);
  state.accounts.push(account);
  saveState(state);
  return account;
}

/** Least-recently-used account excluding the current one. */
export function pickNextAccount(state: State): Account | null {
  const current = state.activeAccountId;
  const others = state.accounts.filter((a) => a.id !== current);
  if (others.length === 0) return null;
  others.sort((a, b) => {
    const ta = a.lastUsed ?? a.addedAt;
    const tb = b.lastUsed ?? b.addedAt;
    return ta.localeCompare(tb);
  });
  return others[0];
}

/** Account remembered for a directory, if it still exists. */
export function dirAccount(state: State, dir: string): Account | null {
  if (!state.settings.rememberDirAccount) return null;
  const pref = state.dirPrefs[dir];
  if (!pref) return null;
  return getAccount(state, pref.accountId) ?? null;
}

/** Ensure the active slot holds the active account's token (repairs drift). */
export async function ensureActiveSlot(state: State): Promise<"ok" | "refreshed" | "missing" | "none"> {
  const acct = activeAccount(state);
  if (!acct) return "none";
  const vault = await getVaultToken(acct.id);
  if (!vault) return "missing";
  const slot = await getActiveToken();
  if (slot !== vault) {
    await setActiveToken(vault);
    return "refreshed";
  }
  return "ok";
}

export function extractEmail(token: string): string | null {
  const t = token.trim();
  if (t.startsWith("{")) {
    try {
      const obj = JSON.parse(t) as Record<string, unknown>;
      const candidates = [
        obj.email,
        obj.user_email,
        (obj.user as Record<string, unknown> | undefined)?.email,
        (obj.profile as Record<string, unknown> | undefined)?.email,
      ];
      for (const c of candidates) {
        if (typeof c === "string" && c.includes("@")) return c;
      }
    } catch {
      /* not JSON */
    }
  }
  const parts = t.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(
        Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")
      ) as Record<string, unknown>;
      if (typeof payload.email === "string" && payload.email.includes("@")) return payload.email;
    } catch {
      /* not a JWT */
    }
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return t;
  return null;
}
