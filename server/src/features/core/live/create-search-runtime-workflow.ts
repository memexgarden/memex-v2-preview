import {
  markContentProcessingStageCompleted,
  markContentProcessingStageFailed,
  markContentProcessingStageRunning,
  markContentProcessingStageSkipped,
  patchContentProcessingResult,
} from "~/features/content-processing/utils/processing-requests";
import { JevEvaluationLogic } from "~/features/typesafe/logic/jev-evaluation-logic";
import { isFeatureEnabledForUser } from "~/features/feature-flags/logic/feature-flags-logic";
import { resolveLandingDemoOwnerUserId } from "~/features/demo-mode/utils/landing-demo";
import { resolveMediaRangeTextFromYoutubeEntity } from "~/features/page-interactions/utils/media-range-selector-text";
import { normalizeWebContentEntitiesForResponse } from "~/features/page-interactions/utils/normalize-web-content-entity";
import { recordUserQueryEvent } from "~/features/query-tracking/utils/record-user-query-event";
import { resolveApiRouting } from "~/features/self-hosting/runtime/api-routing";
import {
  clearViewReadAccessCache,
  invalidateViewReadAccessCache,
} from "~/features/views/logic/view-read-access-logic";
import { PageInteractionsStorage } from "~/features/page-interactions/storage/page-interactions-storage";
import { composePageInteractionsStorage } from "@app/common/features/page-interactions/logic";
import type { ProviderRuntimeTaskWorkflow } from "~/features/ai-runtime/types";
import type { SearchRuntimeWorkflow } from "../handlers/search-workflow-types";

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
    isFeatureEnabledForUser,
    executeProviderRuntimeTask,
    recordUserQueryEvent,
    resolveApiRouting,
    clearViewReadAccessCache,
    invalidateViewReadAccessCache,
    assertViewsAccessible: (deps, viewIds) =>
      deps.viewReadAccessWorkflow.assertViewsAccessible(viewIds, deps.userId),
    executeViewSearch: (deps, input) =>
      deps.viewsWorkflow.executeViewSearch(input, deps),
    createJevEvaluator: (deps) => new JevEvaluationLogic(deps),
    createScopedPageInteractionsStorage: (deps, db, executor) =>
      composePageInteractionsStorage(
        new PageInteractionsStorage({
          db,
          getServerTimestamp: deps.getServerTimestamp,
          contentBodies: deps.storage.contentBodies,
          searchRetrievalExecutor: executor,
        }),
      ),
  };
}
