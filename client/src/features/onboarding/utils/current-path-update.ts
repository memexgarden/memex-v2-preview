import { Effect } from "effect";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { UserDoc } from "@app/common/features/users/types";

type PathChange<T> = {
  path: OnboardingPathDoc;
  entitlements?: UsageEntitlement | null;
  result: T;
} | null;

export interface CurrentPathUpdate<T> {
  /** Another account gets no update. Without it, the current account does. */
  expectedUserId?: string;
  update: (context: {
    userId: string;
    path: OnboardingPathDoc;
    entitlements: UsageEntitlement | null;
  }) => PathChange<T> | Effect.Effect<PathChange<T>>;
  auth: Pick<BackgroundModuleDeps["services"]["auth"], "getCurrentUser">;
  users: Pick<
    BackgroundModuleDeps["storage"]["user"],
    "getUser" | "updateUser"
  >;
  updateCachedPath: (path: OnboardingPathDoc, userId: string) => Promise<void>;
  onPathChanged: (path: OnboardingPathDoc, userId: string) => void;
}

/**
 * Reads the path of the current user, updates it and saves it. The caller runs
 * one update at a time.
 */
export function updateCurrentOnboardingPath<T>({
  expectedUserId,
  update,
  auth,
  users,
  updateCachedPath,
  onPathChanged,
}: CurrentPathUpdate<T>) {
  return Effect.gen(function* () {
    const authUser = yield* Effect.tryPromise({
      try: () => auth.getCurrentUser(),
      catch: (error) => error,
    });
    if (!authUser?.uid) {
      return yield* Effect.fail(new Error("User ID is required"));
    }
    if (expectedUserId != null && authUser.uid !== expectedUserId) {
      return null;
    }

    const user = yield* Effect.promise(() => users.getUser(authUser.uid));
    if (!user?.onboardingPath) {
      return null;
    }

    const change = update({
      userId: authUser.uid,
      path: user.onboardingPath,
      entitlements: user.entitlements ?? null,
    });
    const updateResult = Effect.isEffect(change) ? yield* change : change;
    if (!updateResult) {
      return null;
    }

    const updates: Partial<UserDoc> = {
      onboardingPath: updateResult.path,
    };
    if (updateResult.entitlements !== undefined) {
      updates.entitlements = updateResult.entitlements ?? undefined;
    }
    yield* Effect.promise(() => users.updateUser(authUser.uid, updates));
    yield* Effect.promise(() =>
      updateCachedPath(updateResult.path, authUser.uid),
    );
    onPathChanged(updateResult.path, authUser.uid);
    return updateResult.result;
  });
}
