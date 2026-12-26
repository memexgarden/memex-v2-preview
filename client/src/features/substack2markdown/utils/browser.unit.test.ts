import { describe, expect, test, vi } from "vitest";
import {
  parseSubstackFeed,
  scrapeSubstackArtifacts,
  verifySubstackFeedXml,
} from "./browser";

const PUBLICATION = "https://on.substack.com/";

/** From https://on.substack.com/feed on 2026-12-22, without the post bodies. */
const rssFeed = (...items: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss xmlns:dc="http://purl.org/dc/elements/1.1/" version="2.0"><channel><title><![CDATA[On Substack]]></title><link>https://on.substack.com</link><generator>Substack</generator>${items.join("")}</channel></rss>`;

const growthItem = `<item><title><![CDATA[The January lift: How to grow your Substack in the new year]]></title><description><![CDATA[The first weeks of the year bring more readers, writers, and creators to Substack.]]></description><link>https://on.substack.com/p/the-january-lift-how-to-grow-your</link><guid isPermaLink="false">https://on.substack.com/p/the-january-lift-how-to-grow-your</guid><pubDate>Thu, 17 Dec 2026 18:57:39 GMT</pubDate></item>`;
const agentsItem = `<item><title><![CDATA[Model Behavior: Azeem Azhar has a team of AI agents. He starts nearly every piece by hand anyway]]></title><link>https://on.substack.com/p/model-behavior-azeem-azhar-has-a</link><guid isPermaLink="false">https://on.substack.com/p/model-behavior-azeem-azhar-has-a</guid><dc:creator><![CDATA[Azeem Azhar]]></dc:creator><pubDate>Fri, 20 Nov 2026 18:03:09 GMT</pubDate></item>`;

/** From https://xkcd.com/atom.xml on 2026-12-22, with its newest entry. */
const atomFeed = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en"><title>xkcd.com</title><link href="https://xkcd.com/" rel="alternate"></link><id>https://xkcd.com/</id><updated>2026-12-21T00:00:00Z</updated><entry><title>Landing Rockets</title><link href="https://xkcd.com/3340/" rel="alternate"></link><updated>2026-12-21T00:00:00Z</updated><id>https://xkcd.com/3340/</id></entry></feed>`;

describe("feeds", () => {
  test("reads an RSS feed", () => {
    const feed = parseSubstackFeed(
      rssFeed(growthItem, agentsItem),
      `${PUBLICATION}archive`,
    );
    expect(feed).toMatchObject({
      publicationUrl: PUBLICATION,
      publicationTitle: "On Substack",
      generator: "Substack",
      items: [
        {
          url: "https://on.substack.com/p/the-january-lift-how-to-grow-your",
          title: "The January lift: How to grow your Substack in the new year",
          description:
            "The first weeks of the year bring more readers, writers, and creators to Substack.",
          publishedText: "2026-12-17T18:57:39.000Z",
          author: "",
          externalId:
            "https://on.substack.com/p/the-january-lift-how-to-grow-your",
        },
        { author: "Azeem Azhar", description: "" },
      ],
    });
  });

  test("reads a single entry of an Atom feed", () => {
    expect(parseSubstackFeed(atomFeed, "https://xkcd.com")).toMatchObject({
      publicationTitle: "xkcd.com",
      items: [
        {
          url: "https://xkcd.com/3340/",
          title: "Landing Rockets",
          publishedText: "2026-12-21T00:00:00.000Z",
          externalId: "https://xkcd.com/3340/",
        },
      ],
    });
  });

  test.each([
    ["a Substack feed", rssFeed(growthItem), PUBLICATION, { ok: true }],
    [
      "a feed without posts",
      rssFeed(),
      PUBLICATION,
      { ok: false, reason: "Substack feed contains no posts" },
    ],
    [
      "another feed",
      atomFeed,
      "https://xkcd.com",
      { ok: false, reason: "Feed does not look like a Substack publication" },
    ],
    [
      "a custom domain with post links",
      atomFeed.replaceAll("xkcd.com/3340", "xkcd.com/p/3340"),
      "https://xkcd.com",
      { ok: true },
    ],
  ])("verifies %s", (_name, xml, url, expected) => {
    expect(verifySubstackFeedXml(xml, url)).toMatchObject(expected);
  });
});

describe("post selection", () => {
  /** Answers with the given bodies and records the requested paths. */
  function createSite(pages: Record<string, string>) {
    const paths: string[] = [];
    const fetchImpl = (async (url: string) => {
      const path = url.replace(PUBLICATION, "/");
      paths.push(path);
      return pages[path]
        ? new Response(pages[path])
        : new Response("", { status: 404 });
    }) as typeof fetch;
    return { paths, fetchImpl };
  }

  test("takes the feed when the site has no sitemap", async () => {
    // on.substack.com itself answers 404 for its sitemap.
    const { paths, fetchImpl } = createSite({
      "/feed": rssFeed(growthItem, agentsItem),
      "/p/the-january-lift-how-to-grow-your": `<h2 class="paywall-title">Paid</h2>`,
      "/p/model-behavior-azeem-azhar-has-a": `<h1 class="post-title">Model Behavior: Azeem Azhar has a team of AI agents. He starts nearly every piece by hand anyway</h1><div class="available-content"><p>A behind-the-scenes tour of Exponential View’s tools</p></div>`,
    });
    const result = await scrapeSubstackArtifacts({
      url: PUBLICATION,
      fetchImpl,
    });
    expect(paths).toEqual([
      "/feed",
      "/sitemap.xml",
      "/feed",
      "/p/the-january-lift-how-to-grow-your",
      "/p/model-behavior-azeem-azhar-has-a",
    ]);
    expect(result).toMatchObject({
      mode: "backfill",
      totalUrls: 2,
      saved: 1,
      skipped: [{ reason: "premium_or_inaccessible" }],
      artifacts: [
        {
          title:
            "Model Behavior: Azeem Azhar has a team of AI agents. He starts nearly every piece by hand anyway",
          author: "Azeem Azhar",
          cleanedText: expect.stringContaining("A behind-the-scenes tour"),
        },
      ],
    });
  });

  test("takes only the newer posts of the feed", async () => {
    const { paths, fetchImpl } = createSite({
      "/feed": rssFeed(growthItem, agentsItem),
      "/p/the-january-lift-how-to-grow-your": "<p></p>",
    });
    const result = await scrapeSubstackArtifacts({
      url: PUBLICATION,
      since: "2026-12-10T00:00:00Z",
      fetchImpl,
    });
    expect(paths).toEqual([
      "/feed",
      "/feed",
      "/p/the-january-lift-how-to-grow-your",
    ]);
    expect(result).toMatchObject({
      mode: "delta",
      skipped: [{ reason: "extraction_failed" }],
    });
  });

  test("reads the posts of a sitemap index on the same site", async () => {
    const { paths, fetchImpl } = createSite({
      "/feed": rssFeed(),
      "/sitemap.xml": `<sitemapindex><sitemap><loc>https://on.substack.com/sitemap/2026</loc></sitemap><sitemap><loc>https://xkcd.com/sitemap</loc></sitemap></sitemapindex>`,
      "/sitemap/2026": `<urlset><url><loc>https://on.substack.com/p/the-january-lift-how-to-grow-your#comments</loc></url><url><loc>https://on.substack.com/about</loc></url></urlset>`,
      "/p/the-january-lift-how-to-grow-your": "<p></p>",
    });
    const result = await scrapeSubstackArtifacts({
      url: PUBLICATION,
      fetchImpl,
    });
    expect(paths.slice(1)).toEqual([
      "/sitemap.xml",
      "/sitemap/2026",
      "/p/the-january-lift-how-to-grow-your",
    ]);
    expect(result.totalUrls).toBe(1);
  });

  test("reads a rate-limited post again, up to five times", async () => {
    vi.useFakeTimers();
    try {
      const post = `${PUBLICATION}p/the-january-lift-how-to-grow-your`;
      const readPost = async (rateLimited: number) => {
        let reads = 0;
        const outcome = scrapeSubstackArtifacts({
          url: post,
          fetchImpl: (async (url: string) => {
            if (url !== post) return new Response(rssFeed(growthItem));
            reads += 1;
            return reads <= rateLimited
              ? new Response("", { status: 429 })
              : new Response(`<h2 class="paywall-title">Paid</h2>`);
          }) as typeof fetch,
        }).then(
          (result) => result.skipped.length,
          (error: Error) => error.message,
        );
        await vi.advanceTimersByTimeAsync(40_000);
        return { outcome: await outcome, reads };
      };

      await expect(readPost(4)).resolves.toEqual({ outcome: 1, reads: 5 });
      await expect(readPost(5)).resolves.toEqual({
        outcome: `HTTP 429 fetching ${post}`,
        reads: 5,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
