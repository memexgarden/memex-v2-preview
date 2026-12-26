import { Effect } from "effect";
import { attempt } from "../utils/attempt";
import type { TiktokServiceInterface } from "../../tiktok/types";
import { loadTiktokFixture } from "../../tiktok/testing/fixtures";
import {
  ONE_PIXEL_GIF_DATA_URL,
  ONE_PIXEL_PNG_BYTES,
} from "./test-service-images";

const DEFAULT_TIKTOK_SUBTITLE_DATA_URL = `data:text/vtt;base64,${Buffer.from(
  "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTest TikTok subtitle\n",
).toString("base64")}`;

export type TestTiktokServiceOptions = {
  postsById?: Record<string, unknown>;
  fetchPostDetail?: (videoId: string) => Promise<unknown>;
};

function buildDefaultTiktokPayload(videoId: string): unknown {
  return {
    itemInfo: {
      itemStruct: {
        id: videoId,
        desc: `Test TikTok description for ${videoId}`,
        originalUrl: `https://www.tiktok.com/@test/video/${videoId}`,
        music: {
          id: `music-${videoId}`,
          title: `Test sound for ${videoId}`,
          playUrl: `https://media.test/tiktok-audio/${videoId}.mp3`,
        },
        author: {
          id: `author-${videoId}`,
          uniqueId: "test-author",
          nickname: "Test TikTok Author",
          signature: "Test TikTok signature",
          avatarMedium: ONE_PIXEL_GIF_DATA_URL,
        },
        video: {
          originCover: ONE_PIXEL_GIF_DATA_URL,
          subtitleInfos: [
            {
              LanguageCodeName: "eng-US",
              Url: DEFAULT_TIKTOK_SUBTITLE_DATA_URL,
              url: DEFAULT_TIKTOK_SUBTITLE_DATA_URL,
            },
          ],
        },
      },
    },
  };
}

export class TestTiktokService implements TiktokServiceInterface {
  private postsById = new Map<string, unknown>();

  constructor(private options: TestTiktokServiceOptions = {}) {
    for (const [videoId, payload] of Object.entries(options.postsById ?? {})) {
      this.postsById.set(videoId, payload);
    }

    const tiktokFixture = loadTiktokFixture();
    this.postsById.set(tiktokFixture.videoId, tiktokFixture.mockedPayload);
  }

  setPostDetail(params: { videoId: string; payload: unknown }) {
    this.postsById.set(params.videoId, params.payload);
  }

  fetchPostDetail(videoId: string): Effect.Effect<unknown, unknown> {
    return attempt(() => this.readFetchPostDetail(videoId));
  }

  private async readFetchPostDetail(videoId: string): Promise<unknown> {
    if (this.options.fetchPostDetail) {
      return this.options.fetchPostDetail(videoId);
    }

    return this.postsById.get(videoId) ?? buildDefaultTiktokPayload(videoId);
  }

  fetchRemoteAsset(): ReturnType<TiktokServiceInterface["fetchRemoteAsset"]> {
    return Effect.succeed({
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    });
  }

  fetchSubtitle(): Effect.Effect<string> {
    return Effect.succeed(
      "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTest TikTok subtitle\n",
    );
  }
}
