/* Overlay widgets. Each one is a tiny state machine: render() to lines that
 * exactly fill a width, key() to react. The app's overlay host draws them via
 * Screen.showOverlay and resolves a promise with the widget's value.
 */
import {
  accent,
  badc,
  bold,
  box,
  faint,
  fit,
  good,
  gradient,
  inverse,
  muted,
  spinnerFrame,
  truncate,
  warnc,
  width,
  elapsed,
} from "./style";

export type KeyResult<T> = { done: false } | { done: true; value: T };

export interface Widget<T> {
  render(width: number, maxRows: number, tick: number): string[];
  key(k: string): KeyResult<T>;
  /** Redraw periodically (spinners). */
  readonly animated?: boolean;
  /** Keys are swallowed and never reach key(). */
  readonly blocking?: boolean;
}

const KEEP = { done: false } as const;
const done = <T>(value: T): KeyResult<T> => ({ done: true, value });

/* ------------------------------------------------------------------- keys */

export const keys = {
  up: (k: string) => k === "\x1b[A" || k === "\x1bOA" || k === "\x10",
  down: (k: string) => k === "\x1b[B" || k === "\x1bOB" || k === "\x0e",
  left: (k: string) => k === "\x1b[D" || k === "\x1bOD" || k === "\x02",
  right: (k: string) => k === "\x1b[C" || k === "\x1bOC" || k === "\x06",
  home: (k: string) => k === "\x1b[H" || k === "\x1bOH" || k === "\x1b[1~" || k === "\x01",
  end: (k: string) => k === "\x1b[F" || k === "\x1bOF" || k === "\x1b[4~" || k === "\x05",
  pgUp: (k: string) => k === "\x1b[5~",
  pgDown: (k: string) => k === "\x1b[6~",
  enter: (k: string) => k === "\r" || k === "\n",
  esc: (k: string) => k === "\x1b" || k === "\x1b\x1b",
  cancel: (k: string) => k === "\x1b" || k === "\x1b\x1b" || k === "\x03",
  backspace: (k: string) => k === "\x7f" || k === "\b",
  del: (k: string) => k === "\x1b[3~" || k === "\x04",
  tab: (k: string) => k === "\t",
  printable: (k: string) => !k.startsWith("\x1b") && k.length > 0 && k >= " " && k !== "\x7f",
};

/* -------------------------------------------------------------- line edit */

/** A one-line text editor with a fake block cursor. */
export class LineEdit {
  buf: string;
  cursor: number;

  constructor(initial = "") {
    this.buf = initial;
    this.cursor = initial.length;
  }

  set(v: string): void {
    this.buf = v;
    this.cursor = v.length;
  }

  /** Returns true if the key was an edit. */
  key(k: string): boolean {
    if (keys.left(k)) this.cursor = Math.max(0, this.cursor - 1);
    else if (keys.right(k)) this.cursor = Math.min(this.buf.length, this.cursor + 1);
    else if (keys.home(k)) this.cursor = 0;
    else if (keys.end(k)) this.cursor = this.buf.length;
    else if (keys.backspace(k)) {
      if (this.cursor === 0) return false;
      this.buf = this.buf.slice(0, this.cursor - 1) + this.buf.slice(this.cursor);
      this.cursor--;
    } else if (keys.del(k)) {
      this.buf = this.buf.slice(0, this.cursor) + this.buf.slice(this.cursor + 1);
    } else if (k === "\x15") {
      this.buf = this.buf.slice(this.cursor);
      this.cursor = 0;
    } else if (k === "\x0b") {
      this.buf = this.buf.slice(0, this.cursor);
    } else if (k === "\x17") {
      const left = this.buf.slice(0, this.cursor).replace(/\S+\s*$/, "");
      this.buf = left + this.buf.slice(this.cursor);
      this.cursor = left.length;
    } else if (keys.printable(k)) {
      const t = k.replace(/[\r\n]+/g, " ");
      this.buf = this.buf.slice(0, this.cursor) + t + this.buf.slice(this.cursor);
      this.cursor += t.length;
    } else return false;
    return true;
  }

  render(placeholder = ""): string {
    if (this.buf === "" && placeholder) return inverse(placeholder[0]) + muted(placeholder.slice(1));
    const before = this.buf.slice(0, this.cursor);
    const at = this.buf[this.cursor] ?? " ";
    const after = this.buf.slice(this.cursor + 1);
    return before + inverse(at) + after;
  }
}

/** Keep `sel` visible inside a window of `size` rows. */
function windowFor(sel: number, total: number, size: number): [number, number] {
  if (total <= size) return [0, total];
  let start = Math.max(0, sel - Math.floor(size / 2));
  start = Math.min(start, total - size);
  return [start, start + size];
}

function scrollHint(start: number, end: number, total: number): string | null {
  if (total <= end - start) return null;
  const up = start > 0 ? "↑" : " ";
  const dn = end < total ? "↓" : " ";
  return faint(`${up}${dn} ${end - start} of ${total}`);
}

/* ---------------------------------------------------------------- palette */

export interface ArgChoice {
  value: string;
  label?: string;
  detail?: string;
}

export interface PaletteCommand {
  name: string;
  usage: string;
  description: string;
  aliases?: string[];
  hidden?: boolean;
  completeArg?: (partial: string) => ArgChoice[];
}

export interface PaletteResult {
  cmd: string;
  args: string[];
}

export function fuzzyScore(query: string, target: string): number | null {
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (q === "") return 0;
  if (t.startsWith(q)) return -100 + t.length; // prefix beats everything
  let ti = 0;
  let score = 0;
  let last = -1;
  for (const qc of q) {
    const idx = t.indexOf(qc, ti);
    if (idx === -1) return null;
    score += idx - last - 1;
    last = idx;
    ti = idx + 1;
  }
  return score;
}

export class Palette implements Widget<PaletteResult | null> {
  private edit: LineEdit;
  private sel = 0;

  constructor(
    private readonly commands: PaletteCommand[],
    prefill = "/"
  ) {
    this.edit = new LineEdit(prefill.startsWith("/") ? prefill : "/" + prefill);
    this.selectExact();
  }

  get text(): string {
    return this.edit.buf;
  }

  private parts(): { name: string; rest: string; hasSpace: boolean } {
    const body = this.edit.buf.replace(/^\//, "");
    const m = body.match(/^(\S*)(\s+)?(.*)$/s)!;
    return { name: m[1], rest: m[3] ?? "", hasSpace: !!m[2] };
  }

  private find(name: string): PaletteCommand | undefined {
    const n = name.toLowerCase();
    return this.commands.find((c) => c.name === n || (c.aliases ?? []).includes(n));
  }

  /** Commands matching what's typed (empty query: all visible commands). */
  matches(): PaletteCommand[] {
    const q = this.parts().name.toLowerCase();
    const scored: Array<{ c: PaletteCommand; s: number }> = [];
    for (const c of this.commands) {
      const names = [c.name, ...(c.aliases ?? [])];
      // Hidden commands only show up once you've typed a prefix of them.
      if (c.hidden && (q === "" || !names.some((n) => n.startsWith(q)))) continue;
      const cands = names.map((n) => fuzzyScore(q, n)).filter((s): s is number => s !== null);
      if (cands.length === 0) continue;
      scored.push({ c, s: Math.min(...cands) });
    }
    if (q === "") return scored.map((x) => x.c);
    return scored.sort((a, b) => a.s - b.s).map((x) => x.c);
  }

  /** In argument mode: the command being completed and its choices. */
  private argMode(): { cmd: PaletteCommand; choices: ArgChoice[]; partial: string } | null {
    const { name, rest, hasSpace } = this.parts();
    if (!hasSpace) return null;
    const cmd = this.find(name);
    if (!cmd?.completeArg) return null;
    return { cmd, choices: cmd.completeArg(rest.trim().toLowerCase()), partial: rest.trim() };
  }

  key(k: string): KeyResult<PaletteResult | null> {
    if (keys.cancel(k)) return done(null);
    if (keys.backspace(k) && (this.edit.buf === "/" || this.edit.buf === "")) return done(null);
    if (keys.enter(k)) return this.submit();
    if (keys.tab(k)) {
      this.complete();
      return KEEP;
    }
    const listLen = this.argMode()?.choices.length ?? this.matches().length;
    if (keys.up(k)) {
      this.sel = listLen ? (this.sel - 1 + listLen) % listLen : 0;
      return KEEP;
    }
    if (keys.down(k)) {
      this.sel = listLen ? (this.sel + 1) % listLen : 0;
      return KEEP;
    }
    if (this.edit.key(k)) {
      if (!this.edit.buf.startsWith("/")) this.edit.set("/" + this.edit.buf);
      if (this.edit.cursor === 0) this.edit.cursor = 1;
      this.selectExact();
    }
    return KEEP;
  }

  // Typing an exact name should highlight it even when a longer prefix
  // match is listed first. Subsequent arrow keys always override that choice.
  private selectExact(): void {
    const arg = this.argMode();
    // Command matches are already scored with exact names first.
    this.sel = arg ? Math.max(0, arg.choices.findIndex((c) => c.value.toLowerCase() === arg.partial.toLowerCase())) : 0;
  }

  private complete(): void {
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
    if (m) this.edit.set(`/${m.name} `);
    this.sel = 0;
  }

  private submit(): KeyResult<PaletteResult | null> {
    const arg = this.argMode();
    const { name, rest } = this.parts();
    if (arg) {
      const typed = arg.partial;
      const chosen = arg.choices[this.sel]?.value ?? typed;
      return done({ cmd: arg.cmd.name, args: chosen ? [chosen] : [] });
    }
    const args = rest.split(/\s+/).filter(Boolean);
    const m = this.matches()[this.sel];
    if (m) return done({ cmd: m.name, args });
    if (name === "") return done(null);
    return done({ cmd: name.toLowerCase(), args });
  }

  render(w: number, maxRows: number): string[] {
    const inner = w - 4;
    const lines: string[] = [];
    lines.push(`${faint("›")} ${this.edit.render()}`);
    const room = Math.max(1, Math.min(8, maxRows - 3));
    const arg = this.argMode();
    if (arg) {
      if (arg.choices.length === 0) {
        lines.push(muted(`  no match for "${arg.partial}" — ⏎ runs it anyway`));
      } else {
        this.sel = Math.min(this.sel, arg.choices.length - 1);
        const [s, e] = windowFor(this.sel, arg.choices.length, room);
        const colW = Math.min(24, Math.max(...arg.choices.map((c) => width(c.label ?? c.value))) + 2);
        for (let i = s; i < e; i++) {
          const c = arg.choices[i];
          const on = i === this.sel;
          const lab = fit(c.label ?? c.value, colW);
          lines.push(`${on ? accent("❯") : " "} ${on ? bold(lab) : lab}${muted(c.detail ?? "")}`);
        }
      }
    } else {
      const ms = this.matches();
      if (ms.length === 0) {
        lines.push(muted(`  nothing called "/${this.parts().name}" — try /help`));
      } else {
        this.sel = Math.min(this.sel, ms.length - 1);
        const [s, e] = windowFor(this.sel, ms.length, room);
        const colW = Math.min(Math.floor(inner / 2), Math.max(...ms.map((c) => width(c.usage))) + 3);
        for (let i = s; i < e; i++) {
          const c = ms[i];
          const on = i === this.sel;
          const usage = fit(c.usage, colW);
          lines.push(`${on ? accent("❯") : " "} ${on ? gradient(usage.trimEnd()) + usage.slice(usage.trimEnd().length) : usage}${muted(c.description)}`);
        }
        const h = scrollHint(s, e, ms.length);
        if (h) lines[lines.length - 1] = fit(lines[lines.length - 1], inner - width(h) - 1) + " " + h;
      }
    }
    return box(lines, w, {
      title: gradient("✦ commands"),
      footer: muted(arg ? "↑↓ choose · tab fill · ⏎ go · esc close" : "↑↓ move · tab complete · ⏎ run · esc close"),
    });
  }
}

/* ----------------------------------------------------------------- picker */

export interface PickItem<T> {
  label: string;
  detail?: string;
  value: T;
  disabled?: boolean;
  /** Shown instead of detail when disabled. */
  note?: string;
}

export interface PickerOpts<T> {
  title: string;
  message?: string[];
  items: PickItem<T>[];
  initial?: number;
  footer?: string;
  numbered?: boolean;
}

export class Picker<T> implements Widget<T | null> {
  private sel: number;

  constructor(private readonly o: PickerOpts<T>) {
    this.sel = o.initial ?? 0;
    if (o.items[this.sel]?.disabled) this.move(1);
  }

  private move(d: number): void {
    const n = this.o.items.length;
    if (n === 0) return;
    for (let i = 1; i <= n; i++) {
      const j = (this.sel + d * i + n * n) % n;
      if (!this.o.items[j].disabled) {
        this.sel = j;
        return;
      }
    }
  }

  key(k: string): KeyResult<T | null> {
    if (keys.cancel(k) || k === "q") return done(null);
    if (keys.up(k) || k === "k") this.move(-1);
    else if (keys.down(k) || k === "j" || keys.tab(k)) this.move(1);
    else if (keys.enter(k)) {
      const it = this.o.items[this.sel];
      if (it && !it.disabled) return done(it.value);
    } else if (this.o.numbered && /^[1-9]$/.test(k)) {
      const it = this.o.items[parseInt(k, 10) - 1];
      if (it && !it.disabled) return done(it.value);
    }
    return KEEP;
  }

  render(w: number, maxRows: number): string[] {
    const inner = w - 4;
    const lines: string[] = [];
    for (const m of this.o.message ?? []) lines.push(m);
    if ((this.o.message ?? []).length) lines.push("");
    const room = Math.max(1, maxRows - 2 - lines.length);
    const items = this.o.items;
    const [s, e] = windowFor(this.sel, items.length, room);
    const labW = Math.min(Math.floor(inner * 0.45), Math.max(0, ...items.map((i) => width(i.label))) + (this.o.numbered ? 5 : 2));
    for (let i = s; i < e; i++) {
      const it = items[i];
      const on = i === this.sel;
      const num = this.o.numbered ? `${i + 1}. ` : "";
      const lab = fit(num + it.label, labW);
      const det = it.disabled ? faint(it.note ?? it.detail ?? "") : muted(it.detail ?? "");
      if (it.disabled) lines.push(`  ${faint(lab)}${det}`);
      else lines.push(`${on ? accent("❯") : " "} ${on ? accent(bold(lab)) : lab}${det}`);
    }
    const h = scrollHint(s, e, items.length);
    return box(lines, w, {
      title: this.o.title,
      footer: muted(this.o.footer ?? `↑↓ choose · ⏎ select · esc cancel`) + (h ? " " + h : ""),
    });
  }
}

export function confirm(title: string, message: string[], yes = "Yes", no = "No"): Picker<boolean> {
  return new Picker<boolean>({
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

/* ------------------------------------------------------------- text input */

export interface TextInputOpts {
  title: string;
  message?: string[];
  placeholder?: string;
  initial?: string;
  validate?: (v: string) => string | null;
}

export class TextInput implements Widget<string | null> {
  private edit: LineEdit;
  private error: string | null = null;

  constructor(private readonly o: TextInputOpts) {
    this.edit = new LineEdit(o.initial ?? "");
  }

  key(k: string): KeyResult<string | null> {
    if (keys.cancel(k)) return done(null);
    if (keys.enter(k)) {
      const v = this.edit.buf.trim() || (this.o.placeholder ?? "").trim();
      const e = v ? (this.o.validate?.(v) ?? null) : "type something first";
      if (e) {
        this.error = e;
        return KEEP;
      }
      return done(v);
    }
    if (keys.tab(k) && this.edit.buf === "" && this.o.placeholder) {
      this.edit.set(this.o.placeholder);
      return KEEP;
    }
    if (this.edit.key(k)) this.error = null;
    return KEEP;
  }

  render(w: number): string[] {
    const lines: string[] = [];
    for (const m of this.o.message ?? []) lines.push(m);
    if ((this.o.message ?? []).length) lines.push("");
    lines.push(`${gradient("❯")} ${this.edit.render(this.o.placeholder)}`);
    if (this.error) lines.push(badc(`  ${this.error}`));
    return box(lines, w, {
      title: this.o.title,
      footer: muted(this.o.placeholder ? "⏎ save · tab use suggestion · esc cancel" : "⏎ save · esc cancel"),
    });
  }
}

/* ------------------------------------------------------------------- card */

export class Card implements Widget<void> {
  private top = 0;
  private lastRoom = 1;

  constructor(
    private readonly title: string,
    private readonly lines: string[],
    private readonly footer = "esc close"
  ) {}

  key(k: string): KeyResult<void> {
    const max = Math.max(0, this.lines.length - this.lastRoom);
    if (keys.up(k) || k === "k") this.top = Math.max(0, this.top - 1);
    else if (keys.down(k) || k === "j") this.top = Math.min(max, this.top + 1);
    else if (keys.pgUp(k)) this.top = Math.max(0, this.top - this.lastRoom);
    else if (keys.pgDown(k) || k === " ") {
      if (this.top >= max) return done(undefined);
      this.top = Math.min(max, this.top + this.lastRoom);
    } else if (keys.cancel(k) || keys.enter(k) || k === "q") return done(undefined);
    return KEEP;
  }

  render(w: number, maxRows: number): string[] {
    const room = Math.max(1, maxRows - 2);
    this.lastRoom = room;
    const total = this.lines.length;
    this.top = Math.min(this.top, Math.max(0, total - room));
    const shown = this.lines.slice(this.top, this.top + room);
    const h = scrollHint(this.top, this.top + shown.length, total);
    return box(shown, w, {
      title: this.title,
      footer: muted(h ? `↑↓ scroll · ${this.footer}` : this.footer) + (h ? " " + h : ""),
    });
  }
}

/* ------------------------------------------------------------ toggle list */

export interface Toggle {
  label: string;
  detail: string;
  get(): boolean;
  set(v: boolean): void;
}

export class ToggleList implements Widget<void> {
  private sel = 0;

  constructor(
    private readonly title: string,
    private readonly items: Toggle[]
  ) {}

  key(k: string): KeyResult<void> {
    const n = this.items.length;
    if (keys.cancel(k) || k === "q") return done(undefined);
    if (keys.up(k) || k === "k") this.sel = (this.sel - 1 + n) % n;
    else if (keys.down(k) || k === "j" || keys.tab(k)) this.sel = (this.sel + 1) % n;
    else if (keys.enter(k) || k === " ") {
      const t = this.items[this.sel];
      t.set(!t.get());
    }
    return KEEP;
  }

  render(w: number, maxRows: number): string[] {
    const inner = w - 4;
    const labW = Math.min(Math.floor(inner * 0.4), Math.max(...this.items.map((t) => width(t.label))) + 3);
    const [s, e] = windowFor(this.sel, this.items.length, Math.max(1, maxRows - 2));
    const lines: string[] = [];
    for (let i = s; i < e; i++) {
      const t = this.items[i];
      const on = i === this.sel;
      const pill = t.get() ? good("● on ") : faint("○ off");
      const lab = fit(t.label, labW);
      lines.push(`${on ? accent("❯") : " "} ${pill}  ${on ? bold(lab) : lab}${muted(t.detail)}`);
    }
    return box(lines, w, { title: this.title, footer: muted("↑↓ move · space/⏎ toggle · esc done") });
  }
}

/* --------------------------------------------------------------- progress */

export type StepState = "pending" | "active" | "done" | "fail" | "skip";

export interface Step {
  label: string;
  state: StepState;
}

export class Progress implements Widget<void> {
  readonly animated = true;
  readonly blocking = true;
  private started = Date.now();
  steps: Step[];
  verb: string;
  note: string | null = null;

  constructor(
    private readonly title: string,
    labels: string[],
    verb: string
  ) {
    this.steps = labels.map((label) => ({ label, state: "pending" as StepState }));
    this.verb = verb;
  }

  /** Mark step i active (and everything before it done). */
  at(i: number, label?: string): void {
    this.steps.forEach((s, j) => {
      if (j < i && (s.state === "pending" || s.state === "active")) s.state = "done";
    });
    if (this.steps[i]) {
      this.steps[i].state = "active";
      if (label) this.steps[i].label = label;
    }
  }

  finish(state: StepState = "done"): void {
    for (const s of this.steps) if (s.state === "active" || s.state === "pending") s.state = state === "done" ? "done" : s.state === "active" ? state : "skip";
  }

  key(): KeyResult<void> {
    return KEEP;
  }

  render(w: number, _maxRows: number, tick: number): string[] {
    const lines: string[] = [];
    for (const s of this.steps) {
      const icon =
        s.state === "done"
          ? good("✓")
          : s.state === "active"
            ? spinnerFrame(tick)
            : s.state === "fail"
              ? badc("✗")
              : s.state === "skip"
                ? faint("–")
                : faint("·");
      const label = s.state === "pending" || s.state === "skip" ? faint(s.label) : s.state === "active" ? bold(s.label) : s.label;
      lines.push(`${icon} ${label}`);
    }
    if (this.note) lines.push(warnc(truncate(this.note, w - 6)));
    lines.push("");
    lines.push(`${spinnerFrame(tick + 3)} ${gradient(this.verb + "…", undefined, (tick % 40) / 40)} ${faint(`(${elapsed(Date.now() - this.started)})`)}`);
    return box(lines, w, { title: this.title, footer: faint("hang tight — keys are paused") });
  }
}
