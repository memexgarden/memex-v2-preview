import type { IncomingMessage, ServerResponse } from "node:http";
import { Effect, Scope } from "effect";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/services/types";
import { corsHeaders } from "../../core/utils/request-headers";
import { encodeNdjson } from "../../core/utils/http";
import {
  addSyncRuntimeFinalizer,
  closeRuntimeScopeSync,
  createRuntimeScope,
  isRuntimeScopeClosed,
} from "../../core/utils/runtime-scope";
import type {
  AiRuntimeStorageInterface,
  AppendOnlyEventPublisher,
} from "../../provider-state/types";
import type { ExecutionRequestLogic } from "../logic/execution-request-logic";

function isTerminalEvent(event: AiExecutionEvent): boolean {
  return event.type === "completed" || event.type === "error";
}

export function streamExecution(params: {
  request: IncomingMessage;
  response: ServerResponse;
  userId: string;
  executionId: string;
  after: number;
  executionRequests: Pick<ExecutionRequestLogic, "getExecution">;
  eventPublisher: Pick<AppendOnlyEventPublisher, "subscribe" | "listAfter">;
  storage: Pick<AiRuntimeStorageInterface, "hasTerminalEventThrough">;
  processScope?: Scope.Scope;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    const startedAt = performance.now();
    const subscriberScope = createRuntimeScope({ parent: params.processScope });
    const disconnectController = new AbortController();
    let replaying = true;
    let headersWritten = false;
    const pending: AiExecutionEvent[] = [];

    const isDisconnected = (): boolean =>
      isRuntimeScopeClosed(subscriberScope) ||
      params.response.destroyed ||
      params.response.writableEnded ||
      params.request.aborted;

    const closeSubscriber = (): void => {
      closeRuntimeScopeSync(subscriberScope);
    };

    const onDisconnect = (): void => {
      disconnectController.abort();
      closeSubscriber();
    };

    addSyncRuntimeFinalizer(subscriberScope, () => {
      disconnectController.abort();
      params.response.off("close", onDisconnect);
      params.request.off("aborted", onDisconnect);
      if (
        headersWritten &&
        !params.response.writableEnded &&
        !params.response.destroyed
      ) {
        params.response.end();
      }
    });
    params.response.once("close", onDisconnect);
    params.request.once("aborted", onDisconnect);

    if (isDisconnected()) {
      closeSubscriber();
      return Effect.void;
    }

    const writeEvent = (event: AiExecutionEvent): boolean => {
      if (isDisconnected()) return false;
      try {
        params.response.write(encodeNdjson(event));
        return true;
      } catch {
        return false;
      }
    };

    const waitForDisconnect = Effect.callback<void>((resume) => {
      const onAbort = () => resume(Effect.void);
      if (disconnectController.signal.aborted) {
        resume(Effect.void);
        return;
      }
      disconnectController.signal.addEventListener("abort", onAbort, {
        once: true,
      });
      return Effect.sync(() => {
        disconnectController.signal.removeEventListener("abort", onAbort);
      });
    });

    const setup = Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: (signal) =>
          params.executionRequests.getExecution(
            params.userId,
            params.executionId,
            { includeLastEventSequence: false, signal },
          ),
        catch: (error) => error,
      });
      if (isDisconnected()) {
        closeSubscriber();
        return;
      }
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          params.eventPublisher.subscribe(params.executionId, (event) => {
            if (isDisconnected()) {
              closeSubscriber();
              return;
            }
            if (replaying) {
              pending.push(event);
              return;
            }
            if (!writeEvent(event) || isTerminalEvent(event)) {
              closeSubscriber();
            }
          }),
        ),
        (unsubscribe) => Effect.sync(() => unsubscribe()),
      );
      const replay = yield* Effect.tryPromise({
        try: (signal) =>
          params.eventPublisher.listAfter(
            params.userId,
            params.executionId,
            params.after,
            signal,
          ),
        catch: (error) => error,
      });
      if (isDisconnected()) {
        closeSubscriber();
        return;
      }
      const terminal =
        replay.some(isTerminalEvent) ||
        (params.after > 0 &&
          (yield* Effect.tryPromise({
            try: (signal) =>
              params.storage.hasTerminalEventThrough({
                userId: params.userId,
                executionId: params.executionId,
                sequence: params.after,
                signal,
              }),
            catch: (error) => error,
          })));
      if (isDisconnected()) {
        closeSubscriber();
        return;
      }
      params.response.writeHead(200, {
        ...corsHeaders(),
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      headersWritten = true;
      console.warn("[provider-runtime] stream_replay_latency", {
        executionId: params.executionId,
        replayEventCount: replay.length,
        pendingLiveEventCount: pending.length,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
      for (const event of replay) {
        if (!writeEvent(event)) {
          closeSubscriber();
          return;
        }
      }
      if (terminal) {
        closeSubscriber();
        return;
      }
      const replayMax = replay.at(-1)?.sequence ?? params.after;
      replaying = false;
      for (const event of pending
        .filter((event) => event.sequence > replayMax)
        .sort((left, right) => left.sequence - right.sequence)) {
        if (!writeEvent(event) || isTerminalEvent(event)) {
          closeSubscriber();
          return;
        }
      }
    }).pipe(Scope.provide(subscriberScope));

    return Effect.raceFirst(setup, waitForDisconnect).pipe(
      Effect.onError(() => Effect.sync(closeSubscriber)),
      Effect.onInterrupt(() => Effect.sync(closeSubscriber)),
    );
  });
}
