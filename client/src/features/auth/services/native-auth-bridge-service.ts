import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { NativeAuthBridgeServiceInterface } from "./types";

type WindowWithNativeBridge = Window & {
  ReactNativeWebView?: { postMessage(message: string): void };
};

const MOBILE_BRIDGE_WAIT_TIMEOUT_MS = 2000;
const MOBILE_BRIDGE_WAIT_INTERVAL_MS = 50;

export class NativeAuthBridgeService implements NativeAuthBridgeServiceInterface {
  constructor(
    private readonly deps: {
      getWindow: () => Window | undefined;
    },
  ) {}

  /** Waits for the native app to add its bridge to the page. */
  postMessage(message: string): Promise<void> {
    const { getWindow } = this.deps;
    return runBoundaryEffect(
      Effect.gen(function* () {
        const startedAt = Date.now();
        while (Date.now() - startedAt < MOBILE_BRIDGE_WAIT_TIMEOUT_MS) {
          const browserWindow = getWindow() as
            WindowWithNativeBridge | undefined;
          const bridge = browserWindow?.ReactNativeWebView;
          if (typeof bridge?.postMessage === "function") {
            return yield* Effect.try({
              // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only a message string, no targetOrigin
              try: () => bridge.postMessage(message),
              catch: (error) => error,
            });
          }
          yield* Effect.sleep(MOBILE_BRIDGE_WAIT_INTERVAL_MS);
        }
        return yield* Effect.fail(new Error("Mobile app bridge unavailable"));
      }),
    );
  }
}
