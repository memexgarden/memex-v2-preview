import { Effect } from "effect";
import type { AiExecution, AiExecutionSessionBinding } from "../../core/types";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import type { ChatIndexingServiceInterface } from "../services/types";
import { startChatIndexing } from "./start-chat-indexing";

/**
 * Makes the save of the user's message that runs after the previous run. All
 * callers share one save. A caller cannot leave it early, because the cache
 * forgets an interrupted save and the next caller would repeat it.
 */
export function persistInitialChatOnce(
  deps: {
    storage: Pick<AiRuntimeStorageInterface, "persistChatExecution">;
    chatIndexing: ChatIndexingServiceInterface;
  },
  params: {
    execution: AiExecution;
    session: AiExecutionSessionBinding;
    previousRun: Promise<void> | undefined;
  },
): Effect.Effect<Effect.Effect<void, unknown>> {
  const { execution, session, previousRun } = params;
  const save = Effect.gen(function* () {
    if (previousRun) {
      yield* Effect.tryPromise({
        try: () => previousRun,
        catch: (error) => error,
      });
    }
    yield* Effect.tryPromise({
      try: () =>
        deps.storage.persistChatExecution({
          execution,
          session,
          assistantText: "",
          committedStateGeneration: session.stateGeneration,
          nativeSessionId: session.nativeSessionId,
          persistencePhase: "initial",
        }),
      catch: (error) => error,
    });
    startChatIndexing(deps.chatIndexing, execution, session);
  });
  return Effect.cached(save).pipe(Effect.map(Effect.uninterruptible));
}
