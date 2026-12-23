import { describe, expect, test } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { JSONContent } from "@app/common/features/core/types/tiptap-json-content";
import type { SearchResultEntity } from "@/features/search/types";
import {
  buildObsidianResultCardTransferData,
  formatDroppedMemexResultCardCodeBlock,
  getEditorPositionAfterInsertedText,
  hydrateResultCardEntitiesForCopy,
  parseMemexResultCardPayload,
} from "./result-card-format";

const runtimeConfig: ImageUrlRuntimeConfig = {
  isEmulator: false,
  publicOrigin: "https://memex.garden",
  apiBaseUrl: "https://memex.garden/api/v1",
  storageBaseUrl: "https://memex.garden/api/v1/storage",
  publicImageFunctionBaseUrl: "https://memex.garden/api/v1/functions",
  mediaBaseUrl: "https://memex.garden/media",
};

const entity = (value: Record<string, unknown>) =>
  value as unknown as SearchResultEntity & ContentEntity;

/** https://en.wikipedia.org/wiki/Memex */
const page = entity({
  id: "page",
  type: "web",
  title: "Memex",
  url: "https://en.wikipedia.org/wiki/Memex",
  tag_ids: ["tag", "deleted-tag"],
});

/** The first YouTube video, with the start of its captions. */
const video = entity({
  id: "video",
  external_id: "jNQXAC9IVRw",
  type: "youtube",
  title: "Me at the zoo",
  media: [
    {
      type: "video",
      transcript: {
        en: [
          { text: "All right, so here we are", offset: 1.2, duration: 2.1 },
          { text: "in front of the elephants", offset: 3.4, duration: 2 },
        ],
      },
    },
  ],
});

/** The first post on Twitter. */
const tweet = entity({
  id: "tweet",
  external_id: "20",
  type: "twitter",
  author_handle: "jack",
  text: "just setting up my twttr",
});

const videoMoment = entity({
  id: "moment",
  type: "selector",
  selector_type: "timestamp",
  target_id: "video",
  start_time: 1.2,
  end_time: 5.4,
});

const byId = (...entities: ContentEntity[]) =>
  Object.fromEntries(entities.map((item) => [item.id, item]));

function transfer(
  result: SearchResultEntity,
  options: {
    related?: ContentEntity[];
    references?: Record<string, string[]>;
    template?: string;
  } = {},
) {
  return buildObsidianResultCardTransferData(
    {
      entity: result,
      tagEntitiesById: {
        tag: { id: "tag", type: "tag", name: "hypertext" } as never,
      },
      contentEntitiesById: byId(...(options.related ?? [])),
      referencesByContentEntityId: Object.fromEntries(
        Object.entries(options.references ?? {}).map(([id, ids]) => [
          id,
          {
            contentEntityIds: ids.map((contentId) => ({ id: contentId })),
            tagIds: [],
          },
        ]),
      ) as never,
      ...(options.template
        ? {
            resultTemplateSettings: {
              [result.type]: { mode: "custom", template: options.template },
            },
          }
        : {}),
    },
    runtimeConfig,
  );
}

const paragraph = (...content: JSONContent[]): JSONContent => ({
  type: "paragraph",
  content,
});
const text = (value: string): JSONContent => ({ type: "text", text: value });

/** Renders a note through the `{{text}}` placeholder of a custom template. */
function renderNote(
  content: JSONContent[],
  related: ContentEntity[] = [],
  references: Record<string, string[]> = {},
) {
  return transfer(
    entity({
      id: "note",
      type: "annotation",
      content: { type: "doc", content },
    }),
    { related, references, template: "{{text}}" },
  ).markdown;
}

describe("card payload", () => {
  test("keeps the saved page, its known tags and its URL", () => {
    const data = transfer({
      ...page,
      searchChunkContext: { text: "matched" },
    } as never);
    expect(data.payload).toEqual({
      v: 1,
      kind: "memex-result-card",
      entity: page,
      tagEntities: [{ id: "tag", type: "tag", name: "hypertext" }],
    });
    expect(data.plainText).toBe(page.url);
    expect(data.markdown).toBe(data.codeBlock);
    expect(data.codeBlock.split("\n").at(0)).toBe("```memex-card");
    expect(
      parseMemexResultCardPayload(
        data.codeBlock.split("\n").slice(1, -1).join("\n"),
      ),
    ).toEqual(data.payload);
  });

  test("adds a quoted tweet found by its external id", () => {
    const { payload } = transfer(
      entity({ id: "reply", type: "twitter", quote_tweet: "20" }),
      { related: [tweet] },
    );
    expect(payload.relatedContentEntities).toEqual([
      { ...tweet, url: "https://x.com/jack/status/20" },
    ]);
  });

  test("shortens the page behind a related selector", () => {
    const note = entity({
      id: "note",
      type: "annotation",
      content: { type: "doc", content: [] },
    });
    const moment = entity({ ...videoMoment, target_entity: video });
    const { payload } = transfer(note, {
      related: [moment, page],
      references: { note: ["page", "moment"] },
    });
    expect(payload.relatedContentEntities?.[1]).toMatchObject({
      id: "moment",
      target_entity: {
        id: "video",
        type: "youtube",
        title: "Me at the zoo",
        url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
      },
    });
    expect(payload.relatedContentEntities?.[1]).not.toHaveProperty(
      "target_entity.media",
    );
  });

  test("leaves out the page of a selector that the note is about", () => {
    const { payload } = transfer(
      entity({
        id: "note",
        type: "annotation",
        content: { type: "doc", content: [] },
      }),
      {
        related: [entity({ ...videoMoment, target_entity: video }), video],
        references: { note: ["moment"] },
      },
    );
    expect(payload.relatedContentEntities?.[0]).not.toHaveProperty(
      "target_entity",
    );
  });

  test.each([
    ["an empty text", " "],
    ["broken JSON", "{"],
    ["another version", JSON.stringify({ v: 2, kind: "memex-result-card" })],
    [
      "an entity without a type",
      JSON.stringify({ v: 1, kind: "memex-result-card", entity: { id: "a" } }),
    ],
    [
      "a broken related entity",
      JSON.stringify({
        v: 1,
        kind: "memex-result-card",
        entity: page,
        relatedContentEntities: [{ id: "a" }],
      }),
    ],
  ])("refuses %s", (_name, source) => {
    expect(parseMemexResultCardPayload(source)).toBeNull();
  });
});

describe("custom templates", () => {
  test("fill the title, tags, share link and transcript", () => {
    expect(
      transfer(
        { ...video, tag_ids: ["tag"] },
        { template: "{{title}} {{tags}}\n{{share_url}}\n{{transcript}}" },
      ).markdown,
    ).toMatchInlineSnapshot(`
      "Me at the zoo #hypertext
      http://127.0.0.1:54321/read/video
      All right, so here we are in front of the elephants"
    `);
  });

  test("use the summary of the media when the entity has none", () => {
    const media = [{ type: "video", summary: { en: "At the San Diego Zoo" } }];
    const template = "{{summary}}";
    expect(transfer(entity({ ...video, media }), { template }).markdown).toBe(
      "At the San Diego Zoo",
    );
    expect(
      transfer(entity({ ...video, media, summary: " Elephants " }), {
        template,
      }).plainText,
    ).toBe("Elephants");
  });
});

describe("notes as Markdown", () => {
  test("keeps headings, line breaks and nested lists", () => {
    const item = (...content: JSONContent[]): JSONContent => ({
      type: "listItem",
      content,
    });
    expect(
      renderNote([
        { type: "heading", attrs: { level: 2 }, content: [text("Memex")] },
        paragraph(text("As We May Think"), { type: "hardBreak" }, text("1945")),
        paragraph(),
        paragraph(),
        {
          type: "bulletList",
          content: [
            item(paragraph(text("trails")), {
              type: "orderedList",
              content: [item(paragraph(text("links")))],
            }),
            item(paragraph(text("microfilm"))),
          ],
        },
      ]),
    ).toMatchInlineSnapshot(`
      "## Memex

      As We May Think
      1945

      * trails1. links
      * microfilm"
    `);
  });

  test("links a reference inline and as a block", () => {
    const attrs = { contentId: "page" };
    expect(
      renderNote(
        [
          paragraph(text("See "), { type: "memex-reference", attrs }),
          { type: "memex-block-reference", attrs },
          { type: "memex-reference", attrs },
          paragraph(text("end")),
        ],
        [page],
      ),
    ).toMatchInlineSnapshot(`
      "See [Memex](https://en.wikipedia.org/wiki/Memex)

      [Memex](https://en.wikipedia.org/wiki/Memex)

      [Memex](https://en.wikipedia.org/wiki/Memex)

      end"
    `);
  });

  test("links both ends of a video moment", () => {
    expect(
      renderNote(
        [paragraph({ type: "mention", attrs: { selectorId: "moment" } })],
        [videoMoment, video],
      ),
    ).toMatchInlineSnapshot(
      `"[00:01](https://www.youtube.com/watch?v=jNQXAC9IVRw&t=1) - [00:05](https://www.youtube.com/watch?v=jNQXAC9IVRw&t=5)"`,
    );
  });

  test("labels a moment without an end with its time", () => {
    expect(
      renderNote(
        [paragraph({ type: "mention", attrs: { selector_id: "moment" } })],
        [entity({ ...videoMoment, end_time: undefined }), video],
      ),
    ).toMatchInlineSnapshot(
      `"[Me at the zoo (00:01)](https://www.youtube.com/watch?v=jNQXAC9IVRw&t=1)"`,
    );
  });

  test("uses the attributes of a reference that is not loaded", () => {
    const reference = (attrs: Record<string, unknown>) =>
      renderNote([paragraph({ type: "memex-inline-reference", attrs })]);
    expect(
      reference({
        contentId: "unknown",
        title: "Memex [1945]",
        url: "https://en.wikipedia.org/wiki/Hypertext_(disambiguation)",
        startTime: 5,
        endTime: 65,
      }),
    ).toMatchInlineSnapshot(
      `"[Memex \\[1945\\] (00:05–01:05)](https://en.wikipedia.org/wiki/Hypertext_(disambiguation\\))"`,
    );
    expect(reference({ content_id: "unknown" })).toBe("unknown");
  });

  test("names a tweet by its author text", () => {
    expect(
      renderNote(
        [paragraph({ type: "mention", attrs: { contentId: "tweet" } })],
        [tweet],
      ),
    ).toMatchInlineSnapshot(
      `"[just setting up my twttr](https://x.com/jack/status/20)"`,
    );
  });
});

describe("fields loaded for a copy", () => {
  const trimmed = entity({
    ...video,
    media: [{ type: "video", transcript_ref: { hash: "a" } }],
  });

  test("asks for transcripts only when the template shows them", async () => {
    const requests: unknown[] = [];
    const withTranscript = entity({
      ...trimmed,
      media: [{ type: "video", transcript: {} }],
    });
    const hydrate = (template: string) =>
      hydrateResultCardEntitiesForCopy({
        entities: [withTranscript, page],
        resultTemplateSettings: { youtube: { mode: "custom", template } },
        loadEntities: async (request) => {
          requests.push(request);
          return request.contentIds.includes("page")
            ? [entity({ ...page, summary: "A proto-hypertext device" })]
            : [];
        },
      });
    expect(await hydrate("{{ metadata.transcript }}")).toEqual([
      withTranscript,
      { ...page, summary: "A proto-hypertext device" },
    ]);
    await hydrate("{{transcripts}}");
    expect(requests).toEqual([
      { contentIds: ["video"], fields: ["transcript", "fullMetadata"] },
      { contentIds: ["page"], fields: ["fullMetadata"] },
      { contentIds: ["video", "page"], fields: ["fullMetadata"] },
    ]);
  });
});

test("places the cursor after a dropped card", () => {
  const start = { line: 3, ch: 4 };
  expect(getEditorPositionAfterInsertedText(start, "ab")).toEqual({
    line: 3,
    ch: 6,
  });
  expect(
    getEditorPositionAfterInsertedText(
      start,
      formatDroppedMemexResultCardCodeBlock("```\n```\n"),
    ),
  ).toEqual({ line: 6, ch: 0 });
});
