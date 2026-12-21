"use strict";
/* Look & feel: colour capability, theme, text measuring, boxes, spinners and
 * the quirky copy. No dependencies — plain ANSI.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.COPY = exports.SPINNER = exports.borderc = exports.badc = exports.warnc = exports.good = exports.blue = exports.accent = exports.faint = exports.muted = exports.underline = exports.inverse = exports.italic = exports.bold = exports.paint = exports.SPARKLE_STOPS = exports.theme = void 0;
exports.detectColorLevel = detectColorLevel;
exports.setColorLevel = setColorLevel;
exports.colorLevel = colorLevel;
exports.gradient = gradient;
exports.sparkleAt = sparkleAt;
exports.stripAnsi = stripAnsi;
exports.charWidth = charWidth;
exports.width = width;
exports.truncate = truncate;
exports.fit = fit;
exports.padStart = padStart;
exports.box = box;
exports.spinnerFrame = spinnerFrame;
exports.meter = meter;
exports.quotaPct = quotaPct;
exports.elapsed = elapsed;
exports.relTime = relTime;
exports.pick = pick;
exports.wordmark = wordmark;
function detectColorLevel(env = process.env, isTTY = !!process.stdout.isTTY) {
    if ("NO_COLOR" in env && env.NO_COLOR !== "")
        return 0;
    const force = env.FORCE_COLOR;
    if (force === "0" || force === "false")
        return 0;
    if (!isTTY && !force)
        return 0;
    if (force === "3")
        return 3;
    if (force === "2")
        return 2;
    const ct = (env.COLORTERM ?? "").toLowerCase();
    if (ct === "truecolor" || ct === "24bit")
        return 3;
    if (env.WT_SESSION)
        return 3;
    const prog = env.TERM_PROGRAM ?? "";
    if (["iTerm.app", "WezTerm", "vscode", "ghostty", "Hyper", "Tabby"].includes(prog))
        return 3;
    const term = (env.TERM ?? "").toLowerCase();
    if (term.includes("direct") || term.includes("truecolor"))
        return 3;
    if (term.includes("256"))
        return 2;
    if (term === "dumb")
        return 0;
    return 1;
}
let level = detectColorLevel();
function setColorLevel(l) {
    level = l;
}
function colorLevel() {
    return level;
}
/* ------------------------------------------------------------------ theme */
exports.theme = {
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
exports.SPARKLE_STOPS = [exports.theme.blue, exports.theme.violet, exports.theme.rose];
function hexToRgb(hex) {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function rgbTo256([r, g, b]) {
    if (r === g && g === b) {
        if (r < 8)
            return 16;
        if (r > 248)
            return 231;
        return Math.round(((r - 8) / 247) * 24) + 232;
    }
    const q = (v) => Math.round((v / 255) * 5);
    return 16 + 36 * q(r) + 6 * q(g) + q(b);
}
const BASIC16 = [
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
function rgbTo16(rgb) {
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
function fgCode(rgb) {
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
function sgr(code, s, close = "39") {
    if (level === 0 || !code)
        return s;
    return `\x1b[${code}m${s}\x1b[${close}m`;
}
const paint = (hex, s) => sgr(fgCode(hexToRgb(hex)), s);
exports.paint = paint;
const bold = (s) => sgr("1", s, "22");
exports.bold = bold;
const italic = (s) => sgr("3", s, "23");
exports.italic = italic;
const inverse = (s) => sgr("7", s, "27");
exports.inverse = inverse;
const underline = (s) => sgr("4", s, "24");
exports.underline = underline;
const muted = (s) => (0, exports.paint)(exports.theme.muted, s);
exports.muted = muted;
const faint = (s) => (0, exports.paint)(exports.theme.faint, s);
exports.faint = faint;
const accent = (s) => (0, exports.paint)(exports.theme.violet, s);
exports.accent = accent;
const blue = (s) => (0, exports.paint)(exports.theme.blue, s);
exports.blue = blue;
const good = (s) => (0, exports.paint)(exports.theme.ok, s);
exports.good = good;
const warnc = (s) => (0, exports.paint)(exports.theme.warn, s);
exports.warnc = warnc;
const badc = (s) => (0, exports.paint)(exports.theme.bad, s);
exports.badc = badc;
const borderc = (s) => (0, exports.paint)(exports.theme.border, s);
exports.borderc = borderc;
/** Paint each character along a colour gradient. */
function gradient(s, stops = exports.SPARKLE_STOPS, phase = 0) {
    if (level === 0)
        return s;
    const chars = Array.from(s);
    const rgbs = stops.map(hexToRgb);
    const n = Math.max(1, chars.length - 1);
    return chars
        .map((ch, i) => {
        if (ch === " ")
            return ch;
        let t = (i / n + phase) % 1;
        if (t < 0)
            t += 1;
        const seg = t * (rgbs.length - 1);
        const k = Math.min(rgbs.length - 2, Math.floor(seg));
        const f = seg - k;
        const a = rgbs[k];
        const b = rgbs[k + 1];
        const mix = [0, 1, 2].map((j) => Math.round(a[j] + (b[j] - a[j]) * f));
        return sgr(fgCode(mix), ch);
    })
        .join("");
}
/** Colour sampled from the sparkle gradient (0..1, wraps). */
function sparkleAt(t, s) {
    return gradient(s, [...exports.SPARKLE_STOPS, exports.theme.blue], t);
}
/* -------------------------------------------------------------- measuring */
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[78()=>][0-9A-B]?/g;
function stripAnsi(s) {
    return s.replace(ANSI_RE, "");
}
/** Terminal column width of one code point. */
function charWidth(cp) {
    if (cp === 0)
        return 0;
    if (cp < 32 || (cp >= 0x7f && cp < 0xa0))
        return 0;
    // combining marks / zero width
    if ((cp >= 0x0300 && cp <= 0x036f) ||
        (cp >= 0x200b && cp <= 0x200f) ||
        (cp >= 0xfe00 && cp <= 0xfe0f) ||
        (cp >= 0x20d0 && cp <= 0x20ff))
        return 0;
    if ((cp >= 0x1100 && cp <= 0x115f) ||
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
        (cp >= 0x20000 && cp <= 0x3fffd))
        return 2;
    return 1;
}
/** Visible width of a string (ANSI-aware, wide-char-aware). */
function width(s) {
    let w = 0;
    for (const ch of stripAnsi(s))
        w += charWidth(ch.codePointAt(0));
    return w;
}
/** Truncate to `max` columns, keeping ANSI codes intact, adding "…" if cut. */
function truncate(s, max, ellipsis = "…") {
    if (max <= 0)
        return "";
    if (width(s) <= max)
        return s;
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
        const cp = s.codePointAt(i);
        const ch = String.fromCodePoint(cp);
        const cw = charWidth(cp);
        if (w + cw > limit)
            break;
        out += ch;
        w += cw;
        i += ch.length;
    }
    return out + (level === 0 ? "" : "\x1b[0m") + ellipsis;
}
/** Pad (or truncate) to exactly `n` columns. */
function fit(s, n) {
    const t = truncate(s, n);
    return t + " ".repeat(Math.max(0, n - width(t)));
}
function padStart(s, n) {
    return " ".repeat(Math.max(0, n - width(s))) + s;
}
/** A rounded box exactly `w` columns wide. Title/footer sit in the border. */
function box(lines, w, opts = {}) {
    const c = opts.color ?? exports.borderc;
    const inner = Math.max(1, w - 4);
    const edge = (left, right, label) => {
        if (!label)
            return c(left + "─".repeat(Math.max(0, w - 2)) + right);
        const lab = truncate(label, Math.max(1, w - 6));
        const rest = Math.max(0, w - 5 - width(lab));
        return c(left + "─ ") + lab + c(" " + "─".repeat(rest) + right);
    };
    const out = [edge("╭", "╮", opts.title)];
    for (const l of lines)
        out.push(c("│") + " " + fit(l, inner) + " " + c("│"));
    out.push(edge("╰", "╯", opts.footer));
    return out;
}
/* ------------------------------------------------------------- doodads */
exports.SPINNER = ["✦", "✧", "✶", "✳", "✶", "✧"];
function spinnerFrame(tick) {
    const f = exports.SPINNER[tick % exports.SPINNER.length];
    return sparkleAt((tick % 24) / 24, f);
}
/** ▰▰▰▱▱ style meter for a 0..100 percentage. */
function meter(pct, cells = 6) {
    const p = Math.max(0, Math.min(100, pct));
    const filled = Math.round((p / 100) * cells);
    const color = p <= 15 ? exports.theme.bad : p <= 40 ? exports.theme.warn : exports.theme.ok;
    return (0, exports.paint)(color, "▰".repeat(filled)) + (0, exports.faint)("▱".repeat(cells - filled));
}
function quotaPct(text) {
    if (!text)
        return null;
    const m = text.match(/(\d{1,3})\s*%/);
    return m ? Math.min(100, parseInt(m[1], 10)) : null;
}
function elapsed(ms) {
    const s = Math.floor(ms / 1000);
    if (s < 60)
        return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60)
        return `${m}m ${s % 60}s`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
}
function relTime(v) {
    if (!v)
        return "never";
    const ms = Date.now() - new Date(v).getTime();
    if (!Number.isFinite(ms) || ms < 0)
        return "—";
    const m = Math.floor(ms / 60000);
    if (m < 1)
        return "just now";
    if (m < 60)
        return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24)
        return `${h}h ago`;
    return `${Math.floor(h / 24)}d ago`;
}
/* ------------------------------------------------------------ the quirks */
exports.COPY = {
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
function pick(arr, seed = Math.random()) {
    return arr[Math.floor(seed * arr.length) % arr.length];
}
/** The wordmark: gradient sparkle + name. */
function wordmark() {
    return gradient("✦ geminiswitcher");
}
