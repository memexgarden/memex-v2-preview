import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { Cause, Effect, Exit } from "effect";
import { serializeRpcError } from "@/features/core/utils/rpc-error-serialization";
import type {
  RegisteredModule,
  RpcContext,
  RpcRequest,
  RpcResponse,
} from "@/features/web-extension-rpc/types";
import {
  containsRpcSignal,
  isAbortSignal,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";

export interface ActiveMobileRpcRequest {
  controller: AbortController;
  documentKey: string | null;
}

export function runMobileNativeRpcRequest(params: {
  request: RpcRequest;
  documentKey: string | null;
  module?: RegisteredModule;
  defaultContext?: Partial<RpcContext>;
  activeRequests: Map<string, ActiveMobileRpcRequest>;
  sendResponse: (response: RpcResponse) => void;
}): Promise<void> {
  const {
    request,
    documentKey,
    module,
    defaultContext,
    activeRequests,
    sendResponse,
  } = params;
  const method = module?.[request.methodName];
  if (!module || typeof method !== "function") {
    sendResponse({
      type: "RPC_RESPONSE",
      id: request.id,
      ...serializeRpcError(
        new Error(
          `Unknown RPC method: ${request.moduleName}.${request.methodName}`,
        ),
      ),
    });
    return Promise.resolve();
  }
  if (activeRequests.has(request.id)) return Promise.resolve();
  const controller = new AbortController();
  const defaultSignal = isAbortSignal(defaultContext?.signal)
    ? defaultContext.signal
    : undefined;
  if (defaultSignal?.aborted) {
    return Promise.resolve();
  }
  const signal = defaultSignal
    ? combineSignals(defaultSignal, controller.signal)
    : controller.signal;
  const entry: ActiveMobileRpcRequest = { controller, documentKey };
  activeRequests.set(request.id, entry);

  const send = (response: Omit<RpcResponse, "type" | "id">) => {
    if (containsRpcSignal([response.result])) {
      throw new TypeError("An RPC response cannot contain an AbortSignal");
    }
    if (signal.aborted || activeRequests.get(request.id) !== entry) {
      return;
    }
    sendResponse({ type: "RPC_RESPONSE", id: request.id, ...response });
  };

  let iterator: AsyncIterator<unknown> | undefined;
  const waitFor = <T>(start: () => Promise<T>) =>
    Effect.tryPromise({ try: start, catch: (error) => error });

  const respond = Effect.gen(function* () {
    const rpcContext: RpcContext = {
      ...defaultContext,
      signal,
    };
    const receiver = Object.create(module);
    receiver.rpcContext = rpcContext;
    const result = yield* waitFor(() =>
      Promise.resolve(method.apply(receiver, request.args)),
    );
    if (
      !result ||
      typeof result !== "object" ||
      !(Symbol.asyncIterator in result)
    ) {
      send({ result });
      return;
    }
    const stream = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]();
    iterator = stream;
    while (true) {
      const step = yield* waitFor(() => stream.next());
      if (step.done) {
        iterator = undefined;
        send({ stream: true, done: true });
        return;
      }
      send({ stream: true, done: false, result: step.value });
    }
  });

  // Interrupt the wait. A submitted write that does not use the signal keeps running.
  return Effect.runPromiseExit(respond, { signal }).then((exit) => {
    try {
      if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
        send(serializeRpcError(Cause.squash(exit.cause)));
      }
    } finally {
      if (activeRequests.get(request.id) === entry)
        activeRequests.delete(request.id);
      if (defaultSignal) controller.abort();
      if (iterator?.return) {
        const close = iterator.return.bind(iterator);
        void Effect.runPromiseExit(waitFor(() => close()));
      }
    }
  });
}
