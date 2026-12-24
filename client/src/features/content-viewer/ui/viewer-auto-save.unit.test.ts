import { expect, it, onTestFinished, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import type { ContentViewerPageInputs } from "./page-model";
import { createTestContentViewerInputs } from "./test-content-viewer-page";

/**
 * The reader in the real app with its background and database. These tests
 * check which account a request is for and what the reader shows. The browser
 * scenario switch-account-during-reader-save checks the stored owner with the
 * real save function, which a client test cannot run.
 */
async function setup(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp(options);
  const { cloud, globalLogic } = app;
  const saves = holdCloudCalls<{ data: Partial<ContentEntity> }>(
    cloud,
    "save-content-entity",
  );
  const requests = vi.spyOn(cloud, "callFunction");
  const open = async (inputs: Partial<ContentViewerPageInputs>) => {
    const initialInputs: ContentViewerPageInputs = {
      ...createTestContentViewerInputs(inputs).initialInputs,
      context: {
        globalLogic,
        events: globalLogic.events,
        bgModules: app.bgModules,
        services: app.uiServices,
        // Only a PDF reads the storage of the reader.
        storage: {},
      } as unknown as ContentViewerPageInputs["context"],
    };
    const logic = new ContentViewerPageLogic({ initialInputs });
    await logic.initialize();
    onTestFinished(() => logic.cleanup());
    return {
      logic,
      openNext: (next: Partial<ContentViewerPageInputs>) =>
        logic.receiveInputs({ ...initialInputs, ...next }),
    };
  };
  return {
    ...app,
    saves,
    open,
    /** Answers a save as the server does for a link that it did not have. */
    acceptSave: async (index = 0) => {
      const { input, reply } = await saves.next(index);
      const entity = {
        type: "web",
        created_at: 1,
        updated_at: 1,
        ...input.data,
        id: crypto.randomUUID() as string,
      };
      reply.resolve({ entity, entities: [entity], isNew: true });
      return entity.id;
    },
    /** The account of each save request, by the token that the server reads. */
    savedFor: () =>
      requests.mock.calls
        .filter(([name]) => String(name) === "save-content-entity")
        .map(
          ([, , call]) =>
            [app.first, app.second].find(
              (session) => session.access_token === call?.accessToken,
            )?.user.id,
        ),
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

const newVideoUrl = () =>
  `https://www.youtube.com/watch?v=${crypto.randomUUID().slice(0, 11)}`;
const newChatUrl = () => `https://chatgpt.com/share/${crypto.randomUUID()}`;

it("saves a document again when the next account opens it in the same reader", async () => {
  const app = await setup();
  const url = newVideoUrl();
  const reader = await app.open({ url });
  await app.saves.next();
  await app.signInOtherAccount();
  const savedId = await app.acceptSave();

  reader.openNext({ url: newVideoUrl() });
  await app.saves.next(1);
  reader.openNext({ url });
  await app.saves.next(2);

  expect(app.globalLogic.state.contentEntities[savedId]).toBeUndefined();
  expect(app.savedFor()).toEqual([
    app.firstUser.id,
    app.secondUser.id,
    app.secondUser.id,
  ]);
}, 30_000);

it("shows the saved document when the user loads during the save", async () => {
  const app = await setup({ signedOut: true });
  const { logic } = await app.open({ url: newVideoUrl() });
  await app.saves.next();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  const savedId = await app.acceptSave();

  await vi.waitFor(() =>
    expect(logic.state.resolution?.resolvedDocument.entity.id).toBe(savedId),
  );
}, 30_000);

it("does not show a chat link that was saved for the previous account", async () => {
  const app = await setup();
  const reader = await app.open({ url: newChatUrl() });
  await app.saves.next();
  await app.signInOtherAccount();

  const savedId = await app.acceptSave();

  await vi.waitFor(() =>
    expect(reader.logic.state.loadError).toBe("Your account changed."),
  );
  expect(app.globalLogic.state.contentEntities[savedId]).toBeUndefined();

  // The same reader opens a chat link for the next account.
  reader.openNext({ url: newChatUrl() });
  await app.acceptSave(1);
  await vi.waitFor(() => expect(reader.logic.state.loadState).toBe("success"));
  expect(app.savedFor()).toEqual([app.firstUser.id, app.secondUser.id]);
}, 30_000);

it("does not save a chat link for the account that signed in during the load", async () => {
  const app = await setup();
  const lookups = holdCloudCalls(app.cloud, "get-content-entities");
  const opening = app.open({
    contentId: crypto.randomUUID(),
    url: newChatUrl(),
  });
  const { reply } = await lookups.next();
  await app.signInOtherAccount();

  reply.resolve([]);

  const { logic } = await opening;
  await vi.waitFor(() =>
    expect(logic.state.loadError).toBe("Your account changed."),
  );
  expect(app.saves.calls).toEqual([]);
}, 30_000);
