"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InputRouter = void 0;
exports.tokenizeKeys = tokenizeKeys;
/* Input routing with explicit modes.
 *
 *   agy      — keystrokes go to the agy PTY. We track a best-effort line
 *              buffer; a "/" typed on an empty line (or Ctrl+G anywhere)
 *              opens the command palette instead of reaching agy.
 *   overlay  — keystrokes go to whatever overlay is open (palette, picker,
 *              dialog…). Pasted newlines arrive as spaces.
 *   blocking — a flow (switch/add) owns the screen; keys are swallowed.
 *
 * If line tracking ever desyncs (fancy editing in agy), the worst case is a
 * missed "/" — the user still has Ctrl+G. Nothing is ever misrouted silently.
 */
const string_decoder_1 = require("string_decoder");
/** Bracketed-paste markers: they wrap pasted text and don't move agy's cursor. */
const PASTE_MARKERS = new Set(["\x1b[200~", "\x1b[201~"]);
/**
 * Split raw terminal input into keys: plain characters, and whole escape
 * sequences (CSI "\x1b[...X", SS3 "\x1bOX", Alt+key "\x1bX"). A lone ESC at
 * the end of a chunk is the Esc key itself.
 */
function tokenizeKeys(text) {
    const chars = Array.from(text);
    const out = [];
    let i = 0;
    while (i < chars.length) {
        const c = chars[i];
        if (c !== "\x1b" || i + 1 >= chars.length || chars[i + 1] === "\x1b") {
            out.push(c);
            i++;
            continue;
        }
        const next = chars[i + 1];
        if (next === "[") {
            let j = i + 2;
            while (j < chars.length) {
                const code = chars[j].charCodeAt(0);
                j++;
                if (code >= 0x40 && code <= 0x7e)
                    break;
            }
            out.push(chars.slice(i, j).join(""));
            i = j;
        }
        else if (next === "O" && i + 2 < chars.length) {
            out.push(chars.slice(i, i + 3).join(""));
            i += 3;
        }
        else {
            out.push(c + next);
            i += 2;
        }
    }
    return out;
}
const PALETTE_KEYS = new Set(["\x07"]); // Ctrl+G
class InputRouter {
    events;
    mode = "agy";
    decoder = new string_decoder_1.StringDecoder("utf8");
    line = "";
    lineTrusted = true;
    inPaste = false;
    constructor(events) {
        this.events = events;
    }
    get current() {
        return this.mode;
    }
    setMode(m) {
        if (m === this.mode)
            return;
        this.mode = m;
        this.inPaste = false;
    }
    /** A fresh agy process starts with an empty prompt. */
    resetLine() {
        this.line = "";
        this.lineTrusted = true;
        this.inPaste = false;
    }
    /** Raw bytes from the terminal. */
    feed = (data) => {
        const text = typeof data === "string" ? data : this.decoder.write(data);
        for (const key of tokenizeKeys(text))
            this.handleKey(key);
    };
    /** True when the tracked agy input line is known to be empty. */
    get lineEmpty() {
        return this.lineTrusted && this.line === "";
    }
    /** Route a single key (a character or a whole escape sequence). Public for testing. */
    handleKey(ch) {
        this.route(ch);
    }
    route(ch) {
        if (this.mode === "overlay") {
            if (PASTE_MARKERS.has(ch)) {
                this.inPaste = ch === "\x1b[200~";
                return;
            }
            this.events.onOverlayKey(this.inPaste && (ch === "\r" || ch === "\n") ? " " : ch);
            return;
        }
        if (this.mode === "blocking") {
            this.events.onBlockingKey?.(ch);
            return;
        }
        this.routeAgy(ch);
    }
    routeAgy(ch) {
        this.routeAgyKey(ch);
        this.events.onLineChange?.(this.lineTrusted ? this.line : "");
    }
    routeAgyKey(ch) {
        // Escape sequences (arrows, Esc, Alt+key, paste markers): forward whole,
        // and distrust the line buffer since agy may have moved its cursor.
        if (PASTE_MARKERS.has(ch)) {
            this.inPaste = ch === "\x1b[200~";
            this.events.onAgyKey(ch);
            return;
        }
        // Pasted text goes to agy verbatim: a pasted "/" or newline must not open
        // the palette or count as a submit.
        if (this.inPaste) {
            if (this.lineTrusted)
                this.line += ch === "\r" || ch === "\n" ? " " : ch;
            this.events.onAgyKey(ch);
            return;
        }
        if (ch.startsWith("\x1b")) {
            this.lineTrusted = false;
            this.events.onAgyKey(ch);
            return;
        }
        if (PALETTE_KEYS.has(ch)) {
            this.events.onPaletteOpen("/");
            return;
        }
        switch (ch) {
            case "\r":
            case "\n":
                if (this.lineTrusted && this.line.trim())
                    this.events.onLineSubmit?.(this.line);
                this.line = "";
                this.lineTrusted = true;
                this.events.onAgyKey(ch === "\n" ? "\r" : ch);
                return;
            case "\x7f":
                if (this.lineTrusted && this.line.length > 0)
                    this.line = this.line.slice(0, -1);
                this.events.onAgyKey(ch);
                return;
            case "\x03": // Ctrl+C
            case "\x15": // Ctrl+U
                this.line = "";
                this.lineTrusted = true;
                this.events.onAgyKey(ch);
                return;
            default:
                break;
        }
        // "/" on a trusted-empty line opens the palette (swallowed, prefilled).
        if (ch === "/" && this.lineTrusted && this.line === "") {
            this.events.onPaletteOpen("/");
            return;
        }
        if (ch >= " " || ch === "\t") {
            if (this.lineTrusted)
                this.line += ch;
        }
        else if (ch !== "\x04" && ch !== "\x0c") {
            this.lineTrusted = false;
        }
        this.events.onAgyKey(ch);
    }
    /** The app calls this when it submits a line to agy by other means. */
    noteExternalSubmit() {
        this.line = "";
        this.lineTrusted = true;
    }
}
exports.InputRouter = InputRouter;
