import { Effect, Fiber, type Semaphore } from "effect";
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
  expectedUserId: string;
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

type PathStorage = Pick<CurrentPathUpdate<unknown>, "auth" | "users">;

function currentUserId(auth: PathStorage["auth"]) {
  return Effect.gen(function* () {
    const user = yield* Effect.tryPromise({
      try: () => auth.getCurrentUser(),
      catch: (error) => error,
    });
    if (!user?.uid) return yield* Effect.fail(new Error("User ID is required"));
    return user.uid;
  });
}

export function currentUserForUpdate({
  auth,
  users,
  expectedUserId,
}: PathStorage & { expectedUserId?: string }) {
  return Effect.gen(function* () {
    const userId = yield* currentUserId(auth);
    if (expectedUserId !== undefined && userId !== expectedUserId)
      return yield* Effect.fail(
        new Error("The account changed before saving onboarding."),
      );
    const user = yield* Effect.promise(() => users.getUser(userId));
    return { user, userId };
  });
}

/** Start the account lookup before waiting, but keep writes in submission order. */
export function queuePathUpdate<T>({
  auth,
  queue,
  expectedUserId,
  write,
}: {
  auth: CurrentPathUpdate<T>["auth"];
  queue: Semaphore.Semaphore;
  expectedUserId?: string;
  write: (userId: string) => Effect.Effect<T, unknown>;
}) {
  return Effect.gen(function* () {
    const owner = yield* Effect.forkChild(
      expectedUserId === undefined
        ? currentUserId(auth)
        : Effect.succeed(expectedUserId),
      { startImmediately: true },
    );
    return yield* queue.withPermit(
      Fiber.join(owner).pipe(Effect.flatMap(write)),
    );
  });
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
    const userId = yield* currentUserId(auth);
    if (userId !== expectedUserId) {
      return null;
    }

    const user = yield* Effect.promise(() => users.getUser(userId));
    if (!user?.onboardingPath) {
      return null;
    }

    const change = update({
      userId,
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
    yield* Effect.promise(() => users.updateUser(userId, updates));
    yield* Effect.promise(() => updateCachedPath(updateResult.path, userId));
    onPathChanged(updateResult.path, userId);
    return updateResult.result;
  });
}
