import {
    Logic,
    type LogicPluginLifecycle,
} from '@app/common/features/core/logic/logic'
import { combineSignals } from '@app/common/features/cancellation/combine-signals'
import type { RpcContext } from '@/features/web-extension-rpc/rpc-context'
import type { LogicWithRPCInterface, RemotelyCallableInterface } from './types'

/** Template-core RPC base: one deps argument, explicit input methods, no props channel. */
export abstract class LogicWithRPC<
    Deps,
    State extends object,
    EventType,
    RemoteInterface extends RemotelyCallableInterface<EventType>,
    Plugins extends Record<string, LogicPluginLifecycle> = Record<
        string,
        never
    >,
>
    extends Logic<Deps, State, EventType, Plugins>
    implements LogicWithRPCInterface<EventType, RemoteInterface>
{
    /** *NOTE:* Only available from methods called via RPC. Will be undefined in other contexts. */
    protected rpcContext: RpcContext | undefined

    protected get rpcSignal(): AbortSignal {
        return this.rpcContext?.signal
            ? combineSignals(this.signal, this.rpcContext.signal)
            : this.signal
    }

    protected async withRpcReadSignal<T>(
        read: (signal: AbortSignal) => Promise<T>,
    ): Promise<T> {
        const rpcContextSignal = this.rpcContext?.signal
        if (!rpcContextSignal) {
            return read(this.signal)
        }

        const lifetime = new AbortController()
        try {
            return await read(
                combineSignals(this.signal, rpcContextSignal, lifetime.signal),
            )
        } finally {
            lifetime.abort()
        }
    }

    abstract remoteInterface: RemoteInterface
}
