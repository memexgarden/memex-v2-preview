import { generateUUID } from '@app/common/utils/generate-uuid'
import { isNativeHostCapabilityAvailable } from '@/features/core/ui/host-environment'
import {
    MOBILE_SHARE_REQUEST_MESSAGE_TYPE,
    MOBILE_SHARE_RESULT_EVENT_TYPE,
    type MobileShareBridgeResult,
} from '@/features/mobile-share/ui/mobile-share-bridge'

interface ReactNativeWebViewBridge {
    postMessage(message: string): void
}

type WindowWithMobileBridge = Window & {
    ReactNativeWebView?: ReactNativeWebViewBridge
}

const MOBILE_BRIDGE_WAIT_TIMEOUT_MS = 2000
const MOBILE_BRIDGE_WAIT_INTERVAL_MS = 50

export interface ShareFlowRequest {
    source: string
    title?: string
    text?: string
    url?: string
    requestId?: string
    windowObject?: Window
}

export type ShareFlowResult =
    | MobileShareBridgeResult
    | {
          requestId: string
          source: string
          status: 'unsupported'
      }

function getReactNativeWebViewBridge(
    windowObject: Window,
): ReactNativeWebViewBridge | undefined {
    const bridge = (windowObject as WindowWithMobileBridge).ReactNativeWebView
    return typeof bridge?.postMessage === 'function' ? bridge : undefined
}

function isMobileAppWebView(windowObject: Window): boolean {
    return isNativeHostCapabilityAvailable(windowObject, 'nativeShare')
}

async function postMobileShareRequest(
    windowObject: Window,
    message: string,
): Promise<void> {
    const startedAt = Date.now()

    while (Date.now() - startedAt < MOBILE_BRIDGE_WAIT_TIMEOUT_MS) {
        const bridge = getReactNativeWebViewBridge(windowObject)
        if (bridge) {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
            bridge.postMessage(message)
            return
        }

        await new Promise((resolve) =>
            windowObject.setTimeout(resolve, MOBILE_BRIDGE_WAIT_INTERVAL_MS),
        )
    }

    throw new Error('Mobile app bridge unavailable')
}

async function requestNativeMobileShare(
    params: Required<Pick<ShareFlowRequest, 'source'>> &
        Pick<ShareFlowRequest, 'title' | 'text' | 'url' | 'requestId'> & {
            windowObject: Window
        },
): Promise<MobileShareBridgeResult> {
    const requestId = params.requestId ?? generateUUID()

    return new Promise<MobileShareBridgeResult>((resolve) => {
        const handleResult = (event: Event) => {
            const detail = (event as CustomEvent<MobileShareBridgeResult>)
                .detail
            if (!detail || detail.requestId !== requestId) {
                return
            }

            params.windowObject.removeEventListener(
                MOBILE_SHARE_RESULT_EVENT_TYPE,
                handleResult as EventListener,
            )
            resolve(detail)
        }

        params.windowObject.addEventListener(
            MOBILE_SHARE_RESULT_EVENT_TYPE,
            handleResult as EventListener,
        )

        void postMobileShareRequest(
            params.windowObject,
            JSON.stringify({
                type: MOBILE_SHARE_REQUEST_MESSAGE_TYPE,
                requestId,
                source: params.source,
                title: params.title,
                text: params.text,
                url: params.url,
            }),
        ).catch((error) => {
            params.windowObject.removeEventListener(
                MOBILE_SHARE_RESULT_EVENT_TYPE,
                handleResult as EventListener,
            )
            resolve({
                requestId,
                source: params.source,
                status: 'error',
                error: error instanceof Error ? error.message : String(error),
            })
        })
    })
}

function getNavigatorForWindow(windowObject: Window): Navigator {
    return windowObject.navigator
}

async function requestBrowserShare(
    params: ShareFlowRequest & { requestId: string; windowObject: Window },
): Promise<MobileShareBridgeResult | null> {
    const navigatorObject = getNavigatorForWindow(
        params.windowObject,
    ) as Navigator & {
        share?: (data: ShareData) => Promise<void>
    }

    if (typeof navigatorObject.share !== 'function') {
        return null
    }

    try {
        await navigatorObject.share({
            title: params.title,
            text: params.text,
            url: params.url,
        })

        return {
            requestId: params.requestId,
            source: params.source,
            status: 'shared',
        }
    } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
            return {
                requestId: params.requestId,
                source: params.source,
                status: 'dismissed',
            }
        }

        throw error
    }
}

export async function requestShareFlow(
    params: ShareFlowRequest,
): Promise<ShareFlowResult> {
    const windowObject = params.windowObject ?? window
    const requestId = params.requestId ?? generateUUID()

    const browserResult = await requestBrowserShare({
        ...params,
        requestId,
        windowObject,
    })
    if (browserResult != null) {
        return browserResult
    }

    if (!isMobileAppWebView(windowObject)) {
        return {
            requestId,
            source: params.source,
            status: 'unsupported',
        }
    }

    return requestNativeMobileShare({
        ...params,
        requestId,
        source: params.source,
        windowObject,
    })
}
