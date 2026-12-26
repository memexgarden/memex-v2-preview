import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import { LatestRequest } from "@/features/core/logic/latest-request";
import type { ContentScriptGlobalUIState } from "./content-script-logic-types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { isInsideEditor } from "@/features/core/utils/editor-detection";
import { canReadSharedPageNotes, type PageNoteLoad } from "./page-note-load";
import type { ContentScriptPartDeps } from "./content-script-parts";

type ContentScriptPageLoadControllerDeps = Pick<
  ContentScriptPartDeps,
  | "bgModules"
  | "events"
  | "getSignal"
  | "getState"
  | "loadPageInfoEffect"
  | "pageHelperMode"
  | "plugins"
  | "removePendingSearchEntry"
  | "services"
  | "setState"
  | "subscribe"
>;

/**
 * Runs the page loads of the content script: one load for each page URL,
 * the reset on navigation, the storage readiness and the note load policy
 * of the current page.
 */
export class ContentScriptPageLoadController {
  constructor(private readonly deps: ContentScriptPageLoadControllerDeps) {
    this.pageSignal = deps.getSignal();
  }

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  private pageKey?: string;
  private pageRequests!: LatestRequest;
  private pageSignal: AbortSignal;
  private unsubscribeURLChangeListener: (() => void) | null = null;

  updatePageReadyForStorageOps(
    isReady: boolean,
    updates: Partial<ContentScriptGlobalUIState> = {},
  ): void {
    const didChange = this.state.pageReadyForStorageOps !== isReady;
    this.deps.setState({
      ...updates,
      pageReadyForStorageOps: isReady,
    });

    if (didChange) {
      this.deps.plugins.settings.refreshShortcutBindings();
    }
  }

  getPageNoteLoad(
    contentId: string,
    force?: boolean,
  ): PageNoteLoad | undefined {
    if (
      contentId !== this.state.currentContentEntity ||
      this.deps.pageHelperMode
    )
      return;
    const signal = this.pageSignal;
    const userId = this.state.user?.id;
    return {
      skipPersonal: !force && this.state.initialPersonalNoteCount === 0,
      includeShared: () =>
        canReadSharedPageNotes({
          config:
            this.deps.plugins.settings.state.settings?.featureFlags.config,
          user: this.state.user,
          runtimeConfig: this.deps.services.runtimeConfig,
        }),
      isCurrent: () =>
        !signal.aborted &&
        userId === this.state.user?.id &&
        contentId === this.state.currentContentEntity,
      onPersonalLoaded: () => {
        this.deps.setState({ initialPersonalNoteCount: undefined });
        this.deps.events.emitDetached({ type: "rerenderHighlights" });
      },
      onSharedLoaded: () =>
        this.deps.events.emitDetached({ type: "rerenderHighlights" }),
    };
  }

  private loadCurrentPage(
    documentTitle?: string,
    options?: { reload?: boolean },
  ): Promise<void> {
    const page = this.beginPageLoad(options);
    if (!page) return Promise.resolve();
    // A navigation starts the next page's request, which interrupts this one.
    return runTask({
      name: "loadCurrentPage",
      signal: page.signal,
      deps: this.deps,
      task: () => this.loadCurrentPageEffect(documentTitle, page),
    }).then(() => undefined);
  }

  beginPageLoad({ reload = false }: { reload?: boolean } = {}) {
    const url =
      this.deps.services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
      window.location.href;
    const key = normalizeUrl(url);
    if (key === this.pageKey && !reload) return null;
    this.resetPageStateForNavigation(this.pageKey === undefined);
    this.pageKey = key;
    const signal = this.pageRequests.start();
    this.pageSignal = signal;
    return { url, signal };
  }

  loadCurrentPageEffect(
    documentTitle: string | undefined,
    { url, signal }: { url: string; signal: AbortSignal },
  ): Effect.Effect<void, never> {
    return Effect.gen({ self: this }, function* () {
      yield* this.deps.loadPageInfoEffect(documentTitle, url, signal).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            const message =
              error instanceof Error ? error.message : String(error);
            this.updatePageReadyForStorageOps(false, {
              csLoadState: "error",
              csLoadError: message,
            });
            this.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error,
              options: {
                context: "cs-load-page-info-failed",
                errorClass: "yellow",
              },
            });
          }),
        ),
      );
    });
  }

  resetPageStateForNavigation(initial = false): void {
    if (!initial) {
      const selection = window.getSelection();
      if (selection?.rangeCount && !isInsideEditor(null, document)) {
        selection.removeAllRanges();
      }
      this.deps.plugins.highlightAnchoring.clearRenderedHighlights();
      if (this.state.currentContentEntity) {
        this.deps.removePendingSearchEntry(this.state.currentContentEntity);
      }
    }
    this.updatePageReadyForStorageOps(false, {
      csLoadState: this.deps.pageHelperMode ? "success" : "running",
      csLoadError: undefined,
      initialPersonalNoteCount: undefined,
      referencesByContentEntityId: {},
      currentContentEntity: undefined,
      contentEntities: {},
      notesLoadStateByContentEntityId: {},
    });
  }

  setupURLChangeListener() {
    if (this.unsubscribeURLChangeListener) {
      return;
    }

    this.unsubscribeURLChangeListener = this.deps.events.listen((e) => {
      if (e.type === "page_urlChanged") {
        // A tab notification can reach the old document during a full navigation.
        if (normalizeUrl(e.url) !== normalizeUrl(window.location.href)) return;
        return this.loadCurrentPage(document.title);
      }
    });
  }

  /**
   * Loads the open page again when the account changes, because its saved
   * state, tags and notes belong to the earlier account. Returns the stop.
   */
  followSignedInAccount(): () => void {
    let userId = this.state.user?.id;
    return this.deps.subscribe(() => {
      const nextUserId = this.state.user?.id;
      if (nextUserId === userId) return;
      userId = nextUserId;
      if (this.pageKey !== undefined)
        void this.loadCurrentPage(document.title, { reload: true });
    });
  }

  /** Resolves once the page's state loaded or failed to load. */
  waitForPageLoad(): Promise<void> {
    const { signal } = this;
    const isSettled = () =>
      signal.aborted ||
      this.state.csLoadState === "success" ||
      this.state.csLoadState === "error";
    return new Promise((resolve) => {
      if (isSettled()) {
        resolve();
        return;
      }
      const settle = () => {
        if (!isSettled()) {
          return;
        }
        unsubscribe();
        signal.removeEventListener("abort", settle);
        resolve();
      };
      const unsubscribe = this.deps.subscribe(settle);
      signal.addEventListener("abort", settle);
    });
  }
  /** Starts the page requests of a new Logic run. */
  startPageRequests(): void {
    this.pageKey = undefined;
    this.pageRequests = new LatestRequest(this.signal);
  }

  getPageKey(): string | undefined {
    return this.pageKey;
  }

  /** Stops the listener that loads the page again after a URL change. */
  stopURLChangeListener(): void {
    this.unsubscribeURLChangeListener?.();
    this.unsubscribeURLChangeListener = null;
  }
}
