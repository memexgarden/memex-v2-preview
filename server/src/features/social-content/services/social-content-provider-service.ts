import { Effect, Exit } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { MemexSocialOperation } from "@app/common/features/self-hosting/types";
import { attemptSync } from "~/features/core/utils/attempt";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type {
  YoutubeChannelVideo,
  YoutubeChannelVideoPage,
} from "~/features/youtube/types";
import {
  SocialContentProviderError,
  type SocialContentProviderConfig,
} from "../utils/provider-config";
import {
  asRecord,
  nextProviderCursor,
  normalizeJsonPayload,
  youtubeUrl,
} from "../utils/payload-helpers";
import { operationInput, memexProviderRequest } from "../utils/requests";
import {
  toRumbleVideoData,
  toRumbleChannelData,
} from "../utils/rumble-payload";
import {
  youtubeChannelInput,
  normalizeYoutubeChannel,
  normalizeYoutubeChannelSearch,
  normalizeYoutubeChannelVideos,
} from "../utils/youtube-channel-payload";
import {
  normalizeYoutubeAudio,
  normalizeYoutubeVideo,
  normalizeTranscript,
} from "../utils/youtube-transcript-payload";

import type {
  ProviderResponseTape,
  SocialContentPlatformServiceInterface,
  SocialContentProviderAcquireOptions,
} from "../types";

function mapHttpError(
  response: Response,
  operation: MemexSocialOperation,
): SocialContentProviderError {
  const retryAfter = Number(response.headers.get("retry-after") ?? "");
  const retryAfterSeconds =
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined;
  const code: SocialContentProviderError["code"] =
    response.status === 401 || response.status === 403
      ? "authentication_failed"
      : response.status === 404
        ? "not_found"
        : response.status === 429
          ? "rate_limited"
          : "provider_unavailable";
  return new SocialContentProviderError({
    code,
    message: `Social-content provider failed ${operation} (${response.status})`,
    retryAfterSeconds,
  });
}

function unwrapProviderPayload(payload: unknown): unknown {
  const envelope = asRecord(payload);
  if (!envelope) {
    throw new SocialContentProviderError({
      code: "invalid_response",
      message: "Social-content provider returned a non-object response",
    });
  }
  if (envelope.success === false) {
    throw new SocialContentProviderError({
      code: "provider_unavailable",
      message: "Social-content provider rejected the request",
    });
  }
  if (envelope.data != null) {
    const data = asRecord(envelope.data);
    return data && envelope.paging != null
      ? { ...data, paging: envelope.paging }
      : envelope.data;
  }
  return envelope.result ?? envelope;
}

export class SocialContentProviderService implements SocialContentPlatformServiceInterface {
  constructor(
    private readonly deps: {
      config: SocialContentProviderConfig;
      responseTape: Pick<
        ProviderResponseTape,
        "acquireThroughTape" | "recordingSignal"
      >;
    },
  ) {}

  fetchVideo: SocialContentPlatformServiceInterface["fetchVideo"] = (
    videoUrl,
  ) =>
    this.acquireEffect("rumble-video", { url: videoUrl }).pipe(
      Effect.flatMap((payload) =>
        attemptSync(() => toRumbleVideoData(payload)),
      ),
    );

  fetchChannel: SocialContentPlatformServiceInterface["fetchChannel"] = (
    channelUrl,
  ) =>
    this.acquireEffect("rumble-channel", { url: channelUrl }).pipe(
      Effect.flatMap((payload) =>
        attemptSync(() => toRumbleChannelData(payload)),
      ),
    );

  private acquireChannelVideoPage = async (
    channelIdentifier: string,
    pageToken?: string,
  ): Promise<YoutubeChannelVideoPage> => {
    const payload = await this.acquire("youtube-channel-videos", {
      ...youtubeChannelInput(channelIdentifier),
      sort: "newest",
      ...(pageToken ? { continuationToken: pageToken } : {}),
    });
    return {
      videos: normalizeYoutubeChannelVideos(payload),
      nextPageToken: nextProviderCursor(payload),
    };
  };

  searchChannels: SocialContentPlatformServiceInterface["searchChannels"] =
    async (query) =>
      normalizeYoutubeChannelSearch(
        await this.acquire("youtube-channel-search", { query }),
      );

  fetchChannelInfo: SocialContentPlatformServiceInterface["fetchChannelInfo"] =
    async (channelIdentifier) =>
      normalizeYoutubeChannel(
        await this.acquire(
          "youtube-channel",
          youtubeChannelInput(channelIdentifier),
        ),
      );

  fetchChannelVideoPage: SocialContentPlatformServiceInterface["fetchChannelVideoPage"] =
    async (channelIdentifier, options = {}) =>
      this.acquireChannelVideoPage(channelIdentifier, options.pageToken);

  fetchChannelVideos: SocialContentPlatformServiceInterface["fetchChannelVideos"] =
    async (channelIdentifier, options = {}) => {
      const videos: YoutubeChannelVideo[] = [];
      const seenVideoIds = new Set<string>();
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      let page = 0;
      do {
        const result = await this.acquireChannelVideoPage(
          channelIdentifier,
          cursor,
        );
        let crossedPublishedAfter = false;
        for (const video of result.videos) {
          if (seenVideoIds.has(video.videoId)) continue;
          seenVideoIds.add(video.videoId);
          if (
            options.publishedAfter &&
            video.publishedAt &&
            Date.parse(video.publishedAt) < Date.parse(options.publishedAfter)
          ) {
            crossedPublishedAfter = true;
            continue;
          }
          videos.push(video);
          if (options.limit && videos.length >= options.limit) {
            return videos.slice(0, options.limit);
          }
        }
        cursor = result.nextPageToken;
        page += 1;
        if (
          crossedPublishedAfter ||
          !cursor ||
          seenCursors.has(cursor) ||
          page >= 100
        ) {
          break;
        }
        seenCursors.add(cursor);
      } while (cursor);
      return videos;
    };

  fetchVideoInfo: SocialContentPlatformServiceInterface["fetchVideoInfo"] =
    async (videoId) =>
      normalizeYoutubeVideo(
        await this.acquire("youtube-video", {
          url: youtubeUrl(videoId),
        }),
        videoId,
      );

  fetchTranscript: SocialContentPlatformServiceInterface["fetchTranscript"] =
    async (videoId, language) =>
      normalizeTranscript(
        await this.acquire("youtube-transcript", {
          url: youtubeUrl(videoId),
          language,
        }),
      );

  fetchAudio: SocialContentPlatformServiceInterface["fetchAudio"] = async (
    videoId,
  ) =>
    normalizeYoutubeAudio(
      await this.acquire("youtube-audio", {
        url: youtubeUrl(videoId),
      }),
    );

  fetchJSON: SocialContentPlatformServiceInterface["fetchJSON"] = async <T>(
    urlToScrape: string,
  ) =>
    normalizeJsonPayload<T>(
      await this.acquire("web-json", { url: urlToScrape }),
    );

  acquireEffect(
    operation: MemexSocialOperation,
    input: Record<string, string>,
    options?: SocialContentProviderAcquireOptions,
  ): Effect.Effect<unknown, unknown> {
    return this.deps.responseTape.acquireThroughTape(operation, input, () =>
      this.acquireLiveEffect(operation, input, options),
    );
  }

  acquire(
    operation: MemexSocialOperation,
    input: Record<string, string>,
    options?: SocialContentProviderAcquireOptions,
  ): Promise<unknown> {
    return runBoundaryEffect(this.acquireEffect(operation, input, options), {
      signal: this.deps.responseTape.recordingSignal(),
    });
  }

  private acquireLiveEffect(
    operation: MemexSocialOperation,
    input: Record<string, string>,
    options?: SocialContentProviderAcquireOptions,
  ): Effect.Effect<unknown, SocialContentProviderError> {
    return Effect.gen({ self: this }, function* () {
      if (this.deps.config.source === "memex-garden") {
        return yield* Effect.fail(
          new SocialContentProviderError({
            code: "not_configured",
            message:
              "This server gets social content from memex.garden only while it saves or fetches a URL. Connect a memex.garden account in the server settings, or set a social provider of its own.",
          }),
        );
      }
      if (this.deps.config.mode === "disabled" || !this.deps.config.apiKey) {
        return yield* Effect.fail(
          new SocialContentProviderError({
            code: "not_configured",
            message: "Social-content acquisition is not configured",
          }),
        );
      }
      if (!this.deps.config.operations.includes(operation)) {
        return yield* Effect.fail(
          new SocialContentProviderError({
            code: "unsupported_operation",
            message: `The configured provider does not support ${operation}`,
          }),
        );
      }

      // Let the boundary apply an already-aborted owner signal before fetch.
      yield* Effect.yieldNow;
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => new AbortController()),
        (controller) =>
          Effect.gen({ self: this }, function* () {
            const response =
              this.deps.config.mode === "socialcrawl"
                ? yield* this.fetchSocialCrawl(
                    operation,
                    input,
                    controller.signal,
                  )
                : yield* this.fetchMemex(
                    operation,
                    input,
                    controller.signal,
                    options,
                  );
            if (!response.ok) {
              return yield* Effect.fail(mapHttpError(response, operation));
            }
            const body = yield* Effect.tryPromise({
              try: () => response.text(),
              catch: (error) => error,
            });
            return yield* Effect.try({
              try: () => unwrapProviderPayload(JSON.parse(body)),
              catch: (error) => {
                if (error instanceof SocialContentProviderError) return error;
                // JSON.parse can quote private response text in the cause.
                if (error instanceof SyntaxError)
                  error.message = "Invalid JSON";
                return new SocialContentProviderError({
                  code: "invalid_response",
                  message: `Social-content provider returned invalid JSON for ${operation}`,
                  cause: error,
                });
              },
            });
          }).pipe(
            Effect.mapError((error) => {
              if (error instanceof SocialContentProviderError) return error;
              return new SocialContentProviderError({
                code: "provider_unavailable",
                message: `Social-content provider request failed for ${operation}`,
                cause: error,
              });
            }),
          ),
        (controller, exit) =>
          Effect.sync(() => {
            // The fetch Effect finishes at headers. Its body can still be open.
            if (Exit.isFailure(exit)) controller.abort();
          }),
      ).pipe(
        Effect.timeout(this.deps.config.requestTimeoutMs),
        Effect.mapError((error) =>
          error instanceof SocialContentProviderError
            ? error
            : new SocialContentProviderError({
                code: "provider_unavailable",
                message: `Social-content provider timed out after ${this.deps.config.requestTimeoutMs}ms`,
                cause: error,
              }),
        ),
      );
    });
  }

  private fetchSocialCrawl(
    operation: MemexSocialOperation,
    input: Record<string, string>,
    signal: AbortSignal,
  ): Effect.Effect<Response, unknown> {
    return Effect.gen({ self: this }, function* () {
      const url = yield* Effect.try({
        try: () => {
          const route = operationInput(operation, input);
          const nextUrl = new URL(route.path, `${this.deps.config.baseUrl}/`);
          for (const [key, value] of Object.entries(route.query)) {
            if (value) {
              nextUrl.searchParams.set(key, value);
            }
          }
          return nextUrl;
        },
        catch: (error) => error,
      });
      return yield* Effect.tryPromise({
        try: (effectSignal) =>
          fetch(url, {
            headers: { "x-api-key": this.deps.config.apiKey },
            signal: combineSignals(signal, effectSignal),
          }),
        catch: (error) => error,
      });
    });
  }

  private fetchMemex(
    operation: MemexSocialOperation,
    input: Record<string, string>,
    signal: AbortSignal,
    options?: SocialContentProviderAcquireOptions,
  ): Effect.Effect<Response, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!this.deps.config.baseUrl) {
        return yield* Effect.fail(
          new SocialContentProviderError({
            code: "not_configured",
            message: "Memex social API URL is missing",
          }),
        );
      }
      const prepared = yield* Effect.try({
        try: () => {
          const request = memexProviderRequest(operation, input);
          const requestBaseUrl = this.deps.config.rapidApiHost
            ? `https://${this.deps.config.rapidApiHost}`
            : this.deps.config.baseUrl;
          const url = new URL(request.path, `${requestBaseUrl}/`);
          for (const [key, value] of Object.entries(request.query ?? {})) {
            if (value) {
              url.searchParams.set(key, value);
            }
          }
          const headers: Record<string, string> = {
            "idempotency-key": crypto.randomUUID(),
          };
          if (this.deps.config.rapidApiHost) {
            headers["x-rapidapi-key"] = this.deps.config.apiKey;
            headers["x-rapidapi-host"] = this.deps.config.rapidApiHost;
          } else {
            headers.authorization = `Bearer ${this.deps.config.apiKey}`;
          }
          if (request.body) {
            headers["content-type"] = "application/json";
          }
          const upstreamBearerToken = options?.upstreamBearerToken?.trim();
          if (upstreamBearerToken) {
            headers["x-upstream-bearer-token"] = upstreamBearerToken;
          }
          return { url, request, headers };
        },
        catch: (error) => error,
      });
      return yield* Effect.tryPromise({
        try: (effectSignal) =>
          fetch(prepared.url, {
            method: prepared.request.method,
            headers: prepared.headers,
            ...(prepared.request.body
              ? { body: JSON.stringify(prepared.request.body) }
              : {}),
            signal: combineSignals(signal, effectSignal),
          }),
        catch: (error) => error,
      });
    });
  }
}
