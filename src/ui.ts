/* Building blocks rendered by the app: status bar, welcome card, account
 * rows, help, transcript records, plus plain console output for the
 * non-session CLI paths (--add, --help, first run).
 */
import * as os from "os";
import { Account, State } from "./types";
import {
  COPY,
  accent,
  badc,
  bold,
  box,
  elapsed,
  faint,
  fit,
  good,
  gradient,
  meter,
  muted,
  pick,
  quotaPct,
  relTime,
  spinnerFrame,
  truncate,
  warnc,
  width,
  wordmark,
} from "./style";

export function tildify(p: string): string {
  const home = os.homedir();
  return home && p.startsWith(home) ? "~" + p.slice(home.length) : p;
}

export function shortPlan(plan: string | null): string | null {
  return plan ? plan.replace(/^(google\s*)?ai\s*/i, "") : null;
}

export function isFresh(iso: string | null | undefined, ms = 6 * 3600_000): boolean {
  return !!iso && Date.now() - new Date(iso).getTime() < ms;
}

/** "personal <p@gmail.com> · AI Pro" */
export function accountLabel(a: Account, opts: { email?: boolean } = {}): string {
  const email = opts.email !== false && a.email ? muted(` <${a.email}>`) : "";
  const plan = a.plan ? muted(` · ${a.plan}`) : "";
  return `${bold(a.name)}${email}${plan}`;
}

/** Quota as a meter if it's a percentage we saw recently. */
export function quotaCell(a: Account): string {
  if (!a.lastQuota) return faint("not seen yet");
  const pct = quotaPct(a.lastQuota.text);
  const age = faint(` ${relTime(a.lastQuota.at)}`);
  if (pct === null) return muted(a.lastQuota.text) + age;
  const stale = !isFresh(a.lastQuota.at);
  return `${stale ? faint("▱▱▱▱▱▱") : meter(pct)} ${stale ? faint(`${pct}%`) : `${pct}%`}${age}`;
}

/* ------------------------------------------------------------- status bar */

export type ToastKind = "info" | "ok" | "warn" | "bad" | "busy";

export interface StatusInput {
  state: State;
  cols: number;
  toast?: { kind: ToastKind; text: string } | null;
  tick?: number;
}

const TOAST_ICON: Record<ToastKind, (tick: number) => string> = {
  info: () => accent("✦"),
  ok: () => good("✓"),
  warn: () => warnc("▲"),
  bad: () => badc("✗"),
  busy: (t) => spinnerFrame(t),
};

/** One-line status bar that always fits `cols` exactly (never wraps). */
export function statusBar({ state, cols, toast, tick = 0 }: StatusInput): string {
  const acct = state.accounts.find((a) => a.id === state.activeAccountId) ?? null;
  const auto = state.settings.autoswitch;
  const right = `${auto ? good("⇄ auto") : faint("⇄ manual")}${faint(" · ")}${muted("/ commands")}`;
  const rightShort = auto ? good("⇄") : faint("⇄");

  let left: string;
  if (toast) {
    const icon = TOAST_ICON[toast.kind](tick);
    const color = toast.kind === "bad" ? badc : toast.kind === "warn" ? warnc : toast.kind === "ok" ? good : (s: string) => s;
    left = `${icon} ${color(toast.text)}`;
  } else if (acct) {
    const plan = shortPlan(acct.plan);
    const pct = acct.lastQuota && isFresh(acct.lastQuota.at) ? quotaPct(acct.lastQuota.text) : null;
    left =
      `${gradient("✦")} ${bold(acct.name)}` +
      (plan ? muted(` · ${plan}`) : "") +
      (pct !== null ? ` ${faint("·")} ${meter(pct, 5)} ${muted(pct + "%")}` : "");
  } else {
    left = `${gradient("✦")} ${muted("no account")}`;
  }

  const avail = cols - 1; // keep the last column free: no pending-wrap surprises
  const lw = width(left);
  if (lw + 2 + width(right) <= avail) return " " + left + " ".repeat(avail - 1 - lw - width(right)) + right;
  if (lw + 2 + width(rightShort) <= avail) return " " + left + " ".repeat(avail - 1 - lw - width(rightShort)) + rightShort;
  return " " + truncate(left, Math.max(1, avail - 1));
}

/* ----------------------------------------------------------- welcome card */

export function welcomeCard(opts: {
  version: string;
  cwd: string;
  account: Account;
  remembered: boolean;
  autoswitch: boolean;
  accounts: number;
  cols: number;
  tip?: string;
}): string[] {
  const w = Math.min(opts.cols, 72);
  const lines = [
    `${wordmark()} ${faint("v" + opts.version)}`,
    muted("one terminal · many google accounts · zero logouts"),
    "",
    `${faint(fit("cwd", 12))}${tildify(opts.cwd)}`,
    `${faint(fit("account", 12))}${accountLabel(opts.account)}${opts.remembered ? faint("  (remembered here)") : ""}`,
    `${faint(fit("autoswitch", 12))}${opts.autoswitch ? good("on") + muted(" — hops accounts on hard limits") : warnc("off") + muted(" — you're driving")}`,
    `${faint(fit("accounts", 12))}${opts.accounts} ${muted(opts.accounts === 1 ? "connected · /add another to enable hopping" : "connected")}`,
  ];
  const out = box(lines, w);
  out.push(`${faint(" ※ tip:")} ${muted(opts.tip ?? pick(COPY.tips))}`);
  out.push("");
  return out;
}

/* ------------------------------------------------------------ account rows */

export function accountRows(state: State, w: number): string[] {
  if (state.accounts.length === 0) return [muted("no accounts yet — /add connects one")];
  const nameW = Math.min(18, Math.max(...state.accounts.map((a) => width(a.name))) + 2);
  const emailW = Math.min(28, Math.max(6, ...state.accounts.map((a) => width(a.email ?? "")))) + 2;
  const planW = 9;
  return state.accounts.map((a) => {
    const active = a.id === state.activeAccountId;
    const dot = active ? gradient("●") : faint("○");
    const name = fit(a.name, nameW);
    const row =
      `${dot} ${active ? bold(name) : name}` +
      muted(fit(a.email ?? "—", emailW)) +
      fit(shortPlan(a.plan) ? `AI ${shortPlan(a.plan)}` : faint("plan ?"), planW) +
      fit(quotaCell(a), 24) +
      "  " +
      faint(a.lastUsed ? `used ${relTime(a.lastUsed)}` : "never used");
    return truncate(row, w);
  });
}

export function accountsCard(state: State, w: number): string[] {
  const rows = accountRows(state, w - 4);
  const n = state.accounts.length;
  return [
    ...rows,
    "",
    faint(
      `${n} account${n === 1 ? "" : "s"} · quota is what agy last printed, not a billing api · /switch to hop`
    ),
  ];
}

/* ---------------------------------------------------------------- help */

export function helpLines(cmds: Array<{ usage: string; description: string; hidden?: boolean }>): string[] {
  const w = Math.max(...cmds.map((c) => width(c.usage))) + 3;
  return [
    bold("commands") + muted("  — agy never sees these"),
    ...cmds.filter((c) => !c.hidden).map((c) => `  ${accent(fit(c.usage, w))}${muted(c.description)}`),
    "",
    bold("keys"),
    `  ${accent(fit("/", w))}${muted("open commands (on an empty agy prompt)")}`,
    `  ${accent(fit("ctrl+g", w))}${muted("open commands from anywhere")}`,
    `  ${accent(fit("esc", w))}${muted("close whatever geminiswitcher is showing")}`,
    `  ${accent(fit("tab", w))}${muted("complete command / account names")}`,
    "",
    bold("autoswitch"),
    muted("  on a hard limit (RESOURCE_EXHAUSTED, 429 + quota language) the least-recently"),
    muted("  used account's token goes into agy's keyring slot and agy relaunches with -c."),
    muted("  off = nothing automatic, ever. no switches, no handoff.md."),
  ];
}

/* ---------------------------------------------------- transcript records */

/** "✦ headline" + "  ⎿  detail" lines, Claude-Code-ish. */
export function record(headline: string, details: string[] = [], icon = gradient("✦")): string[] {
  return [
    `${icon} ${headline}`,
    ...details.map((d, i) => `${faint(i === 0 ? "  ⎿  " : "     ")}${d}`),
  ];
}

export function goodbye(opts: { elapsedMs: number; switches: number; accounts: number; cols: number }): string[] {
  const bits = [
    `${elapsed(opts.elapsedMs)} session`,
    `${opts.switches} switch${opts.switches === 1 ? "" : "es"}`,
    `${opts.accounts} account${opts.accounts === 1 ? "" : "s"}`,
  ];
  return record(`${gradient("geminiswitcher")} ${muted("signing off")}`, [
    muted(bits.join(" · ")),
    gradient(pick(COPY.signoffs)),
  ]);
}

/* ---------------------------------------------------------- plain console */

/* For the paths where no session is running (--add, first run, errors). */
export const cli = {
  info: (m: string) => process.stdout.write(`${gradient("✦")} ${m}\n`),
  ok: (m: string) => process.stdout.write(`${good("✓")} ${m}\n`),
  warn: (m: string) => process.stdout.write(`${warnc("▲")} ${m}\n`),
  err: (m: string) => process.stderr.write(`${badc("✗")} ${m}\n`),
  line: (m = "") => process.stdout.write(m + "\n"),
};
