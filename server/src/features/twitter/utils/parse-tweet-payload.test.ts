import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  loadTweetYoutubeReferenceFixture,
  RAW_TWEET_FIXTURE_PATH,
  TWEET_FIXTURE_ID,
} from "../testing/fixtures";
import {
  extractQuotedTweetExternalId,
  extractTweetVideoTranscriptSourceMap,
  parseTweetPayload,
} from "./parse-tweet-payload";

type RawRecord = Record<string, unknown>;

/** Asset ids are random: replace them to compare the rest of the result. */
function withoutAssetIds(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (key, entry) =>
      key === "asset_id" ? "<asset id>" : entry,
    ),
  );
}

function readVideoTweet(): unknown {
  return JSON.parse(readFileSync(RAW_TWEET_FIXTURE_PATH, "utf8"));
}

function tweetPayload(node: RawRecord, legacy: RawRecord = {}) {
  return {
    data: {
      tweetResult: {
        result: {
          tweet: {
            core: {
              user_results: {
                result: {
                  rest_id: "1",
                  core: { name: "A &amp; B", screen_name: "ab" },
                },
              },
            },
            legacy: { full_text: "Text", ...legacy },
            ...node,
          },
        },
      },
    },
  };
}

function videoEntry(name: string, variants: RawRecord[]): RawRecord {
  return {
    type: "video",
    media_url_https: `https://pbs.twimg.com/${name}.jpg`,
    video_info: { duration_millis: 1500, variants },
  };
}

const mp4 = (name: string, bitrate?: number) => ({
  content_type: "video/mp4",
  url: `https://video.twimg.com/${name}.mp4`,
  ...(bitrate === undefined ? {} : { bitrate }),
});

describe("tweet payload parser", () => {
  it("reads the author, the text and the video of a captured tweet", () => {
    const payload = readVideoTweet();

    expect(withoutAssetIds(parseTweetPayload(payload, TWEET_FIXTURE_ID)))
      .toMatchInlineSnapshot(`
      {
        "author_handle": "signulll",
        "author_id": "0000000000000000002",
        "author_name": "signüll",
        "author_profile_image_url": "https://pbs.twimg.com/profile_images/1717763325692383232/Jk2PKCx6_normal.jpg",
        "author_verified": false,
        "media": [
          {
            "audio_url": "https://video.twimg.com/amplify_video/2033205206637322240/pl/hDCbSnwRzCVenx3M.m3u8?v=c32",
            "duration": 395.733,
            "original_url": "https://video.twimg.com/amplify_video/2033205206637322240/vid/avc1/320x568/hxXsoATx_0cUFS0w.mp4",
            "thumbnail": {
              "asset_id": "<asset id>",
              "original_url": "https://pbs.twimg.com/amplify_video_thumb/2033205206637322240/img/QP6iq_d2uOTkAKgk.jpg",
              "type": "image",
            },
            "type": "video",
          },
        ],
        "published_at": 1773588889000,
        "text": "& it’s not just llm’s telling you.

      you are in a reinforcement loop when you’re on the internet & you don’t even realize it. https://t.co/CLGEfDQKO2",
        "type": "twitter",
      }
    `);
    expect(extractTweetVideoTranscriptSourceMap(payload))
      .toMatchInlineSnapshot(`
      {
        "https://pbs.twimg.com/amplify_video_thumb/2033205206637322240/img/QP6iq_d2uOTkAKgk.jpg": "https://video.twimg.com/amplify_video/2033205206637322240/pl/hDCbSnwRzCVenx3M.m3u8?v=c32",
      }
    `);
    expect(extractQuotedTweetExternalId(payload)).toMatchInlineSnapshot(
      `"2032927385860059137"`,
    );
  });

  it("adds the YouTube video that a captured long tweet links to", () => {
    const fixture = loadTweetYoutubeReferenceFixture();
    const { links, media, text } = parseTweetPayload(
      fixture.tweetPayload,
      fixture.tweetId,
    );

    expect(withoutAssetIds({ links, media })).toMatchInlineSnapshot(`
      {
        "links": [
          {
            "display_url": "youtu.be/DIa0MYJzM5I",
            "expanded_url": "https://youtu.be/DIa0MYJzM5I",
            "short_url": "https://t.co/PXMDm2LEGz",
          },
        ],
        "media": [
          {
            "original_url": "https://www.youtube.com/watch?v=DIa0MYJzM5I",
            "type": "youtube",
          },
        ],
      }
    `);
    expect(text.length).toMatchInlineSnapshot(`1499`);
  });

  it("selects the video files by format and bitrate", () => {
    const payload = tweetPayload(
      {},
      {
        extended_entities: {
          media: [
            videoEntry("bitrates", [
              mp4("high", 2_176_000),
              mp4("middle", 832_000),
              mp4("low", 256_000),
              mp4("unknown"),
            ]),
            videoEntry("stream", [
              mp4("only", 2_176_000),
              {
                content_type: "application/x-mpegURL",
                url: "https://video.twimg.com/stream.m3u8",
              },
            ]),
            videoEntry("high-only", [mp4("high-only", 2_176_000)]),
          ],
        },
        entities: {
          media: [
            videoEntry("bitrates", []),
            {
              type: "photo",
              media_url_https: "https://pbs.twimg.com/photo.jpg",
            },
          ],
        },
      },
    );

    expect(withoutAssetIds(parseTweetPayload(payload, "1").media))
      .toMatchInlineSnapshot(`
      [
        {
          "audio_url": "https://video.twimg.com/middle.mp4",
          "duration": 1.5,
          "original_url": "https://video.twimg.com/low.mp4",
          "thumbnail": {
            "asset_id": "<asset id>",
            "original_url": "https://pbs.twimg.com/bitrates.jpg",
            "type": "image",
          },
          "type": "video",
        },
        {
          "audio_url": "https://video.twimg.com/stream.m3u8",
          "duration": 1.5,
          "original_url": "https://video.twimg.com/only.mp4",
          "thumbnail": {
            "asset_id": "<asset id>",
            "original_url": "https://pbs.twimg.com/stream.jpg",
            "type": "image",
          },
          "type": "video",
        },
        {
          "audio_url": "https://video.twimg.com/high-only.mp4",
          "duration": 1.5,
          "original_url": "https://video.twimg.com/high-only.mp4",
          "thumbnail": {
            "asset_id": "<asset id>",
            "original_url": "https://pbs.twimg.com/high-only.jpg",
            "type": "image",
          },
          "type": "video",
        },
        {
          "asset_id": "<asset id>",
          "original_url": "https://pbs.twimg.com/photo.jpg",
          "type": "image",
        },
      ]
    `);
    expect(extractTweetVideoTranscriptSourceMap(payload))
      .toMatchInlineSnapshot(`
      {
        "https://pbs.twimg.com/bitrates.jpg": "https://video.twimg.com/middle.mp4",
        "https://pbs.twimg.com/high-only.jpg": "https://video.twimg.com/high-only.mp4",
        "https://pbs.twimg.com/stream.jpg": "https://video.twimg.com/stream.m3u8",
      }
    `);
  });

  it("changes an article into Markdown, also after a surrogate pair", () => {
    const article = {
      title: "Title &amp; more",
      cover_media: {
        media_info: { original_img_url: "https://pbs.twimg.com/cover.jpg" },
      },
      content_state: {
        entityMap: {
          0: { type: "LINK", data: { url: "https://example.com" } },
          1: { type: "IMAGE", data: { src: "https://pbs.twimg.com/in.jpg" } },
          2: { type: "MENTION" },
        },
        blocks: [
          { type: "header-one", text: "One" },
          { type: "header-two", text: "Two" },
          { type: "header-three", text: "Three" },
          {
            type: "unstyled",
            text: "😀 bold link italic",
            inlineStyleRanges: [
              { style: "Bold", offset: 2, length: 4 },
              { style: "Italic", offset: 12, length: 6 },
              { style: "Underline", offset: 0, length: 1 },
            ],
            entityRanges: [
              { key: 0, offset: 7, length: 4 },
              { key: 2, offset: 0, length: 1 },
              { key: 9, offset: 0, length: 1 },
            ],
          },
          { type: "unordered-list-item", text: "point" },
          { type: "ordered-list-item", text: "step" },
          { type: "blockquote", text: "quote" },
          {
            type: "atomic",
            text: "x",
            entityRanges: [{ key: 1, offset: 0, length: 1 }],
          },
        ],
      },
    };
    const parsed = parseTweetPayload(
      tweetPayload({ article: { article_results: { result: article } } }),
      "1",
    );

    expect(parsed.text).toMatchInlineSnapshot(`
      "# Title & more

      ![Cover Image](https://pbs.twimg.com/cover.jpg)

      # One

      ## Two

      ### Three

      😀 **bold** [link](https://example.com) _italic_

      - point
      1. step
      > quote

      ![x](https://pbs.twimg.com/in.jpg)"
    `);
    expect(parsed.title).toBe("Title & more");
    expect(withoutAssetIds(parsed.media)).toMatchInlineSnapshot(`
      [
        {
          "asset_id": "<asset id>",
          "original_url": "https://pbs.twimg.com/cover.jpg",
          "type": "image",
        },
        {
          "asset_id": "<asset id>",
          "original_url": "https://pbs.twimg.com/in.jpg",
          "type": "image",
        },
      ]
    `);
  });

  it("uses the preview text of an article that has no content", () => {
    const parsed = parseTweetPayload(
      tweetPayload({
        article: { article_result: { title: "T", preview_text: "Preview" } },
      }),
      "1",
    );

    expect(parsed.text).toBe("# T\n\nPreview");
  });

  it("merges the link entities of the tweet and its long text", () => {
    const parsed = parseTweetPayload(
      tweetPayload(
        {
          note_tweet: {
            note_tweet_results: {
              result: {
                text: "Long text",
                entity_set: {
                  urls: [
                    {
                      url: "https://t.co/a",
                      expanded_url: "https://example.com/a",
                    },
                    {
                      url: "https://t.co/b",
                      expanded_url: "https://youtu.be/DIa0MYJzM5I",
                      display_url: "youtu.be/DIa0MYJzM5I",
                      kind: "link",
                      start: 1,
                      end: 2,
                    },
                  ],
                },
              },
            },
          },
        },
        {
          entities: {
            urls: [
              {
                url: "https://t.co/a",
                expanded_url: "https://example.com/a",
                kind: "other",
                media_type: "photo",
                media_key: "3_1",
              },
              { display_url: "only-display.com" },
              null,
            ],
          },
        },
      ),
      "1",
    );

    expect({
      text: parsed.text,
      author: parsed.author_name,
      links: parsed.links,
      media: parsed.media,
    }).toMatchInlineSnapshot(`
      {
        "author": "A & B",
        "links": [
          {
            "expanded_url": "https://example.com/a",
            "media_key": "3_1",
            "media_type": "photo",
            "short_url": "https://t.co/a",
          },
          {
            "display_url": "youtu.be/DIa0MYJzM5I",
            "end": 2,
            "expanded_url": "https://youtu.be/DIa0MYJzM5I",
            "kind": "link",
            "short_url": "https://t.co/b",
            "start": 1,
          },
        ],
        "media": [
          {
            "original_url": "https://www.youtube.com/watch?v=DIa0MYJzM5I",
            "type": "youtube",
          },
        ],
        "text": "Long text",
      }
    `);
  });

  it("finds the id of the quoted tweet in each shape", () => {
    expect([
      extractQuotedTweetExternalId(
        tweetPayload({}, { quoted_status_id_str: " 12 " }),
      ),
      extractQuotedTweetExternalId(tweetPayload({}, { quoted_status_id: 34 })),
      extractQuotedTweetExternalId(
        tweetPayload({
          quoted_status_result: {
            result: { tweet: { rest_id: "56", legacy: {} } },
          },
        }),
      ),
      extractQuotedTweetExternalId(tweetPayload({})),
    ]).toEqual(["12", "34", "56", undefined]);
  });

  it("rejects a payload without a tweet, an author or a text", () => {
    expect(() => parseTweetPayload({ data: {} }, "1")).toThrow(
      "Tweet not found",
    );
    expect(() => parseTweetPayload(tweetPayload({ core: {} }), "1")).toThrow(
      "Author not found",
    );
    expect(() =>
      parseTweetPayload(tweetPayload({}, { full_text: "" }), "1"),
    ).toThrow("Text not found");
  });
});
