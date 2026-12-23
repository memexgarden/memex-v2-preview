import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { serializeRpcError } from "@app/common/features/core/utils/serialize-error";
import { Cause, Effect, Exit } from "effect";
import type {
  RpcContext,
  RpcRequest,
  RpcResponse,
  RpcTransport,
} from "../../types";
import { isAbortError, isAbortSignal } from "../web-extension-rpc";

export type PostMessagePeer = {
  source: MessageEventSource | null;
  origin: string;
};

export type ActivePostMessageRequest = {
  peer: PostMessagePeer;
  abort: () => void;
};

export function runPostMessageRpcRequest(params: {
  request: RpcRequest;
  peer: PostMessagePeer;
  registry: RpcTransport["registry"];
  activeRequests: Map<string, ActivePostMessageRequest>;
  defaultContext?: Partial<RpcContext>;
  sendResponse: (response: RpcResponse) => void;
}): void {
  const {
    request,
    peer,
    registry,
    activeRequests,
    defaultContext,
    sendResponse,
  } = params;
  if (
    typeof request.id !== "string" ||
    request.id.length === 0 ||
    activeRequests.has(request.id)
  ) {
    return;
  }

  const module = registry.get(request.moduleName);
  if (!module) return;

  const method = module[request.methodName];
  if (typeof method !== "function") return;

  const defaultSignal = isAbortSignal(defaultContext?.signal)
    ? defaultContext.signal
    : undefined;
  if (defaultSignal?.aborted) return;

  const controller = new AbortController();
  const signal = defaultSignal
    ? combineSignals(defaultSignal, controller.signal)
    : controller.signal;
  activeRequests.set(request.id, {
    peer,
    abort: () => controller.abort(),
  });

  let iterator: AsyncIterator<unknown> | undefined;
  const waitFor = <T>(start: () => Promise<T>) =>
    Effect.tryPromise({ try: start, catch: (error) => error });

  // Rule W: interrupt the wait only. The method owns any submitted write.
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
      result &&
      typeof result === "object" &&
      Symbol.asyncIterator in result
    ) {
      const stream = (result as AsyncIterable<unknown>)[Symbol.asyncIterator]();
      iterator = stream;
      while (true) {
        const step = yield* waitFor(() => stream.next());
        if (step.done) {
          iterator = undefined;
          sendResponse({
            type: "RPC_RESPONSE",
            id: request.id,
            stream: true,
            done: true,
          });
          return;
        }
        sendResponse({
          type: "RPC_RESPONSE",
          id: request.id,
          result: step.value,
          stream: true,
          done: false,
        });
      }
    } else {
      sendResponse({
        type: "RPC_RESPONSE",
        id: request.id,
        result,
      });
    }
  });

  void Effect.runPromiseExit(respond, { signal }).then((exit) => {
    const wasAborted = signal.aborted;
    activeRequests.delete(request.id);
    if (defaultSignal) controller.abort();
    if (Exit.isSuccess(exit)) return;
    const stream = iterator;
    iterator = undefined;
    if (stream?.return) {
      void Effect.runPromise(
        Effect.tryPromise({
          try: () => stream.return!(),
          catch: (error) => error,
        }),
      ).catch((error) => {
        if (!isAbortError(error, signal)) globalThis.reportError(error);
      });
    }
    if (wasAborted || Cause.hasInterruptsOnly(exit.cause)) return;
    const error = Cause.squash(exit.cause);
    try {
      sendResponse({
        type: "RPC_RESPONSE",
        id: request.id,
        ...serializeRpcError(error),
      });
    } catch {
      // Peer window may already be closed.
    }
  });
}
