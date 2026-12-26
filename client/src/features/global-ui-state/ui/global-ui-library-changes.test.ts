import { expect, it } from "vitest";
import { setupTagFoldersApp } from "@/features/tag-picker/logic/test-tag-folders-app";
import { setupViewsPage } from "@/features/views/ui/test-fixtures/views-page";

const LIST = "list_library_resources";

async function setupFolders() {
  const app = await setupTagFoldersApp();
  const { globalLogic, ids, paths } = app;
  const { tags } = globalLogic.plugins;
  await tags.loadAllTagsIntoCache();
  const earlierReads = paths.filter((path) => path === LIST).length;
  return {
    ...app,
    tags,
    load: () =>
      globalLogic.loadLibraryResourcesIntoGlobalCache({ force: true }),
    rename: (name: string) =>
      tags.renameTagOrFolder({ id: ids.from, name, type: "folder" }),
    shownName: () => tags.state.tagFolders[ids.from]?.name,
    reads: () => paths.filter((path) => path === LIST).length - earlierReads,
  };
}

it("keeps a view that the user created during a load", async () => {
  const { logic, globalLogic, holdNext, cachedTitles } = await setupViewsPage({
    savedTitle: "First",
  });
  const oldList = holdNext(LIST);
  const load = globalLogic.loadLibraryResourcesIntoGlobalCache({ force: true });
  await oldList.reached;
  logic.openCreateModal({ titleDraft: "Second" });
  await logic.createView();
  oldList.release();
  const { views } = await load;
  expect(views.map((view) => view.title).sort()).toEqual(["First", "Second"]);
  expect(cachedTitles().sort()).toEqual(["First", "Second"]);
});

it("keeps the new name of a folder that the user renamed during a load", async () => {
  const { load, rename, shownName, reads, holdNext } = await setupFolders();
  const oldList = holdNext(LIST);
  const loading = load();
  await oldList.reached;
  await rename("New");
  oldList.release();
  await loading;
  expect(shownName()).toBe("New");
  expect(reads()).toBe(2);
});

it("keeps the new name of a folder when a load ends before its save", async () => {
  const { load, rename, shownName, holdNext, holdRequests, ...app } =
    await setupFolders();
  const names: (string | undefined)[] = [];
  const stop = app.tags.subscribe(() => names.push(shownName()));
  const saves = holdRequests("PATCH", ["user_folders"]);
  const saving = rename("New");
  await expect.poll(() => saves.length).toBe(1);
  const oldList = holdNext(LIST);
  const loading = load();
  await oldList.reached;
  oldList.release();
  // The next request shows that the answer of the load arrived.
  await app.bgModules.libraryResources.listResources({
    scope: { type: "currentUser" },
  });
  saves[0].release();
  await Promise.all([saving, loading]);
  stop();
  expect(shownName()).toBe("New");
  expect(new Set(names)).toEqual(new Set(["New"]));
});

it("reads at most one more time when the user changes a folder during each read", async () => {
  const { load, rename, shownName, reads, holdNext } = await setupFolders();
  const first = holdNext(LIST);
  const loading = load();
  await first.reached;
  await rename("New");
  const second = holdNext(LIST);
  first.release();
  await second.reached;
  await rename("Newest");
  second.release();
  await loading;
  expect(shownName()).toBe("Newest");
  expect(reads()).toBe(2);
});

it("keeps the new name of a folder when the load fails", async () => {
  const { load, rename, shownName, holdNext } = await setupFolders();
  const list = holdNext(LIST);
  const loading = load();
  await list.reached;
  await rename("New");
  list.fail(new Error("Connection closed"));
  await expect(loading).rejects.toThrow("Connection closed");
  expect(shownName()).toBe("New");
});

it("shows the next account its library while a save of the earlier account runs", async () => {
  const { load, rename, globalLogic, holdRequests, holdNext, ...app } =
    await setupFolders();
  const saves = holdRequests("PATCH", ["user_folders"]);
  const saving = rename("New");
  await expect.poll(() => saves.length).toBe(1);
  const oldList = holdNext(LIST);
  const loading = Promise.allSettled([load()]);
  await oldList.reached;
  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  oldList.release();
  expect((await loading)[0].status).toBe("rejected");
  await load();
  expect(app.tags.state.tagFolders).not.toHaveProperty(app.ids.from);
  saves[0].release();
  await saving;
  expect(app.tags.state.tagFolders).not.toHaveProperty(app.ids.from);
});
