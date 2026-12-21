/* Application: owns the screen, the agy session, input routing, overlays,
 * limit handling and the flows. This is what makes geminiswitcher feel like
 * one tool instead of a wrapper.
 */
import { Account, AppPhase, LimitEvent, State } from "./types";
import { VERSION, stateFile } from "./config";
import { Screen } from "./screen";
import { PtyHost, resolveBin } from "./pty_host";
import { InputRouter } from "./input";
import { OverlayHost } from "./overlay";
import { LimitDetector, SwitchGuard, extractConversationId } from "./limits";
import { activeAccount, dirAccount, ensureActiveSlot, removeAccount } from "./accounts";
import { saveState } from "./store";
import { CmdEnv, Ui, commandRegistry, runCommand } from "./commands";
import { FlowContext, addFlow, resumeArgs, switchFlow, writeHandoffFile } from "./flows";
import { Card, Palette, Picker, TextInput, ToggleList, confirm } from "./widgets";
import { badc, bold, elapsed, faint, fit, good, muted, relTime, warnc } from "./style";
import { ToastKind, accountLabel, cli, goodbye, quotaCell, record, statusBar, tildify, welcomeCard } from "./ui";

const OUTPUT_WINDOW = 16_000;

export class Application {
  private screen = new Screen();
  private pty: PtyHost;
  private router: InputRouter;
  private overlay: OverlayHost;
  private detector = new LimitDetector();
  private guard: SwitchGuard;
  private phase: AppPhase = "starting";
  private flowRunning = false;
  private outputWindow = "";
  private lastHardLimitAt = 0;
  private conversationId: string | null = null;
  private toastState: { kind: ToastKind; text: string } | null = null;
  private toastTimer: NodeJS.Timeout | null = null;
  private startedAt = Date.now();
  private switches = 0;
  private doneResolve!: () => void;
  private done = new Promise<void>((r) => (this.doneResolve = r));
  private env: CmdEnv;
  private shuttingDown = false;

  constructor(
    private state: State,
    private readonly agyArgs: string[],
    private readonly cwd: string,
    private readonly agyPath = state.settings.agyPath
  ) {
    this.guard = new SwitchGuard(state.settings.switchLoopMax, state.settings.switchLoopWindowMs);
    this.pty = new PtyHost(agyPath, agyArgs, cwd, {
      onData: (d) => this.onPtyData(d),
      onExit: (c) => this.onPtyExit(c),
    });
    this.router = new InputRouter({
      onAgyKey: (ch) => this.pty.write(ch),
      onPaletteOpen: (prefill) => void this.openPalette(prefill),
      onOverlayKey: (ch) => this.overlay.key(ch),
      onLineSubmit: (line) => this.detector.noteUserInput(line),
      onLineChange: (line) => this.detector.notePendingInput(line),
    });
    this.overlay = new OverlayHost(this.screen, this.router);
    this.env = this.makeEnv();
  }

  /* ------------------------------------------------------------ startup */

  async run(): Promise<void> {
    if (!this.screen.isTTY) {
      cli.err("geminiswitcher needs an interactive terminal (stdin and stdout must be a TTY).");
      process.exitCode = 1;
      return;
    }
    const bin = resolveBin(this.agyPath);
    if (!bin) {
      cli.err(`can't find ${bold(this.agyPath)} on your PATH.`);
      cli.line(muted(`  install the Antigravity CLI, or point at it with ${bold("--agy-path /path/to/agy")}`));
      process.exitCode = 1;
      return;
    }

    // Directory memory wins.
    const remembered = dirAccount(this.state, this.cwd);
    if (remembered && remembered.id !== this.state.activeAccountId) {
      this.state.activeAccountId = remembered.id;
      saveState(this.state);
    }
    const acct = activeAccount(this.state);
    if (!acct) {
      cli.err("no active account. run geminiswitcher --add to connect one.");
      process.exitCode = 1;
      return;
    }
    let slot: Awaited<ReturnType<typeof ensureActiveSlot>>;
    try {
      slot = await ensureActiveSlot(this.state);
    } catch (e) {
      cli.err(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
      return;
    }

    process.on("exit", () => this.screen.emergencyRestore());
    for (const sig of ["SIGTERM", "SIGHUP"] as const) {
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
    await this.screen.printBlock(
      welcomeCard({
        version: VERSION,
        cwd: this.cwd,
        account: acct,
        remembered: !!remembered,
        autoswitch: this.state.settings.autoswitch,
        accounts: this.state.accounts.length,
        cols: this.screen.cols,
      })
    );
    await this.screen.reserveStatus();
    this.phase = "ready";
    this.refreshStatus();
    if (slot === "missing") this.toast(`${acct.name}'s token is missing from the keyring vault — /remove and /add it again`, "bad", 15000);
    else if (slot === "refreshed") this.toast(`keyring slot re-synced to ${acct.name}`, "info");

    this.spawnAgy([]);
    await this.done;
    await this.shutdown();
  }

  private spawnAgy(extraArgs: string[]): boolean {
    try {
      this.router.resetLine();
      this.screen.resetChild();
      this.pty.spawn(extraArgs, this.screen.cols, this.screen.ptyRows);
      return true;
    } catch (e) {
      void this.screen.printBlock(
        record(badc(`couldn't launch ${this.agyPath}`), [muted(e instanceof Error ? e.message : String(e))], badc("✗"))
      );
      this.phase = "ended";
      this.doneResolve();
      return false;
    }
  }

  /* ------------------------------------------------------- PTY handling */

  private onPtyData(data: string): void {
    this.screen.child(data);
    this.outputWindow = (this.outputWindow + data).slice(-OUTPUT_WINDOW);
    const cid = extractConversationId(data);
    if (cid) this.conversationId = cid;
    this.learnQuota(data);
    const ev = this.detector.scan(data);
    if (ev) void this.onLimitEvent(ev);
  }

  private learnQuota(data: string): void {
    const acct = activeAccount(this.state);
    if (!acct) return;
    const planM = data.match(/google\s*ai\s*(pro|plus|ultra)/i) || data.match(/\bAI\s*(Pro|Plus|Ultra)\b/);
    const qM =
      data.match(/(\d{1,3})\s*%\s*(remaining|left|available)/i) || data.match(/(remaining|left)[^\n]{0,50}?(\d{1,3})\s*%/i);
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
        saveState(this.state);
      } catch {
        /* non-fatal */
      }
      this.refreshStatus();
    }
  }

  private onPtyExit(code: number): void {
    if (this.pty.expectedExit || this.flowRunning || this.phase === "ended") return;
    this.phase = "ended";
    void this.screen.printBlock(["", ...record(muted(`agy exited${code ? ` (code ${code})` : ""}`))]);
    this.doneResolve();
  }

  /* --------------------------------------------------- limit handling */

  private async onLimitEvent(ev: LimitEvent): Promise<void> {
    if (this.phase !== "ready" || this.flowRunning) return;
    const acct = activeAccount(this.state);
    const who = acct?.name ?? "this account";

    if (ev.kind === "soft") {
      this.toast(`heads up: ${who} — ${ev.signal}`, "warn", 30_000);
      return;
    }

    const now = Date.now();
    if (now - this.lastHardLimitAt < this.state.settings.limitCooldownMs) return;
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
    const switched = await this.runFlow(() => switchFlow(this.flowContext(), null, `limit on ${who}`, ev.signal));
    if (switched) {
      this.guard.record();
      this.switches++;
    }
  }

  /* ------------------------------------------------------------ palette */

  private async openPalette(prefill: string): Promise<void> {
    if (this.phase !== "ready" || this.flowRunning || this.overlay.isOpen) return;
    const res = await this.overlay.open(new Palette(commandRegistry(this.env), prefill));
    if (!res) return;
    try {
      await runCommand(res.cmd, res.args, this.env);
    } catch (e) {
      this.toast(e instanceof Error ? e.message : String(e), "bad", 8000);
    }
    this.refreshStatus();
  }

  /* ------------------------------------------------------------ commands */

  private async runFlow<T>(fn: () => Promise<T>): Promise<T | false> {
    if (this.flowRunning) {
      this.toast("hold on — already juggling something", "warn");
      return false;
    }
    this.flowRunning = true;
    this.clearToast();
    try {
      return await fn();
    } finally {
      this.flowRunning = false;
      this.outputWindow = "";
      this.refreshStatus();
    }
  }

  private makeEnv(): CmdEnv {
    const ov = this.overlay;
    const ui: Ui = {
      pick: (o) => ov.open(new Picker(o)),
      confirm: async (title, message, yes, no) => (await ov.open(confirm(title, message, yes, no))) === true,
      prompt: (o) => ov.open(new TextInput(o)),
      card: (title, lines) => ov.open(new Card(title, lines)),
      toggles: (title, items) => ov.open(new ToggleList(title, items)),
      toast: (t, k, ms) => this.toast(t, k, ms),
      get width() {
        return ov.width - 4;
      },
    };
    return {
      state: this.state,
      ui,
      switchTo: async (a, reason) => {
        const ok = await this.runFlow(() => switchFlow(this.flowContext(), a, reason));
        if (ok) this.switches++;
      },
      addAccount: async () => {
        await this.runFlow(() => addFlow(this.flowContext()));
      },
      removeAccount: (a) => removeAccount(this.state, a),
      setAutoswitch: (on) => this.setAutoswitch(on),
      writeHandoff: (reason) => {
        const acct = activeAccount(this.state);
        if (!acct) return null;
        try {
          return writeHandoffFile(this.flowContext(), acct, acct, reason);
        } catch (e) {
          this.toast(`couldn't write handoff.md: ${e instanceof Error ? e.message : String(e)}`, "bad", 8000);
          return null;
        }
      },
      forwardToAgy: (text) => {
        if (!this.pty.alive || !this.router.lineEmpty) return false;
        this.pty.write(text);
        this.router.noteExternalSubmit();
        return true;
      },
      save: () => {
        saveState(this.state);
        this.refreshStatus();
      },
      sessionLines: () => this.sessionLines(),
      quit: () => this.quit(),
    };
  }

  private setAutoswitch(on: boolean): void {
    this.state.settings.autoswitch = on;
    saveState(this.state);
    if (on) this.guard.reset();
    this.refreshStatus();
  }

  private sessionLines(): string[] {
    const s = this.state;
    const a = activeAccount(s);
    const row = (k: string, v: string) => `${faint(fit(k, 12))}${v}`;
    const remembered = s.dirPrefs[this.cwd];
    const remAcct = remembered && s.accounts.find((x) => x.id === remembered.accountId);
    return [
      row("account", a ? accountLabel(a) : muted("none")),
      row("quota", a ? quotaCell(a) : muted("—")),
      row(
        "autoswitch",
        (s.settings.autoswitch ? good("on") : warnc("off")) +
          muted(` · storm guard ${this.guard.count()}/${s.settings.switchLoopMax} hops per ${Math.round(s.settings.switchLoopWindowMs / 60000)}m`)
      ),
      row("session", `${elapsed(Date.now() - this.startedAt)}${muted(` · ${this.switches} switch${this.switches === 1 ? "" : "es"} · agy ${this.pty.alive ? "running" : "stopped"}`)}`),
      row("resume", `agy ${resumeArgs(s, this.conversationId).join(" ")}${this.conversationId ? "" : muted("  (no conversation id seen yet)")}`),
      row("folder", `${tildify(this.cwd)}${remAcct ? muted(` · remembers ${remAcct.name} (${relTime(remembered.updatedAt)})`) : ""}`),
      row("agy", `${this.agyPath}${this.agyArgs.length ? muted(" " + this.agyArgs.join(" ")) : ""}`),
      row("config", muted(tildify(stateFile()))),
    ];
  }

  private async quit(): Promise<void> {
    this.phase = "ended";
    await this.pty.terminate();
    this.doneResolve();
  }

  /* -------------------------------------------------------------- misc */

  private flowContext(): FlowContext {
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

  private toast(text: string, kind: ToastKind = "info", ms = 4000): void {
    this.toastState = { kind, text };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toastState = null;
      this.refreshStatus();
    }, ms);
    this.toastTimer.unref?.();
    this.refreshStatus();
  }

  private clearToast(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = null;
    this.toastState = null;
    this.refreshStatus();
  }

  private refreshStatus(): void {
    if (this.phase === "ended" && !this.shuttingDown) return;
    this.screen.setStatus(statusBar({ state: this.state, cols: this.screen.cols, toast: this.toastState }));
  }

  private async shutdown(code?: number): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.phase = "ended";
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.overlay.dispose();
    await this.screen.hideOverlay();
    this.pty.killNow();
    await this.screen.printBlock([
      "",
      ...goodbye({
        elapsedMs: Date.now() - this.startedAt,
        switches: this.switches,
        accounts: this.state.accounts.length,
        cols: this.screen.cols,
      }),
    ]);
    await this.screen.restore();
    if (code !== undefined) process.exit(code);
  }

  /** For tests. */
  get account(): Account | null {
    return activeAccount(this.state);
  }
}
