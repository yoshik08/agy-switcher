"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OverlayHost = void 0;
class OverlayHost {
    screen;
    router;
    current = null;
    resolve = null;
    tick = 0;
    timer = null;
    pendingHide = null;
    constructor(screen, router) {
        this.screen = screen;
        this.router = router;
    }
    get isOpen() {
        return this.current !== null;
    }
    get isBlocking() {
        return !!this.current?.blocking;
    }
    /** Rows an overlay may use: leave agy's top line peeking through. */
    get maxRows() {
        return Math.max(3, this.screen.ptyRows - 1);
    }
    get width() {
        return this.screen.cols;
    }
    open(w) {
        if (this.current)
            this.finish(null);
        if (this.pendingHide) {
            clearImmediate(this.pendingHide);
            this.pendingHide = null;
        }
        this.current = w;
        this.router.setMode(w.blocking ? "blocking" : "overlay");
        if (w.animated) {
            this.timer = setInterval(() => {
                this.tick++;
                this.redraw();
            }, 110);
            this.timer.unref?.();
        }
        this.redraw();
        return new Promise((res) => {
            this.resolve = res;
        });
    }
    /** A key from the router (overlay mode). */
    key(k) {
        const w = this.current;
        if (!w || w.blocking)
            return;
        const r = w.key(k);
        if (r.done)
            this.finish(r.value);
        else
            this.redraw();
    }
    redraw() {
        const w = this.current;
        if (!w)
            return;
        void this.screen.showOverlay(w.render(this.screen.cols, this.maxRows, this.tick));
    }
    /** Dismiss whatever is open as if the user pressed esc. */
    cancel() {
        if (this.current && !this.current.blocking)
            this.finish(null);
    }
    /** Close now (no deferral) and resolve once the screen is restored. */
    async closeNow() {
        if (this.current)
            this.finish(undefined, false);
        if (this.pendingHide) {
            clearImmediate(this.pendingHide);
            this.pendingHide = null;
        }
        await this.screen.hideOverlay();
    }
    finish(value, deferHide = true) {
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
                if (!this.current)
                    void this.screen.hideOverlay();
            });
        }
        res?.(value);
    }
    dispose() {
        if (this.timer)
            clearInterval(this.timer);
        if (this.pendingHide)
            clearImmediate(this.pendingHide);
        this.timer = null;
        this.pendingHide = null;
        const res = this.resolve;
        this.current = null;
        this.resolve = null;
        res?.(null);
    }
}
exports.OverlayHost = OverlayHost;
