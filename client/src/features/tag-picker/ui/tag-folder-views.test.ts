import { onTestFinished, expect, it } from "vitest";
import {
  FOLDER_WRITE_REFUSED,
  setupTagFoldersApp,
} from "../logic/test-tag-folders-app";
import { TagPickerLogic } from "./tag-picker-logic";
import { dragEvent } from "./test-tag-picker-logic";

async function setup() {
  const app = await setupTagFoldersApp();
  const { tags } = app.globalLogic.plugins;
  await tags.loadAllTagsIntoCache();
  const messages: string[] = [];
  app.globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  const picker = new TagPickerLogic({
    services: { logger: app.logger },
    storage: {},
    bgModules: app.bgModules,
    globalLogic: app.globalLogic,
    initialInputs: { events: app.globalLogic.events },
  } as unknown as ConstructorParameters<typeof TagPickerLogic>[0]);
  onTestFinished(() => picker.cleanup());
  await picker.initialize();
  const { from, to, tag } = app.ids;
  picker.toggleFolderExpansion(from);
  picker.toggleFolderExpansion(to);
  return {
    ...app,
    picker,
    tags,
    messages,
    reports: () => app.services.errorHandling,
    shownTags: () =>
      picker
        .getVisibleNodes()
        .filter((node) => node.id === tag)
        .map(({ rowId, parent_id }) => ({ rowId, parent_id })),
    moveTag: () =>
      tags.moveTagOrFolder({
        itemId: tag,
        itemType: "tag",
        oldparent_id: from,
        newparent_id: to,
        newPosition: 1000,
      }),
  };
}

it("shows a tag of a stopped move in both folders until the move is repeated", async () => {
  const app = await setup();
  const { from, to, tag } = app.ids;
  const acceptFolderWrites = await app.refuseFolderWrite(2);

  await app.moveTag();

  expect(app.messages).toEqual([expect.stringContaining(FOLDER_WRITE_REFUSED)]);
  expect(app.reports()).toMatchObject({
    errors: [{ message: expect.stringContaining(FOLDER_WRITE_REFUSED) }],
  });
  const shown = app.shownTags();
  expect(shown.map((row) => row.parent_id)).toEqual([from, to]);
  expect(new Set(shown.map((row) => row.rowId)).size).toBe(2);

  await acceptFolderWrites();
  await app.moveTag();
  await app.tags.loadAllTagsIntoCache({ force: true });
  expect(app.shownTags().map((row) => row.parent_id)).toEqual([to]);
  expect(await app.placesOf(tag)).toEqual([to]);
});

it("shows the failure of a rename when the new load fails too", async () => {
  const app = await setup();
  await app.refuseFolderWrite(1);
  const load = app.holdNext("list_library_resources");
  const renaming = app.tags.renameTagOrFolder({
    id: app.ids.to,
    name: "Renamed",
    type: "folder",
  });
  await load.reached;
  load.fail(new Error("offline"));
  await renaming;
  expect(app.messages).toEqual([
    expect.stringContaining("offline"),
    expect.stringMatching(
      `^Error renaming tag/folder: .*${FOLDER_WRITE_REFUSED}`,
    ),
  ]);
});

it("finishes a move after the view closes, and reports a failure one time", async () => {
  const app = await setup();
  const { to, tag } = app.ids;
  const firstRequest = app.holdNext("user_folders");
  const moving = app.moveTag();
  await firstRequest.reached;
  await app.globalLogic.cleanup();
  firstRequest.release();
  await moving;
  expect(await app.placesOf(tag)).toEqual([to]);
  expect(app.reports()).toMatchObject({ errors: [] });

  await app.refuseFolderWrite(1);
  await app.moveTag();
  expect(app.reports()).toMatchObject({
    errors: [{ message: expect.stringContaining(FOLDER_WRITE_REFUSED) }],
  });
});

it("does not show the failure of a move to the next account", async () => {
  const app = await setup();
  const firstRequest = app.holdNext("user_folders");
  const moving = app.moveTag();
  await firstRequest.reached;
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  app.paths.length = 0;
  firstRequest.release();
  await moving;
  expect(app.messages).toEqual([]);
  expect(app.paths).not.toContain("list_library_resources");
  expect(app.reports()).toMatchObject({ errors: [] });
  expect(await app.placesOf(app.ids.tag)).toEqual([app.ids.from]);
});

it("shows a failed deletion after the picker closes", async () => {
  const app = await setup();
  const { picker } = app;
  await app.refuseFolderWrite(1);
  const load = app.holdNext("list_library_resources");
  picker.requestDeleteItem({ id: app.ids.to, name: "To", type: "folder" });
  const deleting = picker.confirmPendingDeleteItem();
  await load.reached;
  await picker.cleanup();
  load.release();
  await deleting;
  expect(app.messages).toEqual(["Could not delete the folder. Try again."]);
  expect(await app.folder(app.ids.to)).toBeDefined();
});

it("keeps the typed name when a new folder is refused, and reports that one time", async () => {
  const app = await setup();
  await app.refuseFolderWrite(1);
  app.picker.setQuery("Trips");
  await app.picker.createTagByName("Trips", "folder");
  expect(app.picker.state.query).toBe("Trips");
  expect(app.messages).toEqual([
    expect.stringContaining("Error creating tag/folder: "),
  ]);
  expect(app.reports()).toMatchObject({
    errors: [{ message: expect.stringContaining(FOLDER_WRITE_REFUSED) }],
  });
  expect(app.logger.entries).toEqual([]);
});

it("shows the child folder of a deleted folder in the parent, before and after a new load", async () => {
  const app = await setup();
  const { root, from, to, child } = app.ids;
  const shownFolders = () =>
    app.picker
      .getVisibleNodes()
      .filter((node) => node.type === "folder")
      .map(({ id, parent_id }) => ({ id, parent_id }));
  const expected = [to, child].map((id) => ({ id, parent_id: root }));
  const firstRequest = app.holdNext("list_library_resources");
  const deleting = app.tags.deleteTagOrFolder({ id: from, type: "folder" });
  await firstRequest.reached;
  expect(shownFolders()).toEqual(expected);

  firstRequest.release();
  await deleting;
  await app.tags.loadAllTagsIntoCache({ force: true });
  expect(shownFolders()).toEqual(expected);
});

it("shows why a folder does not move into its child, and keeps the tree", async () => {
  const app = await setup();
  const { root, from, child } = app.ids;
  const before = app.tags.state.tagFolders;
  await app.tags.moveTagOrFolder({
    itemId: from,
    oldparent_id: root,
    newparent_id: child,
    newPosition: 1000,
  });
  expect(app.messages).toEqual([
    "Error moving tag/folder: A folder cannot move into itself or into a folder inside it.",
  ]);
  expect(app.tags.state.tagFolders).toBe(before);
  expect(await app.placesOf(from)).toEqual([root]);
});

it("adds a tag at the end of the open folder above the row that it is dropped on", async () => {
  const app = await setup();
  const { root, from, to, child, tag } = app.ids;
  await app.tags.moveTagOrFolder({
    itemId: tag,
    itemType: "tag",
    oldparent_id: from,
    newparent_id: root,
    newPosition: 500,
  });
  const nodes = app.picker.getVisibleNodes();
  expect(nodes.map(({ id }) => id)).toEqual([tag, from, child, to]);

  app.picker.handleDragStart(nodes[0]);
  app.picker.handleDragOver(nodes[3].rowId, dragEvent({ y: 2, x: 27 }));
  await app.picker.handleDrop(nodes[3].rowId);

  expect(app.picker.getVisibleNodes().map(({ id }) => id)).toEqual([
    from,
    child,
    tag,
    to,
  ]);
  const members = (await app.folder(from))?.members ?? [];
  expect(
    members.toSorted((a, b) => a.position - b.position).map(({ id }) => id),
  ).toEqual([child, tag]);
  expect(await app.placesOf(tag)).toEqual([from]);
});

it.each([
  { name: "works", failing: ["user_tags"], messages: [] },
  {
    name: "fails too",
    failing: ["user_tags", "list_library_resources"],
    messages: ["Could not load views and tags: Connection failed. Try again."],
  },
])(
  "shows a tag again after a failed deletion when the new load $name",
  async ({ failing, messages }) => {
    const app = await setup();
    const { from, tag } = app.ids;
    failing.map(app.failRequests);
    app.picker.requestDeleteItem({ id: tag, name: "Alpha", type: "tag" });
    await app.picker.confirmPendingDeleteItem();

    expect(app.picker.state.deletePendingItemError).toBe(
      "Could not delete the tag. Connection failed. Try again.",
    );
    expect(app.messages).toEqual(messages);
    expect(app.shownTags().map((row) => row.parent_id)).toEqual([from]);
    expect(app.tags.state.tagEntities[tag]).toMatchObject({ name: "Alpha" });
    expect(await app.placesOf(tag)).toEqual([from]);
  },
);

it.each(["from", "to"] as const)(
  "keeps a later change of the folder '%s' when it takes a failed deletion back",
  async (folder) => {
    const app = await setup();
    const { from, tag, child } = app.ids;
    const id = app.ids[folder];
    app.failRequests("user_tags");
    app.failRequests("list_library_resources");
    await Promise.all([
      expect(
        app.tags.deleteTagOrFolder({ id: tag, type: "tag" }),
      ).rejects.toThrow("Failed to fetch"),
      app.tags.renameTagOrFolder({ id, name: "Later", type: "folder" }),
    ]);
    expect(app.tags.state.tagFolders[id].name).toBe("Later");
    expect(app.shownTags().map((row) => row.parent_id)).toEqual([from]);
    expect(
      app.tags.state.tagFolders[from].members.map((member) => member.id),
    ).toEqual([tag, child]);
  },
);

it("takes two failed changes of one folder back", async () => {
  const app = await setup();
  const { from, tag } = app.ids;
  const before = app.tags.state.tagFolders[from];
  for (const request of ["user_tags", "user_folders", "list_library_resources"])
    app.failRequests(request);
  await Promise.all([
    expect(
      app.tags.deleteTagOrFolder({ id: tag, type: "tag" }),
    ).rejects.toThrow("Failed to fetch"),
    app.tags.renameTagOrFolder({ id: from, name: "Later", type: "folder" }),
  ]);
  expect(app.tags.state.tagFolders[from]).toMatchObject({
    name: before.name,
    members: before.members,
  });
});

it.each([
  { later: "is saved", places: ["from", "to"] as const },
  { later: "fails too", places: ["from"] as const },
])(
  "takes a failed copy back when a later move of the new row $later",
  async ({ places }) => {
    const app = await setup();
    const { to, tag } = app.ids;
    const expected = places.map((place) => app.ids[place]);
    app.failRequests("list_library_resources");
    const copyRequest = app.holdNext("user_folders");
    const move = {
      itemId: tag,
      itemType: "tag" as const,
      newparent_id: to,
    };
    const copying = app.tags.moveTagOrFolder({
      ...move,
      oldparent_id: app.ids.from,
      newPosition: 1000,
      isMove: false,
    });
    await copyRequest.reached;
    const reordering = app.tags.moveTagOrFolder({
      ...move,
      oldparent_id: to,
      newPosition: 3000,
    });
    if (places.length === 1) app.failRequests("user_folders");
    copyRequest.fail(new TypeError("Failed to fetch"));
    await Promise.all([copying, reordering]);

    expect(app.shownTags().map((row) => row.parent_id)).toEqual(expected);
    expect(app.tags.state.tagFolders[to].members).toEqual(
      (await app.folder(to))?.members,
    );
    expect(await app.placesOf(tag)).toEqual(expected.toSorted());
  },
);

it("takes a failed move inside a folder back when the folder changed after it", async () => {
  const app = await setup();
  const { from, child, tag } = app.ids;
  const before = app.tags.state.tagFolders[from].members;
  app.failRequests("list_library_resources");
  const moveRequest = app.holdNext("user_folders");
  const moving = app.tags.moveTagOrFolder({
    itemId: tag,
    itemType: "tag",
    oldparent_id: from,
    newparent_id: from,
    newPosition: 3000,
  });
  await moveRequest.reached;
  const renaming = app.tags.renameTagOrFolder({
    id: from,
    name: "Later",
    type: "folder",
  });
  expect(
    app.tags.state.tagFolders[from].members.map((member) => member.id),
  ).toEqual([child, tag]);
  moveRequest.fail(new TypeError("Failed to fetch"));
  await Promise.all([moving, renaming]);
  expect(app.tags.state.tagFolders[from]).toMatchObject({
    name: "Later",
    members: before,
  });
  expect((await app.folder(from))?.members).toEqual(before);
});

async function setupRenames() {
  const app = await setup();
  return {
    ...app,
    storedName: async (id: string) =>
      (
        await app.sql.query<{ name: string }>(
          "select name from public.user_tags where id = $1",
          [id],
        )
      ).rows[0].name,
    shownName: (id: string) => app.tags.state.tagEntities[id].name,
    /** Returns the function that loses the connection before the write. */
    startRename: async (id: string, name: string) => {
      // A rename reads the tag first.
      const request = app.holdNext("user_tags");
      const renaming = app.tags.renameTagOrFolder({ id, name, type: "tag" });
      await request.reached;
      return () => {
        request.fail(new TypeError("Failed to fetch"));
        return renaming;
      };
    },
  };
}

it("shows the stored name after two failed renames", async () => {
  const app = await setupRenames();
  const { tag } = app.ids;
  app.failRequests("list_library_resources");
  const failFirst = await app.startRename(tag, "Beta");
  const failSecond = await app.startRename(tag, "Gamma");
  await failFirst();
  expect(app.shownName(tag)).toBe("Gamma");
  await failSecond();
  expect(app.shownName(tag)).toBe("Alpha");
  expect(await app.storedName(tag)).toBe("Alpha");
});

it("keeps a saved name when an earlier change of another tag fails", async () => {
  const app = await setupRenames();
  const { tag } = app.ids;
  const other = crypto.randomUUID();
  await app.sql.query(
    "insert into public.user_tags (id, user_id, name) values ($1, $2, 'Other')",
    [other, app.first.user.id],
  );
  await app.tags.loadAllTagsIntoCache({ force: true });
  app.failRequests("list_library_resources");
  const failFirst = await app.startRename(tag, "Beta");
  const failOther = await app.startRename(other, "Changed");
  await failFirst();
  await app.tags.renameTagOrFolder({ id: tag, name: "Beta", type: "tag" });
  await failOther();
  expect(app.shownName(tag)).toBe("Beta");
  expect(await app.storedName(tag)).toBe("Beta");
  expect(app.shownName(other)).toBe("Other");
  expect(await app.storedName(other)).toBe("Other");
});

it("shows the stored name when only the answer of a rename is lost", async () => {
  const app = await setupRenames();
  const { tag } = app.ids;
  let request = app.holdNext("user_tags");
  const renaming = app.tags.renameTagOrFolder({
    id: tag,
    name: "Beta",
    type: "tag",
  });
  while ((await request.reached).method !== "PATCH") {
    const next = app.holdNext("user_tags");
    request.release();
    request = next;
  }
  request.fail(new TypeError("Failed to fetch"));
  await renaming;
  expect(await app.storedName(tag)).toBe("Beta");
  expect(app.shownName(tag)).toBe("Beta");
});

it("shows a plain message when a change has no connection", async () => {
  const app = await setup();
  const { from, tag } = app.ids;
  app.failRequests("user_tags");
  app.failRequests("user_folders");
  await app.tags.renameTagOrFolder({ id: tag, name: "Beta", type: "tag" });
  await app.moveTag();
  expect(app.messages).toEqual([
    "Error renaming tag/folder: Connection failed. Try again.",
    "Error moving tag/folder: Connection failed. Try again.",
  ]);

  app.picker.requestRemoveMember({
    id: tag,
    name: "Alpha",
    type: "tag",
    folderId: from,
  });
  await app.picker.confirmPendingDeleteItem();
  expect(app.picker.state.deletePendingItemError).toBe(
    "Could not remove the tag from the folder. Connection failed. Try again.",
  );
  expect(app.shownTags().map((row) => row.parent_id)).toEqual([from]);
});
