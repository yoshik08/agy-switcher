export declare function getActiveToken(): Promise<string | null>;
export declare function setActiveToken(token: string): Promise<void>;
export declare function getVaultToken(accountId: string): Promise<string | null>;
export declare function setVaultToken(accountId: string, token: string): Promise<void>;
export declare function deleteVaultToken(accountId: string): Promise<void>;
export declare function findVaultOwner(token: string, accountIds: string[]): Promise<string | null>;
/** The caller must stop the session if the active slot is no longer known. */
export declare class LoginRestoreError extends Error {
}
/** Borrow agy's single slot only for the duration of the login subprocess. */
export declare function captureLogin(login: () => Promise<void>): Promise<string>;
