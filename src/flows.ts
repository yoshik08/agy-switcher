/* Guided flows: switching and adding accounts.
 *
 * Switch: a progress overlay ticks through quit → keyring → relaunch, then a
 * one-line record lands in the transcript and agy resumes underneath.
 * Add: agy steps aside, the real terminal goes to `agy auth login`, then we
 * take the screen back, ask for a name in a dialog, and resume agy.
 */
import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { Account, State } from "./types";
import { Screen } from "./screen";
import { PtyHost } from "./pty_host";
import { OverlayHost } from "./overlay";
import { activate, activeAccount, pickNextAccount, registerAccount } from "./accounts";
import { findVaultOwner, getActiveToken, setActiveToken } from "./keyring";
import { Progress, TextInput, confirm } from "./widgets";
import { COPY, badc, bold, faint, good, gradient, muted, pick, warnc } from "./style";
import { ToastKind, record } from "./ui";

export interface FlowContext {
  screen: Screen;
  pty: PtyHost;
  overlay: OverlayHost;
  state: State;
  cwd: string;
  recentOutput(): string;
  conversationId(): string | null;
  /** Spawn agy with extra args; false (and a record printed) if it failed. */
  spawnAgy(extraArgs: string[]): boolean;
  toast(text: string, kind?: ToastKind, ms?: number): void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function resumeArgs(state: State, conversationId: string | null): string[] {
  const s = state.settings;
  if (s.preferConversationId && conversationId) return ["--conversation", conversationId];
  return s.resumeArgs.length > 0 ? s.resumeArgs : ["-c"];
}

/* ---------------------------------------------------------- switch flow */

export async function switchFlow(
  ctx: FlowContext,
  target: Account | null,
  reason: string,
  signal?: string
): Promise<boolean> {
  const { state, pty, overlay, screen } = ctx;
  const prev = activeAccount(state);
  const next = target ?? pickNextAccount(state);

  if (!next) {
    ctx.toast(
      signal
        ? `${prev?.name ?? "this account"} is out of quota and there's no other account — /add one`
        : "no other account to switch to — /add one",
      "bad",
      15000
    );
    return false;
  }

  const prevName = prev?.name ?? "?";
  const title = signal
    ? `${warnc("▲")} ${bold(prevName)} ${pick(COPY.limitQuips)} ${muted(`(${signal})`)}`
    : `${gradient("✦")} switching ${bold(prevName)} → ${bold(next.name)}`;
  const args = resumeArgs(state, ctx.conversationId());
  const prog = new Progress(
    title,
    [`quit agy on ${prevName}`, `put ${next.name}'s token in agy's keyring slot`, `relaunch agy ${args.join(" ")}`],
    pick(COPY.switchVerbs)
  );
  const started = Date.now();
  void overlay.open(prog);

  try {
    let handoff: string | null = null;
    if (state.settings.handoffEnabled) handoff = writeHandoffFile(ctx, prev, next, signal ?? reason);
    prog.at(0);
    await pty.terminate();
    prog.at(1);
    await activate(state, next, ctx.cwd);
    prog.at(2);
    // Let the panel be seen — a switch that flashes by feels like a glitch.
    const shown = Date.now() - started;
    if (shown < 900) await sleep(900 - shown);
    prog.finish("done");
    overlay.redraw();
    await sleep(250);
    await overlay.closeNow();

    const details = [
      muted(signal ? `${prevName} hit ${signal} · resuming with agy ${args.join(" ")}` : `${reason} · resuming with agy ${args.join(" ")}`),
    ];
    if (handoff) details.push(muted(`snapshot → ${path.basename(handoff)}`));
    await screen.printBlock(["", ...record(`switched ${bold(prevName)} → ${gradient(next.name)}`, details), ""]);
    if (!ctx.spawnAgy(args)) return false;
    if (state.settings.injectContinuePrompt && state.settings.continuePromptText.trim()) {
      setTimeout(() => pty.write(state.settings.continuePromptText.trim() + "\r"), 1500);
    }
    ctx.toast(`now on ${next.name} ✦`, "ok", 5000);
    return true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    prog.finish("fail");
    prog.note = msg;
    overlay.redraw();
    await sleep(1800);
    await overlay.closeNow();
    await screen.printBlock(["", ...record(badc("switch failed"), [muted(msg)], badc("✗")), ""]);
    if (!pty.alive) {
      if (ctx.spawnAgy(resumeArgs(state, ctx.conversationId()))) ctx.toast(`still on ${prevName} — agy relaunched`, "warn", 8000);
    }
    return false;
  }
}

/* ------------------------------------------------------------- add flow */

/** Run a program on the real terminal; resolves when it exits. */
function runInherit(bin: string, args: string[]): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (v: { ok: boolean; error?: string }) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    // Ctrl+C belongs to the login, not to us.
    const ignore = () => undefined;
    process.on("SIGINT", ignore);
    const cleanup = () => process.off("SIGINT", ignore);
    try {
      const child = spawn(bin, args, { stdio: "inherit" });
      child.on("error", (e) => {
        cleanup();
        settle({ ok: false, error: e.message });
      });
      child.on("exit", (code, sig) => {
        cleanup();
        if (code === 0) settle({ ok: true });
        else settle({ ok: false, error: code === null ? `stopped by ${sig}` : `exit code ${code}` });
      });
    } catch (e) {
      cleanup();
      settle({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}

export function suggestName(email: string | null, taken: string[]): string {
  let base = (email?.split("@")[0] ?? "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!base) base = taken.length === 0 ? "personal" : "work";
  let n = base;
  for (let i = 2; taken.some((t) => t.toLowerCase() === n); i++) n = `${base}${i}`;
  return n;
}

export async function addFlow(ctx: FlowContext): Promise<void> {
  const { state, pty, overlay, screen } = ctx;
  const sessionRunning = pty.alive;
  const cmd = state.settings.loginCommand;
  const cmdText = `agy ${cmd.join(" ")}`;

  if (sessionRunning) {
    const go = await overlay.open(
      confirm(
        `${gradient("✦")} add a google account`,
        [
          `This hands the terminal to ${bold(cmdText)} for a browser login.`,
          muted("agy steps aside meanwhile and resumes right where it was (agy -c)."),
        ],
        "Let's do it",
        "Not now"
      )
    );
    if (!go) {
      ctx.toast("no worries — agy left running", "info");
      return;
    }
  }

  const prevToken = await getActiveToken().catch(() => null);
  let resumeOn: string[] = resumeArgs(state, ctx.conversationId());
  let restored = false;
  const restorePrev = async () => {
    if (prevToken && !restored) {
      restored = true;
      await setActiveToken(prevToken).catch(() => undefined);
    }
  };

  try {
    if (sessionRunning) await pty.terminate();
    await overlay.closeNow();
    await screen.printBlock([
      "",
      ...record(`adding a google account`, [
        muted(`running ${cmdText} — finish signing in in your browser`),
        faint("(this is agy's own login, running in your real terminal)"),
      ]),
      "",
    ]);
    await screen.suspend();
    const res = await runInherit(state.settings.agyPath, cmd);
    await screen.resume();

    if (!res.ok) {
      await restorePrev();
      await screen.printBlock(
        record(badc(`${cmdText} didn't finish`), [
          muted(`${res.error ?? "unknown error"} · nothing was stored`),
          faint(`wrong login command? set "loginCommand" in ~/.config/geminiswitcher/state.json`),
        ], badc("✗"))
      );
      return;
    }

    const captured = await getActiveToken().catch(() => null);
    if (!captured) {
      await restorePrev();
      await screen.printBlock(record(badc("login finished, but no credential showed up in the keyring"), [muted("nothing was stored")], badc("✗")));
      return;
    }

    const dup = await findVaultOwner(captured, state.accounts.map((a) => a.id)).catch(() => null);
    if (dup) {
      await restorePrev();
      const existing = state.accounts.find((a) => a.id === dup);
      await screen.printBlock(record(warnc(`that google account is already here as "${existing?.name ?? dup}"`), [muted("nothing changed")], warnc("▲")));
      return;
    }

    // Peek at the email before naming (registerAccount does the real parse).
    const probe = await registerProbe(captured);
    const suggestion = suggestName(probe, state.accounts.map((a) => a.name));
    const name = await overlay.open(
      new TextInput({
        title: `${gradient("✦")} name this account`,
        message: [
          `${good("✓")} signed in${probe ? ` as ${bold(probe)}` : ""}`,
          muted("what should we call it? (used in /switch <name>)"),
        ],
        placeholder: suggestion,
        validate: (v) =>
          state.accounts.some((a) => a.name.toLowerCase() === v.toLowerCase())
            ? `"${v}" is taken`
            : /\s/.test(v)
              ? "no spaces, please"
              : null,
      })
    );
    if (!name) {
      await overlay.closeNow();
      await restorePrev();
      await screen.printBlock(record(muted("adding cancelled — nothing was stored")));
      return;
    }

    const account = await registerAccount(state, name, captured);
    let switched = false;
    if (state.accounts.length === 1 || !prevToken) {
      await activate(state, account, ctx.cwd);
      switched = true;
    } else {
      const go = await overlay.open(
        confirm(`${gradient("✦")} ${bold(account.name)} is ready`, [`Switch to ${bold(account.name)} now, or stay where you were?`], `Switch to ${account.name}`, "Stay put")
      );
      if (go) {
        await activate(state, account, ctx.cwd);
        switched = true;
        resumeOn = resumeArgs(state, ctx.conversationId());
      } else {
        await restorePrev();
      }
    }
    await overlay.closeNow();
    await screen.printBlock([
      ...record(`added ${gradient(account.name)}${account.email ? muted(` <${account.email}>`) : ""}`, [
        muted(switched ? `active now · token stored in the OS keyring` : `stored in the OS keyring · /switch ${account.name} when you want it`),
      ]),
      "",
    ]);
    ctx.toast(switched ? `welcome aboard, ${account.name} ✦` : `${account.name} is on the bench, ready`, "ok", 5000);
  } catch (e) {
    await overlay.closeNow();
    await restorePrev();
    await screen.printBlock(record(badc("adding failed"), [muted(e instanceof Error ? e.message : String(e))], badc("✗")));
  } finally {
    if (sessionRunning && !pty.alive) ctx.spawnAgy(resumeOn);
  }
}

async function registerProbe(token: string): Promise<string | null> {
  // Reuse the account module's parser without storing anything.
  const { extractEmail } = await import("./accounts");
  return extractEmail(token);
}

/* --------------------------------------------------------------- handoff */

export function writeHandoffFile(
  ctx: Pick<FlowContext, "cwd" | "recentOutput" | "conversationId">,
  from: Account | null,
  to: Account,
  reason: string
): string {
  const file = path.join(ctx.cwd, "handoff.md");
  const tail = ctx
    .recentOutput()
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07]*\x07/g, "")
    .slice(-4000);
  const body = [
    "# geminiswitcher handoff",
    "",
    `- when: ${new Date().toISOString()}`,
    `- from: ${from ? `${from.name}${from.email ? ` <${from.email}>` : ""}` : "unknown"}`,
    `- to: ${to.name}${to.email ? ` <${to.email}>` : ""}`,
    `- reason: ${reason}`,
    `- conversation: ${ctx.conversationId() ?? "not captured"}`,
    "- resume: run `geminiswitcher` (it relaunches `agy -c`)",
    "",
    "## recent output tail (may be incomplete)",
    "",
    "```",
    tail.trim(),
    "```",
    "",
  ].join("\n");
  fs.writeFileSync(file, body);
  return file;
}
