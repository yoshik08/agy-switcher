/* Owns the agy child process: spawn, write, resize, graceful terminate.
 * Emits output/exit events to the application; it never interprets content.
 */
import * as pty from "node-pty";

export interface PtyEvents {
  onData(data: string): void;
  onExit(code: number): void;
}

export class PtyHost {
  private child: pty.IPty | null = null;
  private expectExit = false;
  /** Exit waiters for children we are terminating, keyed by child. */
  private exitWaiters = new Map<pty.IPty, () => void>();

  constructor(
    private readonly bin: string,
    private readonly baseArgs: string[],
    private readonly cwd: string,
    private readonly events: PtyEvents
  ) {}

  get alive(): boolean {
    return this.child !== null;
  }

  spawn(extraArgs: string[], cols: number, rows: number): void {
    if (this.child) throw new Error("pty already running");
    this.expectExit = false;
    this.child = pty.spawn(this.bin, [...this.baseArgs, ...extraArgs], {
      name: "xterm-256color",
      cols,
      rows,
      cwd: this.cwd,
      env: process.env as Record<string, string>,
    });
    const child = this.child;
    child.onData((d: string) => {
      // Ignore late output from a child we already let go of.
      if (this.child === child) this.events.onData(d);
    });
    child.onExit(({ exitCode }) => {
      const waiter = this.exitWaiters.get(child);
      if (waiter) {
        // A child we terminated on purpose: never report it as agy exiting,
        // and never clobber a replacement child that may already be running.
        this.exitWaiters.delete(child);
        waiter();
        return;
      }
      if (this.child !== child) return;
      this.child = null;
      this.events.onExit(exitCode);
    });
  }

  write(data: string): void {
    if (this.child) this.child.write(data);
  }

  resize(cols: number, rows: number): void {
    if (this.child) {
      try {
        this.child.resize(cols, rows);
      } catch {
        /* ignore */
      }
    }
  }

  /** SIGTERM, wait for the exit, then SIGKILL. Marks the exit as expected. */
  async terminate(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child) return;
    this.expectExit = true;
    await new Promise<void>((resolve) => {
      let done = false;
      let force: NodeJS.Timeout | undefined;
      let giveUp: NodeJS.Timeout | undefined;
      const finish = () => {
        if (done) return;
        done = true;
        this.exitWaiters.delete(child);
        if (force) clearTimeout(force);
        if (giveUp) clearTimeout(giveUp);
        resolve();
      };
      this.exitWaiters.set(child, finish);
      try {
        child.kill("SIGTERM");
      } catch {
        /* already gone */
      }
      force = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* gone */
        }
        giveUp = setTimeout(finish, 1000);
      }, 2500);
    });
  }

  /** Was the most recent exit one we initiated? */
  get expectedExit(): boolean {
    return this.expectExit;
  }

  killNow(): void {
    if (this.child) {
      this.exitWaiters.set(this.child, () => undefined);
      try {
        this.child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
      this.child = null;
    }
  }
}
