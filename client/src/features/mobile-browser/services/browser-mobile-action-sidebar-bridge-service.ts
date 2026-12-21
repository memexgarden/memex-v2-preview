import {
    MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    type MobileActionSidebarBridgeServiceInterface,
    type MobileBrowserActionSidebarVisibilityMessage,
} from '../types'

type MobileWebViewWindow = Window & {
    ReactNativeWebView?: { postMessage(message: string): void }
}

export class BrowserMobileActionSidebarBridgeService implements MobileActionSidebarBridgeServiceInterface {
    constructor(private readonly window: MobileWebViewWindow | undefined) {}

    postVisibility(
        isVisible: boolean,
        reason?: MobileBrowserActionSidebarVisibilityMessage['reason'],
    ): void {
        const bridge = this.window?.ReactNativeWebView
        if (typeof bridge?.postMessage !== 'function') return

        const message: MobileBrowserActionSidebarVisibilityMessage = {
            type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
            isVisible,
            reason,
        }
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
        bridge.postMessage(JSON.stringify(message))
    }
}
