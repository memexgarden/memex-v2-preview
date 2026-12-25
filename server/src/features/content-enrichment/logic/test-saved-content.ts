import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { loadFacebookReelFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { createInstagramContentDataLogic } from "../../core/live/create-instagram-content-data";
import { TestFacebookService } from "../../core/tests/test-facebook-service";
import { TestInstagramService } from "../../core/tests/test-instagram-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { getFacebookPostData } from "../../facebook/handlers/get-facebook-post-data";
import { extractLinkedInPostSaveDataFromHtml } from "../../linkedIn/handlers/get-linkedin-post-data";
import {
  LINKEDIN_DIMA_DURAH_POST_URL,
  LINKEDIN_IVO_BETKE_VIDEO_POST_URL,
  loadLinkedInDimaDurahPostHtmlFixture,
  loadLinkedInDimaDurahProfileHtmlFixture,
  loadLinkedInIvoBetkeVideoObjectHtmlFixture,
} from "../../linkedIn/testing/fixtures";
import {
  loadRedditFixture,
  loadRedditVideoFixture,
  loadSubredditFixture,
} from "../../reddit/testing/fixtures";
import { mapReddit3PostToEntity } from "../../reddit/utils/reddit-post-mapping";
import { mapSubredditAboutToEntity } from "../../reddit/utils/subreddit-mapping";
import { loadTiktokFixture } from "../../tiktok/testing/fixtures";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import {
  loadYoutubeChannelAboutFixture,
  loadYoutubeTweetReferenceFixture,
} from "../../youtube/testing/fixtures";
import type { SavedContent } from "./test-paid-enrichment";

/** A row keeps the identity of the content in its own columns. */
function toMetadata(entity: object): object {
  const {
    id: _id,
    type: _type,
    external_id: _externalId,
    ...metadata
  } = entity as Record<string, unknown>;
  return metadata;
}

/** A LinkedIn post of an author that no other test saves. */
function toLinkedInContent(entity: object): SavedContent {
  const handle = `author-${randomUUID()}`;
  const url = `https://www.linkedin.com/in/${handle}`;
  return {
    type: "linkedin",
    metadata: {
      ...toMetadata(entity),
      author_handle: handle,
      author_id: url,
      author_url: url,
    },
    services: {
      linkedIn: Object.assign(createTestBackendServices().linkedIn, {
        fetchPublicPostHtmlEffect: () =>
          Effect.sync(loadLinkedInDimaDurahProfileHtmlFixture),
      }),
    },
  };
}

/** Recorded posts, profiles and videos, before their enrichment. */
export const savedContent = {
  async facebook(): Promise<SavedContent> {
    const reel = await runBoundaryEffect(
      getFacebookPostData({
        deps: { services: { facebook: new TestFacebookService() } },
        sourceUrl: loadFacebookReelFixture().url,
      }),
    );
    return { type: "facebook", metadata: toMetadata(reel) };
  },

  async reddit(): Promise<SavedContent> {
    const post = mapReddit3PostToEntity(loadRedditVideoFixture().rawBody);
    return { type: "reddit", metadata: toMetadata(post) };
  },

  async redditImage(): Promise<SavedContent> {
    const post = mapReddit3PostToEntity(loadRedditFixture().rawBody);
    return { type: "reddit", metadata: toMetadata(post) };
  },

  async subreddit(): Promise<SavedContent> {
    const { rawBody } = loadSubredditFixture();
    const subreddit = mapSubredditAboutToEntity(rawBody);
    return { type: "subreddit", metadata: toMetadata(subreddit) };
  },

  /** A tweet of an author that no other test saves. */
  async twitter(): Promise<SavedContent> {
    const { tweetId, tweetPayload } = loadTweetVideoTranscriptFixture();
    const tweet = parseTweetPayload(tweetPayload, tweetId);
    return {
      type: "twitter",
      metadata: {
        ...toMetadata(tweet),
        author_handle: `author_${randomUUID().slice(0, 8)}`,
      },
    };
  },

  async instagram(): Promise<SavedContent> {
    const recorded: unknown = JSON.parse(
      readFileSync(
        new URL(
          "../../../../../common/src/features/testing/instagram-post-DaOJhJIklSi.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const post = await runBoundaryEffect(
      createInstagramContentDataLogic({
        instagram: new TestInstagramService({
          fetchContent: async () => recorded,
        }),
      }).getInstagramPostData({
        sourceUrl: "https://www.instagram.com/p/DaOJhJIklSi/",
      }),
    );
    return { type: "instagram", metadata: toMetadata(post) };
  },

  async instagramProfile(): Promise<SavedContent> {
    return {
      type: "instagramProfile",
      externalId: `reader_${randomUUID().slice(0, 8)}`,
      metadata: {},
    };
  },

  async linkedInImage(): Promise<SavedContent> {
    const { entity } = extractLinkedInPostSaveDataFromHtml({
      url: LINKEDIN_DIMA_DURAH_POST_URL,
      html: loadLinkedInDimaDurahPostHtmlFixture(),
    });
    return toLinkedInContent(entity);
  },

  async linkedInVideo(): Promise<SavedContent> {
    const { entity } = extractLinkedInPostSaveDataFromHtml({
      url: LINKEDIN_IVO_BETKE_VIDEO_POST_URL,
      html: loadLinkedInIvoBetkeVideoObjectHtmlFixture(),
    });
    return toLinkedInContent(entity);
  },

  async tiktok(): Promise<SavedContent> {
    const { mockedPayload } = loadTiktokFixture();
    return {
      type: "tiktok",
      metadata: {},
      overrides: { tiktok: { fetchPostDetail: async () => mockedPayload } },
    };
  },

  async image(): Promise<SavedContent> {
    const { rawPayload } = loadTiktokFixture();
    const original_url = rawPayload.itemInfo.itemStruct.video.originCover;
    return { type: "image", metadata: { original_url } };
  },

  /** A video of a channel that no other test saves. */
  async youtube(): Promise<SavedContent> {
    const { transcriptSegments, videoInfo } =
      loadYoutubeTweetReferenceFixture();
    const recorded = { ...videoInfo, channel_id: `UC${randomUUID()}` };
    return {
      type: "youtube",
      metadata: {},
      overrides: {
        youtubeTranscripts: {
          fetchVideoInfo: async () => recorded,
          fetchTranscript: async () => transcriptSegments,
        },
      },
    };
  },

  async youtubeChannel(): Promise<SavedContent> {
    const { channelInfo } = loadYoutubeChannelAboutFixture();
    return {
      type: "youtubeChannel",
      metadata: {},
      overrides: {
        youtubeChannels: { fetchChannelInfo: async () => channelInfo },
      },
    };
  },

  /** A video of a channel that no other test saves. */
  async rumble(): Promise<SavedContent> {
    const channelPath = `c/channel-${randomUUID()}`;
    const url = `https://rumble.com/${channelPath}`;
    const original_url = "https://rumble.example/picture.jpg";
    return {
      type: "rumble",
      metadata: {
        author_url: url,
        media: [
          {
            type: "video",
            thumbnail: { type: "image", original_url },
            // What the save stores for a video without captions.
            transcript_status: "unavailable",
          },
        ],
      },
      services: {
        rumble: {
          fetchChannel: () =>
            Effect.succeed({
              channelPath,
              url,
              title: "Channel",
              avatarUrl: original_url,
            }),
          fetchVideo: () =>
            Effect.fail(new Error("The video is stored already")),
        },
      },
    };
  },
};
