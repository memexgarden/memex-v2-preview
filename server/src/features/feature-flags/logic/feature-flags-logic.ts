import {
  isFeatureFlagEnabled,
  type FeatureFlagDefinition,
  type FeatureFlagId,
} from "@app/common/features/feature-flags";
import type { UsersStorage } from "@app/common/features/users/storage";
import { isEmulator } from "../../core/utils/env";
import { FeatureFlagAccessError } from "../types";

export { FeatureFlagAccessError } from "../types";

export interface FeatureFlagsLogicDeps {
  storage: {
    user: Pick<UsersStorage, "getUser">;
  };
  isDevMode?: boolean;
  definitions?: readonly FeatureFlagDefinition[];
}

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

export class FeatureFlagsLogic {
  constructor(private readonly deps: FeatureFlagsLogicDeps) {}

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
