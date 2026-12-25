import { Effect, Option } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { AiExecutionEvent } from "@app/common/features/ai-runtime/services/types";
import { waitForAbort } from "@/features/core/utils/cache-read";
import type { ProviderRuntimeChatStarted } from "../logic/types";
import { isAbortError } from "@/features/web-extension-rpc/utils/web-extension-rpc";

export type ChatStreamTermination = "explicit-stop" | "view-release";

export interface ActiveChatStreamSession {
  readonly requestId: number;
  readonly threadId: string;
  readonly ownerViewSignal: AbortSignal;
  readonly viewAbortController: AbortController;
  readonly viewSignal: AbortSignal;
  readonly isConversationRestart: boolean;
  streamStarted: boolean;
  providerIterator: AsyncIterator<AiExecutionEvent> | null;
  /** The run that the background prepares, or starts, for this session. */
  submittedExecutionId?: string;
  providerExecutionId?: string;
  /** Its answer. Null when a Stop prevented the start of the run. */
  startedChat?: Promise<ProviderRuntimeChatStarted | null>;
  cancelledExecutionId?: string;
  /** The user pressed Stop, and the server may still have to answer. */
  isStopRequested: boolean;
  /** While one is open, a refused Stop shows no error: the server can still accept another. */
  unansweredStops: number;
  termination: ChatStreamTermination | null;
  preservePartialResponse: boolean;
}

export function createChatStreamSession(params: {
  requestId: number;
  threadId: string;
  ownerViewSignal: AbortSignal;
  isConversationRestart: boolean;
}): ActiveChatStreamSession {
  const viewAbortController = new AbortController();
  return {
    requestId: params.requestId,
    threadId: params.threadId,
    ownerViewSignal: params.ownerViewSignal,
    viewAbortController,
    viewSignal: combineSignals(
      params.ownerViewSignal,
      viewAbortController.signal,
    ),
    isConversationRestart: params.isConversationRestart,
    streamStarted: false,
    providerIterator: null,
    providerExecutionId: undefined,
    cancelledExecutionId: undefined,
    isStopRequested: false,
    unansweredStops: 0,
    termination: null,
    preservePartialResponse: false,
  };
}

export function readStreamTermination(
  session: ActiveChatStreamSession,
): ChatStreamTermination | null {
  return session.termination;
}

export function disposeChatStreamSession(
  session: ActiveChatStreamSession,
): void {
  if (!session.viewAbortController.signal.aborted) {
    session.viewAbortController.abort();
  }
}

/** Gives none, and stops the work, when the view stops waiting for it. */
export function viewerTaskEffect<A, E>(
  signal: AbortSignal,
  work: Effect.Effect<A, E>,
): Effect.Effect<Option.Option<A>, E> {
  return Effect.raceFirst(
    waitForAbort(signal).pipe(Effect.as(Option.none<A>())),
    Effect.asSome(work),
  ).pipe(
    Effect.catch((error) =>
      signal.aborted ? Effect.succeedNone : Effect.fail(error),
    ),
    Effect.map((value) => (signal.aborted ? Option.none() : value)),
  );
}

/**
 * Consumes an async iterable until it ends, an item stops it or the view
 * closes. Obtains the iterator via `[Symbol.asyncIterator]()` so RPC hybrids
 * that only implement `AsyncIterable` work uniformly across transports.
 */
export function consumeAsyncIterableEffect<T>(params: {
  iterable: AsyncIterable<T>;
  signal: AbortSignal;
  onIterator?: (iterator: AsyncIterator<T> | null) => void;
  onItem: (item: T) => "stop" | void;
}): Effect.Effect<"completed" | "interrupted", unknown> {
  const { iterable, signal, onIterator, onItem } = params;
  const consume = Effect.gen(function* () {
    const iterator = iterable[Symbol.asyncIterator]();
    onIterator?.(iterator);
    for (;;) {
      const step = yield* Effect.tryPromise({
        try: () => iterator.next(),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (step.done) {
        onIterator?.(null);
        return;
      }
      const next = yield* Effect.try({
        try: () => onItem(step.value),
        catch: (error) => error,
      });
      if (next === "stop") return;
    }
  });
  return viewerTaskEffect(signal, consume).pipe(
    Effect.map((outcome) =>
      Option.isSome(outcome) ? "completed" : "interrupted",
    ),
  );
}

export function closeProviderIterator(params: {
  session: ActiveChatStreamSession;
  onError: (error: unknown) => void;
}): void {
  const iterator = params.session.providerIterator;
  if (!iterator) {
    return;
  }
  params.session.providerIterator = null;
  const returnIterator = iterator.return;
  if (!returnIterator) {
    return;
  }
  try {
    void Promise.resolve(returnIterator.call(iterator)).catch((error) => {
      if (
        params.session.viewSignal.aborted &&
        isAbortError(error, params.session.viewSignal)
      ) {
        return;
      }
      params.onError(error);
    });
  } catch (error) {
    if (
      params.session.viewSignal.aborted &&
      isAbortError(error, params.session.viewSignal)
    ) {
      return;
    }
    params.onError(error);
  }
}
