import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { ErrorHandlingServiceInterface } from '@/features/error-handling/services/types'
import type { RpcContext } from '@/features/web-extension-rpc/rpc-context'

type Module<Event, Remote extends { events: EventEmitter<Event> }> = {
    events: EventEmitter<Event>
    remoteInterface: Remote
    initialize(): Promise<void>
    cleanup(): Promise<void>
}

type MethodKinds<Remote> = {
    [Key in Exclude<keyof Remote, 'events'>]-?: Remote[Key] extends (
        ...args: never[]
    ) => AsyncIterable<unknown>
        ? 'stream'
        : 'call'
}

// RPC registers its listeners before the implementation exists. Notify those
// listeners synchronously on inbound dispatch so the transport's echo guard
// also works for the first event, while the chunk is still loading.
class LazyModuleEvents<Event> extends EventEmitter<Event> {
    constructor(
        private readonly getEvents: () => Promise<EventEmitter<Event>>,
    ) {
        super()
    }

    private forwarding?: { event: Event }

    connect(source: EventEmitter<Event>) {
        return source.listen((event) => {
            if (!this.forwarding || !Object.is(this.forwarding.event, event)) {
                return super.emit(event)
            }
        })
    }

    override async emit(event: Event): Promise<void> {
        await Promise.all([super.emit(event), this.emitToModule(event)])
    }

    private async emitToModule(event: Event): Promise<void> {
        const source = await this.getEvents()
        this.forwarding = { event }
        let sent: Promise<void>
        try {
            sent = source.emit(event)
        } finally {
            this.forwarding = undefined
        }
        await sent
    }
}

/** Register the RPC surface synchronously, including stream return types. */
export function lazyBackgroundModule<
    Implementation extends Module<any, any>, // oxlint-disable-line typescript/no-explicit-any
>(
    errorHandling: Pick<ErrorHandlingServiceInterface, 'captureError'>,
    factory: () => Promise<Implementation>,
    methods: MethodKinds<Implementation['remoteInterface']>,
    { initializeOnBoot = false } = {},
) {
    type Remote = Implementation['remoteInterface']
    type Event = Parameters<Implementation['events']['emit']>[0]
    let instance: Promise<Implementation> | undefined
    let initialized: Promise<Implementation> | undefined
    let disconnect: (() => void) | undefined

    const events = new LazyModuleEvents<Event>(
        async () => (await load()).events,
    )

    function construct(): Promise<Implementation> {
        instance ??= factory().catch((error) => {
            instance = undefined
            errorHandling.captureError(error, {
                context: 'background-module:load',
                errorClass: 'red',
            })
            throw error
        })
        return instance
    }

    function load(): Promise<Implementation> {
        if (initialized) return initialized
        const run = construct().then(async (module) => {
            disconnect = events.connect(module.events)
            try {
                await module.initialize()
            } catch (error) {
                errorHandling.captureError(error, {
                    context: 'background-module:initialize',
                    errorClass: 'red',
                })
                throw error
            }
            return module
        })
        initialized = run
        void run.catch(() => {
            if (initialized === run) {
                disconnect?.()
                initialized = undefined
            }
        })
        return run
    }

    function invoke(
        module: Implementation,
        methodName: string,
        context: RpcContext | undefined,
        args: unknown[],
    ) {
        // As in createRpcServer, per-call context is isolated while writes
        // to module state go back to the one shared implementation.
        const receiver = new Proxy(module, {
            get(target, key, self) {
                return key === 'rpcContext'
                    ? context
                    : Reflect.get(target, key, self)
            },
            set: (target, key, value) => Reflect.set(target, key, value),
        })
        return Reflect.apply(module.remoteInterface[methodName], receiver, args)
    }

    const remoteInterface = Object.fromEntries([
        ['events', events],
        ...Object.entries(methods).map(([name, kind]) => {
            const call = function (
                this: { rpcContext?: RpcContext },
                ...args: unknown[]
            ) {
                const context = this?.rpcContext
                return load().then((module) =>
                    invoke(module, name, context, args),
                )
            }
            const stream = async function* (
                this: { rpcContext?: RpcContext },
                ...args: unknown[]
            ) {
                const result = await call.apply(this, args)
                return yield* result as AsyncIterableIterator<unknown>
            }
            return [name, kind === 'stream' ? stream : call]
        }),
    ]) as Remote

    const module = {
        ...remoteInterface,
        remoteInterface,
        events,
        async initialize() {
            if (initializeOnBoot || instance) await load()
        },
        async cleanup() {
            if (!instance) return
            initialized = undefined
            // Wait only for construction. Logic.cleanup can interrupt an
            // in-flight initialize and serialize a later restart itself.
            const implementation = await instance
            disconnect?.()
            disconnect = undefined
            await implementation.cleanup()
        },
    }
    return { module, construct, load }
}
