import { Effect } from "effect";
import {
  Logic,
  type LogicPluginLifecycle,
} from "@app/common/features/core/logic/logic";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { RpcContext } from "@/features/web-extension-rpc/types";
import type { LogicWithRPCInterface, RemotelyCallableInterface } from "./types";

function bindRemoteInterface<T extends object>(logic: object, methods: T): T {
  return Object.fromEntries(
    Object.entries(methods).map(([key, value]) => {
      if (typeof value !== "function") {
        return [key, value];
      }
      return [
        key,
        function (
          this: { rpcContext?: RpcContext } | undefined,
          ...args: unknown[]
        ) {
          return Reflect.apply(value, this?.rpcContext ? this : logic, args);
        },
      ];
    }),
  ) as T;
}

/** Template-core RPC base: one deps argument, explicit input methods, no props channel. */
export abstract class LogicWithRPC<
  Deps,
  State extends object,
  EventType,
  RemoteInterface extends RemotelyCallableInterface<EventType>,
  Plugins extends Record<string, LogicPluginLifecycle> = Record<string, never>,
>
  extends Logic<Deps, State, EventType, Plugins>
  implements LogicWithRPCInterface<EventType, RemoteInterface>
{
  /** *NOTE:* Only available from methods called via RPC. Will be undefined in other contexts. */
  protected rpcContext: RpcContext | undefined;

  protected get rpcSignal(): AbortSignal {
    return this.rpcContext?.signal
      ? combineSignals(this.signal, this.rpcContext.signal)
      : this.signal;
  }

  protected withRpcReadSignal<T>(
    read: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    return this.withRpcReadEffect((signal) =>
      Effect.tryPromise({ try: () => read(signal), catch: (error) => error }),
    );
  }

  protected withRpcReadEffect<T>(
    read: (signal: AbortSignal) => Effect.Effect<T, unknown>,
  ): Promise<T> {
    const caller = this.rpcContext?.signal;
    const lifetime = caller && new AbortController();
    const signal =
      caller && lifetime
        ? combineSignals(this.signal, caller, lifetime.signal)
        : this.signal;
    return Effect.runPromise(
      Effect.suspend(() =>
        signal.aborted ? Effect.fail(signal.reason) : read(signal),
      ).pipe(Effect.ensuring(Effect.sync(() => lifetime?.abort()))),
    );
  }

  protected async *withRpcReadStream<T>(
    read: (signal: AbortSignal) => AsyncIterable<T>,
  ): AsyncIterableIterator<T> {
    const rpcContextSignal = this.rpcContext?.signal;
    if (!rpcContextSignal) {
      this.signal.throwIfAborted();
      yield* read(this.signal);
      return;
    }

    const lifetime = new AbortController();
    try {
      const signal = combineSignals(
        this.signal,
        rpcContextSignal,
        lifetime.signal,
      );
      signal.throwIfAborted();
      yield* read(signal);
    } finally {
      lifetime.abort();
    }
  }

  /**
   * Bind remote methods so direct calls keep this Logic instance while RPC
   * calls keep the per-call receiver (with `rpcContext`).
   */
  protected createRemoteInterface(methods: RemoteInterface): RemoteInterface {
    return bindRemoteInterface(this, methods);
  }

  abstract remoteInterface: RemoteInterface;
}
