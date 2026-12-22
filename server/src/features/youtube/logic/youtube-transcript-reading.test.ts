import { SaveInsufficientCreditsError } from "@app/common/features/entitlements/save-insufficient-credits-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createYoutubeCloudflareFallbackProviderError } from "../testing/fixtures";
import {
  contextsOf,
  createYoutubeTranscriptWorld as createLogic,
  refuse,
  videoId,
  videoInfo,
} from "../utils/test-youtube-transcript-world";

type World = ReturnType<typeof createLogic>;

const storedVideo = {
  id: "row",
  type: "youtube",
  title: "Stored title",
  description: "Stored description",
  created_at: 3,
  published_at: 5,
  channel_id: videoInfo.channel_id,
  channel_title: "Stored channel",
  channel_avatar_path: "avatars/stored",
  media: [
    {
      type: "video",
      original_url: "https://video.example/stored.mp4",
      audio_url: "https://audio.example/stored.m4a",
      duration: 9,
    },
  ],
};

const segment = (text: string, offset: number, duration = 10) => ({
  text,
  offset,
  duration,
});

/** A stored video, so that the read needs only the captions. */
function createStoredWorld(
  video: Record<string, unknown> = {},
  answers: Record<string, unknown> = {},
) {
  return createLogic({
    "storage.pageInteractions.getYoutubeTranscriptByExternalId": {
      ...storedVideo,
      media: [{ ...storedVideo.media[0], ...video }],
    },
    ...answers,
  });
}

const read = ({ logic }: World, language?: string) =>
  logic.getYoutubeTranscriptData("reader", videoId, language);

const videoOf = (entity: Awaited<ReturnType<typeof read>>) =>
  entity.media?.[0] as {
    transcript?: Record<string, Array<{ text: string }>>;
    summary?: Record<string, string>;
  };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("transcript of a video", () => {
  it("returns a stored video without an outside call", async () => {
    const world = createStoredWorld({
      transcript: { en: [segment("Stored", 0)] },
      summary: { en: "Summary" },
    });

    expect(await read(world)).toMatchInlineSnapshot(`
      {
        "channel_avatar_path": "avatars/stored",
        "channel_id": "UC6t1O76G0jYXOAoYCm153dA",
        "channel_title": "Stored channel",
        "created_at": 3,
        "description": "Stored description",
        "external_id": "DIa0MYJzM5I",
        "id": "row",
        "media": [
          {
            "audio_url": "https://audio.example/stored.m4a",
            "duration": 9,
            "original_url": "https://video.example/stored.mp4",
            "summary": {
              "en": "Summary",
            },
            "transcript": {
              "en": [
                {
                  "duration": 10,
                  "offset": 0,
                  "text": "Stored",
                },
              ],
            },
            "type": "video",
          },
        ],
        "published_at": 5,
        "title": "Stored title",
        "type": "youtube",
        "updated_at": 1700000000000,
      }
    `);
    expect(world.names()).toEqual([
      "storage.pageInteractions.getYoutubeTranscriptByExternalId",
      "storage.contentBodies.hydrateBodies",
    ]);
  });

  it("reads a video that is not stored", async () => {
    const world = createLogic();

    const result = await read(world);

    expect({ ...result, media: undefined }).toMatchInlineSnapshot(`
      {
        "channel_avatar_path": "avatars/youtube-channel/c8188096-168e-5e0b-b066-d17bd0bf62f8",
        "channel_id": "UC6t1O76G0jYXOAoYCm153dA",
        "channel_title": "Lenny's Podcast",
        "created_at": 1700000000000,
        "description": "A description",
        "external_id": "DIa0MYJzM5I",
        "id": "",
        "media": undefined,
        "published_at": 1700000000000,
        "title": "From skeptic to true believer: How OpenClaw changed my life | Claire Vo",
        "type": "youtube",
        "updated_at": 1700000000000,
      }
    `);
    expect(Object.keys(videoOf(result).transcript ?? {})).toEqual(["en"]);
    expect(videoOf(result).summary).toBeUndefined();
  });

  it("transcribes the audio of a video without captions", async () => {
    const world = createStoredWorld(
      {},
      {
        "services.youtubeTranscripts.fetchTranscript": async () => [],
      },
    );

    const result = await read(world);

    expect(videoOf(result).transcript).toMatchInlineSnapshot(`
      {
        "en": [
          {
            "duration": 2,
            "offset": 1,
            "text": "Heard",
          },
        ],
      }
    `);
    expect(
      world.inputs("transcribeMediaUrlCandidatesWithBilling"),
    ).toMatchObject([
      {
        urls: ["https://audio.example/stored.m4a"],
        mediaDurationMs: 9000,
        billing: { userId: "reader", action: "youtube_audio_transcription" },
      },
    ]);
  });

  it.each([
    {
      name: "no speech",
      transcription: { status: "empty", transcription: {} },
      marker: true,
      contexts: [],
    },
    {
      name: "a provider error",
      transcription: {
        status: "empty",
        transcription: createYoutubeCloudflareFallbackProviderError(),
      },
      marker: false,
      contexts: ["youtube-enrichment:transcript-unavailable"],
    },
    {
      name: "a failure",
      transcription: refuse("transcription failed"),
      marker: false,
      contexts: [
        "youtube-enrichment:fetch-transcript-cloudflare-fallback",
        "youtube-enrichment:transcript-unavailable",
      ],
    },
    {
      name: "missing credits",
      transcription: refuse(new SaveInsufficientCreditsError()),
      marker: false,
      contexts: ["youtube-enrichment:transcript-unavailable"],
    },
  ])(
    "uses the description as the summary after $name",
    async ({ transcription, marker, contexts }) => {
      const world = createStoredWorld(
        {},
        {
          "services.youtubeTranscripts.fetchTranscript": async () => [],
          transcribeMediaUrlCandidatesWithBilling: transcription,
        },
      );

      const video = videoOf(await read(world));

      expect(video.summary).toEqual({ en: "Stored description" });
      expect(Boolean(video.transcript?.en)).toBe(marker);
      expect(contextsOf(world)).toEqual(contexts);
    },
  );

  it("keeps a stored video when the captions and the metadata fail", async () => {
    const world = createStoredWorld(
      { original_url: undefined, audio_url: undefined },
      {
        "services.youtubeTranscripts.fetchTranscript": refuse("status 500"),
        "services.youtubeTranscripts.fetchVideoInfo": refuse("status 500"),
      },
    );

    const result = await read(world);

    expect(result.title).toBe("Stored title");
    expect(videoOf(result).transcript).toBeUndefined();
    expect(contextsOf(world).toSorted()).toEqual([
      "youtube-enrichment:fetch-transcript",
      "youtube-enrichment:fetch-video-info",
    ]);
  });

  it("fails without a stored video when the metadata fails", async () => {
    await expect(
      read(
        createLogic({
          "services.youtubeTranscripts.fetchVideoInfo": refuse("no metadata"),
        }),
      ),
    ).rejects.toThrow("no metadata");
  });
});

describe("formatted transcript", () => {
  const format = (
    segments: ReturnType<typeof segment>[],
    options?: Parameters<World["logic"]["getFormattedYoutubeTranscript"]>[2],
  ) =>
    createStoredWorld({
      transcript: { en: segments },
    }).logic.getFormattedYoutubeTranscript("reader", videoId, options);
  const minutes = Array.from({ length: 12 }, (_, index) =>
    segment(`part ${index}.`, index * 10),
  );

  it("groups the captions into timed lines", async () => {
    expect(await format(minutes)).toMatchInlineSnapshot(`
      "[00:00] - part 0. part 1. part 2. part 3.
      [00:40] - part 4. part 5. part 6. part 7.
      [01:20] - part 8. part 9. part 10. part 11."
    `);
    expect(await format(minutes, { startTime: 30, endTime: 60 }))
      .toMatchInlineSnapshot(`
      "[00:30] - part 3. part 4.
      [00:50] - part 5. part 6."
    `);
  });

  it("shows the hours of a long video", async () => {
    expect(await format([segment("late", 3661, 60)])).toBe("[01:01:01] - late");
  });

  it("returns nothing outside the captions", async () => {
    expect(await format(minutes, { startTime: 900, endTime: 901 })).toBeNull();
  });
});
