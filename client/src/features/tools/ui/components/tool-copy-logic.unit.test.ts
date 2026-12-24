import { describe, expect, it, onTestFinished, vi } from "vitest";
import { ClipboardService } from "@/features/ui-environment/services/clipboard-service";
import { XPostsExportToolLandingLogic } from "./x-posts-export-tool-landing-logic";
import { YoutubeRssFeedToolLandingLogic } from "./youtube-rss-feed-tool-landing-logic";

const FEED_URL = "https://www.youtube.com/feeds/videos.xml?channel_id=UC1";
const CHANNEL = {
  inputUrl: "https://www.youtube.com/@channel",
  channelId: "UC1",
  rssFeedUrl: FEED_URL,
  canonicalChannelUrl: "https://www.youtube.com/channel/UC1",
};

async function setupRssTool(
  options: {
    resolve?: (params: { signal?: AbortSignal }) => Promise<Response>;
    writeText?: (text: string) => Promise<void>;
  } = {},
) {
  const logic = new YoutubeRssFeedToolLandingLogic({
    initialInputs: {
      resolver: {
        resolve: options.resolve ?? (async () => Response.json(CHANNEL)),
      },
      clipboard: new ClipboardService({
        clipboard: {
          write: async () => undefined,
          writeText: options.writeText ?? (async () => undefined),
        },
      }),
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return logic;
}

describe("YoutubeRssFeedToolLandingLogic", () => {
  it("shows the feed of a channel and copies its address", async () => {
    const copied: string[] = [];
    const logic = await setupRssTool({
      writeText: async (text) => void copied.push(text),
    });

    await logic.submit();
    await logic.copyFeedUrl(FEED_URL);

    expect(logic.state).toMatchObject({
      resolveState: "success",
      result: { channelId: "UC1", rssFeedUrl: FEED_URL },
      copyState: "success",
      copiedFeedUrl: FEED_URL,
    });
    expect(copied).toEqual([FEED_URL]);
  });

  it.each([
    {
      reason: "the message of the resolver",
      resolve: async () =>
        Response.json({ error: "No such channel" }, { status: 404 }),
      message: "No such channel",
    },
    {
      reason: "an incomplete answer",
      resolve: async () => Response.json({ channelId: "UC1" }),
      message: "The resolver returned an incomplete response.",
    },
    {
      reason: "a lost connection",
      resolve: () => Promise.reject(new Error("offline")),
      message: "offline",
    },
  ])("shows $reason", async ({ resolve, message }) => {
    const logic = await setupRssTool({ resolve });

    await logic.submit();

    expect(logic.state).toMatchObject({
      resolveState: "error",
      resolveError: message,
      result: null,
    });
  });

  it("cancels the request of the previous channel", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const first = Promise.withResolvers<Response>();
    const logic = await setupRssTool({
      resolve: ({ signal }) => {
        signals.push(signal);
        return signals.length === 1
          ? first.promise
          : Promise.resolve(Response.json(CHANNEL));
      },
    });

    const firstSubmit = logic.submit();
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    await logic.submit();
    first.resolve(Response.json({ ...CHANNEL, channelId: "UC-old" }));
    await firstSubmit;

    expect(signals.map((signal) => signal?.aborted)).toEqual([true, false]);
    expect(logic.state.result?.channelId).toBe("UC1");
  });

  it("says why a copy failed", async () => {
    const logic = await setupRssTool({
      writeText: () => Promise.reject(new Error("denied")),
    });

    await logic.copyFeedUrl(FEED_URL);

    expect(logic.state).toMatchObject({
      copyState: "error",
      copyError: "Copy permission was denied. Select the feed URL to copy it.",
      copiedFeedUrl: null,
    });
  });
});

describe("XPostsExportToolLandingLogic", () => {
  it("says that the browser did not copy the snippet", async () => {
    const logic = new XPostsExportToolLandingLogic({
      initialInputs: { clipboardService: new ClipboardService({}) },
    });
    onTestFinished(() => logic.cleanup());
    await logic.initialize();

    await logic.copySnippet("urls");

    expect(logic.state).toMatchObject({
      copyState: "error",
      copyError: "Could not copy the snippet.",
      status: null,
    });
  });
});
