import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import type { UserDoc } from "@app/common/features/users/types";

export interface CurrentPathUpdate<T> {
  update: (context: {
    userId: string;
    path: OnboardingPathDoc;
    entitlements: UsageEntitlement | null;
  }) => Promise<{
    path: OnboardingPathDoc;
    entitlements?: UsageEntitlement | null;
    result: T;
  } | null>;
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
export async function updateCurrentOnboardingPath<T>({
  update,
  auth,
  users,
  updateCachedPath,
  onPathChanged,
}: CurrentPathUpdate<T>): Promise<T | null> {
  const authUser = await auth.getCurrentUser();
  if (!authUser?.uid) {
    throw new Error("User ID is required");
  }

  const user = await users.getUser(authUser.uid);
  if (!user?.onboardingPath) {
    return null;
  }

  const updateResult = await update({
    userId: authUser.uid,
    path: user.onboardingPath,
    entitlements: user.entitlements ?? null,
  });
  if (!updateResult) {
    return null;
  }

  const updates: Partial<UserDoc> = {
    onboardingPath: updateResult.path,
  };
  if (updateResult.entitlements !== undefined) {
    updates.entitlements = updateResult.entitlements ?? undefined;
  }
  await users.updateUser(authUser.uid, updates);
  await updateCachedPath(updateResult.path, authUser.uid);
  onPathChanged(updateResult.path, authUser.uid);
  return updateResult.result;
}
