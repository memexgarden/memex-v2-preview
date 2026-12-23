import { Effect } from "effect";
import type { StorageModules } from "@/features/core/live/storage/types";
import { applyOnboardingAnnotationEvent } from "@app/common/features/core/utils/onboarding/onboarding-flow";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { resolveOnboardingFlowTargetFromUrl } from "@app/common/features/core/utils/onboarding/onboarding-flow-definitions";

/** Applies the progress of each new annotation selector, in order. */
export function applyAnnotationSaveProgress({
  path,
  userId,
  selectors,
  pageInteractions,
}: {
  path: OnboardingPathDoc;
  userId: string;
  selectors: Array<{
    metadata: Record<string, unknown>;
    targetContentId: string;
  }>;
  pageInteractions: Pick<
    StorageModules["pageInteractions"],
    "getContentEntitiesByIds" | "getContentEntityByUserLibraryId"
  >;
}) {
  return Effect.gen(function* () {
    let nextPath = path;

    for (const selector of selectors) {
      const selectorType =
        typeof selector.metadata.selector_type === "string"
          ? selector.metadata.selector_type
          : null;
      const [targetEntityByContentId] = yield* Effect.promise(() =>
        pageInteractions.getContentEntitiesByIds([selector.targetContentId], {
          user_id: userId,
        }),
      );
      const targetEntity =
        targetEntityByContentId ??
        (yield* Effect.promise(() =>
          pageInteractions.getContentEntityByUserLibraryId(
            selector.targetContentId,
            userId,
          ),
        ));
      const targetUrl =
        targetEntity && "url" in targetEntity
          ? String(targetEntity.url ?? "")
          : "";

      if (
        selectorType === "text_selector" &&
        resolveOnboardingFlowTargetFromUrl(targetUrl) === "web"
      ) {
        nextPath = applyOnboardingAnnotationEvent({
          path: nextPath,
          event: {
            kind: "page-highlight",
            url: targetUrl,
          },
          now: new Date().toISOString(),
        });
        continue;
      }

      if (selectorType === "media_range") {
        nextPath = applyOnboardingAnnotationEvent({
          path: nextPath,
          event: {
            kind: "youtube-note",
            selectorType: "media_range",
            startTime:
              typeof selector.metadata.start_time === "number"
                ? selector.metadata.start_time
                : undefined,
            endTime:
              typeof selector.metadata.end_time === "number"
                ? selector.metadata.end_time
                : null,
          },
          now: new Date().toISOString(),
        });
        continue;
      }

      if (selectorType === "video_screenshot") {
        nextPath = applyOnboardingAnnotationEvent({
          path: nextPath,
          event: {
            kind: "youtube-note",
            selectorType: "video_screenshot",
          },
          now: new Date().toISOString(),
        });
      }
    }

    return nextPath;
  });
}
