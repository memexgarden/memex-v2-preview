import { Effect, Result } from "effect";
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
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import {
  getYoutubePrimarySummaryMap,
  getYoutubePrimaryTranscriptMap,
  updatePrimaryYoutubeVideoEntry,
} from "@app/common/features/core/utils/social-media/youtube-media";
import {
  normalizeLocalizedSummaryMap,
  normalizeLocalizedTranscriptMap,
  selectPreferredLocalizedTranscriptValue,
} from "@app/common/features/core/utils/content/localized-metadata";
import {
  buildYoutubeFallbackSummary,
  hasYoutubeSummaryKey,
  hasYoutubeTranscriptKey,
  isYoutubeNoSpeechTranscript,
} from "../utils/get-transcript-data";
import { getErrorMessage } from "../../core/utils/error-message";
import { ensureYoutubeChannelSaved } from "../utils/ensure-youtube-channel-saved";
import { reportYoutubeEnrichmentIssue } from "../utils/enrichment-error-reporting";
import { attempt, databaseStep } from "../../core/utils/attempt";
import {
  runEnrichment,
  type EnrichContentResult,
  type EnrichmentPlan,
  type RecoverableEnrichContentOutput,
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

type EnrichYoutubeContentDeps = Omit<
  FunctionHandlerDeps,
  keyof FunctionRequestContext
> & { ports: EnrichYoutubeContentPorts };

/** One run for one stored video. */
type YoutubeVideoRun = {
  deps: FunctionHandlerDeps;
  payload: EnrichYoutubeContentInput;
  entityId: string;
  youtubeId: string;
  contentType: YoutubeVideoContentType;
  isDone: boolean;
  existingMetadata: Partial<YoutubeContentEntity>;
};

type CompletedYoutubeVideo = {
  metadata: Partial<YoutubeContentEntity>;
  thumbnailError?: string;
  updated: boolean;
};

export class EnrichYoutubeContentLogic extends Logic<
  EnrichYoutubeContentDeps,
  Record<string, never>
> {
  constructor(deps: EnrichYoutubeContentDeps) {
    super({ deps, initialState: {} });
  }

  /** The enrichment workflow gives a Promise to its callers. */
  execute(
    payload: EnrichYoutubeContentInput,
    request: FunctionRequestContext,
    options?: { signal?: AbortSignal },
  ): Promise<EnrichContentResult> {
    const deps: FunctionHandlerDeps = { ...this.deps, ...request };
    const entityId = payload.entity_id?.trim();
    return runEnrichment(
      this.prepare({ payload, deps, entityId }).pipe(
        Effect.tapError((error) => this.recordFailure(deps, entityId, error)),
        Effect.map((plan) => {
          // The caller that waits reports a failed part itself.
          if (!("required" in plan) || payload.waitForEnrichment) return plan;
          const recorded = <A>(part: Effect.Effect<A, unknown>) =>
            part.pipe(
              Effect.tapError((error) =>
                this.recordFailure(deps, entityId, error),
              ),
            );
          return {
            required: recorded(plan.required),
            background: (output: EnrichContentOutput) =>
              recorded(plan.background(output)),
          };
        }),
      ),
      { waitForEnrichment: payload.waitForEnrichment, ...options },
    );
  }

  private recordFailure(
    deps: FunctionHandlerDeps,
    entityId: string | undefined,
    error: unknown,
  ): Effect.Effect<void> {
    return Effect.gen(function* () {
      reportYoutubeEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error,
        stage: "enrich-youtube-content",
        entityId,
        userId: deps.userId,
      });
      if (!entityId) return;
      yield* attempt(async () =>
        deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
          {
            entityId,
            failureCode: "youtube-enrich-failed",
            failureMessage: await getErrorMessage(error),
          },
        ),
      ).pipe(
        // The caller must get the first failure, not this one.
        Effect.catch((inboxError) =>
          Effect.sync(() => {
            deps.services.logger.error(
              "Failed to record a YouTube enrichment failure",
              { error: inboxError },
            );
          }),
        ),
      );
    });
  }

  private prepare({
    payload,
    deps,
    entityId,
  }: {
    payload: EnrichYoutubeContentInput;
    deps: FunctionHandlerDeps;
    entityId: string | undefined;
  }): Effect.Effect<EnrichContentOutput | EnrichmentPlan, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!entityId) {
        return {
          success: true,
          updated: false,
          message: "No-op: missing entity_id",
        };
      }

      const row = yield* attempt(async () =>
        deps.storage.youtube.getContentEntity(entityId),
      );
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

      // The stored transcript is needed to decide what is missing and to
      // write the summary.
      const existingMetadata = yield* attempt(async () =>
        deps.youtubeTranscriptWorkflow.hydrateStoredTranscript(
          toYoutubeMetadata(row.metadata),
          deps,
        ),
      );
      const run: YoutubeVideoRun = {
        deps,
        payload,
        entityId: row.id,
        youtubeId: row.external_id,
        contentType: row.type === "youtubeShorts" ? "youtubeShorts" : "youtube",
        isDone: row.lifecycle_status === ENRICHMENT_DONE_STATUS,
        existingMetadata,
      };
      if (
        hasYoutubeTranscriptKey(existingMetadata) &&
        hasYoutubeSummaryKey(existingMetadata) &&
        !hasMissingYoutubeThumbnailDescription(existingMetadata)
      ) {
        return yield* this.finishCompleteVideo(run);
      }

      const { metadata, updated: transcriptUpdated } =
        yield* this.addCaptions(run);
      let completed: CompletedYoutubeVideo | undefined;
      const required = this.completeVideo(run, metadata).pipe(
        Effect.map((video): RecoverableEnrichContentOutput => {
          const { thumbnailError } = video;
          completed = {
            ...video,
            updated: transcriptUpdated || video.updated,
          };
          return {
            success: true,
            updated: completed.updated,
            message:
              thumbnailError ??
              (!completed.updated && !hasYoutubeTranscriptKey(existingMetadata)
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
            ...this.buildEntity(run, video.metadata, ENRICHMENT_DONE_STATUS),
          };
        }),
      );

      return {
        required,
        background: (output) =>
          completed
            ? this.addSummary(run, completed, metadata)
            : Effect.succeed(output),
      };
    });
  }

  private buildEntity(
    { contentType, entityId, payload, youtubeId }: YoutubeVideoRun,
    metadata: Partial<YoutubeContentEntity>,
    status?: string,
  ): Pick<EnrichContentOutput, "entity"> {
    if (!payload.waitForEnrichment) return {};
    return {
      entity: {
        ...metadata,
        ...(status ? { status } : {}),
        id: entityId,
        type: contentType,
        external_id: youtubeId,
      } as YoutubeVideoLikeContentEntity,
    };
  }

  private markDone(run: YoutubeVideoRun): Effect.Effect<void, unknown> {
    return Effect.uninterruptible(
      attempt(() =>
        updateYoutubeEntityMetadata({
          deps: run.deps,
          entityId: run.entityId,
          youtubeId: run.youtubeId,
          contentType: run.contentType,
          baseMetadata: run.existingMetadata,
          updates: {},
        }),
      ),
    );
  }

  private clearFailure({
    deps,
    entityId,
  }: YoutubeVideoRun): Effect.Effect<void, unknown> {
    return Effect.uninterruptible(
      attempt(async () => {
        await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
          { entityId },
        );
      }),
    );
  }

  private finishCompleteVideo(
    run: YoutubeVideoRun,
  ): Effect.Effect<EnrichContentOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const updated = yield* ensureYoutubeChannelSaved({
        deps: run.deps,
        metadata: run.existingMetadata,
      });
      if (!run.isDone) yield* this.markDone(run);
      yield* this.clearFailure(run);
      return {
        success: true,
        updated,
        message: "No-op: youtube already enriched",
        ...this.buildEntity(run, run.existingMetadata),
      };
    });
  }

  private addCaptions({
    deps,
    entityId,
    existingMetadata,
    youtubeId,
  }: YoutubeVideoRun): Effect.Effect<
    { metadata: Partial<YoutubeContentEntity>; updated: boolean },
    unknown
  > {
    if (hasYoutubeTranscriptKey(existingMetadata)) {
      return Effect.succeed({ metadata: existingMetadata, updated: false });
    }
    return attempt(async () =>
      deps.youtubeTranscriptWorkflow.getCaptions(
        {
          youtubeId,
          language: "en",
          currentEntity: { ...existingMetadata, id: entityId },
        },
        deps,
      ),
    ).pipe(
      Effect.map((captions) => ({
        metadata: hasYoutubeTranscriptKey(captions)
          ? { ...existingMetadata, media: captions.media }
          : existingMetadata,
        updated: hasAnyTranscriptSegments(
          getYoutubePrimaryTranscriptMap(captions),
        ),
      })),
    );
  }

  private reportStep(
    { deps, entityId, youtubeId }: YoutubeVideoRun,
    step: { error: unknown; stage: string; log: (error: unknown) => void },
  ): Effect.Effect<void> {
    return Effect.sync(() => {
      const { error, stage } = step;
      step.log(error);
      reportYoutubeEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error,
        stage,
        entityId,
        youtubeId,
        userId: deps.userId,
      });
    });
  }

  /** Reads the metadata and the thumbnail text, and stores them. */
  private completeVideo(
    run: YoutubeVideoRun,
    awaitedMetadata: Partial<YoutubeContentEntity>,
  ): Effect.Effect<CompletedYoutubeVideo, unknown> {
    const { deps, entityId, youtubeId } = run;
    return Effect.gen({ self: this }, function* () {
      const initialVideoInfo = yield* attempt(async () =>
        deps.services.youtubeTranscripts.fetchVideoInfo(youtubeId),
      ).pipe(
        Effect.catch((error) =>
          this.reportStep(run, {
            error,
            stage: "fetch-video-info",
            log: (cause) =>
              deps.services.logger.error(
                "Failed to fetch YouTube video metadata before channel save",
                { error: cause },
              ),
          }).pipe(Effect.as(undefined)),
        ),
      );
      const metadataData = yield* attempt(async () =>
        deps.youtubeTranscriptWorkflow.getMetadata(
          deps,
          youtubeId,
          { ...awaitedMetadata, id: entityId },
          {
            ...(initialVideoInfo !== undefined ? { initialVideoInfo } : {}),
            persistAssets: true,
          },
        ),
      ).pipe(
        Effect.catch((error) =>
          this.reportStep(run, {
            error,
            stage: "hydrate-transcript-metadata",
            log: (cause) =>
              deps.services.logger.error(
                "YouTube post-processing could not hydrate metadata/transcript",
                { error: cause },
              ),
          }).pipe(Effect.as<Partial<YoutubeContentEntity>>({})),
        ),
      );
      const thumbnail = yield* analyzeYoutubeThumbnail({
        deps,
        entityId,
        youtubeId,
        metadata: { ...awaitedMetadata, ...metadataData },
      });
      const channel = yield* Effect.result(
        ensureYoutubeChannelSaved({
          deps,
          metadata: { ...awaitedMetadata, ...metadataData },
          videoInfo: initialVideoInfo ?? null,
        }),
      );
      const metadata = mergeYoutubeCompletionMetadata({
        baseMetadata: awaitedMetadata,
        overlayMetadata: {
          ...metadataData,
          ...(thumbnail.updated ? { media: thumbnail.media } : {}),
        },
      });

      // A failed channel does not lose the captions and the thumbnail text.
      let metadataUpdated = yield* databaseStep(async () =>
        persistYoutubeMetadataUpdates({
          deps,
          entityId,
          youtubeId,
          contentType: run.contentType,
          baseMetadata: metadata,
          pendingUpdates: metadata,
          markDone: Result.isSuccess(channel),
        }),
      );
      if (Result.isFailure(channel)) return yield* Effect.fail(channel.failure);
      if (!metadataUpdated && !run.isDone) {
        yield* this.markDone(run);
        metadataUpdated = true;
      }
      yield* this.clearFailure(run);

      const channelSavedUpdated = yield* ensureYoutubeChannelSaved({
        deps,
        metadata,
      });
      return {
        metadata,
        thumbnailError: thumbnail.error,
        updated: thumbnail.updated || metadataUpdated || channelSavedUpdated,
      };
    });
  }

  private summarize(
    run: YoutubeVideoRun,
    transcript: StorageTranscriptSegment[],
    description: string | undefined,
  ): Effect.Effect<string | undefined> {
    const { deps, entityId, payload, youtubeId } = run;
    return attempt(async (signal) =>
      deps.youtubeTranscriptWorkflow.summarizeTranscript(
        {
          signal,
          transcript: toRuntimeTranscript(transcript),
          description,
          entityId,
          youtubeId,
          userId: deps.userId,
          onSummaryError: (error) =>
            this.deps.ports.recordSummaryAiConnectionUnavailable({
              deps,
              requestId: payload.processingRequestId,
              contentEntityId: entityId,
              error,
            }),
        },
        deps,
      ),
    ).pipe(
      Effect.map(({ summary }) =>
        summary?.trim().length ? summary : undefined,
      ),
      Effect.catch((error) =>
        this.reportStep(run, {
          error,
          stage: "generate-summary",
          log: (cause) =>
            deps.services.logger.error(
              "YouTube post-processing could not generate summary",
              { error: cause },
            ),
        }).pipe(Effect.as(undefined)),
      ),
    );
  }

  private addSummary(
    run: YoutubeVideoRun,
    video: CompletedYoutubeVideo,
    awaitedMetadata: Partial<YoutubeContentEntity>,
  ): Effect.Effect<EnrichContentOutput, unknown> {
    const { metadata } = video;
    return Effect.gen({ self: this }, function* () {
      const selectedTranscript = selectPreferredLocalizedTranscriptValue(
        normalizeLocalizedTranscriptMap(
          getYoutubePrimaryTranscriptMap(awaitedMetadata),
          { defaultLanguage: "en" },
        ),
        "en",
      );
      const summaries = normalizeLocalizedSummaryMap(
        getYoutubePrimarySummaryMap(run.existingMetadata),
        { defaultLanguage: "en" },
      );
      const language = selectedTranscript?.language ?? "en";
      const description = metadata.description ?? awaitedMetadata.description;
      const summary = summaries[language]
        ? undefined
        : selectedTranscript &&
            !isYoutubeNoSpeechTranscript(selectedTranscript.value)
          ? yield* this.summarize(run, selectedTranscript.value, description)
          : buildYoutubeFallbackSummary({
              description,
              title: metadata.title ?? awaitedMetadata.title,
            });
      if (summary) summaries[language] = summary;

      const media =
        Object.keys(summaries).length > 0
          ? updatePrimaryYoutubeVideoEntry(metadata, (currentVideo) => ({
              type: "video",
              ...currentVideo,
              summary: summaries,
            }))
          : metadata.media;
      const nextMetadata = { ...metadata, ...(media ? { media } : {}) };
      if (summary) {
        yield* databaseStep(async () =>
          persistYoutubeMetadataUpdates({
            deps: run.deps,
            entityId: run.entityId,
            youtubeId: run.youtubeId,
            contentType: run.contentType,
            baseMetadata: nextMetadata,
            pendingUpdates: media ? { media } : {},
            markDone: false,
          }),
        );
      }

      const updated = video.updated || Boolean(summary);
      return {
        success: true,
        updated,
        message: updated
          ? undefined
          : "No-op: no YouTube post-processing changes",
        ...this.buildEntity(run, nextMetadata, ENRICHMENT_DONE_STATUS),
      };
    });
  }
}
