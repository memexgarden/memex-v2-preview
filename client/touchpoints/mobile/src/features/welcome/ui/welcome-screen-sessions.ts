import type { WelcomeScreenOperationBase } from "./welcome-screen-state";

/**
 * The private mutable values of `WelcomeScreenLogic`, in one record for each
 * part of the screen. The Logic owns these records. The operation modules
 * read and write only the records that their dependency type names.
 */
export interface WelcomeScreenSessions {
  nativeBridge: { isInstanceSelectionInFlight: boolean };
}

/** The part of the operation base that a function reads. */
export type OperationBase<K extends keyof WelcomeScreenOperationBase> = Pick<
  WelcomeScreenOperationBase,
  K
>;

/** A narrow dependency object: the base members and session records used. */
export type WelcomeScreenDeps<
  B extends keyof WelcomeScreenOperationBase,
  S extends keyof WelcomeScreenSessions = never,
> = { base: OperationBase<B> } & Pick<WelcomeScreenSessions, S>;

export const createWelcomeScreenSessions = (): WelcomeScreenSessions => ({
  nativeBridge: { isInstanceSelectionInFlight: false },
});
