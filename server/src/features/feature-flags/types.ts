import type {
  FeatureFlagId,
  FeatureFlagDefinition,
} from "@app/common/features/feature-flags";
import type { BackendStorageModules } from "../core/types";

export const FEATURE_FLAG_ACCESS_ERROR_CODE = "FEATURE_FLAG_DISABLED" as const;

export class FeatureFlagAccessError extends Error {
  readonly code = FEATURE_FLAG_ACCESS_ERROR_CODE;

  constructor(readonly flagId: FeatureFlagId) {
    super(`Feature flag "${flagId}" is not enabled for this user`);
    this.name = "FeatureFlagAccessError";
  }
}

export type FeatureFlagOperations = {
  isFeatureEnabledForUser: (
    deps: FeatureFlagsLogicDeps,
    userId: string,
    flagId: FeatureFlagId,
  ) => Promise<boolean>;
};

export interface FeatureFlagsLogicDeps {
  storage: {
    user: Pick<BackendStorageModules["user"], "getUser">;
  };
  isDevMode?: boolean;
  definitions?: readonly FeatureFlagDefinition[];
}
