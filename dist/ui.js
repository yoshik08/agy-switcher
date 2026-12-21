"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.cli = void 0;
exports.tildify = tildify;
exports.shortPlan = shortPlan;
exports.isFresh = isFresh;
exports.accountLabel = accountLabel;
exports.quotaCell = quotaCell;
exports.statusBar = statusBar;
exports.welcomeCard = welcomeCard;
exports.accountRows = accountRows;
exports.accountsCard = accountsCard;
exports.helpLines = helpLines;
exports.record = record;
exports.goodbye = goodbye;
/* Building blocks rendered by the app: status bar, welcome card, account
 * rows, help, transcript records, plus plain console output for the
 * non-session CLI paths (--add, --help, first run).
 */
const os = __importStar(require("os"));
const style_1 = require("./style");
function tildify(p) {
    const home = os.homedir();
    return home && p.startsWith(home) ? "~" + p.slice(home.length) : p;
}
function shortPlan(plan) {
    return plan ? plan.replace(/^(google\s*)?ai\s*/i, "") : null;
}
function isFresh(iso, ms = 6 * 3600_000) {
    return !!iso && Date.now() - new Date(iso).getTime() < ms;
}
/** "personal <p@gmail.com> · AI Pro" */
function accountLabel(a, opts = {}) {
    const email = opts.email !== false && a.email ? (0, style_1.muted)(` <${a.email}>`) : "";
    const plan = a.plan ? (0, style_1.muted)(` · ${a.plan}`) : "";
    return `${(0, style_1.bold)(a.name)}${email}${plan}`;
}
/** Quota as a meter if it's a percentage we saw recently. */
function quotaCell(a) {
    if (!a.lastQuota)
        return (0, style_1.faint)("not seen yet");
    const pct = (0, style_1.quotaPct)(a.lastQuota.text);
    const age = (0, style_1.faint)(` ${(0, style_1.relTime)(a.lastQuota.at)}`);
    if (pct === null)
        return (0, style_1.muted)(a.lastQuota.text) + age;
    const stale = !isFresh(a.lastQuota.at);
    return `${stale ? (0, style_1.faint)("▱▱▱▱▱▱") : (0, style_1.meter)(pct)} ${stale ? (0, style_1.faint)(`${pct}%`) : `${pct}%`}${age}`;
}
const TOAST_ICON = {
    info: () => (0, style_1.accent)("✦"),
    ok: () => (0, style_1.good)("✓"),
    warn: () => (0, style_1.warnc)("▲"),
    bad: () => (0, style_1.badc)("✗"),
    busy: (t) => (0, style_1.spinnerFrame)(t),
};
/** One-line status bar that always fits `cols` exactly (never wraps). */
function statusBar({ state, cols, toast, tick = 0 }) {
    const acct = state.accounts.find((a) => a.id === state.activeAccountId) ?? null;
    const auto = state.settings.autoswitch;
    const right = `${auto ? (0, style_1.good)("⇄ auto") : (0, style_1.faint)("⇄ manual")}${(0, style_1.faint)(" · ")}${(0, style_1.muted)("/ commands")}`;
    const rightShort = auto ? (0, style_1.good)("⇄") : (0, style_1.faint)("⇄");
    let left;
    if (toast) {
        const icon = TOAST_ICON[toast.kind](tick);
        const color = toast.kind === "bad" ? style_1.badc : toast.kind === "warn" ? style_1.warnc : toast.kind === "ok" ? style_1.good : (s) => s;
        left = `${icon} ${color(toast.text)}`;
    }
    else if (acct) {
        const plan = shortPlan(acct.plan);
        const pct = acct.lastQuota && isFresh(acct.lastQuota.at) ? (0, style_1.quotaPct)(acct.lastQuota.text) : null;
        left =
            `${(0, style_1.gradient)("✦")} ${(0, style_1.bold)(acct.name)}` +
                (plan ? (0, style_1.muted)(` · ${plan}`) : "") +
                (pct !== null ? ` ${(0, style_1.faint)("·")} ${(0, style_1.meter)(pct, 5)} ${(0, style_1.muted)(pct + "%")}` : "");
    }
    else {
        left = `${(0, style_1.gradient)("✦")} ${(0, style_1.muted)("no account")}`;
    }
    const avail = cols - 1; // keep the last column free: no pending-wrap surprises
    const lw = (0, style_1.width)(left);
    if (lw + 2 + (0, style_1.width)(right) <= avail)
        return " " + left + " ".repeat(avail - 1 - lw - (0, style_1.width)(right)) + right;
    if (lw + 2 + (0, style_1.width)(rightShort) <= avail)
        return " " + left + " ".repeat(avail - 1 - lw - (0, style_1.width)(rightShort)) + rightShort;
    return " " + (0, style_1.truncate)(left, Math.max(1, avail - 1));
}
/* ----------------------------------------------------------- welcome card */
function welcomeCard(opts) {
    const w = Math.min(opts.cols, 72);
    const lines = [
        `${(0, style_1.wordmark)()} ${(0, style_1.faint)("v" + opts.version)}`,
        (0, style_1.muted)("one terminal · many google accounts · zero logouts"),
        "",
        `${(0, style_1.faint)((0, style_1.fit)("cwd", 12))}${tildify(opts.cwd)}`,
        `${(0, style_1.faint)((0, style_1.fit)("account", 12))}${accountLabel(opts.account)}${opts.remembered ? (0, style_1.faint)("  (remembered here)") : ""}`,
        `${(0, style_1.faint)((0, style_1.fit)("autoswitch", 12))}${opts.autoswitch ? (0, style_1.good)("on") + (0, style_1.muted)(" — hops accounts on hard limits") : (0, style_1.warnc)("off") + (0, style_1.muted)(" — you're driving")}`,
        `${(0, style_1.faint)((0, style_1.fit)("accounts", 12))}${opts.accounts} ${(0, style_1.muted)(opts.accounts === 1 ? "connected · /add another to enable hopping" : "connected")}`,
    ];
    const out = (0, style_1.box)(lines, w);
    out.push(`${(0, style_1.faint)(" ※ tip:")} ${(0, style_1.muted)(opts.tip ?? (0, style_1.pick)(style_1.COPY.tips))}`);
    out.push("");
    return out;
}
/* ------------------------------------------------------------ account rows */
function accountRows(state, w) {
    if (state.accounts.length === 0)
        return [(0, style_1.muted)("no accounts yet — /add connects one")];
    const nameW = Math.min(18, Math.max(...state.accounts.map((a) => (0, style_1.width)(a.name))) + 2);
    const emailW = Math.min(28, Math.max(6, ...state.accounts.map((a) => (0, style_1.width)(a.email ?? "")))) + 2;
    const planW = 9;
    return state.accounts.map((a) => {
        const active = a.id === state.activeAccountId;
        const dot = active ? (0, style_1.gradient)("●") : (0, style_1.faint)("○");
        const name = (0, style_1.fit)(a.name, nameW);
        const row = `${dot} ${active ? (0, style_1.bold)(name) : name}` +
            (0, style_1.muted)((0, style_1.fit)(a.email ?? "—", emailW)) +
            (0, style_1.fit)(shortPlan(a.plan) ? `AI ${shortPlan(a.plan)}` : (0, style_1.faint)("plan ?"), planW) +
            (0, style_1.fit)(quotaCell(a), 24) +
            "  " +
            (0, style_1.faint)(a.lastUsed ? `used ${(0, style_1.relTime)(a.lastUsed)}` : "never used");
        return (0, style_1.truncate)(row, w);
    });
}
function accountsCard(state, w) {
    const rows = accountRows(state, w - 4);
    const n = state.accounts.length;
    return [
        ...rows,
        "",
        (0, style_1.faint)(`${n} account${n === 1 ? "" : "s"} · quota is what agy last printed, not a billing api · /switch to hop`),
    ];
}
/* ---------------------------------------------------------------- help */
function helpLines(cmds) {
    const w = Math.max(...cmds.map((c) => (0, style_1.width)(c.usage))) + 3;
    return [
        (0, style_1.bold)("commands") + (0, style_1.muted)("  — agy never sees these"),
        ...cmds.filter((c) => !c.hidden).map((c) => `  ${(0, style_1.accent)((0, style_1.fit)(c.usage, w))}${(0, style_1.muted)(c.description)}`),
        "",
        (0, style_1.bold)("keys"),
        `  ${(0, style_1.accent)((0, style_1.fit)("/", w))}${(0, style_1.muted)("open commands (on an empty agy prompt)")}`,
        `  ${(0, style_1.accent)((0, style_1.fit)("ctrl+g", w))}${(0, style_1.muted)("open commands from anywhere")}`,
        `  ${(0, style_1.accent)((0, style_1.fit)("esc", w))}${(0, style_1.muted)("close whatever geminiswitcher is showing")}`,
        `  ${(0, style_1.accent)((0, style_1.fit)("tab", w))}${(0, style_1.muted)("complete command / account names")}`,
        "",
        (0, style_1.bold)("autoswitch"),
        (0, style_1.muted)("  on a hard limit (RESOURCE_EXHAUSTED, 429 + quota language) the least-recently"),
        (0, style_1.muted)("  used account's token goes into agy's keyring slot and agy relaunches with -c."),
        (0, style_1.muted)("  off = nothing automatic, ever. no switches, no handoff.md."),
    ];
}
/* ---------------------------------------------------- transcript records */
/** "✦ headline" + "  ⎿  detail" lines, Claude-Code-ish. */
function record(headline, details = [], icon = (0, style_1.gradient)("✦")) {
    return [
        `${icon} ${headline}`,
        ...details.map((d, i) => `${(0, style_1.faint)(i === 0 ? "  ⎿  " : "     ")}${d}`),
    ];
}
function goodbye(opts) {
    const bits = [
        `${(0, style_1.elapsed)(opts.elapsedMs)} session`,
        `${opts.switches} switch${opts.switches === 1 ? "" : "es"}`,
        `${opts.accounts} account${opts.accounts === 1 ? "" : "s"}`,
    ];
    return record(`${(0, style_1.gradient)("geminiswitcher")} ${(0, style_1.muted)("signing off")}`, [
        (0, style_1.muted)(bits.join(" · ")),
        (0, style_1.gradient)((0, style_1.pick)(style_1.COPY.signoffs)),
    ]);
}
/* ---------------------------------------------------------- plain console */
/* For the paths where no session is running (--add, first run, errors). */
exports.cli = {
    info: (m) => process.stdout.write(`${(0, style_1.gradient)("✦")} ${m}\n`),
    ok: (m) => process.stdout.write(`${(0, style_1.good)("✓")} ${m}\n`),
    warn: (m) => process.stdout.write(`${(0, style_1.warnc)("▲")} ${m}\n`),
    err: (m) => process.stderr.write(`${(0, style_1.badc)("✗")} ${m}\n`),
    line: (m = "") => process.stdout.write(m + "\n"),
};
