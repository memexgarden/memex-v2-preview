import { expect, it, onTestFinished } from "vitest";
import type {
  SharedSearchLinkListItem,
  UpdateSharedSearchLinkMetadataInput,
} from "@app/common/features/sharing/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SearchShareModalLogic } from "./search-share-modal-logic";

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

/**
 * The modal with the real background. Only the update function of the server
 * is a double. The test answers each update.
 */
async function setup() {
  const app = await setupSharedReadApp();
  const updates = holdCloudCalls<UpdateSharedSearchLinkMetadataInput>(
    app.cloud,
    "update-shared-search-link-metadata",
  );
  const logic = new SearchShareModalLogic({
    initialInputs: {
      onUpdateExistingLink: async ({ link, title, description }) => {
        await app.bgModules.search.updateSharedSearchLinkMetadata({
          sharedResourceId: link.sharedResourceId,
          title,
          description,
        });
      },
    },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const saveTitle = (target: SharedSearchLinkListItem, title: string) => {
    logic.startEditingTitle(target);
    logic.setTitleDraft(title);
    return logic.saveTitle(target);
  };
  const saveDescription = (description: string) => {
    logic.startEditingDescription(link);
    logic.setDescriptionDraft(description);
    return logic.saveDescription(link);
  };
  return { logic, updates, saveTitle, saveDescription };
}

it("keeps a new title when the description is saved at the same time", async () => {
  const { logic, updates, saveTitle, saveDescription } = await setup();
  const title = saveTitle(link, "History of hypertext");
  const description = saveDescription("Papers from 1945 to 1995");
  expect(logic.state).toMatchObject({
    savingTitleLinkId: link.sharedResourceId,
    savingDescriptionLinkId: link.sharedResourceId,
  });

  (await updates.next(0)).reply.resolve({ success: true });
  await title;
  (await updates.next(1)).reply.resolve({ success: true });
  await description;

  expect(updates.calls.at(-1)?.input).toEqual({
    sharedResourceId: link.sharedResourceId,
    title: "History of hypertext",
    description: "Papers from 1945 to 1995",
  });
  expect(logic.state).toMatchObject({
    editingTitleLinkId: null,
    editingDescriptionLinkId: null,
    savingTitleLinkId: null,
    savingDescriptionLinkId: null,
  });
}, 30000);

it("saves the description with the old title when the title save fails", async () => {
  const { logic, updates, saveTitle, saveDescription } = await setup();
  const title = saveTitle(link, "History of hypertext");
  const description = saveDescription("Papers from 1945 to 1995");

  const failure = expect(title).rejects.toThrow("offline");
  (await updates.next(0)).reply.reject(new Error("offline"));
  await failure;
  (await updates.next(1)).reply.resolve({ success: true });
  await description;

  expect(updates.calls.at(-1)?.input).toMatchObject({
    title: "Hypertext",
    description: "Papers from 1945 to 1995",
  });
  expect(logic.state).toMatchObject({
    editingTitleLinkId: link.sharedResourceId,
    titleDraft: "History of hypertext",
    savingTitleLinkId: null,
  });
}, 30000);

it("keeps the editor open that the user opened on another link during a save", async () => {
  const { logic, updates, saveTitle } = await setup();
  const title = saveTitle(link, "History of hypertext");
  logic.startEditingTitle(otherLink);
  logic.setTitleDraft("As we may think");

  (await updates.next(0)).reply.resolve({ success: true });
  await title;

  expect(logic.state).toMatchObject({
    editingTitleLinkId: otherLink.sharedResourceId,
    titleDraft: "As we may think",
  });
}, 30000);

it("finishes the running and the waiting save after the modal closes", async () => {
  const { logic, updates, saveTitle, saveDescription } = await setup();
  const title = saveTitle(link, "History of hypertext");
  const description = saveDescription("Papers from 1945 to 1995");
  await updates.next(0);
  await logic.cleanup();

  updates.calls[0].reply.resolve({ success: true });
  await title;
  (await updates.next(1)).reply.resolve({ success: true });
  await description;

  expect(updates.calls.map(({ input }) => input.title)).toEqual([
    "History of hypertext",
    "History of hypertext",
  ]);
}, 30000);
