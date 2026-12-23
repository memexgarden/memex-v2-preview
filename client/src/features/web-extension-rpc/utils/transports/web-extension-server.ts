import type {
  RpcRequest,
  RpcResponse,
  RpcTransport,
  RpcContext,
} from "../../types";
import { serializeRpcError } from "@app/common/features/core/utils/serialize-error";
import { Cause, Effect, Exit } from "effect";
import { containsRpcSignal, isAbortError } from "../web-extension-rpc";

export type WebExtensionRpcTraceFn = (
  phase: string,
  data: {
    id: string;
    moduleName: string;
    methodName: string;
    attempt?: number;
    tabId?: number;
    timeoutMs?: number;
    detail?: unknown;
  },
) => void;

export function createWebExtensionRpcServerListener(params: {
  portNamePrefix: string;
  activeServers?: Set<() => void>;
  registry: RpcTransport["registry"];
  trace: WebExtensionRpcTraceFn;
  onError?: (
    error: unknown,
    context: {
      moduleName: string;
      methodName?: string;
      event?: string;
    },
  ) => void;
}): (port: chrome.runtime.Port) => void {
  const { portNamePrefix, registry, trace, onError } = params;

  return (port) => {
    if (!port.name.startsWith(portNamePrefix)) {
      return;
    }

    trace("server:port-connected", {
      id: port.name.replace(portNamePrefix, ""),
      moduleName: "unknown",
      methodName: "unknown",
      detail: {
        portName: port.name,
        senderTabId: port.sender?.tab?.id,
      },
    });

    const controller = new AbortController();
    const { signal } = controller;
    const cleanup = () => {
      params.activeServers?.delete(close);
      port.onMessage.removeListener?.(receive);
      port.onDisconnect.removeListener(disconnect);
    };
    const disconnect = () => {
      cleanup();
      controller.abort();
    };

    const close = () => {
      disconnect();
      port.disconnect();
    };
    params.activeServers?.add(close);

    const receive = ({ moduleName, methodName, args, id }: RpcRequest) => {
      // Each call has one port. Other extension contexts can receive the
      // same request, so only the owner of the method sends a response.
      port.onMessage.removeListener?.(receive);
      const module = registry.get(moduleName);
      const method = module?.[methodName];
      const context = { id, moduleName, methodName };
      if (!module || typeof method !== "function") {
        cleanup();
        trace("server:request-ignored", {
          ...context,
          detail: {
            reason: module
              ? "method-not-registered-here"
              : "module-not-registered-here",
          },
        });
        return;
      }

      const send = (response: Omit<RpcResponse, "type" | "id">) => {
        if (containsRpcSignal([response.result])) {
          throw new TypeError("An RPC response cannot contain an AbortSignal");
        }
        port.postMessage({ type: "RPC_RESPONSE", id, ...response });
        trace("server:response-sent", {
          ...context,
          detail: { stream: !!response.stream, done: response.done },
        });
      };
      const report = (error: unknown) => {
        if (signal.aborted && isAbortError(error, signal)) return;
        onError?.(error, { moduleName, methodName });
      };

      let iterator: AsyncIterator<unknown> | undefined;
      let pending: Promise<unknown> | undefined;
      const waitFor = <T>(start: () => Promise<T>) =>
        Effect.tryPromise({
          try: () => {
            const work = start();
            pending = work;
            return work;
          },
          catch: (error) => error,
        });
      const respond = Effect.gen(function* () {
        const rpcContext: RpcContext = {
          callingTabId: port.sender?.tab?.id,
          signal,
        };
        const receiver = Object.create(module);
        receiver.rpcContext = rpcContext;
        const result = yield* waitFor(() =>
          Promise.resolve(method.apply(receiver, args)),
        );
        if (
          !result ||
          typeof result !== "object" ||
          !(Symbol.asyncIterator in result)
        ) {
          send({ result });
          return;
        }
        const stream = (result as AsyncIterable<unknown>)[
          Symbol.asyncIterator
        ]();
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

      // Do not disconnect after sending. Chrome may still have a reply queued.
      void Effect.runPromiseExit(respond, { signal }).then((exit) => {
        cleanup();
        trace("server:request-finished", context);
        if (Exit.isSuccess(exit)) return;
        const stream = iterator;
        if (stream?.return) {
          // A pending next() can delay return() even after the port closes.
          void Effect.runPromise(
            Effect.tryPromise({
              try: () => stream.return!(),
              catch: (error) => error,
            }),
          ).catch(report);
        }
        if (Cause.hasInterruptsOnly(exit.cause)) {
          // Disconnect interrupts the wait. A submitted write can still fail.
          void pending?.catch(report);
          return;
        }
        const error = Cause.squash(exit.cause);
        if (signal.aborted) {
          report(error);
          return;
        }
        // The caller reports delivered failures. Only this side can report
        // the original failure when the response cannot be sent.
        try {
          send(serializeRpcError(error));
        } catch (sendError) {
          report(error);
          report(sendError);
        }
      });
    };
    port.onMessage.addListener(receive);
    port.onDisconnect.addListener(disconnect);
  };
}
