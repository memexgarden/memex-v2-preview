import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { ENRICHABLE_CONTENT_TYPES } from "../utils/enrichable-content-types";
import type { EnrichableContentType } from "../utils/enrichable-content-types";
import { finalizeEnrichmentFlow } from "../utils/finalize-enrichment-flow";
import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { ContentEntityMissingError } from "../../page-interactions/types";
import type {
  DeferredEnrichContentResult,
  EnrichContentResult,
} from "../../core/utils/deferred-enrichment";
import { createDeferredEnrichContentResult } from "../../core/utils/deferred-enrichment";
import { transcribeMediaUrlCandidatesWithBilling } from "../utils/transcribe-media-url-candidates-with-billing";
import { reportAsyncEnrichmentIssue } from "../utils/error-reporting";
import {
  enrichVideoMediaSummaries,
  identifyTranscriptSpeakerIds,
} from "../handlers/video-enrichment-operations";
import { hasMissingVideoMediaSummaries } from "../utils/enrich-video-media-summaries";
import { loadWebEnricher } from "../utils/content-enrichment-helpers";
import type { EnricherHandler } from "../utils/content-enrichment-helpers";

function isDeferredEnrichContentResult(
  result: EnrichContentResult,
): result is DeferredEnrichContentResult {
  return "requiredResult" in result;
}

function normalizeEnrichContentResult(result: EnrichContentResult): {
  requiredResult: Promise<EnrichContentOutput>;
  backgroundResult: Promise<EnrichContentOutput>;
  hasBackgroundWork: boolean;
} {
  if (!isDeferredEnrichContentResult(result)) {
    const resolved = Promise.resolve(result);
    return {
      requiredResult: resolved,
      backgroundResult: resolved,
      hasBackgroundWork: false,
    };
  }

  const requiredResult = Promise.resolve(result.requiredResult);
  const backgroundResult = Promise.resolve(
    result.backgroundResult ?? result.requiredResult,
  );

  return {
    requiredResult,
    backgroundResult,
    hasBackgroundWork:
      result.backgroundResult != null &&
      result.backgroundResult !== result.requiredResult,
  };
}

/**
 * An enricher reads its content before it stores a result, so a missing row at
 * the write means that the content was deleted in between.
 */
function isDeletedDuringEnrichment(error: unknown, entityId: string): boolean {
  return (
    error instanceof ContentEntityMissingError &&
    error.contentEntityId === entityId
  );
}

const DELETED_CONTENT_OUTPUT: EnrichContentOutput = {
  success: true,
  updated: false,
  message: "No-op: the content was deleted during its enrichment",
};

async function loadSelectorEnricher(): Promise<EnricherHandler> {
  const module = await import("../handlers/enrich-selector-content.js");
  return module.enrichSelectorContent;
}

export class ContentEnrichmentLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  enrichContent(
    payload: EnrichContentInput,
  ): Effect.Effect<EnrichContentOutput, unknown> {
    // The enrichers return Promises, so a stop reaches them by this signal. Work
    // that goes on after the response belongs to the process, not to the job.
    return Effect.suspend(() => {
      const stop = new AbortController();
      return this.runEnrichers(payload, stop.signal).pipe(
        Effect.onInterrupt(() => Effect.sync(() => stop.abort())),
      );
    });
  }

  private runEnrichers(
    payload: EnrichContentInput,
    signal: AbortSignal,
  ): Effect.Effect<EnrichContentOutput, unknown> {
    const deps = this.deps;
    return Effect.gen({ self: this }, function* () {
      const entityId = payload.entity_id?.trim();
      if (!entityId) {
        return {
          success: true,
          updated: false,
          message: "No-op: missing entity_id",
        };
      }

      const contentType =
        payload.type?.trim() ||
        (yield* attempt(() =>
          deps.storage.contentEnrichment.getContentEntityType(entityId),
        ));
      if (
        !contentType ||
        !ENRICHABLE_CONTENT_TYPES.has(contentType as EnrichableContentType)
      ) {
        return {
          success: true,
          updated: false,
          message: `No-op: enrichment unsupported for ${contentType ?? "unknown type"}`,
        };
      }
      const enrichableType = contentType as EnrichableContentType;

      const { requiredResult, backgroundResult, hasBackgroundWork } =
        yield* this.enrichByType(
          enrichableType,
          {
            entity_id: entityId,
            reason: payload.reason,
            // Request the required/background split even for asynchronous saves.
            waitForEnrichment: true,
            waitForIndexing: payload.waitForIndexing,
            skipMediaTranscription: payload.skipMediaTranscription,
            skipBilling: payload.skipBilling,
            provider: payload.provider,
            processingRequestId: payload.processingRequestId,
            takeId: payload.takeId,
          },
          signal,
        ).pipe(
          Effect.catch((error) =>
            isDeletedDuringEnrichment(error, entityId)
              ? Effect.succeed(DELETED_CONTENT_OUTPUT)
              : Effect.fail(error),
          ),
          Effect.map((result) => {
            const parts = normalizeEnrichContentResult(result);
            // After a stop nobody waits for these parts.
            void parts.requiredResult.catch(() => undefined);
            void parts.backgroundResult.catch(() => undefined);
            return parts;
          }),
        );
      return yield* finalizeEnrichmentFlow({
        deps,
        entityId,
        contentType: enrichableType,
        reason: payload.reason,
        waitForEnrichment: payload.waitForEnrichment,
        waitForIndexing: payload.waitForIndexing,
        deferIndexing: payload.deferIndexing,
        skipMediaTranscription: payload.skipMediaTranscription,
        resultPromise: requiredResult.catch((error) => {
          if (isDeletedDuringEnrichment(error, entityId)) {
            return DELETED_CONTENT_OUTPUT;
          }
          throw error;
        }),
        backgroundCompletionPromise: hasBackgroundWork
          ? backgroundResult.catch((error) => {
              if (signal.aborted) {
                return { success: false, updated: false, message: "Stopped" };
              }
              if (isDeletedDuringEnrichment(error, entityId)) {
                return DELETED_CONTENT_OUTPUT;
              }
              reportAsyncEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                contentType: enrichableType,
                stage: "background-enrichment",
                userId: deps.userId,
                entityId,
              });
              return {
                success: false,
                updated: false,
                message:
                  "Background enrichment failed; indexing required enrichment",
              };
            })
          : undefined,
        processingRequestId: payload.processingRequestId,
      });
    });
  }

  /** Each enricher starts its paid work and returns it as Promises. */
  private enrichByType(
    contentType: EnrichableContentType,
    nextPayload: EnrichContentInput & { entity_id: string },
    signal: AbortSignal,
  ): Effect.Effect<EnrichContentResult, unknown> {
    const deps = this.deps;
    switch (contentType) {
      case "chatThread":
      case "chatgpt":
      case "claude":
      case "pdf":
      case "substackPublication":
      case "transcribedMedia":
        return Effect.succeed({
          success: true,
          updated: false,
          message: `No-op: ${contentType} indexing bootstrap only`,
        });
      case "web":
      case "substack": {
        return attempt(loadWebEnricher).pipe(
          Effect.flatMap((enrich) =>
            attempt(() => enrich(nextPayload, deps, { signal })),
          ),
        );
      }
      case "selector": {
        return attempt(loadSelectorEnricher).pipe(
          Effect.flatMap((enrich) =>
            attempt(() => enrich(nextPayload, deps, { signal })),
          ),
        );
      }
      case "annotation": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichAnnotationContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "youtube":
      case "youtubeShorts": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichYoutubeContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "twitter": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichTwitterContent(
            nextPayload,
            deps,
            {
              transcribeMediaUrlCandidatesWithBilling,
              identifyTranscriptSpeakerIds,
              reportAsyncEnrichmentIssue,
              enrichVideoMediaSummaries,
              hasMissingVideoMediaSummaries,
              createDeferredEnrichContentResult,
              analyzeRemoteImageForIndexing:
                deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing,
              analyzeTransformedStorageImage:
                deps.imageAnalysisWorkflow.analyzeTransformedStorageImage,
              analyzeImage: deps.imageAnalysisWorkflow.analyzeImage,
            },
            { signal },
          ),
        );
      }
      case "twitterProfile": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichTwitterProfileContent(
            nextPayload,
            deps.userId,
            { signal },
          ),
        );
      }
      case "linkedin": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichLinkedInContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "linkedinCompany":
      case "linkedinProfile": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichLinkedInProfileContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "youtubeChannel": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichYoutubeChannelContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "tiktok": {
        return attempt(() =>
          deps.tiktokEnrichmentWorkflow.enrichTiktokContent(
            nextPayload,
            deps.userId,
            { signal },
          ),
        );
      }
      case "rumble": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichRumbleContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "rumbleChannel": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichRumbleChannelContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "facebook": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichFacebookContent(
            nextPayload,
            deps,
            {
              transcribeMediaUrlCandidatesWithBilling,
              identifyTranscriptSpeakerIds,
              reportAsyncEnrichmentIssue,
              enrichVideoMediaSummaries,
              hasMissingVideoMediaSummaries,
              createDeferredEnrichContentResult,
            },
            { signal },
          ),
        );
      }
      case "instagram":
      case "instagramProfile": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichInstagramContent(
            nextPayload,
            deps,
            { signal },
          ),
        );
      }
      case "image": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichImageContent(nextPayload, deps, {
            signal,
          }),
        );
      }
      case "reddit": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichRedditContent(
            nextPayload,
            deps,
            {
              transcribeMediaUrlCandidatesWithBilling,
              identifyTranscriptSpeakerIds,
              reportAsyncEnrichmentIssue,
              enrichVideoMediaSummaries,
              hasMissingVideoMediaSummaries,
              createDeferredEnrichContentResult,
            },
            { signal },
          ),
        );
      }
      case "subreddit": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichSubredditContent(
            nextPayload,
            deps,
            {
              transcribeMediaUrlCandidatesWithBilling,
              identifyTranscriptSpeakerIds,
              reportAsyncEnrichmentIssue,
              enrichVideoMediaSummaries,
              hasMissingVideoMediaSummaries,
              createDeferredEnrichContentResult,
            },
            { signal },
          ),
        );
      }
      case "book": {
        return attempt(() =>
          deps.contentEnrichmentWorkflow.enrichBookContent(nextPayload, deps, {
            signal,
          }),
        );
      }
    }
  }
}
