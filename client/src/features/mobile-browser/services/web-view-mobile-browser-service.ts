import {
    MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
    type MobileBrowserOpenUrlMessage,
    type MobileBrowserServiceInterface,
} from '../types'

type MobileBrowserWindow = Window & {
    ReactNativeWebView?: {
        postMessage?: (message: string) => void
    }
}

export class WebViewMobileBrowserService implements MobileBrowserServiceInterface {
    constructor(private readonly getWindow: () => MobileBrowserWindow) {}

    openUrl(params: Omit<MobileBrowserOpenUrlMessage, 'type'>): void {
        const window = this.getWindow()
        const bridge = window.ReactNativeWebView
        if (typeof bridge?.postMessage !== 'function') {
            window.open(params.url, '_self')
            return
        }
        const payload = JSON.stringify({
            type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
            ...params,
        })
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- React Native WebView bridge postMessage takes one string argument with no targetOrigin
        bridge.postMessage(payload)
    }
}
