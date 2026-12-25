import { Effect } from "effect";
import { vi } from "vitest";
import type {
  KindleImportBook,
  KindleImportSettings,
} from "@app/common/features/books/types";
import {
  SETTINGS_CONFIG,
  type UserSettings,
} from "@app/common/features/users/types";
import type { KindleImportNotebookDomResponse } from "../utils/messages";
import { KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE } from "../utils/messages";
import type {
  KindleImportBrowserServiceInterface,
  KindleMessageListener,
  RuntimeMessageListener,
} from "../services/types";
import { KindleImportStorage } from "../storage/kindle-import-storage";
import { KindleImportHttpService } from "../services/kindle-import-http-service";
import { KindleImportBackgroundLogic } from "./kindle-import-background-logic";
import type { Deps } from "./base-kindle-import-background-logic";
import type { KindleImportBackgroundEvent } from "./types";

export const ALARM_NAME = "memex-kindle-import-sync";
export const ALARM_ENABLED_KEY = "memex-kindle-import-sync-enabled";
export const NOTEBOOK_URL = "https://read.amazon.com/notebook";
export const LIBRARY_URL = "https://read.amazon.com/kindle-library";
export const CONTENT_LIST_URL =
  "https://www.amazon.com/hz/mycd/digital-console/contentlist/booksAll/dateDsc/";
export const FIONA_URL = "https://www.amazon.com/gp/digital/fiona/manage";
export const ORDER_SUMMARY_URL =
  "https://www.amazon.com/gp/digital/your-account/order-summary.html";
export const LIBRARY_SEARCH_PAGE_URL =
  "https://read.amazon.com/kindle-library/search?query=&libraryType=BOOKS";
export const LIBRARY_SEARCH_API_PREFIX =
  "https://read.amazon.com/kindle-library/search?query=&libraryType=BOOKS&sortType=recency&querySize=50";

export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function kindleSettings(
  overrides: Partial<KindleImportSettings> = {},
): KindleImportSettings {
  return { ...SETTINGS_CONFIG.kindleImport.config, ...overrides };
}

export function userSettingsWithKindle(
  overrides: Partial<KindleImportSettings> = {},
): UserSettings {
  const settings = structuredClone(SETTINGS_CONFIG);
  settings.kindleImport = {
    ...settings.kindleImport,
    config: kindleSettings(overrides),
  };
  return settings;
}

type FetchRoute = { status?: number; body: string } | Error;

/** A fake `fetch` for the real HTTP service: each URL has one response. */
function createFetch(routes: Map<string, FetchRoute>) {
  const requests: string[] = [];
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    const route =
      routes.get(url) ??
      [...routes.entries()].find(([prefix]) => url.startsWith(prefix))?.[1];
    if (!route) {
      return new Response("not found", { status: 404 });
    }
    if (route instanceof Error) {
      throw route;
    }
    return new Response(route.body, { status: route.status ?? 200 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
}

/**
 * A fake of the browser service. Listener removal removes only the exact
 * handler, so a listener leak fails a test.
 */
function createBrowserService(options: {
  canScheduleAlarm: boolean;
  canUsePopupDomSync: boolean;
}) {
  const alarmListeners = new Map<() => void, string>();
  const messageListeners = new Set<RuntimeMessageListener>();
  const alarms = new Map<string, number>();
  const notebookResponses: Array<KindleImportNotebookDomResponse | Error> = [];
  const calls: string[] = [];
  const service = {
    onAlarm: vi.fn((name: string, listener: () => void) => {
      alarmListeners.set(listener, name);
      return () => {
        alarmListeners.delete(listener);
      };
    }),
    onRuntimeMessage: vi.fn(({ listener }: KindleMessageListener) => {
      messageListeners.add(listener);
      return () => {
        messageListeners.delete(listener);
      };
    }),
    getRuntimeId: () => "extension-id",
    canScheduleAlarm: () => options.canScheduleAlarm,
    hasAlarm: vi.fn(async (name: string) => alarms.has(name)),
    clearAlarm: vi.fn(async (name: string) => {
      alarms.delete(name);
    }),
    scheduleAlarm: vi.fn(
      (params: { name: string; periodInMinutes: number }) => {
        alarms.set(params.name, params.periodInMinutes);
      },
    ),
    readWindowIsPopup: vi.fn(
      (params: {
        windowId: number | undefined;
        onResult(isPopup: boolean): void;
      }) => {
        if (params.windowId == null) {
          return false;
        }
        params.onResult(params.windowId === 77);
        return true;
      },
    ),
    createLoginTab: vi.fn(async (url: string) => {
      calls.push(`login-tab ${url}`);
    }),
    canUsePopupDomSync: () => options.canUsePopupDomSync,
    createSyncPopup: vi.fn(async (url: string) => {
      calls.push(`popup ${url}`);
      return { windowId: 77, tabId: 78 };
    }),
    closeSyncPopup: vi.fn(async (windowId: number) => {
      calls.push(`close ${windowId}`);
    }),
    waitForTabComplete: vi.fn((tabId: number) =>
      Effect.sync(() => void calls.push(`wait ${tabId}`)),
    ),
    navigateSyncPopupTab: vi.fn((params: { tabId: number; url: string }) =>
      Effect.sync(
        () => void calls.push(`navigate ${params.tabId} ${params.url}`),
      ),
    ),
    sendNotebookDomRequest: vi.fn(
      async (params: {
        tabId: number;
        marketplaceDomain: string;
        since?: string | null;
      }) => {
        calls.push(
          `notebook-dom ${params.tabId} ${params.marketplaceDomain} ${params.since ?? "-"}`,
        );
        const next = notebookResponses.shift();
        if (!next) {
          throw new Error("No notebook response");
        }
        if (next instanceof Error) {
          throw next;
        }
        return next;
      },
    ),
  } satisfies KindleImportBrowserServiceInterface;

  return {
    service,
    alarms,
    calls,
    notebookResponses,
    alarmListenerCount: () => alarmListeners.size,
    messageListenerCount: () => messageListeners.size,
    fireAlarm(name: string) {
      for (const [listener, listenerName] of alarmListeners) {
        if (listenerName === name) {
          listener();
        }
      }
    },
    /** Delivers a runtime message; returns each listener's return value. */
    sendMessage(
      message: Record<string, unknown>,
      sender: chrome.runtime.MessageSender = {},
    ) {
      const responses: unknown[] = [];
      const results = [...messageListeners].map((listener) =>
        listener(message, sender, (response: unknown) => {
          responses.push(response);
        }),
      );
      return { results, responses };
    },
  };
}

export function notebookDomResponse(payload: {
  books?: unknown[];
  annotations?: unknown[];
  loggedOut?: boolean;
  diagnostics?: unknown;
}): KindleImportNotebookDomResponse {
  return {
    type: KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE,
    status: "success",
    payload: {
      books: payload.books ?? [],
      annotations: payload.annotations ?? [],
      loggedOut: payload.loggedOut,
      diagnostics: payload.diagnostics,
    },
  };
}

type SaveItem = { data: Record<string, unknown> } & Record<string, unknown>;

export function createKindleImportBackgroundLogic(
  options: {
    storedSettings?: UserSettings | null;
    userId?: string | null;
    featureEnabled?: boolean;
    canScheduleAlarm?: boolean;
    canUsePopupDomSync?: boolean;
    storedAlarmEnabled?: unknown;
    fetchRoutes?: Record<string, FetchRoute>;
    enrichedBooks?: unknown[];
    /** Results for successive save-content-entity calls; default: all ok. */
    saveFailures?: string[][];
    isCommandBridgeSender?: (sender: chrome.runtime.MessageSender) => boolean;
    /** The real Storage, for a sync that looks for its highlights in Memex. */
    aiChat?: Deps["storage"]["aiChat"];
    /** Runs the sync with the real accounts, server double and database. */
    app?: {
      services: Pick<Deps["services"], "auth" | "cloudFunctions">;
      storage: Pick<Deps["storage"], "user" | "aiChat">;
    };
  } = {},
) {
  let storedSettings =
    options.storedSettings === undefined
      ? null
      : structuredClone(options.storedSettings);
  const alarmStorageItems = new Map<string, unknown>();
  if (options.storedAlarmEnabled !== undefined) {
    alarmStorageItems.set(ALARM_ENABLED_KEY, options.storedAlarmEnabled);
  }
  const saveFailures = [...(options.saveFailures ?? [])];
  const savedBatches: SaveItem[][] = [];
  const enrichRequests: unknown[] = [];
  let nextEntityId = 1;
  const callFunction = vi.fn(async (...args: [string, unknown, unknown?]) => {
    const [name, payload] = args;
    if (name === "enrich-kindle-clippings-books") {
      enrichRequests.push(payload);
      return { books: options.enrichedBooks };
    }
    if (name === "save-content-entity") {
      const items = (payload as { items: SaveItem[] }).items;
      savedBatches.push(structuredClone(items));
      const failures = saveFailures.shift() ?? [];
      return {
        results: items.map((item, index) =>
          failures[index]
            ? { ok: false, error: failures[index] }
            : {
                ok: true,
                isNew: true,
                entity: {
                  ...item.data,
                  id: item.data.id ?? `saved-${nextEntityId++}`,
                },
              },
        ),
      };
    }
    throw new Error(`Unexpected cloud function ${name}`);
  });
  const userId = options.userId === undefined ? "user-1" : options.userId;
  const captureError = vi.fn();
  const warn = vi.fn();
  const http = createFetch(new Map(Object.entries(options.fetchRoutes ?? {})));
  const browser = createBrowserService({
    canScheduleAlarm: options.canScheduleAlarm ?? true,
    canUsePopupDomSync: options.canUsePopupDomSync ?? true,
  });
  const updateUserSettings = vi.fn(
    (
      _userId: string,
      getChanges: (current: UserSettings) => Partial<UserSettings>,
    ): Effect.Effect<boolean, unknown> =>
      Effect.sync(() => {
        const current = structuredClone(storedSettings ?? SETTINGS_CONFIG);
        storedSettings = structuredClone({
          ...current,
          ...getChanges(current),
        });
        return true;
      }),
  );
  const localStorageArea = {
    get: async (key: string) => ({ [key]: alarmStorageItems.get(key) }),
    set: async (values: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(values)) {
        alarmStorageItems.set(key, value);
      }
    },
  } as unknown as typeof chrome.storage.local;
  const deps = {
    services: {
      auth: {
        getCurrentUser: vi.fn(async () => (userId ? { uid: userId } : null)),
        getCurrentSession: async (session: { userId: string }) =>
          session.userId === userId
            ? { accessToken: `token-${session.userId}` }
            : null,
      },
      cloudFunctions: { callFunction },
      errorHandling: { captureError },
      logger: { warn, error: vi.fn(), info: vi.fn(), debug: vi.fn() },
      runtimeConfig: { isEmulator: false },
    },
    storage: {
      user: {
        getUserSettings: vi.fn(async () => structuredClone(storedSettings)),
        updateUserSettings,
      },
      aiChat: options.aiChat,
    },
    kindleImportStorage: new KindleImportStorage({
      storage: localStorageArea,
    }),
    isCommandBridgeSender:
      options.isCommandBridgeSender ??
      ((sender: chrome.runtime.MessageSender) =>
        sender.url === "https://memex.garden/dashboard"),
    getCurrentUserProfile: vi.fn(async () =>
      options.featureEnabled
        ? {
            isAdmin: true,
            settings: {
              featureFlags: { config: { kindleImport: true } },
            },
          }
        : { settings: { featureFlags: { config: {} } } },
    ),
    httpService: new KindleImportHttpService({ fetch: http.fetch }),
    browserService: browser.service,
  };
  const logic = new KindleImportBackgroundLogic({
    ...deps,
    ...(options.app && {
      services: {
        ...deps.services,
        auth: options.app.services.auth,
        cloudFunctions: options.app.services.cloudFunctions,
      },
      storage: options.app.storage,
    }),
  } as unknown as Deps);
  const events: KindleImportBackgroundEvent[] = [];
  logic.events.listen((event) => {
    events.push(structuredClone(event));
  });
  return {
    logic,
    deps,
    browser,
    http,
    events,
    savedBatches,
    enrichRequests,
    captureError,
    warn,
    updateUserSettings,
    alarmStorageItems,
    getStoredSettings: () => storedSettings,
  };
}

/** Library items in the shape of the Kindle library search API. */
export const LIBRARY_PAGE_1 = {
  itemsList: [
    {
      asin: "B00555X8OA",
      title: "Thinking, Fast and Slow",
      authors: ["Kahneman, Daniel:"],
      productUrl: "https://m.media-amazon.com/images/I/41shZGS-G+L._SY400_.jpg",
      webReaderUrl: "https://read.amazon.com/?asin=B00555X8OA",
      percentageRead: "42",
      originType: "PURCHASE",
      resourceType: "EBOOK",
    },
    {
      asin: "B08G9PRS1K",
      title: "Project Hail Mary",
      authors: ["Weir, Andy:"],
      narrators: ["Ray Porter"],
      originType: "PURCHASE",
      resourceType: "AUDIOBOOK",
    },
    {
      asin: "B00B7NPRY8",
      title: "Dune (Sample)",
      authors: ["Herbert, Frank:"],
      originType: "SAMPLE",
      resourceType: "EBOOK",
    },
  ],
  paginationToken: "page-2",
};

export const LIBRARY_PAGE_2 = {
  itemsList: [
    {
      asin: "B07D23CFGR",
      title: "Atomic Habits",
      authors: ["Clear, James:"],
      originType: "KINDLE_UNLIMITED",
      resourceType: "EBOOK",
    },
  ],
};

export const CONTENT_LIST_HTML = `<div class="digital_entity" data-asin="B00ICN066A"><div class="title"><span aria-label="Sapiens: A Brief History of Humankind">Sapiens</span></div></div>`;

export const ORDER_SUMMARY_HTML = `<script type="application/json">{"asin":"B00555X8OA","title":"Thinking, Fast and Slow"}</script>`;

export const NOTEBOOK_HTML = `<div id="kp-notebook-library"><a href="/notebook?asin=B00555X8OA">Thinking, Fast and Slow</a></div>`;

export const LIBRARY_ROUTES = {
  [LIBRARY_SEARCH_API_PREFIX]: { body: JSON.stringify(LIBRARY_PAGE_1) },
  [`${LIBRARY_SEARCH_API_PREFIX}&paginationToken=page-2`]: {
    body: JSON.stringify(LIBRARY_PAGE_2),
  },
  [CONTENT_LIST_URL]: { body: CONTENT_LIST_HTML },
  [ORDER_SUMMARY_URL]: { body: ORDER_SUMMARY_HTML },
};

export const FOCUSING_ILLUSION = {
  bookAsin: "B00555X8OA",
  marketplaceDomain: "amazon.com",
  highlightId: "QID:1",
  text: "Nothing in life is as important as you think it is, while you are thinking about it.",
  note: "Note: Focusing illusion",
  color: "yellow",
  location: "6,452",
  createdAt: "2026-11-01T10:00:00.000Z",
};

export const REPETITION = {
  bookTitle: "Thinking, Fast and Slow",
  marketplaceDomain: "amazon.com",
  highlightId: "QID:2",
  text: "A reliable way to make people believe in falsehoods is frequent repetition, because familiarity is not easily distinguished from truth.",
  color: "blue",
  page: "62",
  updatedAt: "2026-12-10T10:00:00.000Z",
};

export const ORPHAN = {
  bookAsin: "B0UNKNOWN1",
  marketplaceDomain: "amazon.com",
  text: "A highlight of a book that is not in the library",
};

export const EMPTY_TEXT = {
  bookAsin: "B00555X8OA",
  marketplaceDomain: "amazon.com",
  text: "   ",
};

export const NOTEBOOK_BOOKS: KindleImportBook[] = [
  {
    title: "Thinking, Fast and Slow",
    asin: "B00555X8OA",
    authors: ["Daniel Kahneman"],
    marketplaceDomain: "amazon.com",
    notebookUrl: "https://read.amazon.com/notebook?asin=B00555X8OA",
    sourceLabels: ["notebook_dom"],
  },
  {
    title: "A book without an identity",
    marketplaceDomain: "amazon.com",
    sourceLabels: ["notebook_dom"],
  },
];

export function notebookPayload() {
  return notebookDomResponse({
    books: NOTEBOOK_BOOKS,
    annotations: [FOCUSING_ILLUSION, REPETITION, ORPHAN, EMPTY_TEXT],
    diagnostics: { annotationNodes: 4 },
  });
}

export const THINKING_METADATA = {
  clientBookKey:
    '{"title":"thinking, fast and slow","authors":["daniel kahneman"]}',
  title: "Thinking, Fast and Slow",
  authors: ["Daniel Kahneman"],
  publisher: "Farrar, Straus and Giroux",
  published_date: "2011-10-25",
  isbn_13: ["9780374533557"],
  isbn_10: ["0374533555"],
  page_count: 499,
  language: "en",
};
