import {
    createMobileVibrationRequestMessage,
    type MobileVibrationPattern,
} from '@/features/mobile-browser/ui/mobile-browser-messages'

interface ReactNativeWebViewBridge {
    postMessage(message: string): void
}

type WindowWithReactNativeBridge = Window & {
    ReactNativeWebView?: ReactNativeWebViewBridge
}

export function requestMobileNativeVibration(
    pattern: MobileVibrationPattern,
    sourceWindow: Window | undefined = typeof window === 'undefined'
        ? undefined
        : window,
): void {
    if (!sourceWindow) {
        return
    }

    const bridge = (sourceWindow as WindowWithReactNativeBridge)
        .ReactNativeWebView

    if (typeof bridge?.postMessage !== 'function') {
        return
    }

    const payload = JSON.stringify(createMobileVibrationRequestMessage(pattern))
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
    bridge.postMessage(payload)
}
