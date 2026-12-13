export type InputMode = "agy" | "palette" | "blocking";
export interface RouterEvents {
    /** A keystroke for agy (already filtered). */
    onAgyKey(ch: string): void;
    /** User asked for the command palette. */
    onPaletteOpen(prefill: string): void;
    /** Keystroke while the palette is open. */
    onPaletteKey(ch: string): void;
    /** Keystroke while a blocking flow runs. Return true if handled. */
    onBlockingKey(ch: string): boolean;
    /** A line the user submitted to agy (best effort; only when tracking is trusted). */
    onLineSubmit?(line: string): void;
    /** The tracked input line changed (best effort; "" when untrusted or cleared). */
    onLineChange?(line: string): void;
}
/**
 * Split raw terminal input into keys: plain characters, and whole escape
 * sequences (CSI "\x1b[...X", SS3 "\x1bOX", Alt+key "\x1bX"). A lone ESC at
 * the end of a chunk is the Esc key itself.
 */
export declare function tokenizeKeys(text: string): string[];
export declare class InputRouter {
    private readonly events;
    private mode;
    private decoder;
    private line;
    private lineTrusted;
    private inPaste;
    constructor(events: RouterEvents);
    get current(): InputMode;
    setMode(m: InputMode): void;
    attach(): void;
    detach(): void;
    private onData;
    /** Route a single key (a character or a whole escape sequence). Public for testing. */
    handleKey(ch: string): void;
    private route;
    private routeAgy;
    private routeAgyKey;
    /** The app calls this when it submits a line to agy by other means. */
    noteExternalSubmit(): void;
}
