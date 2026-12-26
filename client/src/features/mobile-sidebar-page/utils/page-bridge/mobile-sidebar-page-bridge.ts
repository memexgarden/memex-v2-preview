import { Effect, Semaphore } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import type { ReaderDocumentPagePart } from "@/features/in-page-ui/ui/phone-shell/types";
import {
  VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD,
  VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT,
  VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT,
  VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
} from "@/features/content-viewer/types";
import type { MobilePageHelperContentScriptInterface } from "@/features/in-page-ui/ui/page-helper/types";
import {
  PAGE_HELPER_ALLOWED_CALLS,
  PAGE_HELPER_CONTENT_SCRIPT_MODULE,
  type PageHelperAllowedModule,
} from "@/features/mobile-browser/types";
import { createRpcClientForModule } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type {
  MobileSidebarPageBridgeDependencies,
  MobileSidebarPageBridgeInterface,
  ResolvedMobileSidebarPageScope,
  PageHelperScopeAccess,
} from "../../types";
import { isInPageScope } from "./page-scope";
import { readPageAccount } from "./scoped-page-write";
import {
  createPageHelperScopedModules,
  readPageContent,
} from "./scoped-modules";
import {
  buildPageStateUpdate,
  filterPageUiEvent,
  isPageSidebarIntentEvent,
  mergePageFrameState,
} from "./state-sync";

const PAGE_HELPER_CALL_TIMEOUT_MS = 20_000;

/** Sidebar UI events the page acts on, besides scrolling to a highlight. */
const SIDEBAR_TO_PAGE_EVENT_TYPES = new Set<ExtUIEvent["type"]>([
  "rerenderHighlights",
  "annotationVisibilityModeChanged",
]);

/**
 * The sidebar view's side of the bridge to the page helper in the website
 * view, over the app's relay. It serves the page only the scoped modules of
 * `PAGE_HELPER_ALLOWED_CALLS`, pushes only the page's own state, merges back
 * only the page's highlights and notes, and passes only the listed UI events
 * in either direction. No background-module event reaches the page.
 */
export class MobileSidebarPageBridge
  implements ReaderDocumentPagePart, MobileSidebarPageBridgeInterface
{
  /** The page helper's content-script module. Its answers are untrusted. */
  readonly pageHelper: MobilePageHelperContentScriptInterface;
  private readonly cleanups: Array<() => void> = [];
  private isRelayingPageEvent = false;
  private lastPushedState: string | null = null;
  /** The account of the last push, with null for signed out. */
  private pushedUserId: string | null | undefined;
  /** False until this document got its first state, so it has no account. */
  private hasPageAccount = false;
  /**
   * The account that this document has. It is undefined after an account
   * change, until the page confirms that it has the new account.
   */
  private pageUserId: string | null | undefined;
  private accountPushes = 0;
  private isStatePushScheduled = false;
  /** Page messages run one after another, in the order they came. */
  private readonly pageMessages = Semaphore.makeUnsafe(1);
  /** Ends the calls to the page helper and its messages with its document. */
  private pageDocument = new AbortController();

  constructor(private readonly deps: MobileSidebarPageBridgeDependencies) {
    // An unanswered call fails after the timeout and is forgotten.
    this.pageHelper = createRpcClientForModule<
      Record<
        typeof PAGE_HELPER_CONTENT_SCRIPT_MODULE,
        MobilePageHelperContentScriptInterface
      >
    >(deps.transport, PAGE_HELPER_CONTENT_SCRIPT_MODULE, {
      timeoutMs: PAGE_HELPER_CALL_TIMEOUT_MS,
    });
  }

  start(): void {
    const { transport, context, scope } = this.deps;
    const modules = createPageHelperScopedModules({
      bgModules: context.bgModules,
      globalLogic: context.globalLogic,
      scopeAccess: scope,
      getPageUserId: this.getPageUserId,
      reportError: this.deps.reportError,
    });
    for (const moduleName of Object.keys(
      PAGE_HELPER_ALLOWED_CALLS,
    ) as PageHelperAllowedModule[]) {
      transport.register(moduleName, modules[moduleName]);
    }
    this.cleanups.push(() => {
      for (const moduleName of Object.keys(PAGE_HELPER_ALLOWED_CALLS)) {
        transport.unregister(moduleName);
      }
    });

    this.cleanups.push(
      transport.on(
        VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
        VIEWER_CONTENT_BRIDGE_FRAME_STATE_UPDATE_EVENT,
        (update) => {
          const receivedScope = scope.getScope();
          if (receivedScope) {
            this.enqueuePageMessage(
              this.handlePageState(receivedScope, update),
            );
          }
        },
      ),
      transport.on(PAGE_HELPER_CONTENT_SCRIPT_MODULE, "event", (event) => {
        const receivedScope = scope.getScope();
        this.enqueuePageMessage(
          Effect.try({
            try: () => this.handlePageEvent(receivedScope, event),
            catch: (error) => error,
          }),
        );
      }),
      context.globalLogic.registerReaderDocumentPagePart(
        () => scope.getScope()?.pageId,
        this,
      ),
      context.events.listen((event) => this.handleSidebarEvent(event)),
      context.globalLogic.subscribe(() => this.scheduleStatePush()),
      context.globalLogic.plugins.settings.subscribe(() =>
        this.scheduleStatePush(),
      ),
      context.globalLogic.plugins.highlightAnchoring.subscribe(() =>
        this.scheduleStatePush(),
      ),
    );
  }

  /** The page helper of the previous document will not answer. */
  cancelPageHelperCalls(): void {
    this.accountPushes++;
    this.hasPageAccount = false;
    this.pushedUserId = undefined;
    this.pageDocument.abort();
    this.pageDocument = new AbortController();
    this.deps.transport.rejectPendingCalls(new Error("The page changed"));
  }

  stop(): void {
    this.pageDocument.abort();
    for (const cleanup of this.cleanups.splice(0)) {
      cleanup();
    }
  }

  /**
   * Sends the page its whole state and waits until the helper has it: when
   * the helper is ready, and when the account changes. Until the helper
   * answers, a settings save from it can be one of the previous account.
   */
  pushInitialState(): Promise<void> {
    return runCacheRead(this.pushWholeStateEffect(), this.pageDocument.signal);
  }

  private getPageUserId = (): string | null | undefined =>
    this.hasPageAccount
      ? this.pageUserId
      : (this.deps.context.globalLogic.state.user?.id ?? null);

  /** Runs work of the document. Its end with the document is no failure. */
  private runPageWork(work: Effect.Effect<void, unknown>, context: string) {
    const { signal } = this.pageDocument;
    void runCacheRead(work, signal).catch((error) => {
      if (!signal.aborted) this.deps.reportError(error, context);
    });
  }

  private pushWholeStateEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const accountPush = ++this.accountPushes;
      const { update, serialized } = yield* Effect.try({
        try: () => {
          const nextUpdate = this.buildStateUpdate();
          return { update: nextUpdate, serialized: JSON.stringify(nextUpdate) };
        },
        catch: (error) => error,
      });
      const userId = update.user?.id ?? null;
      this.lastPushedState = serialized;
      this.pushedUserId = userId;
      // The first state, or the same account again: no other one is there.
      if (!this.hasPageAccount) this.pageUserId = userId;
      else if (this.pageUserId !== userId) this.pageUserId = undefined;
      this.hasPageAccount = true;
      yield* cacheRead(() =>
        this.deps.transport.call(
          VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
          VIEWER_CONTENT_BRIDGE_APPLY_PARENT_STATE_METHOD,
          [update],
          { timeoutMs: PAGE_HELPER_CALL_TIMEOUT_MS },
        ),
      ).pipe(
        Effect.tapError(() =>
          Effect.sync(() => {
            if (accountPush !== this.accountPushes) return;
            // The next state change tries again.
            this.lastPushedState = null;
            this.pushedUserId = undefined;
          }),
        ),
      );
      if (accountPush === this.accountPushes) this.pageUserId = userId;
    });
  }

  scheduleStatePush(): void {
    if (this.isStatePushScheduled) {
      return;
    }
    this.isStatePushScheduled = true;
    queueMicrotask(() => {
      this.isStatePushScheduled = false;
      // Only to a page helper of the current document, which gets the
      // whole state when it says it listens.
      if (!this.deps.scope.isPageHelperReady()) {
        return;
      }
      const update = this.buildStateUpdate();
      const serialized = JSON.stringify(update);
      if (serialized === this.lastPushedState) {
        return;
      }
      if ((update.user?.id ?? null) !== this.pushedUserId) {
        this.runPageWork(
          this.pushWholeStateEffect(),
          "mobile-sidebar:push-account",
        );
        return;
      }
      this.lastPushedState = serialized;
      this.emitToPage(
        VIEWER_CONTENT_BRIDGE_SYNC_MODULE,
        VIEWER_CONTENT_BRIDGE_PARENT_STATE_UPDATE_EVENT,
        update,
      );
    });
  }

  private buildStateUpdate() {
    return buildPageStateUpdate({
      globalLogic: this.deps.context.globalLogic,
      scope: this.deps.scope.getScope(),
      pageTitle: this.deps.scope.getPageTitle?.() ?? null,
    });
  }

  private emitToPage(moduleName: string, eventName: string, payload: unknown) {
    try {
      void this.deps.transport.emit(moduleName, eventName, [payload]);
    } catch (error) {
      this.deps.reportError(error, `mobile-sidebar:emit-${eventName}`);
    }
  }

  private enqueuePageMessage(message: Effect.Effect<void, unknown>): void {
    this.runPageWork(
      this.pageMessages.withPermit(message),
      "mobile-sidebar:page-message",
    );
  }

  /** Takes the state only for the account that the page has when it comes. */
  private handlePageState(
    scope: ResolvedMobileSidebarPageScope,
    update: unknown,
  ): Effect.Effect<void, unknown> {
    const { globalLogic } = this.deps.context;
    const account = readPageAccount({
      globalLogic,
      getPageUserId: this.getPageUserId,
    });
    const isCurrentScope = () =>
      account.isCurrent() && this.deps.scope.isCurrentScope(scope);
    return mergePageFrameState({
      globalLogic,
      scope,
      update,
      isCurrentScope,
    }).pipe(
      Effect.flatMap(({ pageReportsSaved }) =>
        Effect.try({
          try: () => {
            if (pageReportsSaved && isCurrentScope()) {
              this.deps.scope.onPageReportsSaved(scope);
            }
          },
          catch: (error) => error,
        }),
      ),
    );
  }

  /** An event about the page counts only for the page that sent it. */
  private handlePageEvent(
    receivedScope: ResolvedMobileSidebarPageScope | null,
    event: unknown,
  ): void {
    const { scope, context } = this.deps;
    const checkedEvent = filterPageUiEvent({
      globalLogic: context.globalLogic,
      scope:
        receivedScope && scope.isCurrentScope(receivedScope)
          ? receivedScope
          : null,
      event,
    });
    if (isPageSidebarIntentEvent(event)) {
      this.deps.scope.onPageSidebarIntent(checkedEvent);
      return;
    }
    if (!checkedEvent) {
      return;
    }
    this.isRelayingPageEvent = true;
    try {
      this.deps.context.events.emitDetached(checkedEvent);
    } finally {
      this.isRelayingPageEvent = false;
    }
  }

  extractPageContent(): Promise<{ text: string; html: string }> {
    const { scope } = this.deps;
    return runCacheRead(
      Effect.gen({ self: this }, function* () {
        const page = yield* cacheRead(() => scope.requireScope());
        const isReady = () =>
          scope.isPageHelperReady() && scope.isCurrentScope(page);
        if (!isReady()) {
          return yield* Effect.fail(new Error("The reader page is not ready"));
        }
        const content: unknown = yield* cacheRead(() =>
          this.pageHelper.extractPageContent(),
        );
        return yield* Effect.try({
          try: () => {
            if (!isReady()) throw new Error("The reader page changed");
            return readPageContent(content);
          },
          catch: (error) => error,
        });
      }),
    );
  }

  async anchorAndScrollToSelector({
    contentId,
  }: {
    contentId: string;
  }): Promise<void> {
    if (this.isRelayingPageEvent || !this.deps.scope.isPageHelperReady())
      return;
    const scope = this.deps.scope.getScope();
    if (
      scope &&
      isInPageScope(this.deps.context.globalLogic.state, scope, contentId)
    ) {
      await this.pageHelper.anchorAndScrollToSelector({ contentId });
    }
  }

  private handleSidebarEvent(event: ExtUIEvent): void {
    if (this.isRelayingPageEvent || !this.deps.scope.isPageHelperReady()) {
      return;
    }
    if (!SIDEBAR_TO_PAGE_EVENT_TYPES.has(event.type)) {
      return;
    }
    this.emitToPage(
      PAGE_HELPER_CONTENT_SCRIPT_MODULE,
      "event",
      event.type === "annotationVisibilityModeChanged"
        ? { type: event.type, showOnlyMyNotes: event.showOnlyMyNotes }
        : { type: event.type },
    );
  }
}
