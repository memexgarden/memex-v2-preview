import { Cause, Effect, Exit } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { RefObject } from "react";
import type { WebView } from "react-native-webview";
import type {
  ShouldStartLoadRequest,
  WebViewMessageEvent,
  WebViewNavigation,
  WebViewNavigationEvent,
} from "react-native-webview/lib/WebViewTypes";
import { Logic } from "@app/common/features/core/logic/logic";
import type { MobileRpcRequest } from "@app/common/features/mobile-browser/types";
import type { ErrorHandlingServiceInterface } from "@app/common/features/error-handling/services/types";
import { serializeRpcError } from "@app/common/features/core/utils/serialize-error";
import {
  MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE,
  isMobileSavedPageActionName,
  parseMobileSavedPageWebMessage,
  type MobileSavedPageNativeActions,
  type MobileSavedPageNativeMessage,
} from "@app/common/features/mobile-saved-page/types";
import type {
  LinkSaveQueueSnapshot,
  SavedPageBackgroundRemoteInterface,
  SavedPageContext,
} from "../../../logic/types";
import { buildMobileSavedPageDispatchScript } from "../../../utils/native-dispatch-scripts";
import { buildDocumentGuardedScript } from "../../../utils/web-view-injected-scripts";
import {
  isHttpUrl,
  isSameOriginAsDashboard,
  isTopFrameNavigation,
} from "../../../utils/web-view-urls";
import type { SavedPageHostRemoteInterface } from "./types";

type SavedPageActions = {
  [K in keyof MobileSavedPageNativeActions]: (
    ...args: Parameters<MobileSavedPageNativeActions[K]>
  ) => Effect.Effect<
    Awaited<ReturnType<MobileSavedPageNativeActions[K]>>,
    unknown
  >;
};

function call<T>(run: () => Promise<T>) {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

interface SavedPageRendererDeps {
  savedPage: SavedPageBackgroundRemoteInterface;
  errorHandling: ErrorHandlingServiceInterface;
  host: SavedPageHostRemoteInterface;
}

export interface SavedPageRendererInputs {
  webViewRef: RefObject<WebView | null>;
  pageUrl: string;
  screenId: string | null;
  themeVariant: "light" | "dark";
  processingRequestId: string | null;
  saveError: string | null;
  saveQueue: LinkSaveQueueSnapshot;
  readerReady: boolean;
  readerError: string | null;
  canAnnotate: boolean;
}

/**
 * Hosts the saved screen's web page: sends it the state of the current share
 * and answers its calls with the context of the screen that presents it.
 */
export class SavedPageRendererLogic extends Logic<
  SavedPageRendererDeps & { initialInputs: SavedPageRendererInputs },
  Record<string, never>
> {
  /** Whether the loaded document asked for state, so it can receive it. */
  private pageReady = false;
  private readonly reads = new Map<string, AbortController>();
  private topLevelUrl: string | null = null;
  private readonly presentation = new LatestRequest(() => this.signal);
  private presentationSignal = this.presentation.start();
  private readonly processing = new LatestRequest(
    () => this.presentationSignal,
  );
  private processingSignal = this.processing.start();

  constructor(
    deps: SavedPageRendererDeps & {
      initialInputs: SavedPageRendererInputs;
    },
  ) {
    super({ deps, initialState: {} });
  }

  protected onInputsChange(previous: SavedPageRendererInputs): void {
    if (
      previous.screenId !== this.currentInputs.screenId ||
      previous.pageUrl !== this.currentInputs.pageUrl
    ) {
      this.presentation.cancel();
    } else if (
      previous.processingRequestId !== this.currentInputs.processingRequestId
    ) {
      this.processing.cancel();
    }
    this.sendState();
  }

  /** A new document loads: it asks for state again once it runs. */
  handleLoadStart = (event: WebViewNavigationEvent) => {
    this.presentation.cancel();
    this.pageReady = false;
    this.topLevelUrl = event.nativeEvent.url;
  };

  handleNavigationStateChange = (navigation: WebViewNavigation) => {
    this.topLevelUrl = navigation.url;
    if (!this.isSavedPageUrl(navigation.url)) {
      this.presentation.cancel();
      this.pageReady = false;
    }
  };

  handleShouldStartLoad = (request: ShouldStartLoadRequest): boolean =>
    isTopFrameNavigation(request)
      ? this.isSavedPageUrl(request.url)
      : isHttpUrl(request.url);

  private isSavedPageUrl(url: string | null): boolean {
    if (!url) return false;
    try {
      const actual = new URL(url);
      const expected = new URL(this.currentInputs.pageUrl);
      return (
        actual.origin === expected.origin &&
        actual.pathname.replace(/\/$/, "") ===
          expected.pathname.replace(/\/$/, "")
      );
    } catch {
      return false;
    }
  }

  handleMessage = (event: WebViewMessageEvent) => {
    if (
      this.signal.aborted ||
      // Android reports only the sender's origin.
      !isSameOriginAsDashboard(
        event.nativeEvent.url,
        this.currentInputs.pageUrl,
      ) ||
      !this.isSavedPageUrl(this.topLevelUrl)
    ) {
      return;
    }
    const message = parseMobileSavedPageWebMessage(event.nativeEvent.data);
    if (
      !message ||
      (!this.pageReady && message.type !== MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE)
    ) {
      return;
    }
    switch (message.type) {
      case MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE:
        this.pageReady = true;
        this.sendState();
        return;
      case MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE:
        if (message.screenId === this.currentInputs.screenId)
          void this.deps.host.onPresented();
        return;
      case MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE:
        this.reads.get(message.id)?.abort();
        return;
      case MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE:
        this.handleRequest(message.request);
        return;
    }
  };

  /** The hardware back button goes through the page's own back steps. */
  sendBack = () => {
    this.dispatch({ type: MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE });
  };

  private sendState() {
    const inputs = this.currentInputs;
    this.dispatch({
      type: MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE,
      state: {
        screenId: inputs.screenId,
        themeVariant: inputs.themeVariant,
        processingRequestId: inputs.processingRequestId,
        saveError: inputs.saveError,
        saveQueue: {
          error: inputs.saveQueue.error,
          items: inputs.saveQueue.items.map((item) => ({
            id: item.id,
            url: item.url,
            status: item.status,
            error: item.error,
          })),
        },
        readerReady: inputs.readerReady,
        readerError: inputs.readerError,
        canAnnotate: inputs.canAnnotate,
      },
    });
  }

  private dispatch(message: MobileSavedPageNativeMessage) {
    const documentUrl = this.topLevelUrl;
    if (
      this.signal.aborted ||
      !this.pageReady ||
      !documentUrl ||
      !this.isSavedPageUrl(documentUrl)
    ) {
      return;
    }
    this.currentInputs.webViewRef.current?.injectJavaScript(
      buildDocumentGuardedScript(
        documentUrl,
        buildMobileSavedPageDispatchScript(message),
      ),
    );
  }

  private handleRequest(request: MobileRpcRequest) {
    if (this.presentationSignal.aborted)
      this.presentationSignal = this.presentation.start();
    if (this.processingSignal.aborted)
      this.processingSignal = this.processing.start();
    const owner =
      request.methodName === "loadSavedPage"
        ? this.processingSignal
        : this.presentationSignal;
    const read =
      request.methodName === "loadSavedPage" ||
      request.methodName === "loadSavedPageTags";
    if (this.reads.has(request.id)) return;
    const pending = read ? new AbortController() : undefined;
    const cancel = () => pending?.abort();
    const release = () => {
      owner.removeEventListener("abort", cancel);
      if (this.reads.get(request.id) === pending) this.reads.delete(request.id);
    };
    if (pending) {
      this.reads.set(request.id, pending);
      owner.addEventListener("abort", cancel, { once: true });
      pending.signal.addEventListener("abort", release, { once: true });
    }
    const signal = pending?.signal ?? owner;
    void runBoundaryEffect(
      Effect.exit(this.answer(request, signal)),
      read ? { signal } : undefined,
    )
      .then(
        (exit) => {
          if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
            this.reportRequestError(request, Cause.squash(exit.cause));
          }
        },
        (error: unknown) => {
          // Cancelling a read interrupts the boundary itself.
          if (read && signal.aborted) return;
          this.reportRequestError(request, error);
        },
      )
      .finally(release);
  }

  private reportRequestError(request: MobileRpcRequest, error: unknown) {
    this.deps.errorHandling.captureError(error, {
      context: `mobile-saved-page:${request.methodName}`,
      errorClass: "yellow",
    });
  }

  private answer(request: MobileRpcRequest, signal: AbortSignal) {
    const write =
      request.methodName === "savePageNote" ||
      request.methodName === "savePageTags";
    const work = Effect.suspend(() => {
      if (
        request.moduleName !== "savedPage" ||
        !isMobileSavedPageActionName(request.methodName)
      ) {
        return Effect.fail(
          new Error(
            `The saved screen has no action ${request.moduleName}.${request.methodName}`,
          ),
        );
      }
      const action = this.actions(signal)[request.methodName] as (
        ...args: unknown[]
      ) => Effect.Effect<unknown, unknown>;
      return action(...request.args);
    });
    const respond = (response: object) => {
      if (signal.aborted) return;
      this.dispatch({
        type: MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
        response: { type: "RPC_RESPONSE", id: request.id, ...response },
      });
    };
    return Effect.match(write ? Effect.uninterruptible(work) : work, {
      onSuccess: (result) => respond({ result }),
      onFailure: (error) => {
        if (signal.aborted && write) {
          this.reportRequestError(request, error);
          return;
        }
        respond(serializeRpcError(error));
      },
    });
  }

  private withContext<T>(run: (context: SavedPageContext) => Promise<T>) {
    return Effect.gen({ self: this }, function* () {
      const context = yield* call(() => this.deps.host.getContext());
      return yield* call(() => run(context));
    });
  }

  private actions(signal: AbortSignal): SavedPageActions {
    return {
      loadSavedPage: (requestId) =>
        this.withContext((context) =>
          this.deps.savedPage.loadSavedPage(context, requestId, signal),
        ),
      loadSavedPageTags: () =>
        this.withContext((context) =>
          this.deps.savedPage.loadSavedPageTags(context, signal),
        ),
      savePageNote: (params) =>
        this.withContext((context) =>
          this.deps.savedPage.savePageNote(context, params),
        ),
      savePageTags: (params) =>
        this.withContext((context) =>
          this.deps.savedPage.savePageTags(context, params),
        ),
      reportError: (message, context) =>
        Effect.sync(() => {
          this.deps.errorHandling.captureError(new Error(message), {
            context,
            errorClass: "yellow",
          });
        }),
      onBack: () => call(() => this.deps.host.onBack()),
      onAnnotate: () => call(() => this.deps.host.onAnnotate()),
      onRetrySave: () => call(() => this.deps.host.onRetrySave()),
      onRetryQueuedSave: (id) =>
        call(() => this.deps.host.onRetryQueuedSave(id)),
      onResumeQueue: () => call(() => this.deps.host.onResumeQueue()),
    };
  }
}
