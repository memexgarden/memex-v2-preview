import { Effect, Result } from "effect";
import type { BackendServicesModules } from "../../core/types";
import type {
  MediaTranscriptionOptions,
  MediaTranscriptionResponse,
  MediaTranscriptionDeps,
  MediaTranscriptionBilling,
} from "../types";
import type {
  TranscriptionProvider,
  TranscriptionQuality,
} from "@app/common/features/transcription/types";
import { getTranscriptionProviderForQuality } from "@app/common/features/core/utils/billing/transcription-billing";

const SPEAKER_ID_DIRECT_XAI_MAX_DURATION_SECONDS = 45 * 60;
const LONG_MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS = 30 * 60 * 1000;

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function logTranscriptionBackend(
  logger: BackendServicesModules["logger"],
  enabled: boolean,
  message: string,
  details: Record<string, unknown>,
): void {
  if (!enabled) {
    return;
  }

  logger.warn("[transcription-backend]", { ...details, message });
}

function shouldUseDirectXaiSpeechToText(params: {
  mediaDurationMs?: number | null;
}): boolean {
  const mediaDurationSeconds = getMediaDurationSeconds(params.mediaDurationMs);
  return (
    typeof mediaDurationSeconds === "number" &&
    mediaDurationSeconds > 0 &&
    mediaDurationSeconds < SPEAKER_ID_DIRECT_XAI_MAX_DURATION_SECONDS
  );
}

function getMediaTranscriptionRequestTimeoutMs(params: {
  speakerId?: boolean;
  mediaDurationMs?: number | null;
}): number | undefined {
  const mediaDurationSeconds = getMediaDurationSeconds(params.mediaDurationMs);
  if (
    typeof mediaDurationSeconds === "number" &&
    mediaDurationSeconds >= SPEAKER_ID_DIRECT_XAI_MAX_DURATION_SECONDS
  ) {
    return LONG_MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS;
  }

  if (params.speakerId === true && typeof mediaDurationSeconds !== "number") {
    return LONG_MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS;
  }

  return undefined;
}

function shouldRetryDirectXaiAfterMediaServiceError(url: string): boolean {
  return !/\.m3u8(?:$|\?)/i.test(url);
}

function getMediaDurationSeconds(
  mediaDurationMs: number | null | undefined,
): number | undefined {
  return typeof mediaDurationMs === "number" &&
    Number.isFinite(mediaDurationMs) &&
    mediaDurationMs > 0
    ? mediaDurationMs / 1000
    : undefined;
}

function getTranscriptionDurationSeconds(transcription: {
  segments?: Array<{ start?: number; end?: number }>;
}): number {
  const segmentEnds = (transcription.segments ?? [])
    .map((segment) =>
      typeof segment.end === "number" && Number.isFinite(segment.end)
        ? segment.end
        : null,
    )
    .filter((value): value is number => value != null);

  if (!segmentEnds.length) {
    return 0;
  }

  return Math.max(...segmentEnds);
}

/** The one step of a transcription that a stop ends at once. */
function providerCall<A>(
  run: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, unknown> {
  return Effect.interruptible(
    Effect.tryPromise({ try: run, catch: (error) => error }),
  );
}

/**
 * A stop ends the provider call. From the provider's answer on, the charge
 * is completed first, so a transcript that is paid for is never unbilled.
 */
export function transcribeMediaUrlWithBilling(params: {
  deps: MediaTranscriptionDeps;
  url: string;
  redactMediaUrlFromTrace?: boolean;
  billing?: MediaTranscriptionBilling | null;
  speakerId?: boolean;
  transcriptionQuality?: TranscriptionQuality;
  transcriptionProvider?: TranscriptionProvider;
  mediaMimeType?: string;
  mediaDurationMs?: number | null;
  transcriptionProgress?: {
    processingRequestId: string;
    mediaKey: string;
  };
}): Effect.Effect<MediaTranscriptionResponse, unknown> {
  return Effect.uninterruptible(transcribeAndCharge(params));
}

function transcribeAndCharge(
  params: Parameters<typeof transcribeMediaUrlWithBilling>[0],
): Effect.Effect<MediaTranscriptionResponse, unknown> {
  const { mediaTranscription, xaiSpeechToText } = params.deps.services;
  const callMediaService = (
    options: Omit<MediaTranscriptionOptions, "signal">,
  ) =>
    providerCall((signal) =>
      mediaTranscription.transcribeMediaUrl(params.url, { ...options, signal }),
    );
  const callXai = () =>
    providerCall((signal) =>
      xaiSpeechToText.transcribeMediaUrl(params.url, { signal }),
    );
  const { billing } = params;
  const { backendSentry, logger } = params.deps.services;
  const traceUrl = params.redactMediaUrlFromTrace ? undefined : params.url;
  const mediaDurationSeconds = getMediaDurationSeconds(params.mediaDurationMs);
  const log = (message: string, details: Record<string, unknown>) =>
    logTranscriptionBackend(
      logger,
      params.deps.mediaTranscriptionTimingLogs,
      message,
      {
        billingAction: billing?.action,
        mediaDurationMs: params.mediaDurationMs,
        mediaDurationSeconds,
        ...details,
      },
    );
  const captureProviderError = (context: string, error: unknown) =>
    backendSentry.captureException(error, {
      context,
      extras: {
        url: params.url,
        billingAction: billing?.action,
        userId: billing?.userId,
        mediaDurationMs: params.mediaDurationMs,
        mediaDurationSeconds,
      },
    });
  const traceError = (error: unknown) =>
    params.redactMediaUrlFromTrace ? undefined : getErrorMessage(error);
  /** Logs how long the call took and how it ended. */
  const timed = (
    messages: { started: string; completed: string; failed?: string },
    call: Effect.Effect<MediaTranscriptionResponse, unknown>,
    details: Record<string, unknown> = {},
  ) =>
    Effect.gen(function* () {
      log(messages.started, { ...details, url: traceUrl });
      const startedAt = Date.now();
      const transcription = yield* call.pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (messages.failed) {
              log(messages.failed, {
                elapsedMs: Date.now() - startedAt,
                error: traceError(error),
              });
            }
          }),
        ),
      );
      log(messages.completed, {
        ...details,
        elapsedMs: Date.now() - startedAt,
        segmentCount: transcription.segments?.length ?? 0,
      });
      return transcription;
    });
  const serviceOptions = {
    mediaMimeType: params.mediaMimeType,
    requestTimeoutMs: getMediaTranscriptionRequestTimeoutMs({
      speakerId: params.speakerId,
      mediaDurationMs: params.mediaDurationMs,
    }),
    ...(params.transcriptionProgress
      ? { progress: params.transcriptionProgress }
      : {}),
  };

  const transcribeSpeakers = Effect.gen(function* () {
    if (
      shouldUseDirectXaiSpeechToText({
        mediaDurationMs: params.mediaDurationMs,
      })
    ) {
      return yield* timed(
        {
          started: "starting direct xAI speaker-id transcription",
          completed: "completed direct xAI speaker-id transcription",
          failed:
            "direct xAI speaker-id transcription failed; falling back to media transcription service",
        },
        callXai(),
      ).pipe(
        Effect.catch((error) => {
          captureProviderError("xai-speech-to-text-fallback", error);
          return callMediaService({ ...serviceOptions, speakerId: true });
        }),
      );
    }

    const read = yield* Effect.result(
      timed(
        {
          started:
            "starting media transcription service speaker-id transcription",
          completed:
            "completed media transcription service speaker-id transcription",
          failed: "media transcription service speaker-id transcription failed",
        },
        callMediaService({ ...serviceOptions, speakerId: true }),
      ),
    );
    if (Result.isSuccess(read)) return read.success;
    const error = read.failure;
    captureProviderError("media-transcription-speaker-id-error", error);
    if (!shouldRetryDirectXaiAfterMediaServiceError(params.url)) {
      return yield* Effect.fail(error);
    }
    return yield* timed(
      {
        started:
          "retrying direct xAI speaker-id transcription after media service failure",
        completed:
          "completed direct xAI speaker-id retry after media service failure",
      },
      callXai(),
    ).pipe(
      Effect.mapError(
        (fallbackError) =>
          new Error(
            `Media transcription service speaker-id failed (${getErrorMessage(error)}); direct xAI speaker-id retry failed (${getErrorMessage(fallbackError)})`,
          ),
      ),
    );
  });

  return Effect.gen(function* () {
    const transcriptionProvider =
      params.transcriptionProvider ??
      (params.transcriptionQuality
        ? getTranscriptionProviderForQuality(params.transcriptionQuality, {
            speakerId: params.speakerId,
          })
        : undefined);
    if (billing?.userId && (!params.deps.storage || !params.deps.db)) {
      return yield* Effect.fail(
        new Error("Transcription billing dependencies are unavailable"),
      );
    }
    const charge = billing?.userId
      ? yield* params.deps.mediaEnrichmentWorkflow.prepareTranscriptionCharge({
          transcriptionQuality:
            params.transcriptionQuality ??
            (transcriptionProvider === "elevenlabs"
              ? "premium"
              : params.speakerId === true
                ? "standard"
                : "cheap"),
          speakerId: params.speakerId,
          userId: billing.userId,
          durationSeconds: mediaDurationSeconds,
          action: billing.action,
          details: { ...billing.details, transcriptionUrl: params.url },
        })
      : null;

    let transcription: MediaTranscriptionResponse;
    if (transcriptionProvider) {
      transcription = yield* timed(
        {
          started: "starting selected media transcription service",
          completed: "completed selected media transcription service",
        },
        callMediaService({
          ...serviceOptions,
          transcriptionProvider,
          ...(charge?.elevenLabsApiKey
            ? { elevenLabsApiKey: charge.elevenLabsApiKey }
            : {}),
          ...(params.speakerId === true ? { speakerId: true } : {}),
        }),
        { transcriptionProvider },
      );
    } else if (params.speakerId === true) {
      transcription = yield* transcribeSpeakers;
    } else {
      transcription = yield* timed(
        {
          started: "starting media transcription service transcription",
          completed: "completed media transcription service transcription",
        },
        callMediaService(serviceOptions),
      );
    }

    const hasTranscript =
      (transcription.segments?.length ?? 0) > 0 ||
      Boolean(transcription.text?.trim());
    if (charge && hasTranscript) {
      yield* charge
        .complete({
          transcribedDurationSeconds: Math.max(
            transcription.transcription_info?.duration ?? 0,
            getTranscriptionDurationSeconds(transcription),
          ),
        })
        .pipe(
          // The transcript is kept: failing here would throw away work the
          // provider has already been paid for.
          Effect.catch((error) =>
            Effect.sync(() => {
              backendSentry.captureException(error, {
                context: "transcription-charge",
                extras: {
                  billingAction: billing?.action,
                  userId: billing?.userId,
                },
              });
            }),
          ),
        );
    }
    return transcription;
  });
}
