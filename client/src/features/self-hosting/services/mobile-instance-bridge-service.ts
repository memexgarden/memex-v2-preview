import type { MobileInstanceBridgeServiceInterface } from '../types'

type WindowWithMobileBridge = Window & {
    ReactNativeWebView?: { postMessage?: (message: string) => void }
}

export class MobileInstanceBridgeService implements MobileInstanceBridgeServiceInterface {
    constructor(private readonly window: WindowWithMobileBridge | undefined) {}

    postMessage(message: string): void {
        const bridge = this.window?.ReactNativeWebView
        if (typeof bridge?.postMessage !== 'function') {
            throw new Error('Mobile app bridge unavailable')
        }
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only a message string, no targetOrigin
        bridge.postMessage(message)
    }
}
