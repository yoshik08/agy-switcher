/* Hosts one overlay widget at a time: routes keys to it, redraws it (and
 * animates spinners), resolves a promise with its value when it's done.
 *
 * Closing is deferred by one macrotask so that chained dialogs (picker →
 * confirm) swap in place instead of flashing agy's screen in between.
 */
import { Screen } from "./screen";
import { InputRouter } from "./input";
import { Widget } from "./widgets";

export class OverlayHost {
  private current: Widget<unknown> | null = null;
  private resolve: ((v: unknown) => void) | null = null;
  private tick = 0;
  private timer: NodeJS.Timeout | null = null;
  private pendingHide: NodeJS.Immediate | null = null;

  constructor(
    private readonly screen: Screen,
    private readonly router: InputRouter
  ) {}

  get isOpen(): boolean {
    return this.current !== null;
  }

  get isBlocking(): boolean {
    return !!this.current?.blocking;
  }

  /** Rows an overlay may use: leave agy's top line peeking through. */
  get maxRows(): number {
    return Math.max(3, this.screen.ptyRows - 1);
  }

  get width(): number {
    return this.screen.cols;
  }

  open<T>(w: Widget<T>): Promise<T> {
    if (this.current) this.finish(null);
    if (this.pendingHide) {
      clearImmediate(this.pendingHide);
      this.pendingHide = null;
    }
    this.current = w as Widget<unknown>;
    this.router.setMode(w.blocking ? "blocking" : "overlay");
    if (w.animated) {
      this.timer = setInterval(() => {
        this.tick++;
        this.redraw();
      }, 110);
      this.timer.unref?.();
    }
    this.redraw();
    return new Promise<T>((res) => {
      this.resolve = res as (v: unknown) => void;
    });
  }

  /** A key from the router (overlay mode). */
  key(k: string): void {
    const w = this.current;
    if (!w || w.blocking) return;
    const r = w.key(k);
    if (r.done) this.finish(r.value);
    else this.redraw();
  }

  redraw(): void {
    const w = this.current;
    if (!w) return;
    void this.screen.showOverlay(w.render(this.screen.cols, this.maxRows, this.tick));
  }

  /** Dismiss whatever is open as if the user pressed esc. */
  cancel(): void {
    if (this.current && !this.current.blocking) this.finish(null);
  }

  /** Close now (no deferral) and resolve once the screen is restored. */
  async closeNow(): Promise<void> {
    if (this.current) this.finish(undefined, false);
    if (this.pendingHide) {
      clearImmediate(this.pendingHide);
      this.pendingHide = null;
    }
    await this.screen.hideOverlay();
  }

  private finish(value: unknown, deferHide = true): void {
    const res = this.resolve;
    this.current = null;
    this.resolve = null;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.router.setMode("agy");
    if (deferHide) {
      this.pendingHide = setImmediate(() => {
        this.pendingHide = null;
        if (!this.current) void this.screen.hideOverlay();
      });
    }
    res?.(value);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.pendingHide) clearImmediate(this.pendingHide);
    this.timer = null;
    this.pendingHide = null;
    const res = this.resolve;
    this.current = null;
    this.resolve = null;
    res?.(null);
  }
}
