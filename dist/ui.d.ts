import { Account, State } from "./types";
export declare function tildify(p: string): string;
export declare function shortPlan(plan: string | null): string | null;
export declare function isFresh(iso: string | null | undefined, ms?: number): boolean;
/** "personal <p@gmail.com> · AI Pro" */
export declare function accountLabel(a: Account, opts?: {
    email?: boolean;
}): string;
/** Quota as a meter if it's a percentage we saw recently. */
export declare function quotaCell(a: Account): string;
export type ToastKind = "info" | "ok" | "warn" | "bad" | "busy";
export interface StatusInput {
    state: State;
    cols: number;
    toast?: {
        kind: ToastKind;
        text: string;
    } | null;
    tick?: number;
}
/** One-line status bar that always fits `cols` exactly (never wraps). */
export declare function statusBar({ state, cols, toast, tick }: StatusInput): string;
export declare function welcomeCard(opts: {
    version: string;
    cwd: string;
    account: Account;
    remembered: boolean;
    autoswitch: boolean;
    accounts: number;
    cols: number;
    tip?: string;
}): string[];
export declare function accountRows(state: State, w: number): string[];
export declare function accountsCard(state: State, w: number): string[];
export declare function helpLines(cmds: Array<{
    usage: string;
    description: string;
    hidden?: boolean;
}>): string[];
/** "✦ headline" + "  ⎿  detail" lines, Claude-Code-ish. */
export declare function record(headline: string, details?: string[], icon?: string): string[];
export declare function goodbye(opts: {
    elapsedMs: number;
    switches: number;
    accounts: number;
    cols: number;
}): string[];
export declare const cli: {
    info: (m: string) => boolean;
    ok: (m: string) => boolean;
    warn: (m: string) => boolean;
    err: (m: string) => boolean;
    line: (m?: string) => boolean;
};
