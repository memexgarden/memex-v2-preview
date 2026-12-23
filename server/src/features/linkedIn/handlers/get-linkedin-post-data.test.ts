import { describe, expect, it } from "vitest";
import {
  LINKEDIN_DIMA_DURAH_POST_URL,
  LINKEDIN_DIMA_DURAH_PROFILE_REQUEST_URL,
  LINKEDIN_IVO_BETKE_VIDEO_POST_URL,
  LINKEDIN_SHAWN_CHAUHAN_NO_QUOTE_POST_URL,
  LINKEDIN_XUELAI_ROBIN_WANG_QUOTED_POST_URL,
  LINKEDIN_XUELAI_ROBIN_WANG_QUOTE_POST_URL,
  loadLinkedInDimaDurahPostHtmlFixture,
  loadLinkedInDimaDurahProfileHtmlFixture,
  loadLinkedInIvoBetkeVideoObjectHtmlFixture,
  loadLinkedInMissingSocialMediaPostingHtmlFixture,
  loadLinkedInShawnChauhanNoQuoteHtmlFixture,
  loadLinkedInUnavailableHtmlFixture,
  loadLinkedInXuelaiRobinWangQuoteHtmlFixture,
} from "../testing/fixtures";
import { LinkedInPublicPostFetchError } from "../types";
import {
  extractLinkedInPostSaveDataFromHtml,
  extractLinkedInProfileSaveDataFromHtml,
} from "./get-linkedin-post-data";

function failureReason(read: () => unknown): string {
  try {
    read();
  } catch (error) {
    if (error instanceof LinkedInPublicPostFetchError) {
      return error.reason;
    }
    throw error;
  }
  throw new Error("The read did not fail");
}

function readPost(html: string, url = LINKEDIN_DIMA_DURAH_POST_URL) {
  return extractLinkedInPostSaveDataFromHtml({ url, html });
}

function jsonLdPage(...values: unknown[]): string {
  return values
    .map(
      (value) =>
        `<script type="application/ld+json">${
          typeof value === "string" ? value : JSON.stringify(value)
        }</script>`,
    )
    .join("\n");
}

describe("LinkedIn public post HTML", () => {
  it("reads the post, the author profile and the media of a public page", () => {
    const { entity, profile, quotedPostUrl } = readPost(
      loadLinkedInDimaDurahPostHtmlFixture(),
    );

    expect(quotedPostUrl).toBeUndefined();
    expect(profile).toMatchInlineSnapshot(`
      {
        "author_avatar_url": "https://media.licdn.com/dms/image/v2/D4D03AQGJQEoGJ4t8mg/profile-displayphoto-scale_200_200/B4DZw8v1LKI4AY-/0/1770545698376?e=2147483647&v=beta&t=6GD_aCEfYKVHZ_ugFa3QxOhBxvmANnBQqzRi0QYI2xA",
        "author_handle": "dima-durah",
        "author_id": "https://www.linkedin.com/in/dima-durah",
        "author_name": "Dima Durah",
        "external_id": "https://www.linkedin.com/in/dima-durah",
        "follower_count": 3062,
        "media": [
          {
            "original_url": "https://media.licdn.com/dms/image/v2/D4D03AQGJQEoGJ4t8mg/profile-displayphoto-scale_200_200/B4DZw8v1LKI4AY-/0/1770545698376?e=2147483647&v=beta&t=6GD_aCEfYKVHZ_ugFa3QxOhBxvmANnBQqzRi0QYI2xA",
            "type": "avatar",
          },
        ],
        "title": "Dima Durah",
        "type": "linkedinProfile",
        "url": "https://www.linkedin.com/in/dima-durah",
      }
    `);
    expect({
      ...entity,
      text: undefined,
      article_body: undefined,
    }).toMatchInlineSnapshot(`
      {
        "article_body": undefined,
        "author_avatar_url": "https://media.licdn.com/dms/image/v2/D4D03AQGJQEoGJ4t8mg/profile-displayphoto-scale_200_200/B4DZw8v1LKI4AY-/0/1770545698376?e=2147483647&v=beta&t=6GD_aCEfYKVHZ_ugFa3QxOhBxvmANnBQqzRi0QYI2xA",
        "author_follower_count": 3062,
        "author_handle": "dima-durah",
        "author_id": "https://www.linkedin.com/in/dima-durah",
        "author_name": "Dima Durah",
        "author_url": "https://www.linkedin.com/in/dima-durah",
        "computed": {
          "comment_count": 3,
          "interaction_statistic": [
            {
              "@type": "InteractionCounter",
              "interactionType": "http://schema.org/LikeAction",
              "userInteractionCount": 10,
            },
            {
              "@type": "InteractionCounter",
              "interactionType": "https://schema.org/CommentAction",
              "userInteractionCount": 3,
            },
          ],
          "source": "linkedin-public-json-ld",
        },
        "external_id": "linkedIn:https://www.linkedin.com/posts/dima-durah_people-love-signing-up-for-new-ai-products-activity-7473715027884064768-7F_R",
        "headline": "People love signing up for new AI products.",
        "media": [
          {
            "original_url": "https://media.licdn.com/dms/image/v2/D4D22AQEfOwC1HpBUig/feedshare-shrink_800/B4DZ7f4DkVI4Ag-/0/1781872487465?e=2147483647&v=beta&t=QL4tCey1cur4zflTlP7QYwlGLorAxXY66uw70mccvJs",
            "type": "image",
          },
        ],
        "og_description": "People love signing up for new AI products. Using them? That's a different story. At Tendem by Toloka, we watched this pattern play out every day.",
        "published_at": 1781872517540,
        "text": undefined,
        "title": "People love signing up for new AI products.",
        "type": "linkedin",
        "url": "https://www.linkedin.com/posts/dima-durah_people-love-signing-up-for-new-ai-products-share-7473715024612507648-4ylt",
      }
    `);
    expect(entity.text).toBe(entity.article_body);
    expect(entity.text).toContain("Activation rate (sign up to usage)");
  });

  it("reads a video post that has only a VideoObject", () => {
    const { entity, profile } = readPost(
      loadLinkedInIvoBetkeVideoObjectHtmlFixture(),
      LINKEDIN_IVO_BETKE_VIDEO_POST_URL,
    );

    expect({ entity, profile }).toMatchInlineSnapshot(`
      {
        "entity": {
          "article_body": "S01E02 of I Attract Miracles is live! Listen to Jason M. and me talking about zero knowledge proof machine learning.",
          "author_follower_count": 15321,
          "author_handle": "ibetke",
          "author_id": "https://www.linkedin.com/in/ibetke",
          "author_name": "Ivo Betke",
          "author_url": "https://www.linkedin.com/in/ibetke",
          "computed": {
            "interaction_statistic": [
              {
                "@type": "InteractionCounter",
                "interactionType": "http://schema.org/LikeAction",
                "userInteractionCount": 2,
              },
              {
                "@type": "InteractionCounter",
                "interactionType": "https://schema.org/CommentAction",
                "userInteractionCount": 0,
              },
            ],
            "source": "linkedin-public-json-ld",
          },
          "external_id": "linkedIn:7476013942478147584",
          "headline": "S01E02 of I Attract Miracles is live!",
          "media": [
            {
              "original_url": "https://dms.licdn.com/playlist/vid/v2/D4E05AQE-p-gfB8Vwnw/mp4-720p-30fp-crf28/B4EZ7_t_67IkB8-/0/1782406714095?e=2147483647&v=beta&t=video-token",
              "thumbnail": {
                "original_url": "https://media.licdn.com/dms/image/v2/D4E05AQE-p-gfB8Vwnw/videocover-high/B4EZ7_t_67IkBM-/0/1782406711124?e=2147483647&v=beta&t=thumbnail-token",
                "type": "image",
              },
              "type": "video",
            },
          ],
          "og_description": "S01E02 of I Attract Miracles is live! Listen to Jason M. and me talking about zero knowledge proof machine learning.",
          "published_at": 1782420621481,
          "text": "S01E02 of I Attract Miracles is live! Listen to Jason M. and me talking about zero knowledge proof machine learning.",
          "title": "S01E02 of I Attract Miracles is live!",
          "type": "linkedin",
          "url": "https://www.linkedin.com/feed/update/urn:li:ugcPost:7476013941580533760/",
        },
        "profile": {
          "author_handle": "ibetke",
          "author_id": "https://www.linkedin.com/in/ibetke",
          "author_name": "Ivo Betke",
          "external_id": "https://www.linkedin.com/in/ibetke",
          "follower_count": 15321,
          "title": "Ivo Betke",
          "type": "linkedinProfile",
          "url": "https://www.linkedin.com/in/ibetke",
        },
      }
    `);
  });

  it("finds the quoted post of a captured page and ignores the related posts", () => {
    const quote = readPost(
      loadLinkedInXuelaiRobinWangQuoteHtmlFixture(),
      LINKEDIN_XUELAI_ROBIN_WANG_QUOTE_POST_URL,
    );
    const noQuote = readPost(
      loadLinkedInShawnChauhanNoQuoteHtmlFixture(),
      LINKEDIN_SHAWN_CHAUHAN_NO_QUOTE_POST_URL,
    );

    expect(quote.quotedPostUrl).toBe(
      LINKEDIN_XUELAI_ROBIN_WANG_QUOTED_POST_URL,
    );
    expect(noQuote.quotedPostUrl).toBeUndefined();
    expect(
      [quote, noQuote].map(({ entity }) => ({
        external_id: entity.external_id,
        author: entity.author_handle,
        followers: entity.author_follower_count,
        published_at: entity.published_at,
        media: entity.media?.map((entry) => entry.type),
        text: entity.text.slice(0, 40),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "author": "xuelai-robin-wang-bb61b378",
          "external_id": "linkedIn:https://www.linkedin.com/posts/xuelai-robin-wang-bb61b378_agentx-multi-agent-and-eval-framework-activity-7474903468013703168-JsH7",
          "followers": 3079,
          "media": [
            "image",
          ],
          "published_at": 1782155863749,
          "text": "Today, we are launching our Evaluation F",
        },
        {
          "author": "shawn-chauhan",
          "external_id": "linkedIn:https://www.linkedin.com/posts/shawn-chauhan_a-team-of-cheap-ai-models-just-matched-a-activity-7475148172953157632-_8eK",
          "followers": 5669,
          "media": [
            "image",
          ],
          "published_at": 1782214205951,
          "text": "A team of cheap AI models just matched a",
        },
      ]
    `);
  });

  it("finds a quoted post in a mini update but not a link to the post itself", () => {
    const miniUpdate = (activityId: string) =>
      `${loadLinkedInDimaDurahPostHtmlFixture()}
      <a class="update-components-mini-update-v2__link-to-details-page" href="/feed/update/urn:li:activity:${activityId}/">`;

    expect(
      readPost(miniUpdate("7474739366062448640")).quotedPostUrl,
    ).toMatchInlineSnapshot(
      `"https://www.linkedin.com/feed/update/urn:li:activity:7474739366062448640/"`,
    );
    expect(readPost(miniUpdate("7473715027884064768")).quotedPostUrl).toBe(
      undefined,
    );
  });

  it("skips a malformed block, decodes a fallback identity and removes duplicate media", () => {
    const { entity, profile } = readPost(
      `<meta content='Ben &amp; Co &quot;news&quot;' name="description">
      ${jsonLdPage("{broken", {
        "@graph": [
          { "@type": "WebPage" },
          {
            "@type": ["Article", "SocialMediaPosting"],
            text: "One two three four five six seven eight nine ten eleven twelve thirteen",
            dateCreated: "2026-01-02T03:04:05.000Z",
            commentCount: "1,204",
            publisher: [{ name: "Ben Co", "@id": "/company/ben-co?trk=x" }],
            image: ["/a.png", { contentUrl: "/a.png" }, { url: "/b.png" }],
            video: { contentUrl: "/v.mp4", thumbnailUrl: "/v.png" },
          },
        ],
      })}`,
      "https://www.linkedin.com/posts/ben-co_x-activity-7473715027884064768-7F_R?trk=feed#top",
    );

    expect({ entity, profile }).toMatchInlineSnapshot(`
      {
        "entity": {
          "article_body": "One two three four five six seven eight nine ten eleven twelve thirteen",
          "author_handle": "ben-co",
          "author_id": "/company/ben-co?trk=x",
          "author_name": "Ben Co",
          "author_url": "https://www.linkedin.com/company/ben-co",
          "computed": {
            "comment_count": 1204,
            "source": "linkedin-public-json-ld",
          },
          "external_id": "linkedIn:7473715027884064768",
          "headline": "One two three four five six seven eight nine ten eleven twelve",
          "media": [
            {
              "original_url": "https://www.linkedin.com/a.png",
              "type": "image",
            },
            {
              "original_url": "https://www.linkedin.com/b.png",
              "type": "image",
            },
          ],
          "og_description": "Ben & Co "news"",
          "published_at": 1767323045000,
          "text": "One two three four five six seven eight nine ten eleven twelve thirteen",
          "title": "One two three four five six seven eight nine ten eleven twelve",
          "type": "linkedin",
          "url": "https://www.linkedin.com/posts/ben-co_x-activity-7473715027884064768-7F_R?trk=feed",
        },
        "profile": {
          "author_handle": "ben-co",
          "author_id": "/company/ben-co?trk=x",
          "author_name": "Ben Co",
          "external_id": "https://www.linkedin.com/company/ben-co",
          "title": "Ben Co",
          "type": "linkedinProfile",
          "url": "https://www.linkedin.com/company/ben-co",
        },
      }
    `);
  });

  it("gives the reason for each unreadable page", () => {
    const posting = { "@type": "SocialMediaPosting", headline: "No body" };

    expect({
      empty: failureReason(() => readPost("  ")),
      unavailable: failureReason(() =>
        readPost(loadLinkedInUnavailableHtmlFixture()),
      ),
      noJsonLd: failureReason(() => readPost("<p>Sign in</p>")),
      malformed: failureReason(() => readPost(jsonLdPage("{broken"))),
      noPosting: failureReason(() =>
        readPost(loadLinkedInMissingSocialMediaPostingHtmlFixture()),
      ),
      noPostingUnavailable: failureReason(() =>
        readPost(
          `${jsonLdPage({ "@type": "WebPage" })}<p>This page doesn't exist</p>`,
        ),
      ),
      noBody: failureReason(() => readPost(jsonLdPage(posting))),
    }).toMatchInlineSnapshot(`
      {
        "empty": "empty-response",
        "malformed": "malformed-json-ld",
        "noBody": "missing-article-body",
        "noJsonLd": "missing-json-ld",
        "noPosting": "missing-social-media-posting",
        "noPostingUnavailable": "unavailable-marker",
        "unavailable": "unavailable-marker",
      }
    `);
  });
});

describe("LinkedIn public profile HTML", () => {
  it("reads the profile of a public page", () => {
    expect(
      extractLinkedInProfileSaveDataFromHtml({
        url: LINKEDIN_DIMA_DURAH_PROFILE_REQUEST_URL,
        html: loadLinkedInDimaDurahProfileHtmlFixture(),
      }),
    ).toMatchInlineSnapshot(`
      {
        "author_avatar_url": "https://media.licdn.com/dms/image/v2/D4D03AQE2kZhn-QEucQ/profile-displayphoto-scale_200_200/B4DaBUUsuXIQAc-/0/1788121108754?e=2147483647&v=beta&t=A3Ur8qDWKKsqGHSrCWEQB9QFaXPNRx43835mH0x9QyI",
        "author_handle": "dima-durah",
        "author_id": "https://www.linkedin.com/in/dima-durah",
        "author_name": "Dima D.",
        "description": "2x founder, ex-journalist, longtime frontier-tech operator. I turn complex ideas into…",
        "external_id": "https://www.linkedin.com/in/dima-durah",
        "follower_count": 3148,
        "media": [
          {
            "original_url": "https://media.licdn.com/dms/image/v2/D4D03AQE2kZhn-QEucQ/profile-displayphoto-scale_200_200/B4DaBUUsuXIQAc-/0/1788121108754?e=2147483647&v=beta&t=A3Ur8qDWKKsqGHSrCWEQB9QFaXPNRx43835mH0x9QyI",
            "type": "avatar",
          },
        ],
        "title": "Dima D.",
        "type": "linkedinProfile",
        "url": "https://www.linkedin.com/in/dima-durah",
      }
    `);
  });

  it("gives the reason for each unreadable profile", () => {
    const read = (html: string) =>
      failureReason(() =>
        extractLinkedInProfileSaveDataFromHtml({
          url: LINKEDIN_DIMA_DURAH_PROFILE_REQUEST_URL,
          html,
        }),
      );

    expect({
      empty: read(""),
      unavailable: read(loadLinkedInUnavailableHtmlFixture()),
      malformed: read(jsonLdPage("{broken")),
      noPerson: read(loadLinkedInMissingSocialMediaPostingHtmlFixture()),
      noName: read(jsonLdPage({ "@type": "Person" })),
    }).toMatchInlineSnapshot(`
      {
        "empty": "empty-response",
        "malformed": "malformed-json-ld",
        "noName": "missing-social-media-posting",
        "noPerson": "missing-social-media-posting",
        "unavailable": "unavailable-marker",
      }
    `);
  });
});
