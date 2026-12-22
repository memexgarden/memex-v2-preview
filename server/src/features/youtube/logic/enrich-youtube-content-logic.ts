import { Logic } from "@app/common/features/core/logic/logic";
import type {
  EnrichYoutubeContentPorts,
  FunctionHandlerDeps,
  FunctionRequestContext,
} from "../../core/handlers/types";
import type { EnrichYoutubeContentInput } from "../types";
import type {
  YoutubeContentEntity,
  YoutubeVideoContentType,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { TranscriptSegment as StorageTranscriptSegment } from "@app/common/features/transcript-display/types";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import {
  getYoutubePrimarySummaryMap,
  getYoutubePrimaryTranscriptMap,
  updatePrimaryYoutubeVideoEntry,
} from "@app/common/features/youtube/utils/media";
import {
  normalizeLocalizedSummaryMap,
  normalizeLocalizedTranscriptMap,
  selectPreferredLocalizedTranscriptValue,
} from "@app/common/features/youtube/utils/localized-metadata";
import {
  buildYoutubeFallbackSummary,
  hasYoutubeSummaryKey,
  hasYoutubeTranscriptKey,
  isYoutubeNoSpeechTranscript,
} from "../utils/get-transcript-data";
import { getErrorMessage } from "../../core/utils/error-message";
import { ensureYoutubeChannelSaved } from "../utils/ensure-youtube-channel-saved";
import { reportYoutubeEnrichmentIssue } from "../utils/enrichment-error-reporting";
import {
  createDeferredEnrichContentResult,
  type RecoverableEnrichContentOutput,
  type EnrichContentResult,
} from "../../core/utils/deferred-enrichment";
import {
  analyzeYoutubeThumbnail,
  hasMissingYoutubeThumbnailDescription,
} from "../utils/youtube-thumbnail-description";
import {
  ENRICHMENT_DONE_STATUS,
  mergeYoutubeCompletionMetadata,
  persistYoutubeMetadataUpdates,
  updateYoutubeEntityMetadata,
} from "../utils/youtube-metadata-updates";

type EnrichYoutubeContentOutput = RecoverableEnrichContentOutput;

function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return 0;
}

function toYoutubeMetadata(metadata: unknown): Partial<YoutubeContentEntity> {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return {};
  }

  return metadata as Partial<YoutubeContentEntity>;
}

function toRuntimeTranscript(
  transcript: StorageTranscriptSegment[],
): TranscriptSegment[] {
  return transcript
    .map((segment) => ({
      text: segment.text,
      start: toNumber((segment as { start?: unknown }).start ?? segment.offset),
      offset: toNumber(segment.offset),
      duration: toNumber(segment.duration),
    }))
    .filter((segment) => segment.text.trim().length > 0);
}

function hasAnyTranscriptSegments(
  transcript: ReturnType<typeof getYoutubePrimaryTranscriptMap>,
): boolean {
  const transcriptMap = normalizeLocalizedTranscriptMap(transcript, {
    defaultLanguage: "en",
  });

  return Object.values(transcriptMap).some(
    (segments) => Array.isArray(segments) && segments.length > 0,
  );
}

function hasAnySummaryText(
  summary: ReturnType<typeof getYoutubePrimarySummaryMap>,
): boolean {
  const summaryMap = normalizeLocalizedSummaryMap(summary, {
    defaultLanguage: "en",
  });

  return Object.values(summaryMap).some((value) => value.trim().length > 0);
}

async function executeEnrichYoutubeContent({
  payload,
  deps,
  ports,
}: {
  payload: EnrichYoutubeContentInput;
  deps: FunctionHandlerDeps;
  ports: EnrichYoutubeContentPorts;
}): Promise<EnrichContentResult> {
  const entityId = payload.entity_id?.trim();

  try {
    if (!entityId) {
      return {
        success: true,
        updated: false,
        message: "No-op: missing entity_id",
      };
    }

    const row = await deps.storage.youtube.getContentEntity(entityId);

    if (
      !row ||
      (row.type !== "youtube" && row.type !== "youtubeShorts") ||
      !row.external_id?.trim()
    ) {
      return {
        success: true,
        updated: false,
        message: "No-op: YouTube entity not found",
      };
    }
    const youtubeId = row.external_id;
    const rowContentType: YoutubeVideoContentType =
      row.type === "youtubeShorts" ? "youtubeShorts" : "youtube";

    // The stored transcript is needed to decide what is missing and to
    // write the summary.
    const existingMetadata =
      await deps.youtubeTranscriptWorkflow.hydrateStoredTranscript(
        toYoutubeMetadata(row.metadata),
        deps,
      );
    const transcriptMissing = !hasYoutubeTranscriptKey(existingMetadata);
    const summaryMissing = !hasYoutubeSummaryKey(existingMetadata);
    const thumbnailDescriptionMissing =
      hasMissingYoutubeThumbnailDescription(existingMetadata);
    const hasDoneStatus = row.lifecycle_status === ENRICHMENT_DONE_STATUS;

    if (!transcriptMissing && !summaryMissing && !thumbnailDescriptionMissing) {
      const channelSavedUpdated = await ensureYoutubeChannelSaved({
        deps,
        metadata: existingMetadata,
      });
      if (!hasDoneStatus) {
        await updateYoutubeEntityMetadata({
          deps,
          entityId: row.id,
          youtubeId,
          contentType: rowContentType,
          baseMetadata: existingMetadata,
          updates: {},
        });
      }
      await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
        {
          entityId: row.id,
        },
      );
      return {
        success: true,
        updated: channelSavedUpdated,
        message: "No-op: youtube already enriched",
        ...(payload.waitForEnrichment
          ? {
              entity: {
                ...existingMetadata,
                id: row.id,
                type: rowContentType,
                external_id: row.external_id,
              } as YoutubeVideoLikeContentEntity,
            }
          : {}),
      };
    }

    const transcriptData = transcriptMissing
      ? await deps.youtubeTranscriptWorkflow.getCaptions(
          {
            youtubeId,
            language: "en",
            currentEntity: {
              ...existingMetadata,
              id: row.id,
            },
          },
          deps,
        )
      : {
          media: existingMetadata.media,
        };

    const transcriptMetadataUpdates: Partial<YoutubeContentEntity> =
      hasYoutubeTranscriptKey(transcriptData)
        ? { media: transcriptData.media }
        : {};
    const awaitedMetadata: Partial<YoutubeContentEntity> = {
      ...existingMetadata,
      ...transcriptMetadataUpdates,
    };
    const transcriptUpdated =
      transcriptMissing &&
      hasAnyTranscriptSegments(getYoutubePrimaryTranscriptMap(transcriptData));
    const requiredStatePromise = (async () => {
      const initialVideoInfo = await deps.services.youtubeTranscripts
        .fetchVideoInfo(youtubeId)
        .catch((error) => {
          deps.services.logger.error(
            "Failed to fetch YouTube video metadata before channel save",
            { error },
          );
          reportYoutubeEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            stage: "fetch-video-info",
            entityId: row.id,
            youtubeId,
            userId: deps.userId,
          });
          return undefined;
        });
      const metadataData = await deps.youtubeTranscriptWorkflow
        .getMetadata(
          deps,
          youtubeId,
          {
            ...awaitedMetadata,
            id: row.id,
          },
          {
            ...(initialVideoInfo !== undefined ? { initialVideoInfo } : {}),
            persistAssets: true,
          },
        )
        .catch((error) => {
          deps.services.logger.error(
            "YouTube post-processing could not hydrate metadata/transcript",
            { error },
          );
          reportYoutubeEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            stage: "hydrate-transcript-metadata",
            entityId: row.id,
            youtubeId,
            userId: deps.userId,
          });
          return {} as Partial<YoutubeContentEntity>;
        });
      const thumbnailAnalysis = await analyzeYoutubeThumbnail({
        deps,
        entityId: row.id,
        youtubeId,
        metadata: {
          ...awaitedMetadata,
          ...metadataData,
        },
      });
      const metadataWithThumbnailAnalysis: Partial<YoutubeContentEntity> = {
        ...metadataData,
        ...(thumbnailAnalysis.updated
          ? { media: thumbnailAnalysis.media }
          : {}),
      };
      await ensureYoutubeChannelSaved({
        deps,
        metadata: {
          ...awaitedMetadata,
          ...metadataData,
        },
        videoInfo: initialVideoInfo ?? null,
      });
      const mergedRequiredMetadata = mergeYoutubeCompletionMetadata({
        baseMetadata: awaitedMetadata,
        overlayMetadata: metadataWithThumbnailAnalysis,
      });

      let metadataUpdated = await persistYoutubeMetadataUpdates({
        deps,
        entityId: row.id,
        youtubeId,
        contentType: rowContentType,
        baseMetadata: mergedRequiredMetadata,
        pendingUpdates: {
          ...mergedRequiredMetadata,
          ...transcriptMetadataUpdates,
        },
        markDone: true,
      });

      if (!metadataUpdated && !hasDoneStatus) {
        await updateYoutubeEntityMetadata({
          deps,
          entityId: row.id,
          youtubeId,
          contentType: rowContentType,
          baseMetadata: existingMetadata,
          updates: {},
        });
        metadataUpdated = true;
      }

      await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
        {
          entityId: row.id,
        },
      );

      return {
        metadataData,
        mergedRequiredMetadata,
        thumbnailUpdated: thumbnailAnalysis.updated,
        thumbnailError: thumbnailAnalysis.error,
        metadataUpdated,
      };
    })();
    const completionStatePromise = requiredStatePromise.then(async (state) => ({
      ...state,
      channelSavedUpdated: await ensureYoutubeChannelSaved({
        deps,
        metadata: state.mergedRequiredMetadata,
      }),
    }));

    const requiredPromise = (async (): Promise<EnrichYoutubeContentOutput> => {
      const {
        mergedRequiredMetadata,
        thumbnailUpdated,
        thumbnailError,
        metadataUpdated,
        channelSavedUpdated,
      } = await completionStatePromise;
      const requiredUpdated =
        transcriptUpdated ||
        thumbnailUpdated ||
        metadataUpdated ||
        channelSavedUpdated;

      return {
        success: true,
        updated: requiredUpdated,
        message:
          thumbnailError ??
          (!requiredUpdated && transcriptMissing
            ? "No-op: transcript unavailable"
            : undefined),
        ...(thumbnailError
          ? {
              recoverableError: {
                stage: "youtube-thumbnail-analysis",
                message: thumbnailError,
              },
            }
          : {}),
        ...(payload.waitForEnrichment
          ? {
              entity: {
                ...awaitedMetadata,
                ...mergedRequiredMetadata,
                status: ENRICHMENT_DONE_STATUS,
                id: row.id,
                type: rowContentType,
                external_id: row.external_id,
              } as YoutubeVideoLikeContentEntity,
            }
          : {}),
      };
    })();

    const backgroundPromise =
      (async (): Promise<EnrichYoutubeContentOutput> => {
        const {
          metadataData,
          mergedRequiredMetadata,
          thumbnailUpdated,
          metadataUpdated,
          channelSavedUpdated,
        } = await completionStatePromise;
        const transcriptMap = normalizeLocalizedTranscriptMap(
          getYoutubePrimaryTranscriptMap(awaitedMetadata),
          {
            defaultLanguage: "en",
          },
        );
        const summaryMap = normalizeLocalizedSummaryMap(
          getYoutubePrimarySummaryMap(existingMetadata),
          {
            defaultLanguage: "en",
          },
        );
        const selectedTranscript = selectPreferredLocalizedTranscriptValue(
          transcriptMap,
          "en",
        );
        const resolvedDescription =
          metadataData.description ?? awaitedMetadata.description;
        const resolvedTitle = metadataData.title ?? awaitedMetadata.title;
        let summaryUpdated = false;
        const fallbackSummary = buildYoutubeFallbackSummary({
          description: resolvedDescription,
          title: resolvedTitle,
        });

        if (!summaryMap.en && !selectedTranscript && fallbackSummary) {
          summaryMap.en = fallbackSummary;
          summaryUpdated = true;
        }

        if (selectedTranscript && !summaryMap[selectedTranscript.language]) {
          if (isYoutubeNoSpeechTranscript(selectedTranscript.value)) {
            if (fallbackSummary) {
              summaryMap[selectedTranscript.language] = fallbackSummary;
              summaryUpdated = true;
            }
          } else {
            try {
              const { summary } =
                await deps.youtubeTranscriptWorkflow.summarizeTranscript(
                  {
                    transcript: toRuntimeTranscript(selectedTranscript.value),
                    description: resolvedDescription,
                    entityId: row.id,
                    youtubeId,
                    userId: deps.userId,
                    onSummaryError: (error) =>
                      ports.recordSummaryAiConnectionUnavailable({
                        deps,
                        requestId: payload.processingRequestId,
                        contentEntityId: row.id,
                        error,
                      }),
                  },
                  deps,
                );
              if (summary?.trim().length) {
                summaryMap[selectedTranscript.language] = summary;
                summaryUpdated = true;
              }
            } catch (summaryError) {
              deps.services.logger.error(
                "YouTube post-processing could not generate summary",
                { error: summaryError },
              );
              reportYoutubeEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error: summaryError,
                stage: "generate-summary",
                entityId: row.id,
                youtubeId,
                userId: deps.userId,
              });
            }
          }
        }

        const summaryMedia =
          Object.keys(summaryMap).length > 0
            ? updatePrimaryYoutubeVideoEntry(
                mergedRequiredMetadata,
                (currentVideo) => ({
                  type: "video",
                  ...currentVideo,
                  summary: summaryMap,
                }),
              )
            : mergedRequiredMetadata.media;

        if (summaryUpdated) {
          await persistYoutubeMetadataUpdates({
            deps,
            entityId: row.id,
            youtubeId,
            contentType: rowContentType,
            baseMetadata: {
              ...mergedRequiredMetadata,
              ...(summaryMedia ? { media: summaryMedia } : {}),
            },
            pendingUpdates: summaryMedia ? { media: summaryMedia } : {},
            markDone: false,
          });
        }

        return {
          success: true,
          updated:
            transcriptUpdated ||
            summaryUpdated ||
            thumbnailUpdated ||
            metadataUpdated ||
            channelSavedUpdated,
          message:
            !transcriptUpdated &&
            !summaryUpdated &&
            !thumbnailUpdated &&
            !metadataUpdated &&
            !channelSavedUpdated
              ? "No-op: no YouTube post-processing changes"
              : undefined,
          ...(payload.waitForEnrichment
            ? {
                entity: {
                  ...awaitedMetadata,
                  ...mergedRequiredMetadata,
                  ...(summaryMedia ? { media: summaryMedia } : {}),
                  status: ENRICHMENT_DONE_STATUS,
                  id: row.id,
                  type: rowContentType,
                  external_id: row.external_id,
                } as YoutubeVideoLikeContentEntity,
              }
            : {}),
        };
      })();

    if (!payload.waitForEnrichment) {
      const [, result] = await Promise.all([
        requiredPromise,
        backgroundPromise,
      ]);
      return result;
    }

    return createDeferredEnrichContentResult({
      requiredResult: requiredPromise,
      backgroundResult: backgroundPromise,
    });
  } catch (error) {
    reportYoutubeEnrichmentIssue({
      backendSentry: deps.services.backendSentry,
      error,
      stage: "enrich-youtube-content",
      entityId,
      userId: deps.userId,
    });

    if (entityId) {
      await deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
        {
          entityId,
          failureCode: "youtube-enrich-failed",
          failureMessage: await getErrorMessage(error),
        },
      );
    }

    throw error;
  }
}

type EnrichYoutubeContentDeps = Omit<
  FunctionHandlerDeps,
  keyof FunctionRequestContext
> & { ports: EnrichYoutubeContentPorts };

export class EnrichYoutubeContentLogic extends Logic<
  EnrichYoutubeContentDeps,
  Record<string, never>
> {
  constructor(deps: EnrichYoutubeContentDeps) {
    super({ deps, initialState: {} });
  }

  execute(
    payload: EnrichYoutubeContentInput,
    request: FunctionRequestContext,
  ): ReturnType<typeof executeEnrichYoutubeContent> {
    const { ports, ...appDeps } = this.deps;
    return executeEnrichYoutubeContent({
      payload,
      deps: { ...appDeps, ...request },
      ports,
    });
  }
}
