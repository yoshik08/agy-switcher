#!/usr/bin/env node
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
/* geminiswitcher v2 — claude-code-style home for the Antigravity CLI (agy).
 *
 * Usage:
 *   geminiswitcher [options] [-- agy-args...]
 *
 * Options:
 *   --help, -h        Show help
 *   --version, -v     Show version
 *   --add             Add an account (agy auth login) and exit
 *   --agy-path <bin>  Override the agy binary
 *
 * Everything else is forwarded to agy on every launch.
 */
const config_1 = require("./config");
const store_1 = require("./store");
const accounts_1 = require("./accounts");
const keyring_1 = require("./keyring");
const app_1 = require("./app");
const pty_host_1 = require("./pty_host");
const commands_1 = require("./commands");
const flows_1 = require("./flows");
const ui_1 = require("./ui");
const style_1 = require("./style");
const readline = __importStar(require("readline"));
const info = ui_1.cli.info;
const ok = ui_1.cli.ok;
const err = ui_1.cli.err;
const cyan = style_1.accent;
const dim = style_1.muted;
function parseArgs(argv) {
    const opts = { help: false, version: false, addOnly: false, agyPath: null, agyArgs: [] };
    let i = 0;
    let passthrough = false;
    while (i < argv.length) {
        const a = argv[i];
        if (passthrough) {
            opts.agyArgs.push(a);
            i++;
            continue;
        }
        if (a === "--") {
            passthrough = true;
            i++;
            continue;
        }
        if (a === "--help" || a === "-h")
            opts.help = true;
        else if (a === "--version" || a === "-v")
            opts.version = true;
        else if (a === "--add")
            opts.addOnly = true;
        else if (a === "--agy-path") {
            i++;
            if (i >= argv.length)
                throw new Error("--agy-path needs a value");
            opts.agyPath = argv[i];
        }
        else {
            opts.agyArgs.push(a);
        }
        i++;
    }
    return opts;
}
function printUsage() {
    process.stdout.write([
        `${(0, style_1.wordmark)()} ${(0, style_1.faint)("v" + config_1.VERSION)}`,
        dim("one terminal · many google accounts · zero logouts"),
        "",
        `Usage: ${cyan("geminiswitcher")} [options] [-- agy-args...]`,
        "",
        "Options:",
        "  --help, -h       Show this help",
        "  --version, -v    Show version",
        "  --add            Add an account and exit (no session)",
        "  --agy-path <bin> Use a different agy binary",
        "",
        "All other arguments are forwarded to agy on every launch.",
        "",
        `Inside: press ${cyan("/")} on an empty prompt or ${cyan("ctrl+g")} anywhere for commands.`,
        "",
    ].join("\n"));
}
/** Headless /add for --add and first-run (no application session). */
async function headlessAdd() {
    const { loadState: ls, saveState: ss } = await Promise.resolve().then(() => __importStar(require("./store")));
    const state = ls();
    const prevToken = await (0, keyring_1.getActiveToken)().catch(() => null);
    const cmd = state.settings.loginCommand;
    if (!(0, pty_host_1.resolveBin)(state.settings.agyPath)) {
        err(`can't find ${(0, style_1.bold)(state.settings.agyPath)} on your PATH.`);
        ui_1.cli.line((0, style_1.muted)(`  install the Antigravity CLI, or point at it with ${(0, style_1.bold)("--agy-path /path/to/agy")}`));
        return false;
    }
    info(`Running ${cyan(`agy ${cmd.join(" ")}`)} — complete the Google login in your browser…`);
    const { spawnSync } = await Promise.resolve().then(() => __importStar(require("child_process")));
    const res = spawnSync(state.settings.agyPath, cmd, { stdio: "inherit" });
    if (res.error) {
        err(`Could not run agy ${cmd.join(" ")}: ${res.error.message}`);
        return false;
    }
    if (res.status !== 0) {
        err(`agy ${cmd.join(" ")} ${res.status === null ? `was stopped (${res.signal})` : `exited with code ${res.status}`}. Nothing was stored.`);
        if (prevToken)
            await (0, keyring_1.setActiveToken)(prevToken).catch(() => undefined);
        return false;
    }
    const captured = await (0, keyring_1.getActiveToken)().catch(() => null);
    if (!captured) {
        err("Login finished but no credential landed in the keyring. Nothing was stored.");
        if (prevToken)
            await (0, keyring_1.setActiveToken)(prevToken).catch(() => undefined);
        return false;
    }
    const dup = await (0, keyring_1.findVaultOwner)(captured, state.accounts.map((a) => a.id)).catch(() => null);
    if (dup) {
        const existing = state.accounts.find((a) => a.id === dup);
        err(`That Google account is already added as "${existing?.name ?? dup}".`);
        if (prevToken)
            await (0, keyring_1.setActiveToken)(prevToken).catch(() => undefined);
        return false;
    }
    const { extractEmail } = await Promise.resolve().then(() => __importStar(require("./accounts")));
    const suggestion = (0, flows_1.suggestName)(extractEmail(captured), state.accounts.map((a) => a.name));
    const taken = (n) => state.accounts.some((a) => a.name.toLowerCase() === n.toLowerCase());
    let name = "";
    for (;;) {
        name = await new Promise((resolve) => {
            const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
            rl.question(`${(0, style_1.gradient)("❯")} name this account ${(0, style_1.faint)(`[${suggestion}]`)}: `, (ans) => {
                rl.close();
                resolve(ans.trim() || suggestion);
            });
        });
        if (/\s/.test(name))
            err("no spaces, please — they make /switch <name> awkward.");
        else if (taken(name))
            err(`"${name}" is taken.`);
        else
            break;
    }
    const account = await (0, accounts_1.registerAccount)(state, name, captured);
    ok(`Stored "${account.name}"${account.email ? ` <${account.email}>` : ""} in the OS keyring.`);
    if (!state.activeAccountId) {
        state.activeAccountId = account.id;
        account.lastUsed = new Date().toISOString();
        ss(state);
        ok(`"${account.name}" is now the active account.`);
    }
    else if (prevToken) {
        await (0, keyring_1.setActiveToken)(prevToken).catch(() => undefined);
    }
    return true;
}
// `geminiswitcher --help | head` shouldn't end in a stack trace.
process.stdout.on("error", (e) => {
    if (e.code === "EPIPE")
        process.exit(0);
});
async function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
        printUsage();
        for (const l of (0, ui_1.helpLines)((0, commands_1.commandRegistry)({ state: (0, store_1.loadState)() })))
            process.stdout.write(l + "\n");
        process.stdout.write("\n");
        return;
    }
    if (opts.version) {
        process.stdout.write(`geminiswitcher ${config_1.VERSION}\n`);
        return;
    }
    const state = (0, store_1.loadState)();
    if (opts.agyPath)
        state.settings.agyPath = opts.agyPath;
    (0, store_1.saveState)(state);
    if (opts.addOnly) {
        const okAdded = await headlessAdd();
        process.exitCode = okAdded ? 0 : 1;
        return;
    }
    if (state.accounts.length === 0) {
        ui_1.cli.line();
        ui_1.cli.line(`  ${(0, style_1.wordmark)()} ${(0, style_1.faint)("v" + config_1.VERSION)}`);
        ui_1.cli.line(`  ${(0, style_1.muted)("one terminal · many google accounts · zero logouts")}`);
        ui_1.cli.line();
        info("no accounts yet — let's connect your first Google account.");
        info(dim(`this runs ${cyan("agy " + state.settings.loginCommand.join(" "))} and keeps the token in your OS keyring.`));
        const okAdded = await headlessAdd();
        if (!okAdded || (0, store_1.loadState)().accounts.length === 0) {
            err("No accounts configured. Run with --add to try again.");
            process.exitCode = 1;
            return;
        }
    }
    const fresh = (0, store_1.loadState)();
    if (opts.agyPath)
        fresh.settings.agyPath = opts.agyPath;
    const acct = (0, accounts_1.activeAccount)(fresh);
    if (!acct) {
        err("No active account is set. This is a bug — please report it.");
        process.exitCode = 1;
        return;
    }
    const app = new app_1.Application(fresh, opts.agyArgs, process.cwd());
    await app.run();
}
main().catch((e) => {
    try {
        if (process.stdin.isTTY)
            process.stdin.setRawMode(false);
        process.stdout.write("\x1b[r\x1b[0m\x1b[?25h");
    }
    catch {
        /* ignore */
    }
    process.stderr.write(`geminiswitcher: fatal: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
});
