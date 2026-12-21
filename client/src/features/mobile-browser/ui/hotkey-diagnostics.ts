import {
    MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE,
    type MobileHotkeyDiagnosticMessage,
} from '@/features/mobile-browser/ui/mobile-browser-messages'

type NativeWebViewBridge = {
    postMessage(message: string): void
}

type NativeWebViewGlobal = typeof globalThis & {
    ReactNativeWebView?: NativeWebViewBridge
}

let diagnosticSequence = 0

export function createMobileHotkeyDiagnosticRuntimeId(prefix: string): string {
    diagnosticSequence += 1
    return `${prefix}:${diagnosticSequence}:${Math.random().toString(36).slice(2, 8)}`
}

export function postMobileHotkeyDiagnostic(
    message: Omit<MobileHotkeyDiagnosticMessage, 'type'>,
): void {
    if (import.meta.env.MODE !== 'development') {
        return
    }

    const bridge = (globalThis as NativeWebViewGlobal).ReactNativeWebView
    if (typeof bridge?.postMessage !== 'function') {
        return
    }

    try {
        const payload = JSON.stringify({
            type: MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE,
            ...message,
        })
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
        bridge.postMessage(payload)
    } catch {
        // Diagnostics must not affect annotation behavior.
    }
}
