/**
 * Deletes of pages, notes and chats that stop after one of their database
 * writes and then run again, on the isolated backend.
 */
import { describe, expect, it } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import {
  addChatWithSummary,
  addNoteWithSharedHighlights,
  backend,
  createPages,
  deleteContent,
  isStopped,
  owner,
  reader,
  readRows,
  type Pages,
  useDeleteBackend,
} from "../../core/tests/test-page-interactions-backend";

useDeleteBackend(createTestBackend);

describe("a delete that stops after one of its writes and runs again", () => {
  const usedElsewhere = [
    "ownersHighlight",
    "ownersNote",
    "pagesHighlight",
    "readersHighlight",
    "readersNote",
  ];
  const withoutNote = {
    content: [...usedElsewhere, "page"].sort(),
    library: [...usedElsewhere, "page"].sort(),
    links: [
      "ownersHighlight > page",
      "ownersNote > ownersHighlight",
      "page > pagesHighlight",
      "pagesHighlight > page",
      "readersHighlight > page",
      "readersNote > readersHighlight",
    ],
  };
  const withoutPage = {
    content: usedElsewhere,
    library: usedElsewhere,
    links: ["ownersNote > ownersHighlight", "readersNote > readersHighlight"],
  };

  it.each<{
    name: string;
    remove: (
      pages: Pages,
      ids: { page: string; note: string },
    ) => Promise<unknown>;
    remaining: typeof withoutNote;
  }>([
    {
      name: "a note",
      remove: (pages, { note }) =>
        pages.deleteAnnotationByContentId(note, { user_id: owner.id }),
      remaining: withoutNote,
    },
    {
      name: "the notes of a page",
      remove: (pages, { page }) =>
        pages.deleteAnnotationsForPage(page, { user_id: owner.id }),
      remaining: withoutNote,
    },
    {
      name: "a page",
      remove: (pages, { page }) =>
        pages.deletePageForUser(page, { user_id: owner.id }),
      remaining: withoutPage,
    },
  ])(
    "leaves no row of $name, and keeps each highlight that is used elsewhere",
    async ({ remove, remaining }) => {
      const results: unknown[] = [];
      for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
        const ids = await addNoteWithSharedHighlights();
        stopped = await isStopped(remove(createPages({ stopAfter }), ids));
        if (stopped) await remove(createPages(), ids);
        results.push({ stopAfter, stopped, ...(await readRows(ids)) });
      }
      expect(results.length).toBeGreaterThan(2);
      expect(results).toEqual(
        results.map((_, index) => ({
          stopAfter: index + 1,
          stopped: index + 1 < results.length,
          ...remaining,
        })),
      );
    },
  );

  it("leaves no row of a chat and its summary, and keeps the page", async () => {
    const results: unknown[] = [];
    for (let stopAfter = 1, stopped = true; stopped; stopAfter += 1) {
      const ids = await addChatWithSummary();
      expect(await readRows(ids)).toEqual({
        content: ["page", "summary", "thread"],
        library: ["page", "summary", "thread"],
        links: ["summary > page", "thread > page", "thread > summary"],
      });
      const input = { kind: "chatThread" as const, threadId: ids.thread };
      stopped = await isStopped(deleteContent(input, { stopAfter }));
      if (stopped) await deleteContent(input);
      results.push({ stopAfter, stopped, ...(await readRows(ids)) });
    }
    expect(results.length).toBeGreaterThan(2);
    expect(results).toEqual(
      results.map((_, index) => ({
        stopAfter: index + 1,
        stopped: index + 1 < results.length,
        content: ["page"],
        library: ["page"],
        links: [],
      })),
    );
  });
});

describe("delete-content-entity", () => {
  const nothing = {
    deletedAnnotationContentIds: [],
    deletedSelectorContentIds: [],
    deletedPageContentIds: [],
  };

  it("deletes a note and returns its unused highlight", async () => {
    const ids = await addNoteWithSharedHighlights();
    expect(
      await deleteContent({ kind: "annotation", annotationId: ids.note }),
    ).toEqual({
      ...nothing,
      deletedAnnotationContentIds: [ids.note],
      deletedSelectorContentIds: [ids.ownHighlight],
    });
    const { content } = await readRows(ids);
    expect(content).not.toContain("note");
    expect(content).not.toContain("ownHighlight");
    expect(content).toHaveLength(6);
  });

  it("deletes a highlight only", async () => {
    const ids = await addNoteWithSharedHighlights();
    expect(
      await deleteContent({ kind: "selector", selectorId: ids.ownHighlight }),
    ).toEqual({ ...nothing, deletedSelectorContentIds: [ids.ownHighlight] });
    const { content } = await readRows(ids);
    expect(content).not.toContain("ownHighlight");
    expect(content).toHaveLength(7);
  });

  it("deletes a page with its note and returns both", async () => {
    const ids = await addNoteWithSharedHighlights();
    expect(await deleteContent({ kind: "page", pageId: ids.page })).toEqual({
      pageContentId: ids.page,
      deletedAnnotationContentIds: [ids.note],
      deletedSelectorContentIds: [ids.ownHighlight],
      deletedPageContentIds: [ids.page],
    });
    expect((await readRows(ids)).content).toHaveLength(5);
  });

  it("removes content of another user only from the own library", async () => {
    const ids = await addNoteWithSharedHighlights();
    const before = await readRows(ids);
    const deletes = [
      { kind: "annotation", annotationId: ids.note },
      { kind: "selector", selectorId: ids.ownHighlight },
      { kind: "chatThread", threadId: ids.note },
    ] as const;

    for (const input of deletes) {
      expect(await deleteContent(input, { userId: reader.id })).toEqual(
        nothing,
      );
    }
    expect(await readRows(ids)).toEqual(before);

    await backend.db.query(
      "insert into public.user_content_entities (user_id, content_id) values ($1, $2), ($1, $3)",
      [reader.id, ids.note, ids.ownHighlight],
    );
    for (const input of deletes.slice(0, 2)) {
      expect(await deleteContent(input, { userId: reader.id })).toEqual(
        nothing,
      );
    }
    expect(await readRows(ids)).toEqual(before);
  });

  it("refuses a request without an ID", async () => {
    await expect(
      deleteContent({ kind: "annotation", annotationId: " " }),
    ).rejects.toThrow("annotationId is required");
    await expect(
      deleteContent({ kind: "chatThread", threadId: "" }),
    ).rejects.toThrow("threadId is required");
  });
});
