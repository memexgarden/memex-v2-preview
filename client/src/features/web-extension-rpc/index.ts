import type {
    RpcCallOptions,
    RpcTransport,
    RegisteredModule,
    RemoteCall,
} from './types'
export type { RpcCallOptions, RpcTransport, RegisteredModule, RemoteCall }
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'

export type RemoteClient<T> = T & {
    (options: RpcCallOptions): T
    (tabId: number): T
}

export function isAbortSignal(value: unknown): value is AbortSignal {
    if (typeof value !== 'object' || value === null) {
        return false
    }
    if (typeof AbortSignal !== 'undefined' && value instanceof AbortSignal) {
        return true
    }
    return (
        Object.prototype.toString.call(value) === '[object AbortSignal]' &&
        typeof (value as { aborted?: unknown }).aborted === 'boolean' &&
        typeof (value as { addEventListener?: unknown }).addEventListener ===
            'function' &&
        typeof (value as { removeEventListener?: unknown })
            .removeEventListener === 'function'
    )
}

export function getRpcAbortError(signal?: AbortSignal): Error {
    const reason = signal?.reason
    if (
        reason instanceof Error ||
        (typeof DOMException !== 'undefined' && reason instanceof DOMException)
    ) {
        return reason
    }
    const message =
        typeof reason === 'string' && reason.length > 0
            ? reason
            : 'The operation was aborted.'
    if (typeof DOMException !== 'undefined') {
        return new DOMException(message, 'AbortError')
    }
    const error = new Error(message)
    error.name = 'AbortError'
    return error
}

export function isAbortError(error: unknown, signal?: AbortSignal): boolean {
    if (
        signal?.aborted &&
        signal.reason !== undefined &&
        error === signal.reason
    ) {
        return true
    }
    return (
        error != null &&
        typeof error === 'object' &&
        (error as { name?: unknown }).name === 'AbortError'
    )
}

function isTrailingSignalRpcOptions(
    args: unknown[],
    lastArg: unknown,
): lastArg is RpcCallOptions {
    if (
        args.length < 2 ||
        !lastArg ||
        typeof lastArg !== 'object' ||
        Array.isArray(lastArg)
    ) {
        return false
    }
    const proto = Object.getPrototypeOf(lastArg)
    if (proto !== Object.prototype && proto !== null) {
        return false
    }
    const keys = Object.keys(lastArg)
    return (
        keys.length > 0 &&
        keys.every(
            (key) =>
                key === 'signal' ||
                key === 'timeoutMs' ||
                key === 'tabId' ||
                key === 'extraRetries',
        ) &&
        isAbortSignal((lastArg as { signal?: unknown }).signal)
    )
}

export interface RpcClientObserver {
    onError?: (params: {
        error: unknown
        moduleName: string
        methodName: string
    }) => void
}

export function createRpcClientForModule<
    TModules,
    TName extends keyof TModules = keyof TModules,
>(
    transport: RpcTransport,
    moduleName: TName,
    defaultOptions?: RpcCallOptions,
    observer?: RpcClientObserver,
): RemoteClient<TModules[TName]> {
    // oxlint-disable-next-line typescript/no-explicit-any
    const createProxy = (options?: RpcCallOptions): any => {
        const proxy = (...args: unknown[]) => {
            if (typeof args[0] === 'number') {
                return createProxy({ ...options, tabId: args[0] })
            }
            if (typeof args[0] === 'object' && args[0] !== null) {
                return createProxy({ ...options, ...(args[0] as object) })
            }
            return proxy
        }

        const cache: Record<string | symbol, unknown> = {}

        return new Proxy(proxy, {
            get: (target, prop) => {
                if (typeof prop !== 'string') {
                    return undefined
                }

                if (cache[prop]) {
                    return cache[prop]
                }

                if (prop === 'events') {
                    cache[prop] = {
                        listen: (listener: (data: unknown) => void) => {
                            return transport.on(
                                moduleName as string,
                                'event',
                                listener,
                            )
                        },
                        emitDetached: (data: unknown) => {
                            void transport
                                .emit(moduleName as string, 'event', [data])
                                .catch(() => undefined)
                        },
                        emit: (data: unknown) => {
                            return transport.emit(
                                moduleName as string,
                                'event',
                                [data],
                            )
                        },
                    }
                    return cache[prop]
                }

                cache[prop] = (...args: unknown[]) => {
                    const lastArg = args[args.length - 1]
                    let callOptions = options
                    let callArgs = args

                    // Legacy support for passing options as the last argument
                    if (
                        lastArg &&
                        typeof lastArg === 'object' &&
                        ('timeoutMs' in lastArg ||
                            'tabId' in lastArg ||
                            isTrailingSignalRpcOptions(args, lastArg))
                    ) {
                        callOptions = { ...callOptions, ...(lastArg as object) }
                        callArgs = args.slice(0, -1)
                    }

                    const candidateSignal = callOptions?.signal
                    const signal = isAbortSignal(candidateSignal)
                        ? candidateSignal
                        : undefined
                    const remoteCall = transport.call(
                        moduleName as string,
                        prop,
                        callArgs,
                        callOptions,
                    )

                    if (typeof remoteCall?.catch === 'function') {
                        void remoteCall.catch((error) => {
                            if (
                                signal?.aborted &&
                                isAbortError(error, signal)
                            ) {
                                return
                            }
                            observer?.onError?.({
                                error,
                                moduleName: moduleName as string,
                                methodName: prop,
                            })
                        })
                    }

                    return remoteCall
                }

                return cache[prop]
            },
        })
    }

    return createProxy(defaultOptions)
}

export function createRpcClient<TModules>(
    transport: RpcTransport,
    defaultOptions?: RpcCallOptions,
    observer?: RpcClientObserver,
): RemoteClient<TModules> {
    // oxlint-disable-next-line typescript/no-explicit-any
    const createProxy = (options?: RpcCallOptions): any => {
        const proxy = (...args: unknown[]) => {
            if (typeof args[0] === 'number') {
                return createProxy({ ...options, tabId: args[0] })
            }
            if (typeof args[0] === 'object' && args[0] !== null) {
                return createProxy({ ...options, ...(args[0] as object) })
            }
            return proxy
        }

        const modules: Record<string | symbol, unknown> = {}

        return new Proxy(proxy, {
            get: (target, moduleName: string | symbol) => {
                if (typeof moduleName !== 'string') {
                    return undefined
                }

                if (!modules[moduleName]) {
                    modules[moduleName] = createRpcClientForModule<TModules>(
                        transport,
                        moduleName as keyof TModules,
                        options,
                        observer,
                    )
                }
                return modules[moduleName]
            },
        })
    }

    return createProxy(defaultOptions)
}

type LogicWithRPCType = LogicWithRPC<any, any, any, any> // oxlint-disable-line typescript/no-explicit-any

type RpcServerLogic = Pick<LogicWithRPCType, 'remoteInterface' | 'events'>

type RpcServerImplementations = Record<string, RpcServerLogic> | RpcServerLogic

const forwardingEmitters = new WeakMap<EventEmitter<unknown>, boolean>()

export function createRpcServer<T extends RpcServerImplementations>(
    transport: RpcTransport,
    implementations: T,
): () => void {
    const registeredModules: string[] = []
    const eventUnsubscribers: (() => void)[] = []

    const modulesToRegister: Record<
        string,
        { remoteFn: RegisteredModule; logic: RpcServerLogic }
    > = {}

    const isSingleLogic = implementations instanceof LogicWithRPC

    if (isSingleLogic) {
        const logic = implementations
        for (const [name, remoteFn] of Object.entries(logic.remoteInterface)) {
            if (name === 'events') {
                continue
            }
            modulesToRegister[name] = {
                remoteFn: remoteFn as RegisteredModule,
                logic,
            }
        }
    } else {
        for (const [name, logic] of Object.entries(implementations)) {
            modulesToRegister[name] = {
                remoteFn: logic.remoteInterface as RegisteredModule,
                logic,
            }
        }
    }

    for (const [moduleName, { remoteFn, logic }] of Object.entries(
        modulesToRegister,
    )) {
        const eventsForwardedToTransport = new Set<unknown>()
        Object.setPrototypeOf(remoteFn, logic)
        const registeredModule: RegisteredModule = new Proxy(remoteFn, {
            // Transports dispatch with `module[methodName]` on this proxy, so a
            // direct lookup only sees declared remote methods. The per-call
            // receiver they build with Object.create(module) inherits through
            // the proxy and keeps the logic instance available as `this`.
            get: (target, property, receiver) => {
                if (
                    receiver === registeredModule &&
                    !Object.prototype.hasOwnProperty.call(target, property)
                ) {
                    return undefined
                }
                return Reflect.get(target, property, receiver)
            },
            set: (_target, property, value, receiver) => {
                if (property === 'rpcContext') {
                    return Reflect.defineProperty(receiver, property, {
                        value,
                        writable: true,
                        configurable: true,
                    })
                }
                return Reflect.set(logic, property, value, logic)
            },
        })
        transport.register(moduleName, registeredModule)
        registeredModules.push(moduleName)

        const events = logic.events
        if (events && typeof events.listen === 'function') {
            const unsubscribe = events.listen(async (data: unknown) => {
                if (forwardingEmitters.get(events)) {
                    return
                }
                eventsForwardedToTransport.add(data)
                try {
                    await transport.emit(moduleName, 'event', [data])
                } finally {
                    eventsForwardedToTransport.delete(data)
                }
            })
            eventUnsubscribers.push(unsubscribe)
        }

        if (events && typeof events.emit === 'function') {
            const unsubscribe = transport.on(
                moduleName,
                'event',
                (data: unknown) => {
                    // DirectRpcTransport uses one in-memory channel for both
                    // directions, so it delivers server-originated events back
                    // to this server listener. Ignore that local echo while
                    // still allowing the client listeners to receive it.
                    if (eventsForwardedToTransport.has(data)) {
                        return
                    }
                    forwardingEmitters.set(events, true)
                    try {
                        events.emitDetached(data)
                    } finally {
                        forwardingEmitters.set(events, false)
                    }
                },
            )
            eventUnsubscribers.push(unsubscribe)
        }
    }

    return () => {
        for (const moduleName of registeredModules) {
            transport.unregister(moduleName)
        }
        for (const unsubscribe of eventUnsubscribers) {
            unsubscribe()
        }
    }
}
