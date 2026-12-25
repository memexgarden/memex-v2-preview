import { describe, expect, it, vi } from "vitest";
import {
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { PageInteractionsEvent } from "./types";

const TAGS = "user_tags";

/** The real Logic, Storage and database, with a saved page and one tag. */
async function setup() {
  const app = await setupSharedReadApp();
  const { firstUser, holdNext, modules, services, sql } = app;
  const logic = modules.pageInteractions;
  const { page } = await seedOwnNote(app);
  const { tagId } = await logic.createNewTag({ tagName: "tag" });
  const events: PageInteractionsEvent[] = [];
  logic.events.listen((event) => void events.push(event));
  return {
    ...app,
    logic,
    events,
    page,
    tagId,
    captureError: vi.spyOn(services.errorHandling, "captureError"),
    tagNames: async () => {
      const { rows } = await sql.query<{ name: string }>(
        "select name from public.user_tags where user_id = $1 and tag_type is null order by name",
        [firstUser.id],
      );
      return rows.map(({ name }) => name);
    },
    tagIdsOfPage: async () => {
      const { rows } = await sql.query<{ tag_id: string }>(
        "select tag_id from public.user_content_entity_tags where user_id = $1 and content_entity_id = $2",
        [firstUser.id, page],
      );
      return rows.map(({ tag_id }) => tag_id);
    },
    /** Loses the answer to the first read of the tags after their next write. */
    async loseReadAfterWrite() {
      let hold = holdNext(TAGS);
      let isWritten = false;
      while (!isWritten) {
        const { method } = await hold.reached;
        isWritten = method !== "GET";
        const next = holdNext(TAGS);
        hold.release();
        hold = next;
      }
      await hold.reached;
      hold.fail(new Error("offline"));
    },
  };
}

type TagApp = Awaited<ReturnType<typeof setup>>;

describe("PageInteractionsBackgroundLogic tags", { timeout: 30_000 }, () => {
  it("deletes a tag for the current user and reports the deletion", async () => {
    const { logic, events, tagId, tagNames } = await setup();

    await logic.deleteTag({ tagId });

    expect(await tagNames()).toEqual([]);
    expect(events).toEqual([
      {
        type: "tagsStorageChanges",
        changes: {
          created: [],
          updated: [],
          deleted: [{ id: tagId, data: undefined, writePending: false }],
        },
      },
    ]);
  });

  it("refuses to rename a tag without a signed-in user", async () => {
    const { logic, services, tagId, tagNames } = await setup();
    vi.spyOn(services.auth, "getCurrentUser").mockResolvedValue(null);

    await expect(logic.renameTag({ tagId, name: "new" })).rejects.toThrow(
      "User ID is required",
    );
    expect(await tagNames()).toEqual(["tag"]);
  });

  it("attaches an existing tag to saved content and records its use", async () => {
    const { logic, events, page, tagId, tagIdsOfPage } = await setup();
    await logic.createNewTag({ tagName: "newer" });
    events.length = 0;

    await logic.addTagRelationship({
      contentEntityId: page,
      tagId,
      startSaveIfMissing: false,
    });

    expect(await tagIdsOfPage()).toEqual([tagId]);
    expect((await logic.getAllTagsSorted())[0].id).toBe(tagId);
    expect(events.map((event) => event.type)).toEqual(["entityUpdated"]);
  });

  it.each([
    {
      name: "a created tag",
      write: ({ logic }: TagApp) => logic.createNewTag({ tagName: "new" }),
      names: ["new", "tag"],
    },
    {
      name: "a changed tag",
      write: ({ logic, tagId }: TagApp) =>
        logic.updateTag({ tagId, data: { name: "new" } }),
      names: ["new"],
    },
    {
      name: "a created and attached tag",
      write: ({ logic, page }: TagApp) =>
        logic.addTagRelationship({
          contentEntityId: page,
          tagId: crypto.randomUUID(),
          name: "new",
          startSaveIfMissing: false,
        }),
      names: ["new", "tag"],
      attached: 1,
    },
  ])(
    "keeps $name when the read after the write fails",
    async ({ write, names, attached = 0 }) => {
      const app = await setup();
      const lost = app.loseReadAfterWrite();

      await write(app);

      await lost;
      expect(await app.tagNames()).toEqual(names);
      expect(await app.tagIdsOfPage()).toHaveLength(attached);
      expect(app.captureError).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        {
          context: "page-interactions:read-written-tag",
          errorClass: "yellow",
        },
      );
      expect(app.events.map((event) => event.type)).toEqual(
        attached ? ["entityUpdated"] : [],
      );
    },
  );

  it("reports a refused tag creation as failed", async () => {
    const { logic, events, tagNames } = await setup();

    await expect(logic.createNewTag({ tagName: " " })).rejects.toThrow(
      "Tag name is required",
    );
    expect(await tagNames()).toEqual(["tag"]);
    expect(events).toEqual([]);
  });

  it("gives no tags to a signed-out reader, but reports a session that cannot be read", async () => {
    const { logic, services, tagId } = await setup();
    const readSession = vi.spyOn(services.auth, "getCurrentSession");

    const tags = await logic.getAllTagsSorted();
    expect(tags.map(({ id }) => id)).toEqual([tagId]);
    readSession.mockResolvedValueOnce(null);
    expect(await logic.getAllTagsSorted()).toEqual([]);
    readSession.mockRejectedValueOnce(new Error("refresh failed"));
    await expect(logic.getAllTagsSorted()).rejects.toThrow("refresh failed");
  });

  it("keeps the use of each tag that is attached at the same time", async () => {
    const { logic, page, tagId, tagIdsOfPage } = await setup();
    const { tagId: secondId } = await logic.createNewTag({ tagName: "second" });
    const used = [tagId, secondId];
    await logic.createNewTag({ tagName: "newest" });

    await Promise.all(
      used.map((id) =>
        logic.addTagRelationship({
          contentEntityId: page,
          tagId: id,
          startSaveIfMissing: false,
        }),
      ),
    );

    expect((await tagIdsOfPage()).toSorted()).toEqual(used.toSorted());
    const tags = await logic.getAllTagsSorted();
    const lastUsed = tags.slice(0, 2).map(({ id }) => id);
    expect(lastUsed.toSorted()).toEqual(used.toSorted());
  });

  it("reads the tags of the content with a valid ID only", async () => {
    const { logic, page, tagId } = await setup();
    await logic.addTagRelationship({
      contentEntityId: page,
      tagId,
      startSaveIfMissing: false,
    });

    expect(
      await logic.getTagsForContentIds({
        contentIds: [page, "not-a-uuid", page],
      }),
    ).toEqual({ [page]: { tagIds: [tagId], tagRatings: { [tagId]: null } } });
  });
});
