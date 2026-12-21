import { generateUUID } from '@app/common/utils/generate-uuid'
import { isNativeHostCapabilityAvailable } from '@/features/ui-environment/host-environment'
import {
    MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
    MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
    type MobileRestorePurchaseBridgeResult,
} from '@/features/entitlements/ui/mobile-restore-purchase-bridge'

interface ReactNativeWebViewBridge {
    postMessage(message: string): void
}

type WindowWithMobileBridge = Window & {
    ReactNativeWebView?: ReactNativeWebViewBridge
}

const MOBILE_BRIDGE_WAIT_TIMEOUT_MS = 2000
const MOBILE_BRIDGE_WAIT_INTERVAL_MS = 50

export interface RestorePurchaseFlowRequest {
    source: string
    requestId?: string
    windowObject?: Window
}

export type RestorePurchaseFlowResult = MobileRestorePurchaseBridgeResult

function getReactNativeWebViewBridge(
    windowObject: Window,
): ReactNativeWebViewBridge | undefined {
    const bridge = (windowObject as WindowWithMobileBridge).ReactNativeWebView
    return typeof bridge?.postMessage === 'function' ? bridge : undefined
}

async function postRestorePurchaseRequest(
    windowObject: Window,
    message: string,
): Promise<void> {
    const startedAt = Date.now()

    while (Date.now() - startedAt < MOBILE_BRIDGE_WAIT_TIMEOUT_MS) {
        const bridge = getReactNativeWebViewBridge(windowObject)
        if (bridge) {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only a message string, no targetOrigin
            bridge.postMessage(message)
            return
        }

        await new Promise((resolve) =>
            windowObject.setTimeout(resolve, MOBILE_BRIDGE_WAIT_INTERVAL_MS),
        )
    }

    throw new Error('Mobile app bridge unavailable')
}

export function isIOSMobileAppWebView(windowObject: Window): boolean {
    return isNativeHostCapabilityAvailable(
        windowObject,
        'nativeRestorePurchases',
    )
}

export async function requestRestorePurchaseFlow(
    params: RestorePurchaseFlowRequest,
): Promise<RestorePurchaseFlowResult> {
    const windowObject = params.windowObject ?? window
    const requestId = params.requestId ?? generateUUID()

    if (!isIOSMobileAppWebView(windowObject)) {
        return {
            requestId,
            source: params.source,
            outcome: 'error',
            error: 'Restore purchase is only available in the iOS mobile app',
        }
    }

    return new Promise<RestorePurchaseFlowResult>((resolve) => {
        const handleResult = (event: Event) => {
            const detail =
                (event as CustomEvent<RestorePurchaseFlowResult>).detail ?? null
            if (!detail || detail.requestId !== requestId) {
                return
            }

            windowObject.removeEventListener(
                MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
                handleResult as EventListener,
            )
            resolve(detail)
        }

        windowObject.addEventListener(
            MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
            handleResult as EventListener,
        )

        void postRestorePurchaseRequest(
            windowObject,
            JSON.stringify({
                type: MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE,
                requestId,
                source: params.source,
            }),
        ).catch((error) => {
            windowObject.removeEventListener(
                MOBILE_RESTORE_PURCHASE_RESULT_EVENT_TYPE,
                handleResult as EventListener,
            )
            resolve({
                requestId,
                source: params.source,
                outcome: 'error',
                error: error instanceof Error ? error.message : String(error),
            })
        })
    })
}
