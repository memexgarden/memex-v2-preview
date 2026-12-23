import { Logic } from "@app/common/features/core/logic/logic";
import { isFeatureFlagEnabled } from "@app/common/features/core/utils/settings/feature-flag-access";
import type { FeatureFlagId } from "@app/common/features/feature-flags/types";
import { isEmulator } from "../../core/utils/env";
import { FeatureFlagAccessError, type FeatureFlagsLogicDeps } from "../types";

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
    const user = await this.deps.storage.user.getUser(userId);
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
        isDevMode: this.deps.isDevMode ?? isEmulator(),
      },
      definitions: this.deps.definitions,
    });
  }

  async requireFeatureForUser(
    userId: string,
    flagId: FeatureFlagId,
  ): Promise<void> {
    const enabled = await this.isFeatureEnabledForUser(userId, flagId);
    if (!enabled) {
      throw new FeatureFlagAccessError(flagId);
    }
  }
}
