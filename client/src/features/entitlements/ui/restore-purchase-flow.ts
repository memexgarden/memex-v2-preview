import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { isNativeHostCapabilityAvailable } from "@/features/core/utils/host-environment";
import {
  MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
  MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
} from "@/features/entitlements/ui/mobile-restore-purchase-bridge";
import type { MobileRestorePurchaseBridgeResult } from "../types";
import { requestNativePurchaseEffect } from "../utils/native-purchase-request";

export interface RestorePurchaseFlowRequest {
  source: string;
  requestId?: string;
  windowObject?: Window;
}

export type RestorePurchaseFlowResult = MobileRestorePurchaseBridgeResult;

function isIOSMobileAppWebView(windowObject: Window): boolean {
  return isNativeHostCapabilityAvailable(
    windowObject,
    "nativeRestorePurchases",
  );
}

/** A started restore finishes for its account, so its wait takes no signal. */
export function requestRestorePurchaseFlow(
  params: RestorePurchaseFlowRequest,
): Promise<RestorePurchaseFlowResult> {
  return runBoundaryEffect(requestRestorePurchaseEffect(params));
}

function requestRestorePurchaseEffect(
  params: RestorePurchaseFlowRequest,
): Effect.Effect<RestorePurchaseFlowResult, unknown> {
  return Effect.suspend(() => {
    const { source } = params;
    const windowObject = params.windowObject ?? window;
    const requestId = params.requestId ?? generateUUID();
    const fail = (error: string) =>
      Effect.succeed({ requestId, source, outcome: "error" as const, error });

    if (!isIOSMobileAppWebView(windowObject)) {
      return fail("Restore purchase is only available in the iOS mobile app");
    }

    return requestNativePurchaseEffect<RestorePurchaseFlowResult>({
      windowObject,
      resultEventType: MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
      request: {
        type: MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
        requestId,
        source,
      },
    }).pipe(
      Effect.catch((error) =>
        fail(error instanceof Error ? error.message : String(error)),
      ),
    );
  });
}
