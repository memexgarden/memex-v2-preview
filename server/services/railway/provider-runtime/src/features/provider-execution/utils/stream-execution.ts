import type { IncomingMessage, ServerResponse } from "node:http";
import { Cause, Effect, Exit, Result, Scope } from "effect";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/services/types";
import { corsHeaders } from "../../core/utils/request-headers";
import { encodeNdjson } from "../../core/utils/http";
import {
  addSyncRuntimeFinalizer,
  closeRuntimeScopeSync,
  createRuntimeScope,
  isRuntimeScopeClosed,
  runRuntimeEffectExit,
} from "../../core/utils/runtime-scope";
import type {
  AiRuntimeStorageInterface,
  AppendOnlyEventPublisher,
} from "../../provider-state/types";
import type { ExecutionRequestLogic } from "../logic/execution-request-logic";

function isTerminalEvent(event: AiExecutionEvent): boolean {
  return event.type === "completed" || event.type === "error";
}

export async function streamExecution(params: {
  request: IncomingMessage;
  response: ServerResponse;
  userId: string;
  executionId: string;
  after: number;
  executionRequests: Pick<ExecutionRequestLogic, "getExecution">;
  eventPublisher: Pick<AppendOnlyEventPublisher, "subscribe" | "listAfter">;
  storage: Pick<AiRuntimeStorageInterface, "hasTerminalEventThrough">;
  processScope?: Scope.Scope;
}): Promise<void> {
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
    return;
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

  const setup = Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () =>
        params.executionRequests.getExecution(
          params.userId,
          params.executionId,
          { includeLastEventSequence: false },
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
      try: () =>
        params.eventPublisher.listAfter(
          params.userId,
          params.executionId,
          params.after,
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
          try: () =>
            params.storage.hasTerminalEventThrough({
              userId: params.userId,
              executionId: params.executionId,
              sequence: params.after,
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

  const exit = await runRuntimeEffectExit(setup, {
    signal: disconnectController.signal,
  });
  if (Exit.isFailure(exit)) {
    closeSubscriber();
    if (
      Cause.hasInterruptsOnly(exit.cause) &&
      disconnectController.signal.aborted
    ) {
      return;
    }
    const expected = Cause.findError(exit.cause);
    if (Result.isSuccess(expected)) throw expected.success;
    const defect = Cause.findDefect(exit.cause);
    if (Result.isSuccess(defect)) throw defect.success;
    throw Cause.squash(exit.cause);
  }
}
