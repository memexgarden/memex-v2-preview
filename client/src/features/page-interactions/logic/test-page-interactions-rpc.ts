import { Effect } from "effect";
import { vi } from "vitest";
import { MockWebExtAPIs } from "@/features/app-runtime/utils/web-ext-apis-mock";
import type { CommonClientServices } from "@/features/core/live/services/types";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import { createOutbox } from "./test-save-outbox";
import { PageInteractionsBackgroundLogic } from "./page-interactions-background-logic";

export const CONTENT_ID = "0708c211-06f0-5620-8f9a-7c816f94e620";

export function makePageInteractionsRpc(
  cloudFunctions?: CommonClientServices["cloudFunctions"],
  locks: LockManager = navigator.locks,
) {
  const getTab = vi.fn(async (id: number) => ({
    id,
    url: "https://x.com/a/status/12345",
  }));
  const preview = vi.fn((_tab?: number) =>
    Effect.succeed({ supportedTabs: [], unsupportedTabs: [] }),
  );
  const callFunction = vi.fn<(...args: unknown[]) => Promise<unknown>>(
    async () => {
      throw new Error("offline");
    },
  );
  const user = { uid: "u" };
  const getCurrentUser = vi.fn(async (): Promise<typeof user | null> => user);
  const session = { accessToken: "t" };
  const getCurrentSession = vi.fn(
    async (_account?: { userId: string }): Promise<typeof session | null> =>
      session,
  );
  const captureError = vi.fn();
  const outbox = createOutbox();
  const upsert = vi.fn(async (..._a: unknown[]) => undefined);
  const stop = vi.fn();
  const start = vi.fn();
  let tabRemoved = (_id: number): void => undefined;
  const on = () => () => () => undefined;
  let found = 0;
  const existing = {
    id: CONTENT_ID,
    type: "twitter",
    tag_ids: [],
    external_id: "12345",
  };
  const { local: localArea } = new MockWebExtAPIs().storage;
  const annotationBackups = new GlobalUIStorage({
    storage: localArea,
    locks,
  });
  const deps = {
    annotationLocks: locks,
    annotationBackups,
    services: {
      auth: {
        getCurrentUser,
        getCurrentSession,
        getCurrentUserWithAccessToken: async () => ({
          user: { uid: "u" },
          accessToken: "t",
        }),
      },
      cloudFunctions: cloudFunctions ?? { callFunction, call: callFunction },
      errorHandling: { captureError },
      runtimeConfig: { publicOrigin: "o" },
      contentChangesRealtime: { start, stop },
      contentProcessingRealtime: {},
      pageInteractions: { getCurrentWindowTabImportPreview: preview },
      logger: { error: vi.fn() },
    },
    storage: {
      pageInteractions: {
        findContentEntityId: async () => null,
        findPageEntityByExternalId: async (_id: string, o: object) =>
          "includeFullText" in o ? existing : (found++, null),
        findContentInUserLibraryByExternalId: async () => existing,
        upsertFailedUrlInboxEntry: upsert,
      },
      failedUrlInbox: new Proxy({}, { get: () => upsert }),
      saveOutbox: outbox.storage,
    },
    contentScriptRpcClient: () => ({
      lifecycle: {
        checkLoaded: async () => {
          throw new Error("closed");
        },
      },
    }),
    browser: {
      getTab,
      onHistoryStateUpdated: on(),
      onTabUpdated: on(),
      onNavigationCommitted: on(),
      onRuntimeMessage: on(),
      onTabRemoved: (cb: (id: number) => void) => {
        tabRemoved = cb;
        return () => undefined;
      },
      onRepeatingAlarm: () => () => undefined,
      createRepeatingAlarm: vi.fn(),
      getRuntimeId: () => "r",
    },
    recentlyUsedTagsStorage: {
      getTagIds: async () => [],
      setTagIds: async () => undefined,
    },
  };
  return {
    logic: new PageInteractionsBackgroundLogic(deps as never),
    browser: deps.browser,
    annotationBackups,
    localArea,
    callFunction,
    getCurrentUser,
    user,
    getCurrentSession,
    session,
    captureError,
    outbox,
    getTab,
    preview,
    upsert,
    start,
    stop,
    closeTab: (id: number) => tabRemoved(id),
  };
}
