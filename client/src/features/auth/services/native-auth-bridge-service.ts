import type { NativeAuthBridgeServiceInterface } from './types'

type WindowWithNativeBridge = Window & {
    ReactNativeWebView?: { postMessage(message: string): void }
}

const MOBILE_BRIDGE_WAIT_TIMEOUT_MS = 2000
const MOBILE_BRIDGE_WAIT_INTERVAL_MS = 50

export class NativeAuthBridgeService implements NativeAuthBridgeServiceInterface {
    constructor(
        private readonly deps: {
            getWindow: () => Window | undefined
            setTimeout: (callback: () => void, timeout: number) => void
        },
    ) {}

    async postMessage(message: string): Promise<void> {
        const startedAt = Date.now()
        while (Date.now() - startedAt < MOBILE_BRIDGE_WAIT_TIMEOUT_MS) {
            const browserWindow = this.deps.getWindow() as
                | WindowWithNativeBridge
                | undefined
            const bridge = browserWindow?.ReactNativeWebView
            if (typeof bridge?.postMessage === 'function') {
                // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only a message string, no targetOrigin
                bridge.postMessage(message)
                return
            }
            await new Promise<void>((resolve) => {
                this.deps.setTimeout(resolve, MOBILE_BRIDGE_WAIT_INTERVAL_MS)
            })
        }
        throw new Error('Mobile app bridge unavailable')
    }
}
