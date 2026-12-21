type MobileWebViewWindow = Window & {
    ReactNativeWebView?: { postMessage(message: string): void }
}

export function isMobileDashboardWebView(): boolean {
    return (
        typeof window !== 'undefined' &&
        Boolean((window as MobileWebViewWindow).ReactNativeWebView)
    )
}
