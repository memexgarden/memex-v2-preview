import { Effect } from "effect";
import { createDirectWork, type DirectWork } from "../utils/direct-work";
import { ChatThreadIndexingLogic } from "~/features/search/logic/chat-thread-indexing-logic";
import type { FunctionHandlerDeps } from "../handlers/types";
import { runBoundaryEffect } from "../utils/boundary-effect";

const CONCURRENT_THREADS = 4;

type ChatThreadIndexingCall = { threadId: string; deps: FunctionHandlerDeps };

// Each function is its own bundle, so a module variable would not join a save
// with the call that another function made for the same chat.
const slot = Symbol.for("memex.chatThreadIndexing");
const shared = globalThis as typeof globalThis & {
  [slot]?: DirectWork<ChatThreadIndexingCall, void>;
};

function createLogic(deps: FunctionHandlerDeps): ChatThreadIndexingLogic {
  const { failureInbox } = deps.pageInteractionsRuntimeWorkflow;
  return new ChatThreadIndexingLogic({
    storage: { chatThreadIndexing: deps.storage.chatThreadIndexing },
    services: {
      backendSentry: deps.services.backendSentry,
      logger: deps.services.logger,
      workOwnership: deps.services.workOwnership,
    },
    indexThread: async (threadId) => {
      const { indexContent } =
        await import("~/features/search/utils/index-content-worker.js");
      // Without `force`, a second save within 30 seconds would leave its new
      // passages without embeddings.
      return indexContent({ content_entity_id: threadId, force: true }, deps);
    },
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
  shared[slot] ??= createDirectWork<ChatThreadIndexingCall, void>({
    runnerName: "chat-thread-indexing",
    concurrency: CONCURRENT_THREADS,
    keyOf: ({ threadId }) => threadId,
    run: ({ threadId, deps }) => createLogic(deps).index(threadId),
  });
  return shared[slot].submit(call);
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

/** Call once when the process that serves `save-chat-thread` starts. */
export function resumeInterruptedChatThreadIndexing(
  deps: FunctionHandlerDeps,
): Promise<{ resumed: number; failed: number }> {
  return runBoundaryEffect(
    createLogic(deps).resumeInterrupted((threadId) =>
      Effect.tryPromise({
        try: () => submit({ threadId, deps }),
        catch: (error) => error,
      }),
    ),
  );
}
