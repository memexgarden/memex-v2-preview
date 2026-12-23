import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { Effect } from "effect";
import { directStream } from "./direct-stream";
import {
  getRpcAbortError,
  isAbortSignal,
  rejectedRemoteCall,
  containsRpcSignal,
} from "../web-extension-rpc";
import type {
  RpcEvent,
  RpcTransport,
  RpcContext,
  RemoteCall,
} from "../../types";

export class DirectRpcTransport implements RpcTransport {
  private readonly activeReads = new Set<AbortController>();
  registry: RpcTransport["registry"] = new Map();
  events: Map<string | symbol, EventEmitter<unknown>> = new Map();

  constructor(private options?: { defaultContext?: Partial<RpcContext> }) {}

  register: RpcTransport["register"] = (moduleName, implementation) => {
    this.registry.set(moduleName, implementation);
    this.events.set(moduleName, new EventEmitter());
  };

  unregister(moduleName: string): void {
    this.registry.delete(moduleName);
    this.events.delete(moduleName);
  }

  destroy(): void {
    for (const read of this.activeReads) read.abort();
    this.activeReads.clear();
    this.registry.clear();
    this.events.clear();
  }

  call: RpcTransport["call"] = (moduleName, methodName, args, options) => {
    const defaultSignal = this.options?.defaultContext?.signal;
    const sources = [defaultSignal, options?.signal].filter(isAbortSignal);
    const aborted = sources.find((source) => source.aborted);
    if (aborted) return rejectedRemoteCall(getRpcAbortError(aborted));
    if (containsRpcSignal(args))
      return rejectedRemoteCall(
        new TypeError("Pass AbortSignal in RPC call options"),
      );
    const module = this.registry.get(moduleName);
    if (!module) {
      throw new Error(`Module not found: ${moduleName}`);
    }
    const method = module[methodName];
    if (typeof method !== "function") {
      throw new Error(`Method not found: ${moduleName}.${methodName}`);
    }

    const lifetime = new AbortController();
    const signal = sources.length
      ? combineSignals(...sources, lifetime.signal)
      : lifetime.signal;
    if (sources.length) {
      this.activeReads.add(lifetime);
      signal.addEventListener(
        "abort",
        () => this.activeReads.delete(lifetime),
        { once: true },
      );
    }
    const finish = () => {
      this.activeReads.delete(lifetime);
      lifetime.abort();
    };
    const rpcContext: RpcContext = {
      ...this.options?.defaultContext,
      ...options,
      signal,
    };

    // Direct methods can return an iterator synchronously. Awaiting the
    // dispatch would turn that iterator into a Promise.
    const response = Effect.runSync(
      Effect.try({
        try: () => {
          const receiver = Object.create(module);
          receiver.rpcContext = rpcContext;
          const result = method.apply(receiver, args);
          if (typeof result?.[Symbol.asyncIterator] === "function") {
            this.activeReads.add(lifetime);
            const stream = directStream({ source: result, signal, finish });
            return typeof result.then === "function"
              ? Object.assign(
                  result.then((value) => value),
                  stream,
                )
              : (stream as RemoteCall<unknown> &
                  AsyncIterableIterator<unknown>);
          }
          return result;
        },
        catch: (error) => {
          finish();
          return error;
        },
      }),
    );
    if (
      !sources.length ||
      typeof response?.[Symbol.asyncIterator] === "function"
    )
      return response;
    // Rule W: the handler knows when a read has committed to a write.
    // It must be able to finish and return that write's result.
    return Effect.runPromise(
      Effect.ensuring(
        Effect.tryPromise({
          try: () => Promise.resolve(response),
          catch: (error) => error,
        }),
        Effect.sync(finish),
      ),
    ) as RemoteCall<unknown>;
  };

  emit: RpcTransport["emit"] = async (moduleName, event, args) => {
    const eventEmitter = this.events.get(moduleName);
    if (!eventEmitter) {
      throw new Error(`Event emitter not found: ${moduleName}`);
    }
    const message: RpcEvent = {
      type: "RPC_EVENT",
      moduleName,
      event,
      args,
    };
    await eventEmitter.emit(message);
  };

  on: RpcTransport["on"] = (moduleName, event, handler) => {
    const eventEmitter = this.events.get(moduleName);
    if (!eventEmitter) {
      throw new Error(`Event emitter not found: ${moduleName}`);
    }
    return eventEmitter.listen((message) => {
      const rpcEvent = message as RpcEvent;
      if (
        rpcEvent.type === "RPC_EVENT" &&
        rpcEvent.moduleName === moduleName &&
        rpcEvent.event === event
      ) {
        void Promise.resolve(handler(...rpcEvent.args)).catch((error) =>
          globalThis.reportError(error),
        );
      }
    });
  };
}
