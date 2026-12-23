import type { SaveContentProvider } from "@app/common/features/page-interactions/handlers/types";
import { Effect, Exit } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { parseTwitterProfilePayload } from "../utils/parse-twitter-profile-payload";
import {
  normalizeTwttrApiTweetPayload,
  normalizeTwttrApiUserPayload,
} from "../utils/normalize-twttrapi-payload";

import type {
  TwitterAuthenticatedUserProfile,
  TwitterBroadcast,
  TwitterRemoteImageAsset,
  TwitterServiceInterface,
} from "./types";

const RATE_LIMIT_RETRY_DELAY_MS = 2_000;
const RATE_LIMIT_MAX_ATTEMPTS = 2;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const TWITTER_RAPID_API_HOST = "twttrapi.p.rapidapi.com";
// Public application identifier used by X's unauthenticated web player.
const X_GUEST_BEARER_TOKEN =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";
// X answers 404 to guest and broadcast requests without a browser User-Agent.
const X_BROWSER_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const TWITTER_IMAGE_FETCH_HEADERS = {
  Accept: "image/webp,image/*,*/*;q=0.8",
  "User-Agent": X_BROWSER_USER_AGENT,
};

export class TwitterService implements TwitterServiceInterface {
  constructor(
    private readonly deps: {
      rapidApiKey?: string;
      requestTimeoutMs?: number;
    },
  ) {}

  private getRapidApiKeyEffect(): Effect.Effect<string, Error> {
    return Effect.suspend(() => {
      const apiKey = this.deps.rapidApiKey?.trim();
      if (!apiKey) {
        return Effect.fail(
          new Error("RAPIDAPI_KEY is required for RapidAPI X acquisition"),
        );
      }
      return Effect.succeed(apiKey);
    });
  }

  private withRequestTimeoutEffect<A>(
    timeoutErrorMessage: (timeoutMs: number) => string,
    run: (signal: AbortSignal) => Effect.Effect<A, unknown>,
  ): Effect.Effect<A, unknown> {
    const timeoutMs = this.deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const controller = new AbortController();
        let timedOut = false;
        const timeoutHandle = setTimeout(() => {
          timedOut = true;
          controller.abort(new Error(timeoutErrorMessage(timeoutMs)));
        }, timeoutMs);
        return {
          controller,
          isTimedOut: () => timedOut,
          cleanup: () => clearTimeout(timeoutHandle),
        };
      }),
      (request) =>
        run(request.controller.signal).pipe(
          Effect.mapError((error) =>
            request.isTimedOut()
              ? new Error(timeoutErrorMessage(timeoutMs))
              : error,
          ),
        ),
      (request, exit) =>
        Effect.sync(() => {
          request.cleanup();
          if (Exit.isFailure(exit) && !request.controller.signal.aborted) {
            request.controller.abort(
              new DOMException("Twitter API request aborted", "AbortError"),
            );
          }
        }),
    );
  }

  private fetchTextWithRateLimitRetryEffect(params: {
    url: string;
    options: Omit<RequestInit, "signal">;
    timeoutErrorMessage: (timeoutMs: number) => string;
  }): Effect.Effect<{ response: Response; responseText: string }, unknown> {
    return Effect.gen({ self: this }, function* () {
      for (let attempt = 1; attempt <= RATE_LIMIT_MAX_ATTEMPTS; attempt++) {
        // Each attempt releases its timeout handle before waiting for retry backoff.
        const result = yield* this.withRequestTimeoutEffect(
          params.timeoutErrorMessage,
          (signal) =>
            Effect.gen(function* () {
              const response = yield* Effect.tryPromise({
                try: () =>
                  fetch(params.url, {
                    ...params.options,
                    signal,
                  }),
                catch: (error) => error,
              });
              const responseText = yield* Effect.tryPromise({
                try: () => response.text(),
                catch: (error) => error,
              });
              return { response, responseText };
            }),
        );
        if (
          result.response.status === 429 &&
          attempt < RATE_LIMIT_MAX_ATTEMPTS
        ) {
          yield* Effect.sleep(RATE_LIMIT_RETRY_DELAY_MS);
          continue;
        }
        return result;
      }
      return yield* Effect.fail(
        new Error("Twitter RapidAPI request retry loop exhausted"),
      );
    });
  }

  fetchRemoteImageAssetEffect(
    sourceUrl: string,
  ): Effect.Effect<TwitterRemoteImageAsset, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => new AbortController()),
      (controller) =>
        Effect.gen(function* () {
          const response = yield* Effect.tryPromise({
            try: () =>
              fetch(sourceUrl, {
                headers: TWITTER_IMAGE_FETCH_HEADERS,
                signal: controller.signal,
              }),
            catch: (error) => error,
          });
          if (!response.ok) {
            yield* Effect.tryPromise({
              try: () => response.body?.cancel() ?? Promise.resolve(),
              catch: () => undefined,
            }).pipe(Effect.ignore);
            return yield* Effect.fail(
              new Error(
                `Failed to fetch remote Twitter image asset (status ${response.status})`,
              ),
            );
          }

          const buffer = yield* Effect.tryPromise({
            try: () => response.arrayBuffer(),
            catch: (error) => error,
          });
          return {
            bytes: new Uint8Array(buffer),
            contentType:
              response.headers.get("content-type")?.split(";")[0]?.trim() ||
              "application/octet-stream",
          };
        }),
      (controller, exit) =>
        Exit.isFailure(exit)
          ? Effect.sync(() => {
              if (!controller.signal.aborted) {
                controller.abort(
                  new DOMException(
                    "Twitter image request aborted",
                    "AbortError",
                  ),
                );
              }
            })
          : Effect.void,
    );
  }

  fetchRemoteImageAsset(sourceUrl: string): Promise<TwitterRemoteImageAsset> {
    return runBoundaryEffect(this.fetchRemoteImageAssetEffect(sourceUrl));
  }

  fetchBroadcastEffect(
    broadcastId: string,
  ): Effect.Effect<TwitterBroadcast, unknown> {
    return Effect.gen({ self: this }, function* () {
      const request = (
        path: string,
        guestToken?: string,
      ): Effect.Effect<Record<string, unknown>, unknown> =>
        Effect.gen({ self: this }, function* () {
          const { response, responseText } =
            yield* this.fetchTextWithRateLimitRetryEffect({
              url: `https://api.x.com/1.1/${path}`,
              options: {
                method: guestToken ? "GET" : "POST",
                headers: {
                  Authorization: `Bearer ${X_GUEST_BEARER_TOKEN}`,
                  "User-Agent": X_BROWSER_USER_AGENT,
                  ...(guestToken ? { "x-guest-token": guestToken } : {}),
                },
              },
              timeoutErrorMessage: (timeoutMs) =>
                `X broadcast request timed out after ${timeoutMs}ms`,
            });
          if (!response.ok) {
            return yield* Effect.fail(
              new Error(
                `Failed to fetch X broadcast ${broadcastId} (status ${response.status})`,
              ),
            );
          }
          return yield* Effect.try({
            try: () => JSON.parse(responseText) as Record<string, unknown>,
            catch: (error) => error,
          });
        });

      const guest = yield* request("guest/activate.json");
      if (typeof guest.guest_token !== "string" || !guest.guest_token) {
        return yield* Effect.fail(
          new Error("X did not return a broadcast guest token"),
        );
      }
      const payload = yield* request(
        `broadcasts/show.json?ids=${encodeURIComponent(broadcastId)}`,
        guest.guest_token,
      );
      const broadcasts = payload.broadcasts as
        Record<string, Record<string, unknown>> | undefined;
      const broadcast = broadcasts?.[broadcastId];
      if (!broadcast || typeof broadcast.media_key !== "string") {
        return yield* Effect.fail(
          new Error(`X broadcast ${broadcastId} is unavailable`),
        );
      }
      const stream = yield* request(
        `live_video_stream/status/${encodeURIComponent(broadcast.media_key)}`,
        guest.guest_token,
      );
      const source = stream.source as Record<string, unknown> | undefined;
      const playbackUrl = source?.noRedirectPlaybackUrl ?? source?.location;
      if (typeof playbackUrl !== "string" || !playbackUrl) {
        return yield* Effect.fail(
          new Error(`X broadcast ${broadcastId} has no playback URL`),
        );
      }
      const startMs = Number(broadcast.start_ms);
      const endMs = Number(broadcast.end_ms);
      return {
        state: typeof broadcast.state === "string" ? broadcast.state : "",
        availableForReplay: broadcast.available_for_replay === true,
        playbackUrl,
        ...(Number.isFinite(startMs) &&
        Number.isFinite(endMs) &&
        endMs > startMs
          ? { duration: (endMs - startMs) / 1000 }
          : {}),
      };
    });
  }

  fetchBroadcast(broadcastId: string): Promise<TwitterBroadcast> {
    return runBoundaryEffect(this.fetchBroadcastEffect(broadcastId));
  }

  fetchTweetEffect(
    tweetId: string,
    params?: {
      bearerToken?: string;
      provider?: SaveContentProvider;
    },
  ): Effect.Effect<unknown, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (params?.provider === "rapidapi") {
        const apiKey = yield* this.getRapidApiKeyEffect();
        const url = `https://${TWITTER_RAPID_API_HOST}/get-tweet?tweet_id=${encodeURIComponent(
          tweetId,
        )}`;
        const { response, responseText } =
          yield* this.fetchTextWithRateLimitRetryEffect({
            url,
            options: {
              method: "GET",
              headers: {
                "x-rapidapi-key": apiKey,
                "x-rapidapi-host": TWITTER_RAPID_API_HOST,
                "Content-Type": "application/json",
              },
            },
            timeoutErrorMessage: (timeoutMs) =>
              `Twitter RapidAPI fetchTweet request timed out after ${timeoutMs}ms`,
          });
        if (!response.ok) {
          return yield* Effect.fail(
            new Error(
              `RapidAPI failed to fetch X post (status ${response.status}): ${responseText}`,
            ),
          );
        }
        return yield* Effect.try({
          try: () => normalizeTwttrApiTweetPayload(JSON.parse(responseText)),
          catch: (error) => error,
        });
      }
      return yield* Effect.fail(
        new Error(
          `Twitter post acquisition for ${tweetId} must be supplied by the configured social-provider adapter`,
        ),
      );
    });
  }

  fetchTweet(
    tweetId: string,
    params?: {
      bearerToken?: string;
      provider?: SaveContentProvider;
    },
  ): Promise<unknown> {
    return runBoundaryEffect(this.fetchTweetEffect(tweetId, params));
  }

  fetchUserProfileByUsernameEffect(
    username: string,
    params?: { provider?: SaveContentProvider },
  ): Effect.Effect<unknown, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (params?.provider === "rapidapi") {
        const apiKey = yield* this.getRapidApiKeyEffect();
        const url = `https://${TWITTER_RAPID_API_HOST}/get-user?username=${encodeURIComponent(
          username,
        )}`;
        const { response, responseText } =
          yield* this.fetchTextWithRateLimitRetryEffect({
            url,
            options: {
              method: "GET",
              headers: {
                "x-rapidapi-key": apiKey,
                "x-rapidapi-host": TWITTER_RAPID_API_HOST,
                "Content-Type": "application/json",
              },
            },
            timeoutErrorMessage: (timeoutMs) =>
              `Twitter RapidAPI profile request timed out after ${timeoutMs}ms`,
          });
        if (!response.ok) {
          return yield* Effect.fail(
            new Error(
              `RapidAPI failed to fetch X profile (status ${response.status}): ${responseText}`,
            ),
          );
        }
        return yield* Effect.try({
          try: () => normalizeTwttrApiUserPayload(JSON.parse(responseText)),
          catch: (error) => error,
        });
      }
      return yield* Effect.fail(
        new Error(
          `Twitter profile acquisition for ${username} must be supplied by the configured social-provider adapter`,
        ),
      );
    });
  }

  fetchUserProfileByUsername(
    username: string,
    params?: { provider?: SaveContentProvider },
  ): Promise<unknown> {
    return runBoundaryEffect(
      this.fetchUserProfileByUsernameEffect(username, params),
    );
  }

  resolveTcoUrlEffect(url: string): Effect.Effect<string, unknown> {
    return Effect.gen({ self: this }, function* () {
      const parsedUrl = yield* Effect.try({
        try: () => new URL(url),
        catch: (error) => error,
      });
      if (!["t.co", "www.t.co"].includes(parsedUrl.hostname.toLowerCase())) {
        return yield* Effect.fail(new Error("URL is not a t.co URL"));
      }

      return yield* this.withRequestTimeoutEffect(
        (timeoutMs) =>
          `Twitter resolveTcoUrl request timed out after ${timeoutMs}ms`,
        (signal) =>
          Effect.gen(function* () {
            const response = yield* Effect.tryPromise({
              try: () =>
                fetch(parsedUrl.toString(), {
                  method: "GET",
                  redirect: "follow",
                  signal,
                }),
              catch: (error) => error,
            });
            yield* Effect.tryPromise({
              try: () => response.body?.cancel() ?? Promise.resolve(),
              catch: () => undefined,
            }).pipe(Effect.ignore);
            return response.url || parsedUrl.toString();
          }),
      );
    });
  }

  resolveTcoUrl(url: string): Promise<string> {
    return runBoundaryEffect(this.resolveTcoUrlEffect(url));
  }

  fetchAuthenticatedUserProfileEffect(_params: {
    accessToken: string;
  }): Effect.Effect<TwitterAuthenticatedUserProfile, Error> {
    return Effect.fail(
      new Error(
        "Authenticated Twitter profile acquisition must be supplied by the configured social-provider adapter",
      ),
    );
  }

  fetchAuthenticatedUserProfile(params: {
    accessToken: string;
  }): Promise<TwitterAuthenticatedUserProfile> {
    return runBoundaryEffect(this.fetchAuthenticatedUserProfileEffect(params));
  }

  fetchPublicXUserProfileByUsernameEffect(
    username: string,
    params?: { bearerToken?: string; provider?: SaveContentProvider },
  ): Effect.Effect<TwitterAuthenticatedUserProfile, unknown> {
    return Effect.gen({ self: this }, function* () {
      const normalizedUsername = username.trim().replace(/^@/, "");
      if (!normalizedUsername) {
        return yield* Effect.fail(new Error("Missing X username"));
      }

      if (params?.provider === "rapidapi") {
        const rawProfile = yield* this.fetchUserProfileByUsernameEffect(
          normalizedUsername,
          { provider: "rapidapi" },
        );
        const parsed = yield* Effect.try({
          try: () => parseTwitterProfilePayload(rawProfile),
          catch: (error) => error,
        });
        return {
          id: parsed.author_id,
          name: parsed.author_name,
          username: parsed.author_handle,
          description: parsed.description,
          bioLinks: parsed.bio_links,
          profileImageUrl:
            parsed.media.find((entry) => entry.type === "avatar")
              ?.original_url ?? null,
          profileBannerUrl:
            parsed.media.find((entry) => entry.type === "banner")
              ?.original_url ?? null,
        };
      }

      return yield* Effect.fail(
        new Error(
          `Twitter profile acquisition for ${normalizedUsername} must be supplied by the configured social-provider adapter`,
        ),
      );
    });
  }

  fetchPublicXUserProfileByUsername(
    username: string,
    params?: { bearerToken?: string; provider?: SaveContentProvider },
  ): Promise<TwitterAuthenticatedUserProfile> {
    return runBoundaryEffect(
      this.fetchPublicXUserProfileByUsernameEffect(username, params),
    );
  }

  fetchPublicXUserProfileByUserIdEffect(
    userId: string,
  ): Effect.Effect<TwitterAuthenticatedUserProfile, Error> {
    return Effect.suspend(() => {
      const normalizedUserId = userId.trim();
      if (!normalizedUserId) {
        return Effect.fail(new Error("Missing X user ID"));
      }

      return Effect.fail(
        new Error(
          `Twitter profile acquisition for ${normalizedUserId} must be supplied by the configured social-provider adapter`,
        ),
      );
    });
  }

  fetchPublicXUserProfileByUserId(
    userId: string,
  ): Promise<TwitterAuthenticatedUserProfile> {
    return runBoundaryEffect(
      this.fetchPublicXUserProfileByUserIdEffect(userId),
    );
  }
}
