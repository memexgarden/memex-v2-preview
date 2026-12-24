import { expect, it, onTestFinished } from "vitest";
import type {
  SharedSearchLinkListItem,
  UpdateSharedSearchLinkMetadataInput,
} from "@app/common/features/sharing/types";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp } from "@/features/search/ui/search-container/test-search-app";
import { SearchShareModalLogic } from "@/features/sharing/ui/search-share-modal-logic";

const link: SharedSearchLinkListItem = {
  sharedResourceId: "4f1c0a52-6d0e-4a55-9d3c-0f2f6a2f7b11",
  publicToken: "hypertext-history",
  title: "Hypertext",
  description: "Papers about links",
  definition: { query: "hypertext" },
  createdAt: "2026-01-02T03:04:05.000Z",
};
const otherLink: SharedSearchLinkListItem = {
  ...link,
  sharedResourceId: "9b7e35f4-27c5-4b0c-8a39-55b7d0f0c6de",
  publicToken: "memex-history",
  title: "Memex",
};
const newTitle = "History of hypertext";
const newDescription = "Papers from 1945 to 1995";

/**
 * The share window of a search with the real background. Only the cloud
 * functions are a double. The test answers each update.
 */
async function setup() {
  const app = await setupSearchApp();
  const lists = holdCloudCalls(app.cloud, "list-shared-search-links");
  const updates = holdCloudCalls<UpdateSharedSearchLinkMetadataInput>(
    app.cloud,
    "update-shared-search-link-metadata",
  );
  await app.logic.initialize();
  app.logic.openShareModal();
  (await lists.next()).reply.resolve({ links: [link, otherLink] });
  await expect.poll(() => app.logic.state.sharedLinks).toHaveLength(2);

  const modal = new SearchShareModalLogic({
    initialInputs: {
      onUpdateExistingLink: app.logic.updateExistingSharedSearchLink,
    },
  });
  await modal.initialize();
  onTestFinished(() => modal.cleanup());
  const saveTitle = () => {
    modal.startEditingTitle(link);
    modal.setTitleDraft(newTitle);
    return modal.saveTitle(link);
  };
  const saveDescription = () => {
    modal.startEditingDescription(link);
    modal.setDescriptionDraft(newDescription);
    return modal.saveDescription(link);
  };
  const answer = async (index: number) =>
    (await updates.next(index)).reply.resolve({ success: true });
  const refuse = async (index: number) =>
    (await updates.next(index)).reply.reject(new Error("Server unavailable"));
  const reports = () => app.reportsOf("update-shared-link");
  return {
    ...app,
    lists,
    modal,
    updates,
    saveTitle,
    saveDescription,
    answer,
    refuse,
    reports,
  };
}

const failureMessage = {
  type: "showError",
  errorCategory: "red",
  message: "Could not save the text of the shared link.",
};

it("keeps a new title when the description is saved at the same time", async () => {
  const { logic, modal, updates, saveTitle, saveDescription, answer } =
    await setup();
  const title = saveTitle();
  const description = saveDescription();
  expect(modal.plugins.saves.state.pendingByKey).toEqual({
    [link.sharedResourceId]: 2,
  });

  await answer(0);
  await answer(1);

  expect(await Promise.all([title, description])).toEqual([true, true]);
  expect(updates.calls.at(-1)?.input).toEqual({
    sharedResourceId: link.sharedResourceId,
    title: newTitle,
    description: newDescription,
  });
  expect(logic.state.sharedLinks).toEqual([
    { ...link, title: newTitle, description: newDescription },
    otherLink,
  ]);
  expect(modal.state).toMatchObject({
    editingTitleLinkId: null,
    editingDescriptionLinkId: null,
  });
  expect(modal.plugins.saves.state.pendingByKey).toEqual({});
}, 30_000);

it("keeps both editors open after a failed save, and saves both texts later", async () => {
  const app = await setup();
  const { logic, modal, updates, answer, refuse, reports, shownErrors } = app;
  const title = app.saveTitle();
  const description = app.saveDescription();

  await refuse(0);

  expect(await Promise.all([title, description])).toEqual([false, false]);
  expect(updates.calls).toHaveLength(1);
  expect(modal.state).toMatchObject({
    editingTitleLinkId: link.sharedResourceId,
    titleDraft: newTitle,
    editingDescriptionLinkId: link.sharedResourceId,
    descriptionDraft: newDescription,
  });
  await expect.poll(reports).toEqual(["search:update-shared-link-failed"]);
  expect(modal.plugins.saves.state.errorsByKey).toEqual({
    [link.sharedResourceId]: "Server unavailable",
  });
  expect(shownErrors).toEqual([]);
  expect(logic.state.sharedLinks).toEqual([link, otherLink]);

  const retries = [modal.saveTitle(link), modal.saveDescription(link)];
  await answer(1);
  await answer(2);
  expect(await Promise.all(retries)).toEqual([true, true]);
  expect(modal.plugins.saves.state.errorsByKey).toEqual({});
  expect(logic.state.sharedLinks[0]).toMatchObject({
    title: newTitle,
    description: newDescription,
  });
}, 30_000);

it("keeps the editor open that the user opened on another link during a save", async () => {
  const { modal, saveTitle, answer } = await setup();
  const title = saveTitle();
  modal.startEditingTitle(otherLink);
  modal.setTitleDraft("As we may think");

  await answer(0);
  await title;

  expect(modal.state).toMatchObject({
    editingTitleLinkId: otherLink.sharedResourceId,
    titleDraft: "As we may think",
  });
}, 30_000);

it("finishes the running and the waiting save after the search closes", async () => {
  const { logic, modal, updates, saveTitle, saveDescription, answer } =
    await setup();
  const saves = [saveTitle(), saveDescription()];
  await updates.next(0);
  await modal.cleanup();
  await logic.cleanup();

  await answer(0);
  await answer(1);

  expect(await Promise.all(saves)).toEqual([true, true]);
  expect(updates.calls.map(({ input }) => input)).toEqual([
    expect.objectContaining({
      title: newTitle,
      description: link.description,
    }),
    expect.objectContaining({ title: newTitle, description: newDescription }),
  ]);
}, 30_000);

it.each([
  ["the search closes", "cleanup"],
  ["the share window closes", "closeShareModal"],
] as const)(
  "reports and shows a failed save one time after %s",
  async (_, close) => {
    const { logic, modal, updates, saveTitle, refuse, reports, shownErrors } =
      await setup();
    const title = saveTitle();
    await updates.next(0);
    await modal.cleanup();
    await logic[close]();

    await refuse(0);

    expect(await title).toBe(false);
    await expect.poll(reports).toEqual(["search:update-shared-link-failed"]);
    expect(shownErrors).toEqual([failureMessage]);
  },
  30_000,
);

it.each([
  ["runs", 0],
  ["waits", 1],
])(
  "shows a failure when the user reopens the share window while the save %s",
  async (_, failed) => {
    const app = await setup();
    const { logic, modal, lists, updates, shownErrors } = app;
    const saves = [app.saveTitle(), app.saveDescription()];
    await updates.next(0);
    await modal.cleanup();
    logic.closeShareModal();
    logic.openShareModal();
    (await lists.next(1)).reply.resolve({ links: [link, otherLink] });
    await expect.poll(() => logic.state.sharedLinksLoadState).toBe("success");

    if (failed === 1) await app.answer(0);
    await app.refuse(failed);

    expect(await Promise.all(saves)).toEqual([failed === 1, false]);
    await expect
      .poll(app.reports)
      .toEqual(["search:update-shared-link-failed"]);
    expect(shownErrors).toEqual([failureMessage]);
  },
  30_000,
);

it("shows the result of each save that ended while the window was closed", async () => {
  const { modal, updates, saveTitle, saveDescription, answer, refuse } =
    await setup();
  const saves = [saveTitle(), saveDescription()];
  await updates.next(0);
  await modal.cleanup();
  await answer(0);
  await refuse(1);
  expect(await Promise.all(saves)).toEqual([true, false]);

  await modal.initialize();

  expect(modal.state.unsavedFields[link.sharedResourceId]).toEqual([
    { field: "description", failed: true },
  ]);
  expect(modal.plugins.saves.state.pendingByKey).toEqual({});
}, 30_000);
