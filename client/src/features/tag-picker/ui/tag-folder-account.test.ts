import { expect, it } from "vitest";
import { setupTagFoldersApp } from "../logic/test-tag-folders-app";

async function setup() {
  const app = await setupTagFoldersApp();
  const { globalLogic, sql, firstUser, secondUser } = app;
  const { tags } = globalLogic.plugins;
  await tags.loadAllTagsIntoCache();
  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  return {
    ...app,
    tags,
    messages,
    stored: async () =>
      (
        await sql.query(
          "select id, user_id, name, parent_id, members from public.user_folders where user_id in ($1,$2) order by id",
          [firstUser.id, secondUser.id],
        )
      ).rows,
    // Keep the IDs in the old picker valid targets for the next account.
    giveFoldersToSecond: () =>
      sql.query(
        "update public.user_folders set user_id = $2 where user_id = $1",
        [firstUser.id, secondUser.id],
      ),
    switchAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(secondUser);
    },
    placeTag: () =>
      tags.createTagOrFolder({
        type: "tag",
        name: "Alpha",
        parent_id: app.ids.to,
        position: 1000,
      }),
  };
}

type App = Awaited<ReturnType<typeof setup>>;

const changes: [string, (app: App) => Promise<unknown>][] = [
  [
    "createFolder",
    ({ tags, ids }) =>
      tags.createTagOrFolder({
        name: "Box",
        type: "folder",
        parent_id: ids.to,
        position: 1000,
      }),
  ],
  [
    "renameFolder",
    ({ tags, ids }) =>
      tags.renameTagOrFolder({
        id: ids.to,
        name: "Renamed",
        type: "folder",
      }),
  ],
  [
    "deleteFolder",
    ({ tags, ids }) => tags.deleteTagOrFolder({ id: ids.to, type: "folder" }),
  ],
  [
    "removeFolderMember",
    ({ tags, ids }) =>
      tags.removeFolderMember({ folderId: ids.from, memberId: ids.tag }),
  ],
  [
    "moveTagOrFolder",
    ({ tags, ids }) =>
      tags.moveTagOrFolder({
        itemId: ids.tag,
        oldparent_id: ids.from,
        newparent_id: ids.to,
        newPosition: 1000,
      }),
  ],
];

it.each(changes)("keeps %s out of the next account", async (_, change) => {
  const app = await setup();
  await app.giveFoldersToSecond();
  const before = await app.stored();
  await app.switchTo(app.second);
  expect(app.globalLogic.state.user?.id).toBe(app.firstUser.id);
  const saving = change(app);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  await saving;
  expect(await app.stored()).toEqual(before);
  expect(app.messages).toEqual([]);
  expect(app.services.errorHandling).toMatchObject({ errors: [] });
});

it("keeps reorderFolderChild in the account that requested the tag", async () => {
  const app = await setup();
  await app.giveFoldersToSecond();
  const before = await app.stored();
  const lookup = app.holdNext("user_tags");
  const saving = app.placeTag();
  await lookup.reached;
  const readBack = app.holdNext("user_tags");
  lookup.release();
  await readBack.reached;
  await app.switchAccount();
  readBack.release();
  await saving;
  expect(await app.stored()).toEqual(before);
  expect(app.messages).toEqual([]);
  expect(app.services.errorHandling).toMatchObject({ errors: [] });
});

it.each([
  ...changes,
  ["reorderFolderChild", (app: App) => app.placeTag()] as const,
])("persists %s in the same account", async (_, change) => {
  const app = await setup();
  const before = await app.stored();
  await change(app);
  expect(await app.stored()).not.toEqual(before);
  expect(await app.folders(app.secondUser.id)).toEqual([]);
  expect(app.messages).toEqual([]);
});
