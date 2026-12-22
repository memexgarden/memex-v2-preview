import {
  formatAuthError,
  isAuthSessionMissing,
} from "@/features/auth/utils/auth-form-errors";
import { isRecentlyCreatedAuthUser } from "@/features/auth/utils/recently-created-auth-user";
import type { AuthSuccessPayload } from "./logic";
import type {
  AuthPageLogicDependencies,
  AuthPageLogicState,
} from "./logic-types";

/** Finishes the sign-in page for a user who has a session, after the extension sync. */
export async function completeExistingSession({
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
}): Promise<void> {
  try {
    if (!getInputs().authService.getCurrentUser) {
      return;
    }

    const { preflight } = getInputs();
    const hasInstalledExtension = preflight?.hasInstalledExtension === true;
    let didExtensionSyncComplete = false;
    const extensionSyncPromise =
      hasInstalledExtension && preflight?.waitForExtensionSyncIfInstalled
        ? preflight.waitForExtensionSyncIfInstalled().finally(() => {
            didExtensionSyncComplete = true;
          })
        : null;

    let user = await getInputs().authService.getCurrentUser!();

    if (extensionSyncPromise) {
      if (!didExtensionSyncComplete) {
        setState({ preflightStage: "syncing-extension" });
      }

      await extensionSyncPromise;

      if (!user) {
        if (signal.aborted) return;
        user = await getInputs().authService.getCurrentUser!();
      }
    }

    if (user?.isAnonymous && !isRecoveryMode) {
      setState({
        mode: "signup",
        isConvertingAnonymousUser: true,
      });
      return;
    }

    if (user && !isRecoveryMode) {
      setState({ preflightStage: "completing-existing-session" });
      setSuccessAndClose({
        isNewUser: isRecentlyCreatedAuthUser(user),
      });
    }
  } catch (e) {
    if (!isAuthSessionMissing(e)) {
      setState({ error: formatAuthError(e) });
      throw new Error(formatAuthError(e));
    }
  } finally {
    setState({ preflightStage: "ready" });
  }
}
