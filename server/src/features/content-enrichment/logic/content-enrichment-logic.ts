import { Logic } from "@app/common/features/core/logic/logic";
import { ENRICHABLE_CONTENT_TYPES } from "../utils/enrichable-content-types";
import type { EnrichableContentType } from "../utils/enrichable-content-types";
import { finalizeEnrichmentFlow } from "../utils/finalize-enrichment-flow";
import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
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

async function resolveContentType(params: {
  deps: FunctionHandlerDeps;
  entityId: string;
  type?: string;
}): Promise<string | null> {
  const requestedType = params.type?.trim();
  if (requestedType) {
    return requestedType;
  }

  return params.deps.storage.contentEnrichment.getContentEntityType(
    params.entityId,
  );
}

export class ContentEnrichmentLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  async enrichContent(
    payload: EnrichContentInput,
  ): Promise<EnrichContentOutput> {
    const deps = this.deps;
    const entityId = payload.entity_id?.trim();
    if (!entityId) {
      return {
        success: true,
        updated: false,
        message: "No-op: missing entity_id",
      };
    }

    const contentType = await resolveContentType({
      deps,
      entityId,
      type: payload.type,
    });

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

    const resolvedContentType = contentType as EnrichableContentType;

    const nextPayload = {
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
    };

    let result: EnrichContentResult;

    switch (resolvedContentType) {
      case "chatThread":
      case "chatgpt":
      case "claude":
      case "pdf":
      case "substackPublication":
      case "transcribedMedia":
        result = {
          success: true,
          updated: false,
          message: `No-op: ${contentType} indexing bootstrap only`,
        };
        break;
      case "web":
      case "substack": {
        const enrichWebContent = await loadWebEnricher();
        result = await enrichWebContent(nextPayload, deps);
        break;
      }
      case "selector": {
        const enrichSelectorContent = await loadSelectorEnricher();
        result = await enrichSelectorContent(nextPayload, deps);
        break;
      }
      case "annotation": {
        result = await deps.contentEnrichmentWorkflow.enrichAnnotationContent(
          nextPayload,
          deps,
        );
        break;
      }
      case "youtube":
      case "youtubeShorts": {
        result = await deps.contentEnrichmentWorkflow.enrichYoutubeContent(
          nextPayload,
          deps,
        );
        break;
      }
      case "twitter": {
        result = await deps.contentEnrichmentWorkflow.enrichTwitterContent(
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
        break;
      }
      case "twitterProfile": {
        result =
          await deps.contentEnrichmentWorkflow.enrichTwitterProfileContent(
            nextPayload,
            deps.userId,
          );
        break;
      }
      case "linkedin": {
        result = await deps.contentEnrichmentWorkflow.enrichLinkedInContent(
          nextPayload,
          deps,
        );
        break;
      }
      case "linkedinCompany":
      case "linkedinProfile": {
        result =
          await deps.contentEnrichmentWorkflow.enrichLinkedInProfileContent(
            nextPayload,
            deps,
          );
        break;
      }
      case "youtubeChannel": {
        result =
          await deps.contentEnrichmentWorkflow.enrichYoutubeChannelContent(
            nextPayload,
            deps,
          );
        break;
      }
      case "tiktok": {
        result = await deps.tiktokEnrichmentWorkflow.enrichTiktokContent(
          nextPayload,
          deps.userId,
        );
        break;
      }
      case "rumble": {
        result = await deps.contentEnrichmentWorkflow.enrichRumbleContent(
          nextPayload,
          deps,
        );
        break;
      }
      case "rumbleChannel": {
        result =
          await deps.contentEnrichmentWorkflow.enrichRumbleChannelContent(
            nextPayload,
            deps,
          );
        break;
      }
      case "facebook": {
        result = await deps.contentEnrichmentWorkflow.enrichFacebookContent(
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
        break;
      }
      case "instagram":
      case "instagramProfile": {
        result = await deps.contentEnrichmentWorkflow.enrichInstagramContent(
          nextPayload,
          deps,
        );
        break;
      }
      case "image": {
        result = await deps.contentEnrichmentWorkflow.enrichImageContent(
          nextPayload,
          deps,
        );
        break;
      }
      case "reddit": {
        result = await deps.contentEnrichmentWorkflow.enrichRedditContent(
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
        break;
      }
      case "subreddit": {
        result = await deps.contentEnrichmentWorkflow.enrichSubredditContent(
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
        break;
      }
      case "book": {
        result = await deps.contentEnrichmentWorkflow.enrichBookContent(
          nextPayload,
          deps,
        );
        break;
      }
    }

    const normalizedResult = normalizeEnrichContentResult(result);
    const backgroundResultForFinalization = normalizedResult.hasBackgroundWork
      ? normalizedResult.backgroundResult.catch((error) => {
          reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: resolvedContentType,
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
      : normalizedResult.backgroundResult;
    const finalizePromise = finalizeEnrichmentFlow({
      deps,
      entityId,
      contentType: resolvedContentType,
      reason: payload.reason,
      waitForEnrichment: payload.waitForEnrichment,
      waitForIndexing: payload.waitForIndexing,
      deferIndexing: payload.deferIndexing,
      skipMediaTranscription: payload.skipMediaTranscription,
      resultPromise: normalizedResult.requiredResult,
      backgroundCompletionPromise: normalizedResult.hasBackgroundWork
        ? backgroundResultForFinalization
        : undefined,
      processingRequestId: payload.processingRequestId,
    });

    return finalizePromise;
  }
}
