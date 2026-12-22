import { describe, expect, it, vi } from "vitest";
import {
  computeGridResultCardHeight,
  warmGridCardHeights,
} from "./grid-card-height-model";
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

const query = { query: "cats", snippets: ["a cat sat", "another cat"] };

describe("computeGridResultCardHeight", () => {
  it("returns the fallback estimate when the card cannot be modelled", () => {
    expect(
      heights({
        zeroWidth: [{ type: "web" }, { cardWidthPx: 0 }],
        override: [{ type: "web" }, { hasCardOverrides: true }],
        expanded: [{ type: "web" }, { isForceExpanded: true }],
        saving: [{ type: "web" }, { isSavingEntity: true }],
        fake: [{ type: "web", isFake: true }],
        unknownType: [{ type: "unknown-type" }],
      }),
    ).toMatchInlineSnapshot(`
      {
        "expanded": {
          "heightPx": 260,
          "kind": "estimate",
          "reason": "card-override-or-expanded",
        },
        "fake": {
          "heightPx": 260,
          "kind": "estimate",
          "reason": "pending-fake-entity",
        },
        "override": {
          "heightPx": 260,
          "kind": "estimate",
          "reason": "card-override-or-expanded",
        },
        "saving": {
          "heightPx": 260,
          "kind": "estimate",
          "reason": "streaming-url-import",
        },
        "unknownType": {
          "heightPx": 260,
          "kind": "estimate",
          "reason": "unknown-content-type",
        },
        "zeroWidth": {
          "heightPx": 260,
          "kind": "estimate",
          "reason": "invalid-card-width",
        },
      }
    `);
  });

  it("models web, pdf, image, chat thread, book, annotation and selector cards", () => {
    expect(
      heights({
        webFull: [
          {
            type: "web",
            image_url: "https://img.test/w.jpg",
            url: "https://www.example.com/a",
            author: "Ann",
            description: "A short description.",
            published_at: PUBLISHED_AT,
          },
        ],
        webBare: [{ type: "web" }],
        webSnippets: [{ type: "web", url: "https://example.com" }, query],
        webTimestampSnippets: [
          { type: "web" },
          { query: "cats", snippets: [{ text: "cat", offset: 3 }] },
        ],
        substackLong: [{ type: "substack", description: LONG_TEXT }],
        claudeNarrow: [
          { type: "claude", description: LONG_TEXT },
          { cardWidthPx: 160 },
        ],
        pdfFull: [
          {
            type: "pdf",
            abstract: "An abstract about cats.",
            authors: [" Ann ", "", "Bo"],
            published_at: PUBLISHED_AT,
          },
          { viewportWidthPx: 400 },
        ],
        pdfUploading: [
          { type: "pdf", pendingPdfImport: { status: "uploading" } },
        ],
        pdfIndexing: [
          { type: "pdf", status: "indexing-started", authors: ["Ann"] },
        ],
        pdfLatex: [{ type: "pdf", title: "Energy $E = mc^2$", abstract: "x" }],
        pdfSnippets: [{ type: "pdf", abstract: "An abstract." }, query],
        imageReference: [{ type: "image", is_reference: true }],
        imageOwned: [{ type: "image" }, { userId: "user-1" }],
        imagePending: [
          { type: "image", pendingImageUpload: { previewUrl: "blob:x" } },
        ],
        imageNoMedia: [{ type: "image" }],
        chatThread: [
          {
            type: "chatThread",
            messages: [
              {
                role: "user",
                type: "text",
                content: {
                  parts: [{ type: "text", text: "Hello there, how are you?" }],
                },
              },
            ],
          },
        ],
        chatThreadEmpty: [{ type: "chatThread" }],
        bookWithCover: [{ type: "book", cover_url: "https://img.test/c.jpg" }],
        audiobook: [{ type: "audiobook" }],
        annotationText: [
          {
            type: "annotation",
            content: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: LONG_TEXT }],
                },
              ],
            },
          },
        ],
        annotationForeign: [
          { type: "annotation", user_id: "other" },
          { currentUserId: "user-1" },
        ],
        selector: [{ type: "selector" }],
      }),
    ).toMatchInlineSnapshot(`
      {
        "annotationForeign": {
          "heightPx": 166,
          "kind": "estimate",
          "reason": "annotation-header-or-foreign",
        },
        "annotationText": {
          "heightPx": 130,
          "kind": "exact",
        },
        "audiobook": {
          "heightPx": 256,
          "kind": "exact",
        },
        "bookWithCover": {
          "heightPx": 256,
          "kind": "estimate",
          "reason": "book-cover-natural-ratio",
        },
        "chatThread": {
          "heightPx": 242,
          "kind": "exact",
        },
        "chatThreadEmpty": {
          "heightPx": 218,
          "kind": "exact",
        },
        "claudeNarrow": {
          "heightPx": 246,
          "kind": "exact",
        },
        "imageNoMedia": {
          "heightPx": 26,
          "kind": "exact",
        },
        "imageOwned": {
          "heightPx": 212,
          "kind": "exact",
        },
        "imagePending": {
          "heightPx": 212,
          "kind": "exact",
        },
        "imageReference": {
          "heightPx": 0,
          "kind": "exact",
        },
        "pdfFull": {
          "heightPx": 286,
          "kind": "exact",
        },
        "pdfIndexing": {
          "heightPx": 302,
          "kind": "estimate",
          "reason": "pdf-loading",
        },
        "pdfLatex": {
          "heightPx": 272,
          "kind": "estimate",
          "reason": "pdf-latex",
        },
        "pdfSnippets": {
          "heightPx": 284,
          "kind": "estimate",
          "reason": "clamped-snippet-boxes",
        },
        "pdfUploading": {
          "heightPx": 248,
          "kind": "estimate",
          "reason": "pdf-loading",
        },
        "selector": {
          "heightPx": 166,
          "kind": "estimate",
          "reason": "selector-referenced-content",
        },
        "substackLong": {
          "heightPx": 246,
          "kind": "exact",
        },
        "webBare": {
          "heightPx": 50,
          "kind": "exact",
        },
        "webFull": {
          "heightPx": 276,
          "kind": "exact",
        },
        "webSnippets": {
          "heightPx": 176,
          "kind": "exact",
        },
        "webTimestampSnippets": {
          "heightPx": 246,
          "kind": "estimate",
          "reason": "unmodelled-text-body",
        },
      }
    `);
  });

  it("models video cards", () => {
    expect(
      heights({
        youtube: [{ type: "youtube", description: "A video about cats." }],
        youtubeShortsBare: [{ type: "youtubeShorts" }],
        youtubeSnippets: [{ type: "youtube" }, query],
        rumbleFull: [
          {
            type: "rumble",
            author_name: "Ann",
            description: LONG_TEXT,
            media: [
              {
                type: "video",
                thumbnail: { original_url: "https://img.test/t.jpg" },
              },
            ],
          },
        ],
        rumbleBare: [{ type: "rumble" }],
        tiktok: [
          { type: "tiktok", author: { uniqueId: "ann" }, description: "Dance" },
        ],
        tiktokBare: [{ type: "tiktok" }],
      }),
    ).toMatchInlineSnapshot(`
      {
        "rumbleBare": {
          "heightPx": 66,
          "kind": "exact",
        },
        "rumbleFull": {
          "heightPx": 316,
          "kind": "exact",
        },
        "tiktok": {
          "heightPx": 100,
          "kind": "exact",
        },
        "tiktokBare": {
          "heightPx": 90,
          "kind": "exact",
        },
        "youtube": {
          "heightPx": 268,
          "kind": "exact",
        },
        "youtubeShortsBare": {
          "heightPx": 244,
          "kind": "exact",
        },
        "youtubeSnippets": {
          "heightPx": 331.2,
          "kind": "estimate",
          "reason": "clamped-snippet-boxes",
        },
      }
    `);
  });
});

describe("warmGridCardHeights", () => {
  it("asks for the context of each entity", () => {
    const getContext = vi.fn(() => context());
    const entities = [
      entity({ type: "web" }),
      entity({ id: "2", type: "pdf" }),
    ];
    expect(warmGridCardHeights(entities, getContext)).toBeUndefined();
    expect(getContext.mock.calls).toEqual([[entities[0]], [entities[1]]]);
  });
});
