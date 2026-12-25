import { Effect } from "effect";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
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

type EnrichmentFlow = {
  deps: FunctionHandlerDeps;
  entityId: string;
  contentType: EnrichableContentType;
  reason?: string;
  waitForEnrichment?: boolean;
  waitForIndexing?: boolean;
  deferIndexing?: boolean;
  skipMediaTranscription?: boolean;
  resultPromise: Promise<EnrichContentOutput>;
  /** Paid work that already runs. It never rejects. */
  backgroundCompletionPromise?: Promise<EnrichContentOutput>;
  processingRequestId?: string;
};

export function finalizeEnrichmentFlow(
  flow: EnrichmentFlow,
): Effect.Effect<EnrichContentOutput, unknown> {
  return Effect.gen(function* () {
    const result = yield* recordRequiredEnrichment(flow).pipe(
      Effect.tapError(() => keepBackgroundWork(flow)),
    );
    if (result.isVisible) yield* startDownstreamWork(flow);
    return result.isVisible
      ? yield* withCurrentStatus(flow, result.output)
      : result.output;
  });
}

/** The background part also ends when a step of the required part failed. */
function keepBackgroundWork(flow: EnrichmentFlow): Effect.Effect<void> {
  return Effect.sync(() => {
    if (flow.backgroundCompletionPromise) {
      scheduleBackgroundPart(flow, flow.backgroundCompletionPromise);
    }
  });
}

function scheduleBackgroundPart(
  flow: EnrichmentFlow,
  promise: Promise<unknown>,
): void {
  scheduleEnrichmentPromise({
    deps: flow.deps,
    promise,
    contentType: flow.contentType,
    phase: "background",
    payload: {
      entity_id: flow.entityId,
      type: flow.contentType,
      reason: flow.reason,
      waitForEnrichment: flow.waitForEnrichment,
      waitForIndexing: flow.waitForIndexing,
      skipMediaTranscription: flow.skipMediaTranscription,
      processingRequestId: flow.processingRequestId,
    },
  });
}

function recordRequiredEnrichment(
  flow: EnrichmentFlow,
): Effect.Effect<{ output: EnrichContentOutput; isVisible: boolean }, unknown> {
  const { deps, entityId, contentType, reason } = flow;
  return Effect.gen(function* () {
    let output = yield* attempt(() => flow.resultPromise);
    if (flow.waitForEnrichment && !output.entity && output.success) {
      const entity = yield* loadContentEntityForEnrichmentOutput({
        deps,
        entityId,
      });
      if (entity) output = { ...output, entity };
    }
    yield* requireMediaEnrichment(flow, output);

    const isYoutube =
      contentType === "youtube" || contentType === "youtubeShorts";
    if (output.success && !isYoutube) {
      if (!output.updated && reason === "insert") {
        const marked = yield* markContentEntityEnrichmentDoneOnInsertBootstrap({
          deps,
          entityId,
        });
        if (!marked) {
          deps.services.logger.warn(
            "Skipping synthetic metadata rewrite because the content entity never became visible after insert",
            { entityId },
          );
        }
      } else {
        yield* markContentEntityEnrichmentDone({ deps, entityId });
      }
    }

    if (
      reason === "insert" &&
      !(yield* waitForContentEntityVisibility({ deps, entityId }))
    ) {
      deps.services.logger.warn(
        "Skipping index-content handoff because the content entity never became visible after insert",
        { entityId },
      );
      yield* keepBackgroundWork(flow);
      return { output, isVisible: false };
    }
    if (output.success && !flow.deferIndexing) yield* startAutoTagging(flow);
    return { output, isVisible: true };
  });
}

function requireMediaEnrichment(
  flow: EnrichmentFlow,
  output: EnrichContentOutput,
): Effect.Effect<void, Error> {
  const { contentType, entityId } = flow;
  const isYoutubeAlreadyEnrichedNoop =
    (contentType === "youtube" || contentType === "youtubeShorts") &&
    output.success &&
    output.message?.startsWith("No-op: youtube already enriched");
  return output.entity &&
    needsRequiredMediaEnrichment(output.entity, {
      skipTranscripts: flow.skipMediaTranscription,
    }) &&
    !isYoutubeAlreadyEnrichedNoop
    ? Effect.fail(
        new Error(
          output.message ??
            `Required media enrichment incomplete for ${contentType} content entity ${entityId}`,
        ),
      )
    : Effect.void;
}

/** Tags against the stored content, and only when its media is complete. */
function startAutoTagging(flow: EnrichmentFlow): Effect.Effect<void, unknown> {
  const { deps, entityId, contentType, processingRequestId } = flow;
  return Effect.gen(function* () {
    const processingRequest = processingRequestId
      ? yield* attempt(() =>
          deps.storage.contentProcessing.loadRequest(processingRequestId),
        )
      : null;
    const persistedEntity = yield* loadContentEntityForEnrichmentOutput({
      deps,
      entityId,
    });
    if (
      (!processingRequest ||
        processingRequest.auto_tagging_status === "pending") &&
      persistedEntity &&
      !needsRequiredMediaEnrichment(persistedEntity)
    ) {
      scheduleAutoTagContentInvocation({
        deps,
        entityId,
        contentType,
        processingRequestId,
      });
    }
  });
}

const isPage = ({ contentType }: EnrichmentFlow) =>
  contentType === "web" || contentType === "substack";

function startDownstreamWork(
  flow: EnrichmentFlow,
): Effect.Effect<void, unknown> {
  const { backgroundCompletionPromise: background } = flow;
  return Effect.gen(function* () {
    if (background && !isPage(flow)) {
      // Index the final persisted content without holding the required-media response.
      const indexAfterBackground = attempt(() => background).pipe(
        Effect.andThen(indexEnrichedContent(flow)),
      );
      if (flow.waitForIndexing) {
        yield* indexAfterBackground;
      } else {
        scheduleBackgroundPart(flow, runBoundaryEffect(indexAfterBackground));
      }
      return;
    }
    // Page summaries do not alter canonical page chunks or gate indexing.
    yield* keepBackgroundWork(flow);
    yield* indexEnrichedContent(flow);
  });
}

function indexEnrichedContent(
  flow: EnrichmentFlow,
): Effect.Effect<void, unknown> {
  const { deps, entityId, contentType, processingRequestId } = flow;
  const target = {
    deps,
    entityId,
    contentType,
    processingRequestId,
    // The background part of a page is its summary. Without a user it cannot
    // ask for one, but indexing can ask for the owner of the page.
    hasSummaryInEnrichment:
      isPage(flow) && Boolean(flow.backgroundCompletionPromise && deps.userId),
  };
  return Effect.gen(function* () {
    if (flow.deferIndexing) return;
    if (flow.waitForIndexing) {
      yield* attempt(() => invokeIndexContentFunction(target));
      return;
    }
    const indexing = scheduleIndexContentInvocation(target);
    if (flow.backgroundCompletionPromise) yield* attempt(() => indexing);
  });
}

/**
 * Enrichers return a snapshot of the metadata. The lifecycle status is stored
 * apart from it and can be newer by now.
 */
function withCurrentStatus(
  flow: EnrichmentFlow,
  output: EnrichContentOutput,
): Effect.Effect<EnrichContentOutput, unknown> {
  const { entity } = output;
  if (!output.success || !entity) return Effect.succeed(output);
  return attempt(() =>
    flow.deps.storage.contentEnrichment.getContentEntityLifecycleStatus(
      entity.id,
    ),
  ).pipe(
    Effect.map((status) => ({
      ...output,
      entity: { ...entity, status: status ?? undefined },
    })),
  );
}
