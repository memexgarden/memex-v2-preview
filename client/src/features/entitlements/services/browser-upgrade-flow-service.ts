import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import {
  MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
  MOBILE_UPGRADE_RESULT_EVENT_TYPE,
  type MobileUpgradeBridgeResult,
  type UpgradeFlowRequest,
  type UpgradeFlowResult,
  type UpgradeFlowServiceInterface,
} from "../types";
import { requestNativePurchaseEffect } from "../utils/native-purchase-request";

const PRICING_HEADER_TITLE_QUERY_PARAM = "pricingHeaderTitle";

function buildPricingPageUrl(params?: { pricingHeaderTitle?: string }): string {
  const url = new URL(getMemexUrl("/dashboard?pricing=1"));
  const pricingHeaderTitle = params?.pricingHeaderTitle?.trim();

  if (pricingHeaderTitle) {
    url.searchParams.set(PRICING_HEADER_TITLE_QUERY_PARAM, pricingHeaderTitle);
  }

  return url.toString();
}

export class BrowserUpgradeFlowService implements UpgradeFlowServiceInterface {
  constructor(
    private readonly deps: {
      isMobileAppWebView: (windowObject: Window) => boolean;
    },
  ) {}

  hasNativePurchases(): boolean {
    return this.deps.isMobileAppWebView(window);
  }

  requestUpgradeFlow(params: UpgradeFlowRequest): Promise<UpgradeFlowResult> {
    return runBoundaryEffect(this.requestUpgradeFlowEffect(params), {
      signal: params.signal,
    });
  }

  private requestUpgradeFlowEffect(
    params: UpgradeFlowRequest,
  ): Effect.Effect<UpgradeFlowResult, unknown> {
    return Effect.suspend((): Effect.Effect<UpgradeFlowResult, unknown> => {
      const { source, userId, pricingHeaderTitle } = params;
      const windowObject = params.windowObject ?? window;
      const requestId = params.requestId ?? generateUUID();

      if (!this.deps.isMobileAppWebView(windowObject)) {
        return Effect.try({
          try: () => {
            windowObject.open(
              buildPricingPageUrl({ pricingHeaderTitle }),
              "_blank",
              "noopener,noreferrer",
            );
            return { requestId, source, status: "opened-pricing" as const };
          },
          catch: (error) => error,
        });
      }

      return requestNativePurchaseEffect<MobileUpgradeBridgeResult>({
        windowObject,
        resultEventType: MOBILE_UPGRADE_RESULT_EVENT_TYPE,
        request: {
          type: MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
          requestId,
          source,
          userId,
        },
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed({
            requestId,
            source,
            status: "error" as const,
            error: error instanceof Error ? error.message : String(error),
          }),
        ),
      );
    });
  }
}
