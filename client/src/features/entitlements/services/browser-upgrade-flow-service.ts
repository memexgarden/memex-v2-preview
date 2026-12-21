import { generateUUID } from '@app/common/utils/generate-uuid'
import { getMemexUrl } from '@/utils/memex-url-utils'
import {
    MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
    MOBILE_UPGRADE_RESULT_EVENT_TYPE,
    type MobileUpgradeBridgeResult,
    type UpgradeFlowRequest,
    type UpgradeFlowResult,
    type UpgradeFlowServiceInterface,
} from '../types'

interface ReactNativeWebViewBridge {
    postMessage(message: string): void
}

type WindowWithMobileBridge = Window & {
    ReactNativeWebView?: ReactNativeWebViewBridge
}

const MOBILE_BRIDGE_WAIT_TIMEOUT_MS = 2000
const MOBILE_BRIDGE_WAIT_INTERVAL_MS = 50
const PRICING_HEADER_TITLE_QUERY_PARAM = 'pricingHeaderTitle'

function getReactNativeWebViewBridge(
    windowObject: Window,
): ReactNativeWebViewBridge | undefined {
    const bridge = (windowObject as WindowWithMobileBridge).ReactNativeWebView
    return typeof bridge?.postMessage === 'function' ? bridge : undefined
}

async function postMobileUpgradeRequest(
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

function buildPricingPageUrl(params?: { pricingHeaderTitle?: string }): string {
    const url = new URL(getMemexUrl('/dashboard?pricing=1'))
    const pricingHeaderTitle = params?.pricingHeaderTitle?.trim()

    if (pricingHeaderTitle) {
        url.searchParams.set(
            PRICING_HEADER_TITLE_QUERY_PARAM,
            pricingHeaderTitle,
        )
    }

    return url.toString()
}

export class BrowserUpgradeFlowService implements UpgradeFlowServiceInterface {
    constructor(
        private readonly isMobileAppWebView: (windowObject: Window) => boolean,
    ) {}

    hasNativePurchases(): boolean {
        return this.isMobileAppWebView(window)
    }

    async requestUpgradeFlow(
        params: UpgradeFlowRequest,
    ): Promise<UpgradeFlowResult> {
        const windowObject = params.windowObject ?? window
        const requestId = params.requestId ?? generateUUID()

        if (!this.isMobileAppWebView(windowObject)) {
            windowObject.open(
                buildPricingPageUrl({
                    pricingHeaderTitle: params.pricingHeaderTitle,
                }),
                '_blank',
                'noopener,noreferrer',
            )

            return {
                requestId,
                source: params.source,
                status: 'opened-pricing',
            }
        }

        return new Promise<MobileUpgradeBridgeResult>((resolve) => {
            const handleResult = (event: Event) => {
                const detail = (event as CustomEvent<MobileUpgradeBridgeResult>)
                    .detail
                if (!detail || detail.requestId !== requestId) {
                    return
                }

                windowObject.removeEventListener(
                    MOBILE_UPGRADE_RESULT_EVENT_TYPE,
                    handleResult as EventListener,
                )
                resolve(detail)
            }

            windowObject.addEventListener(
                MOBILE_UPGRADE_RESULT_EVENT_TYPE,
                handleResult as EventListener,
            )

            void postMobileUpgradeRequest(
                windowObject,
                JSON.stringify({
                    type: MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE,
                    requestId,
                    source: params.source,
                    userId: params.userId,
                }),
            ).catch((error) => {
                windowObject.removeEventListener(
                    MOBILE_UPGRADE_RESULT_EVENT_TYPE,
                    handleResult as EventListener,
                )
                resolve({
                    requestId,
                    source: params.source,
                    status: 'error',
                    error:
                        error instanceof Error ? error.message : String(error),
                })
            })
        })
    }
}
