import type { AiExecutionEvent } from "@app/common/features/ai-runtime/services/types";
import {
  createWebExtensionRpcStream,
  type Deferred,
} from "./ai-chat-stream-lifecycle-fixtures";

export type StreamResponseShape = "iterator" | "web-extension-iterable";

type StreamEntry =
  | { kind: "value"; value: AiExecutionEvent }
  | { kind: "done" }
  | { kind: "error"; error: unknown };

export type ControlledExecutionStream = {
  executionId: string;
  signal: AbortSignal | undefined;
  returnCalls: number;
  returned: AsyncIterable<AiExecutionEvent>;
  push: (event: AiExecutionEvent) => void;
  complete: () => void;
  fail: (error: unknown) => void;
};

export function createControlledExecutionStream(params: {
  executionId: string;
  signal?: AbortSignal;
  returnError?: Error;
  streamShape?: StreamResponseShape;
}): ControlledExecutionStream {
  const queue: StreamEntry[] = [];
  let waiter: Deferred<IteratorResult<AiExecutionEvent>> | null = null;
  let closed = false;

  const deliver = (entry: StreamEntry) => {
    if (entry.kind !== "value") closed = true;
    if (!waiter) {
      queue.push(entry);
      return;
    }
    const pending = waiter;
    waiter = null;
    if (entry.kind === "value") {
      pending.resolve({ value: entry.value, done: false });
    } else if (entry.kind === "error") {
      pending.reject(entry.error);
    } else {
      pending.resolve({ value: undefined, done: true });
    }
  };

  const iterator: AsyncIterableIterator<AiExecutionEvent> = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      const next = queue.shift();
      if (next) {
        if (next.kind === "value") {
          return Promise.resolve({ value: next.value, done: false });
        }
        if (next.kind === "error") {
          return Promise.reject(next.error);
        }
        return Promise.resolve({ value: undefined, done: true });
      }
      if (closed) {
        return Promise.resolve({ value: undefined, done: true });
      }
      waiter = Promise.withResolvers<IteratorResult<AiExecutionEvent>>();
      return waiter.promise;
    },
    return() {
      stream.returnCalls += 1;
      closed = true;
      return params.returnError
        ? Promise.reject(params.returnError)
        : Promise.resolve({ value: undefined, done: true });
    },
  };

  const stream: ControlledExecutionStream = {
    executionId: params.executionId,
    signal: params.signal,
    returnCalls: 0,
    returned:
      params.streamShape === "web-extension-iterable"
        ? createWebExtensionRpcStream(iterator)
        : iterator,
    push: (value) => deliver({ kind: "value", value }),
    complete: () => deliver({ kind: "done" }),
    fail: (error) => deliver({ kind: "error", error }),
  };
  return stream;
}
