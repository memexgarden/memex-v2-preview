import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished } from "vitest";
import { getContentIdForUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import { mapPublicWebContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { TestMediaTranscriptionService } from "../../core/tests/test-transcription-services";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { TypeSafeService } from "../../typesafe/services/type-safe-service";
import {
  createEnrichment,
  type EnrichmentFaults,
  type SavedContent,
} from "./test-paid-enrichment";
import { savedContent } from "./test-saved-content";

const NOTHING = { descriptions: 0, transcripts: 0, summaries: 0 };

/** What each item gets from the paid providers. */
const results = {
  facebook: { descriptions: 1, transcripts: 1, summaries: 1 },
  reddit: { descriptions: 1, transcripts: 1, summaries: 1 },
  redditImage: { ...NOTHING, descriptions: 1 },
  instagram: { ...NOTHING, descriptions: 4 },
  instagramProfile: { ...NOTHING, descriptions: 1 },
  linkedInImage: { ...NOTHING, descriptions: 1 },
  linkedInVideo: { ...NOTHING, transcripts: 1 },
  tiktok: { descriptions: 1, transcripts: 1, summaries: 1 },
  twitter: { descriptions: 1, transcripts: 1, summaries: 1 },
  image: { ...NOTHING, descriptions: 1 },
  youtube: { descriptions: 1, transcripts: 1, summaries: 1 },
};
const providers = Object.keys(results) as (keyof typeof results)[];
/** The captions of a YouTube video cost no transcription. */
const callsFor = (provider: keyof typeof results) =>
  provider === "youtube"
    ? { ...results.youtube, transcripts: 0 }
    : results[provider];

async function save(saved: SavedContent, faults: EnrichmentFaults = {}) {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  return createEnrichment({ backend, saved, faults });
}

describe.each(providers)("the paid results of %s", (provider) => {
  it("are stored after one lost write, without a second call", async () => {
    const item = await save(await savedContent[provider](), {
      lostWrites: 1,
    });

    await item.enrich();

    expect(await item.storedResults()).toEqual(results[provider]);
    expect(item.calls).toEqual(callsFor(provider));
    expect(item.reports()).toEqual([]);
  }, 60_000);

  it("fail one time when no write arrives", async () => {
    const item = await save(await savedContent[provider](), {
      lostWrites: Infinity,
    });
    const before = await item.readRow();

    expect(await item.enrich()).toMatchObject({
      status: "rejected",
      reason: { message: expect.stringContaining("fetch failed") },
    });

    expect(await item.readRow()).toEqual(before);
    expect(item.calls).toEqual({ ...callsFor(provider), summaries: 0 });
    expect(item.reports()).toEqual([]);
  }, 60_000);
});

it.each([
  ["facebook", ["facebook:upload-avatar", "facebook:upload-image"]],
  // The thumbnail of a video that is not stored is not tried.
  ["reddit", ["reddit:upload-video"]],
  ["redditImage", ["reddit:upload-image"]],
  ["instagram", Array(4).fill("instagram:upload-image")],
  ["instagramProfile", ["instagramProfile:upload-image"]],
  ["linkedInVideo", ["linkedin:download-linkedin-video-thumbnail"]],
  ["tiktok", ["tiktok:upload-image"]],
  ["twitter", ["twitter:cache-image", "twitter:upload-avatar"]],
] as const)(
  "keeps the paid results of %s when no stored image can be read",
  async (provider, reports) => {
    const item = await save(await savedContent[provider](), {
      breaksImageReads: true,
    });

    await item.enrich();

    expect(await item.storedResults()).toEqual(results[provider]);
    expect(item.reports().toSorted()).toEqual(
      reports.map((report) => `async-enrichment:${report}`),
    );
  },
  60_000,
);

it.each(["facebook", "reddit", "twitter"] as const)(
  "keeps the paid transcript of %s when the speakers have no names",
  async (provider) => {
    const item = await save(await savedContent[provider](), {
      speakers: "I do not know them",
    });

    await item.enrich();

    expect(await item.storedResults()).toEqual(results[provider]);
    expect(item.reports()).toEqual(["speaker-identification-json-parse"]);
  },
  60_000,
);

describe("a tweet", () => {
  it("pays again only for the video that failed", async () => {
    const tweet = await savedContent.twitter();
    const { media } = tweet.metadata as { media: { type: string }[] };
    const video = (name: string) => ({
      ...media[0],
      original_url: `https://video.example/${name}.mp4`,
      audio_url: `https://video.example/${name}.m4a`,
      thumbnail: undefined,
    });
    const urls: string[] = [];
    let isAway = true;
    const item = await save({
      ...tweet,
      metadata: { ...tweet.metadata, media: [video("one"), video("two")] },
      services: {
        mediaTranscription: Object.assign(new TestMediaTranscriptionService(), {
          transcribeMediaUrl: (url: string) => {
            urls.push(url);
            return isAway && url.includes("two")
              ? Effect.fail(new Error("The provider is away"))
              : Effect.succeed(
                  loadTweetVideoTranscriptFixture().transcriptionResponse,
                );
          },
        }),
      },
    });

    expect(await item.enrich()).toMatchObject({
      reason: { message: "The provider is away" },
    });
    expect((await item.storedResults()).transcripts).toBe(1);

    isAway = false;
    await item.enrich();

    expect((await item.storedResults()).transcripts).toBe(2);
    expect(urls.filter((url) => url.includes("one"))).toHaveLength(1);
  }, 60_000);

  it("keeps its paid descriptions when a broadcast has no replay", async () => {
    const tweet = await savedContent.twitter();
    const image = {
      type: "image",
      asset_id: randomUUID(),
      original_url: "https://pbs.twimg.com/media/one.jpg",
    };
    const broadcast = {
      type: "video",
      original_url: "https://x.com/i/broadcasts/1abcdefGHIJKL",
    };
    const item = await save({
      ...tweet,
      metadata: { ...tweet.metadata, media: [image, broadcast] },
    });

    expect(await item.enrich()).toMatchObject({ status: "rejected" });

    expect((await item.storedResults()).descriptions).toBe(1);
  }, 60_000);
});

it("reports a stored article link as an update when its search update fails", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  const url = `https://article.example/${randomUUID()}`;
  const { pageInteractions } = createTestBackendServices();
  const page = `<!doctype html><html><head><title>Loops</title><meta property="og:title" content="Loops"></head><body><p>${"Loops learn. ".repeat(50)}</p></body></html>`;
  pageInteractions.fetchPublicUrlResponse = () =>
    Effect.succeed({
      response: new Response(page, {
        headers: { "content-type": "text/html" },
      }),
      bytes: new TextEncoder().encode(page),
    });
  const externalId = getContentIdForUrl(url);
  const pageId = mapPublicWebContentIdDeterministicSync({ externalId });
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, metadata, lifecycle_status)
     values ($1, 'web', $2, $3, 'indexing-done')`,
    [
      pageId,
      externalId,
      { url, title: "Loops", public_web_scope: "shared-public-web" },
    ],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.content_entities where id = $1",
      [pageId],
    );
  });
  let isLinked = false;
  const item = await createEnrichment({
    backend,
    saved: {
      type: "twitter",
      metadata: { text: `Read ${url}`, media: [] },
      services: {
        pageInteractions,
        typeSafe: new TypeSafeService({
          apiKey: "test",
          fetch: async () =>
            Response.json({
              model: "jev-latest",
              answers: {
                content: {
                  type: "choice",
                  choice: "usable",
                  confidence: 1,
                  probabilities: {
                    usable: 1,
                    still_loading: 0,
                    blocked: 0,
                    paywalled: 0,
                    wrong_page: 0,
                    uncertain: 0,
                  },
                },
              },
              usage: { input_tokens: 1, output_tokens: 1 },
            }),
        }),
      },
    },
    faults: {
      lostRequests: (request) => {
        if (request.includes("/content_entities_relationships")) {
          isLinked = true;
        }
        return isLinked && request.includes("/qdrant_search_sync_queue");
      },
    },
  });

  expect(await item.enrich()).toMatchObject({
    value: { updated: true, message: "Could not index 1 linked article" },
  });

  expect(await item.readLinkedUrls()).toEqual([url]);
  expect(item.reports()).toEqual(["async-enrichment:twitter:linked-article"]);
}, 60_000);

it("keeps the paid description and the avatar when the LinkedIn author is not saved", async () => {
  const item = await save(await savedContent.linkedInImage(), {
    lostRequests: "linkedinProfile",
  });

  await item.enrich();

  expect(await item.storedResults()).toEqual(results.linkedInImage);
  expect(item.reports()).toEqual([
    "async-enrichment:linkedin:background-enrichment",
  ]);
  const { author_handle: handle } = (await item.readRow()).metadata;
  expect(await item.hasImage(`avatars/linkedin/${handle}`)).toBe(true);
}, 60_000);

it("keeps the paid description of an image without its file", async () => {
  const image = await savedContent.image();
  const page = new TextEncoder().encode("<!doctype html>");
  const item = await save(image, { imageFile: page });

  await item.enrich();

  expect(await item.storedResults()).toEqual(results.image);
  expect(item.reports()).toEqual([
    "async-enrichment:image:background-enrichment",
  ]);
}, 60_000);

it("uses the subtitles when both TikTok transcriptions fail", async () => {
  const item = await save(await savedContent.tiktok(), {
    refusesTranscription: true,
  });

  await item.enrich();

  expect(item.calls.transcripts).toBe(2);
  expect(await item.storedResults()).toEqual(results.tiktok);
}, 60_000);

describe("a YouTube video", () => {
  it("keeps its thumbnail text without a summary", async () => {
    const item = await save(await savedContent.youtube(), {
      refusesSummaries: true,
    });

    await item.enrich();

    expect(await item.storedResults()).toEqual({
      ...results.youtube,
      summaries: 0,
    });
  }, 60_000);

  it("keeps its results and stays open when its channel is not saved", async () => {
    const item = await save(await savedContent.youtube(), {
      lostRequests: "youtubeChannel",
    });

    expect(await item.enrich()).toMatchObject({ status: "rejected" });

    expect(await item.storedResults()).toEqual({
      ...results.youtube,
      summaries: 0,
    });
    expect((await item.readRow()).status).not.toBe("enrichment-done");
    // The caller that waits reports the failure.
    expect(item.reports()).toEqual([]);
    expect(await item.readFailures()).toEqual([]);
  }, 60_000);
});

describe("a YouTube channel", () => {
  it("keeps its data when no stored image can be read", async () => {
    const channel = await savedContent.youtubeChannel();
    const item = await save(channel, { breaksImageReads: true });

    expect(await item.enrich()).toMatchObject({ status: "rejected" });

    expect((await item.readRow()).metadata).toMatchObject({
      title: "Money & Macro",
      media: [{ type: "avatar" }, { type: "banner" }],
    });
  }, 60_000);

  it("stays as it is when the provider gives no data", async () => {
    const item = await save({
      type: "youtubeChannel",
      metadata: {},
      overrides: {
        youtubeChannels: {
          fetchChannelInfo: async () => {
            throw new Error("No channel");
          },
        },
      },
    });
    const before = await item.readRow();

    expect(await item.enrich()).toMatchObject({
      reason: { message: "No channel" },
    });

    expect(await item.readRow()).toEqual(before);
  }, 60_000);
});

it.each([{}, { hearsNoSpeech: true }])(
  "completes a LinkedIn video whose thumbnail has no description with %j",
  async (faults) => {
    const item = await save(await savedContent.linkedInVideo(), faults);

    expect(await item.enrich()).toMatchObject({ status: "fulfilled" });

    expect(await item.readRow()).toMatchObject({ status: "enrichment-done" });
  },
  60_000,
);

describe("a Rumble video", () => {
  it("is complete without captions and without a thumbnail description", async () => {
    const item = await save(await savedContent.rumble());

    expect(await item.enrich()).toMatchObject({ status: "fulfilled" });

    expect(await item.readRow()).toMatchObject({ status: "enrichment-done" });
  }, 60_000);

  it("links its saved channel when no stored image can be read", async () => {
    const item = await save(await savedContent.rumble(), {
      breaksImageReads: true,
    });

    await item.enrich();

    const { metadata } = await item.readRow();
    expect(await item.readType(metadata.channel_content_id)).toBe(
      "rumbleChannel",
    );
    expect(item.reports().toSorted()).toEqual([
      "async-enrichment:rumble:download-rumble-thumbnail",
      "async-enrichment:rumbleChannel:download-rumble-channel-avatar",
    ]);
  }, 60_000);

  it("reports a channel that is not saved one time", async () => {
    const item = await save(await savedContent.rumble(), {
      lostRequests: "rumbleChannel",
    });

    await item.enrich();

    const { metadata } = await item.readRow();
    expect(metadata).not.toHaveProperty("channel_content_id");
    expect(item.reports()).toEqual([
      "async-enrichment:rumble:save-rumble-channel",
    ]);
  }, 60_000);
});
