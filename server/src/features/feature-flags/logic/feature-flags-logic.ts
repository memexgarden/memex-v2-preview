import { Logic } from "@app/common/features/core/logic/logic";
import { isFeatureFlagEnabled } from "@app/common/features/core/utils/settings/feature-flag-access";
import type { FeatureFlagId } from "@app/common/features/feature-flags/types";
import { isEmulator } from "../../core/utils/env";
import { FeatureFlagAccessError, type FeatureFlagsLogicDeps } from "../types";

export async function isFeatureEnabledForUser(
  deps: FeatureFlagsLogicDeps,
  userId: string,
  flagId: FeatureFlagId,
): Promise<boolean> {
  const user = await deps.storage.user.getUser(userId);
  if (!user) {
    return false;
  }

  return isFeatureFlagEnabled({
    flagId,
    config: user.settings?.featureFlags.config,
    context: {
      isAdmin: user.isAdmin,
      betaChannel: user.betaChannel,
      entitlements: user.entitlements,
      isDevMode: deps.isDevMode ?? isEmulator(),
    },
    definitions: deps.definitions,
  });
}

export async function requireFeatureForUser(
  deps: FeatureFlagsLogicDeps,
  userId: string,
  flagId: FeatureFlagId,
): Promise<void> {
  const enabled = await isFeatureEnabledForUser(deps, userId, flagId);
  if (!enabled) {
    throw new FeatureFlagAccessError(flagId);
  }
}

export class FeatureFlagsLogic extends Logic<
  FeatureFlagsLogicDeps,
  Record<string, never>
> {
  constructor(deps: FeatureFlagsLogicDeps) {
    super({ deps, initialState: {} });
  }

  async isFeatureEnabledForUser(
    userId: string,
    flagId: FeatureFlagId,
  ): Promise<boolean> {
    return isFeatureEnabledForUser(this.deps, userId, flagId);
  }

  async requireFeatureForUser(
    userId: string,
    flagId: FeatureFlagId,
  ): Promise<void> {
    return requireFeatureForUser(this.deps, userId, flagId);
  }
}
