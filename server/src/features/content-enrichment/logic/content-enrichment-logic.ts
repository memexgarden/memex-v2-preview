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
import type {
  DeferredEnrichContentResult,
  EnrichContentResult,
} from "../../core/utils/deferred-enrichment";
import { createDeferredEnrichContentResult } from "../../core/utils/deferred-enrichment";
import { transcribeMediaUrlCandidatesWithBilling } from "../utils/transcribe-media-url-candidates-with-billing";
import { identifyTranscriptSpeakerIds } from "../utils/speaker-identification";
import { reportAsyncEnrichmentIssue } from "../utils/error-reporting";
import {
  enrichVideoMediaSummaries,
  hasMissingVideoMediaSummaries,
} from "../utils/enrich-video-media-summaries";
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
        yield* attempt(async () => {
          const result = await this.enrichByType(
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
          );
          const parts = normalizeEnrichContentResult(result);
          // After a stop nobody waits for these parts.
          void parts.requiredResult.catch(() => undefined);
          void parts.backgroundResult.catch(() => undefined);
          return parts;
        });
      return yield* finalizeEnrichmentFlow({
        deps,
        entityId,
        contentType: enrichableType,
        reason: payload.reason,
        waitForEnrichment: payload.waitForEnrichment,
        waitForIndexing: payload.waitForIndexing,
        deferIndexing: payload.deferIndexing,
        skipMediaTranscription: payload.skipMediaTranscription,
        resultPromise: requiredResult,
        backgroundCompletionPromise: hasBackgroundWork
          ? backgroundResult.catch((error) => {
              if (signal.aborted) {
                return { success: false, updated: false, message: "Stopped" };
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
  private async enrichByType(
    contentType: EnrichableContentType,
    nextPayload: EnrichContentInput & { entity_id: string },
    signal: AbortSignal,
  ): Promise<EnrichContentResult> {
    const deps = this.deps;
    switch (contentType) {
      case "chatThread":
      case "chatgpt":
      case "claude":
      case "pdf":
      case "substackPublication":
      case "transcribedMedia":
        return {
          success: true,
          updated: false,
          message: `No-op: ${contentType} indexing bootstrap only`,
        };
      case "web":
      case "substack": {
        const enrichWebContent = await loadWebEnricher();
        return enrichWebContent(nextPayload, deps, { signal });
      }
      case "selector": {
        const enrichSelectorContent = await loadSelectorEnricher();
        return enrichSelectorContent(nextPayload, deps, { signal });
      }
      case "annotation": {
        return deps.contentEnrichmentWorkflow.enrichAnnotationContent(
          nextPayload,
          deps,
        );
      }
      case "youtube":
      case "youtubeShorts": {
        return deps.contentEnrichmentWorkflow.enrichYoutubeContent(
          nextPayload,
          deps,
          { signal },
        );
      }
      case "twitter": {
        return deps.contentEnrichmentWorkflow.enrichTwitterContent(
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
        );
      }
      case "twitterProfile": {
        return deps.contentEnrichmentWorkflow.enrichTwitterProfileContent(
          nextPayload,
          deps.userId,
        );
      }
      case "linkedin": {
        return deps.contentEnrichmentWorkflow.enrichLinkedInContent(
          nextPayload,
          deps,
        );
      }
      case "linkedinCompany":
      case "linkedinProfile": {
        return deps.contentEnrichmentWorkflow.enrichLinkedInProfileContent(
          nextPayload,
          deps,
        );
      }
      case "youtubeChannel": {
        return deps.contentEnrichmentWorkflow.enrichYoutubeChannelContent(
          nextPayload,
          deps,
        );
      }
      case "tiktok": {
        return deps.tiktokEnrichmentWorkflow.enrichTiktokContent(
          nextPayload,
          deps.userId,
        );
      }
      case "rumble": {
        return deps.contentEnrichmentWorkflow.enrichRumbleContent(
          nextPayload,
          deps,
        );
      }
      case "rumbleChannel": {
        return deps.contentEnrichmentWorkflow.enrichRumbleChannelContent(
          nextPayload,
          deps,
        );
      }
      case "facebook": {
        return deps.contentEnrichmentWorkflow.enrichFacebookContent(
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
        );
      }
      case "instagram":
      case "instagramProfile": {
        return deps.contentEnrichmentWorkflow.enrichInstagramContent(
          nextPayload,
          deps,
        );
      }
      case "image": {
        return deps.contentEnrichmentWorkflow.enrichImageContent(
          nextPayload,
          deps,
        );
      }
      case "reddit": {
        return deps.contentEnrichmentWorkflow.enrichRedditContent(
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
        );
      }
      case "subreddit": {
        return deps.contentEnrichmentWorkflow.enrichSubredditContent(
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
        );
      }
      case "book": {
        return deps.contentEnrichmentWorkflow.enrichBookContent(
          nextPayload,
          deps,
        );
      }
    }
  }
}
