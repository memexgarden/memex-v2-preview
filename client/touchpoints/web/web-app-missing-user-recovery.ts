import { Effect, Result } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import { resolvePostAuthUser } from "@/features/auth/utils/post-auth-routing";
import type { WebAppInnerLogicInputs } from "./web-app-inner-logic";

const MISSING_DASHBOARD_USER_RECOVERY_ATTEMPTS = 20;
const MISSING_DASHBOARD_USER_RECOVERY_DELAY_MS = 500;

const attempt = <Value>(run: () => Promise<Value>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/**
 * Waits for the profile of a signed-in user and completes the sign-in with it.
 * Signs out when the profile does not appear. A failed read does not show that
 * the profile is missing, so it is tried again and never signs the user out.
 */
export function recoverMissingUserProfile({
  auth,
  globalLogic,
}: Pick<WebAppInnerLogicInputs, "auth" | "globalLogic">): Effect.Effect<
  void,
  unknown
> {
  const readAccount = Effect.gen(function* () {
    const user = yield* attempt(() => resolvePostAuthUser({ auth }));
    const isSignedIn =
      user != null || (yield* attempt(() => auth.getCurrentAuthUser())) != null;
    return { user, isSignedIn };
  });

  return Effect.gen(function* () {
    let account = yield* Effect.result(readAccount);
    for (
      let attempts = 1;
      attempts < MISSING_DASHBOARD_USER_RECOVERY_ATTEMPTS &&
      (Result.isFailure(account) ||
        (account.success.user == null && account.success.isSignedIn));
      attempts += 1
    ) {
      yield* Effect.sleep(MISSING_DASHBOARD_USER_RECOVERY_DELAY_MS);
      account = yield* Effect.result(readAccount);
    }
    if (Result.isFailure(account)) {
      return yield* Effect.fail(account.failure);
    }

    const { user, isSignedIn } = account.success;
    if (user) {
      return yield* Effect.try({
        try: () =>
          globalLogic.completeWebsiteAuthentication(
            user as UserDoc,
            user.entitlements ?? null,
          ),
        catch: (error) => error,
      });
    }
    if (isSignedIn) {
      console.error(
        "Authenticated dashboard session has no user profile after recovery attempts; signing out to avoid indefinite boot loader",
      );
    }
    yield* attempt(() => auth.signOut());
    yield* Effect.try({
      try: () => globalLogic.clearWebsiteAuthentication(),
      catch: (error) => error,
    });
  });
}
