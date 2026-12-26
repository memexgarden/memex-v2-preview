import { Effect } from "effect";
import { createDirectWork, type DirectWork } from "../utils/direct-work";
import { ChatThreadIndexingLogic } from "~/features/search/logic/chat-thread-indexing-logic";
import type { FunctionHandlerDeps } from "../handlers/types";
import { attempt } from "../utils/attempt";

const CONCURRENT_THREADS = 4;

type ChatThreadIndexingCall = { threadId: string; deps: FunctionHandlerDeps };

// All functions of a process share this, so a save joins the call that another
// function made for the same chat.
let indexing: DirectWork<ChatThreadIndexingCall, void> | undefined;

function createLogic(deps: FunctionHandlerDeps): ChatThreadIndexingLogic {
  const { failureInbox } = deps.pageInteractionsRuntimeWorkflow;
  return new ChatThreadIndexingLogic({
    storage: { chatThreadIndexing: deps.storage.chatThreadIndexing },
    services: {
      backendSentry: deps.services.backendSentry,
      logger: deps.services.logger,
      workOwnership: deps.services.workOwnership,
    },
    indexThread: (threadId) =>
      attempt(
        () => import("~/features/search/utils/index-content-worker.js"),
      ).pipe(
        Effect.flatMap(({ indexContentEffect }) =>
          // Without `force`, a second save within 30 seconds would leave its
          // new passages without embeddings.
          indexContentEffect(
            { content_entity_id: threadId, force: true },
            deps,
          ),
        ),
      ),
    onIndexed: async (threadId) => {
      await failureInbox.clearAsyncIngestionFailure({ entityId: threadId });
      await deps.storage.pageInteractions.setContentEntityMetadataStatus({
        contentEntityId: threadId,
        status: "indexing-done",
      });
    },
    onFailed: async (threadId, failureMessage) => {
      await failureInbox.recordAsyncIngestionFailure({
        entityId: threadId,
        failureCode: "index-content-failed",
        failureMessage,
      });
    },
  });
}

function submit(call: ChatThreadIndexingCall): Promise<void> {
  indexing ??= createDirectWork<ChatThreadIndexingCall, void>({
    runnerName: "chat-thread-indexing",
    concurrency: CONCURRENT_THREADS,
    keyOf: ({ threadId }) => threadId,
    run: ({ threadId, deps }) => createLogic(deps).index(threadId),
  });
  return indexing.submit(call);
}

/** Indexes a chat after the response. Calls for one chat join. */
export function startChatThreadIndexing(
  deps: FunctionHandlerDeps,
  threadId: string,
): void {
  // The Logic already reported the failure.
  const promise = submit({ threadId, deps }).catch(() => undefined);
  deps.backgroundTaskTracker?.track({
    functionName: "index-chat-thread",
    promise,
    contextLabel: "chat-thread-indexing",
    payload: { threadId },
  });
  deps.services.edgeRuntime.getWaitUntil()?.(promise);
}

/** Run once when the process that serves `save-chat-thread` starts. */
export function resumeInterruptedChatThreadIndexing(
  deps: FunctionHandlerDeps,
): Effect.Effect<{ resumed: number; failed: number }, unknown> {
  return createLogic(deps).resumeInterrupted((threadId) =>
    attempt(() => submit({ threadId, deps })),
  );
}
