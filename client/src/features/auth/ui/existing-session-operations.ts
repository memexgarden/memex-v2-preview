import { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import {
  formatAuthError,
  isAuthSessionMissing,
} from "@/features/auth/utils/auth-form-errors";
import { isRecentlyCreatedAuthUser } from "@/features/auth/utils/recently-created-auth-user";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
  AuthSuccessPayload,
} from "./logic-types";

const SESSION_CHECK_TIMEOUT_MS = 5_000;

/** Finishes the sign-in page for a user who has a session, after the extension sync. */
export function completeExistingSessionEffect({
  isRecoveryMode,
  signal,
  getInputs,
  setState,
  setSuccessAndClose,
}: {
  isRecoveryMode: boolean;
  signal: AbortSignal;
  getInputs: () => Pick<AuthPageLogicDependencies, "authService" | "preflight">;
  setState: (updates: Partial<AuthPageLogicState>) => void;
  setSuccessAndClose: (params: AuthSuccessPayload) => void;
}): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    const { authService, preflight } = getInputs();
    const readUser = () =>
      Effect.tryPromise({
        try: () => authService.getCurrentUser!(),
        catch: (error) => error,
      });
    if (!authService.getCurrentUser) {
      return;
    }

    const hasInstalledExtension = preflight?.hasInstalledExtension === true;
    let didExtensionSyncComplete = false;
    const extensionSyncPromise =
      hasInstalledExtension && preflight?.waitForExtensionSyncIfInstalled
        ? preflight.waitForExtensionSyncIfInstalled().finally(() => {
            didExtensionSyncComplete = true;
          })
        : null;

    // A listener may supersede this wait before the extension finishes.
    extensionSyncPromise?.catch(() => undefined);
    let user = yield* readUser();
    if (signal.aborted) return;

    if (extensionSyncPromise) {
      if (!didExtensionSyncComplete) {
        setState({ preflightStage: "syncing-extension" });
      }

      yield* Effect.tryPromise({
        try: () => extensionSyncPromise,
        catch: (error) => error,
      });

      if (!user) {
        if (signal.aborted) return;
        user = yield* readUser();
      }
    }

    if (signal.aborted) return;

    if (user?.isAnonymous && !isRecoveryMode) {
      setState({
        mode: "signup",
        isConvertingAnonymousUser: true,
      });
      return;
    }

    const checkStoredSession = preflight?.checkStoredSession;
    if (user && !isRecoveryMode && checkStoredSession) {
      // Without an answer in time, the stored session counts.
      yield* Effect.tryPromise(checkStoredSession).pipe(
        Effect.timeout(SESSION_CHECK_TIMEOUT_MS),
        Effect.ignore,
      );
      if (signal.aborted) return;
      user = yield* readUser();
      if (signal.aborted) return;
    }

    if (user && !isRecoveryMode) {
      setState({ preflightStage: "completing-existing-session" });
      yield* Effect.try({
        try: () =>
          setSuccessAndClose({ isNewUser: isRecentlyCreatedAuthUser(user) }),
        catch: (error) => error,
      });
    }
  }).pipe(
    Effect.catch((error) => {
      if (signal.aborted || isAuthSessionMissing(error)) {
        return Effect.void;
      }
      const message = formatAuthError(error);
      setState({ error: message });
      return Effect.fail(new Error(message));
    }),
    Effect.ensuring(
      Effect.sync(() => {
        if (!signal.aborted) {
          setState({ preflightStage: "ready" });
        }
      }),
    ),
  );
}

/**
 * Listens for preflight auth-session changes and scopes each session lookup to
 * the latest event and owner run so sign-out or cleanup discards stale reads.
 */
export function subscribePreflightAuthState({
  isRecoveryMode,
  signal,
  initialRead,
  hasSucceeded,
  reportError,
  getInputs,
  setState,
  setSuccessAndClose,
}: {
  isRecoveryMode: boolean;
  signal: AbortSignal;
  initialRead: AbortController;
  hasSucceeded: () => boolean;
  reportError: (error: unknown) => void;
  getInputs: () => Pick<AuthPageLogicDependencies, "authService" | "preflight">;
  setState: (updates: Partial<AuthPageLogicState>) => void;
  setSuccessAndClose: (params: AuthSuccessPayload) => void;
}): (() => void) | undefined {
  const sessionReads = new LatestRequest(signal);
  const unsubscribe = getInputs().preflight?.subscribeAuthState?.(
    (hasAuthSession) => {
      if (signal.aborted) {
        return;
      }
      initialRead.abort();
      sessionReads.cancel();
      if (isRecoveryMode) return;
      if (!hasAuthSession) {
        if (!hasSucceeded()) return;
        setState({
          success: false,
          password: "",
          passwordConfirm: "",
          isConvertingAnonymousUser: false,
          isLeavingGuest: false,
        });
        return;
      }

      const { authService } = getInputs();
      if (!authService.getCurrentUser) {
        return;
      }

      const readSignal = sessionReads.start();
      const read = Effect.tryPromise({
        try: () => authService.getCurrentUser!(),
        catch: (error) => error,
      }).pipe(
        Effect.tap((user) =>
          Effect.try({
            try: () => {
              if (!user || readSignal.aborted) {
                return;
              }
              setSuccessAndClose({
                isNewUser: isRecentlyCreatedAuthUser(user),
              });
            },
            catch: (error) => error,
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (readSignal.aborted || isAuthSessionMissing(error)) {
              return;
            }
            reportError(error);
            setState({ error: formatAuthError(error) });
          }),
        ),
        Effect.ignore,
      );
      void Effect.runPromiseExit(read, { signal: readSignal });
    },
  );
  if (!unsubscribe) {
    return undefined;
  }
  return () => {
    sessionReads.cancel();
    unsubscribe();
  };
}
