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
 * The reader in the real app with its background and database. Only the cloud
 * function that saves an item is a double.
 */
async function setup(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp(options);
  const { globalLogic } = app;
  const saves = holdCloudCalls<{ data: Partial<ContentEntity> }>(
    app.cloud,
    "save-content-entity",
  );
  const routes: string[] = [];
  const open = async (inputs: Partial<ContentViewerPageInputs>) => {
    const logic = new ContentViewerPageLogic({
      initialInputs: {
        ...createTestContentViewerInputs(inputs).initialInputs,
        setSearchParams: (params) => void routes.push(params.toString()),
        context: {
          globalLogic,
          events: globalLogic.events,
          bgModules: app.bgModules,
          services: app.uiServices,
          // Only a PDF reads the storage of the reader.
          storage: {},
        } as unknown as ContentViewerPageInputs["context"],
      },
    });
    await logic.initialize();
    onTestFinished(() => logic.cleanup());
    return logic;
  };
  const answerSave = async (index = 0) => {
    const { input, reply } = await saves.next(index);
    const entity = {
      type: "web",
      created_at: 1,
      updated_at: 1,
      ...input.data,
      id: crypto.randomUUID(),
    };
    reply.resolve({ entity, entities: [entity], isNew: true });
    return entity.id;
  };
  return {
    ...app,
    saves,
    routes,
    open,
    answerSave,
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

const newUrl = () => `https://example.com/${crypto.randomUUID()}`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

it("keeps a document that was saved for the previous account out of the next one", async () => {
  const app = await setup();
  const reader = await app.open({ url: newUrl() });
  await app.saves.next();
  await app.signInOtherAccount();

  const savedId = await app.answerSave();

  await settle();
  expect(app.globalLogic.state.contentEntities[savedId]).toBeUndefined();
  expect(reader.state.resolution?.resolvedDocument.entity.id).not.toBe(savedId);
  expect(app.routes).toEqual([]);

  // The next account can save the same document.
  const { resolution } = reader.state;
  reader.setResolution(null);
  reader.setResolution(resolution);
  await app.saves.next(1);
}, 30_000);

it("shows the saved document when the user loads during the save", async () => {
  const app = await setup({ signedOut: true });
  const reader = await app.open({ url: newUrl() });
  await app.saves.next();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  const savedId = await app.answerSave();

  await vi.waitFor(() =>
    expect(reader.state.resolution?.resolvedDocument.entity.id).toBe(savedId),
  );
}, 30_000);

it("does not show a chat link that was saved for the previous account", async () => {
  const app = await setup();
  const reader = await app.open({
    url: `https://chatgpt.com/share/${crypto.randomUUID()}`,
  });
  await app.saves.next();
  await app.signInOtherAccount();

  const savedId = await app.answerSave();

  await vi.waitFor(() => expect(reader.state.loadState).toBe("error"));
  expect(app.globalLogic.state.contentEntities[savedId]).toBeUndefined();
}, 30_000);
