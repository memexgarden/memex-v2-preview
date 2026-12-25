import {
  markContentProcessingStageCompleted,
  markContentProcessingStageFailed,
  markContentProcessingStageRunning,
  markContentProcessingStageSkipped,
  patchContentProcessingResult,
} from "~/features/content-processing/utils/processing-requests";
import { JevEvaluationLogic } from "~/features/typesafe/logic/jev-evaluation-logic";
import { FeatureFlagsLogic } from "~/features/feature-flags/logic/feature-flags-logic";
import { resolveLandingDemoOwnerUserId } from "~/features/auth/utils/landing-demo";
import { resolveMediaRangeTextFromYoutubeEntity } from "~/features/page-interactions/utils/media-range-selector-text";
import { normalizeWebContentEntitiesForResponse } from "~/features/page-interactions/utils/normalize-web-content-entity";
import { recordUserQueryEvent } from "~/features/query-tracking/utils/record-user-query-event";
import { resolveApiRouting } from "~/features/core/utils/api-routing";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import {
  clearViewReadAccessCache,
  invalidateViewReadAccessCache,
} from "~/features/views/logic/view-read-access-logic";
import type { ProviderRuntimeTaskWorkflow } from "~/features/ai-runtime/types";
import type { SearchRuntimeWorkflow } from "../handlers/search-workflow-types";
import { createPageInteractionsStorage } from "./create-page-interactions-storage";

export function createSearchRuntimeWorkflow({
  executeProviderRuntimeTask,
}: Pick<
  ProviderRuntimeTaskWorkflow,
  "executeProviderRuntimeTask"
>): SearchRuntimeWorkflow {
  return {
    resolveLandingDemoOwnerUserId,
    resolveMediaRangeTextFromYoutubeEntity,
    normalizeWebContentEntitiesForResponse,
    markContentProcessingStageCompleted,
    markContentProcessingStageFailed,
    markContentProcessingStageRunning,
    markContentProcessingStageSkipped,
    patchContentProcessingResult,
    isFeatureEnabledForUser: (deps, userId, flagId) =>
      new FeatureFlagsLogic(deps).isFeatureEnabledForUser(userId, flagId),
    executeProviderRuntimeTask,
    recordUserQueryEvent,
    resolveApiRouting,
    clearViewReadAccessCache,
    invalidateViewReadAccessCache,
    assertViewsAccessible: (deps, viewIds) =>
      runBoundaryEffect(
        deps.viewReadAccessWorkflow.assertViewsAccessible(viewIds, deps.userId),
      ),
    readsViewAsVisitor: (deps, viewId) =>
      runBoundaryEffect(
        deps.viewReadAccessWorkflow.readsViewAsVisitor(viewId, deps.userId),
      ),
    executeViewSearch: (deps, input) =>
      runBoundaryEffect(deps.viewsWorkflow.executeViewSearch(input, deps), {
        signal: deps.request?.signal,
      }),
    createJevEvaluator: (deps) => new JevEvaluationLogic(deps),
    createScopedPageInteractionsStorage: (deps, db, executor) =>
      createPageInteractionsStorage({
        db,
        getServerTimestamp: deps.getServerTimestamp,
        contentBodies: deps.storage.contentBodies,
        searchRetrievalExecutor: executor,
      }),
  };
}
