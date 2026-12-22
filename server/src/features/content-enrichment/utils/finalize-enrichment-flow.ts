import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { EnrichableContentType } from "./enrichable-content-types";
import { needsRequiredMediaEnrichment } from "./required-media-ready";
import {
  invokeIndexContentFunction,
  scheduleAutoTagContentInvocation,
  scheduleEnrichmentPromise,
  scheduleIndexContentInvocation,
} from "./schedule-enrichment-work";
import {
  loadContentEntityForEnrichmentOutput,
  markContentEntityEnrichmentDone,
  markContentEntityEnrichmentDoneOnInsertBootstrap,
  waitForContentEntityVisibility,
} from "./stored-enrichment-entity";

export async function finalizeEnrichmentFlow(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  contentType: EnrichableContentType;
  reason?: string;
  waitForEnrichment?: boolean;
  waitForIndexing?: boolean;
  deferIndexing?: boolean;
  skipMediaTranscription?: boolean;
  resultPromise: Promise<EnrichContentOutput>;
  backgroundCompletionPromise?: Promise<EnrichContentOutput>;
  processingRequestId?: string;
}): Promise<EnrichContentOutput> {
  let result = await params.resultPromise;

  if (params.waitForEnrichment && !result.entity && result.success) {
    const entity = await loadContentEntityForEnrichmentOutput({
      deps: params.deps,
      entityId: params.entityId,
    });
    if (entity) {
      result = {
        ...result,
        entity,
      };
    }
  }

  const isYoutubeAlreadyEnrichedNoop =
    (params.contentType === "youtube" ||
      params.contentType === "youtubeShorts") &&
    result.success &&
    result.message?.startsWith("No-op: youtube already enriched");

  if (
    result.entity &&
    needsRequiredMediaEnrichment(result.entity, {
      skipTranscripts: params.skipMediaTranscription,
    }) &&
    !isYoutubeAlreadyEnrichedNoop
  ) {
    throw new Error(
      result.message ??
        `Required media enrichment incomplete for ${params.contentType} content entity ${params.entityId}`,
    );
  }

  const shouldAutoMarkEnrichmentDone =
    params.contentType !== "youtube" && params.contentType !== "youtubeShorts";

  if (result.success && shouldAutoMarkEnrichmentDone) {
    if (!result.updated && params.reason === "insert") {
      const marked = await markContentEntityEnrichmentDoneOnInsertBootstrap({
        deps: params.deps,
        entityId: params.entityId,
      });
      if (!marked) {
        params.deps.services.logger.warn(
          "Skipping synthetic metadata rewrite because the content entity never became visible after insert",
          { entityId: params.entityId },
        );
      }
    } else {
      await markContentEntityEnrichmentDone({
        deps: params.deps,
        entityId: params.entityId,
      });
    }
  }

  if (params.reason === "insert") {
    const isVisible = await waitForContentEntityVisibility({
      deps: params.deps,
      entityId: params.entityId,
    });
    if (!isVisible) {
      params.deps.services.logger.warn(
        "Skipping index-content handoff because the content entity never became visible after insert",
        { entityId: params.entityId },
      );
      return result;
    }
  }

  // Tag against required persisted content.
  if (result.success && !params.deferIndexing) {
    const processingRequest = params.processingRequestId
      ? await params.deps.storage.contentProcessing.loadRequest(
          params.processingRequestId,
        )
      : null;
    const persistedEntity = await loadContentEntityForEnrichmentOutput({
      deps: params.deps,
      entityId: params.entityId,
    });
    if (
      (!processingRequest ||
        processingRequest.auto_tagging_status === "pending") &&
      persistedEntity &&
      !needsRequiredMediaEnrichment(persistedEntity)
    ) {
      scheduleAutoTagContentInvocation({
        deps: params.deps,
        entityId: params.entityId,
        contentType: params.contentType,
        processingRequestId: params.processingRequestId,
      });
    }
  }

  const completeDownstreamWork = async (): Promise<void> => {
    if (params.deferIndexing) {
      return;
    }
    if (params.waitForIndexing) {
      await invokeIndexContentFunction({
        deps: params.deps,
        entityId: params.entityId,
        contentType: params.contentType,
        processingRequestId: params.processingRequestId,
      });
    } else {
      const indexingPromise = scheduleIndexContentInvocation({
        deps: params.deps,
        entityId: params.entityId,
        contentType: params.contentType,
        processingRequestId: params.processingRequestId,
      });
      if (params.backgroundCompletionPromise) {
        await indexingPromise;
      }
    }
  };

  if (
    params.backgroundCompletionPromise &&
    params.contentType !== "web" &&
    params.contentType !== "substack"
  ) {
    // Index the final persisted content without holding the required-media response.
    const completionPromise = params.backgroundCompletionPromise.then(
      completeDownstreamWork,
    );
    if (params.waitForIndexing) {
      await completionPromise;
    } else {
      scheduleEnrichmentPromise({
        deps: params.deps,
        promise: completionPromise,
        contentType: params.contentType,
        phase: "background",
        payload: {
          entity_id: params.entityId,
          type: params.contentType,
          reason: params.reason,
          waitForEnrichment: params.waitForEnrichment,
          waitForIndexing: params.waitForIndexing,
          skipMediaTranscription: params.skipMediaTranscription,
          processingRequestId: params.processingRequestId,
        },
      });
    }
  } else {
    if (params.backgroundCompletionPromise) {
      // Page summaries do not alter canonical page chunks or gate indexing.
      scheduleEnrichmentPromise({
        deps: params.deps,
        promise: params.backgroundCompletionPromise,
        contentType: params.contentType,
        phase: "background",
        payload: {
          entity_id: params.entityId,
          type: params.contentType,
          processingRequestId: params.processingRequestId,
        },
      });
    }
    await completeDownstreamWork();
  }

  // Content-type enrichers return metadata snapshots. Lifecycle state lives
  // outside metadata and may have advanced while downstream work completed.
  if (result.success && result.entity) {
    const lifecycleStatus =
      await params.deps.storage.contentEnrichment.getContentEntityLifecycleStatus(
        result.entity.id,
      );
    const entity = {
      ...result.entity,
      status: lifecycleStatus ?? undefined,
    };
    result = {
      ...result,
      entity,
    };
  }

  return result;
}
