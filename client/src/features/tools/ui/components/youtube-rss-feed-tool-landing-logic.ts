import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { getFunctionsUrl } from "@/features/core/live/setup/database-client";
import type { YoutubeFeedResolverServiceInterface } from "../../services/types";
import type { ClipboardServiceInterface } from "@/features/ui-environment/services/types";

type YoutubeRssFeedType = "all" | "videos" | "shorts" | "live" | "playlist";

type YoutubeRssFeedKind = "youtubeChannel" | "youtubePlaylist";

type YoutubeRssFeedEntry = {
  type: YoutubeRssFeedType;
  feedType?: YoutubeRssFeedKind;
  title: string;
  rssFeedUrl: string;
  youtubeChannelId?: string;
  playlistId?: string;
};

type YoutubeRssFeedResult = {
  inputUrl: string;
  channelId: string;
  rssFeedUrl: string;
  canonicalChannelUrl: string;
  resolvedFrom: "channel-url" | "feed-url" | "youtube-html";
  feeds: YoutubeRssFeedEntry[];
  channelTitle?: string;
  channelAvatarUrl?: string;
};

const RESOLVE_YOUTUBE_CHANNEL_RSS_FUNCTION = "resolve-youtube-channel-rss";
const YOUTUBE_RSS_FEED_TYPES: YoutubeRssFeedType[] = [
  "all",
  "videos",
  "shorts",
  "live",
  "playlist",
];

function getResolverFunctionUrl(): string {
  const functionsUrl = getFunctionsUrl().trim().replace(/\/+$/g, "");
  return `${functionsUrl}/${RESOLVE_YOUTUBE_CHANNEL_RSS_FUNCTION}`;
}

function readResolverErrorEffect(response: Response): Effect.Effect<string> {
  return Effect.tryPromise(() => response.text()).pipe(
    Effect.orElseSucceed(() => ""),
    Effect.map((text) => {
      if (!text) {
        return `The resolver returned ${response.status}.`;
      }

      try {
        const data = JSON.parse(text) as { error?: unknown; message?: unknown };
        const message = data.error ?? data.message;
        return typeof message === "string" && message.trim().length > 0
          ? message
          : text;
      } catch {
        return text;
      }
    }),
  );
}

function isYoutubeRssFeedType(value: unknown): value is YoutubeRssFeedType {
  return (
    typeof value === "string" &&
    YOUTUBE_RSS_FEED_TYPES.includes(value as YoutubeRssFeedType)
  );
}

function normalizeResolverFeeds(
  result: Partial<YoutubeRssFeedResult>,
): YoutubeRssFeedEntry[] {
  const rawFeeds: unknown[] = Array.isArray(result.feeds) ? result.feeds : [];
  const feeds =
    rawFeeds.length > 0
      ? rawFeeds
          .filter(
            (feed): feed is Record<string, unknown> =>
              feed != null && typeof feed === "object",
          )
          .filter(
            (feed) =>
              isYoutubeRssFeedType(feed.type) &&
              typeof feed.title === "string" &&
              typeof feed.rssFeedUrl === "string",
          )
          .map((feed) => ({
            type: feed.type as YoutubeRssFeedType,
            feedType: normalizeYoutubeRssFeedKind(feed.feedType),
            title: feed.title as string,
            rssFeedUrl: feed.rssFeedUrl as string,
            youtubeChannelId:
              typeof feed.youtubeChannelId === "string"
                ? feed.youtubeChannelId
                : undefined,
            playlistId:
              typeof feed.playlistId === "string" ? feed.playlistId : undefined,
          }))
      : [];

  if (feeds.length > 0) {
    return feeds;
  }

  return [
    {
      type: "all",
      feedType: "youtubeChannel",
      title: result.channelTitle
        ? `All - ${result.channelTitle}`
        : "All channel videos",
      rssFeedUrl: result.rssFeedUrl!,
      youtubeChannelId: result.channelId,
    },
  ];
}

function normalizeYoutubeRssFeedKind(
  value: unknown,
): YoutubeRssFeedKind | undefined {
  return value === "youtubeChannel" || value === "youtubePlaylist"
    ? value
    : undefined;
}

function normalizeResolverResult(value: unknown): YoutubeRssFeedResult {
  if (!value || typeof value !== "object") {
    throw new Error("The resolver returned an invalid response.");
  }

  const result = value as Partial<YoutubeRssFeedResult>;
  if (
    typeof result.channelId !== "string" ||
    typeof result.rssFeedUrl !== "string" ||
    typeof result.canonicalChannelUrl !== "string" ||
    typeof result.inputUrl !== "string"
  ) {
    throw new Error("The resolver returned an incomplete response.");
  }

  return {
    inputUrl: result.inputUrl,
    channelId: result.channelId,
    rssFeedUrl: result.rssFeedUrl,
    canonicalChannelUrl: result.canonicalChannelUrl,
    resolvedFrom: result.resolvedFrom ?? "youtube-html",
    feeds: normalizeResolverFeeds(result),
    channelTitle: result.channelTitle,
    channelAvatarUrl: result.channelAvatarUrl,
  };
}

export interface YoutubeRssFeedToolLandingLogicDependencies {
  resolver: YoutubeFeedResolverServiceInterface;
  clipboard: ClipboardServiceInterface;
}

export interface YoutubeRssFeedToolLandingLogicState {
  value: string;
  result: YoutubeRssFeedResult | null;
  resolveError: string | null;
  resolveState: TaskState;
  copyState: TaskState;
  copyError: string | null;
  copiedFeedUrl: string | null;
}

export class YoutubeRssFeedToolLandingLogic extends Logic<
  { initialInputs: YoutubeRssFeedToolLandingLogicDependencies },
  YoutubeRssFeedToolLandingLogicState
> {
  private resolveRequestOwner = this.signal;
  private resolveRequest = new LatestRequest(this.resolveRequestOwner);

  constructor(
    deps: object & {
      initialInputs: YoutubeRssFeedToolLandingLogicDependencies;
    },
  ) {
    super({
      deps,

      initialState: {
        value: "https://www.youtube.com/@Maxinomics",
        result: null,
        resolveError: null,
        resolveState: "pristine",
        copyState: "pristine",
        copyError: null,
        copiedFeedUrl: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    const owner = this.signal;
    if (owner !== this.resolveRequestOwner) {
      this.resolveRequestOwner = owner;
      this.resolveRequest = new LatestRequest(owner);
      if (this.state.resolveState === "running") {
        this.setState({ resolveState: "pristine" });
      }
    }
  }

  setValue = (value: string): void => {
    this.setState({
      value,
      copyError: null,
      copiedFeedUrl: null,
      ...(this.state.resolveError ? { resolveError: null } : {}),
    });
  };

  submit = async (): Promise<void> => {
    const signal = this.resolveRequest.start();
    this.setState({ copyError: null });
    const channelUrl = this.state.value.trim();
    if (!channelUrl) {
      this.setState({
        resolveError: "Paste a YouTube channel URL.",
        resolveState: "error",
        result: null,
      });
      return;
    }

    this.setState({
      resolveState: "running",
      resolveError: null,
      copiedFeedUrl: null,
    });

    await runTask({
      name: "resolveFeed",
      deps: this.deps,
      signal,
      task: () => this.resolveFeedEffect(channelUrl),
    });
  };

  private resolveFeedEffect(channelUrl: string): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          this.currentInputs.resolver.resolve({
            endpoint: getResolverFunctionUrl(),
            channelUrl,
            signal,
          }),
        catch: (error) => error,
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(yield* readResolverErrorEffect(response)),
        );
      }
      const body = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: (error) => error,
      });
      return yield* Effect.try({
        try: () => normalizeResolverResult(body),
        catch: (error) => error,
      });
    }).pipe(
      Effect.mapError((error) =>
        error instanceof Error
          ? error.message
          : "Could not generate an RSS feed URL.",
      ),
      Effect.match({
        onSuccess: (result) =>
          this.setState({ result, resolveState: "success" }),
        onFailure: (resolveError) =>
          this.setState({ result: null, resolveState: "error", resolveError }),
      }),
    );
  }

  copyFeedUrl = async (feedUrl: string): Promise<void> => {
    if (!feedUrl) {
      return;
    }

    if (!this.currentInputs.clipboard.isTextWriteAvailable()) {
      this.setState({
        copyError: "Copy is not available in this browser.",
      });
      return;
    }

    await this.executeTask("copy", () => this.copyFeedUrlEffect(feedUrl));
  };

  private copyFeedUrlEffect(feedUrl: string): Effect.Effect<void, Error> {
    return Effect.gen({ self: this }, function* () {
      yield* Effect.tryPromise({
        try: () => this.currentInputs.clipboard.copyText(feedUrl),
        catch: () =>
          new Error(
            "Copy permission was denied. Select the feed URL to copy it.",
          ),
      });
      this.setState({ copiedFeedUrl: feedUrl, resolveError: null });
    });
  }
}
