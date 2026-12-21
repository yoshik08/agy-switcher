/* OS keyring access via keytar.
 *
 * Two namespaces:
 *  - ACTIVE slot: service="gemini", account="antigravity" — the single slot agy reads.
 *  - VAULT:       service="geminiswitcher", account="account:<id>" — one entry per account.
 *
 * Tokens are opaque strings: whatever agy stored is copied verbatim.
 */
import { ACTIVE_ACCOUNT, ACTIVE_SERVICE, VAULT_SERVICE, vaultKey } from "./config";

let keytar: typeof import("keytar") | null = null;
let loadError: string | null = null;

function lib(): typeof import("keytar") {
  if (keytar) return keytar;
  if (loadError) throw new Error(loadError);
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    keytar = require("keytar") as typeof import("keytar");
    return keytar;
  } catch (e) {
    loadError =
      "Could not load the OS keyring module (keytar). " +
      "On Linux you may need libsecret / gnome-keyring running; " +
      "reinstall with: npm install -g geminiswitcher. " +
      `Underlying error: ${(e as Error).message}`;
    throw new Error(loadError);
  }
}

function friendly(e: unknown, what: string): Error {
  const msg = e instanceof Error ? e.message : String(e);
  return new Error(
    `Keyring ${what} failed: ${msg}. ` +
      `On headless Linux, ensure a Secret Service provider (gnome-keyring / kwallet) is available.`
  );
}

export async function getActiveToken(): Promise<string | null> {
  try {
    return await lib().getPassword(ACTIVE_SERVICE, ACTIVE_ACCOUNT);
  } catch (e) {
    throw friendly(e, "read (gemini/antigravity)");
  }
}

export async function setActiveToken(token: string): Promise<void> {
  try {
    await lib().setPassword(ACTIVE_SERVICE, ACTIVE_ACCOUNT, token);
  } catch (e) {
    throw friendly(e, "write (gemini/antigravity)");
  }
}

export async function getVaultToken(accountId: string): Promise<string | null> {
  try {
    return await lib().getPassword(VAULT_SERVICE, vaultKey(accountId));
  } catch (e) {
    throw friendly(e, `read (vault ${accountId})`);
  }
}

export async function setVaultToken(accountId: string, token: string): Promise<void> {
  try {
    await lib().setPassword(VAULT_SERVICE, vaultKey(accountId), token);
  } catch (e) {
    throw friendly(e, `write (vault ${accountId})`);
  }
}

export async function deleteVaultToken(accountId: string): Promise<void> {
  try {
    await lib().deletePassword(VAULT_SERVICE, vaultKey(accountId));
  } catch (e) {
    if (!/not found/i.test(e instanceof Error ? e.message : String(e))) {
      throw friendly(e, `delete (vault ${accountId})`);
    }
  }
}

export async function findVaultOwner(
  token: string,
  accountIds: string[]
): Promise<string | null> {
  for (const id of accountIds) {
    const t = await getVaultToken(id);
    if (t !== null && t === token) return id;
  }
  return null;
}

/** The caller must stop the session if the active slot is no longer known. */
export class LoginRestoreError extends Error {}

/** Borrow agy's single slot only for the duration of the login subprocess. */
export async function captureLogin(login: () => Promise<void>): Promise<string> {
  const previous = await getActiveToken();
  try {
    await login();
    const captured = await getActiveToken();
    if (!captured) throw new Error("Login finished but no credential appeared in the keyring.");
    return captured;
  } finally {
    try {
      if (previous === null) {
        await lib().deletePassword(ACTIVE_SERVICE, ACTIVE_ACCOUNT);
      } else {
        await setActiveToken(previous);
      }
      if ((await getActiveToken()) !== previous) throw new Error("keyring verification failed");
    } catch {
      throw new LoginRestoreError("Could not restore the original keyring slot. Stopping session. Check agy login --status before restarting.");
    }
  }
}
