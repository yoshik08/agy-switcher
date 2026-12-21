"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Application = void 0;
const config_1 = require("./config");
const screen_1 = require("./screen");
const pty_host_1 = require("./pty_host");
const input_1 = require("./input");
const overlay_1 = require("./overlay");
const limits_1 = require("./limits");
const accounts_1 = require("./accounts");
const store_1 = require("./store");
const commands_1 = require("./commands");
const flows_1 = require("./flows");
const widgets_1 = require("./widgets");
const style_1 = require("./style");
const ui_1 = require("./ui");
const OUTPUT_WINDOW = 16_000;
class Application {
    state;
    agyArgs;
    cwd;
    agyPath;
    screen = new screen_1.Screen();
    pty;
    router;
    overlay;
    detector = new limits_1.LimitDetector();
    guard;
    phase = "starting";
    flowRunning = false;
    outputWindow = "";
    lastHardLimitAt = 0;
    conversationId = null;
    toastState = null;
    toastTimer = null;
    startedAt = Date.now();
    switches = 0;
    doneResolve;
    done = new Promise((r) => (this.doneResolve = r));
    env;
    shuttingDown = false;
    constructor(state, agyArgs, cwd, agyPath = state.settings.agyPath) {
        this.state = state;
        this.agyArgs = agyArgs;
        this.cwd = cwd;
        this.agyPath = agyPath;
        this.guard = new limits_1.SwitchGuard(state.settings.switchLoopMax, state.settings.switchLoopWindowMs);
        this.pty = new pty_host_1.PtyHost(agyPath, agyArgs, cwd, {
            onData: (d) => this.onPtyData(d),
            onExit: (c) => this.onPtyExit(c),
        });
        this.router = new input_1.InputRouter({
            onAgyKey: (ch) => this.pty.write(ch),
            onPaletteOpen: (prefill) => void this.openPalette(prefill),
            onOverlayKey: (ch) => this.overlay.key(ch),
            onLineSubmit: (line) => this.detector.noteUserInput(line),
            onLineChange: (line) => this.detector.notePendingInput(line),
        });
        this.overlay = new overlay_1.OverlayHost(this.screen, this.router);
        this.env = this.makeEnv();
    }
    /* ------------------------------------------------------------ startup */
    async run() {
        if (!this.screen.isTTY) {
            ui_1.cli.err("geminiswitcher needs an interactive terminal (stdin and stdout must be a TTY).");
            process.exitCode = 1;
            return;
        }
        const bin = (0, pty_host_1.resolveBin)(this.agyPath);
        if (!bin) {
            ui_1.cli.err(`can't find ${(0, style_1.bold)(this.agyPath)} on your PATH.`);
            ui_1.cli.line((0, style_1.muted)(`  install the Antigravity CLI, or point at it with ${(0, style_1.bold)("--agy-path /path/to/agy")}`));
            process.exitCode = 1;
            return;
        }
        // Directory memory wins.
        const remembered = (0, accounts_1.dirAccount)(this.state, this.cwd);
        if (remembered && remembered.id !== this.state.activeAccountId) {
            this.state.activeAccountId = remembered.id;
            (0, store_1.saveState)(this.state);
        }
        const acct = (0, accounts_1.activeAccount)(this.state);
        if (!acct) {
            ui_1.cli.err("no active account. run geminiswitcher --add to connect one.");
            process.exitCode = 1;
            return;
        }
        let slot;
        try {
            slot = await (0, accounts_1.ensureActiveSlot)(this.state);
        }
        catch (e) {
            ui_1.cli.err(e instanceof Error ? e.message : String(e));
            process.exitCode = 1;
            return;
        }
        process.on("exit", () => this.screen.emergencyRestore());
        for (const sig of ["SIGTERM", "SIGHUP"]) {
            process.on(sig, () => void this.shutdown(sig === "SIGTERM" ? 143 : 129));
        }
        this.screen.enterRaw();
        this.screen.listen(this.router.feed);
        this.screen.onResize(() => {
            this.pty.resize(this.screen.cols, this.screen.ptyRows);
            this.overlay.redraw();
            this.refreshStatus();
        });
        await this.screen.freshScreen();
        await this.screen.printBlock((0, ui_1.welcomeCard)({
            version: config_1.VERSION,
            cwd: this.cwd,
            account: acct,
            remembered: !!remembered,
            autoswitch: this.state.settings.autoswitch,
            accounts: this.state.accounts.length,
            cols: this.screen.cols,
        }));
        await this.screen.reserveStatus();
        this.phase = "ready";
        this.refreshStatus();
        if (slot === "missing")
            this.toast(`${acct.name}'s token is missing from the keyring vault — /remove and /add it again`, "bad", 15000);
        else if (slot === "refreshed")
            this.toast(`keyring slot re-synced to ${acct.name}`, "info");
        this.spawnAgy([]);
        await this.done;
        await this.shutdown();
    }
    spawnAgy(extraArgs) {
        try {
            this.router.resetLine();
            this.screen.resetChild();
            this.pty.spawn(extraArgs, this.screen.cols, this.screen.ptyRows);
            return true;
        }
        catch (e) {
            void this.screen.printBlock((0, ui_1.record)((0, style_1.badc)(`couldn't launch ${this.agyPath}`), [(0, style_1.muted)(e instanceof Error ? e.message : String(e))], (0, style_1.badc)("✗")));
            this.phase = "ended";
            this.doneResolve();
            return false;
        }
    }
    /* ------------------------------------------------------- PTY handling */
    onPtyData(data) {
        this.screen.child(data);
        this.outputWindow = (this.outputWindow + data).slice(-OUTPUT_WINDOW);
        const cid = (0, limits_1.extractConversationId)(data);
        if (cid)
            this.conversationId = cid;
        this.learnQuota(data);
        const ev = this.detector.scan(data);
        if (ev)
            void this.onLimitEvent(ev);
    }
    learnQuota(data) {
        const acct = (0, accounts_1.activeAccount)(this.state);
        if (!acct)
            return;
        const planM = data.match(/google\s*ai\s*(pro|plus|ultra)/i) || data.match(/\bAI\s*(Pro|Plus|Ultra)\b/);
        const qM = data.match(/(\d{1,3})\s*%\s*(remaining|left|available)/i) || data.match(/(remaining|left)[^\n]{0,50}?(\d{1,3})\s*%/i);
        let touched = false;
        if (planM) {
            const plan = `AI ${planM[1][0].toUpperCase()}${planM[1].slice(1).toLowerCase()}`;
            if (acct.plan !== plan) {
                acct.plan = plan;
                touched = true;
            }
        }
        if (qM) {
            const pct = /^\d+$/.test(qM[1]) ? qM[1] : qM[2];
            acct.lastQuota = { text: `${pct}% remaining`, at: new Date().toISOString() };
            touched = true;
        }
        if (touched) {
            try {
                (0, store_1.saveState)(this.state);
            }
            catch {
                /* non-fatal */
            }
            this.refreshStatus();
        }
    }
    onPtyExit(code) {
        if (this.pty.expectedExit || this.flowRunning || this.phase === "ended")
            return;
        this.phase = "ended";
        void this.screen.printBlock(["", ...(0, ui_1.record)((0, style_1.muted)(`agy exited${code ? ` (code ${code})` : ""}`))]);
        this.doneResolve();
    }
    /* --------------------------------------------------- limit handling */
    async onLimitEvent(ev) {
        if (this.phase !== "ready" || this.flowRunning)
            return;
        const acct = (0, accounts_1.activeAccount)(this.state);
        const who = acct?.name ?? "this account";
        if (ev.kind === "soft") {
            this.toast(`heads up: ${who} — ${ev.signal}`, "warn", 30_000);
            return;
        }
        const now = Date.now();
        if (now - this.lastHardLimitAt < this.state.settings.limitCooldownMs)
            return;
        this.lastHardLimitAt = now;
        if (!this.state.settings.autoswitch) {
            this.toast(`limit on ${who} (${ev.signal}) · autoswitch is off · /switch to hop`, "warn", 30_000);
            return;
        }
        if (this.guard.tripped()) {
            this.setAutoswitch(false);
            this.toast(`limit storm: ${this.guard.count()} hops in a row — autoswitch paused, /autoswitch on to resume`, "bad", 60_000);
            return;
        }
        this.overlay.cancel();
        const switched = await this.runFlow(() => (0, flows_1.switchFlow)(this.flowContext(), null, `limit on ${who}`, ev.signal));
        if (switched) {
            this.guard.record();
            this.switches++;
        }
    }
    /* ------------------------------------------------------------ palette */
    async openPalette(prefill) {
        if (this.phase !== "ready" || this.flowRunning || this.overlay.isOpen)
            return;
        const res = await this.overlay.open(new widgets_1.Palette((0, commands_1.commandRegistry)(this.env), prefill));
        if (!res)
            return;
        try {
            await (0, commands_1.runCommand)(res.cmd, res.args, this.env);
        }
        catch (e) {
            this.toast(e instanceof Error ? e.message : String(e), "bad", 8000);
        }
        this.refreshStatus();
    }
    /* ------------------------------------------------------------ commands */
    async runFlow(fn) {
        if (this.flowRunning) {
            this.toast("hold on — already juggling something", "warn");
            return false;
        }
        this.flowRunning = true;
        this.clearToast();
        try {
            return await fn();
        }
        finally {
            this.flowRunning = false;
            this.outputWindow = "";
            this.refreshStatus();
        }
    }
    makeEnv() {
        const ov = this.overlay;
        const ui = {
            pick: (o) => ov.open(new widgets_1.Picker(o)),
            confirm: async (title, message, yes, no) => (await ov.open((0, widgets_1.confirm)(title, message, yes, no))) === true,
            prompt: (o) => ov.open(new widgets_1.TextInput(o)),
            card: (title, lines) => ov.open(new widgets_1.Card(title, lines)),
            toggles: (title, items) => ov.open(new widgets_1.ToggleList(title, items)),
            toast: (t, k, ms) => this.toast(t, k, ms),
            get width() {
                return ov.width - 4;
            },
        };
        return {
            state: this.state,
            ui,
            switchTo: async (a, reason) => {
                const ok = await this.runFlow(() => (0, flows_1.switchFlow)(this.flowContext(), a, reason));
                if (ok)
                    this.switches++;
            },
            addAccount: async () => {
                await this.runFlow(() => (0, flows_1.addFlow)(this.flowContext()));
            },
            removeAccount: (a) => (0, accounts_1.removeAccount)(this.state, a),
            setAutoswitch: (on) => this.setAutoswitch(on),
            writeHandoff: (reason) => {
                const acct = (0, accounts_1.activeAccount)(this.state);
                if (!acct)
                    return null;
                try {
                    return (0, flows_1.writeHandoffFile)(this.flowContext(), acct, acct, reason);
                }
                catch (e) {
                    this.toast(`couldn't write handoff.md: ${e instanceof Error ? e.message : String(e)}`, "bad", 8000);
                    return null;
                }
            },
            forwardToAgy: (text) => {
                if (!this.pty.alive || !this.router.lineEmpty)
                    return false;
                this.pty.write(text);
                this.router.noteExternalSubmit();
                return true;
            },
            save: () => {
                (0, store_1.saveState)(this.state);
                this.refreshStatus();
            },
            sessionLines: () => this.sessionLines(),
            quit: () => this.quit(),
        };
    }
    setAutoswitch(on) {
        this.state.settings.autoswitch = on;
        (0, store_1.saveState)(this.state);
        if (on)
            this.guard.reset();
        this.refreshStatus();
    }
    sessionLines() {
        const s = this.state;
        const a = (0, accounts_1.activeAccount)(s);
        const row = (k, v) => `${(0, style_1.faint)((0, style_1.fit)(k, 12))}${v}`;
        const remembered = s.dirPrefs[this.cwd];
        const remAcct = remembered && s.accounts.find((x) => x.id === remembered.accountId);
        return [
            row("account", a ? (0, ui_1.accountLabel)(a) : (0, style_1.muted)("none")),
            row("quota", a ? (0, ui_1.quotaCell)(a) : (0, style_1.muted)("—")),
            row("autoswitch", (s.settings.autoswitch ? (0, style_1.good)("on") : (0, style_1.warnc)("off")) +
                (0, style_1.muted)(` · storm guard ${this.guard.count()}/${s.settings.switchLoopMax} hops per ${Math.round(s.settings.switchLoopWindowMs / 60000)}m`)),
            row("session", `${(0, style_1.elapsed)(Date.now() - this.startedAt)}${(0, style_1.muted)(` · ${this.switches} switch${this.switches === 1 ? "" : "es"} · agy ${this.pty.alive ? "running" : "stopped"}`)}`),
            row("resume", `agy ${(0, flows_1.resumeArgs)(s, this.conversationId).join(" ")}${this.conversationId ? "" : (0, style_1.muted)("  (no conversation id seen yet)")}`),
            row("folder", `${(0, ui_1.tildify)(this.cwd)}${remAcct ? (0, style_1.muted)(` · remembers ${remAcct.name} (${(0, style_1.relTime)(remembered.updatedAt)})`) : ""}`),
            row("agy", `${this.agyPath}${this.agyArgs.length ? (0, style_1.muted)(" " + this.agyArgs.join(" ")) : ""}`),
            row("config", (0, style_1.muted)((0, ui_1.tildify)((0, config_1.stateFile)()))),
        ];
    }
    async quit() {
        this.phase = "ended";
        await this.pty.terminate();
        this.doneResolve();
    }
    /* -------------------------------------------------------------- misc */
    flowContext() {
        return {
            screen: this.screen,
            pty: this.pty,
            overlay: this.overlay,
            state: this.state,
            cwd: this.cwd,
            agyPath: this.agyPath,
            endSession: () => {
                process.exitCode = 1;
                this.phase = "ended";
                this.doneResolve();
            },
            recentOutput: () => this.outputWindow,
            conversationId: () => this.conversationId,
            spawnAgy: (args) => this.spawnAgy(args),
            toast: (t, k, ms) => this.toast(t, k, ms),
        };
    }
    toast(text, kind = "info", ms = 4000) {
        this.toastState = { kind, text };
        if (this.toastTimer)
            clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => {
            this.toastTimer = null;
            this.toastState = null;
            this.refreshStatus();
        }, ms);
        this.toastTimer.unref?.();
        this.refreshStatus();
    }
    clearToast() {
        if (this.toastTimer)
            clearTimeout(this.toastTimer);
        this.toastTimer = null;
        this.toastState = null;
        this.refreshStatus();
    }
    refreshStatus() {
        if (this.phase === "ended" && !this.shuttingDown)
            return;
        this.screen.setStatus((0, ui_1.statusBar)({ state: this.state, cols: this.screen.cols, toast: this.toastState }));
    }
    async shutdown(code) {
        if (this.shuttingDown)
            return;
        this.shuttingDown = true;
        this.phase = "ended";
        if (this.toastTimer)
            clearTimeout(this.toastTimer);
        this.overlay.dispose();
        await this.screen.hideOverlay();
        this.pty.killNow();
        await this.screen.printBlock([
            "",
            ...(0, ui_1.goodbye)({
                elapsedMs: Date.now() - this.startedAt,
                switches: this.switches,
                accounts: this.state.accounts.length,
                cols: this.screen.cols,
            }),
        ]);
        await this.screen.restore();
        if (code !== undefined)
            process.exit(code);
    }
    /** For tests. */
    get account() {
        return (0, accounts_1.activeAccount)(this.state);
    }
}
exports.Application = Application;
