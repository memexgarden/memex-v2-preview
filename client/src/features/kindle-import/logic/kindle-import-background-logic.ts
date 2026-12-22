import { LogicWithRPC } from "@/features/web-extension-rpc/stateful-logic/logic";
import type {
  KindleImportAnnotation,
  KindleImportBook,
  KindleImportSettings,
} from "@app/common/features/books/kindle-import";
import { normalizeKindleCoverUrl } from "@app/common/features/books/kindle-cover";
import type {
  SaveContentBatchInput,
  SaveContentInput,
  SaveContentOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { UserDoc } from "@app/common/features/users/types";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
  KINDLE_IMPORT_FEATURE_FLAG_ID,
} from "@app/common/features/feature-flags";
import {
  KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE,
  KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE,
} from "@/features/kindle-import/messages";
import type {
  EnrichKindleClippingsBooksOutput,
  KindleClippingBookMetadata,
} from "@app/common/features/kindle-clippings/types";
import type { LocalStorageStorageInterface } from "@/features/local-storage/storage/types";
import type {
  KindleImportBackgroundEvent,
  KindleImportBackgroundRemoteInterface,
  KindleImportBackgroundState,
  KindleImportSyncInput,
  KindleNotebookDomPayload,
} from "./types";
import type { BackgroundModuleDeps } from "@/background-worker/common";
import type {
  KindleImportBrowserServiceInterface,
  KindleImportHttpServiceInterface,
  RuntimeMessageListener,
} from "../services/types";
import { normalizeMarketplaceDomain } from "../utils/kindle-marketplace-domain";
import {
  isKindleReauthError,
  isKindleReauthMessage,
} from "../utils/kindle-annotation-helpers";
import {
  getBookEnrichmentLookupKey,
  getUniqueBookEnrichmentCandidates,
  mergeKindleBookMetadata,
} from "../utils/kindle-book-enrichment";
import {
  buildKindleAnnotationSaveInput,
  buildKindleBookSaveInput,
  getAnnotationBookKeys,
  getBookKey,
  getBookTitleKey,
  hasBookSaveIdentity,
  mergeFetchedBooksWithNotebookDomBooks,
} from "../utils/kindle-book-save-inputs";
import {
  isRecord,
  pickString,
  pickStringArray,
} from "../utils/kindle-import-helpers";
import {
  classifyKindleLibraryItem,
  extractBooksFromHtml,
  looksLoggedOut,
  mergeBooks,
  type ExtractedKindlePayload,
} from "../utils/kindle-library-parsing";
import { filterPayloadForDelta } from "../utils/kindle-sync-delta";

export interface Deps extends BackgroundModuleDeps {
  alarmStorage: Pick<LocalStorageStorageInterface, "getItem" | "setItem">;
  isCommandBridgeSender: (sender: chrome.runtime.MessageSender) => boolean;
  /** The current user from the profile cache; its settings hold the beta flag. */
  getCurrentUserProfile: () => Promise<UserDoc | null>;
  httpService: KindleImportHttpServiceInterface;
  browserService: KindleImportBrowserServiceInterface;
}

const KINDLE_ALARM_NAME = "memex-kindle-import-sync";
const KINDLE_ALARM_ENABLED_LOCAL_KEY = "memex-kindle-import-sync-enabled";
const KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE = "START_KINDLE_IMPORT_LOGIN";
const KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE = "FORCE_KINDLE_IMPORT_SYNC";
const KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE =
  "MEMEX_KINDLE_IMPORT_PERIOD_SELECTED";
const DEFAULT_SYNCS_PER_DAY = 4;
const CONTENT_SCRIPT_READY_TIMEOUT_MS = 15000;
const CONTENT_SCRIPT_READY_RETRY_MS = 250;
const MIN_ALARM_PERIOD_MINUTES = 60;
const MAX_SYNC_ATTEMPTS = 4;

function normalizeSyncsPerDay(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) {
    return DEFAULT_SYNCS_PER_DAY;
  }
  return Math.max(1, Math.min(24, Math.round(value)));
}

async function fetchKindleLibraryBooks(
  httpService: KindleImportHttpServiceInterface,
  marketplaceDomain: string,
): Promise<KindleImportBook[]> {
  const books: KindleImportBook[] = [];
  let paginationToken: string | undefined;

  for (let page = 0; page < 20; page += 1) {
    const body = await httpService.fetchLibrarySearchPage({
      marketplaceDomain,
      paginationToken,
    });
    const parsed = JSON.parse(body) as {
      itemsList?: unknown[];
      paginationToken?: string;
    };
    const pageBooks = (parsed.itemsList ?? []).flatMap((item) => {
      if (!isRecord(item)) {
        return [];
      }
      const title = pickString(item, ["title", "bookTitle"]);
      const asin = pickString(item, ["asin"]);
      if (!title || !asin) {
        return [];
      }
      const originType = pickString(item, ["originType"]);
      const mediaType = classifyKindleLibraryItem(item);
      if (!mediaType) {
        return [];
      }
      return [
        {
          title,
          asin,
          marketplaceDomain,
          authors: pickStringArray(item, ["authors"]),
          narrators: pickStringArray(item, ["narrators"]),
          coverUrl: normalizeKindleCoverUrl(
            pickString(item, [
              "coverUrl",
              "cover_url",
              "imageUrl",
              "thumbnailUrl",
              "productUrl",
            ]),
          ),
          readerUrl: pickString(item, ["webReaderUrl"]),
          readingProgress: pickString(item, ["percentageRead"]),
          mediaType,
          sourceLabels: [
            originType === "PURCHASE" ? "purchase_history" : "library",
            "direct",
          ],
        } satisfies KindleImportBook,
      ];
    });
    books.push(...pageBooks);

    if (!parsed.paginationToken || parsed.paginationToken === paginationToken) {
      break;
    }
    paginationToken = parsed.paginationToken;
  }

  return mergeBooks(books);
}

export class KindleImportBackgroundLogic extends LogicWithRPC<
  Deps,
  KindleImportBackgroundState,
  KindleImportBackgroundEvent,
  KindleImportBackgroundRemoteInterface
> {
  remoteInterface: KindleImportBackgroundRemoteInterface = {
    getStatus: this.getStatus,
    startLoginFlow: this.startLoginFlow,
    manualSync: this.manualSync,
    manualSyncFromNotebookDom: this.manualSyncFromNotebookDom,
    updateSettings: this.updateSettings,
    enrichClippingBookMetadata: this.enrichClippingBookMetadata,
    pause: this.pause,
    resume: this.resume,
    events: this.events,
  };

  constructor(deps: Deps) {
    super({
      deps,
      initialState: {
        isSyncing: false,
        settings: null,
        needsReauth: false,
        lastError: null,
      },
    });
  }

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(
      this.deps.browserService.onAlarm(KINDLE_ALARM_NAME, () => {
        void this.runAutoSync();
      }),
    );
    this.setupRuntimeMessageListeners();
  }

  /** The extension calls this after module initialization for the current user. */
  async refreshForCurrentUser(): Promise<void> {
    try {
      if (!(await this.isFeatureEnabledForCurrentUser())) {
        return;
      }
      await this.reconcileAlarmOnStartup();
    } catch (error) {
      this.setState({
        lastError: error instanceof Error ? error.message : String(error),
      });
      this.emitState();
    }
  }

  private async isFeatureEnabledForCurrentUser(): Promise<boolean> {
    const user = await this.deps.getCurrentUserProfile();
    return isFeatureFlagEnabled({
      flagId: KINDLE_IMPORT_FEATURE_FLAG_ID,
      config: user?.settings?.featureFlags?.config,
      context: createFeatureFlagAccessContext({
        user,
        runtimeConfig: this.deps.services.runtimeConfig,
      }),
    });
  }

  private emitState(): void {
    this.events.emitDetached({
      type: "statusChanged",
      state: this.state as KindleImportBackgroundState,
    });
  }

  private getDefaultSettings(): KindleImportSettings {
    return { ...SETTINGS_CONFIG.kindleImport.config };
  }

  private async getCurrentUserId(): Promise<string> {
    const userId = (await this.deps.services.auth.getCurrentUser())?.uid;
    if (!userId) {
      throw new Error("No current user");
    }
    return userId;
  }

  private async loadSettings(): Promise<KindleImportSettings> {
    const userId = await this.getCurrentUserId();
    const settings = await this.deps.storage.user.getUserSettings(userId);
    return {
      ...this.getDefaultSettings(),
      ...(settings?.kindleImport?.config ?? {}),
    };
  }

  private async persistSettings(
    updates: Partial<KindleImportSettings>,
  ): Promise<KindleImportSettings> {
    const userId = await this.getCurrentUserId();
    const existingSettings =
      (await this.deps.storage.user.getUserSettings(userId)) ??
      structuredClone(SETTINGS_CONFIG);
    const nextKindleSettings: KindleImportSettings = {
      ...this.getDefaultSettings(),
      ...(existingSettings.kindleImport?.config ?? {}),
      ...updates,
    };
    const nextSettings = {
      ...existingSettings,
      kindleImport: {
        ...SETTINGS_CONFIG.kindleImport,
        ...(existingSettings.kindleImport ?? {}),
        config: nextKindleSettings,
      },
    };
    await this.deps.storage.user.setUserSettings(userId, nextSettings);
    return nextKindleSettings;
  }

  private async refreshStatus(): Promise<KindleImportBackgroundState> {
    const settings = await this.loadSettings();
    this.setState({
      settings,
    });
    this.emitState();
    return this.state as KindleImportBackgroundState;
  }

  async getStatus(): Promise<KindleImportBackgroundState> {
    const settings = await this.loadSettings();
    return {
      ...this.state,
      settings,
    };
  }

  async enrichClippingBookMetadata(
    input: Parameters<
      KindleImportBackgroundRemoteInterface["enrichClippingBookMetadata"]
    >[0],
  ): ReturnType<
    KindleImportBackgroundRemoteInterface["enrichClippingBookMetadata"]
  > {
    if (input.books.length === 0) {
      return { books: [] };
    }

    const response = (await this.deps.services.cloudFunctions.callFunction(
      "enrich-kindle-clippings-books",
      {
        books: input.books,
        enrich: true,
      },
    )) as EnrichKindleClippingsBooksOutput;

    return { books: response.books ?? [] };
  }

  async updateSettings(
    input: Parameters<
      KindleImportBackgroundRemoteInterface["updateSettings"]
    >[0],
  ): Promise<KindleImportSettings> {
    const existing = this.state.settings ?? (await this.loadSettings());
    const enabled = input.pause
      ? false
      : input.resume
        ? true
        : (input.enabled ?? existing.enabled);
    const settings = await this.persistSettings({
      enabled,
      syncsPerDay: normalizeSyncsPerDay(
        input.syncsPerDay ?? existing.syncsPerDay,
      ),
      marketplaceDomain:
        input.marketplaceDomain === undefined
          ? existing.marketplaceDomain
          : input.marketplaceDomain
            ? normalizeMarketplaceDomain(input.marketplaceDomain)
            : null,
      lastSyncAt:
        input.lastSyncAt === undefined ? existing.lastSyncAt : input.lastSyncAt,
      status: input.status ?? existing.status,
      errorMessage:
        input.errorMessage === undefined
          ? existing.errorMessage
          : input.errorMessage,
    });
    this.setState({
      settings,
    });
    await this.syncAlarmFromSettings(settings);
    this.emitState();
    return settings;
  }

  async pause(): Promise<KindleImportSettings> {
    return this.updateSettings({ pause: true });
  }

  async resume(): Promise<KindleImportSettings> {
    return this.updateSettings({ resume: true });
  }

  private isAlarmEnabledForSettings(settings: KindleImportSettings): boolean {
    return settings.enabled;
  }

  private async getStoredAlarmEnabled(): Promise<boolean | null> {
    const value = await this.deps.alarmStorage.getItem<unknown>(
      KINDLE_ALARM_ENABLED_LOCAL_KEY,
    );
    return typeof value === "boolean" ? value : null;
  }

  private async setStoredAlarmEnabled(enabled: boolean): Promise<void> {
    await this.deps.alarmStorage.setItem(
      KINDLE_ALARM_ENABLED_LOCAL_KEY,
      enabled,
    );
  }

  private async reconcileAlarmOnStartup(): Promise<void> {
    if (!this.deps.browserService.canScheduleAlarm()) {
      return;
    }

    if (await this.deps.browserService.hasAlarm(KINDLE_ALARM_NAME)) {
      return;
    }

    const storedAlarmEnabled = await this.getStoredAlarmEnabled();
    if (storedAlarmEnabled === false) {
      return;
    }

    try {
      const settings = (await this.refreshStatus()).settings;
      if (settings) {
        await this.syncAlarmFromSettings(settings);
      }
    } catch {
      return;
    }
  }

  private async syncAlarmFromSettings(
    settings: KindleImportSettings,
  ): Promise<void> {
    const alarmEnabled = this.isAlarmEnabledForSettings(settings);
    await this.setStoredAlarmEnabled(alarmEnabled);

    if (!this.deps.browserService.canScheduleAlarm()) {
      return;
    }

    if (!alarmEnabled) {
      await this.deps.browserService.clearAlarm(KINDLE_ALARM_NAME);
      return;
    }

    const syncsPerDay =
      Number.isFinite(settings.syncsPerDay) && settings.syncsPerDay > 0
        ? settings.syncsPerDay
        : DEFAULT_SYNCS_PER_DAY;
    const periodInMinutes = Math.max(
      MIN_ALARM_PERIOD_MINUTES,
      1440 / syncsPerDay,
    );
    this.deps.browserService.scheduleAlarm({
      name: KINDLE_ALARM_NAME,
      periodInMinutes,
    });
  }

  private async runAutoSync(): Promise<void> {
    if (this.state.isSyncing) {
      return;
    }

    let settings: KindleImportSettings | null = null;
    try {
      settings = (await this.refreshStatus()).settings;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Kindle import alarm failed to refresh settings";
      this.setState({ lastError: message });
      this.emitState();
      return;
    }

    if (!settings) {
      await this.setStoredAlarmEnabled(false);
      return;
    }

    if (!settings.enabled) {
      await this.syncAlarmFromSettings(settings);
      return;
    }

    if (this.state.needsReauth) {
      return;
    }

    await this.manualSync({
      marketplaceDomain: settings.marketplaceDomain ?? undefined,
    }).catch((error) => {
      const message =
        error instanceof Error ? error.message : "Kindle import failed";
      this.setState({ lastError: message });
      this.emitState();
    });
  }

  private setupRuntimeMessageListeners(): void {
    const backgroundListener1: RuntimeMessageListener = (
      message,
      sender,
      sendResponse,
    ) => {
      if (message?.type === KINDLE_IMPORT_WINDOW_CONTEXT_MESSAGE_TYPE) {
        const willRespond = this.deps.browserService.readWindowIsPopup({
          windowId: sender.tab?.windowId,
          onResult: (isPopup) => sendResponse({ isPopup }),
        });
        if (!willRespond) {
          sendResponse({ isPopup: false });
        }
        return willRespond;
      }

      if (message?.type !== KINDLE_IMPORT_PERIOD_SELECTED_MESSAGE_TYPE) {
        return false;
      }

      void this.updateSettings({
        enabled: true,
        resume: true,
        syncsPerDay:
          typeof message.syncsPerDay === "number"
            ? message.syncsPerDay
            : DEFAULT_SYNCS_PER_DAY,
      })
        .then(() => sendResponse({ status: "success" }))
        .catch((error) =>
          sendResponse({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "Failed to save Kindle sync period",
          }),
        );
      return true;
    };
    this.registerCleanup(
      this.deps.browserService.onRuntimeMessage(backgroundListener1),
    );

    // Commands from a Memex web app page, relayed by the content script.
    const backgroundListener2: RuntimeMessageListener = (
      message,
      sender,
      sendResponse,
    ) => {
      if (
        message?.type !== KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE &&
        message?.type !== KINDLE_IMPORT_START_LOGIN_MESSAGE_TYPE
      ) {
        return false;
      }
      if (!this.deps.isCommandBridgeSender(sender)) {
        sendResponse({
          status: "error",
          message: "Sender is not a configured Memex instance",
        });
        return false;
      }
      if (message.type === KINDLE_IMPORT_FORCE_SYNC_MESSAGE_TYPE) {
        void this.manualSync({
          marketplaceDomain:
            typeof message.marketplaceDomain === "string"
              ? message.marketplaceDomain
              : undefined,
        })
          .then(() => sendResponse({ status: "success" }))
          .catch((error) =>
            sendResponse({
              status: "error",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to sync Kindle highlights",
            }),
          );
        return true;
      }

      void this.startLoginFlow({
        marketplaceDomain:
          typeof message.marketplaceDomain === "string"
            ? message.marketplaceDomain
            : undefined,
        syncsPerDay:
          typeof message.syncsPerDay === "number"
            ? message.syncsPerDay
            : DEFAULT_SYNCS_PER_DAY,
      })
        .then(() => sendResponse({ status: "success" }))
        .catch((error) =>
          sendResponse({
            status: "error",
            message:
              error instanceof Error
                ? error.message
                : "Failed to start Kindle login flow",
          }),
        );
      return true;
    };
    this.registerCleanup(
      this.deps.browserService.onRuntimeMessage(backgroundListener2),
    );
  }

  private async requestNotebookDomPayload(params: {
    tabId: number;
    marketplaceDomain: string;
    since?: string | null;
  }): Promise<ExtractedKindlePayload> {
    const startedAt = Date.now();
    let lastError: unknown = null;
    while (Date.now() - startedAt < CONTENT_SCRIPT_READY_TIMEOUT_MS) {
      try {
        const response =
          await this.deps.browserService.sendNotebookDomRequest(params);
        if (
          response.type !== KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE_MESSAGE_TYPE
        ) {
          throw new Error("Unexpected Kindle Notebook content response");
        }
        if (response.status === "error") {
          throw new Error(
            response.message ?? "Kindle Notebook DOM could not be extracted",
          );
        }
        return {
          books: (response.payload?.books ?? []) as KindleImportBook[],
          annotations: (response.payload?.annotations ??
            []) as KindleImportAnnotation[],
          loggedOut: response.payload?.loggedOut,
          diagnostics: response.payload?.diagnostics,
        };
      } catch (error) {
        lastError = error;
        await new Promise((resolve) =>
          setTimeout(resolve, CONTENT_SCRIPT_READY_RETRY_MS),
        );
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error("Kindle Notebook content script was not ready");
  }

  async startLoginFlow(input?: {
    marketplaceDomain?: string;
    syncsPerDay?: number;
  }): Promise<KindleImportSettings> {
    const marketplaceDomain = normalizeMarketplaceDomain(
      input?.marketplaceDomain ?? this.state.settings?.marketplaceDomain,
    );
    const syncsPerDay = input?.syncsPerDay ?? DEFAULT_SYNCS_PER_DAY;

    const settings = await this.updateSettings({
      marketplaceDomain,
      syncsPerDay,
    });
    await this.deps.browserService.createLoginTab(
      this.deps.httpService.getNotebookUrl(marketplaceDomain),
    );
    return settings;
  }

  private async fetchLegacyDirectPayload(
    marketplaceDomain: string,
  ): Promise<ExtractedKindlePayload> {
    const books: KindleImportBook[] = [];
    const annotations: KindleImportAnnotation[] = [];
    books.push(
      ...(await fetchKindleLibraryBooks(
        this.deps.httpService,
        marketplaceDomain,
      )),
    );

    const notebookHtml =
      await this.deps.httpService.fetchNotebookPage(marketplaceDomain);
    if (looksLoggedOut(notebookHtml)) {
      return { books: [], annotations: [], loggedOut: true };
    }
    books.push(
      ...extractBooksFromHtml(notebookHtml, marketplaceDomain, "notebook"),
    );

    for (const url of this.deps.httpService.getDigitalLibraryUrls(
      marketplaceDomain,
    )) {
      try {
        const body = await this.deps.httpService.fetchDigitalLibraryPage(url);
        if (looksLoggedOut(body)) {
          continue;
        }
        const sourceLabel = url.includes("contentlist")
          ? "library"
          : "purchase_history";
        books.push(
          ...extractBooksFromHtml(body, marketplaceDomain, sourceLabel),
        );
      } catch (error) {
        this.deps.services.logger.warn("Kindle import direct request failed", {
          url,
          error,
        });
      }
    }

    return { books: mergeBooks(books), annotations };
  }

  private async fetchPopupRenderedPayload(
    marketplaceDomain: string,
    since?: string | null,
  ): Promise<ExtractedKindlePayload> {
    const books: KindleImportBook[] = [];
    const annotations: KindleImportAnnotation[] = [];
    let diagnostics: unknown;
    const popup = await this.deps.browserService.createSyncPopup(
      this.deps.httpService.getKindleLibraryUrl(marketplaceDomain),
    );
    try {
      try {
        await this.deps.browserService.waitForTabComplete(popup.tabId);
        books.push(
          ...(await fetchKindleLibraryBooks(
            this.deps.httpService,
            marketplaceDomain,
          )),
        );
      } catch (error) {
        try {
          await this.deps.browserService.navigateSyncPopupTab({
            tabId: popup.tabId,
            url: this.deps.httpService.getNotebookUrl(marketplaceDomain),
          });
        } catch (navigationError) {
          this.deps.services.logger.warn(
            "Kindle sync popup could not navigate to Notebook after library fetch failed",
            { error: navigationError },
          );
        }
        throw error;
      }

      await this.deps.browserService.navigateSyncPopupTab({
        tabId: popup.tabId,
        url: this.deps.httpService.getNotebookUrl(marketplaceDomain),
      });
      const notebookPayload = await this.requestNotebookDomPayload({
        tabId: popup.tabId,
        marketplaceDomain,
        since,
      });
      diagnostics = notebookPayload.diagnostics;
      if (notebookPayload.loggedOut) {
        return { books: [], annotations: [], loggedOut: true };
      }
      if (notebookPayload.annotations.length === 0) {
        this.deps.services.logger.warn(
          "Kindle Notebook DOM scrape returned no annotations",
          { bookCount: notebookPayload.books.length },
        );
      }
      this.deps.services.logger.warn(
        "Kindle Notebook DOM scrape extracted payload",
        {
          bookCount: notebookPayload.books.length,
          annotationCount: notebookPayload.annotations.length,
        },
      );
      books.push(
        ...mergeFetchedBooksWithNotebookDomBooks({
          fetchedBooks: [],
          notebookBooks: notebookPayload.books,
        }),
      );
      annotations.push(...notebookPayload.annotations);

      for (const url of this.deps.httpService.getDigitalLibraryUrls(
        marketplaceDomain,
      )) {
        try {
          const body = await this.deps.httpService.fetchDigitalLibraryPage(url);
          if (looksLoggedOut(body)) {
            continue;
          }
          const sourceLabel = url.includes("contentlist")
            ? "library"
            : "purchase_history";
          books.push(
            ...extractBooksFromHtml(body, marketplaceDomain, sourceLabel),
          );
        } catch (error) {
          this.deps.services.logger.warn(
            "Kindle import direct request failed",
            {
              url,
              error,
            },
          );
        }
      }

      return { books: mergeBooks(books), annotations, diagnostics };
    } finally {
      await this.deps.browserService.closeSyncPopup(popup.windowId);
    }
  }

  private async fetchDirectPayload(
    marketplaceDomain: string,
    since?: string | null,
  ): Promise<ExtractedKindlePayload> {
    if (this.deps.browserService.canUsePopupDomSync()) {
      return this.fetchPopupRenderedPayload(marketplaceDomain, since);
    }
    return this.fetchLegacyDirectPayload(marketplaceDomain);
  }

  private async saveContentBatch(
    items: SaveContentInput[],
  ): Promise<SaveContentOutput[]> {
    if (items.length === 0) {
      return [];
    }

    const payload: SaveContentBatchInput = { items };
    const result = await this.deps.services.cloudFunctions.callFunction(
      "save-content-entity",
      payload,
    );
    const failures = result.results.filter((item) => !item.ok);
    if (failures.length > 0) {
      throw new Error(failures.map((item) => item.error).join("\n"));
    }
    return result.results.flatMap((item) =>
      item.ok && !("queued" in item)
        ? [
            {
              entity: item.entity,
              entities: [item.entity],
              isNew: item.isNew,
            },
          ]
        : [],
    );
  }

  private async enrichKindleBooks(
    books: KindleImportBook[],
  ): Promise<KindleImportBook[]> {
    const candidates = getUniqueBookEnrichmentCandidates(books);
    if (candidates.length === 0) {
      return books;
    }

    const response = (await this.deps.services.cloudFunctions.callFunction(
      "enrich-kindle-clippings-books",
      {
        books: candidates,
        enrich: true,
      },
    )) as EnrichKindleClippingsBooksOutput;
    const metadataByLookupKey = new Map<string, KindleClippingBookMetadata>();
    for (const metadata of response.books ?? []) {
      metadataByLookupKey.set(getBookEnrichmentLookupKey(metadata), metadata);
    }

    return books.map((book) =>
      mergeKindleBookMetadata({
        book,
        metadata: metadataByLookupKey.get(getBookEnrichmentLookupKey(book)),
      }),
    );
  }

  private async saveKindlePayload(params: {
    payload: ExtractedKindlePayload;
    userId: string;
  }): Promise<void> {
    const extractedBooks = mergeBooks(params.payload.books);
    const enrichedBooks = await this.enrichKindleBooks(extractedBooks);
    const saveableBooks = enrichedBooks
      .map((book, index) => ({
        book,
        originalBook: extractedBooks[index] ?? book,
      }))
      .filter(({ book }) => hasBookSaveIdentity(book));
    const bookResults = await this.saveContentBatch(
      saveableBooks.map(({ book }) => buildKindleBookSaveInput(book)),
    );
    const bookIdsByKey = new Map<string, string>();
    const booksByKey = new Map<string, KindleImportBook>();
    const titleKeyCounts = new Map<string, number>();
    for (const { book, originalBook } of saveableBooks) {
      const titleKeys = new Set([
        getBookTitleKey({
          marketplaceDomain: book.marketplaceDomain,
          title: book.title,
        }),
        getBookTitleKey({
          marketplaceDomain: originalBook.marketplaceDomain,
          title: originalBook.title,
        }),
      ]);
      for (const titleKey of titleKeys) {
        if (titleKey) {
          titleKeyCounts.set(titleKey, (titleKeyCounts.get(titleKey) ?? 0) + 1);
        }
      }
    }
    for (const [index, { book, originalBook }] of saveableBooks.entries()) {
      const contentId = bookResults[index]?.entity.id;
      if (contentId) {
        const bookKeys = new Set([getBookKey(book), getBookKey(originalBook)]);
        for (const bookKey of bookKeys) {
          bookIdsByKey.set(bookKey, contentId);
          booksByKey.set(bookKey, book);
        }
        const titleKeys = new Set([
          getBookTitleKey({
            marketplaceDomain: book.marketplaceDomain,
            title: book.title,
          }),
          getBookTitleKey({
            marketplaceDomain: originalBook.marketplaceDomain,
            title: originalBook.title,
          }),
        ]);
        for (const titleKey of titleKeys) {
          if (titleKey && titleKeyCounts.get(titleKey) === 1) {
            bookIdsByKey.set(titleKey, contentId);
            booksByKey.set(titleKey, book);
          }
        }
      }
    }

    let skippedUnmatchedAnnotations = 0;
    const annotationItems = (
      await Promise.all(
        params.payload.annotations.map((annotation) => {
          const annotationBookKeys = getAnnotationBookKeys(annotation);
          const matchedBookKey = annotationBookKeys.find((key) =>
            bookIdsByKey.has(key),
          );
          const bookContentId =
            matchedBookKey != null
              ? bookIdsByKey.get(matchedBookKey)
              : undefined;
          if (!bookContentId) {
            skippedUnmatchedAnnotations += 1;
            return Promise.resolve(null);
          }
          return buildKindleAnnotationSaveInput({
            annotation,
            book:
              matchedBookKey != null
                ? booksByKey.get(matchedBookKey)
                : undefined,
            bookContentId,
          });
        }),
      )
    ).filter((item): item is SaveContentInput => item != null);
    if (skippedUnmatchedAnnotations > 0) {
      this.deps.services.logger.warn(
        "Kindle import skipped annotations with no saved matching book",
        {
          skippedAnnotations: skippedUnmatchedAnnotations,
          totalAnnotations: params.payload.annotations.length,
        },
      );
    }
    await this.saveContentBatch(annotationItems);
  }

  private async fetchKindlePayload(params: {
    marketplaceDomain: string;
    since?: string | null;
  }): Promise<ExtractedKindlePayload> {
    const payload = await this.fetchDirectPayload(
      params.marketplaceDomain,
      params.since,
    );

    if (payload.loggedOut) {
      throw new Error("Kindle session needs reauthentication");
    }

    return payload;
  }

  private async runSync(params: {
    input?: KindleImportSyncInput;
    loadPayload: (params: {
      marketplaceDomain: string;
      since?: string | null;
    }) => Promise<ExtractedKindlePayload>;
  }): Promise<KindleImportBackgroundState> {
    if (this.state.isSyncing) {
      return this.state as KindleImportBackgroundState;
    }

    this.setState({ isSyncing: true, lastError: null, needsReauth: false });
    this.emitState();

    let startedMarketplaceDomain: string | null = null;
    try {
      const existingSettings =
        this.state.settings ?? (await this.loadSettings());
      const marketplaceDomain = normalizeMarketplaceDomain(
        params.input?.marketplaceDomain ?? existingSettings.marketplaceDomain,
      );
      const syncMode =
        params.input?.mode ?? (existingSettings.lastSyncAt ? "delta" : "full");
      const deltaSince =
        syncMode === "delta"
          ? (params.input?.since ?? existingSettings.lastSyncAt)
          : null;
      const userId = await this.getCurrentUserId();
      const runningSettings = await this.persistSettings({
        marketplaceDomain,
        status: "running",
        errorMessage: null,
      });
      startedMarketplaceDomain = marketplaceDomain;
      this.setState({ settings: runningSettings });
      this.emitState();

      const payload = await params.loadPayload({
        marketplaceDomain,
        since: deltaSince,
      });
      const payloadToSave =
        syncMode === "delta"
          ? filterPayloadForDelta({
              payload,
              since: deltaSince,
            })
          : payload;
      for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS; attempt += 1) {
        try {
          await this.saveKindlePayload({
            payload: payloadToSave,
            userId,
          });
          break;
        } catch (error) {
          if (isKindleReauthError(error)) {
            throw error;
          }
          if (attempt >= MAX_SYNC_ATTEMPTS) {
            throw error;
          }
          this.deps.services.logger.warn(
            "Kindle import save attempt failed; retrying",
            {
              attempt,
              maxAttempts: MAX_SYNC_ATTEMPTS,
              error,
            },
          );
        }
      }
      await this.updateSettings({
        marketplaceDomain,
        lastSyncAt: new Date().toISOString(),
        status: "success",
        errorMessage: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Kindle import failed";
      this.deps.services.errorHandling.captureError(error, {
        context: "kindle-import:sync",
        errorClass: "yellow",
      });
      this.setState({
        lastError: message,
        needsReauth: isKindleReauthMessage(message),
      });
      if (startedMarketplaceDomain != null) {
        try {
          await this.updateSettings({
            marketplaceDomain: startedMarketplaceDomain,
            status: "error",
            errorMessage: message,
          });
        } catch (settingsError) {
          this.deps.services.errorHandling.captureError(settingsError, {
            context: "kindle-import:save-sync-error",
            errorClass: "yellow",
          });
        }
      }
      throw error;
    } finally {
      this.setState({ isSyncing: false });
      this.emitState();
    }

    return this.state as KindleImportBackgroundState;
  }

  async manualSync(
    input?: KindleImportSyncInput,
  ): Promise<KindleImportBackgroundState> {
    return this.runSync({
      input,
      loadPayload: ({ marketplaceDomain, since }) =>
        this.fetchKindlePayload({
          marketplaceDomain,
          since,
        }),
    });
  }

  async manualSyncFromNotebookDom(
    input: KindleImportSyncInput & {
      payload: KindleNotebookDomPayload;
    },
  ): Promise<KindleImportBackgroundState> {
    return this.runSync({
      input,
      loadPayload: async ({ marketplaceDomain }) => {
        const directPayload =
          await this.fetchLegacyDirectPayload(marketplaceDomain);
        if (directPayload.loggedOut) {
          throw new Error("Kindle session needs reauthentication");
        }
        if (input.payload.annotations.length === 0) {
          this.deps.services.logger.warn(
            "Kindle Notebook DOM scrape returned no annotations",
            { bookCount: input.payload.books.length },
          );
        }
        return {
          books: mergeFetchedBooksWithNotebookDomBooks({
            fetchedBooks: directPayload.books,
            notebookBooks: input.payload.books,
          }),
          annotations: input.payload.annotations,
          diagnostics: input.payload.diagnostics,
        };
      },
    });
  }
}
