import { getOnboardingContentTypesForSelection } from "@app/common/features/core/utils/onboarding/onboarding-content-types";
import {
  applyOnboardingQuestionnaire,
  ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID,
  resolveOnboardingState,
  validateOnboardingQuestionnaire,
} from "@app/common/features/core/utils/onboarding/onboarding-flow";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";

/**
 * Returns the content whose save completes the current step, or null when the
 * current step does not wait for a save.
 */
export function getPendingContentSave(path: OnboardingPathDoc) {
  if (
    path.status !== "in_progress" ||
    path.progress.onboarding_complete != null ||
    path.progress.questionnaire == null ||
    path.progress["extension-tutorial-started"] == null
  ) {
    return null;
  }

  const resolved = resolveOnboardingState({ path });
  const step =
    resolved.currentStepId == null
      ? null
      : resolved.steps[resolved.currentStepId];
  const contentType = step?.contentType;
  if (
    contentType == null ||
    !step?.substeps.some((substep) => substep.id.startsWith("save-content-"))
  ) {
    return null;
  }

  const startedAt = Date.parse(path.progress["extension-tutorial-started"]);
  if (!Number.isFinite(startedAt)) return null;
  const contentTypes = getOnboardingContentTypesForSelection(contentType);
  if (contentTypes.length === 0) return null;
  return { contentType, contentTypes, startedAt };
}

export function keepRecordedProgress({
  path,
  recordedProgress,
}: {
  path: OnboardingPathDoc;
  recordedProgress: OnboardingPathDoc["progress"];
}): OnboardingPathDoc {
  // UI contexts can hold a stale path (e.g. a poll that resolved after a save), so
  // recorded progress is never dropped. Only the pause flag is meant to be removed.
  const preservedProgress = Object.fromEntries(
    Object.entries(recordedProgress).filter(
      ([progressId, completedAt]) =>
        progressId !== ONBOARDING_OVERLAY_PAUSED_PROGRESS_ID &&
        completedAt != null &&
        path.progress[progressId as keyof typeof path.progress] == null,
    ),
  );
  if (Object.keys(preservedProgress).length === 0) {
    return path;
  }
  return {
    ...path,
    progress: { ...path.progress, ...preservedProgress },
  };
}

export function startExtensionTutorialPath({
  path,
  now,
}: {
  path: OnboardingPathDoc;
  now: string;
}): OnboardingPathDoc {
  const completedQuestionnairePath = validateOnboardingQuestionnaire(
    path.questionnaire,
  ).isValid
    ? applyOnboardingQuestionnaire({
        path,
        questionnaire: path.questionnaire,
        now,
      })
    : path;
  return {
    ...completedQuestionnairePath,
    progress: {
      ...completedQuestionnairePath.progress,
      "extension-tutorial-started":
        path.progress["extension-tutorial-started"] ?? now,
    },
  };
}
