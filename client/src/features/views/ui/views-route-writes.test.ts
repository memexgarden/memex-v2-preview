import { expect, it, onTestFinished } from "vitest";
import {
  libraryScope,
  setupLinkedViewPage,
  setupViewsPage,
} from "./test-fixtures/views-page";

const LIST = "list_library_resources";
const countReads = (paths: string[]) =>
  paths.filter((path) => path === LIST).length;

it("stores one submitted create after the page restarts and keeps the new editor", async () => {
  const { logic, holdNext, titles, cachedTitles } = await setupViewsPage();
  const gate = holdNext("create_view_with_ai");
  logic.openCreateModal({ titleDraft: "First" });
  const save = logic.createView();
  await logic.createView();
  await logic.cleanup();
  await logic.initialize();
  logic.openCreateModal({ titleDraft: "Second" });
  await gate.reached;
  gate.release();
  await save;
  expect(await titles()).toEqual(["First"]);
  expect(cachedTitles()).toEqual(["First"]);
  expect(logic.state.titleDraft).toBe("Second");
  expect(logic.state.isCreateModalOpen).toBe(true);
});

it("keeps a replacement create draft from inputs when an earlier save resolves without restarting", async () => {
  const { logic, holdNext, titles, cachedTitles } = await setupViewsPage();
  const gate = holdNext("create_view_with_ai");
  logic.openCreateModal({ titleDraft: "Draft A" });
  const saveA = logic.createView();
  await gate.reached;
  const handled: unknown[] = [];
  const openRequest = {
    createDraft: { titleDraft: "Draft B", descriptionDraft: "Next" },
  };
  logic.receiveInputs({
    openRequest,
    onOpenRequestHandled: (request) => handled.push(request),
  });
  expect(handled).toEqual([openRequest]);
  gate.release();
  await saveA;
  expect(await titles()).toEqual(["Draft A"]);
  expect(cachedTitles()).toEqual(["Draft A"]);
  expect(logic.state.views.map((view) => view.title)).toEqual(["Draft A"]);
  expect(logic.state).toMatchObject({
    isCreateModalOpen: true,
    createState: "pristine",
    createError: null,
    titleDraft: "Draft B",
    descriptionDraft: "Next",
  });
});

it("reports and surfaces a failed earlier save without disturbing a replacement create draft", async () => {
  const { logic, globalLogic, holdNext, cachedTitles, capturedErrors } =
    await setupViewsPage();
  const messages: string[] = [];
  onTestFinished(
    globalLogic.events.listen((event) => {
      if (event.type === "showError") messages.push(event.message);
    }),
  );
  const gate = holdNext("create_view_with_ai");
  logic.openCreateModal({ titleDraft: "Draft A" });
  const saveA = logic.createView();
  await gate.reached;
  logic.receiveInputs({
    openRequest: {
      createDraft: { titleDraft: "Draft B", descriptionDraft: "Next" },
    },
  });
  gate.fail(new Error("Connection closed"));
  await saveA;
  expect(cachedTitles()).toEqual([]);
  expect(logic.state.views).toEqual([]);
  expect(logic.state).toMatchObject({
    isCreateModalOpen: true,
    createState: "pristine",
    createError: null,
    titleDraft: "Draft B",
    descriptionDraft: "Next",
  });
  expect(messages).toEqual(["Something went wrong"]);
  await expect
    .poll(() => capturedErrors)
    .toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: { context: "View save failed", errorClass: "red" },
      }),
    );
});

it("surfaces a failed save after the page restarts without putting a stale error on the new page", async () => {
  const { logic, globalLogic, holdNext, capturedErrors } =
    await setupViewsPage();
  const messages: string[] = [];
  onTestFinished(
    globalLogic.events.listen((event) => {
      if (event.type === "showError") messages.push(event.message);
    }),
  );
  const gate = holdNext("create_view_with_ai");
  logic.openCreateModal({ titleDraft: "Draft A" });
  const saveA = logic.createView();
  await gate.reached;
  await logic.cleanup();
  await logic.initialize();
  gate.fail(new Error("Connection closed"));
  await saveA;
  expect(logic.state).toMatchObject({
    createState: "pristine",
    createError: null,
  });
  expect(messages).toEqual(["Something went wrong"]);
  await expect
    .poll(() => capturedErrors)
    .toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: { context: "View save failed", errorClass: "red" },
      }),
    );
});

it("deletes a view after the page restarts and clears its deleting mark", async () => {
  const { logic, holdNext, titles, cachedTitles, confirm } =
    await setupViewsPage({ savedTitle: "Old" });
  const gate = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await gate.reached;
  await logic.cleanup();
  await logic.initialize();
  gate.release();
  await deletion;
  expect(await titles()).toEqual([]);
  expect(cachedTitles()).toEqual([]);
  expect(logic.state.views).toEqual([]);
  expect(logic.state.deletingViewId).toBeNull();
});

it("keeps a replacement create draft opened during delete confirmation when the deletion succeeds", async () => {
  const { logic, titles, cachedTitles } = await setupViewsPage({
    savedTitle: "Old",
  });
  logic.openEditModal(logic.state.views[0]!);
  const deletion = logic.deleteEditingView();
  await expect
    .poll(() => logic.plugins.confirmation.state.request)
    .not.toBeNull();
  logic.receiveInputs({
    openRequest: {
      createDraft: { titleDraft: "Draft B", descriptionDraft: "Next" },
    },
  });
  logic.plugins.confirmation.confirm();
  await deletion;
  expect(await titles()).toEqual([]);
  expect(cachedTitles()).toEqual([]);
  expect(logic.state.views).toEqual([]);
  expect(logic.state).toMatchObject({
    isCreateModalOpen: true,
    createState: "pristine",
    createError: null,
    editingViewId: null,
    deletingViewId: null,
    titleDraft: "Draft B",
    descriptionDraft: "Next",
  });
});

it("reports and surfaces a failed deletion without disturbing a replacement create draft", async () => {
  const {
    logic,
    globalLogic,
    holdNext,
    cachedTitles,
    confirm,
    capturedErrors,
  } = await setupViewsPage({ savedTitle: "Old" });
  const messages: string[] = [];
  onTestFinished(
    globalLogic.events.listen((event) => {
      if (event.type === "showError") messages.push(event.message);
    }),
  );
  logic.openEditModal(logic.state.views[0]!);
  const gate = holdNext("delete_view_with_ai");
  const deletion = logic.deleteEditingView();
  await confirm();
  await gate.reached;
  logic.receiveInputs({
    openRequest: {
      createDraft: { titleDraft: "Draft B", descriptionDraft: "Next" },
    },
  });
  gate.fail(new Error("Connection closed"));
  await deletion;
  expect(cachedTitles()).toEqual(["Old"]);
  expect(logic.state.views.map((view) => view.title)).toEqual(["Old"]);
  expect(logic.state).toMatchObject({
    isCreateModalOpen: true,
    createState: "pristine",
    createError: null,
    editingViewId: null,
    deletingViewId: null,
    titleDraft: "Draft B",
    descriptionDraft: "Next",
  });
  expect(messages).toEqual(["The View could not be deleted. Try again."]);
  await expect
    .poll(() => capturedErrors)
    .toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: { context: "View deletion failed", errorClass: "red" },
      }),
    );
});

it("stores a submitted access change after the page closes", async () => {
  const { logic, globalLogic, holdNext, sql, paths } = await setupViewsPage({
    savedTitle: "Open",
  });
  const view = logic.state.views[0]!;
  const reads = countReads(paths);
  const gate = holdNext("set_view_public");
  logic.openShareModal(view);
  const save = logic.setSharingViewPublic(true);
  await logic.cleanup();
  await gate.reached;
  gate.release();
  await save;
  const { rows } = await sql.query<{ access_mode: string }>(
    "select access_mode from public.shared_resources where view_id = $1",
    [view.id],
  );
  expect(rows).toEqual([{ access_mode: "public" }]);
  expect(
    globalLogic.plugins.views.state.views.map(
      (view) => view.sharing?.accessMode,
    ),
  ).toEqual(["public"]);
  expect(countReads(paths)).toBe(reads + 1);
});

it("deletes a view after the page closes", async () => {
  const { logic, holdNext, titles, cachedTitles, confirm, paths } =
    await setupViewsPage({ savedTitle: "Old" });
  const reads = countReads(paths);
  const gate = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await gate.reached;
  await logic.cleanup();
  gate.release();
  await deletion;
  expect(await titles()).toEqual([]);
  expect(cachedTitles()).toEqual([]);
  expect(countReads(paths)).toBe(reads + 1);
});

it("removes a view link after the page closes", async () => {
  const { logic, cachedLinks, confirm, paths, removal, link } =
    await setupLinkedViewPage();
  expect(cachedLinks()).toEqual([link]);
  const reads = countReads(paths);
  const deletion = logic.deleteSharedViewLink(link);
  await confirm();
  await removal.reached;
  await logic.cleanup();
  removal.finish();
  await deletion;
  expect(cachedLinks()).toEqual([]);
  expect(countReads(paths)).toBe(reads + 1);
});

it("replaces a library read that started before the deletion", async () => {
  const { logic, globalLogic, holdNext, cachedTitles, confirm } =
    await setupViewsPage({ savedTitle: "Old" });
  // The held answer already has the list with the view.
  const oldList = holdNext(LIST);
  const oldRead = globalLogic.loadLibraryResourcesIntoGlobalCache({
    force: true,
  });
  await oldList.reached;
  const write = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await write.reached;
  await logic.cleanup();
  write.release();
  await deletion;
  expect(cachedTitles()).toEqual([]);
  oldList.release();
  expect((await oldRead).views.map((view) => view.title)).toEqual(["Old"]);
  expect(cachedTitles()).toEqual([]);
});

it("keeps a deleted view out when other views change during both reads after it", async () => {
  const { logic, globalLogic, storage, firstUser, cachedTitles, ...page } =
    await setupViewsPage({ savedTitle: "Plants" });
  await storage.views.createView(firstUser.id, {
    title: "Animals",
    scope: libraryScope,
  });
  await logic.loadViews({ force: true });
  const findView = (title: string) =>
    logic.state.views.find((view) => view.title === title)!;
  const firstList = page.holdNext(LIST);
  const deletion = logic.deleteView(findView("Plants"));
  await page.confirm();
  await firstList.reached;
  logic.openCreateModal({ titleDraft: "Reading" });
  await logic.createView();
  const secondList = page.holdNext(LIST);
  firstList.release();
  await secondList.reached;
  logic.openEditModal(findView("Animals"));
  logic.setTitleDraft("Birds");
  await logic.createView();
  secondList.release();
  await deletion;
  const expected = ["Birds", "Reading"];
  expect(await page.titles()).toEqual(expected);
  expect(cachedTitles().sort()).toEqual(expected);
  expect(logic.state.views.map((view) => view.title).sort()).toEqual(expected);
});

it("keeps showing a view that the server did not delete", async () => {
  const { logic, holdNext, cachedTitles, confirm } = await setupViewsPage({
    savedTitle: "Plants",
  });
  const write = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await write.reached;
  write.fail(new Error("Connection closed"));
  await deletion;
  expect(cachedTitles()).toEqual(["Plants"]);
  expect(logic.state.views.map((view) => view.title)).toEqual(["Plants"]);
  expect(logic.state.createError).toBe(
    "The View could not be deleted. Try again.",
  );
});

it("reads the views only for the stored write when an earlier one fails", async () => {
  const { logic, globalLogic, paths, confirm, link, ...page } =
    await setupLinkedViewPage();
  const reads = countReads(paths);
  logic.openShareModal(logic.state.views[0]!);
  const removal = logic.deleteSharedViewLink(link);
  await confirm();
  await page.removal.reached;
  const access = logic.setSharingViewPublic(true);
  await logic.cleanup();
  page.removal.fail(new Error("Removal failed"));
  await Promise.all([removal, access]);
  expect(countReads(paths)).toBe(reads + 1);
  expect(
    globalLogic.plugins.views.state.views.map(
      (view) => view.sharing?.accessMode,
    ),
  ).toEqual(["public"]);
  expect(page.cachedLinks()).toEqual([link]);
});

it("keeps the views of the old account out when the account changes during the renewal", async () => {
  const { logic, holdNext, cachedTitles, confirm, ...page } =
    await setupViewsPage({ savedTitle: "Old" });
  await page.storage.views.createView(page.firstUser.id, {
    title: "First account",
    scope: libraryScope,
  });
  const write = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await write.reached;
  await logic.cleanup();
  const renewal = holdNext(LIST);
  write.release();
  await renewal.reached;
  await page.signInSecondAccount();
  renewal.release();
  await deletion;
  expect(cachedTitles()).toEqual([]);
  expect(page.capturedErrors).toEqual([]);
});

it("reads no views when the account changes before the write ends", async () => {
  const { logic, holdNext, cachedTitles, confirm, paths, ...page } =
    await setupViewsPage({ savedTitle: "Old" });
  const reads = countReads(paths);
  const write = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await write.reached;
  await logic.cleanup();
  await page.signInSecondAccount();
  write.release();
  await deletion;
  expect(cachedTitles()).toEqual([]);
  expect(countReads(paths)).toBe(reads);
});

it("reports a failed renewal one time and not as a failed deletion", async () => {
  const { logic, globalLogic, holdNext, titles, confirm, ...page } =
    await setupViewsPage({ savedTitle: "Old" });
  const messages: string[] = [];
  onTestFinished(
    globalLogic.events.listen((event) => {
      if (event.type === "showError") messages.push(event.message);
    }),
  );
  const write = holdNext("delete_view_with_ai");
  const deletion = logic.deleteView(logic.state.views[0]!);
  await confirm();
  await write.reached;
  await logic.cleanup();
  const renewal = holdNext(LIST);
  write.release();
  await renewal.reached;
  renewal.fail(new Error("Connection closed"));
  await deletion;
  expect(await titles()).toEqual([]);
  expect(messages).toEqual([
    expect.stringMatching(/^Could not load views and tags: /),
  ]);
  await expect.poll(() => page.capturedErrors).toHaveLength(1);
  expect(page.capturedErrors[0]).toMatchObject({
    options: { context: "global-ui-state:library-resources-load" },
  });
});

it("reports a link removal that fails after the page closes", async () => {
  const { logic, capturedErrors, confirm, removal, link } =
    await setupLinkedViewPage();
  const deletion = logic.deleteSharedViewLink(link);
  await confirm();
  await removal.reached;
  await logic.cleanup();
  removal.fail(new Error("Removal failed"));
  await deletion;
  await expect
    .poll(() => capturedErrors)
    .toContainEqual(
      expect.objectContaining({
        type: "captureError",
        options: { context: "View link deletion failed", errorClass: "red" },
      }),
    );
});

it("keeps the replacement draft when the previous discard prompt is confirmed", async () => {
  const { logic } = await setupViewsPage();
  logic.openCreateModal({ titleDraft: "First" });
  logic.setTitleDraft("Edited");
  expect(logic.requestCloseCreateModal()).toBe(false);
  await expect
    .poll(() => logic.plugins.confirmation.state.request)
    .not.toBeNull();

  logic.openCreateModal({ titleDraft: "Second" });
  logic.plugins.confirmation.confirm();
  await Promise.resolve();
  expect(logic.state.isCreateModalOpen).toBe(true);
  expect(logic.state.titleDraft).toBe("Second");
});

it("reports a failed save after cleanup without notifying the next account", async () => {
  const page = await setupViewsPage();
  const messages: string[] = [];
  onTestFinished(
    page.globalLogic.events.listen((event) => {
      if (event.type === "showError") messages.push(event.message);
    }),
  );
  const gate = page.holdNext("create_view_with_ai");
  page.logic.openCreateModal({ titleDraft: "First account" });
  const save = page.logic.createView();
  await gate.reached;
  await page.logic.cleanup();
  await page.signInSecondAccount();
  gate.fail(new Error("Connection closed"));
  await save;

  await expect
    .poll(() =>
      page.capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
    )
    .toEqual(["View save failed"]);
  expect(messages).toEqual([]);
});
