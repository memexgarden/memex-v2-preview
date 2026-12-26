import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ReferencesByResultId } from "@app/common/features/cloud-functions/services/types";
import { describe, expect, test, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import {
  post,
  segment,
  videoMedia,
} from "../indexing/shared/test-canonical-chunks";
import { buildLlmReadySearchOutput } from "./build-llm-search-output";

type Entity = { id: string; type: string } & Record<string, unknown>;

const CREATED = "2026-01-02T03:04:05.000Z";
const text = (value: string) => ({ type: "text", text: value });
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
const doc = (...content: unknown[]) => ({ type: "doc", content });

const page: Entity = {
  id: "page",
  type: "web",
  url: "https://example.com/bread",
  title: "All about bread",
  created_at: CREATED,
  html: `<html><body><article>
    <h2>The dough</h2>
    <p>${"Mix the flour and the water with a spoon. ".repeat(8)}</p>
    <h3>The rest</h3>
    <blockquote>${"Wait one day before you bake the loaf. ".repeat(8)}</blockquote>
    <pre><code>bake --hot</code></pre>
  </article></body></html>`,
};

/** The output for `results`. `library` holds the entities that they refer to. */
async function build({
  results,
  library = [],
  references = {},
  fetchTranscript = async () => undefined,
  signal,
}: {
  results: Entity[];
  library?: Entity[];
  references?: Record<string, (string | { id: string; type: "reply" })[]>;
  fetchTranscript?: (videoId: string) => Promise<unknown>;
  signal?: AbortSignal;
}) {
  const all = [...results, ...library] as unknown as ContentEntity[];
  const output = await buildLlmReadySearchOutput({
    deps: {
      request: new Request("https://api.test/search", { signal }),
      storage: { search: {} },
      services: {
        runtimeConfig: {},
        youtubeTranscripts: {
          fetchTranscript: (videoId: string) =>
            attempt(() => fetchTranscript(videoId)),
        },
      },
    } as unknown as FunctionHandlerDeps,
    userId: "user",
    results: all.slice(0, results.length),
    entityById: new Map(all.map((entity) => [entity.id, entity])),
    referencesByResultId: Object.fromEntries(
      Object.entries(references).map(([id, contentEntityIds]) => [
        id,
        { contentEntityIds, tagIds: [] },
      ]),
    ) as ReferencesByResultId,
    meta: {
      offset: 0,
      limit: 10,
      returnedCount: results.length,
      rerankApplied: false,
      usageMicrosCharged: 0,
    },
  });
  return output.results;
}

describe("the content of a result", () => {
  test("a web page is Markdown", async () => {
    expect(await build({ results: [page] })).toMatchInlineSnapshot(`
      [
        {
          "contentEntityId": "page",
          "createdAt": "2026-01-02T03:04:05.000Z",
          "text": "All about bread

      Title: All about bread
      Section: The dough

      Mix the flour and the water with a spoon. Mix the flour and the water with a spoon. Mix the flour and the water with a spoon. Mix the flour and the water with a spoon. Mix the flour and the water with a spoon. Mix the flour and the water with a spoon. Mix the flour and the water with a spoon. Mix the flour and the water with a spoon.

      > Title: All about bread
      > Section: The dough > The rest
      > 
      > Wait one day before you bake the loaf. Wait one day before you bake the loaf. Wait one day before you bake the loaf. Wait one day before you bake the loaf. Wait one day before you bake the loaf. Wait one day before you bake the loaf. Wait one day before you bake the loaf. Wait one day before you bake the loaf.
      > 
      > bake --hot",
          "title": "All about bread",
          "type": "web",
          "url": "https://example.com/bread",
        },
      ]
    `);
  });

  test("a post has its text, its images and its transcripts", async () => {
    expect(
      await build({
        results: [
          {
            ...post,
            id: "post",
            type: "twitter",
            url: "https://x.com/adabakes/status/1",
            created_at: Date.parse(CREATED),
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      [
        {
          "contentEntityId": "post",
          "createdAt": "2026-01-02T03:04:05.000Z",
          "media": [
            {
              "assetUrls": [
                "https://example.com/bread.jpg",
              ],
              "imageDescription": "A loaf on a table",
              "type": "image",
            },
            {
              "transcriptChunks": [
                "Flour the bench.",
                "Now fold it.",
                "Then wait.",
              ],
              "type": "video",
            },
          ],
          "text": "Author: Ada Baker (@adabakes)

      My first sourdough

      Author: Ada Baker (@adabakes)
      Post: My first sourdough

      How to shape a loaf",
          "type": "twitter",
          "url": "https://x.com/adabakes/status/1",
        },
      ]
    `);
  });

  test("a post with two videos keeps each transcript with its video", async () => {
    const [result] = await build({
      results: [
        {
          id: "post",
          type: "facebook",
          url: "https://facebook.com/1",
          text: "Two videos",
          media: [
            videoMedia,
            {
              type: "video",
              original_url: "https://example.com/2.mp4",
              transcript: {
                en: [
                  segment("Do you like rye?", 0, "0"),
                  segment("I do.", 10, "1"),
                  segment("Very much.", 12, "1"),
                ],
                speakerIds: {
                  "0": { candidates: [{ name: " " }, { name: "Ada" }] },
                  "1": { candidates: [] },
                },
              },
            },
            { type: "video", original_url: "https://example.com/3.mp4" },
          ],
        },
      ],
    });

    expect(result.media).toMatchInlineSnapshot(`
      [
        {
          "transcriptChunks": [
            "Flour the bench.",
            "Now fold it.",
            "Then wait.",
          ],
          "type": "video",
        },
        {
          "transcriptChunks": [
            "Ada: Do you like rye?",
            "I do.",
            "Very much.",
          ],
          "type": "video",
        },
      ]
    `);
  });

  test("the description of an image comes from the analysis of the post", async () => {
    const [result] = await build({
      results: [
        {
          id: "post",
          type: "instagram",
          url: "https://instagram.com/p/1",
          media: [{ type: "image", original_url: "https://Example.com/A.jpg" }],
          image_analysis: {
            "https://example.com/a.jpg": { description: " A dark crust " },
          },
        },
      ],
    });

    expect(result.media).toEqual([
      {
        type: "image",
        imageDescription: "A dark crust",
        assetUrls: ["https://Example.com/A.jpg"],
      },
    ]);
  });

  test("a saved image has its description and address", async () => {
    expect(
      await build({
        results: [
          {
            id: "image",
            type: "image",
            url: "https://example.com/bread.jpg",
            original_url: "https://example.com/bread.jpg",
            image_description: "A loaf on a table",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      [
        {
          "contentEntityId": "image",
          "createdAt": null,
          "media": [
            {
              "assetUrls": [
                "https://example.com/bread.jpg",
              ],
              "imageDescription": "A loaf on a table",
              "type": "image",
            },
          ],
          "text": "A loaf on a table",
          "type": "image",
          "url": "https://example.com/bread.jpg",
        },
      ]
    `);
  });

  test("a YouTube video without a stored transcript gets one from the service", async () => {
    const requested: string[] = [];
    const [result] = await build({
      results: [
        {
          id: "video",
          type: "youtube",
          external_id: " abc ",
          url: "https://youtube.com/watch?v=abc",
          title: "Shape a loaf",
          media: [{ type: "youtube", original_url: "https://youtu.be/abc" }],
        },
      ],
      fetchTranscript: async (videoId) => {
        requested.push(videoId);
        return [segment("Flour the bench.", 0), segment("Now fold it.", 30)];
      },
    });

    expect(requested).toEqual(["abc"]);
    expect(result.media).toEqual([
      {
        type: "youtube",
        transcriptChunks: ["Flour the bench.", "Now fold it."],
      },
    ]);
  });

  test("a reader that leaves during one transcript starts no next transcript", async () => {
    const requested: string[] = [];
    const answer = Promise.withResolvers<unknown>();
    const reader = new AbortController();
    const outcome = expect(
      build({
        results: ["abc", "def"].map((id) => ({
          id,
          type: "youtube",
          external_id: id,
          url: `https://youtube.com/watch?v=${id}`,
        })),
        fetchTranscript: (videoId) => {
          requested.push(videoId);
          return answer.promise;
        },
        signal: reader.signal,
      }),
    ).rejects.toThrow("Request cancelled");
    await vi.waitFor(() => expect(requested).toEqual(["abc"]));

    reader.abort();
    answer.resolve([segment("Flour the bench.", 0)]);

    await outcome;
    await new Promise((resolve) => setImmediate(resolve));
    expect(requested).toEqual(["abc"]);
  });

  test("a chat has its numbered messages", async () => {
    const [result] = await build({
      results: [
        {
          id: "chat",
          type: "chatThread",
          url: "https://memex.test/chat",
          messages: [
            { role: "user", content: { parts: [text("How long to knead?")] } },
            { role: "assistant", content: { parts: [text("Ten minutes.")] } },
          ],
        },
      ],
    });

    expect(result.text).toBe(
      "Message 1: How long to knead?\n\nMessage 2: Ten minutes.",
    );
  });

  test("a result without an address is left out", async () => {
    expect(
      await build({
        results: [{ id: "thing", type: "selector", text: "No source" }],
      }),
    ).toEqual([]);
  });
});

describe("the notes of a result", () => {
  const selector: Entity = {
    id: "selector",
    type: "selector",
    target_id: "video",
    selector_type: "timestamp",
    start_time: 65,
    end_time: 3725,
    text: "Fold &amp; wait",
  };
  const video: Entity = {
    id: "video",
    type: "youtube",
    external_id: "abc",
    url: "https://youtube.com/watch?v=abc",
    title: "Shape a loaf",
    description: "A baker\nshapes a loaf",
  };
  const note: Entity = {
    id: "note",
    type: "annotation",
    created_at: CREATED,
    text: "Try this",
    content: doc(
      paragraph(text("Try this"), { type: "hardBreak" }, text("today")),
      { type: "memex-reference", attrs: { selectorId: "selector" } },
      paragraph(text("Then compare with")),
      { type: "memex-reference", attrs: { contentId: "post" } },
    ),
  };
  const sourcePost: Entity = {
    id: "post",
    type: "linkedin",
    url: "https://linkedin.com/posts/1",
    text: "Rye &amp; wheat",
    title: "A post",
  };
  const reply: Entity = {
    id: "reply",
    type: "annotation",
    // The reply lost the address of its reference, so its own post is shown.
    content: doc(
      paragraph(text("It worked")),
      { type: "memex-reference" },
      {
        type: "memex-reference",
        attrs: { contentId: "removed" },
      },
    ),
  };
  const otherNote: Entity = { id: "other", type: "annotation", text: "Other" };
  const library = [selector, video, sourcePost, reply, otherNote];

  test("a note keeps the order of its words and its references", async () => {
    const [result] = await build({
      results: [note],
      library,
      references: {
        note: ["selector", "post", "other", { id: "reply", type: "reply" }],
        reply: ["post"],
      },
    });

    expect(result.url).toBe("https://youtube.com/watch?v=abc");
    expect(result.text).toMatchInlineSnapshot(`
      "annotation:
        blocks:
          - kind: commentary
            text: |
              Try this
              today
          - kind: reference
            type: "selector"
            selector_type: "timestamp"
            timestamp: "1:05-1:02:05"
            content: "Fold & wait"
            source_url: "https://youtube.com/watch?v=abc"
            source_title: "Shape a loaf"
            source_summary: |
              A baker
              shapes a loaf
          - kind: commentary
            text: |
              Then compare with
          - kind: reference
            type: "linkedin"
            url: "https://linkedin.com/posts/1"
            title: "A post"
            content: "Rye & wheat"
        replies:
          -
            annotation:
              blocks:
                - kind: commentary
                  text: |
                    It worked
                - kind: reference
                  type: "linkedin"
                  url: "https://linkedin.com/posts/1"
                  title: "A post"
                  content: "Rye & wheat""
    `);
    expect(
      Object.entries(result.references ?? {}).map(([url, { type }]) => [
        type,
        url,
      ]),
    ).toEqual([
      ["selector", "https://www.youtube.com/watch?v=abc&t=65"],
      ["linkedin", "https://linkedin.com/posts/1"],
    ]);
  });

  test("a page has its notes and the posts that share it", async () => {
    const [result] = await build({
      results: [page],
      library: [{ ...otherNote, id: "note" }, sourcePost],
      references: { page: ["note", "post", "missing"] },
    });

    expect(result.user_notes).toEqual([
      {
        type: "annotation",
        url: "https://example.com/bread",
        createdAt: null,
        text: `annotation:
  blocks:
    - kind: commentary
      text: |
        Other`,
      },
    ]);
    expect(result.references).toEqual({
      "https://linkedin.com/posts/1": {
        contentEntityId: "post",
        type: "linkedin",
        url: "https://linkedin.com/posts/1",
        createdAt: null,
        text: "Rye &amp; wheat",
      },
    });
  });

  test("a matching note goes to the result of its page", async () => {
    const results = await build({
      results: [{ ...otherNote, id: "note" }, page],
      references: { note: ["page"] },
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      contentEntityId: "page",
      user_notes: [{ type: "annotation", url: "https://example.com/bread" }],
    });
  });
});
