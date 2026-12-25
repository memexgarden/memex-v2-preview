import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageInteractionsBackgroundLogic } from "./page-interactions-background-logic";
import {
  CONTENT_ID,
  TAG_ID,
  USER_ID,
  cleanupLogics,
  createLogic,
} from "./test-page-interactions-background-logic";

afterEach(cleanupLogics);

describe("PageInteractionsBackgroundLogic tags", () => {
  it("deletes a tag for the current user and reports the deletion", async () => {
    const { logic, pageInteractionsStorage, events } = createLogic();

    await logic.deleteTag({ tagId: TAG_ID });

    expect(pageInteractionsStorage.deleteTagEntity).toHaveBeenCalledWith(
      TAG_ID,
      USER_ID,
    );
    expect(events).toEqual([
      {
        type: "tagsStorageChanges",
        changes: {
          created: [],
          updated: [],
          deleted: [{ id: TAG_ID, data: undefined, writePending: false }],
        },
      },
    ]);
  });

  it("refuses to rename a tag without a signed-in user", async () => {
    const { logic, pageInteractionsStorage } = createLogic({ userId: null });

    await expect(
      logic.renameTag({ tagId: TAG_ID, name: "new" }),
    ).rejects.toThrow("User ID is required");
    expect(pageInteractionsStorage.updateTagEntity).not.toHaveBeenCalled();
  });

  it("attaches an existing tag to saved content and records its use", async () => {
    const { logic, pageInteractionsStorage, setTagIds, events } = createLogic();

    await logic.addTagRelationship({
      contentEntityId: CONTENT_ID,
      tagId: TAG_ID,
      startSaveIfMissing: false,
    });

    expect(pageInteractionsStorage.addTagToContentEntity).toHaveBeenCalledWith(
      CONTENT_ID,
      TAG_ID,
      { user_id: USER_ID },
    );
    expect(setTagIds).toHaveBeenCalledWith([TAG_ID, "older-tag"]);
    expect(events.map((event) => event.type)).toEqual(["entityUpdated"]);
  });

  it.each([
    {
      name: "a created tag",
      write: (logic: PageInteractionsBackgroundLogic) =>
        logic.createNewTag({ id: TAG_ID, tagName: "tag" }),
      result: { tagId: TAG_ID },
    },
    {
      name: "a changed tag",
      write: (logic: PageInteractionsBackgroundLogic) =>
        logic.updateTag({ tagId: TAG_ID, data: { name: "new" } }),
      result: undefined,
    },
  ])(
    "keeps $name when the read after the write fails",
    async ({ write, result }) => {
      const { logic, pageInteractionsStorage, captureError, events } =
        createLogic();
      const error = new Error("offline");
      pageInteractionsStorage.getTagEntities.mockRejectedValueOnce(error);

      expect(await write(logic)).toEqual(result);

      expect(captureError).toHaveBeenCalledExactlyOnceWith(error, {
        context: "page-interactions:read-written-tag",
        errorClass: "yellow",
      });
      expect(events).toEqual([]);
    },
  );

  it("attaches a new tag when the read after its creation fails", async () => {
    const { logic, pageInteractionsStorage } = createLogic();
    pageInteractionsStorage.getTagEntities
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("offline"));

    await logic.addTagRelationship({
      contentEntityId: CONTENT_ID,
      tagId: TAG_ID,
      name: "tag",
      startSaveIfMissing: false,
    });

    expect(pageInteractionsStorage.addTagToContentEntity).toHaveBeenCalled();
  });

  it("reports a refused tag creation as failed", async () => {
    const { logic, pageInteractionsStorage } = createLogic();
    pageInteractionsStorage.createTagEntity.mockRejectedValueOnce(
      new Error("refused"),
    );

    await expect(logic.createNewTag({ tagName: "tag" })).rejects.toThrow(
      "refused",
    );
  });

  it("gives no tags to a signed-out reader, but reports a session that cannot be read", async () => {
    const { logic, deps } = createLogic();
    const readSession = vi.mocked(deps.services.auth.getCurrentSession);

    expect(await logic.getAllTagsSorted()).toHaveLength(1);
    readSession.mockResolvedValueOnce(null);
    expect(await logic.getAllTagsSorted()).toEqual([]);
    readSession.mockRejectedValueOnce(new Error("refresh failed"));
    await expect(logic.getAllTagsSorted()).rejects.toThrow("refresh failed");
  });

  it("keeps the use of each tag that is attached at the same time", async () => {
    const { logic, deps, setTagIds } = createLogic();
    let stored: string[] = [];
    vi.mocked(deps.recentlyUsedTagsStorage.getTagIds).mockImplementation(
      async () => stored,
    );
    setTagIds.mockImplementation(async (ids: string[]) => {
      stored = ids;
    });

    await Promise.all(
      ["first", "second"].map((tagId) =>
        logic.addTagRelationship({
          contentEntityId: CONTENT_ID,
          tagId,
          startSaveIfMissing: false,
        }),
      ),
    );

    expect(stored.toSorted()).toEqual(["first", "second"]);
  });

  it("reads the tags of the content with a valid ID only", async () => {
    const { logic, pageInteractionsStorage } = createLogic();

    const result = await logic.getTagsForContentIds({
      contentIds: [CONTENT_ID, "not-a-uuid", CONTENT_ID],
    });

    expect(
      pageInteractionsStorage.getCanonicalTagsForContentIds,
    ).toHaveBeenCalledWith(USER_ID, [CONTENT_ID]);
    expect(result).toEqual({
      [CONTENT_ID]: { tagIds: [TAG_ID], tagRatings: {} },
    });
  });
});
