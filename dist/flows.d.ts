import { Account, State } from "./types";
import { Screen } from "./screen";
import { PtyHost } from "./pty_host";
import { OverlayHost } from "./overlay";
import { ToastKind } from "./ui";
export interface FlowContext {
    screen: Screen;
    pty: PtyHost;
    overlay: OverlayHost;
    state: State;
    cwd: string;
    recentOutput(): string;
    conversationId(): string | null;
    /** Spawn agy with extra args; false (and a record printed) if it failed. */
    spawnAgy(extraArgs: string[]): boolean;
    toast(text: string, kind?: ToastKind, ms?: number): void;
}
export declare function resumeArgs(state: State, conversationId: string | null): string[];
export declare function switchFlow(ctx: FlowContext, target: Account | null, reason: string, signal?: string): Promise<boolean>;
export declare function suggestName(email: string | null, taken: string[]): string;
export declare function addFlow(ctx: FlowContext): Promise<void>;
export declare function writeHandoffFile(ctx: Pick<FlowContext, "cwd" | "recentOutput" | "conversationId">, from: Account | null, to: Account, reason: string): string;
