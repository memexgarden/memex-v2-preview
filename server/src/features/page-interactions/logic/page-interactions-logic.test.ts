import { describe, expect, test } from "vitest";
import { PageInteractionsLogic } from "./page-interactions-logic";
import { createTestSaveContentBackend } from "./test-save-content-backend";

const BOOK_ID = "5b1c2d3e-0a6f-4d53-9d3e-3f8f2f0a0f1d";

function setUp(options: { userId?: null } = {}) {
  const backend = createTestSaveContentBackend(options);
  return { backend, logic: new PageInteractionsLogic(backend.deps) };
}

describe("a note on saved content", () => {
  test("fails for content that is not in the library", async () => {
    const { backend, logic } = setUp();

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
