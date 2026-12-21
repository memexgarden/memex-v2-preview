import type { TwitterBotBackgroundTaskServiceInterface } from './types'

export class EdgeRuntimeBackgroundTaskService implements TwitterBotBackgroundTaskServiceInterface {
    waitUntil(promise: Promise<unknown>): void {
        const { EdgeRuntime } = globalThis as typeof globalThis & {
            EdgeRuntime?: {
                waitUntil?: (promise: Promise<unknown>) => void
            }
        }
        if (typeof EdgeRuntime?.waitUntil === 'function') {
            EdgeRuntime.waitUntil(promise)
        }
    }
}
