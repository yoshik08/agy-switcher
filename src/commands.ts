/* Slash commands: the registry (drives the palette + help) and their
 * implementations. Commands run in geminiswitcher — agy never sees them.
 * Everything interactive goes through env.ui (overlays), never stdout.
 */
import { Account, State } from "./types";
import { ArgChoice, PaletteCommand, PickItem, PickerOpts, TextInputOpts, Toggle } from "./widgets";
import { activeAccount, findAccounts } from "./accounts";
import { accent, bold, faint, gradient, muted, relTime, warnc } from "./style";
import { ToastKind, accountsCard, helpLines, shortPlan } from "./ui";

export interface Ui {
  pick<T>(opts: PickerOpts<T>): Promise<T | null>;
  confirm(title: string, message: string[], yes?: string, no?: string): Promise<boolean>;
  prompt(opts: TextInputOpts): Promise<string | null>;
  card(title: string, lines: string[]): Promise<void>;
  toggles(title: string, items: Toggle[]): Promise<void>;
  toast(text: string, kind?: ToastKind, ms?: number): void;
  /** Usable inner width for card content. */
  readonly width: number;
}

export interface CmdEnv {
  state: State;
  ui: Ui;
  switchTo(account: Account, reason: string): Promise<void>;
  addAccount(): Promise<void>;
  removeAccount(account: Account): Promise<void>;
  setAutoswitch(on: boolean): void;
  writeHandoff(reason: string): string | null;
  /** Type text into agy. False if agy's prompt isn't empty / agy isn't running. */
  forwardToAgy(text: string): boolean;
  save(): void;
  sessionLines(): string[];
  quit(): Promise<void>;
}

/* ---------------------------------------------------------------- helpers */

function accountChoices(state: State, partial: string): ArgChoice[] {
  // The active account goes last: it's never where you want to go.
  const ordered = [...state.accounts].sort(
    (a, b) => Number(a.id === state.activeAccountId) - Number(b.id === state.activeAccountId)
  );
  return ordered
    .filter((a) => {
      const q = partial.toLowerCase();
      return !q || a.name.toLowerCase().startsWith(q) || (a.email ?? "").toLowerCase().startsWith(q);
    })
    .map((a) => ({
      value: a.name,
      label: (a.id === state.activeAccountId ? "● " : "  ") + a.name,
      detail: [a.email, shortPlan(a.plan) && `AI ${shortPlan(a.plan)}`, a.id === state.activeAccountId ? "active" : null]
        .filter(Boolean)
        .join(" · "),
    }));
}

function accountItems(state: State, opts: { disableActive?: string } = {}): PickItem<Account>[] {
  return state.accounts.map((a) => {
    const active = a.id === state.activeAccountId;
    return {
      label: (active ? "● " : "  ") + a.name,
      detail: [a.email ?? "email unknown", a.plan ?? null, a.lastUsed ? `used ${relTime(a.lastUsed)}` : "never used"].filter(Boolean).join(" · "),
      value: a,
      disabled: active && !!opts.disableActive,
      note: opts.disableActive,
    };
  });
}

/** Resolve an account from a typed query, falling back to a picker. */
async function chooseAccount(
  env: CmdEnv,
  title: string,
  query: string,
  opts: { disableActive?: string; verb: string }
): Promise<Account | null> {
  const { state } = env;
  if (query) {
    const matches = findAccounts(state, query);
    if (matches.length === 1) return matches[0];
    if (matches.length === 0) env.ui.toast(`no account matches "${query}" — pick one instead`, "warn");
    else {
      const items = accountItems({ ...state, accounts: matches }, opts);
      return env.ui.pick({ title, message: [muted(`"${query}" matches ${matches.length} accounts:`)], items });
    }
  }
  const items = accountItems(state, opts);
  const firstFree = Math.max(0, items.findIndex((i) => !i.disabled));
  return env.ui.pick({ title, items, initial: firstFree, footer: `↑↓ choose · ⏎ ${opts.verb} · esc cancel` });
}

/* ----------------------------------------------------------- commands */

async function cmdSwitch(env: CmdEnv, args: string[]): Promise<void> {
  const { state } = env;
  if (state.accounts.length < 2) {
    env.ui.toast("only one account so far — /add another to hop between them", "warn", 6000);
    return;
  }
  const target = await chooseAccount(env, gradient("✦ switch account"), args.join(" ").trim(), {
    disableActive: "you are here",
    verb: "switch",
  });
  if (!target) return;
  if (target.id === state.activeAccountId) {
    env.ui.toast(`already on ${target.name} — nowhere to go`, "info");
    return;
  }
  await env.switchTo(target, "manual /switch");
}

async function cmdAccounts(env: CmdEnv): Promise<void> {
  await env.ui.card(gradient("✦ accounts"), accountsCard(env.state, env.ui.width));
}

async function cmdUsage(env: CmdEnv): Promise<void> {
  await env.ui.card(gradient("✦ usage") + muted(" · as last seen in agy's output"), accountsCard(env.state, env.ui.width));
  if (env.state.settings.forwardUsageToAgy) {
    if (env.forwardToAgy("/usage\r")) env.ui.toast("asked agy for live numbers ↓", "info");
    else env.ui.toast("agy's prompt isn't empty — not sending /usage", "warn");
  }
}

async function cmdAutoswitch(env: CmdEnv, arg: string | undefined): Promise<void> {
  const a = (arg ?? "").toLowerCase();
  const on = a === "on" || a === "true" ? true : a === "off" || a === "false" ? false : !env.state.settings.autoswitch;
  env.setAutoswitch(on);
  if (on) env.ui.toast("autoswitch on — limits will hop accounts and resume", "ok", 5000);
  else env.ui.toast("autoswitch off — nothing automatic, no handoff.md, you're driving", "warn", 6000);
}

async function cmdRemove(env: CmdEnv, args: string[]): Promise<void> {
  const { state } = env;
  if (state.accounts.length === 0) {
    env.ui.toast("no accounts to remove", "info");
    return;
  }
  const target = await chooseAccount(env, warnc("▲ remove account"), args.join(" ").trim(), {
    disableActive: "active — /switch away first",
    verb: "remove",
  });
  if (!target) return;
  if (target.id === state.activeAccountId) {
    env.ui.toast(`${target.name} is active — /switch away from it first`, "warn", 5000);
    return;
  }
  const yes = await env.ui.confirm(
    warnc("▲ remove account"),
    [
      `Remove ${bold(target.name)}${target.email ? muted(` <${target.email}>`) : ""}?`,
      muted("Its token is deleted from the OS keyring vault. You can /add it again later."),
    ],
    `Yes, remove ${target.name}`,
    "No, keep it"
  );
  if (!yes) {
    env.ui.toast(`kept ${target.name}`, "info");
    return;
  }
  await env.removeAccount(target);
  env.ui.toast(`removed ${target.name} — one less hat on the rack`, "ok", 5000);
}

async function cmdRename(env: CmdEnv, args: string[]): Promise<void> {
  const { state } = env;
  if (state.accounts.length === 0) {
    env.ui.toast("no accounts to rename", "info");
    return;
  }
  const target = await chooseAccount(env, gradient("✦ rename account"), args.join(" ").trim(), { verb: "rename" });
  if (!target) return;
  const name = await env.ui.prompt({
    title: gradient("✦ rename account"),
    message: [`New name for ${bold(target.name)}${target.email ? muted(` <${target.email}>`) : ""}`],
    initial: target.name,
    validate: (v) =>
      state.accounts.some((a) => a.id !== target.id && a.name.toLowerCase() === v.toLowerCase())
        ? `"${v}" is taken`
        : /\s/.test(v)
          ? "no spaces — they make /switch <name> awkward"
          : null,
  });
  if (!name || name === target.name) return;
  const old = target.name;
  target.name = name;
  env.save();
  env.ui.toast(`${old} is now ${name}`, "ok");
}

async function cmdConfig(env: CmdEnv): Promise<void> {
  const s = env.state.settings;
  const t = (label: string, detail: string, key: "handoffEnabled" | "rememberDirAccount" | "injectContinuePrompt" | "forwardUsageToAgy" | "preferConversationId"): Toggle => ({
    label,
    detail,
    get: () => s[key],
    set: (v) => {
      s[key] = v;
      env.save();
    },
  });
  await env.ui.toggles(gradient("✦ config") + muted(" · saved as you go"), [
    {
      label: "autoswitch",
      detail: "hop accounts on hard limits",
      get: () => s.autoswitch,
      set: (v) => env.setAutoswitch(v),
    },
    t("handoff.md on switch", "write a snapshot file when switching", "handoffEnabled"),
    t("nudge after switch", "type a 'please continue' into agy after resuming", "injectContinuePrompt"),
    t("remember per folder", "each directory keeps its own account", "rememberDirAccount"),
    t("resume by id", "use --conversation <id> when one was seen", "preferConversationId"),
    t("/usage asks agy", "also send /usage to agy for live numbers", "forwardUsageToAgy"),
  ]);
}

async function cmdHandoff(env: CmdEnv): Promise<void> {
  if (!activeAccount(env.state)) {
    env.ui.toast("no active account — nothing to snapshot", "warn");
    return;
  }
  const file = env.writeHandoff("manual /handoff");
  if (file) env.ui.toast(`wrote handoff.md (opt-in snapshot)`, "ok", 5000);
}

async function cmdStatus(env: CmdEnv): Promise<void> {
  await env.ui.card(gradient("✦ status"), env.sessionLines());
}

async function cmdHelp(env: CmdEnv): Promise<void> {
  await env.ui.card(gradient("✦ help"), helpLines(commandRegistry(env)));
}

export async function runCommand(name: string, args: string[], env: CmdEnv): Promise<void> {
  switch (name) {
    case "switch":
      return cmdSwitch(env, args);
    case "accounts":
    case "list":
      return cmdAccounts(env);
    case "usage":
      return cmdUsage(env);
    case "add":
      return env.addAccount();
    case "remove":
    case "rm":
      return cmdRemove(env, args);
    case "rename":
      return cmdRename(env, args);
    case "autoswitch":
      return cmdAutoswitch(env, args[0]);
    case "autoswitch-on":
      return cmdAutoswitch(env, "on");
    case "autoswitch-off":
      return cmdAutoswitch(env, "off");
    case "config":
    case "settings":
      return cmdConfig(env);
    case "handoff":
      return cmdHandoff(env);
    case "status":
      return cmdStatus(env);
    case "help":
    case "?":
      return cmdHelp(env);
    case "quit":
    case "exit":
      return env.quit();
    default:
      env.ui.toast(`no /${name} here — / shows what exists`, "warn", 5000);
  }
}

/** Registry driving the palette (order = display order). */
export function commandRegistry(env: Pick<CmdEnv, "state">): PaletteCommand[] {
  const names = (partial: string) => accountChoices(env.state, partial);
  const onOff = (partial: string): ArgChoice[] =>
    [
      { value: "on", detail: "hop accounts on hard limits" },
      { value: "off", detail: "nothing automatic" },
    ].filter((c) => c.value.startsWith(partial));
  return [
    { name: "switch", usage: "/switch [name]", description: "hop to another account", completeArg: names },
    { name: "accounts", usage: "/accounts", description: "who's who, quota at a glance", aliases: ["list"] },
    { name: "usage", usage: "/usage", description: "quota for every account (+ live from agy)" },
    { name: "add", usage: "/add", description: "connect another google account" },
    { name: "autoswitch", usage: "/autoswitch [on|off]", description: "toggle hopping on limits", completeArg: onOff },
    { name: "config", usage: "/config", description: "toggle settings, no json required", aliases: ["settings"] },
    { name: "status", usage: "/status", description: "this session at a glance" },
    { name: "rename", usage: "/rename [name]", description: "give an account a better name", completeArg: names },
    { name: "remove", usage: "/remove [name]", description: "forget an account (and its token)", aliases: ["rm"], completeArg: names },
    { name: "handoff", usage: "/handoff", description: "write a handoff.md snapshot" },
    { name: "help", usage: "/help", description: "commands, keys, how it works", aliases: ["?"] },
    { name: "quit", usage: "/quit", description: "leave geminiswitcher (and agy)", aliases: ["exit"] },
    { name: "autoswitch-on", usage: "/autoswitch-on", description: "same as /autoswitch on", hidden: true },
    { name: "autoswitch-off", usage: "/autoswitch-off", description: "same as /autoswitch off", hidden: true },
  ];
}
