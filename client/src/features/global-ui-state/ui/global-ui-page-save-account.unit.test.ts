// @vitest-environment happy-dom
import { createClient } from "@supabase/supabase-js";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

const unsavedPage = {
  ...buildPageEntity("page-1"),
  unsaved: true,
} as ContentEntity;

/** The real page save Logic. The account and the server answer are doubles. */
function createBackground() {
  const url = "http://127.0.0.1:54321";
  const db = createClient<CommonDatabase>(url, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      storageKey: crypto.randomUUID(),
    },
    global: {
      fetch: async () => {
        throw new Error("A page save must not read the database directly");
      },
    },
  });
  const transport = new DirectRpcTransport();
  const browser = {
    webExtAPIs: setupMockChrome({ tabId: 1, baseUrl: url }),
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const services = setupBackgroundTestServices({
    ...browser,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => url,
    getFunctionsUrl: () => url,
  });
  vi.spyOn(services.auth, "getCurrentUser").mockResolvedValue({
    uid: "user-1",
  } as never);
  vi.spyOn(services.auth, "getCurrentSession").mockResolvedValue({
    accessToken: "token",
    user: { uid: "user-1", id: "user-1" },
  } as never);
  const reply = Promise.withResolvers<unknown>();
  const callFunction = vi
    .spyOn(services.cloudFunctions, "callFunction")
    .mockReturnValue(reply.promise as never);
  const logic = createPageInteractionsBackground({
    ...browser,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
  });
  onTestFinished(() => logic.cleanup());
  return { logic, reply, callFunction };
}

/** Starts a page save, changes the account and gives the page to that account. */
async function saveAcrossAccountChange(responseMode?: "receipt") {
  const { logic, reply, callFunction } = createBackground();
  const { globalLogic, capturedErrors, bgModules } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      modules: {
        pageInteractions: logic,
        errorHandling: { events: new EventEmitter(), remoteInterface: {} },
        onboarding: { events: new EventEmitter(), remoteInterface: {} },
      } as unknown as CoreBackgroundModules,
    });
  const saving = responseMode
    ? globalLogic["runContentEntitySaveProcess"]({
        sourceEntity: unsavedPage,
        saveOperation: () =>
          bgModules.pageInteractions.saveContentEntity({
            data: buildPageEntity("page-1"),
            responseMode,
          }),
      })
    : globalLogic.saveUnsavedContentEntity(unsavedPage);
  await vi.waitFor(() => expect(callFunction).toHaveBeenCalledOnce());
  globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
  globalLogic.addContentEntitiesToCache([
    { ...buildPageEntity("page-1"), title: "Second account" } as ContentEntity,
  ]);
  const updates: unknown[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "entityUpdated") updates.push(event.entity);
  });
  return { globalLogic, saving, reply, capturedErrors, updates };
}

it("does not show a saved page of an earlier account", async () => {
  const f = await saveAcrossAccountChange();
  const entity = { ...buildPageEntity("page-1"), title: "First account" };
  f.reply.resolve({ entity, entities: [entity], isNew: true });
  await expect(f.saving).resolves.toMatchObject({ title: "First account" });
  expect(f.globalLogic.state.contentEntities["page-1"]).toMatchObject({
    title: "Second account",
  });
  expect(f.updates).toEqual([]);
});

it("does not track a receipt of an earlier account", async () => {
  const f = await saveAcrossAccountChange("receipt");
  f.reply.resolve({ processingRequestId: "request-1" });
  await expect(f.saving).resolves.toMatchObject({ jobId: "request-1" });
  expect(f.globalLogic.state.contentEntities["page-1"]).toMatchObject({
    title: "Second account",
  });
  expect(f.updates).toEqual([]);
});

it("reports a failed save of an earlier account and leaves the page alone", async () => {
  const f = await saveAcrossAccountChange();
  const error = new Error("Save refused");
  f.reply.reject(error);
  await expect(f.saving).rejects.toThrow("Save refused");
  expect(f.capturedErrors).toMatchObject([
    { options: { context: "global-ui-state:content-save" } },
  ]);
  expect(f.globalLogic.state.contentEntities["page-1"]).toMatchObject({
    title: "Second account",
  });
  expect(f.globalLogic.state.contentEntities["page-1"]?.unsaved).not.toBe(true);
  expect(f.updates).toEqual([]);
});
