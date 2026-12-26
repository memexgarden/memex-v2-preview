import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  SaveChatThreadInput,
  SaveChatThreadOutput,
} from "@app/common/features/ai-chat/handlers/types";
import type { AIChatStorageInterface } from "@app/common/features/ai-chat/types";
import {
  ChatThreadConflictError,
  InvalidChatThreadError,
  REVISION_CONFLICT_CODE,
} from "../utils/chat-thread-errors";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseInput(input: SaveChatThreadInput): SaveChatThreadInput {
  if (!isUuidString(input?.threadId)) {
    throw new InvalidChatThreadError("threadId must be a valid UUID");
  }
  if (!isRecord(input.metadata)) {
    throw new InvalidChatThreadError("metadata must be an object");
  }
  if (
    !Number.isSafeInteger(input.expectedRevision) ||
    input.expectedRevision < 0
  ) {
    throw new InvalidChatThreadError("expectedRevision must be a revision");
  }
  if (
    typeof input.createdAt !== "string" ||
    Number.isNaN(Date.parse(input.createdAt))
  ) {
    throw new InvalidChatThreadError("createdAt must be a date");
  }
  if (typeof input.idempotencyKey !== "string" || !input.idempotencyKey) {
    throw new InvalidChatThreadError("idempotencyKey is required");
  }
  if (!Array.isArray(input.messages)) {
    throw new InvalidChatThreadError("messages must be a list");
  }
  return input;
}

function toSaveError(error: unknown): unknown {
  return isRecord(error) && error.code === REVISION_CONFLICT_CODE
    ? new ChatThreadConflictError(String(error.message))
    : error;
}

interface SaveChatThreadLogicDeps {
  storage: {
    aiChat: Pick<
      AIChatStorageInterface,
      "persistThreadMessages" | "persistThreadState"
    >;
  };
}

export class SaveChatThreadLogic extends Logic<
  SaveChatThreadLogicDeps,
  Record<string, never>
> {
  constructor(deps: SaveChatThreadLogicDeps) {
    super({ deps, initialState: {} });
  }

  /** The database functions check that `userId` owns an existing chat. */
  execute(params: {
    input: SaveChatThreadInput;
    userId: string | null;
    startIndexing: (threadId: string) => void;
  }): Effect.Effect<SaveChatThreadOutput, unknown> {
    const { aiChat } = this.deps.storage;
    const { userId, startIndexing } = params;
    return Effect.gen(function* () {
      if (!userId)
        return yield* Effect.fail(new Error("Authentication required"));
      const input = yield* Effect.try({
        try: () => parseInput(params.input),
        catch: (error) => error,
      });
      const { threadId, messages } = input;
      yield* Effect.tryPromise({
        try: () =>
          aiChat.persistThreadState({
            userId,
            threadId,
            metadata: input.metadata,
            expectedRevision: input.expectedRevision,
            createdAt: input.createdAt,
            idempotencyKey: input.idempotencyKey,
          }),
        catch: toSaveError,
      });
      if (messages.length > 0) {
        yield* Effect.tryPromise({
          try: () =>
            aiChat.persistThreadMessages({ userId, threadId, messages }),
          catch: toSaveError,
        }).pipe(
          // The stored title can be new although the messages were refused.
          Effect.tapError(() => Effect.sync(() => startIndexing(threadId))),
        );
      }
      startIndexing(threadId);
      return { success: true as const };
    }).pipe(Effect.uninterruptible);
  }
}
