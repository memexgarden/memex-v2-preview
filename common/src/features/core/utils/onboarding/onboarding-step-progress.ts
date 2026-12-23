import {
  getOnboardingStepDefinition,
  getRequiredSubstepIdsForStep,
} from "./onboarding-flow-definitions";
import type {
  OnboardingPathDoc,
  OnboardingPersistedProgressId,
  OnboardingRuntimeContext,
  OnboardingStepId,
} from "@app/common/features/onboarding/types";

const DEFAULT_RUNTIME_CONTEXT: OnboardingRuntimeContext = {
  platform: "desktop",
  extensionInstalled: true,
};

export function resolveRuntimeContext(
  runtime?: Partial<OnboardingRuntimeContext>,
): OnboardingRuntimeContext {
  return {
    platform: runtime?.platform ?? DEFAULT_RUNTIME_CONTEXT.platform,
    extensionInstalled:
      runtime?.extensionInstalled ?? DEFAULT_RUNTIME_CONTEXT.extensionInstalled,
  };
}

export function getProgressTimestamp(
  path: OnboardingPathDoc,
  progressId: OnboardingPersistedProgressId,
): string | undefined {
  return path.progress[progressId];
}

export function setProgressTimestamp(
  path: OnboardingPathDoc,
  progressId: OnboardingPersistedProgressId,
  now: string,
) {
  if (!path.progress[progressId]) {
    path.progress[progressId] = now;
  }
}

function getLatestTimestamp(timestamps: string[]): string | undefined {
  return timestamps.reduce<string | undefined>(
    (latest, timestamp) =>
      latest == null || timestamp > latest ? timestamp : latest,
    undefined,
  );
}

export function getStepCompletedAt(params: {
  path: OnboardingPathDoc;
  runtime: OnboardingRuntimeContext;
  stepId: OnboardingStepId;
}): string | undefined {
  const stepTimestamp = getProgressTimestamp(params.path, params.stepId);
  if (stepTimestamp) {
    return stepTimestamp;
  }

  const requiredSubstepIds = getRequiredSubstepIdsForStep({
    questionnaire: params.path.questionnaire,
    runtime: params.runtime,
    stepId: params.stepId,
  });

  if (requiredSubstepIds.length === 0) {
    return undefined;
  }

  const requiredTimestamps = requiredSubstepIds.flatMap((substepId) => {
    const completedAt = getProgressTimestamp(params.path, substepId);
    return completedAt ? [completedAt] : [];
  });

  if (requiredTimestamps.length !== requiredSubstepIds.length) {
    return undefined;
  }

  return getLatestTimestamp(requiredTimestamps);
}

export function maybeMarkCompletedCompositeStep(params: {
  path: OnboardingPathDoc;
  runtime: OnboardingRuntimeContext;
  stepId: OnboardingStepId;
  now: string;
}) {
  const step = getOnboardingStepDefinition(params.stepId);
  if (step.kind !== "content" && step.kind !== "search") {
    return;
  }

  const requiredSubstepIds = getRequiredSubstepIdsForStep({
    questionnaire: params.path.questionnaire,
    runtime: params.runtime,
    stepId: params.stepId,
  });

  if (
    requiredSubstepIds.length > 0 &&
    requiredSubstepIds.every((substepId) =>
      getProgressTimestamp(params.path, substepId),
    )
  ) {
    setProgressTimestamp(params.path, params.stepId, params.now);
  }
}
