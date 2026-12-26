import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE } from "@app/common/features/mobile-saved-page/types";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { WindowWithMobileBridge } from "@/features/core/utils/api-url";
import { deserializeRpcError } from "@/features/core/utils/rpc-error-serialization";
import type { MobileSavedPageNativeBridgeServiceInterface } from "./types";
import {
  MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_NATIVE_MESSAGE_EVENT,
  MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE,
  type MobileSavedPageActionName,
  type MobileSavedPageNativeActions,
  type MobileSavedPageNativeMessage,
  type MobileSavedPageNativeState,
  type MobileSavedPageWebMessage,
} from "@app/common/features/mobile-saved-page/utils/bridge-protocol";

const SAVED_PAGE_REQUEST_TIMEOUT_MS = 20_000;
// Native polls for 30 seconds before returning a result or a processing error.
const LOAD_SAVED_PAGE_TIMEOUT_MS = 45_000;

/** Talks to the mobile app that shows this page in its WebView. */
export class MobileSavedPageNativeBridgeService implements MobileSavedPageNativeBridgeServiceInterface {
  private readonly stateListeners = new Set<
    (state: MobileSavedPageNativeState) => void
  >();
  private readonly backListeners = new Set<() => void>();
  private readonly pendingRequests = new Map<
    string,
    { resolve(value: unknown): void; reject(error: Error): void }
  >();

  constructor(
    private readonly deps: {
      logger: Pick<LoggerServiceInterface, "warn">;
      window: Pick<
        WindowWithMobileBridge,
        | "ReactNativeWebView"
        | "addEventListener"
        | "setTimeout"
        | "clearTimeout"
      >;
    },
  ) {
    deps.window.addEventListener(
      MOBILE_SAVED_PAGE_NATIVE_MESSAGE_EVENT,
      this.handleNativeEvent,
    );
  }

  loadSavedPage: MobileSavedPageNativeBridgeServiceInterface["loadSavedPage"] =
    (processingRequestId, signal) =>
      runBoundaryEffect(
        this.call("loadSavedPage", [processingRequestId], signal),
      );
  loadSavedPageTags: MobileSavedPageNativeActions["loadSavedPageTags"] = (
    signal,
  ) => runBoundaryEffect(this.call("loadSavedPageTags", [], signal));
  savePageNote: MobileSavedPageNativeActions["savePageNote"] = (params) =>
    runBoundaryEffect(this.call("savePageNote", [params]));
  savePageTags: MobileSavedPageNativeActions["savePageTags"] = (params) =>
    runBoundaryEffect(this.call("savePageTags", [params]));
  reportError: MobileSavedPageNativeActions["reportError"] = (
    message,
    context,
  ) => runBoundaryEffect(this.call("reportError", [message, context]));
  onBack: MobileSavedPageNativeActions["onBack"] = () =>
    runBoundaryEffect(this.call("onBack", []));
  onAnnotate: MobileSavedPageNativeActions["onAnnotate"] = () =>
    runBoundaryEffect(this.call("onAnnotate", []));
  onRetrySave: MobileSavedPageNativeActions["onRetrySave"] = () =>
    runBoundaryEffect(this.call("onRetrySave", []));
  onRetryQueuedSave: MobileSavedPageNativeActions["onRetryQueuedSave"] = (id) =>
    runBoundaryEffect(this.call("onRetryQueuedSave", [id]));
  onResumeQueue: MobileSavedPageNativeActions["onResumeQueue"] = () =>
    runBoundaryEffect(this.call("onResumeQueue", []));

  subscribeToState(listener: (state: MobileSavedPageNativeState) => void) {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  subscribeToBack(listener: () => void) {
    this.backListeners.add(listener);
    return () => {
      this.backListeners.delete(listener);
    };
  }

  notifyReady() {
    this.post({ type: MOBILE_SAVED_PAGE_READY_MESSAGE_TYPE });
  }

  notifyPresented(screenId: string) {
    this.post({ type: MOBILE_SAVED_PAGE_PRESENTED_MESSAGE_TYPE, screenId });
  }

  private call<Result>(
    methodName: MobileSavedPageActionName,
    args: unknown[],
    signal?: AbortSignal,
  ): Effect.Effect<Result, unknown> {
    return Effect.callback((resume) => {
      if (signal?.aborted) return resume(Effect.fail(signal.reason));
      const id = `saved-page:${generateUUID()}`;
      const timeoutMs =
        methodName === "loadSavedPage"
          ? LOAD_SAVED_PAGE_TIMEOUT_MS
          : SAVED_PAGE_REQUEST_TIMEOUT_MS;
      const cancelNativeRead = () => {
        if (!cleanup()) return;
        if (
          methodName !== "loadSavedPage" &&
          methodName !== "loadSavedPageTags"
        )
          return;
        try {
          this.post({ type: MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE, id });
        } catch (error) {
          // The WebView can disappear before cleanup posts the cancellation.
          this.deps.logger.warn("Could not cancel the saved page read", {
            error,
          });
        }
      };
      const cancel = (reason: unknown) => {
        cancelNativeRead();
        resume(Effect.fail(reason));
      };
      const abort = () => cancel(signal?.reason);
      const timeout = this.deps.window.setTimeout(() => {
        cancel(new Error(`The Memex app did not answer ${methodName}.`));
      }, timeoutMs);
      const cleanup = () => {
        if (!this.pendingRequests.delete(id)) return false;
        this.deps.window.clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
        return true;
      };
      signal?.addEventListener("abort", abort, { once: true });
      this.pendingRequests.set(id, {
        resolve: (value) => {
          cleanup();
          resume(Effect.succeed(value as Result));
        },
        reject: (error) => {
          cleanup();
          resume(Effect.fail(error));
        },
      });
      try {
        this.post({
          type: MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
          request: {
            type: "RPC_REQUEST",
            id,
            moduleName: "savedPage",
            methodName,
            args,
          },
        });
      } catch (error) {
        cleanup();
        resume(
          Effect.fail(
            error instanceof Error ? error : new Error(String(error)),
          ),
        );
      }
      return Effect.sync(cancelNativeRead);
    });
  }

  private post(message: MobileSavedPageWebMessage) {
    const bridge = this.deps.window.ReactNativeWebView;
    if (typeof bridge?.postMessage !== "function") {
      throw new Error("The saved screen is not running in the Memex app.");
    }
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
    bridge.postMessage(JSON.stringify(message));
  }

  private handleNativeEvent = (event: Event) => {
    const message = (event as CustomEvent<unknown>).detail as
      MobileSavedPageNativeMessage | null | undefined;
    if (!message || typeof message !== "object") return;
    switch (message.type) {
      case MOBILE_SAVED_PAGE_STATE_MESSAGE_TYPE:
        for (const listener of this.stateListeners) listener(message.state);
        return;
      case MOBILE_SAVED_PAGE_BACK_MESSAGE_TYPE:
        for (const listener of this.backListeners) listener();
        return;
      case MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE: {
        const { response } = message;
        const pending = this.pendingRequests.get(response.id);
        if (!pending) return;
        if (response.error != null)
          pending.reject(deserializeRpcError(response.error));
        else pending.resolve(response.result);
        return;
      }
    }
  };
}
