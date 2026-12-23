import { isOnboardingOverlayHidden } from "@app/common/features/core/utils/onboarding/onboarding-flow";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";

function getPathSignature(path: OnboardingPathDoc | null): string | null {
  return path == null ? null : JSON.stringify(path);
}

export function hasPathChanged(
  previous: OnboardingPathDoc | null,
  next: OnboardingPathDoc | null,
): boolean {
  return getPathSignature(previous) !== getPathSignature(next);
}

export function hasPersistedPauseChanged(
  previous: OnboardingPathDoc | null,
  next: OnboardingPathDoc | null,
): boolean {
  return (
    previous?.status !== next?.status ||
    (previous != null && isOnboardingOverlayHidden(previous)) !==
      (next != null && isOnboardingOverlayHidden(next))
  );
}
