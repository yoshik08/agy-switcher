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
exports.resumeArgs = resumeArgs;
exports.switchFlow = switchFlow;
exports.suggestName = suggestName;
exports.addFlow = addFlow;
exports.writeHandoffFile = writeHandoffFile;
/* Guided flows: switching and adding accounts.
 *
 * Switch: a progress overlay ticks through quit → keyring → relaunch, then a
 * one-line record lands in the transcript and agy resumes underneath.
 * Add: agy steps aside, the real terminal goes to `agy auth login`, then we
 * take the screen back, ask for a name in a dialog, and resume agy.
 */
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const accounts_1 = require("./accounts");
const keyring_1 = require("./keyring");
const widgets_1 = require("./widgets");
const style_1 = require("./style");
const ui_1 = require("./ui");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function resumeArgs(state, conversationId) {
    const s = state.settings;
    if (s.preferConversationId && conversationId)
        return ["--conversation", conversationId];
    return s.resumeArgs.length > 0 ? s.resumeArgs : ["-c"];
}
/* ---------------------------------------------------------- switch flow */
async function switchFlow(ctx, target, reason, signal) {
    const { state, pty, overlay, screen } = ctx;
    const prev = (0, accounts_1.activeAccount)(state);
    const next = target ?? (0, accounts_1.pickNextAccount)(state);
    if (!next) {
        ctx.toast(signal
            ? `${prev?.name ?? "this account"} is out of quota and there's no other account — /add one`
            : "no other account to switch to — /add one", "bad", 15000);
        return false;
    }
    const prevName = prev?.name ?? "?";
    const title = signal
        ? `${(0, style_1.warnc)("▲")} ${(0, style_1.bold)(prevName)} ${(0, style_1.pick)(style_1.COPY.limitQuips)} ${(0, style_1.muted)(`(${signal})`)}`
        : `${(0, style_1.gradient)("✦")} switching ${(0, style_1.bold)(prevName)} → ${(0, style_1.bold)(next.name)}`;
    const args = resumeArgs(state, ctx.conversationId());
    const prog = new widgets_1.Progress(title, [`quit agy on ${prevName}`, `put ${next.name}'s token in agy's keyring slot`, `relaunch agy ${args.join(" ")}`], (0, style_1.pick)(style_1.COPY.switchVerbs));
    const started = Date.now();
    void overlay.open(prog);
    try {
        let handoff = null;
        if (state.settings.handoffEnabled)
            handoff = writeHandoffFile(ctx, prev, next, signal ?? reason);
        prog.at(0);
        await pty.terminate();
        prog.at(1);
        await (0, accounts_1.activate)(state, next, ctx.cwd);
        prog.at(2);
        // Let the panel be seen — a switch that flashes by feels like a glitch.
        const shown = Date.now() - started;
        if (shown < 900)
            await sleep(900 - shown);
        prog.finish("done");
        overlay.redraw();
        await sleep(250);
        await overlay.closeNow();
        const details = [
            (0, style_1.muted)(signal ? `${prevName} hit ${signal} · resuming with agy ${args.join(" ")}` : `${reason} · resuming with agy ${args.join(" ")}`),
        ];
        if (handoff)
            details.push((0, style_1.muted)(`snapshot → ${path.basename(handoff)}`));
        await screen.printBlock(["", ...(0, ui_1.record)(`switched ${(0, style_1.bold)(prevName)} → ${(0, style_1.gradient)(next.name)}`, details), ""]);
        if (!ctx.spawnAgy(args))
            return false;
        if (state.settings.injectContinuePrompt && state.settings.continuePromptText.trim()) {
            setTimeout(() => pty.write(state.settings.continuePromptText.trim() + "\r"), 1500);
        }
        ctx.toast(`now on ${next.name} ✦`, "ok", 5000);
        return true;
    }
    catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        prog.finish("fail");
        prog.note = msg;
        overlay.redraw();
        await sleep(1800);
        await overlay.closeNow();
        await screen.printBlock(["", ...(0, ui_1.record)((0, style_1.badc)("switch failed"), [(0, style_1.muted)(msg)], (0, style_1.badc)("✗")), ""]);
        if (!pty.alive) {
            if (ctx.spawnAgy(resumeArgs(state, ctx.conversationId())))
                ctx.toast(`still on ${prevName} — agy relaunched`, "warn", 8000);
        }
        return false;
    }
}
/* ------------------------------------------------------------- add flow */
/** Run a program on the real terminal; resolves when it exits. */
function runInherit(bin, args) {
    return new Promise((resolve) => {
        let settled = false;
        const settle = (v) => {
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
            const child = (0, child_process_1.spawn)(bin, args, { stdio: "inherit" });
            child.on("error", (e) => {
                cleanup();
                settle({ ok: false, error: e.message });
            });
            child.on("exit", (code, sig) => {
                cleanup();
                if (code === 0)
                    settle({ ok: true });
                else
                    settle({ ok: false, error: code === null ? `stopped by ${sig}` : `exit code ${code}` });
            });
        }
        catch (e) {
            cleanup();
            settle({ ok: false, error: e instanceof Error ? e.message : String(e) });
        }
    });
}
function suggestName(email, taken) {
    let base = (email?.split("@")[0] ?? "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!base)
        base = taken.length === 0 ? "personal" : "work";
    let n = base;
    for (let i = 2; taken.some((t) => t.toLowerCase() === n); i++)
        n = `${base}${i}`;
    return n;
}
async function addFlow(ctx) {
    const { state, pty, overlay, screen } = ctx;
    const sessionRunning = pty.alive;
    const cmd = state.settings.loginCommand;
    const cmdText = `agy ${cmd.join(" ")}`;
    if (sessionRunning) {
        const go = await overlay.open((0, widgets_1.confirm)(`${(0, style_1.gradient)("✦")} add a google account`, [
            `This hands the terminal to ${(0, style_1.bold)(cmdText)} for a browser login.`,
            (0, style_1.muted)("agy steps aside meanwhile and resumes right where it was (agy -c)."),
        ], "Let's do it", "Not now"));
        if (!go) {
            ctx.toast("no worries — agy left running", "info");
            return;
        }
    }
    const prevToken = await (0, keyring_1.getActiveToken)().catch(() => null);
    let resumeOn = resumeArgs(state, ctx.conversationId());
    let restored = false;
    const restorePrev = async () => {
        if (prevToken && !restored) {
            restored = true;
            await (0, keyring_1.setActiveToken)(prevToken).catch(() => undefined);
        }
    };
    try {
        if (sessionRunning)
            await pty.terminate();
        await overlay.closeNow();
        await screen.printBlock([
            "",
            ...(0, ui_1.record)(`adding a google account`, [
                (0, style_1.muted)(`running ${cmdText} — finish signing in in your browser`),
                (0, style_1.faint)("(this is agy's own login, running in your real terminal)"),
            ]),
            "",
        ]);
        await screen.suspend();
        const res = await runInherit(state.settings.agyPath, cmd);
        await screen.resume();
        if (!res.ok) {
            await restorePrev();
            await screen.printBlock((0, ui_1.record)((0, style_1.badc)(`${cmdText} didn't finish`), [
                (0, style_1.muted)(`${res.error ?? "unknown error"} · nothing was stored`),
                (0, style_1.faint)(`wrong login command? set "loginCommand" in ~/.config/geminiswitcher/state.json`),
            ], (0, style_1.badc)("✗")));
            return;
        }
        const captured = await (0, keyring_1.getActiveToken)().catch(() => null);
        if (!captured) {
            await restorePrev();
            await screen.printBlock((0, ui_1.record)((0, style_1.badc)("login finished, but no credential showed up in the keyring"), [(0, style_1.muted)("nothing was stored")], (0, style_1.badc)("✗")));
            return;
        }
        const dup = await (0, keyring_1.findVaultOwner)(captured, state.accounts.map((a) => a.id)).catch(() => null);
        if (dup) {
            await restorePrev();
            const existing = state.accounts.find((a) => a.id === dup);
            await screen.printBlock((0, ui_1.record)((0, style_1.warnc)(`that google account is already here as "${existing?.name ?? dup}"`), [(0, style_1.muted)("nothing changed")], (0, style_1.warnc)("▲")));
            return;
        }
        // Peek at the email before naming (registerAccount does the real parse).
        const probe = await registerProbe(captured);
        const suggestion = suggestName(probe, state.accounts.map((a) => a.name));
        const name = await overlay.open(new widgets_1.TextInput({
            title: `${(0, style_1.gradient)("✦")} name this account`,
            message: [
                `${(0, style_1.good)("✓")} signed in${probe ? ` as ${(0, style_1.bold)(probe)}` : ""}`,
                (0, style_1.muted)("what should we call it? (used in /switch <name>)"),
            ],
            placeholder: suggestion,
            validate: (v) => state.accounts.some((a) => a.name.toLowerCase() === v.toLowerCase())
                ? `"${v}" is taken`
                : /\s/.test(v)
                    ? "no spaces, please"
                    : null,
        }));
        if (!name) {
            await overlay.closeNow();
            await restorePrev();
            await screen.printBlock((0, ui_1.record)((0, style_1.muted)("adding cancelled — nothing was stored")));
            return;
        }
        const account = await (0, accounts_1.registerAccount)(state, name, captured);
        let switched = false;
        if (state.accounts.length === 1 || !prevToken) {
            await (0, accounts_1.activate)(state, account, ctx.cwd);
            switched = true;
        }
        else {
            const go = await overlay.open((0, widgets_1.confirm)(`${(0, style_1.gradient)("✦")} ${(0, style_1.bold)(account.name)} is ready`, [`Switch to ${(0, style_1.bold)(account.name)} now, or stay where you were?`], `Switch to ${account.name}`, "Stay put"));
            if (go) {
                await (0, accounts_1.activate)(state, account, ctx.cwd);
                switched = true;
                resumeOn = resumeArgs(state, ctx.conversationId());
            }
            else {
                await restorePrev();
            }
        }
        await overlay.closeNow();
        await screen.printBlock([
            ...(0, ui_1.record)(`added ${(0, style_1.gradient)(account.name)}${account.email ? (0, style_1.muted)(` <${account.email}>`) : ""}`, [
                (0, style_1.muted)(switched ? `active now · token stored in the OS keyring` : `stored in the OS keyring · /switch ${account.name} when you want it`),
            ]),
            "",
        ]);
        ctx.toast(switched ? `welcome aboard, ${account.name} ✦` : `${account.name} is on the bench, ready`, "ok", 5000);
    }
    catch (e) {
        await overlay.closeNow();
        await restorePrev();
        await screen.printBlock((0, ui_1.record)((0, style_1.badc)("adding failed"), [(0, style_1.muted)(e instanceof Error ? e.message : String(e))], (0, style_1.badc)("✗")));
    }
    finally {
        if (sessionRunning && !pty.alive)
            ctx.spawnAgy(resumeOn);
    }
}
async function registerProbe(token) {
    // Reuse the account module's parser without storing anything.
    const { extractEmail } = await Promise.resolve().then(() => __importStar(require("./accounts")));
    return extractEmail(token);
}
/* --------------------------------------------------------------- handoff */
function writeHandoffFile(ctx, from, to, reason) {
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
