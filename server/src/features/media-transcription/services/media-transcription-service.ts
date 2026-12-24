import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import type {
  MediaTranscriptionOptions,
  MediaTranscriptionResponse,
  MediaTranscriptionServiceInterface,
} from "../types";

interface MediaTranscriptionServiceConfig {
  logger: LoggerServiceInterface;
  serviceUrl: string;
  authToken: string;
  requestTimeoutMs?: number;
  maxAttempts?: number;
}

const MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS = 10 * 60 * 1000;
const MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS = 2;
const MEDIA_TRANSCRIPTION_RETRYABLE_STATUSES = new Set([
  408, 425, 429, 502, 503, 504, 522, 523, 524,
]);

const NO_AUDIO_STREAM_ERROR_SIGNATURES = [
  ["missing audio stream"],
  ["stream map '0:a:0' matches no streams"],
  ["failed to set value '0:a:0' for option 'map'"],
  ["matches no streams", "0:a:0"],
  ["ffmpeg audio extraction failed", "matches no streams"],
];

function isMissingAudioStreamError(responseText: string): boolean {
  const normalized = responseText.trim().toLowerCase();
  return NO_AUDIO_STREAM_ERROR_SIGNATURES.some((signature) =>
    signature.every((pattern) => normalized.includes(pattern)),
  );
}

function extractErrorDetails(responseText: string): {
  message: string;
  code?: string;
} {
  const trimmed = responseText.trim();
  if (!trimmed) {
    return {
      message: "Empty response body",
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      error?: unknown;
      code?: unknown;
    };
    const code =
      typeof parsed.code === "string" && parsed.code.trim().length > 0
        ? parsed.code.trim()
        : undefined;
    if (typeof parsed.error === "string" && parsed.error.trim().length > 0) {
      return {
        message: parsed.error.trim(),
        code,
      };
    }
    if (Array.isArray(parsed.error)) {
      const parts = parsed.error.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      );
      if (parts.length > 0) {
        return {
          message: parts.join(" "),
          code,
        };
      }
    }
  } catch {
    // Fall back to the raw response body when it is not JSON.
  }

  return {
    message: trimmed,
  };
}

type FailedRequest = { error: unknown; isRetryable: boolean; status?: number };

function isRetryableFetchFailure(error: unknown): boolean {
  if (
    error instanceof Error &&
    (error.name === "AbortError" ||
      error.message.includes("timed out") ||
      error.message.includes("network connection lost"))
  ) {
    return true;
  }

  return error instanceof TypeError;
}

function toFailedRequest(error: unknown): FailedRequest {
  return { error, isRetryable: isRetryableFetchFailure(error) };
}

function encodeBytesBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }

  return btoa(binary);
}

function buildRequestBody(
  url: string,
  options: MediaTranscriptionOptions | undefined,
): string {
  return JSON.stringify({
    ...(options?.mediaBytesPayload
      ? {
          mediaBase64: options.mediaBytesPayload.mediaBase64,
          mimeType: options.mediaBytesPayload.mimeType,
          fileName: options.mediaBytesPayload.fileName,
        }
      : { url }),
    ...(options?.testMode
      ? {
          testMode: options.testMode,
        }
      : {}),
    ...(options?.speakerId === true ? { speakerId: true } : {}),
    ...(options?.transcriptionProvider
      ? {
          transcriptionProvider: options.transcriptionProvider,
        }
      : {}),
    ...(options?.elevenLabsApiKey?.trim()
      ? {
          elevenLabsApiKey: options.elevenLabsApiKey.trim(),
        }
      : {}),
    ...(options?.mediaMimeType?.trim()
      ? { mediaMimeType: options.mediaMimeType.trim() }
      : {}),
    ...(options?.language?.trim() ? { language: options.language.trim() } : {}),
    ...(typeof options?.chunkDurationSeconds === "number"
      ? {
          chunkDurationSeconds: options.chunkDurationSeconds,
        }
      : {}),
    ...(typeof options?.chunkConcurrency === "number"
      ? { chunkConcurrency: options.chunkConcurrency }
      : {}),
    ...(typeof options?.sampleSeconds === "number"
      ? { sampleSeconds: options.sampleSeconds }
      : {}),
    ...(typeof options?.minSpeakerSeconds === "number"
      ? { minSpeakerSeconds: options.minSpeakerSeconds }
      : {}),
    ...(typeof options?.minSpeakerRatio === "number"
      ? { minSpeakerRatio: options.minSpeakerRatio }
      : {}),
    ...(typeof options?.reconciliationThreshold === "number"
      ? {
          reconciliationThreshold: options.reconciliationThreshold,
        }
      : {}),
    ...(options?.progress ? { progress: options.progress } : {}),
  });
}

function createResponseError(response: Response, responseText: string): Error {
  const header = (name: string) => response.headers.get(name)?.trim();
  const diagnostics = [
    ["requestId", header("x-request-id")],
    ["upstreamRequestId", header("x-upstream-request-id")],
    ["upstreamRegion", header("x-upstream-region")],
    ["upstreamCfRay", header("x-upstream-cf-ray")],
  ].flatMap(([name, value]) => (value ? [`${name}=${value}`] : []));
  return new Error(
    (responseText.trim() ||
      `Upstream transcription failed with status ${response.status}`) +
      (diagnostics.length ? ` [${diagnostics.join(", ")}]` : ""),
  );
}

export class MediaTranscriptionService implements MediaTranscriptionServiceInterface {
  constructor(private readonly deps: MediaTranscriptionServiceConfig) {}

  transcribeMediaUrl(
    url: string,
    options?: MediaTranscriptionOptions,
  ): Effect.Effect<MediaTranscriptionResponse, unknown> {
    return Effect.suspend(() => {
      if (!this.deps.serviceUrl) {
        return Effect.fail(
          new Error("Missing MEDIA_TRANSCRIPTION_SERVICE_URL"),
        );
      }
      if (!this.deps.authToken) {
        return Effect.fail(
          new Error("Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN"),
        );
      }
      return this.request({ url, options, attemptNumber: 1 });
    });
  }

  private request(params: {
    url: string;
    options: MediaTranscriptionOptions | undefined;
    attemptNumber: number;
  }): Effect.Effect<MediaTranscriptionResponse, unknown> {
    const { url, options, attemptNumber } = params;
    const maxAttempts =
      this.deps.maxAttempts ?? MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS;
    return this.post(url, options).pipe(
      Effect.catch(({ error, isRetryable, status }) => {
        if (!isRetryable || attemptNumber >= maxAttempts) {
          return Effect.fail(error);
        }
        this.deps.logger.warn(
          "[media-transcription] retrying upstream transcription request",
          {
            attempt: attemptNumber,
            maxAttempts,
            url,
            // The error of an answer holds its complete body.
            ...(status === undefined ? { error } : { status }),
          },
        );
        return this.request({
          ...params,
          attemptNumber: attemptNumber + 1,
        }).pipe(Effect.delay(300 * attemptNumber));
      }),
    );
  }

  private post(
    url: string,
    options: MediaTranscriptionOptions | undefined,
  ): Effect.Effect<MediaTranscriptionResponse, FailedRequest> {
    return Effect.gen({ self: this }, function* () {
      const { response, responseText } = yield* this.fetchText(
        url,
        options,
      ).pipe(Effect.mapError(toFailedRequest));
      if (response.ok) {
        return yield* attemptSync(
          () => JSON.parse(responseText) as MediaTranscriptionResponse,
        ).pipe(Effect.mapError(toFailedRequest));
      }

      const { status } = response;
      const { message, code } = extractErrorDetails(responseText);
      if (
        code === "MISSING_AUDIO_STREAM" ||
        isMissingAudioStreamError(message)
      ) {
        return {
          provider_error: {
            message,
            code: code ?? "MISSING_AUDIO_STREAM",
            status,
          },
        };
      }
      const failed = toFailedRequest(
        createResponseError(response, responseText),
      );
      return yield* Effect.fail({
        ...failed,
        isRetryable:
          failed.isRetryable ||
          MEDIA_TRANSCRIPTION_RETRYABLE_STATUSES.has(status),
        status,
      });
    });
  }

  /** The time limit covers the body too, because the headers arrive first. */
  private fetchText(
    url: string,
    options: MediaTranscriptionOptions | undefined,
  ) {
    const requestTimeoutMs =
      options?.requestTimeoutMs ??
      this.deps.requestTimeoutMs ??
      MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS;
    return Effect.suspend(() => {
      const timeout = AbortSignal.timeout(requestTimeoutMs);
      return attempt(async (signal) => {
        const response = await fetch(this.deps.serviceUrl, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.deps.authToken}`,
          },
          signal: AbortSignal.any([signal, timeout]),
          body: buildRequestBody(url, options),
        });
        return { response, responseText: await response.text() };
      }).pipe(
        Effect.mapError((error) =>
          timeout.aborted
            ? new Error(
                `Media transcription request timed out after ${requestTimeoutMs}ms for ${url}`,
              )
            : error,
        ),
      );
    });
  }

  transcribeMediaBytes(
    media: {
      bytes: Uint8Array;
      mimeType: string;
      fileName?: string;
    },
    options?: MediaTranscriptionOptions,
  ): Effect.Effect<MediaTranscriptionResponse, unknown> {
    return Effect.suspend(() =>
      this.transcribeMediaUrl("__memex_media_bytes__", {
        ...options,
        mediaBytesPayload: {
          mediaBase64: encodeBytesBase64(media.bytes),
          mimeType: media.mimeType,
          fileName: media.fileName,
        },
      }),
    );
  }
}
