import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import {
  buildCanonicalChunkSpecsForIndexing,
  canonicalChunksToPendingEmbeddings,
} from "./canonical-chunks";
import {
  ASSET_ID,
  buildChunks,
  CONTENT_ID,
  describeChunks,
  post,
  segment,
  SOURCE_ID,
  videoMedia,
} from "./test-canonical-chunks";

describe("chunks of documents", () => {
  test("a web page has its title and a chunk for its description and for its text", async () => {
    expect(
      await describeChunks("web", {
        title: "Starter guide",
        url: "https://example.com/starter",
        description: "How to begin",
        full_text: "Mix flour and water. Wait one day.",
      }),
    ).toMatchInlineSnapshot(`
      [
        "title/title | title | Starter guide",
        "chunk/text_chunk | pageChunk | Title: Starter guide

      Description: How to begin | {"source_element_types":["paragraph"]}",
        "chunk/text_chunk | pageChunk | Title: Starter guide

      Mix flour and water. Wait one day. | {}",
      ]
    `);
  });

  test("a YouTube video has its description, its summary and its transcript", async () => {
    const video = {
      title: "Bread at home",
      channel_title: "Ada Bakes",
      description: "A recipe",
      media: [
        {
          type: "video",
          summary: { en: "Mix, fold, bake" },
          transcript: { en: [segment("Mix it.", 3600)] },
        },
      ],
    };
    expect(await describeChunks("youtube", video)).toMatchInlineSnapshot(`
      [
        "title/title | title | Bread at home",
        "description/description | description | Title: Bread at home
      Channel: Ada Bakes

      A recipe",
        "summary/summary | summary | Title: Bread at home
      Channel: Ada Bakes

      Mix, fold, bake",
        "video_transcript/transcript_chunk | transcriptSegment | Title: Bread at home
      Channel: Ada Bakes
      Time: 1:00:00-1:00:30

      Mix it. | 3600s to 3630s",
      ]
    `);
  });

  test("a book has its people, its description, its facts and its Kindle ids", async () => {
    expect(
      await describeChunks("audiobook", {
        title: "Bread",
        subtitle: "A history",
        authors: ["Ada Baker", " ", "Bo Miller"],
        narrators: ["Cy Reader"],
        categories: ["Food", "History"],
        description: "From grain to loaf",
        publisher: "Crust Press",
        kindle: { asin: "B000TEST" },
      }),
    ).toMatchInlineSnapshot(`
      [
        "title/title | title | Bread
      A history
      Ada Baker, Bo Miller
      Cy Reader",
        "description/description | description | Title: Bread
      Authors: Ada Baker, Bo Miller
      Narrators: Cy Reader

      From grain to loaf

      Food, History",
        "metadata/text_chunk | metadata | Title: Bread
      Authors: Ada Baker, Bo Miller
      Narrators: Cy Reader

      Crust Press
      Food, History",
        "kindle/text_chunk | kindle | Title: Bread
      Authors: Ada Baker, Bo Miller
      Narrators: Cy Reader

      B000TEST",
      ]
    `);
  });

  test("an image keeps its stored file, and its own asset is not its selector", async () => {
    const image = {
      id: CONTENT_ID,
      description: "A loaf on a table",
      source_title: "Starter guide",
      storage_path: "images/loaf.jpg",
      mime_type: "image/jpeg",
    };
    expect(await describeChunks("image", image)).toMatchInlineSnapshot(`
      [
        "imageDescription/image_description | imageDescription | Source: Starter guide

      A loaf on a table | {"storage_path":"images/loaf.jpg","mime_type":"image/jpeg"}",
      ]
    `);
    const [chunk] = await buildChunks("image", image);
    expect(chunk.selectorContentId).not.toBe(CONTENT_ID);
    expect(chunk.anchorText).toBe("A loaf on a table");
  });

  test("a type without its own rules has its embedding text as one chunk", async () => {
    expect(
      await describeChunks("transcribedMedia", {
        description: "Bread podcast",
      }),
    ).toMatchInlineSnapshot(`
      [
        "main/text_chunk | main | Bread podcast",
      ]
    `);
  });
});

describe("chunks of PDF files", () => {
  const marker = (attributes: string, text: string) =>
    `<memex_pdf_image ${attributes}>${text}</memex_pdf_image>`;

  test("the images of a page follow the text chunk of that page", async () => {
    const pages = [
      {
        page_number: 1,
        text: `${"Gluten forms a net. ".repeat(80)}${marker(
          `index="2" type="chart" source_ref="none"`,
          "A chart of rise time",
        )}`,
      },
      {
        page_number: 2,
        text: `${"Yeast makes gas. ".repeat(150)}${marker("", " ")}`,
      },
      { page_number: 3, text: marker("type='photo'", "A burnt crust") },
      { page_number: 4, text: null },
    ];
    const chunks = await buildChunks(
      "pdf",
      { title: "Dough science", abstract: "Why bread rises" },
      { getPdfDocumentPages: () => Effect.succeed(pages) },
    );
    expect(
      chunks.map(({ chunkRole, fieldKey, itemKey, text, metadata }) => ({
        chunk: [chunkRole, fieldKey, itemKey].filter(Boolean).join(" "),
        text: text.length > 90 ? `${text.slice(0, 90)}…` : text,
        metadata,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "chunk": "title title",
          "metadata": undefined,
          "text": "Dough science",
        },
        {
          "chunk": "summary abstract",
          "metadata": undefined,
          "text": "Title: Dough science

      Why bread rises",
        },
        {
          "chunk": "chunk pdfChunk",
          "metadata": {
            "charCount": 1599,
            "pageEnd": 1,
            "pageStart": 1,
            "tokenEstimate": 400,
          },
          "text": "Title: Dough science
      Pages: 1

      Gluten forms a net. Gluten forms a net. Gluten forms a net.…",
        },
        {
          "chunk": "imageDescription pdfImageDescription page-1-image-2",
          "metadata": {
            "image_description_source": "ocr_page_render",
            "media_index": 2,
            "pageEnd": 1,
            "pageStart": 1,
            "source_ref": "none",
            "visual_type": "chart",
          },
          "text": "Title: Dough science
      Pages: 1

      A chart of rise time",
        },
        {
          "chunk": "chunk pdfChunk",
          "metadata": {
            "charCount": 2549,
            "pageEnd": 2,
            "pageStart": 2,
            "tokenEstimate": 638,
          },
          "text": "Title: Dough science
      Pages: 2

      Yeast makes gas. Yeast makes gas. Yeast makes gas. Yeast ma…",
        },
        {
          "chunk": "imageDescription pdfImageDescription page-3-image-1",
          "metadata": {
            "image_description_source": "ocr_page_render",
            "media_index": 1,
            "pageEnd": 3,
            "pageStart": 3,
            "source_ref": "none",
            "visual_type": "photo",
          },
          "text": "Title: Dough science
      Pages: 3

      A burnt crust",
        },
      ]
    `);
  });

  test("the pages of the row win over the stored pages", async () => {
    expect(
      await describeChunks("pdf", {
        pages: [{ pageNumber: "7", text: "Knead for ten minutes." }],
      }),
    ).toMatchInlineSnapshot(`
      [
        "chunk/text_chunk | pdfChunk | Pages: 7

      Knead for ten minutes. | {"pageStart":7,"pageEnd":7,"charCount":22,"tokenEstimate":6}",
      ]
    `);
  });

  test("an image on a page of two text chunks comes one time", async () => {
    const chunks = await buildChunks("pdf", {
      pages: [
        {
          pageNumber: 1,
          text: [
            "Gluten forms a net. ".repeat(100),
            "Yeast makes gas. ".repeat(100),
            marker("", " "),
            marker(`source_ref="${ASSET_ID}"`, "A net of gluten"),
          ].join("\n\n"),
        },
      ],
    });
    expect(
      chunks.map(({ fieldKey, itemKey, metadata }) => [
        fieldKey,
        itemKey,
        metadata?.image_description_source,
      ]),
    ).toEqual([
      ["pdfChunk", undefined, undefined],
      ["pdfImageDescription", "page-1-image-1", "extracted_pdf_image"],
      ["pdfChunk", undefined, undefined],
    ]);
    expect(chunks[1].selectorContentId).toBe(ASSET_ID);
  });
});

describe("chunks of annotations", () => {
  const note = { text: "Try rye next\n====\nQuoted recipe" };

  test("name the title and the type of the first related content", async () => {
    const reads: string[][] = [];
    expect(
      await describeChunks("annotation", note, {
        getRelationshipsInvolvingContentEntity: () =>
          Effect.succeed([
            { source_id: SOURCE_ID, target_id: CONTENT_ID },
            { source_id: CONTENT_ID, target_id: ASSET_ID },
          ]),
        getContentEntitiesForSourceContext: (ids) => {
          reads.push(ids);
          return Effect.succeed([
            { id: ASSET_ID, type: "pdf", metadata: { title: "Not this one" } },
            {
              id: SOURCE_ID,
              type: "web",
              metadata: { title: " ", source_title: "Starter guide" },
            },
          ]);
        },
      }),
    ).toMatchInlineSnapshot(`
      [
        "text/text_chunk | text | Source: Starter guide
      Source type: Web page

      Try rye next",
        "reference/text_chunk | referenceChunk | Source: Starter guide
      Source type: Web page

      Quoted recipe",
      ]
    `);
    expect(reads).toEqual([[SOURCE_ID, ASSET_ID]]);
  });

  test("name the external id of a source without a title", async () => {
    const [chunk] = await buildChunks("annotation", note, {
      getRelationshipsInvolvingContentEntity: () =>
        Effect.succeed([{ source_id: CONTENT_ID, target_id: SOURCE_ID }]),
      getContentEntitiesForSourceContext: () =>
        Effect.succeed([
          { id: SOURCE_ID, type: "pdf", metadata: null, external_id: " abc " },
        ]),
    });
    expect(chunk.text).toBe("Source: abc\nSource type: PDF\n\nTry rye next");
  });

  test("have no source lines when nothing is related", async () => {
    expect(
      await describeChunks("annotation", note, {
        getRelationshipsInvolvingContentEntity: () => Effect.succeed([]),
      }),
    ).toMatchInlineSnapshot(`
      [
        "text/text_chunk | text | Try rye next",
        "reference/text_chunk | referenceChunk | Quoted recipe",
      ]
    `);
  });
});

describe("chunks of chats", () => {
  const messages = [
    {
      id: "m1",
      role: "user",
      content: { parts: [{ type: "text", text: "How long to proof?" }] },
      sequence: 4,
    },
    {
      id: "m2",
      role: "assistant",
      content: { parts: [{ type: "text", text: "Four hours." }] },
      sequence: 5,
    },
  ];

  test("count their messages apart from the title", async () => {
    const chunks = await buildChunks("chatThread", {
      title: "Proofing",
      messages,
    });
    expect(
      chunks.map(({ chunkRole, index, itemKey, text, metadata }) => ({
        chunkRole,
        index,
        itemKey,
        text,
        metadata,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "chunkRole": "title",
          "index": 0,
          "itemKey": undefined,
          "metadata": undefined,
          "text": "Proofing",
        },
        {
          "chunkRole": "message-m1",
          "index": 0,
          "itemKey": "message-seq-4",
          "metadata": {
            "message_id": "m1",
            "message_part_index": 0,
            "message_role": "user",
            "message_sequence": 4,
          },
          "text": "How long to proof?",
        },
        {
          "chunkRole": "message-m2",
          "index": 1,
          "itemKey": "message-seq-5",
          "metadata": {
            "message_id": "m2",
            "message_part_index": 0,
            "message_role": "assistant",
            "message_sequence": 5,
          },
          "text": "Four hours.",
        },
      ]
    `);
  });

  test("keep the id of a message when an earlier message goes away", async () => {
    const all = await buildChunks("chatThread", { messages });
    const last = await buildChunks("chatThread", {
      messages: messages.slice(1),
    });
    expect(last).toHaveLength(1);
    expect(last[0].searchChunkId).toBe(all[1].searchChunkId);
  });
});

describe("ids of chunks", () => {
  test("stay the same for the same content", async () => {
    const [first, second] = await Promise.all([
      buildChunks("twitter", post),
      buildChunks("twitter", post),
    ]);
    expect(first).toEqual(second);
    expect(new Set(first.map((chunk) => chunk.searchChunkId)).size).toBe(
      first.length,
    );
    expect(new Set(first.map((chunk) => chunk.selectorContentId)).size).toBe(
      first.length,
    );
    expect(first.map((chunk) => chunk.externalId)).toEqual(
      first.map(() => CONTENT_ID),
    );
  });

  test("an image description points at the asset of the image", async () => {
    const image = (await buildChunks("twitter", post)).find(
      (chunk) => chunk.selectorType === "image_description",
    );
    expect(image?.selectorContentId).toBe(ASSET_ID);
    expect(image?.metadata).not.toHaveProperty("asset_id");

    const [, oldImage] = await buildChunks("twitter", {
      ...post,
      media: [{ type: "image", asset_id: "old-1", description: "A loaf" }],
    });
    expect(oldImage.selectorType).toBe("image_description");
    expect(oldImage.selectorContentId).not.toBe("old-1");
  });

  test("use the external id, the address or the fingerprint of the content", async () => {
    const externalId = async (
      contentType: string,
      row: Record<string, unknown>,
    ) => (await buildChunks(contentType, row))[0].externalId;
    const page = { title: "Guide", url: "https://example.com/starter" };
    expect(await externalId("web", page)).toMatchInlineSnapshot(
      `"example.com--starter"`,
    );
    expect(await externalId("substack", page)).toBe("example.com--starter");
    expect(
      await externalId("pdf", {
        title: "Dough",
        pages: [],
        canonical_fingerprint: " abc ",
      }),
    ).toBe("abc");
    expect(
      (
        await Effect.runPromise(
          buildCanonicalChunkSpecsForIndexing({
            deps: {} as FunctionHandlerDeps,
            contentEntityId: CONTENT_ID,
            contentType: "web",
            externalId: " given ",
            row: page,
            userId: null,
          }),
        )
      )[0].externalId,
    ).toBe("given");
  });
});

describe("chunks of transcripts", () => {
  test("a transcript without speakers is one run", async () => {
    expect(
      await describeChunks("rumble", {
        title: "Bread live",
        author_name: "Ada Baker",
        media: [
          {
            ...videoMedia,
            transcript: { en: [segment("Hello.", 0), segment("Bye.", 3600)] },
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      [
        "title/title | title | Bread live",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Title: Bread live
      Channel: Ada Baker
      Time: 0:00-0:30

      Hello. | {"media_index":0,"language":"en"} | 0s to 30s",
        "video_transcript/transcript_chunk | transcriptSegment@media-0 | Title: Bread live
      Channel: Ada Baker
      Time: 1:00:00-1:00:30

      Bye. | {"media_index":0,"language":"en"} | 3600s to 3630s",
      ]
    `);
  });
});

test("an author with the handle as the name is named one time", async () => {
  const [chunk] = await buildChunks("twitter", {
    ...post,
    author_name: "@AdaBakes",
  });
  expect(chunk.text).toBe("Author: @AdaBakes\n\nMy first sourdough");
});

test("identity chunks get no embedding", async () => {
  const chunks = await buildChunks("linkedinProfile", {
    author_name: "Ada Baker",
    author_handle: "ada-baker",
    description: "Head baker",
  });
  expect(
    canonicalChunksToPendingEmbeddings(chunks).map(({ type, text }) => [
      type,
      text,
    ]),
  ).toMatchInlineSnapshot(`
    [
      [
        "title",
        "Ada Baker",
      ],
      [
        "summary",
        "Profile: Ada Baker (@ada-baker)

    Head baker",
      ],
    ]
  `);
});
