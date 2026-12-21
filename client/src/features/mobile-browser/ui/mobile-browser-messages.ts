import {
    MOBILE_WEBVIEW_READY_MESSAGE_TYPE,
    type MobileWebViewReadyMessage,
    type MobileWebViewReadySurface,
} from '@app/common/features/mobile-browser/mobile-browser-messages'

export * from '@app/common/features/mobile-browser/mobile-browser-messages'

export function postMobileWebViewReady(
    surface: MobileWebViewReadySurface,
): void {
    if (typeof window === 'undefined') {
        return
    }
    const bridge = (
        window as Window & {
            ReactNativeWebView?: {
                postMessage?: (message: string) => void
            }
        }
    ).ReactNativeWebView
    if (typeof bridge?.postMessage !== 'function') {
        return
    }
    const message: MobileWebViewReadyMessage = {
        type: MOBILE_WEBVIEW_READY_MESSAGE_TYPE,
        surface,
    }
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
    bridge.postMessage(JSON.stringify(message))
}
