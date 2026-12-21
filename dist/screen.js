"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Screen = void 0;
exports.lineToAnsi = lineToAnsi;
/* Screen: owns the real terminal.
 *
 *  ┌──────────────────────────────┐ row 1
 *  │ scroll region: agy + our     │
 *  │ transcript lines             │  ← mirrored cell-for-cell in a headless
 *  │            ╭─ overlay ─────╮ │    xterm, so overlays can be drawn on top
 *  │            ╰───────────────╯ │    and the exact cells restored after
 *  ├──────────────────────────────┤ row N-1
 *  │ status bar                   │ row N (outside the scroll region)
 *  └──────────────────────────────┘
 *
 * Every write goes through one ordered queue: the mirror parses a chunk, then
 * the same bytes go to stdout. So whenever the queue runs one of our own
 * operations (status bar, overlay), the mirror is exactly what's on screen.
 *
 * While an overlay is open, output for the scroll region is held back (the
 * mirror stays frozen = the cells under the overlay are known), then flushed
 * in order once the overlay is gone. Nothing agy draws is ever corrupted.
 */
const headless_1 = require("@xterm/headless");
const stdoutIO = {
    write: (s) => {
        process.stdout.write(s);
    },
    size: () => ({ cols: process.stdout.columns || 80, rows: process.stdout.rows || 24 }),
};
/* xterm colour modes (see IBufferCell docs) */
const CM_P16 = 16777216;
const CM_P256 = 33554432;
const CM_RGB = 50331648;
function colorSgr(mode, color, fg) {
    if (mode === CM_P16) {
        if (color < 8)
            return `;${(fg ? 30 : 40) + color}`;
        return `;${(fg ? 90 : 100) + color - 8}`;
    }
    if (mode === CM_P256)
        return `;${fg ? 38 : 48};5;${color}`;
    if (mode === CM_RGB)
        return `;${fg ? 38 : 48};2;${(color >> 16) & 255};${(color >> 8) & 255};${color & 255}`;
    return "";
}
function cellSgr(c) {
    let s = "";
    if (c.isBold())
        s += ";1";
    if (c.isDim())
        s += ";2";
    if (c.isItalic())
        s += ";3";
    if (c.isUnderline())
        s += ";4";
    if (c.isBlink())
        s += ";5";
    if (c.isInverse())
        s += ";7";
    if (c.isInvisible())
        s += ";8";
    if (c.isStrikethrough())
        s += ";9";
    s += colorSgr(c.getFgColorMode(), c.getFgColor(), true);
    s += colorSgr(c.getBgColorMode(), c.getBgColor(), false);
    return s;
}
/** Serialize one mirrored line back to ANSI (trailing default blanks trimmed). */
function lineToAnsi(line, cols, cell) {
    if (!line)
        return "";
    // find last meaningful cell
    let end = Math.min(cols, line.length) - 1;
    for (; end >= 0; end--) {
        const c = line.getCell(end, cell);
        if (!c)
            continue;
        if ((c.getChars() !== "" && c.getChars() !== " ") || !c.isAttributeDefault())
            break;
    }
    let out = "";
    let last = "";
    for (let x = 0; x <= end; x++) {
        const c = line.getCell(x, cell);
        if (!c)
            break;
        if (c.getWidth() === 0)
            continue;
        const sgr = cellSgr(c);
        if (sgr !== last) {
            out += `\x1b[0${sgr}m`;
            last = sgr;
        }
        out += c.getChars() || " ";
    }
    return out + (last ? "\x1b[0m" : "");
}
// eslint-disable-next-line no-control-regex
const REGION_RE = /\x1b\[(\d*)(?:;(\d*))?r/g;
// eslint-disable-next-line no-control-regex
const REPAINT_RE = /\x1b\[[0-3]?J|\x1bc|\x1b\[\?(?:1049|1047|47)[hl]|\x1b\[\d*(?:;\d*)?r/;
// eslint-disable-next-line no-control-regex
const SAVE_RE = /\x1b7|\x1b\[s/;
// eslint-disable-next-line no-control-regex
const CURSOR_VIS_RE = /\x1b\[\?25([hl])/g;
class Screen {
    io;
    mirror;
    cell;
    chain = Promise.resolve();
    raw = false;
    reserved = false;
    overlayRows = 0;
    held = [];
    pendingEscape = "";
    childSavesCursor = false;
    childCursorHidden = false;
    childRegion = null;
    statusText = "";
    inputHandler = null;
    listening = false;
    dsrWaiter = null;
    lastSize;
    resizeHandlers = [];
    resizeHooked = false;
    constructor(io = stdoutIO) {
        this.io = io;
        this.lastSize = io.size();
        this.mirror = new headless_1.Terminal({
            cols: this.cols,
            rows: this.ptyRows,
            scrollback: 500,
            convertEol: true,
            allowProposedApi: true,
        });
    }
    /* ------------------------------------------------------------ geometry */
    get cols() {
        return Math.max(20, this.io.size().cols);
    }
    get rows() {
        return Math.max(3, this.io.size().rows);
    }
    /** Rows that belong to agy (everything above the status bar). */
    get ptyRows() {
        return Math.max(2, this.rows - 1);
    }
    get overlayOpen() {
        return this.overlayRows > 0;
    }
    /** Max rows an overlay may take. */
    get overlayMax() {
        return Math.max(3, this.ptyRows);
    }
    /* ------------------------------------------------------------- queueing */
    /** Run `fn` in order with every other screen operation. */
    enqueue(fn) {
        const p = this.chain.then(fn);
        this.chain = p.catch(() => undefined);
        return p;
    }
    /** Resolves once everything queued so far has been written. */
    flush() {
        return this.enqueue(() => undefined);
    }
    /** Output from agy. */
    child(data) {
        // PTY reads can split an escape sequence anywhere. Keep the unfinished
        // suffix out of both terminals so a status redraw cannot interrupt it.
        const chunk = this.pendingEscape + data;
        const suffix = /\x1b(?:\[[0-?]*[ -/]*)?$/.exec(chunk)?.[0] ?? "";
        this.pendingEscape = suffix.length <= 256 ? suffix : "";
        const complete = chunk.slice(0, chunk.length - this.pendingEscape.length);
        if (complete)
            void this.enqueue(() => this.emitNow(complete, true));
    }
    /** Never join an incomplete escape to output from the next process. */
    resetChild() {
        this.pendingEscape = "";
    }
    /** Our own transcript text, printed into the scroll region. */
    print(text) {
        return this.enqueue(() => this.emitNow(text, false));
    }
    /** Print a block on a fresh line (moves to column 0 / new line first). */
    printBlock(lines) {
        return this.enqueue(async () => {
            const b = this.mirror.buffer.active;
            const lead = b.cursorX > 0 ? "\r\n" : "";
            await this.emitNow(lead + lines.join("\r\n") + "\r\n", false);
        });
    }
    async emitNow(data, child) {
        if (this.overlayRows > 0) {
            this.held.push({ data, child });
            return;
        }
        await this.feed(data, child);
    }
    feed(data, child) {
        return new Promise((resolve) => {
            this.mirror.write(data, () => {
                let out = data;
                let reassert = false;
                if (child) {
                    if (SAVE_RE.test(data))
                        this.childSavesCursor = true;
                    let m;
                    CURSOR_VIS_RE.lastIndex = 0;
                    while ((m = CURSOR_VIS_RE.exec(data)))
                        this.childCursorHidden = m[1] === "l";
                    out = this.rewriteRegion(data);
                    reassert = REPAINT_RE.test(data);
                }
                this.io.write(out);
                if (reassert && this.reserved) {
                    this.io.write(this.regionSeq() + this.cursorTo());
                    this.drawStatusNow();
                }
                resolve();
            });
        });
    }
    /** Keep agy's scroll-region changes inside its own rows. */
    rewriteRegion(data) {
        if (!data.includes("r"))
            return data;
        return data.replace(REGION_RE, (_all, t, b) => {
            const top = t ? parseInt(t, 10) : 1;
            const bot = b ? parseInt(b, 10) : 0;
            if (!t && !b) {
                this.childRegion = null;
                return this.reserved ? `\x1b[1;${this.ptyRows}r` : "\x1b[r";
            }
            const bottom = bot && bot <= this.ptyRows ? bot : this.ptyRows;
            this.childRegion = [top, bottom];
            return this.reserved ? `\x1b[${top};${bottom}r` : `\x1b[${top};${bot || ""}r`;
        });
    }
    regionSeq() {
        const [t, b] = this.childRegion ?? [1, this.ptyRows];
        return `\x1b[${t};${Math.min(b, this.ptyRows)}r`;
    }
    /** CUP to where the mirror says the cursor is. */
    cursorTo() {
        const b = this.mirror.buffer.active;
        return `\x1b[${b.cursorY + 1};${Math.min(b.cursorX, this.cols - 1) + 1}H`;
    }
    /** Save the cursor. DECSC unless agy uses it itself (we must not clobber its slot). */
    saveSeq() {
        return this.childSavesCursor ? "" : "\x1b7";
    }
    restoreSeq() {
        return this.childSavesCursor ? "\x1b[0m" + this.cursorTo() : "\x1b8";
    }
    /* ------------------------------------------------------------ status bar */
    setStatus(text) {
        this.statusText = text;
        void this.enqueue(() => this.drawStatusNow());
    }
    drawStatusNow() {
        if (!this.reserved)
            return;
        this.io.write(`${this.saveSeq()}\x1b[${this.rows};1H\x1b[0m\x1b[2K${this.statusText}\x1b[0m${this.restoreSeq()}`);
    }
    /** Pin the status bar to the bottom row. */
    reserveStatus() {
        return this.enqueue(() => {
            if (this.reserved)
                return;
            this.reserved = true;
            this.io.write(this.regionSeq() + this.cursorTo());
            this.drawStatusNow();
        });
    }
    releaseStatus() {
        return this.enqueue(() => this.releaseNow());
    }
    releaseNow() {
        if (!this.reserved)
            return;
        this.reserved = false;
        this.io.write(`${this.saveSeq()}\x1b[${this.rows};1H\x1b[0m\x1b[2K${this.restoreSeq()}\x1b[r${this.cursorTo()}`);
    }
    /* --------------------------------------------------------------- overlay */
    /** Draw (or redraw) an overlay over the bottom rows of agy's area. */
    showOverlay(lines) {
        return this.enqueue(() => {
            const h = Math.min(lines.length, this.overlayMax);
            const top = this.ptyRows - h + 1;
            let s = "\x1b[?25l" + this.saveSeq();
            if (this.overlayRows > h) {
                for (let r = this.ptyRows - this.overlayRows + 1; r < top; r++)
                    s += this.rowFromMirror(r);
            }
            const shown = lines.slice(lines.length - h);
            shown.forEach((l, i) => {
                s += `\x1b[${top + i};1H\x1b[0m\x1b[2K${l}\x1b[0m`;
            });
            s += this.restoreSeq();
            this.overlayRows = h;
            this.io.write(s);
        });
    }
    /** Remove the overlay: restore the exact cells beneath, then flush held output. */
    hideOverlay() {
        return this.enqueue(async () => {
            if (this.overlayRows === 0)
                return;
            let s = this.saveSeq();
            for (let r = this.ptyRows - this.overlayRows + 1; r <= this.ptyRows; r++)
                s += this.rowFromMirror(r);
            s += this.restoreSeq();
            if (!this.childCursorHidden)
                s += "\x1b[?25h";
            this.overlayRows = 0;
            this.io.write(s);
            const held = this.held;
            this.held = [];
            for (const h of held)
                await this.feed(h.data, h.child);
        });
    }
    rowFromMirror(row) {
        const b = this.mirror.buffer.active;
        this.cell = this.cell ?? b.getNullCell();
        const line = b.getLine(b.viewportY + row - 1);
        return `\x1b[${row};1H\x1b[0m\x1b[2K${lineToAnsi(line, this.cols, this.cell)}`;
    }
    /** Plain-text dump of the mirrored screen (tests, debugging). */
    snapshot() {
        const b = this.mirror.buffer.active;
        const out = [];
        for (let y = 0; y < this.ptyRows; y++)
            out.push(b.getLine(b.viewportY + y)?.translateToString(true) ?? "");
        return out;
    }
    /** Mirror cursor (0-based), for tests. */
    cursor() {
        const b = this.mirror.buffer.active;
        return { x: b.cursorX, y: b.cursorY };
    }
    /* ------------------------------------------------------- terminal modes */
    get isTTY() {
        return !!process.stdout.isTTY && !!process.stdin.isTTY;
    }
    enterRaw() {
        if (process.stdin.isTTY && !this.raw) {
            process.stdin.setRawMode(true);
            this.raw = true;
        }
        if (process.stdin.isTTY)
            process.stdin.resume();
    }
    exitRaw() {
        if (this.raw) {
            try {
                if (process.stdin.isTTY)
                    process.stdin.setRawMode(false);
            }
            catch {
                /* ignore */
            }
            this.raw = false;
        }
    }
    /** Start delivering keyboard input (minus our own DSR replies) to `handler`. */
    listen(handler) {
        this.inputHandler = handler;
        if (!this.listening) {
            process.stdin.on("data", this.onStdin);
            this.listening = true;
        }
    }
    stopListening() {
        if (this.listening) {
            process.stdin.off("data", this.onStdin);
            this.listening = false;
        }
    }
    onStdin = (d) => {
        if (this.dsrWaiter) {
            const s = d.toString("latin1");
            // eslint-disable-next-line no-control-regex
            const m = /\x1b\[(\d+);(\d+)R/.exec(s);
            if (m) {
                const w = this.dsrWaiter;
                this.dsrWaiter = null;
                w({ row: parseInt(m[1], 10), col: parseInt(m[2], 10) });
                const rest = s.slice(0, m.index) + s.slice(m.index + m[0].length);
                if (!rest)
                    return;
                d = Buffer.from(rest, "latin1");
            }
        }
        this.inputHandler?.(d);
    };
    /** Ask the terminal where the cursor is (DSR). Null if it doesn't answer. */
    queryCursor(timeoutMs = 400) {
        if (!this.isTTY)
            return Promise.resolve(null);
        const hadListener = this.listening;
        if (!hadListener) {
            process.stdin.on("data", this.onStdin);
            this.listening = true;
        }
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.dsrWaiter = null;
                done(null);
            }, timeoutMs);
            const done = (p) => {
                clearTimeout(timer);
                if (!hadListener && !this.inputHandler)
                    this.stopListening();
                resolve(p);
            };
            this.dsrWaiter = done;
            this.io.write("\x1b[6n");
        });
    }
    /**
     * Start from a clean screen without destroying history: whatever is on
     * screen is scrolled up into the terminal's scrollback, then the mirror
     * starts blank at the top-left — in sync with reality.
     */
    freshScreen() {
        return this.enqueue(async () => {
            this.releaseNow();
            const pos = await this.queryCursor();
            const n = pos ? (pos.col > 1 ? pos.row : pos.row - 1) : this.rows;
            let s = "\x1b[0m";
            if (n > 0)
                s += `\x1b[${this.rows};1H` + "\n".repeat(n);
            s += "\x1b[H\x1b[J";
            this.io.write(s);
            this.mirror.reset();
            this.mirror.resize(this.cols, this.ptyRows);
            this.childRegion = null;
            this.childSavesCursor = false;
            this.childCursorHidden = false;
        });
    }
    /** Hand the whole terminal to another program (e.g. agy login). */
    suspend() {
        return this.enqueue(() => {
            this.releaseNow();
            this.io.write("\x1b[0m\x1b[?25h\r\n");
            this.stopListening();
            this.exitRaw();
            if (process.stdin.isTTY)
                process.stdin.pause();
        });
    }
    /** Take the terminal back after suspend(). */
    async resume() {
        this.enterRaw();
        if (this.inputHandler)
            this.listen(this.inputHandler);
        await this.freshScreen();
        await this.reserveStatus();
    }
    onResize(fn) {
        this.resizeHandlers.push(fn);
        if (this.resizeHooked)
            return;
        this.resizeHooked = true;
        process.stdout.on("resize", () => {
            void this.enqueue(() => {
                const old = this.lastSize;
                this.lastSize = this.io.size();
                this.mirror.resize(this.cols, this.ptyRows);
                if (this.reserved) {
                    let s = "";
                    if (old.rows <= this.rows)
                        s += `\x1b7\x1b[${old.rows};1H\x1b[2K\x1b8`;
                    s += this.regionSeq() + this.cursorTo();
                    this.io.write(s);
                    this.drawStatusNow();
                }
            }).then(() => {
                for (const h of this.resizeHandlers)
                    h();
            });
        });
    }
    /** Orderly goodbye: bar gone, region reset, cursor visible, cooked mode. */
    restore() {
        return this.enqueue(async () => {
            if (this.overlayRows > 0) {
                this.overlayRows = 0;
                const held = this.held;
                this.held = [];
                for (const h of held)
                    await this.feed(h.data, h.child);
            }
            this.releaseNow();
            this.io.write("\x1b[0m\x1b[?25h");
            this.stopListening();
            this.exitRaw();
            if (process.stdin.isTTY)
                process.stdin.pause();
        });
    }
    /** Last-resort synchronous cleanup (process 'exit', fatal errors). */
    emergencyRestore() {
        try {
            if (this.reserved)
                this.io.write("\x1b[r");
            this.io.write("\x1b[0m\x1b[?25h");
            this.reserved = false;
            this.exitRaw();
        }
        catch {
            /* ignore */
        }
    }
}
exports.Screen = Screen;
