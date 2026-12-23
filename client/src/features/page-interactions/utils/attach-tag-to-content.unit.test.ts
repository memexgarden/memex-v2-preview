// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { createClient } from "@supabase/supabase-js";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { TagAttachTargetNotReadyError } from "./tag-attach-retry";

function setup() {
  const url = "http://127.0.0.1:54321";
  const db = createClient<CommonDatabase>(url, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      storageKey: crypto.randomUUID(),
    },
    global: {
      fetch: async () => {
        throw new Error("An invalid content ID must not reach the database");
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
  const account = vi.spyOn(services.auth, "getCurrentUser").mockResolvedValue({
    uid: crypto.randomUUID(),
    isAnonymous: false,
    email: null,
    displayName: null,
    photoURL: null,
    created_at: null,
  });
  const capture = vi.spyOn(services.errorHandling, "captureError");
  const logic = createPageInteractionsBackground({
    ...browser,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
    annotationBackups: new GlobalUIStorage({
      storage: browser.webExtAPIs.storage.local,
      locks,
    }),
  });
  onTestFinished(() => logic.cleanup());
  vi.useFakeTimers();
  const attach = (startSaveIfMissing = true) =>
    logic.addTagRelationship({
      contentEntityId: "not-a-uuid",
      tagId: crypto.randomUUID(),
      startSaveIfMissing,
    });
  return { attach, account, capture, logic };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("reports one missing tab and finishes all ten waits after cleanup", async () => {
  const { attach, capture, logic } = setup();
  const outcome = attach().catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(0);
  await logic.cleanup();
  await vi.advanceTimersByTimeAsync(49_999);
  expect(capture.mock.calls.map(([error]) => error)).toEqual([
    new Error("Tab ID is required"),
  ]);
  await vi.advanceTimersByTimeAsync(1);
  const failure = await outcome;
  expect(failure).toBeInstanceOf(TagAttachTargetNotReadyError);
  expect(capture.mock.calls.map(([error]) => error)).toEqual([
    new Error("Tab ID is required"),
    failure,
  ]);
  expect(vi.getTimerCount()).toBe(0);
});

it("stops at the next retry when the account signs out", async () => {
  const { attach, account } = setup();
  const outcome = attach().catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(4_999);
  account.mockResolvedValue(null);
  await vi.advanceTimersByTimeAsync(1);
  expect(vi.getTimerCount()).toBe(0);
  expect(await outcome).toBeInstanceOf(AccountChangedError);
});

it("rejects immediately when the caller disabled missing target retries", async () => {
  const { attach, capture } = setup();
  await expect(attach(false)).rejects.toBeInstanceOf(
    TagAttachTargetNotReadyError,
  );
  expect(capture).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
