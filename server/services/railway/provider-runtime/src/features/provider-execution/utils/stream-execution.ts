import type { IncomingMessage, ServerResponse } from "node:http";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime";
import { corsHeaders } from "../../core/utils/request-headers";
import { encodeNdjson } from "../../core/utils/http";
import type { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import type { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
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
  eventPublisher: Pick<DurableEventPublisher, "subscribe" | "listAfter">;
  storage: Pick<AiRuntimeStorage, "hasTerminalEventThrough">;
}): Promise<void> {
  const startedAt = performance.now();
  await params.executionRequests.getExecution(
    params.userId,
    params.executionId,
    {
      includeLastEventSequence: false,
    },
  );
  if (params.response.destroyed) return;
  let replaying = true;
  let cleanedUp = false;
  const pending: AiExecutionEvent[] = [];
  const close = (): void => {
    cleanup();
    params.response.end();
  };
  const unsubscribe = params.eventPublisher.subscribe(
    params.executionId,
    (event) => {
      if (replaying) {
        pending.push(event);
        return;
      }
      params.response.write(encodeNdjson(event));
      if (isTerminalEvent(event)) close();
    },
  );
  const cleanup = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    unsubscribe();
    params.response.off("close", cleanup);
  };
  params.response.once("close", cleanup);
  try {
    const replay = await params.eventPublisher.listAfter(
      params.userId,
      params.executionId,
      params.after,
    );
    if (params.response.destroyed) return;
    const terminal =
      replay.some(isTerminalEvent) ||
      (params.after > 0 &&
        (await params.storage.hasTerminalEventThrough({
          userId: params.userId,
          executionId: params.executionId,
          sequence: params.after,
        })));
    if (params.response.destroyed) return;
    params.response.writeHead(200, {
      ...corsHeaders(),
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });
    console.warn("[provider-runtime] stream_replay_latency", {
      executionId: params.executionId,
      replayEventCount: replay.length,
      pendingLiveEventCount: pending.length,
      elapsedMs: Math.round(performance.now() - startedAt),
    });
    for (const event of replay) params.response.write(encodeNdjson(event));
    if (terminal) {
      close();
      return;
    }
    const replayMax = replay.at(-1)?.sequence ?? params.after;
    replaying = false;
    for (const event of pending
      .filter((event) => event.sequence > replayMax)
      .sort((left, right) => left.sequence - right.sequence)) {
      params.response.write(encodeNdjson(event));
      if (isTerminalEvent(event)) {
        close();
        return;
      }
    }
  } catch (error) {
    cleanup();
    throw error;
  }
}
