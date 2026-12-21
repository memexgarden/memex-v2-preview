type ReactNativeWebViewBridge = {
    postMessage(message: string): void
}

type RuntimeGlobal = typeof globalThis & {
    ReactNativeWebView?: ReactNativeWebViewBridge
    __memexMobileSaveUrl?: string
    __memexMobileSaveUrlRequestIds?: Record<string, true>
}

const nativeBridgeMessageEvent = 'memex-mobile-native-bridge-message'
const saveRequestType = 'MEMEX_MOBILE_SAVE_URL_REQUEST'
const saveResultType = 'MEMEX_MOBILE_SAVE_URL_RESULT'

function getRuntimeGlobal(): RuntimeGlobal {
    return globalThis as RuntimeGlobal
}

function postToNative(message: unknown): boolean {
    const bridge = getRuntimeGlobal().ReactNativeWebView
    if (typeof bridge?.postMessage !== 'function') {
        return false
    }

    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
    bridge.postMessage(JSON.stringify(message))
    return true
}

function createRequestId(): string {
    const cryptoObject = getRuntimeGlobal().crypto
    if (typeof cryptoObject?.randomUUID === 'function') {
        return cryptoObject.randomUUID()
    }

    return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function getUrlToSave(): string | null {
    const url = getRuntimeGlobal().__memexMobileSaveUrl ?? location.href
    try {
        const parsed = new URL(url)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return parsed.toString()
        }
    } catch {
        return null
    }

    return null
}

function requestSave(): void {
    const url = getUrlToSave()
    if (!url) {
        return
    }

    const runtimeGlobal = getRuntimeGlobal()
    runtimeGlobal.__memexMobileSaveUrlRequestIds ??= {}
    if (runtimeGlobal.__memexMobileSaveUrlRequestIds[url]) {
        return
    }
    runtimeGlobal.__memexMobileSaveUrlRequestIds[url] = true

    const requestId = createRequestId()
    const handleResult = (event: Event): void => {
        const detail = (event as CustomEvent<unknown>).detail as
            | { type?: unknown; requestId?: unknown }
            | undefined
        if (detail?.type !== saveResultType || detail.requestId !== requestId) {
            return
        }

        window.removeEventListener(nativeBridgeMessageEvent, handleResult)
    }

    window.addEventListener(nativeBridgeMessageEvent, handleResult)

    let sent = false
    try {
        sent = postToNative({
            type: saveRequestType,
            requestId,
            url,
        })
    } finally {
        if (!sent) {
            window.removeEventListener(nativeBridgeMessageEvent, handleResult)
            delete runtimeGlobal.__memexMobileSaveUrlRequestIds[url]
        }
    }
}

requestSave()
