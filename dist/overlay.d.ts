import { Screen } from "./screen";
import { InputRouter } from "./input";
import { Widget } from "./widgets";
export declare class OverlayHost {
    private readonly screen;
    private readonly router;
    private current;
    private resolve;
    private tick;
    private timer;
    private pendingHide;
    constructor(screen: Screen, router: InputRouter);
    get isOpen(): boolean;
    get isBlocking(): boolean;
    /** Rows an overlay may use: leave agy's top line peeking through. */
    get maxRows(): number;
    get width(): number;
    open<T>(w: Widget<T>): Promise<T>;
    /** A key from the router (overlay mode). */
    key(k: string): void;
    redraw(): void;
    /** Dismiss whatever is open as if the user pressed esc. */
    cancel(): void;
    /** Close now (no deferral) and resolve once the screen is restored. */
    closeNow(): Promise<void>;
    private finish;
    dispose(): void;
}
