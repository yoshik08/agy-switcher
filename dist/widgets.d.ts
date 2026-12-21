export type KeyResult<T> = {
    done: false;
} | {
    done: true;
    value: T;
};
export interface Widget<T> {
    render(width: number, maxRows: number, tick: number): string[];
    key(k: string): KeyResult<T>;
    /** Redraw periodically (spinners). */
    readonly animated?: boolean;
    /** Keys are swallowed and never reach key(). */
    readonly blocking?: boolean;
}
export declare const keys: {
    up: (k: string) => k is "\u001B[A" | "\u001BOA" | "\u0010";
    down: (k: string) => k is "\u001B[B" | "\u001BOB" | "\u000E";
    left: (k: string) => k is "\u001B[D" | "\u001BOD" | "\u0002";
    right: (k: string) => k is "\u001B[C" | "\u001BOC" | "\u0006";
    home: (k: string) => k is "\u001B[H" | "\u001BOH" | "\u001B[1~" | "\u0001";
    end: (k: string) => k is "\u001B[F" | "\u001BOF" | "\u001B[4~" | "\u0005";
    pgUp: (k: string) => k is "\u001B[5~";
    pgDown: (k: string) => k is "\u001B[6~";
    enter: (k: string) => k is "\n" | "\r";
    esc: (k: string) => k is "\u001B" | "\u001B\u001B";
    cancel: (k: string) => k is "\u001B" | "\u0003" | "\u001B\u001B";
    backspace: (k: string) => k is "" | "\b";
    del: (k: string) => k is "\u0004" | "\u001B[3~";
    tab: (k: string) => k is "\t";
    printable: (k: string) => boolean;
};
/** A one-line text editor with a fake block cursor. */
export declare class LineEdit {
    buf: string;
    cursor: number;
    constructor(initial?: string);
    set(v: string): void;
    /** Returns true if the key was an edit. */
    key(k: string): boolean;
    render(placeholder?: string): string;
}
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
export declare function fuzzyScore(query: string, target: string): number | null;
export declare class Palette implements Widget<PaletteResult | null> {
    private readonly commands;
    private edit;
    private sel;
    constructor(commands: PaletteCommand[], prefill?: string);
    get text(): string;
    private parts;
    private find;
    /** Commands matching what's typed (empty query: all visible commands). */
    matches(): PaletteCommand[];
    /** In argument mode: the command being completed and its choices. */
    private argMode;
    key(k: string): KeyResult<PaletteResult | null>;
    private selectExact;
    private complete;
    private submit;
    render(w: number, maxRows: number): string[];
}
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
export declare class Picker<T> implements Widget<T | null> {
    private readonly o;
    private sel;
    constructor(o: PickerOpts<T>);
    private move;
    key(k: string): KeyResult<T | null>;
    render(w: number, maxRows: number): string[];
}
export declare function confirm(title: string, message: string[], yes?: string, no?: string): Picker<boolean>;
export interface TextInputOpts {
    title: string;
    message?: string[];
    placeholder?: string;
    initial?: string;
    validate?: (v: string) => string | null;
}
export declare class TextInput implements Widget<string | null> {
    private readonly o;
    private edit;
    private error;
    constructor(o: TextInputOpts);
    key(k: string): KeyResult<string | null>;
    render(w: number): string[];
}
export declare class Card implements Widget<void> {
    private readonly title;
    private readonly lines;
    private readonly footer;
    private top;
    private lastRoom;
    constructor(title: string, lines: string[], footer?: string);
    key(k: string): KeyResult<void>;
    render(w: number, maxRows: number): string[];
}
export interface Toggle {
    label: string;
    detail: string;
    get(): boolean;
    set(v: boolean): void;
}
export declare class ToggleList implements Widget<void> {
    private readonly title;
    private readonly items;
    private sel;
    constructor(title: string, items: Toggle[]);
    key(k: string): KeyResult<void>;
    render(w: number, maxRows: number): string[];
}
export type StepState = "pending" | "active" | "done" | "fail" | "skip";
export interface Step {
    label: string;
    state: StepState;
}
export declare class Progress implements Widget<void> {
    private readonly title;
    readonly animated = true;
    readonly blocking = true;
    private started;
    steps: Step[];
    verb: string;
    note: string | null;
    constructor(title: string, labels: string[], verb: string);
    /** Mark step i active (and everything before it done). */
    at(i: number, label?: string): void;
    finish(state?: StepState): void;
    key(): KeyResult<void>;
    render(w: number, _maxRows: number, tick: number): string[];
}
