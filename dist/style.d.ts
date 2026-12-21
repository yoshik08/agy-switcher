export type ColorLevel = 0 | 1 | 2 | 3;
export declare function detectColorLevel(env?: NodeJS.ProcessEnv, isTTY?: boolean): ColorLevel;
export declare function setColorLevel(l: ColorLevel): void;
export declare function colorLevel(): ColorLevel;
export declare const theme: {
    blue: string;
    violet: string;
    rose: string;
    border: string;
    ok: string;
    warn: string;
    bad: string;
    muted: string;
    faint: string;
    text: string;
};
export declare const SPARKLE_STOPS: string[];
export declare const paint: (hex: string, s: string) => string;
export declare const bold: (s: string) => string;
export declare const italic: (s: string) => string;
export declare const inverse: (s: string) => string;
export declare const underline: (s: string) => string;
export declare const muted: (s: string) => string;
export declare const faint: (s: string) => string;
export declare const accent: (s: string) => string;
export declare const blue: (s: string) => string;
export declare const good: (s: string) => string;
export declare const warnc: (s: string) => string;
export declare const badc: (s: string) => string;
export declare const borderc: (s: string) => string;
/** Paint each character along a colour gradient. */
export declare function gradient(s: string, stops?: string[], phase?: number): string;
/** Colour sampled from the sparkle gradient (0..1, wraps). */
export declare function sparkleAt(t: number, s: string): string;
export declare function stripAnsi(s: string): string;
/** Terminal column width of one code point. */
export declare function charWidth(cp: number): number;
/** Visible width of a string (ANSI-aware, wide-char-aware). */
export declare function width(s: string): number;
/** Truncate to `max` columns, keeping ANSI codes intact, adding "…" if cut. */
export declare function truncate(s: string, max: number, ellipsis?: string): string;
/** Pad (or truncate) to exactly `n` columns. */
export declare function fit(s: string, n: number): string;
export declare function padStart(s: string, n: number): string;
export interface BoxOpts {
    title?: string;
    footer?: string;
    color?: (s: string) => string;
}
/** A rounded box exactly `w` columns wide. Title/footer sit in the border. */
export declare function box(lines: string[], w: number, opts?: BoxOpts): string[];
export declare const SPINNER: string[];
export declare function spinnerFrame(tick: number): string;
/** ▰▰▰▱▱ style meter for a 0..100 percentage. */
export declare function meter(pct: number, cells?: number): string;
export declare function quotaPct(text: string | null | undefined): number | null;
export declare function elapsed(ms: number): string;
export declare function relTime(v: string | null | undefined): string;
export declare const COPY: {
    switchVerbs: string[];
    addVerbs: string[];
    tips: string[];
    signoffs: string[];
    limitQuips: string[];
};
export declare function pick<T>(arr: T[], seed?: number): T;
/** The wordmark: gradient sparkle + name. */
export declare function wordmark(): string;
