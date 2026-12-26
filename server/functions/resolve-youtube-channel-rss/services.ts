import { Effect } from "effect";
import { YoutubeChannelRssError } from "./errors.ts";

export class YoutubeChannelRssServiceError extends YoutubeChannelRssError {}

export interface YoutubeChannelRssServiceInterface {
  fetchChannelHtml(
    channelPageUrl: string,
  ): Effect.Effect<string, YoutubeChannelRssServiceError>;
  fetchOptionalChannelHtml(
    channelPageUrl: string,
  ): Effect.Effect<string | null>;
}

const PAGE_TIMEOUT_MS = 12_000;

export class YoutubeChannelRssService implements YoutubeChannelRssServiceInterface {
  constructor(private readonly fetch: typeof globalThis.fetch) {}

  /** Stops the request when the caller leaves, or when the page takes too long. */
  fetchChannelHtml(
    channelPageUrl: string,
  ): Effect.Effect<string, YoutubeChannelRssServiceError> {
    return Effect.tryPromise({
      try: async (signal) => {
        const response = await this.fetch(channelPageUrl, {
          redirect: "follow",
          signal,
          headers: {
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
            "User-Agent": "Memex YouTube RSS Feed Generator/1.0",
          },
        });
        if (!response.ok) {
          throw new YoutubeChannelRssServiceError(
            `YouTube returned ${response.status} for that channel URL.`,
            400,
          );
        }

        return response.text();
      },
      catch: (error) =>
        error instanceof YoutubeChannelRssServiceError
          ? error
          : this.unreachable(),
    }).pipe(
      Effect.timeoutOrElse({
        duration: PAGE_TIMEOUT_MS,
        orElse: () => Effect.fail(this.unreachable()),
      }),
    );
  }

  fetchOptionalChannelHtml(
    channelPageUrl: string,
  ): Effect.Effect<string | null> {
    return this.fetchChannelHtml(channelPageUrl).pipe(
      Effect.catch(() => Effect.succeed(null)),
    );
  }

  private unreachable(): YoutubeChannelRssServiceError {
    return new YoutubeChannelRssServiceError(
      "Could not fetch that YouTube channel page. Try a /channel/UC... URL if you have it.",
      502,
    );
  }
}
