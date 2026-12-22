import { describe, expect, it, vi } from "vitest";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { computeGridResultCardHeight } from "./grid-card-height-model";
import type { GridCardHeightModelContext } from "./grid-card-height-model";
import type { SearchResultEntity } from "../../types";

// Node has no canvas. A fixed glyph width makes the text layout deterministic.
class FakeOffscreenCanvas {
  getContext() {
    return {
      font: "",
      measureText: (text: string) => ({ width: text.length * 8 }),
    };
  }
}
vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);

const PUBLISHED_AT = Date.UTC(2024, 0, 15);
const LONG_TEXT = Array.from(
  { length: 40 },
  (_, index) => `Sentence number ${index} about the saved item.`,
).join(" ");

const entity = (fields: Record<string, unknown>): SearchResultEntity =>
  ({ id: "entity-1", ...fields }) as unknown as SearchResultEntity;

const context = (
  fields: Partial<GridCardHeightModelContext> = {},
): GridCardHeightModelContext => ({
  cardWidthPx: 300,
  viewportWidthPx: 1024,
  ...fields,
});

const heights = (
  cases: Record<
    string,
    [Record<string, unknown>, Partial<GridCardHeightModelContext>?]
  >,
) =>
  Object.fromEntries(
    Object.entries(cases).map(([name, [fields, contextFields]]) => [
      name,
      computeGridResultCardHeight(entity(fields), context(contextFields)),
    ]),
  );

const image = { type: "image", original_url: "https://img.test/a.jpg" };
const banner = { type: "banner", original_url: "https://img.test/b.jpg" };
const query = { query: "cats", snippets: ["a cat sat", "another cat"] };

describe("computeGridResultCardHeight for social and profile cards", () => {
  it("models social post cards", () => {
    expect(
      heights({
        tweet: [
          {
            type: "twitter",
            text: "Hello https://t.co/abc123 world",
            author_handle: "ann",
            media: [image],
          },
        ],
        tweetLong: [
          { type: "twitter", text: LONG_TEXT, published_at: PUBLISHED_AT },
        ],
        tweetQuoteResolved: [
          { type: "twitter", text: "Quote", quote_tweet: "quoted-1" },
        ],
        tweetQuoteLoading: [
          {
            type: "twitter",
            text: "Quote",
            quote_tweet: "missing",
            media: [image],
          },
        ],
        tweetEmpty: [{ type: "twitter" }],
        reddit: [
          {
            type: "reddit",
            title: "A reddit title",
            subreddit_name: "cats",
            text: "# Heading\n\nSome **markdown** text.",
          },
        ],
        facebook: [
          { type: "facebook", text: "Line one\nLine two", media: [image] },
        ],
        facebookSnippets: [{ type: "facebook", text: "x" }, query],
        instagramCarousel: [
          { type: "instagram", author_handle: "ann", media: [image] },
        ],
        instagramCaption: [{ type: "instagram", caption: "  A caption  " }],
        linkedinQuote: [{ type: "linkedin", quote_post: "post-2" }],
        linkedinMedia: [{ type: "linkedin", text: LONG_TEXT, media: [image] }],
        linkedinFallbackImage: [
          { type: "linkedin", text: "Hi", published_at: PUBLISHED_AT },
          { userId: "user-1" },
        ],
      }),
    ).toMatchInlineSnapshot(`
      {
        "facebook": {
          "heightPx": 282,
          "kind": "exact",
        },
        "facebookSnippets": {
          "heightPx": 158,
          "kind": "exact",
        },
        "instagramCaption": {
          "heightPx": 90,
          "kind": "exact",
        },
        "instagramCarousel": {
          "heightPx": 244,
          "kind": "exact",
        },
        "linkedinFallbackImage": {
          "heightPx": 306,
          "kind": "exact",
        },
        "linkedinMedia": {
          "heightPx": 306,
          "kind": "exact",
        },
        "linkedinQuote": {
          "heightPx": 316,
          "kind": "estimate",
          "reason": "linkedin-quoted-post",
        },
        "reddit": {
          "heightPx": 292,
          "kind": "estimate",
          "reason": "unmodelled-text-body",
        },
        "tweet": {
          "heightPx": 268,
          "kind": "exact",
        },
        "tweetEmpty": {
          "heightPx": 66,
          "kind": "exact",
        },
        "tweetLong": {
          "heightPx": 268,
          "kind": "exact",
        },
        "tweetQuoteLoading": {
          "heightPx": 428,
          "kind": "exact",
        },
        "tweetQuoteResolved": {
          "heightPx": 258,
          "kind": "exact",
        },
      }
    `);
    // At 200 px the 16:9 box is lower than the loading minimum of a quote.
    const quoteHeights = ["quoted-1", "missing"].map((quoteId) =>
      computeGridResultCardHeight(
        entity({ type: "twitter", text: "Quote", quote_tweet: quoteId }),
        context({
          cardWidthPx: 200,
          contentEntitiesById: {
            "quoted-1": { id: "quoted-1", type: "twitter" },
          } as unknown as GridCardHeightModelContext["contentEntitiesById"],
        }),
      ),
    );
    expect(quoteHeights).toMatchInlineSnapshot(`
      [
        {
          "heightPx": 202,
          "kind": "exact",
        },
        {
          "heightPx": 246,
          "kind": "exact",
        },
      ]
    `);
  });

  it("models profile and publication cards", () => {
    expect(
      heights({
        instagramProfile: [
          {
            type: "instagramProfile",
            author_handle: "ann",
            is_verified: true,
            description: "Bio",
          },
        ],
        instagramProfileBare: [{ type: "instagramProfile" }],
        rumbleChannel: [
          {
            type: "rumbleChannel",
            channel_path: "/c/ann",
            description: LONG_TEXT,
          },
        ],
        twitterProfile: [
          {
            type: "twitterProfile",
            author_handle: "ann",
            media: [banner],
            description: "See example.com and @bo",
            bio_links: [],
          },
        ],
        twitterProfileNoBanner: [{ type: "twitterProfile" }],
        youtubeChannel: [
          { type: "youtubeChannel", channel_handle: "@ann", media: [banner] },
        ],
        subreddit: [
          { type: "subreddit", subreddit_id: "t5_1", subreddit_name: "cats" },
        ],
        linkedinProfile: [
          { type: "linkedinProfile", media: [banner], description: "Bio" },
        ],
        linkedinCompany: [
          {
            type: "linkedinCompany",
            banner_url: "https://img.test/b.jpg",
            url: "https://linkedin.com/company/x",
            description: "We make things.",
          },
        ],
        substackPublication: [
          {
            type: "substackPublication",
            site_url: "https://ann.substack.com",
            description: "News",
          },
        ],
        substackPublicationBare: [{ type: "substackPublication" }],
      }),
    ).toMatchInlineSnapshot(`
      {
        "instagramProfile": {
          "heightPx": 140,
          "kind": "exact",
        },
        "instagramProfileBare": {
          "heightPx": 82,
          "kind": "exact",
        },
        "linkedinCompany": {
          "heightPx": 199.33,
          "kind": "exact",
        },
        "linkedinProfile": {
          "heightPx": 189.33,
          "kind": "exact",
        },
        "rumbleChannel": {
          "heightPx": 268,
          "kind": "exact",
        },
        "subreddit": {
          "heightPx": 84,
          "kind": "exact",
        },
        "substackPublication": {
          "heightPx": 101,
          "kind": "exact",
        },
        "substackPublicationBare": {
          "heightPx": 70,
          "kind": "exact",
        },
        "twitterProfile": {
          "heightPx": 199.33,
          "kind": "exact",
        },
        "twitterProfileNoBanner": {
          "heightPx": 74,
          "kind": "exact",
        },
        "youtubeChannel": {
          "heightPx": 175.33,
          "kind": "exact",
        },
      }
    `);
  });

  it("models the tag slot", () => {
    const tags = {
      short: { id: "short", name: "cats" },
      long: { id: "long", name: "a very long tag name that takes a full row" },
      hidden: { id: "hidden", name: "hidden", hidden: true },
    } as unknown as Record<string, TagEntity>;
    const tagIds = ["short", "long", "hidden", "missing", "short"];
    expect(
      heights({
        tags: [
          { type: "selector", tag_ids: tagIds },
          { tagEntitiesById: tags },
        ],
        tagsMobile: [
          { type: "selector", tag_ids: tagIds },
          { tagEntitiesById: tags, viewportWidthPx: 400 },
        ],
        tagsLoading: [
          { type: "selector", tag_ids: tagIds },
          { tagEntitiesById: tags, isLoadingTags: true, cardWidthPx: 120 },
        ],
        tagsFromCache: [
          { type: "image", tag_ids: [] },
          {
            userId: "user-1",
            tagEntitiesById: tags,
            contentEntitiesById: {
              "entity-1": { id: "entity-1", tag_ids: ["short"] },
            } as unknown as GridCardHeightModelContext["contentEntitiesById"],
          },
        ],
        tagsStreamed: [
          { type: "image", tag_ids: ["short"], hasStreamedBrowseDetails: true },
          { userId: "user-1" },
        ],
        tagsHidden: [
          { type: "selector", tag_ids: tagIds },
          { tagEntitiesById: tags, hideMetadataFooter: true },
        ],
        autoTagging: [{ type: "selector" }, { isAutoTagging: true }],
        autoTaggingFailed: [
          { type: "selector" },
          { hasAutoTaggingFailure: true },
        ],
        relevance: [{ type: "selector", relevanceScore: 0.5 }],
        pendingSearchEntry: [
          {
            type: "selector",
            fakeType: "pending-search-entry",
            pendingSearchEntryDisplay: "entity",
          },
        ],
        datePill: [{ type: "web", created_at: PUBLISHED_AT }],
        datePillMobile: [
          { type: "web", created_at: PUBLISHED_AT, description: LONG_TEXT },
          { viewportWidthPx: 400 },
        ],
        datePillUnsaved: [
          { type: "web", created_at: PUBLISHED_AT, unsaved: true },
        ],
      }),
    ).toMatchInlineSnapshot(`
      {
        "autoTagging": {
          "heightPx": 206,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "autoTaggingFailed": {
          "heightPx": 206,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "datePill": {
          "heightPx": 80,
          "kind": "exact",
        },
        "datePillMobile": {
          "heightPx": 282,
          "kind": "exact",
        },
        "datePillUnsaved": {
          "heightPx": 50,
          "kind": "exact",
        },
        "pendingSearchEntry": {
          "heightPx": 206,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "relevance": {
          "heightPx": 206,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "tags": {
          "heightPx": 262,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "tagsFromCache": {
          "heightPx": 260,
          "kind": "exact",
        },
        "tagsHidden": {
          "heightPx": 166,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "tagsLoading": {
          "heightPx": 290,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "tagsMobile": {
          "heightPx": 262,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "tagsStreamed": {
          "heightPx": 260,
          "kind": "exact",
        },
      }
    `);
  });
});
