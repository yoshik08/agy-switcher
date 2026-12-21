"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Progress = exports.ToggleList = exports.Card = exports.TextInput = exports.Picker = exports.Palette = exports.LineEdit = exports.keys = void 0;
exports.fuzzyScore = fuzzyScore;
exports.confirm = confirm;
/* Overlay widgets. Each one is a tiny state machine: render() to lines that
 * exactly fill a width, key() to react. The app's overlay host draws them via
 * Screen.showOverlay and resolves a promise with the widget's value.
 */
const style_1 = require("./style");
const KEEP = { done: false };
const done = (value) => ({ done: true, value });
/* ------------------------------------------------------------------- keys */
exports.keys = {
    up: (k) => k === "\x1b[A" || k === "\x1bOA" || k === "\x10",
    down: (k) => k === "\x1b[B" || k === "\x1bOB" || k === "\x0e",
    left: (k) => k === "\x1b[D" || k === "\x1bOD" || k === "\x02",
    right: (k) => k === "\x1b[C" || k === "\x1bOC" || k === "\x06",
    home: (k) => k === "\x1b[H" || k === "\x1bOH" || k === "\x1b[1~" || k === "\x01",
    end: (k) => k === "\x1b[F" || k === "\x1bOF" || k === "\x1b[4~" || k === "\x05",
    pgUp: (k) => k === "\x1b[5~",
    pgDown: (k) => k === "\x1b[6~",
    enter: (k) => k === "\r" || k === "\n",
    esc: (k) => k === "\x1b" || k === "\x1b\x1b",
    cancel: (k) => k === "\x1b" || k === "\x1b\x1b" || k === "\x03",
    backspace: (k) => k === "\x7f" || k === "\b",
    del: (k) => k === "\x1b[3~" || k === "\x04",
    tab: (k) => k === "\t",
    printable: (k) => !k.startsWith("\x1b") && k.length > 0 && k >= " " && k !== "\x7f",
};
/* -------------------------------------------------------------- line edit */
/** A one-line text editor with a fake block cursor. */
class LineEdit {
    buf;
    cursor;
    constructor(initial = "") {
        this.buf = initial;
        this.cursor = initial.length;
    }
    set(v) {
        this.buf = v;
        this.cursor = v.length;
    }
    /** Returns true if the key was an edit. */
    key(k) {
        if (exports.keys.left(k))
            this.cursor = Math.max(0, this.cursor - 1);
        else if (exports.keys.right(k))
            this.cursor = Math.min(this.buf.length, this.cursor + 1);
        else if (exports.keys.home(k))
            this.cursor = 0;
        else if (exports.keys.end(k))
            this.cursor = this.buf.length;
        else if (exports.keys.backspace(k)) {
            if (this.cursor === 0)
                return false;
            this.buf = this.buf.slice(0, this.cursor - 1) + this.buf.slice(this.cursor);
            this.cursor--;
        }
        else if (exports.keys.del(k)) {
            this.buf = this.buf.slice(0, this.cursor) + this.buf.slice(this.cursor + 1);
        }
        else if (k === "\x15") {
            this.buf = this.buf.slice(this.cursor);
            this.cursor = 0;
        }
        else if (k === "\x0b") {
            this.buf = this.buf.slice(0, this.cursor);
        }
        else if (k === "\x17") {
            const left = this.buf.slice(0, this.cursor).replace(/\S+\s*$/, "");
            this.buf = left + this.buf.slice(this.cursor);
            this.cursor = left.length;
        }
        else if (exports.keys.printable(k)) {
            const t = k.replace(/[\r\n]+/g, " ");
            this.buf = this.buf.slice(0, this.cursor) + t + this.buf.slice(this.cursor);
            this.cursor += t.length;
        }
        else
            return false;
        return true;
    }
    render(placeholder = "") {
        if (this.buf === "" && placeholder)
            return (0, style_1.inverse)(placeholder[0]) + (0, style_1.muted)(placeholder.slice(1));
        const before = this.buf.slice(0, this.cursor);
        const at = this.buf[this.cursor] ?? " ";
        const after = this.buf.slice(this.cursor + 1);
        return before + (0, style_1.inverse)(at) + after;
    }
}
exports.LineEdit = LineEdit;
/** Keep `sel` visible inside a window of `size` rows. */
function windowFor(sel, total, size) {
    if (total <= size)
        return [0, total];
    let start = Math.max(0, sel - Math.floor(size / 2));
    start = Math.min(start, total - size);
    return [start, start + size];
}
function scrollHint(start, end, total) {
    if (total <= end - start)
        return null;
    const up = start > 0 ? "↑" : " ";
    const dn = end < total ? "↓" : " ";
    return (0, style_1.faint)(`${up}${dn} ${end - start} of ${total}`);
}
function fuzzyScore(query, target) {
    const q = query.toLowerCase();
    const t = target.toLowerCase();
    if (q === "")
        return 0;
    if (t.startsWith(q))
        return -100 + t.length; // prefix beats everything
    let ti = 0;
    let score = 0;
    let last = -1;
    for (const qc of q) {
        const idx = t.indexOf(qc, ti);
        if (idx === -1)
            return null;
        score += idx - last - 1;
        last = idx;
        ti = idx + 1;
    }
    return score;
}
class Palette {
    commands;
    edit;
    sel = 0;
    constructor(commands, prefill = "/") {
        this.commands = commands;
        this.edit = new LineEdit(prefill.startsWith("/") ? prefill : "/" + prefill);
        this.selectExact();
    }
    get text() {
        return this.edit.buf;
    }
    parts() {
        const body = this.edit.buf.replace(/^\//, "");
        const m = body.match(/^(\S*)(\s+)?(.*)$/s);
        return { name: m[1], rest: m[3] ?? "", hasSpace: !!m[2] };
    }
    find(name) {
        const n = name.toLowerCase();
        return this.commands.find((c) => c.name === n || (c.aliases ?? []).includes(n));
    }
    /** Commands matching what's typed (empty query: all visible commands). */
    matches() {
        const q = this.parts().name.toLowerCase();
        const scored = [];
        for (const c of this.commands) {
            const names = [c.name, ...(c.aliases ?? [])];
            // Hidden commands only show up once you've typed a prefix of them.
            if (c.hidden && (q === "" || !names.some((n) => n.startsWith(q))))
                continue;
            const cands = names.map((n) => fuzzyScore(q, n)).filter((s) => s !== null);
            if (cands.length === 0)
                continue;
            scored.push({ c, s: Math.min(...cands) });
        }
        if (q === "")
            return scored.map((x) => x.c);
        return scored.sort((a, b) => a.s - b.s).map((x) => x.c);
    }
    /** In argument mode: the command being completed and its choices. */
    argMode() {
        const { name, rest, hasSpace } = this.parts();
        if (!hasSpace)
            return null;
        const cmd = this.find(name);
        if (!cmd?.completeArg)
            return null;
        return { cmd, choices: cmd.completeArg(rest.trim().toLowerCase()), partial: rest.trim() };
    }
    key(k) {
        if (exports.keys.cancel(k))
            return done(null);
        if (exports.keys.backspace(k) && (this.edit.buf === "/" || this.edit.buf === ""))
            return done(null);
        if (exports.keys.enter(k))
            return this.submit();
        if (exports.keys.tab(k)) {
            this.complete();
            return KEEP;
        }
        const listLen = this.argMode()?.choices.length ?? this.matches().length;
        if (exports.keys.up(k)) {
            this.sel = listLen ? (this.sel - 1 + listLen) % listLen : 0;
            return KEEP;
        }
        if (exports.keys.down(k)) {
            this.sel = listLen ? (this.sel + 1) % listLen : 0;
            return KEEP;
        }
        if (this.edit.key(k)) {
            if (!this.edit.buf.startsWith("/"))
                this.edit.set("/" + this.edit.buf);
            if (this.edit.cursor === 0)
                this.edit.cursor = 1;
            this.selectExact();
        }
        return KEEP;
    }
    // Typing an exact name should highlight it even when a longer prefix
    // match is listed first. Subsequent arrow keys always override that choice.
    selectExact() {
        const arg = this.argMode();
        // Command matches are already scored with exact names first.
        this.sel = arg ? Math.max(0, arg.choices.findIndex((c) => c.value.toLowerCase() === arg.partial.toLowerCase())) : 0;
    }
    complete() {
        const arg = this.argMode();
        if (arg) {
            const c = arg.choices[this.sel];
            if (c) {
                this.edit.set(`/${this.parts().name} ${c.value}`);
                this.selectExact();
            }
            return;
        }
        const m = this.matches()[this.sel];
        if (m)
            this.edit.set(`/${m.name} `);
        this.sel = 0;
    }
    submit() {
        const arg = this.argMode();
        const { name, rest } = this.parts();
        if (arg) {
            const typed = arg.partial;
            const chosen = arg.choices[this.sel]?.value ?? typed;
            return done({ cmd: arg.cmd.name, args: chosen ? [chosen] : [] });
        }
        const args = rest.split(/\s+/).filter(Boolean);
        const m = this.matches()[this.sel];
        if (m)
            return done({ cmd: m.name, args });
        if (name === "")
            return done(null);
        return done({ cmd: name.toLowerCase(), args });
    }
    render(w, maxRows) {
        const inner = w - 4;
        const lines = [];
        lines.push(`${(0, style_1.faint)("›")} ${this.edit.render()}`);
        const room = Math.max(1, Math.min(8, maxRows - 3));
        const arg = this.argMode();
        if (arg) {
            if (arg.choices.length === 0) {
                lines.push((0, style_1.muted)(`  no match for "${arg.partial}" — ⏎ runs it anyway`));
            }
            else {
                this.sel = Math.min(this.sel, arg.choices.length - 1);
                const [s, e] = windowFor(this.sel, arg.choices.length, room);
                const colW = Math.min(24, Math.max(...arg.choices.map((c) => (0, style_1.width)(c.label ?? c.value))) + 2);
                for (let i = s; i < e; i++) {
                    const c = arg.choices[i];
                    const on = i === this.sel;
                    const lab = (0, style_1.fit)(c.label ?? c.value, colW);
                    lines.push(`${on ? (0, style_1.accent)("❯") : " "} ${on ? (0, style_1.bold)(lab) : lab}${(0, style_1.muted)(c.detail ?? "")}`);
                }
            }
        }
        else {
            const ms = this.matches();
            if (ms.length === 0) {
                lines.push((0, style_1.muted)(`  nothing called "/${this.parts().name}" — try /help`));
            }
            else {
                this.sel = Math.min(this.sel, ms.length - 1);
                const [s, e] = windowFor(this.sel, ms.length, room);
                const colW = Math.min(Math.floor(inner / 2), Math.max(...ms.map((c) => (0, style_1.width)(c.usage))) + 3);
                for (let i = s; i < e; i++) {
                    const c = ms[i];
                    const on = i === this.sel;
                    const usage = (0, style_1.fit)(c.usage, colW);
                    lines.push(`${on ? (0, style_1.accent)("❯") : " "} ${on ? (0, style_1.gradient)(usage.trimEnd()) + usage.slice(usage.trimEnd().length) : usage}${(0, style_1.muted)(c.description)}`);
                }
                const h = scrollHint(s, e, ms.length);
                if (h)
                    lines[lines.length - 1] = (0, style_1.fit)(lines[lines.length - 1], inner - (0, style_1.width)(h) - 1) + " " + h;
            }
        }
        return (0, style_1.box)(lines, w, {
            title: (0, style_1.gradient)("✦ commands"),
            footer: (0, style_1.muted)(arg ? "↑↓ choose · tab fill · ⏎ go · esc close" : "↑↓ move · tab complete · ⏎ run · esc close"),
        });
    }
}
exports.Palette = Palette;
class Picker {
    o;
    sel;
    constructor(o) {
        this.o = o;
        this.sel = o.initial ?? 0;
        if (o.items[this.sel]?.disabled)
            this.move(1);
    }
    move(d) {
        const n = this.o.items.length;
        if (n === 0)
            return;
        for (let i = 1; i <= n; i++) {
            const j = (this.sel + d * i + n * n) % n;
            if (!this.o.items[j].disabled) {
                this.sel = j;
                return;
            }
        }
    }
    key(k) {
        if (exports.keys.cancel(k) || k === "q")
            return done(null);
        if (exports.keys.up(k) || k === "k")
            this.move(-1);
        else if (exports.keys.down(k) || k === "j" || exports.keys.tab(k))
            this.move(1);
        else if (exports.keys.enter(k)) {
            const it = this.o.items[this.sel];
            if (it && !it.disabled)
                return done(it.value);
        }
        else if (this.o.numbered && /^[1-9]$/.test(k)) {
            const it = this.o.items[parseInt(k, 10) - 1];
            if (it && !it.disabled)
                return done(it.value);
        }
        return KEEP;
    }
    render(w, maxRows) {
        const inner = w - 4;
        const lines = [];
        for (const m of this.o.message ?? [])
            lines.push(m);
        if ((this.o.message ?? []).length)
            lines.push("");
        const room = Math.max(1, maxRows - 2 - lines.length);
        const items = this.o.items;
        const [s, e] = windowFor(this.sel, items.length, room);
        const labW = Math.min(Math.floor(inner * 0.45), Math.max(0, ...items.map((i) => (0, style_1.width)(i.label))) + (this.o.numbered ? 5 : 2));
        for (let i = s; i < e; i++) {
            const it = items[i];
            const on = i === this.sel;
            const num = this.o.numbered ? `${i + 1}. ` : "";
            const lab = (0, style_1.fit)(num + it.label, labW);
            const det = it.disabled ? (0, style_1.faint)(it.note ?? it.detail ?? "") : (0, style_1.muted)(it.detail ?? "");
            if (it.disabled)
                lines.push(`  ${(0, style_1.faint)(lab)}${det}`);
            else
                lines.push(`${on ? (0, style_1.accent)("❯") : " "} ${on ? (0, style_1.accent)((0, style_1.bold)(lab)) : lab}${det}`);
        }
        const h = scrollHint(s, e, items.length);
        return (0, style_1.box)(lines, w, {
            title: this.o.title,
            footer: (0, style_1.muted)(this.o.footer ?? `↑↓ choose · ⏎ select · esc cancel`) + (h ? " " + h : ""),
        });
    }
}
exports.Picker = Picker;
function confirm(title, message, yes = "Yes", no = "No") {
    return new Picker({
        title,
        message,
        numbered: true,
        items: [
            { label: yes, value: true },
            { label: no, value: false },
        ],
        footer: "1/2 or ↑↓ ⏎ · esc = no",
    });
}
class TextInput {
    o;
    edit;
    error = null;
    constructor(o) {
        this.o = o;
        this.edit = new LineEdit(o.initial ?? "");
    }
    key(k) {
        if (exports.keys.cancel(k))
            return done(null);
        if (exports.keys.enter(k)) {
            const v = this.edit.buf.trim() || (this.o.placeholder ?? "").trim();
            const e = v ? (this.o.validate?.(v) ?? null) : "type something first";
            if (e) {
                this.error = e;
                return KEEP;
            }
            return done(v);
        }
        if (exports.keys.tab(k) && this.edit.buf === "" && this.o.placeholder) {
            this.edit.set(this.o.placeholder);
            return KEEP;
        }
        if (this.edit.key(k))
            this.error = null;
        return KEEP;
    }
    render(w) {
        const lines = [];
        for (const m of this.o.message ?? [])
            lines.push(m);
        if ((this.o.message ?? []).length)
            lines.push("");
        lines.push(`${(0, style_1.gradient)("❯")} ${this.edit.render(this.o.placeholder)}`);
        if (this.error)
            lines.push((0, style_1.badc)(`  ${this.error}`));
        return (0, style_1.box)(lines, w, {
            title: this.o.title,
            footer: (0, style_1.muted)(this.o.placeholder ? "⏎ save · tab use suggestion · esc cancel" : "⏎ save · esc cancel"),
        });
    }
}
exports.TextInput = TextInput;
/* ------------------------------------------------------------------- card */
class Card {
    title;
    lines;
    footer;
    top = 0;
    lastRoom = 1;
    constructor(title, lines, footer = "esc close") {
        this.title = title;
        this.lines = lines;
        this.footer = footer;
    }
    key(k) {
        const max = Math.max(0, this.lines.length - this.lastRoom);
        if (exports.keys.up(k) || k === "k")
            this.top = Math.max(0, this.top - 1);
        else if (exports.keys.down(k) || k === "j")
            this.top = Math.min(max, this.top + 1);
        else if (exports.keys.pgUp(k))
            this.top = Math.max(0, this.top - this.lastRoom);
        else if (exports.keys.pgDown(k) || k === " ") {
            if (this.top >= max)
                return done(undefined);
            this.top = Math.min(max, this.top + this.lastRoom);
        }
        else if (exports.keys.cancel(k) || exports.keys.enter(k) || k === "q")
            return done(undefined);
        return KEEP;
    }
    render(w, maxRows) {
        const room = Math.max(1, maxRows - 2);
        this.lastRoom = room;
        const total = this.lines.length;
        this.top = Math.min(this.top, Math.max(0, total - room));
        const shown = this.lines.slice(this.top, this.top + room);
        const h = scrollHint(this.top, this.top + shown.length, total);
        return (0, style_1.box)(shown, w, {
            title: this.title,
            footer: (0, style_1.muted)(h ? `↑↓ scroll · ${this.footer}` : this.footer) + (h ? " " + h : ""),
        });
    }
}
exports.Card = Card;
class ToggleList {
    title;
    items;
    sel = 0;
    constructor(title, items) {
        this.title = title;
        this.items = items;
    }
    key(k) {
        const n = this.items.length;
        if (exports.keys.cancel(k) || k === "q")
            return done(undefined);
        if (exports.keys.up(k) || k === "k")
            this.sel = (this.sel - 1 + n) % n;
        else if (exports.keys.down(k) || k === "j" || exports.keys.tab(k))
            this.sel = (this.sel + 1) % n;
        else if (exports.keys.enter(k) || k === " ") {
            const t = this.items[this.sel];
            t.set(!t.get());
        }
        return KEEP;
    }
    render(w, maxRows) {
        const inner = w - 4;
        const labW = Math.min(Math.floor(inner * 0.4), Math.max(...this.items.map((t) => (0, style_1.width)(t.label))) + 3);
        const [s, e] = windowFor(this.sel, this.items.length, Math.max(1, maxRows - 2));
        const lines = [];
        for (let i = s; i < e; i++) {
            const t = this.items[i];
            const on = i === this.sel;
            const pill = t.get() ? (0, style_1.good)("● on ") : (0, style_1.faint)("○ off");
            const lab = (0, style_1.fit)(t.label, labW);
            lines.push(`${on ? (0, style_1.accent)("❯") : " "} ${pill}  ${on ? (0, style_1.bold)(lab) : lab}${(0, style_1.muted)(t.detail)}`);
        }
        return (0, style_1.box)(lines, w, { title: this.title, footer: (0, style_1.muted)("↑↓ move · space/⏎ toggle · esc done") });
    }
}
exports.ToggleList = ToggleList;
class Progress {
    title;
    animated = true;
    blocking = true;
    started = Date.now();
    steps;
    verb;
    note = null;
    constructor(title, labels, verb) {
        this.title = title;
        this.steps = labels.map((label) => ({ label, state: "pending" }));
        this.verb = verb;
    }
    /** Mark step i active (and everything before it done). */
    at(i, label) {
        this.steps.forEach((s, j) => {
            if (j < i && (s.state === "pending" || s.state === "active"))
                s.state = "done";
        });
        if (this.steps[i]) {
            this.steps[i].state = "active";
            if (label)
                this.steps[i].label = label;
        }
    }
    finish(state = "done") {
        for (const s of this.steps)
            if (s.state === "active" || s.state === "pending")
                s.state = state === "done" ? "done" : s.state === "active" ? state : "skip";
    }
    key() {
        return KEEP;
    }
    render(w, _maxRows, tick) {
        const lines = [];
        for (const s of this.steps) {
            const icon = s.state === "done"
                ? (0, style_1.good)("✓")
                : s.state === "active"
                    ? (0, style_1.spinnerFrame)(tick)
                    : s.state === "fail"
                        ? (0, style_1.badc)("✗")
                        : s.state === "skip"
                            ? (0, style_1.faint)("–")
                            : (0, style_1.faint)("·");
            const label = s.state === "pending" || s.state === "skip" ? (0, style_1.faint)(s.label) : s.state === "active" ? (0, style_1.bold)(s.label) : s.label;
            lines.push(`${icon} ${label}`);
        }
        if (this.note)
            lines.push((0, style_1.warnc)((0, style_1.truncate)(this.note, w - 6)));
        lines.push("");
        lines.push(`${(0, style_1.spinnerFrame)(tick + 3)} ${(0, style_1.gradient)(this.verb + "…", undefined, (tick % 40) / 40)} ${(0, style_1.faint)(`(${(0, style_1.elapsed)(Date.now() - this.started)})`)}`);
        return (0, style_1.box)(lines, w, { title: this.title, footer: (0, style_1.faint)("hang tight — keys are paused") });
    }
}
exports.Progress = Progress;
