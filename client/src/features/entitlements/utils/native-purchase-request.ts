import { Deferred, Effect } from "effect";

interface ReactNativeWebViewBridge {
  postMessage(message: string): void;
}

type WindowWithMobileBridge = Window & {
  ReactNativeWebView?: ReactNativeWebViewBridge;
};

const MOBILE_BRIDGE_WAIT_TIMEOUT_MS = 2000;
const MOBILE_BRIDGE_WAIT_INTERVAL_MS = 50;

function getReactNativeWebViewBridge(
  windowObject: Window,
): ReactNativeWebViewBridge | undefined {
  const bridge = (windowObject as WindowWithMobileBridge).ReactNativeWebView;
  return typeof bridge?.postMessage === "function" ? bridge : undefined;
}

function postToMobileApp(
  windowObject: Window,
  message: string,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    while (Date.now() - startedAt < MOBILE_BRIDGE_WAIT_TIMEOUT_MS) {
      const bridge = getReactNativeWebViewBridge(windowObject);
      if (bridge) {
        return yield* Effect.try({
          // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only a message string, no targetOrigin
          try: () => bridge.postMessage(message),
          catch: (error) => error,
        });
      }
      yield* Effect.sleep(MOBILE_BRIDGE_WAIT_INTERVAL_MS);
    }
    return yield* Effect.fail(new Error("Mobile app bridge unavailable"));
  });
}

/**
 * Sends one request to the phone app and waits for the answer with the same
 * request ID. The wait has no time limit, because a purchase can take long.
 * An interruption of the owner removes the listener together with the wait.
 */
export function requestNativePurchaseEffect<
  Result extends { requestId: string },
>({
  windowObject,
  resultEventType,
  request,
}: {
  windowObject: Window;
  resultEventType: string;
  request: { type: string; requestId: string } & Record<string, unknown>;
}): Effect.Effect<Result, unknown> {
  return Effect.suspend(() => {
    const answer = Deferred.makeUnsafe<Result>();
    const handleResult = (event: Event) => {
      const { detail } = event as CustomEvent<Result | null>;
      if (detail?.requestId === request.requestId) {
        Deferred.doneUnsafe(answer, Effect.succeed(detail));
      }
    };
    return Effect.acquireUseRelease(
      Effect.sync(() =>
        windowObject.addEventListener(resultEventType, handleResult),
      ),
      () =>
        postToMobileApp(windowObject, JSON.stringify(request)).pipe(
          Effect.andThen(Deferred.await(answer)),
        ),
      () =>
        Effect.sync(() =>
          windowObject.removeEventListener(resultEventType, handleResult),
        ),
    );
  });
}
