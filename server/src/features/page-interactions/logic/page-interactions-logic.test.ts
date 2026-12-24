import { describe, expect, test } from "vitest";
import { PageInteractionsLogic } from "./page-interactions-logic";
import { saveContentEntityFunction } from "./save-content-entity-logic";
import {
  createTestSaveContentBackend,
  type RecordedInput,
} from "./test-save-content-backend";

const BOOK_ID = "5b1c2d3e-0a6f-4d53-9d3e-3f8f2f0a0f1d";
const PAGE_ID = "9d3e3f8f-2f0a-4d53-8f1d-5b1c2d3e0a6f";
const SAVE_NOTE = "workflow.saveAnnotationContentEntity";
const SAVE_URL = "workflow.saveContentUrl";

function setUp({ inLibrary = true, userId }: Record<string, unknown> = {}) {
  const backend = createTestSaveContentBackend({
    ...(userId === null ? { userId: null } : {}),
    respond: {
      "storage.pageInteractions.findUserLibraryEntry": async () =>
        inLibrary ? { id: "library" } : null,
      [SAVE_NOTE]: async ({ payload }: RecordedInput) => ({
        success: true,
        entity: payload!.data,
        entities: [payload!.data],
      }),
      [SAVE_URL]: async () => ({
        success: true,
        entity: { id: PAGE_ID, type: "web" },
        entities: [{ id: PAGE_ID, type: "web" }],
      }),
      "workflow.saveContentEntityFunction": (input: RecordedInput) =>
        saveContentEntityFunction(input as never, backend.deps),
    },
  });
  return { backend, logic: new PageInteractionsLogic(backend.deps) };
}

describe("a note on saved content", () => {
  test("is saved as an annotation that refers to the content", async () => {
    const { backend, logic } = setUp();

    const result = await logic.addNoteToContent({
      content_id: BOOK_ID,
      note: "Read **chapter 2**",
      waitForIndexing: false,
    });

    expect(backend.inputsOf(SAVE_NOTE)[0]).toMatchObject({
      payload: {
        data: {
          type: "annotation",
          text: "Read chapter 2",
          content: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: "Read " },
                  {
                    type: "text",
                    text: "chapter 2",
                    marks: [{ type: "bold" }],
                  },
                ],
              },
            ],
          },
        },
        relatedContentIds: [BOOK_ID],
        waitForIndexing: false,
      },
    });
    expect(result.entity).toMatchObject({
      type: "annotation",
      text: "Read chapter 2",
    });
  });

  test("fails for content that is not in the library", async () => {
    const { backend, logic } = setUp({ inLibrary: false });

    await expect(
      logic.addNoteToContent({ content_id: BOOK_ID, note: "Note" }),
    ).rejects.toThrow(`Content entry not found for id: ${BOOK_ID}`);
    await expect(
      logic.addNoteToContent({ content_id: "book", note: "Note" }),
    ).rejects.toThrow("content_id must be a valid content entity UUID");
    expect(backend.calls.map((call) => call.name)).toEqual([
      "storage.pageInteractions.findUserLibraryEntry",
    ]);
  });

  test("needs exactly one target and a user", async () => {
    const { logic } = setUp();

    await expect(logic.addNoteToContent({ note: "Note" })).rejects.toThrow(
      "One of url or content_id must be provided",
    );
    await expect(
      logic.addNoteToContent({
        content_id: BOOK_ID,
        url: "https://example.com",
        note: "Note",
      }),
    ).rejects.toThrow("Provide only one of url or content_id");
    await expect(
      setUp({ userId: null }).logic.addNoteToContent({
        content_id: BOOK_ID,
        note: "Note",
      }),
    ).rejects.toThrow("Authentication required");
  });
});

test.each<{ refusal: string; note: unknown; message: string }>([
  {
    refusal: "an unknown element",
    note: [{ type: "table" }],
    message: "Unsupported note element type: table",
  },
  {
    refusal: "a reference to an address that is not a URL",
    note: [
      { type: "reference", url: "https://en.wikipedia.org/wiki/Bread" },
      { type: "reference", url: "Sourdough" },
    ],
    message: "url must be a valid URL",
  },
  {
    refusal: "a reference to an ID that is not a UUID",
    note: [{ type: "reference", content_id: "book" }],
    message: "content_id must be a valid content entity UUID",
  },
])("a note with $refusal saves no page", async ({ note, message }) => {
  const { backend, logic } = setUp();

  await expect(
    logic.addNoteToContent({
      url: "https://en.wikipedia.org/wiki/Sourdough",
      note: note as string,
    }),
  ).rejects.toThrow(message);
  expect(backend.calls).toEqual([]);
});

test("a note on a new page saves the page first and returns both", async () => {
  const { backend, logic } = setUp();

  const result = await logic.addNoteToContent({
    url: "https://en.wikipedia.org/wiki/Sourdough",
    note: "Note",
  });

  expect(backend.namesOf(/^workflow\.save(ContentUrl|Annotation)/)).toEqual([
    SAVE_URL,
    SAVE_NOTE,
  ]);
  expect(backend.inputsOf(SAVE_URL)[0]).toMatchObject({
    payload: { data: { url: "https://en.wikipedia.org/wiki/Sourdough" } },
  });
  expect(backend.inputsOf(SAVE_NOTE)[0]).toMatchObject({
    payload: { relatedContentIds: [PAGE_ID] },
  });
  expect(result.entities.map((entity) => entity.type)).toEqual([
    "annotation",
    "web",
  ]);
});
