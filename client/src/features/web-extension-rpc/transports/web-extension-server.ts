import type { RpcRequest, RpcResponse, RpcTransport } from '../types'
import type { RpcContext } from '@/features/web-extension-rpc/rpc-context'
import { serializeRpcError } from '../error-serialization'
import { isAbortError } from '../index'

export type WebExtensionRpcTraceFn = (
    phase: string,
    data: {
        id: string
        moduleName: string
        methodName: string
        attempt?: number
        tabId?: number
        timeoutMs?: number
        detail?: unknown
    },
) => void

export function createWebExtensionRpcServerListener(params: {
    portNamePrefix: string
    registry: RpcTransport['registry']
    trace: WebExtensionRpcTraceFn
    onError?: (
        error: unknown,
        context: {
            moduleName: string
            methodName?: string
            event?: string
        },
    ) => void
}): (port: chrome.runtime.Port) => void {
    const { portNamePrefix, registry, trace, onError } = params

    return (port) => {
        if (!port.name.startsWith(portNamePrefix)) {
            return
        }

        trace('server:port-connected', {
            id: port.name.replace(portNamePrefix, ''),
            moduleName: 'unknown',
            methodName: 'unknown',
            detail: {
                portName: port.name,
                senderTabId: port.sender?.tab?.id,
            },
        })

        port.onMessage.addListener(
            async ({ moduleName, methodName, args, id }: RpcRequest) => {
                trace('server:request-received', {
                    id,
                    moduleName,
                    methodName,
                    detail: { argsLength: args?.length ?? 0 },
                })

                const module = registry.get(moduleName)
                if (!module) {
                    // runtime.connect broadcasts the connection to extension
                    // contexts. Only the context that owns this module should
                    // answer; otherwise a UI page can race the background
                    // worker with a false "Module not found" response.
                    trace('server:request-ignored', {
                        id,
                        moduleName,
                        methodName,
                        detail: { reason: 'module-not-registered-here' },
                    })
                    return
                }

                const controller = new AbortController()

                const disconnectListener = () => {
                    trace('server:request-aborted-by-disconnect', {
                        id,
                        moduleName,
                        methodName,
                    })
                    controller.abort()
                }
                port.onDisconnect.addListener(disconnectListener)

                try {
                    const method = module[methodName]
                    if (typeof method !== 'function') {
                        // Different extension contexts may expose different
                        // methods under the same module name. A UI context
                        // must not beat the background worker to the reply
                        // with a false "Method not found" response.
                        trace('server:request-ignored', {
                            id,
                            moduleName,
                            methodName,
                            detail: {
                                reason: 'method-not-registered-here',
                            },
                        })
                        return
                    }

                    const rpcContext: RpcContext = {
                        callingTabId: port.sender?.tab?.id,
                        signal: controller.signal,
                    }

                    // Create a context-bound version of the module so that 'this.rpcContext' can be used
                    // NOTE: This only works for regular methods, not arrow functions
                    const contextualizedMethod = Object.create(module)
                    contextualizedMethod.rpcContext = rpcContext

                    const result = await method.apply(
                        contextualizedMethod,
                        args,
                    )

                    if (
                        result &&
                        typeof result === 'object' &&
                        Symbol.asyncIterator in result
                    ) {
                        for await (const value of result as AsyncIterable<unknown>) {
                            if (controller.signal.aborted) {
                                return
                            }
                            const response: RpcResponse = {
                                type: 'RPC_RESPONSE',
                                id,
                                result: value,
                                stream: true,
                                done: false,
                            }
                            port.postMessage(response)
                            trace('server:response-sent', {
                                id,
                                moduleName,
                                methodName,
                                detail: { stream: true, done: false },
                            })
                        }
                        if (controller.signal.aborted) {
                            return
                        }
                        const doneResponse: RpcResponse = {
                            type: 'RPC_RESPONSE',
                            id,
                            stream: true,
                            done: true,
                        }
                        port.postMessage(doneResponse)
                        trace('server:response-sent', {
                            id,
                            moduleName,
                            methodName,
                            detail: { stream: true, done: true },
                        })
                    } else {
                        if (controller.signal.aborted) {
                            return
                        }
                        const response: RpcResponse = {
                            type: 'RPC_RESPONSE',
                            id,
                            result,
                        }
                        port.postMessage(response)
                        trace('server:response-sent', {
                            id,
                            moduleName,
                            methodName,
                            detail: { stream: false },
                        })
                    }
                } catch (error) {
                    if (
                        controller.signal.aborted &&
                        isAbortError(error, controller.signal)
                    ) {
                        return
                    }
                    trace('server:handler-error', {
                        id,
                        moduleName,
                        methodName,
                        detail:
                            error instanceof Error
                                ? error.message
                                : String(error),
                    })
                    onError?.(error, {
                        moduleName,
                        methodName,
                    })
                    if (controller.signal.aborted) {
                        return
                    }
                    const response: RpcResponse = {
                        type: 'RPC_RESPONSE',
                        id,
                        ...serializeRpcError(error),
                    }
                    try {
                        port.postMessage(response)
                        trace('server:error-response-sent', {
                            id,
                            moduleName,
                            methodName,
                        })
                    } catch (e) {
                        trace('server:error-response-failed', {
                            id,
                            moduleName,
                            methodName,
                            detail: e instanceof Error ? e.message : String(e),
                        })
                        // Port likely disconnected/closed, ignore
                        // TODO: Maybe there's a better way to handle this
                    }
                } finally {
                    trace('server:request-finished', {
                        id,
                        moduleName,
                        methodName,
                    })
                    port.onDisconnect.removeListener(disconnectListener)
                    // Note: Don't disconnect the port here! It causes a race condition where
                    // the port closes before the response message is delivered.
                    // The content script will clean up the port after receiving the response.
                }
            },
        )
    }
}
