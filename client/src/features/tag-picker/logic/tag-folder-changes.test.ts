import { describe, expect, it } from "vitest";
import type { FolderMemberType } from "../types";
import {
  FOLDER_WRITE_REFUSED as REFUSED,
  setupTagFoldersApp,
} from "./test-tag-folders-app";

type App = Awaited<ReturnType<typeof setupTagFoldersApp>>;

const move = (app: App, item: "tag" | "child") =>
  app.modules.tagPicker.reorderFolderChild({
    sourceLocationId: app.ids.from,
    targetLocationId: app.ids.to,
    reorderedEntity: {
      id: app.ids[item],
      type: item === "tag" ? "tag" : "folder",
      newOrder: 1000,
    },
    isCopy: false,
  });

describe.each([
  { item: "tag", writes: 2 },
  { item: "child", writes: 3 },
] as const)("a move of a $item", ({ item, writes }) => {
  it("changes only its place", async () => {
    const app = await setupTagFoldersApp();
    await move(app, item);
    expect(await app.placesOf(app.ids[item])).toEqual([app.ids.to]);
    expect((await app.folder(app.ids.child))?.parent_id).toBe(
      item === "child" ? app.ids.to : app.ids.from,
    );
  });

  it.each(Array.from({ length: writes }, (_, index) => index + 1))(
    "keeps a place when write %i fails, and a repeated move completes it",
    async (write) => {
      const app = await setupTagFoldersApp();
      const { from, to } = app.ids;
      const acceptFolderWrites = await app.refuseFolderWrite(write);

      await expect(move(app, item)).rejects.toThrow(REFUSED);

      expect(await app.placesOf(app.ids[item])).toEqual(
        write === 1 ? [from] : [from, to].sort(),
      );

      await acceptFolderWrites();
      await move(app, item);
      expect(await app.placesOf(app.ids[item])).toEqual([to]);
    },
  );
});

it.each(["from", "child", "grandchild"] as const)(
  "refuses to move a folder into %s, which is the folder or inside it",
  async (target) => {
    const app = await setupTagFoldersApp();
    const { root, from, child } = app.ids;
    const grandchild = await app.modules.tagPicker.createFolder("Deep", child);
    const before = await app.folders();
    await expect(
      app.modules.tagPicker.reorderFolderChild({
        sourceLocationId: root,
        targetLocationId: { from, child, grandchild }[target],
        reorderedEntity: { id: from, type: "folder", newOrder: 1000 },
      }),
    ).rejects.toThrow("A folder cannot move into itself");
    expect(await app.folders()).toEqual(before);
  },
);

it("keeps the item in its folder when another device deletes the target during the move", async () => {
  const app = await setupTagFoldersApp();
  const { from, to, tag } = app.ids;
  const targetRead = app.holdNext("user_folders");
  const moving = move(app, "tag");
  await targetRead.reached;
  await app.sql.query("delete from public.user_folders where id = $1", [to]);
  targetRead.release();

  await expect(moving).rejects.toThrow();
  expect(await app.placesOf(tag)).toEqual([from]);
});

describe("changes at the same time", () => {
  const add = (
    tab: Pick<App["modules"]["tagPicker"], "addViewToFolder">,
    folderId: string,
  ) => {
    const viewId = crypto.randomUUID();
    return tab.addViewToFolder({ folderId, viewId }).then(() => viewId);
  };

  it("keep each other in one tab", async () => {
    const app = await setupTagFoldersApp();
    const { tagPicker } = app.modules;
    const views = await Promise.all([
      add(tagPicker, app.ids.to),
      add(tagPicker, app.ids.to),
    ]);
    const members = (await app.folder(app.ids.to))?.members;
    expect(members?.map(({ id }) => id)).toEqual(views);
  });

  it("keep each other in two tabs", async () => {
    const app = await setupTagFoldersApp();
    const views = await Promise.all([
      add(app.openTab(), app.ids.to),
      add(app.openTab(), app.ids.to),
    ]);
    const members = (await app.folder(app.ids.to))?.members;
    expect(members?.map(({ id }) => id).sort()).toEqual(views.sort());
  });

  it("keep each other on two devices", async () => {
    const app = await setupTagFoldersApp();
    const { to } = app.ids;
    const device = app.openTab({
      request: async (_name: string, run: () => unknown) => run(),
    } as unknown as LockManager);
    const targetRead = app.holdNext("user_folders");
    const first = add(app.modules.tagPicker, to);
    await targetRead.reached;
    const membersRead = app.holdNext("user_folders");
    targetRead.release();
    await membersRead.reached;
    const second = await add(device, to);
    membersRead.release();
    expect((await app.folder(to))?.members.map(({ id }) => id)).toEqual([
      second,
    ]);
    const views = [second, await first];
    expect((await app.folder(to))?.members.map(({ id }) => id)).toEqual(views);
  });

  it("keep a moved tag and a removed folder member apart", async () => {
    const app = await setupTagFoldersApp();
    const { from, to, tag, child } = app.ids;
    await Promise.all([
      move(app, "tag"),
      app.openTab().removeFolderMember({ folderId: from, memberId: child }),
    ]);
    expect(await app.placesOf(tag)).toEqual([to]);
    expect(await app.placesOf(child)).toEqual([]);
  });
});

describe("a deleted folder", () => {
  it("leaves each list, and its child folder goes to its parent", async () => {
    const app = await setupTagFoldersApp();
    const { root, from, to, child } = app.ids;
    await app.modules.tagPicker.deleteFolder(from);
    expect(await app.folder(from)).toBeUndefined();
    expect(await app.placesOf(from)).toEqual([]);
    expect(await app.folder(child)).toMatchObject({ parent_id: root });
    expect((await app.folder(root))?.members.map(({ id }) => id)).toEqual([
      to,
      child,
    ]);
  });

  // Write 4 is the one that the database makes for the deletion.
  it.each([1, 2, 3, 4, 5])(
    "is in the tree or gone when write %i fails, and a repeat completes it",
    async (write) => {
      const app = await setupTagFoldersApp();
      const { root, from, child } = app.ids;
      const acceptFolderWrites = await app.refuseFolderWrite(write);

      await expect(app.modules.tagPicker.deleteFolder(from)).rejects.toThrow(
        REFUSED,
      );
      expect(await app.placesOf(from)).toEqual([root]);
      const childPlaces = [
        ...(write < 5 ? [from] : []),
        ...(write > 1 ? [root] : []),
      ];
      expect(await app.placesOf(child)).toEqual(childPlaces.sort());

      await acceptFolderWrites();
      await app.modules.tagPicker.deleteFolder(from);
      expect(await app.folder(from)).toBeUndefined();
      expect(await app.placesOf(from)).toEqual([]);
      expect(await app.folder(child)).toMatchObject({ parent_id: root });
      expect(await app.placesOf(child)).toEqual([root]);
      await expect(app.modules.tagPicker.deleteFolder(from)).rejects.toThrow(
        "Folder not found",
      );
    },
  );

  it("leaves both places after a move that stopped, and keeps its moved child", async () => {
    const app = await setupTagFoldersApp();
    const { from, to, child } = app.ids;
    const acceptFolderWrites = await app.refuseFolderWrite(3);
    await expect(move(app, "child")).rejects.toThrow(REFUSED);
    await acceptFolderWrites();

    await app.modules.tagPicker.deleteFolder(from);
    expect(await app.folder(child)).toMatchObject({ parent_id: to });
    expect(await app.placesOf(child)).toEqual([to]);
    await app.modules.tagPicker.deleteFolder(child);
    expect(await app.placesOf(child)).toEqual([]);
  });
});

it("completes a new folder when the caller repeats the request", async () => {
  const app = await setupTagFoldersApp();
  const { to } = app.ids;
  const id = crypto.randomUUID();
  const create = () => app.modules.tagPicker.createFolder("Box", to, id);
  const acceptFolderWrites = await app.refuseFolderWrite(2);
  await expect(create()).rejects.toThrow(REFUSED);
  await acceptFolderWrites();
  await expect(create()).resolves.toBe(id);
  expect(await app.folder(id)).toMatchObject({ parent_id: to });
  expect(await app.placesOf(id)).toEqual([to]);
});

describe("an account change", () => {
  it("does not store a waiting change in the next account", async () => {
    const app = await setupTagFoldersApp();
    const firstRequest = app.holdNext("user_folders");
    const running = app.modules.tagPicker.renameFolder(app.ids.to, "Renamed");
    await firstRequest.reached;
    const waiting = app.modules.tagPicker.createFolder("Waiting", "");
    const rejected = expect(waiting).rejects.toThrow("Your account changed.");
    // The waiting change must ask for the account before the change.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await app.switchTo(app.second);
    firstRequest.release();
    await running;
    await rejected;
    expect(await app.folders(app.second.user.id)).toEqual([]);
    expect(await app.folders()).toHaveLength(4);
  });

  it("stops a move before the next request and loses no place", async () => {
    const app = await setupTagFoldersApp();
    const firstRequest = app.holdNext("user_folders");
    const moving = move(app, "tag");
    const rejected = expect(moving).rejects.toThrow("Your account changed.");
    await firstRequest.reached;
    await app.switchTo(app.second);
    firstRequest.release();
    await rejected;
    expect(await app.placesOf(app.ids.tag)).toEqual([app.ids.from]);
  });
});

it.each([
  ["createFolder", (app: App) => ["Box", app.ids.to]],
  ["renameFolder", (app: App) => [app.ids.to, "Renamed"]],
  ["deleteFolder", (app: App) => [app.ids.to]],
  [
    "addViewToFolder",
    (app: App) => [{ folderId: app.ids.to, viewId: crypto.randomUUID() }],
  ],
  [
    "removeFolderMember",
    (app: App) => [{ folderId: app.ids.from, memberId: app.ids.tag }],
  ],
  [
    "reorderFolderChild",
    (app: App) => [
      {
        sourceLocationId: app.ids.from,
        targetLocationId: app.ids.to,
        reorderedEntity: {
          id: app.ids.tag,
          type: "tag" satisfies FolderMemberType,
          newOrder: 1,
        },
      },
    ],
  ],
] as const)("%s reports its failure one time", async (method, args) => {
  const app = await setupTagFoldersApp();
  await app.refuseFolderWrite(1);
  const change = Reflect.apply(app.modules.tagPicker[method], undefined, [
    ...args(app),
  ]) as Promise<unknown>;
  await expect(change).rejects.toThrow(REFUSED);
  expect(app.services.errorHandling).toMatchObject({
    errors: [
      expect.objectContaining({
        message: expect.stringContaining(REFUSED),
      }),
    ],
  });
});
