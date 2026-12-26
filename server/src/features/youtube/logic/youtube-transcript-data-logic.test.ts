import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { YoutubeService } from "../services/youtube-service";
import { createYoutubeCloudflareFallbackProviderError } from "../testing/fixtures";
import {
  contextsOf,
  createYoutubeTranscriptWorld as createLogic,
  noCaptions,
  refuse,
  videoId,
  videoInfo,
} from "../utils/test-youtube-transcript-world";

const completeEntity = {
  id: "row",
  title: "Stored title",
  description: "Stored description",
  published_at: 5,
  channel_id: videoInfo.channel_id,
  channel_title: "Stored channel",
  channel_avatar_path: "avatars/stored",
  media: [
    {
      type: "video" as const,
      original_url: "https://video.example/stored.mp4",
      thumbnail: { type: "image" as const, asset_id: "stored-thumbnail" },
    },
  ],
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("metadata and transcript for a save", () => {
  const save = (
    { logic }: ReturnType<typeof createLogic>,
    currentEntity?: Partial<typeof completeEntity>,
  ) =>
    runBoundaryEffect(
      logic.getYoutubeMetadataAndTranscriptForSave({
        userId: "reader",
        youtubeId: videoId,
        contentEntityId: " row ",
        currentEntity,
      }),
    );

  it("reads both and stores the thumbnail", async () => {
    const world = createLogic();

    const result = await save(world);

    const media = result.media?.[0] as { original_url?: string };
    expect(media.original_url).toBe(videoInfo.video_url);
    expect({
      ...result,
      media: [{ ...media, original_url: "", audio_url: "" }],
    }).toMatchInlineSnapshot(`
      {
        "channel_id": "UC6t1O76G0jYXOAoYCm153dA",
        "channel_title": "Lenny's Podcast",
        "description": "A description",
        "media": [
          {
            "audio_url": "",
            "duration": 6395,
            "original_url": "",
            "thumbnail": {
              "asset_id": "row",
              "original_url": "https://i.ytimg.com/vi/DIa0MYJzM5I/sddefault.jpg",
              "type": "image",
            },
            "transcript": {
              "en": [
                {
                  "duration": 3.2,
                  "offset": 0.08,
                  "start": 0.08,
                  "text": "with OpenClaw. You started off as one of",
                },
                {
                  "duration": 3.12,
                  "offset": 2.08,
                  "start": 2.08,
                  "text": "the leading skeptics.",
                },
              ],
            },
            "type": "video",
          },
        ],
        "published_at": undefined,
        "title": "From skeptic to true believer: How OpenClaw changed my life | Claire Vo",
      }
    `);
    expect(world.inputs("uploadRemoteImageWithRailwayFallback"))
      .toMatchInlineSnapshot(`
      [
        {
          "contentType": "youtube",
          "deps": "[deps]",
          "entityId": "row",
          "extras": {
            "assetId": "row",
          },
          "fetchFailureMessage": "Failed to fetch YouTube thumbnail",
          "optimizeStage": "optimize-youtube-thumbnail",
          "sourceUrl": "https://i.ytimg.com/vi/DIa0MYJzM5I/sddefault.jpg",
          "storagePath": "images/global/row",
          "userId": "reader",
        },
      ]
    `);
    expect(
      world.calls.find(({ path }) => path.endsWith("fetchTranscript"))?.args,
    ).toEqual([videoId, "en"]);
  });

  it("keeps the metadata when the captions or the thumbnail fail", async () => {
    const world = createLogic({
      "services.youtubeTranscripts.fetchTranscript": Effect.fail(
        new Error("captions failed"),
      ),
      uploadRemoteImageWithRailwayFallback: refuse("upload failed"),
    });

    const result = await save(world);

    expect(result.title).toBe(videoInfo.title);
    expect(result.media?.[0]).not.toHaveProperty("transcript");
    expect(result.media?.[0]).not.toHaveProperty("thumbnail.asset_id");
    expect(contextsOf(world).toSorted()).toMatchInlineSnapshot(`
      [
        "youtube-enrichment:fetch-transcript",
        "youtube-enrichment:fetch-transcript-save-hydration",
        "youtube-enrichment:upload-thumbnail",
      ]
    `);
  });

  it("refuses a video without a title", async () => {
    const world = createLogic({
      "services.youtubeTranscripts.fetchVideoInfo": Effect.succeed({
        ...videoInfo,
        title: " ",
      }),
    });

    await expect(save(world)).rejects.toThrow(
      `YouTube video metadata missing a title for video ${videoId}`,
    );
    expect((await save(world, { title: "Stored" })).title).toBe("Stored");
  });
});

describe("metadata of a video", () => {
  it("reads the video and stores its thumbnail and channel avatar", async () => {
    const world = createLogic({ "storage.youtube.hasImageAsset": true });

    const result = await runBoundaryEffect(
      world.logic.getYoutubeMetadataData("reader", videoId, {
        id: "row",
      }),
    );

    expect({ ...result, media: undefined }).toMatchInlineSnapshot(`
      {
        "channel_avatar_path": "avatars/youtube-channel/c8188096-168e-5e0b-b066-d17bd0bf62f8",
        "channel_id": "UC6t1O76G0jYXOAoYCm153dA",
        "channel_title": "Lenny's Podcast",
        "description": "A description",
        "media": undefined,
        "published_at": undefined,
        "title": "From skeptic to true believer: How OpenClaw changed my life | Claire Vo",
      }
    `);
    expect(result.media?.[0]).toHaveProperty("thumbnail.asset_id", "row");
    expect(world.names()).not.toContain("uploadRemoteImageWithRailwayFallback");
    expect(world.names()).not.toContain(
      "services.youtubeChannels.fetchChannelInfo",
    );
    expect(world.inputs("services.youtube.fetchChannelAvatar")).toEqual([
      "https://yt3.example/large.jpg",
    ]);
    expect(world.inputs("storage.youtube.uploadImageAsset")).toEqual([
      {
        assetPath: result.channel_avatar_path,
        bytes: "avatar",
        contentType: "image/jpeg",
      },
    ]);
  });

  it("stores no asset when the caller does not want them", async () => {
    const world = createLogic();

    const result = await runBoundaryEffect(
      world.logic.getYoutubeMetadataData(
        "reader",
        videoId,
        { id: "row" },
        { initialVideoInfo: videoInfo, persistAssets: false },
      ),
    );

    expect(result.channel_avatar_path).toBeUndefined();
    expect(world.names()).toEqual([]);
  });

  it("reads nothing for a complete video", async () => {
    const world = createLogic();

    expect(
      await runBoundaryEffect(
        world.logic.getYoutubeMetadataData("reader", videoId, completeEntity),
      ),
    ).toEqual({
      title: "Stored title",
      description: "Stored description",
      published_at: 5,
      media: completeEntity.media,
      channel_id: videoInfo.channel_id,
      channel_title: "Stored channel",
      channel_avatar_path: "avatars/stored",
    });
    expect(world.names()).toEqual([]);
  });

  it("completes only the channel of a stored video", async () => {
    const world = createLogic();

    const result = await runBoundaryEffect(
      world.logic.getYoutubeMetadataData("reader", videoId, {
        ...completeEntity,
        channel_avatar_path: undefined,
      }),
    );

    expect(world.names()).toEqual([
      "services.youtubeChannels.fetchChannelInfo",
      "services.youtube.fetchChannelAvatar",
      "storage.youtube.uploadImageAsset",
    ]);
    expect(result.channel_title).toBe("Stored channel");
    expect(result.channel_avatar_path).toMatch(/^avatars\/youtube-channel\//);
  });

  it("keeps the video when the avatar request does not answer", async () => {
    vi.useFakeTimers();
    try {
      let request: AbortSignal | null | undefined;
      const youtube = new YoutubeService({
        fetch: (_url, init) => {
          request = init?.signal;
          return new Promise(() => {});
        },
      });
      const world = createLogic({
        "services.youtube.fetchChannelAvatar": (url: string) =>
          youtube.fetchChannelAvatar(url),
      });

      const read = runBoundaryEffect(
        world.logic.getYoutubeMetadataData("reader", videoId),
      );
      await vi.advanceTimersByTimeAsync(10_000);

      expect((await read).title).toBe(videoInfo.title);
      expect(request?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a failed channel and avatar and keeps the video", async () => {
    const channelFailure = createLogic({
      "services.youtubeTranscripts.fetchVideoInfo": Effect.succeed({
        ...videoInfo,
        channel_thumbnail: [],
      }),
      "services.youtubeChannels.fetchChannelInfo": Effect.fail(
        new Error("status 500"),
      ),
    });
    const avatarFailure = createLogic({
      "services.youtube.fetchChannelAvatar": Effect.fail(
        new Error("avatar failed"),
      ),
    });

    for (const world of [channelFailure, avatarFailure]) {
      const result = await runBoundaryEffect(
        world.logic.getYoutubeMetadataData("reader", videoId),
      );
      expect(result.title).toBe(videoInfo.title);
      expect(result.channel_avatar_path).toBeUndefined();
    }
    // The first read and the later completion of the channel both fail.
    expect(contextsOf(channelFailure)).toEqual([
      "youtube-enrichment:fetch-channel-info",
      "youtube-enrichment:fetch-channel-info",
    ]);
    expect(contextsOf(avatarFailure)).toEqual([]);
    expect(avatarFailure.inputs("services.logger.error")).toEqual([
      "Failed to upload YouTube channel avatar",
    ]);
  });
});

describe("captions only", () => {
  const read = (
    { logic }: ReturnType<typeof createLogic>,
    currentEntity: Record<string, unknown> | null = null,
  ) =>
    runBoundaryEffect(
      logic.getYoutubeTranscriptDataOnly({
        userId: "reader",
        youtubeId: videoId,
        language: " EN ",
        currentEntity,
      }),
    );

  it("reuses stored captions and adds a missing language", async () => {
    const world = createLogic();
    const transcript = { en: [{ text: "Stored", offset: 0, duration: 1 }] };
    const german = { de: [{ text: "Gespeichert", offset: 0, duration: 1 }] };

    const stored = await read(world, {
      media: [{ type: "video", transcript }],
    });
    expect(stored.media).toEqual([{ type: "video", transcript }]);
    expect(world.names()).toEqual([]);

    const added = await read(world, {
      media: [{ type: "video", transcript: german }],
    });
    expect(added.media).toMatchInlineSnapshot(`
      [
        {
          "transcript": {
            "de": [
              {
                "duration": 1,
                "offset": 0,
                "text": "Gespeichert",
              },
            ],
            "en": [
              {
                "duration": 3.2,
                "offset": 0.08,
                "start": 0.08,
                "text": "with OpenClaw. You started off as one of",
              },
              {
                "duration": 3.12,
                "offset": 2.08,
                "start": 2.08,
                "text": "the leading skeptics.",
              },
            ],
          },
          "type": "video",
        },
      ]
    `);
  });

  it("marks a video without captions as unavailable", async () => {
    const world = createLogic({
      "services.youtubeTranscripts.fetchTranscript": Effect.fail(noCaptions),
    });

    expect(await read(world, { title: "T" })).toEqual({
      media: [
        { type: "video", transcript: {}, transcript_status: "unavailable" },
      ],
    });
    expect(world.names()).not.toContain("services.logger.error");
  });

  it("separates empty captions from failed captions", async () => {
    const empty = createLogic({
      "services.youtubeTranscripts.fetchTranscript": Effect.succeed([]),
    });
    const failed = createLogic({
      "services.youtubeTranscripts.fetchTranscript": Effect.fail(
        new Error("status 500"),
      ),
    });

    expect(await read(empty, { title: "T" })).toMatchInlineSnapshot(`
      {
        "media": [
          {
            "transcript": {
              "en": [
                {
                  "duration": 0,
                  "offset": 0,
                  "start": 0,
                  "text": "This video has no speech",
                },
              ],
            },
            "type": "video",
          },
        ],
      }
    `);
    await expect(read(empty)).rejects.toThrow(
      "No transcript or video metadata returned from providers",
    );
    expect(await read(failed, { title: "T" })).toEqual({});
    await expect(read(failed)).rejects.toThrow("status 500");
    expect([contextsOf(empty), contextsOf(failed)]).toMatchInlineSnapshot(`
      [
        [
          "youtube-enrichment:transcript-unavailable",
        ],
        [
          "youtube-enrichment:fetch-transcript",
          "youtube-enrichment:fetch-transcript",
        ],
      ]
    `);
  });
});

describe("transcription of the audio", () => {
  const transcribe = ({ logic }: ReturnType<typeof createLogic>) =>
    runBoundaryEffect(
      logic.transcribeYoutubeAudio({
        youtubeId: videoId,
        billingUserId: "payer",
      }),
    );

  it("bills the reader and maps the speech", async () => {
    const world = createLogic();

    expect(await transcribe(world)).toMatchInlineSnapshot(`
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
    expect(world.inputs("transcribeMediaUrlCandidatesWithBilling"))
      .toMatchInlineSnapshot(`
      [
        {
          "billing": {
            "action": "youtube_audio_transcription",
            "details": {
              "youtubeId": "DIa0MYJzM5I",
            },
            "userId": "payer",
          },
          "deps": "[deps]",
          "mapResult": "[function]",
          "mediaDurationMs": 60000,
          "redactMediaUrlFromTrace": true,
          "transcriptionWorkflow": "[mediaEnrichmentWorkflow]",
          "urls": [
            "https://audio.example/stream",
          ],
        },
      ]
    `);
  });

  it("separates audio without speech from a failure", async () => {
    const answer = (value: unknown) =>
      createLogic({ transcribeMediaUrlCandidatesWithBilling: value });

    expect(
      await transcribe(answer({ status: "empty", transcription: {} })),
    ).toHaveProperty("en");
    await expect(
      transcribe(
        answer({
          status: "empty",
          transcription: createYoutubeCloudflareFallbackProviderError(),
        }),
      ),
    ).rejects.toThrow("Transcription failed: Source media fetch failed");
    await expect(transcribe(answer(null))).rejects.toThrow(
      "Transcription returned no result",
    );
    await expect(
      transcribe(
        createLogic({
          "services.youtubeTranscripts.fetchAudio": undefined,
        }),
      ),
    ).rejects.toThrow("YouTube audio is not available on this server");
  });
});
