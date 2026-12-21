import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { RpcContext } from '@/features/web-extension-rpc/rpc-context'
import { isAbortSignal } from '../index'
import type { RpcEvent, RpcTransport } from '../types'

export class DirectRpcTransport implements RpcTransport {
    registry: RpcTransport['registry'] = new Map()
    events: Map<string | symbol, EventEmitter<unknown>> = new Map()

    constructor(private options?: { defaultContext?: Partial<RpcContext> }) {}

    register: RpcTransport['register'] = (moduleName, implementation) => {
        this.registry.set(moduleName, implementation)
        this.events.set(moduleName, new EventEmitter())
    }

    unregister(moduleName: string): void {
        this.registry.delete(moduleName)
        this.events.delete(moduleName)
    }

    destroy(): void {
        this.registry.clear()
        this.events.clear()
    }

    call: RpcTransport['call'] = (moduleName, methodName, args, options) => {
        const module = this.registry.get(moduleName)
        if (!module) {
            throw new Error(`Module not found: ${moduleName}`)
        }
        const method = module[methodName]
        if (typeof method !== 'function') {
            throw new Error(`Method not found: ${moduleName}.${methodName}`)
        }

        const candidateSignal = options?.signal
        const callerSignal = isAbortSignal(candidateSignal)
            ? candidateSignal
            : undefined
        const defaultSignal = this.options?.defaultContext?.signal
        const signal =
            callerSignal && defaultSignal
                ? combineSignals(defaultSignal, callerSignal)
                : (callerSignal ??
                  defaultSignal ??
                  new AbortController().signal)

        const rpcContext: RpcContext = {
            ...this.options?.defaultContext,
            ...options,
            signal,
        }

        // Create a context-bound version of the module so that 'this.rpcContext' can be used
        const contextualizedMethod = Object.create(module)
        contextualizedMethod.rpcContext = rpcContext
        return method.apply(contextualizedMethod, args)
    }

    emit: RpcTransport['emit'] = async (moduleName, event, args) => {
        const eventEmitter = this.events.get(moduleName)
        if (!eventEmitter) {
            throw new Error(`Event emitter not found: ${moduleName}`)
        }
        const message: RpcEvent = {
            type: 'RPC_EVENT',
            moduleName,
            event,
            args,
        }
        await eventEmitter.emit(message)
    }

    on: RpcTransport['on'] = (moduleName, event, handler) => {
        const eventEmitter = this.events.get(moduleName)
        if (!eventEmitter) {
            throw new Error(`Event emitter not found: ${moduleName}`)
        }
        return eventEmitter.listen((message) => {
            const rpcEvent = message as RpcEvent
            if (
                rpcEvent.type === 'RPC_EVENT' &&
                rpcEvent.moduleName === moduleName &&
                rpcEvent.event === event
            ) {
                void Promise.resolve(handler(...rpcEvent.args)).catch((error) =>
                    globalThis.reportError(error),
                )
            }
        })
    }
}
