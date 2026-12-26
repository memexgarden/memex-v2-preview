import type { FC, ReactNode } from "react";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import type { FeatureFlagId } from "@app/common/features/feature-flags/types";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

/**
 * Whether a flag is on, from the settings and user fields the check reads.
 * Subscribes to each field alone, so other settings or user changes do not
 * rerender the caller.
 */
export function useFeatureFlagWithLogic(
  flagId: FeatureFlagId,
  globalLogic: ExtUIContextType["globalLogic"],
  runtimeConfig: ExtUIContextType["services"]["runtimeConfig"],
): boolean {
  const settingsState = useLogicState(globalLogic.plugins.settings);
  const globalState = useLogicState(globalLogic);
  const config = settingsState.settings?.featureFlags.config;
  const isAdmin = globalState.user?.isAdmin;
  const betaChannel = globalState.user?.betaChannel;
  const entitlements = globalState.user?.entitlements;
  return isFeatureFlagEnabled({
    flagId,
    config,
    context: createFeatureFlagAccessContext({
      user: { isAdmin, betaChannel, entitlements },
      runtimeConfig,
    }),
  });
}
export function useFeatureFlag(flagId: FeatureFlagId): boolean {
  const context = useUIContext();
  return useFeatureFlagWithLogic(
    flagId,
    context.globalLogic,
    context.services.runtimeConfig,
  );
}
export interface FeatureFlagGateProps {
  flag: FeatureFlagId;
  children?: ReactNode;
}
export const FeatureFlagGate: FC<FeatureFlagGateProps> = ({
  flag,
  children,
}) => {
  const enabled = useFeatureFlag(flag);
  return enabled ? <>{children}</> : null;
};
