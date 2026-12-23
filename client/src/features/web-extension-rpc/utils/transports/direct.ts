import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { Effect, Exit } from "effect";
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

function isStream(value: unknown): value is AsyncIterable<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    Symbol.asyncIterator in value &&
    typeof value[Symbol.asyncIterator] === "function"
  );
}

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
    const release = () => {
      signal.removeEventListener("abort", release);
      this.activeReads.delete(lifetime);
    };
    if (sources.length) {
      this.activeReads.add(lifetime);
      signal.addEventListener("abort", release, { once: true });
    }
    const finish = () => {
      if (this.activeReads.delete(lifetime)) lifetime.abort();
    };
    const rpcContext: RpcContext = {
      ...this.options?.defaultContext,
      ...options,
      signal,
    };
    const openStream = (source: AsyncIterable<unknown>) => {
      this.activeReads.add(lifetime);
      return directStream({
        source,
        signal,
        finish,
        // On natural completion a sole caller still owns its downstream signal.
        complete: sources.length === 1 && options?.signal ? release : finish,
      });
    };

    // Direct methods can return an iterator synchronously. Awaiting the
    // dispatch would turn that iterator into a Promise.
    const response = Effect.runSync(
      Effect.try({
        try: () => {
          const receiver = Object.create(module);
          receiver.rpcContext = rpcContext;
          const result = method.apply(receiver, args);
          if (isStream(result)) {
            const stream = openStream(result);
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
    if (typeof response?.[Symbol.asyncIterator] === "function") return response;
    if (typeof response?.then !== "function") {
      finish();
      return response;
    }
    // Rule W: the handler knows when a read has committed to a write.
    // It must be able to finish and return that write's result.
    return Effect.runPromise(
      Effect.onExit(
        Effect.gen(function* () {
          const result = yield* Effect.tryPromise({
            try: () => response,
            catch: (error) => error,
          });
          return isStream(result) ? openStream(result) : result;
        }),
        (exit) =>
          Exit.isSuccess(exit) && isStream(exit.value)
            ? Effect.void
            : Effect.sync(finish),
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
