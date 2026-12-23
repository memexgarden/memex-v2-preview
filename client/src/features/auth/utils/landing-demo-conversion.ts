import { Effect } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import type { AuthBackgroundRemoteInterface } from "../logic/types";

/** The user id that the landing demo keeps from its start until the sign-up. */
export interface LandingDemoConversionRecord {
  getExpectedUserId(search: string): string | null;
  clear(): void;
}

/**
 * Starts onboarding for a demo user that signed up. Returns null when the
 * signed-in user is not that demo user. The conversion belongs to the sign-in
 * of the user, so it finishes also when the page closes.
 */
export function convertLandingDemoUser({
  auth,
  record,
  search,
}: {
  auth: Pick<
    AuthBackgroundRemoteInterface,
    "getCurrentAuthUser" | "startLandingDemoConversionOnboarding"
  >;
  record: LandingDemoConversionRecord;
  search: string;
}): Effect.Effect<UserDoc | null, unknown> {
  return Effect.gen(function* () {
    const expectedUserId = record.getExpectedUserId(search);
    const currentAuthUser = yield* Effect.tryPromise({
      try: () => auth.getCurrentAuthUser(),
      catch: (error) => error,
    });
    if (
      !expectedUserId ||
      currentAuthUser?.uid !== expectedUserId ||
      currentAuthUser.isAnonymous
    ) {
      return null;
    }
    const user = yield* Effect.tryPromise({
      try: () => auth.startLandingDemoConversionOnboarding({ expectedUserId }),
      catch: (error) => error,
    });
    record.clear();
    return user;
  }).pipe(Effect.uninterruptible);
}
