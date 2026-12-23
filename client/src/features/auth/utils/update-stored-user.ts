import { Effect } from "effect";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { UserSettings } from "@app/common/features/users/types";
import type { AuthOperationContext } from "./operation-context";

type UpdateStoredUserContext = Pick<
  AuthOperationContext,
  "currentUser" | "getCurrentAuthUser"
>;

export async function updateStoredUserSettings(
  { currentUser, getCurrentAuthUser }: UpdateStoredUserContext,
  params: {
    userId: string;
    settings: UserSettings;
  },
): Promise<void> {
  const cachedUser =
    currentUser.user == null ? await currentUser.readStoredUser() : null;
  const authUser = await getCurrentAuthUser();
  const user = currentUser.user ?? cachedUser;
  if (authUser?.uid !== params.userId || user?.id !== params.userId) {
    return;
  }
  currentUser.setUser({
    ...user,
    settings: params.settings,
  });
  await currentUser.persist();
}

/**
 * Onboarding writes the profile's onboarding path directly. The boot
 * routes on the cached profile before it refreshes it, so the cache takes
 * each saved path.
 */
export function updateStoredUserOnboardingPath(
  {
    authSession,
    currentUser,
    getCurrentAuthUser,
  }: UpdateStoredUserContext & Pick<AuthOperationContext, "authSession">,
  onboardingPath: OnboardingPathDoc,
  expectedUserId?: string,
): Promise<void> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const authUser = yield* Effect.promise(() =>
        getCurrentAuthUser().catch(() => null),
      );
      if (expectedUserId != null && authUser?.uid !== expectedUserId) {
        return;
      }
      const user =
        currentUser.user ??
        (authUser
          ? yield* currentUser.restore(
              authUser,
              authSession.profileSignal(authUser.uid),
            )
          : null);
      if (!user) {
        return;
      }
      if (authUser && user.id !== authUser.uid) {
        return;
      }
      currentUser.setUser({
        ...user,
        onboardingPath,
      });
      yield* Effect.tryPromise({
        try: () => currentUser.persist(),
        catch: (error) => error,
      });
    }),
  );
}
