import { IBufferCell, IBufferLine } from "@xterm/headless";
export interface ScreenIO {
    write(s: string): void;
    size(): {
        cols: number;
        rows: number;
    };
}
/** Serialize one mirrored line back to ANSI (trailing default blanks trimmed). */
export declare function lineToAnsi(line: IBufferLine | undefined, cols: number, cell?: IBufferCell): string;
export declare class Screen {
    private readonly io;
    private mirror;
    private cell;
    private chain;
    private raw;
    private reserved;
    private overlayRows;
    private held;
    private pendingEscape;
    private childSavesCursor;
    private childCursorHidden;
    private childRegion;
    private statusText;
    private inputHandler;
    private listening;
    private dsrWaiter;
    private lastSize;
    private resizeHandlers;
    private resizeHooked;
    constructor(io?: ScreenIO);
    get cols(): number;
    get rows(): number;
    /** Rows that belong to agy (everything above the status bar). */
    get ptyRows(): number;
    get overlayOpen(): boolean;
    /** Max rows an overlay may take. */
    get overlayMax(): number;
    /** Run `fn` in order with every other screen operation. */
    enqueue(fn: () => void | Promise<void>): Promise<void>;
    /** Resolves once everything queued so far has been written. */
    flush(): Promise<void>;
    /** Output from agy. */
    child(data: string): void;
    /** Never join an incomplete escape to output from the next process. */
    resetChild(): void;
    /** Our own transcript text, printed into the scroll region. */
    print(text: string): Promise<void>;
    /** Print a block on a fresh line (moves to column 0 / new line first). */
    printBlock(lines: string[]): Promise<void>;
    private emitNow;
    private feed;
    /** Keep agy's scroll-region changes inside its own rows. */
    private rewriteRegion;
    private regionSeq;
    /** CUP to where the mirror says the cursor is. */
    private cursorTo;
    /** Save the cursor. DECSC unless agy uses it itself (we must not clobber its slot). */
    private saveSeq;
    private restoreSeq;
    setStatus(text: string): void;
    private drawStatusNow;
    /** Pin the status bar to the bottom row. */
    reserveStatus(): Promise<void>;
    releaseStatus(): Promise<void>;
    private releaseNow;
    /** Draw (or redraw) an overlay over the bottom rows of agy's area. */
    showOverlay(lines: string[]): Promise<void>;
    /** Remove the overlay: restore the exact cells beneath, then flush held output. */
    hideOverlay(): Promise<void>;
    private rowFromMirror;
    /** Plain-text dump of the mirrored screen (tests, debugging). */
    snapshot(): string[];
    /** Mirror cursor (0-based), for tests. */
    cursor(): {
        x: number;
        y: number;
    };
    get isTTY(): boolean;
    enterRaw(): void;
    exitRaw(): void;
    /** Start delivering keyboard input (minus our own DSR replies) to `handler`. */
    listen(handler: (d: Buffer) => void): void;
    private stopListening;
    private onStdin;
    /** Ask the terminal where the cursor is (DSR). Null if it doesn't answer. */
    private queryCursor;
    /**
     * Start from a clean screen without destroying history: whatever is on
     * screen is scrolled up into the terminal's scrollback, then the mirror
     * starts blank at the top-left — in sync with reality.
     */
    freshScreen(): Promise<void>;
    /** Hand the whole terminal to another program (e.g. agy login). */
    suspend(): Promise<void>;
    /** Take the terminal back after suspend(). */
    resume(): Promise<void>;
    onResize(fn: () => void): void;
    /** Orderly goodbye: bar gone, region reset, cursor visible, cooked mode. */
    restore(): Promise<void>;
    /** Last-resort synchronous cleanup (process 'exit', fatal errors). */
    emergencyRestore(): void;
}
