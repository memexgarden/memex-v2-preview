import type { OptionsContextType } from "@/features/core/live/options-script/types";

export type SharedReaderInviteClaim = {
  token: string;
  promise: Promise<boolean>;
};

/**
 * Claims a shared invite once for each token. The promise resolves to false
 * when the claim fails; the next call then claims again.
 */
export function claimSharedReaderInvite({
  auth,
  getClaim,
  logger,
  rememberClaim,
  signal,
  token,
}: {
  auth:
    | Pick<
        NonNullable<OptionsContextType["bgModules"]["auth"]>,
        "ensureAnonymousUserForSharedInvite"
      >
    | undefined;
  getClaim: () => SharedReaderInviteClaim | null;
  logger: Pick<OptionsContextType["services"]["logger"], "error">;
  rememberClaim: (claim: SharedReaderInviteClaim | null) => void;
  signal: AbortSignal;
  token: string;
}): Promise<boolean> | null {
  const trimmedToken = token.trim();
  if (!trimmedToken) {
    return null;
  }

  const currentClaim = getClaim();
  if (currentClaim?.token === trimmedToken) {
    return currentClaim.promise;
  }

  const claimPromise =
    auth
      ?.ensureAnonymousUserForSharedInvite({ key: trimmedToken })
      .then(() => true)
      .catch((error) => {
        // Also after the page closes, so that a restart claims again.
        if (getClaim()?.token === trimmedToken) {
          rememberClaim(null);
        }
        if (!signal.aborted) {
          logger.error("Error claiming shared reader invite", { error });
        }
        return false;
      }) ?? Promise.resolve(false);

  rememberClaim({ token: trimmedToken, promise: claimPromise });

  return claimPromise;
}
