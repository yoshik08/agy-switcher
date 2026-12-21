/* Look & feel: colour capability, theme, text measuring, boxes, spinners and
 * the quirky copy. No dependencies — plain ANSI.
 */

/* ------------------------------------------------------------- capability */

export type ColorLevel = 0 | 1 | 2 | 3; // none, 16, 256, truecolor

export function detectColorLevel(env: NodeJS.ProcessEnv = process.env, isTTY = !!process.stdout.isTTY): ColorLevel {
  if ("NO_COLOR" in env && env.NO_COLOR !== "") return 0;
  const force = env.FORCE_COLOR;
  if (force === "0" || force === "false") return 0;
  if (!isTTY && !force) return 0;
  if (force === "3") return 3;
  if (force === "2") return 2;
  const ct = (env.COLORTERM ?? "").toLowerCase();
  if (ct === "truecolor" || ct === "24bit") return 3;
  if (env.WT_SESSION) return 3;
  const prog = env.TERM_PROGRAM ?? "";
  if (["iTerm.app", "WezTerm", "vscode", "ghostty", "Hyper", "Tabby"].includes(prog)) return 3;
  const term = (env.TERM ?? "").toLowerCase();
  if (term.includes("direct") || term.includes("truecolor")) return 3;
  if (term.includes("256")) return 2;
  if (term === "dumb") return 0;
  return 1;
}

let level: ColorLevel = detectColorLevel();

export function setColorLevel(l: ColorLevel): void {
  level = l;
}

export function colorLevel(): ColorLevel {
  return level;
}

/* ------------------------------------------------------------------ theme */

export const theme = {
  blue: "#4796E3",
  violet: "#9177C7",
  rose: "#CA6673",
  border: "#7E86D8",
  ok: "#7BC47F",
  warn: "#E5C07B",
  bad: "#E06C75",
  muted: "#8A8FA8",
  faint: "#5C6178",
  text: "#D8DCEB",
};

export const SPARKLE_STOPS = [theme.blue, theme.violet, theme.rose];

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function rgbTo256([r, g, b]: RGB): number {
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  const q = (v: number) => Math.round((v / 255) * 5);
  return 16 + 36 * q(r) + 6 * q(g) + q(b);
}

const BASIC16: Array<[number, RGB]> = [
  [31, [205, 49, 49]],
  [32, [13, 188, 121]],
  [33, [229, 229, 16]],
  [34, [36, 114, 200]],
  [35, [188, 63, 188]],
  [36, [17, 168, 205]],
  [37, [229, 229, 229]],
  [90, [118, 118, 118]],
  [91, [241, 76, 76]],
  [92, [35, 209, 139]],
  [93, [245, 245, 67]],
  [94, [59, 142, 234]],
  [95, [214, 112, 214]],
  [96, [41, 184, 219]],
  [97, [255, 255, 255]],
];

function rgbTo16(rgb: RGB): number {
  let best = 37;
  let bestD = Infinity;
  for (const [code, c] of BASIC16) {
    const d = (c[0] - rgb[0]) ** 2 + (c[1] - rgb[1]) ** 2 + (c[2] - rgb[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = code;
    }
  }
  return best;
}

function fgCode(rgb: RGB): string {
  switch (level) {
    case 3:
      return `38;2;${rgb[0]};${rgb[1]};${rgb[2]}`;
    case 2:
      return `38;5;${rgbTo256(rgb)}`;
    case 1:
      return String(rgbTo16(rgb));
    default:
      return "";
  }
}

function sgr(code: string, s: string, close = "39"): string {
  if (level === 0 || !code) return s;
  return `\x1b[${code}m${s}\x1b[${close}m`;
}

export const paint = (hex: string, s: string) => sgr(fgCode(hexToRgb(hex)), s);
export const bold = (s: string) => sgr("1", s, "22");
export const italic = (s: string) => sgr("3", s, "23");
export const inverse = (s: string) => sgr("7", s, "27");
export const underline = (s: string) => sgr("4", s, "24");

export const muted = (s: string) => paint(theme.muted, s);
export const faint = (s: string) => paint(theme.faint, s);
export const accent = (s: string) => paint(theme.violet, s);
export const blue = (s: string) => paint(theme.blue, s);
export const good = (s: string) => paint(theme.ok, s);
export const warnc = (s: string) => paint(theme.warn, s);
export const badc = (s: string) => paint(theme.bad, s);
export const borderc = (s: string) => paint(theme.border, s);

/** Paint each character along a colour gradient. */
export function gradient(s: string, stops: string[] = SPARKLE_STOPS, phase = 0): string {
  if (level === 0) return s;
  const chars = Array.from(s);
  const rgbs = stops.map(hexToRgb);
  const n = Math.max(1, chars.length - 1);
  return chars
    .map((ch, i) => {
      if (ch === " ") return ch;
      let t = (i / n + phase) % 1;
      if (t < 0) t += 1;
      const seg = t * (rgbs.length - 1);
      const k = Math.min(rgbs.length - 2, Math.floor(seg));
      const f = seg - k;
      const a = rgbs[k];
      const b = rgbs[k + 1];
      const mix: RGB = [0, 1, 2].map((j) => Math.round(a[j] + (b[j] - a[j]) * f)) as RGB;
      return sgr(fgCode(mix), ch);
    })
    .join("");
}

/** Colour sampled from the sparkle gradient (0..1, wraps). */
export function sparkleAt(t: number, s: string): string {
  return gradient(s, [...SPARKLE_STOPS, theme.blue], t);
}

/* -------------------------------------------------------------- measuring */

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[78()=>][0-9A-B]?/g;

export function stripAnsi(s: string): string {
  return s.replace(ANSI_RE, "");
}

/** Terminal column width of one code point. */
export function charWidth(cp: number): number {
  if (cp === 0) return 0;
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  // combining marks / zero width
  if (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0x20d0 && cp <= 0x20ff)
  )
    return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x1fa70 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
    return 2;
  return 1;
}

/** Visible width of a string (ANSI-aware, wide-char-aware). */
export function width(s: string): number {
  let w = 0;
  for (const ch of stripAnsi(s)) w += charWidth(ch.codePointAt(0)!);
  return w;
}

/** Truncate to `max` columns, keeping ANSI codes intact, adding "…" if cut. */
export function truncate(s: string, max: number, ellipsis = "…"): string {
  if (max <= 0) return "";
  if (width(s) <= max) return s;
  const limit = max - width(ellipsis);
  let out = "";
  let w = 0;
  let i = 0;
  ANSI_RE.lastIndex = 0;
  while (i < s.length) {
    ANSI_RE.lastIndex = i;
    const m = ANSI_RE.exec(s);
    if (m && m.index === i) {
      out += m[0];
      i += m[0].length;
      continue;
    }
    const cp = s.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const cw = charWidth(cp);
    if (w + cw > limit) break;
    out += ch;
    w += cw;
    i += ch.length;
  }
  return out + (level === 0 ? "" : "\x1b[0m") + ellipsis;
}

/** Pad (or truncate) to exactly `n` columns. */
export function fit(s: string, n: number): string {
  const t = truncate(s, n);
  return t + " ".repeat(Math.max(0, n - width(t)));
}

export function padStart(s: string, n: number): string {
  return " ".repeat(Math.max(0, n - width(s))) + s;
}

/* ------------------------------------------------------------------ boxes */

export interface BoxOpts {
  title?: string;
  footer?: string;
  color?: (s: string) => string;
}

/** A rounded box exactly `w` columns wide. Title/footer sit in the border. */
export function box(lines: string[], w: number, opts: BoxOpts = {}): string[] {
  const c = opts.color ?? borderc;
  const inner = Math.max(1, w - 4);
  const edge = (left: string, right: string, label?: string) => {
    if (!label) return c(left + "─".repeat(Math.max(0, w - 2)) + right);
    const lab = truncate(label, Math.max(1, w - 6));
    const rest = Math.max(0, w - 5 - width(lab));
    return c(left + "─ ") + lab + c(" " + "─".repeat(rest) + right);
  };
  const out = [edge("╭", "╮", opts.title)];
  for (const l of lines) out.push(c("│") + " " + fit(l, inner) + " " + c("│"));
  out.push(edge("╰", "╯", opts.footer));
  return out;
}

/* ------------------------------------------------------------- doodads */

export const SPINNER = ["✦", "✧", "✶", "✳", "✶", "✧"];

export function spinnerFrame(tick: number): string {
  const f = SPINNER[tick % SPINNER.length];
  return sparkleAt((tick % 24) / 24, f);
}

/** ▰▰▰▱▱ style meter for a 0..100 percentage. */
export function meter(pct: number, cells = 6): string {
  const p = Math.max(0, Math.min(100, pct));
  const filled = Math.round((p / 100) * cells);
  const color = p <= 15 ? theme.bad : p <= 40 ? theme.warn : theme.ok;
  return paint(color, "▰".repeat(filled)) + faint("▱".repeat(cells - filled));
}

export function quotaPct(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = text.match(/(\d{1,3})\s*%/);
  return m ? Math.min(100, parseInt(m[1], 10)) : null;
}

export function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function relTime(v: string | null | undefined): string {
  if (!v) return "never";
  const ms = Date.now() - new Date(v).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/* ------------------------------------------------------------ the quirks */

export const COPY = {
  switchVerbs: [
    "Shuffling tokens",
    "Swapping hats",
    "Sweet-talking the keyring",
    "Juggling accounts",
    "Hot-swapping credentials",
    "Passing the baton",
    "Changing seats",
    "Rerouting the vibes",
    "Smuggling context across",
    "Finding a fresher quota",
  ],
  addVerbs: ["Waiting on Google", "Holding the door", "Twiddling thumbs", "Listening for the browser"],
  tips: [
    `press ${"/"} on an empty line for commands — ctrl+g works mid-sentence too`,
    "/switch with no name opens a picker",
    "backspace past the / closes the menu, just like you'd hope",
    "/config toggles everything without touching JSON",
    "autoswitch hops accounts on hard limits and resumes with agy -c",
    "esc always backs out of whatever geminiswitcher is showing",
    "accounts are remembered per directory — work stuff stays on work",
    "/status shows the session at a glance",
  ],
  signoffs: [
    "tokens tucked in. see you next quota ✦",
    "the keyring will keep the lights on",
    "go touch grass — your accounts are fine",
    "poof ✦",
    "until the next RESOURCE_EXHAUSTED",
    "later! all accounts accounted for",
  ],
  limitQuips: [
    "ran out of juice",
    "hit the ceiling",
    "is out of breath",
    "used up its sparkle",
    "needs a nap",
  ],
};

export function pick<T>(arr: T[], seed = Math.random()): T {
  return arr[Math.floor(seed * arr.length) % arr.length];
}

/** The wordmark: gradient sparkle + name. */
export function wordmark(): string {
  return gradient("✦ geminiswitcher");
}
