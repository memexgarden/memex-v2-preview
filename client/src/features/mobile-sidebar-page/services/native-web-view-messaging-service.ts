import type { MobileSidebarMessagingServiceInterface } from '../types'

type WindowWithNativeBridge = Window & {
    ReactNativeWebView?: { postMessage(message: string): void }
}

export class NativeWebViewMessagingService implements MobileSidebarMessagingServiceInterface {
    constructor(private readonly viewWindow: WindowWithNativeBridge) {}

    postMessage(message: { type: string }): void {
        this.viewWindow.ReactNativeWebView?.postMessage(JSON.stringify(message))
    }
}
