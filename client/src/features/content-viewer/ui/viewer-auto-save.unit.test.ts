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
 * only check which account sends a save, so no save gets an answer that says it
 * was stored. The browser scenario switch-account-during-reader-save runs the
 * real save function and checks the stored owner.
 */
async function setup() {
  const app = await setupSharedReadApp();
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
  const { reply } = await app.saves.next();
  await app.signInOtherAccount();
  reply.reject(new Error("The server is not available"));

  reader.openNext({ url: newVideoUrl() });
  await app.saves.next(1);
  reader.openNext({ url });
  await app.saves.next(2);

  expect(app.savedFor()).toEqual([
    app.firstUser.id,
    app.secondUser.id,
    app.secondUser.id,
  ]);
}, 30_000);

it("saves a chat link for the account that opens it after an account change", async () => {
  const app = await setup();
  const reader = await app.open({ url: newChatUrl() });
  await app.saves.next();
  await app.signInOtherAccount();

  reader.openNext({ url: newChatUrl() });
  await app.saves.next(1);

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
    expect(logic.state.loadError).toBe(
      "Your account changed. Check which account is signed in, then try again.",
    ),
  );
  expect(app.saves.calls).toEqual([]);
}, 30_000);
