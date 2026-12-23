// @vitest-environment happy-dom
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
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { TagAttachTargetNotReadyError } from "./tag-attach-retry";

const CONTENT_ID = "0b9f3a52-6a4e-4d0c-9d6e-2f1f6f0f7a11";

function setup(respond?: (path: string, method: string) => Response) {
  const url = "http://127.0.0.1:54321";
  const db = createClient<CommonDatabase>(url, "local-anon-key", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      storageKey: crypto.randomUUID(),
    },
    global: {
      fetch: async (input, init) => {
        if (!respond)
          throw new Error("An invalid content ID must not reach the database");
        return respond(
          new URL(String(input)).pathname.replace("/rest/v1/", ""),
          init?.method ?? "GET",
        );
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
  });
  onTestFinished(() => logic.cleanup());
  vi.useFakeTimers();
  const attach = (
    startSaveIfMissing = true,
    contentEntityId = respond ? CONTENT_ID : "not-a-uuid",
  ) =>
    logic.addTagRelationship({
      contentEntityId,
      tagId: crypto.randomUUID(),
      startSaveIfMissing,
    });
  return { attach, account, capture, logic, services, browser };
}

/** Answers as PostgREST does for a saved page, and lists the accepted tag writes. */
function savedPage(options: {
  rejectedTagWrites?: number;
  failReadback?: boolean;
}) {
  let rejections = options.rejectedTagWrites ?? 0;
  const acceptedTagWrites: string[] = [];
  const respond = (path: string, method: string) => {
    if (path === "user_content_entities")
      return Response.json([{ id: CONTENT_ID, content_id: CONTENT_ID }]);
    if (path === "user_content_entity_tags" && method === "POST") {
      if (rejections > 0) {
        rejections -= 1;
        return Response.json(
          {
            code: "23503",
            details: null,
            hint: null,
            message:
              'insert or update on table "user_content_entity_tags" violates foreign key constraint "user_content_entity_tags_user_library_id_fkey"',
          },
          { status: 409 },
        );
      }
      acceptedTagWrites.push(path);
      return new Response(null, { status: 201 });
    }
    if (path === "rpc/get_content_entities")
      return options.failReadback
        ? Response.json(
            {
              code: "57014",
              details: null,
              hint: null,
              message: "canceling statement due to statement timeout",
            },
            { status: 500 },
          )
        : Response.json([]);
    throw new Error(`Unexpected database request: ${method} ${path}`);
  };
  return { respond, acceptedTagWrites };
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

it("saves the library entry once when the database rejects the first tag write", async () => {
  const { respond, acceptedTagWrites } = savedPage({ rejectedTagWrites: 1 });
  const { attach, services } = setup(respond);
  const callFunction = vi.spyOn(services.cloudFunctions, "callFunction");
  const outcome = attach();
  await vi.advanceTimersByTimeAsync(5_000);
  await outcome;
  expect(acceptedTagWrites).toHaveLength(1);
  expect(callFunction.mock.calls.map(([name]) => name)).toEqual([
    "save-user-library-entry",
  ]);
  expect(vi.getTimerCount()).toBe(0);
});

it("does not repeat an accepted tag write when its readback fails", async () => {
  const { respond, acceptedTagWrites } = savedPage({ failReadback: true });
  const { attach, capture } = setup(respond);
  const failure = await attach().catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(failure).toMatchObject({
    message: "canceling statement due to statement timeout",
  });
  expect(acceptedTagWrites).toHaveLength(1);
  expect(capture).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("does not repeat an accepted tag write when tag usage cannot be stored", async () => {
  const { respond, acceptedTagWrites } = savedPage({});
  const { attach, browser } = setup(respond);
  // The message matches a retryable write error, so only the retry scope protects the write.
  const failure = new Error("Content entity not found for id tag-usage");
  vi.spyOn(browser.webExtAPIs.storage.local, "set").mockRejectedValue(failure);
  const outcome = attach().catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(await outcome).toBe(failure);
  expect(acceptedTagWrites).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(0);
});
