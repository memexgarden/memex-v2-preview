import type { EdgeRuntimeServiceInterface } from '../types'

export class EdgeRuntimeService implements EdgeRuntimeServiceInterface {
    getWaitUntil(): ReturnType<EdgeRuntimeServiceInterface['getWaitUntil']> {
        const globalWithEdgeRuntime = globalThis as typeof globalThis & {
            EdgeRuntime?: {
                waitUntil?: (promise: Promise<unknown>) => void
            }
        }

        if (
            typeof globalWithEdgeRuntime.EdgeRuntime?.waitUntil === 'function'
        ) {
            return globalWithEdgeRuntime.EdgeRuntime.waitUntil.bind(
                globalWithEdgeRuntime.EdgeRuntime,
            )
        }

        return null
    }
}
