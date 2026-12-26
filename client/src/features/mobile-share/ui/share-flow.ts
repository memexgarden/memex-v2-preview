import { Effect } from "effect";
import { waitForAbort } from "@/features/core/utils/cache-read";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { isNativeHostCapabilityAvailable } from "@/features/core/utils/host-environment";
import {
  MOBILE_SHARE_REQUEST_MESSAGE_TYPE,
  MOBILE_SHARE_RESULT_EVENT_TYPE,
  type MobileShareBridgeResult,
} from "@/features/mobile-share/ui/mobile-share-bridge";

interface ReactNativeWebViewBridge {
  postMessage(message: string): void;
}

type WindowWithMobileBridge = Window & {
  ReactNativeWebView?: ReactNativeWebViewBridge;
};

const MOBILE_BRIDGE_WAIT_TIMEOUT_MS = 2000;
const MOBILE_BRIDGE_WAIT_INTERVAL_MS = 50;

export interface ShareFlowRequest {
  source: string;
  title?: string;
  text?: string;
  url?: string;
  requestId?: string;
  windowObject?: Window;
  signal?: AbortSignal;
}

export type ShareFlowResult =
  | MobileShareBridgeResult
  | {
      requestId: string;
      source: string;
      status: "unsupported";
    };

function getReactNativeWebViewBridge(
  windowObject: Window,
): ReactNativeWebViewBridge | undefined {
  const bridge = (windowObject as WindowWithMobileBridge).ReactNativeWebView;
  return typeof bridge?.postMessage === "function" ? bridge : undefined;
}

function isMobileAppWebView(windowObject: Window): boolean {
  return isNativeHostCapabilityAvailable(windowObject, "nativeShare");
}

type ShareRequest = ShareFlowRequest & {
  requestId: string;
  windowObject: Window;
};

function requestNativeMobileShare(
  params: ShareRequest,
): Effect.Effect<MobileShareBridgeResult> {
  const { windowObject, requestId, source, signal } = params;
  const share = Effect.gen(function* () {
    const startedAt = Date.now();
    while (Date.now() - startedAt < MOBILE_BRIDGE_WAIT_TIMEOUT_MS) {
      const bridge = getReactNativeWebViewBridge(windowObject);
      if (!bridge) {
        yield* Effect.sleep(MOBILE_BRIDGE_WAIT_INTERVAL_MS);
        continue;
      }

      return yield* Effect.callback<MobileShareBridgeResult>((resume) => {
        const cleanup = () =>
          windowObject.removeEventListener(
            MOBILE_SHARE_RESULT_EVENT_TYPE,
            handleResult,
          );
        const handleResult = (event: Event) => {
          const detail = (event as CustomEvent<MobileShareBridgeResult>).detail;
          if (detail?.requestId !== requestId) return;
          cleanup();
          resume(Effect.succeed(detail));
        };
        windowObject.addEventListener(
          MOBILE_SHARE_RESULT_EVENT_TYPE,
          handleResult,
        );
        try {
          const message = JSON.stringify({
            type: MOBILE_SHARE_REQUEST_MESSAGE_TYPE,
            requestId,
            source,
            title: params.title,
            text: params.text,
            url: params.url,
          });
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView accepts only a message.
          bridge.postMessage(message);
        } catch (error) {
          cleanup();
          resume(
            Effect.succeed({
              requestId,
              source,
              status: "error",
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
        return Effect.sync(cleanup);
      });
    }
    return {
      requestId,
      source,
      status: "error" as const,
      error: "Mobile app bridge unavailable",
    };
  });
  if (!signal) return share;
  const dismissed = { requestId, source, status: "dismissed" as const };
  return signal.aborted
    ? Effect.succeed(dismissed)
    : Effect.raceFirst(share, Effect.as(waitForAbort(signal), dismissed));
}

export function requestShareFlow(
  params: ShareFlowRequest,
): Effect.Effect<ShareFlowResult, unknown> {
  return Effect.gen(function* () {
    const windowObject = params.windowObject ?? window;
    const requestId = params.requestId ?? generateUUID();
    const { source, title, text, url } = params;
    const navigatorObject = windowObject.navigator;
    if (typeof navigatorObject.share === "function") {
      const status = yield* Effect.tryPromise({
        try: () => navigatorObject.share({ title, text, url }),
        catch: (error) => error,
      }).pipe(
        Effect.as("shared" as const),
        Effect.catch((error) =>
          error instanceof DOMException && error.name === "AbortError"
            ? Effect.succeed("dismissed" as const)
            : Effect.fail(error),
        ),
      );
      return { requestId, source, status };
    }
    if (!isMobileAppWebView(windowObject)) {
      return { requestId, source, status: "unsupported" as const };
    }
    return yield* requestNativeMobileShare({
      ...params,
      requestId,
      windowObject,
    });
  });
}
