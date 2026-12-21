import { Account, State } from "./types";
import { PaletteCommand, PickerOpts, TextInputOpts, Toggle } from "./widgets";
import { ToastKind } from "./ui";
export interface Ui {
    pick<T>(opts: PickerOpts<T>): Promise<T | null>;
    confirm(title: string, message: string[], yes?: string, no?: string): Promise<boolean>;
    prompt(opts: TextInputOpts): Promise<string | null>;
    card(title: string, lines: string[]): Promise<void>;
    toggles(title: string, items: Toggle[]): Promise<void>;
    toast(text: string, kind?: ToastKind, ms?: number): void;
    /** Usable inner width for card content. */
    readonly width: number;
}
export interface CmdEnv {
    state: State;
    ui: Ui;
    switchTo(account: Account, reason: string): Promise<void>;
    addAccount(): Promise<void>;
    removeAccount(account: Account): Promise<void>;
    setAutoswitch(on: boolean): void;
    writeHandoff(reason: string): string | null;
    /** Type text into agy. False if agy's prompt isn't empty / agy isn't running. */
    forwardToAgy(text: string): boolean;
    save(): void;
    sessionLines(): string[];
    quit(): Promise<void>;
}
export declare function runCommand(name: string, args: string[], env: CmdEnv): Promise<void>;
/** Registry driving the palette (order = display order). */
export declare function commandRegistry(env: Pick<CmdEnv, "state">): PaletteCommand[];
