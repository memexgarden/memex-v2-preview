import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import type {
  AgentChatBackgroundEvent,
  AgentChatBackgroundRemoteInterface,
  ProviderRuntimeChatStart,
  ProviderRuntimeChatStarted,
} from "./types";
import type { AgentChatPreferencesStorage } from "../storage/agent-chat-preferences-storage";
import { ProviderRuntimeChatStartPlugin } from "./provider-runtime-chat-start-plugin";
import { ThreadPersistencePlugin } from "./thread-persistence-plugin";
import {
  type AIChatThreadSaveInput,
  type ProviderOwnedChatSourcePreparationInput,
  getChatMessageText,
} from "@app/common/features/ai-chat/types";
import type {
  ChatThreadHistoryItem,
  ChatThreadQueryOptions,
} from "@app/common/features/ai-chat/storage/types";
import type {
  ChatThreadEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { extractStoredReferenceIds } from "@app/common/features/core/utils/ai/reference-tokens";
import {
  isAccountChangedError,
  requireCurrentAccount,
} from "@/features/core/utils/require-current-account";
import { prepareReferences } from "../utils/provider-runtime-references";

type AgentChatBackgroundDeps = BackgroundModuleDeps & {
  preferencesStorage: AgentChatPreferencesStorage;
};

function getCitationIds(
  entities: ContentEntity[],
  loadedEntityIds: ReadonlySet<string>,
): string[] {
  const thread = entities.find(
    (entity): entity is ChatThreadEntity => entity.type === "chatThread",
  );
  const citedIds = (thread?.messages ?? [])
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      extractStoredReferenceIds(getChatMessageText(message)),
    );
  return [...new Set(citedIds)].filter((id) => !loadedEntityIds.has(id));
}

export class AgentChatBackgroundLogic extends LogicWithRPC<
  AgentChatBackgroundDeps,
  Record<string, never>,
  AgentChatBackgroundEvent,
  AgentChatBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<AgentChatBackgroundEvent>,
  {
    threadPersistence: ThreadPersistencePlugin;
    chatStart: ProviderRuntimeChatStartPlugin;
  }
> {
  constructor(deps: AgentChatBackgroundDeps) {
    super({
      deps,
      initialState: {},
      plugins: {
        threadPersistence: () =>
          new ThreadPersistencePlugin({
            storage: deps.storage.aiChat,
            getCurrentUserId: async () => {
              const user = await deps.services.auth.getCurrentUser();
              if (!user) {
                throw new Error("User is not authenticated");
              }
              return user.uid;
            },
            cloudFunctions: deps.services.cloudFunctions,
            errorHandling: deps.services.errorHandling,
          }),
        chatStart: () =>
          new ProviderRuntimeChatStartPlugin({
            requireAccount: (userId) =>
              requireCurrentAccount(deps.services.auth, userId),
            startExecution: (request) => {
              const { aiRuntime } = deps.services;
              if (!aiRuntime) {
                throw new Error("Provider runtime service is not configured");
              }
              return aiRuntime.startExecution(request);
            },
            onFailure: (error) => {
              if (isAccountChangedError(error)) return;
              deps.services.errorHandling.captureError(error, {
                context: "AgentChatBackground.startProviderRuntimeChat",
                errorClass: "red",
              });
            },
          }),
      },
    });
  }

  remoteInterface = this.createRemoteInterface({
    saveThread: this.saveThread,
    getThreadReferences: this.getThreadReferences,
    getThread: this.getThread,
    getThreads: this.getThreads,
    deleteThread: this.deleteThread,
    isDebugAskAIEnabled: this.isDebugAskAIEnabled,
    startProviderRuntimeChat: this.startProviderRuntimeChat,
    stopProviderRuntimeChat: this.stopProviderRuntimeChat,
    events: this.events,
  });

  private currentUserId(): Effect.Effect<string, unknown> {
    return Effect.tryPromise({
      try: () => this.deps.services.auth.getCurrentUser(),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap((user) =>
        user
          ? Effect.succeed(user.uid)
          : Effect.fail(new Error("User is not authenticated")),
      ),
    );
  }

  getThreadReferences(threadId: string): Promise<ContentEntity[] | null> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const userId = yield* this.currentUserId();
          return yield* this.deps.storage.aiChat.getThreadReferences(
            userId,
            threadId,
          );
        }).pipe(Effect.catch(() => Effect.succeed(null))),
        signal,
      ),
    );
  }

  getThread(threadId: string): Promise<ContentEntity[] | null> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.readThread(threadId), signal),
    );
  }

  private readThread(
    threadId: string,
  ): Effect.Effect<ContentEntity[] | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = yield* this.currentUserId();
      const entities = yield* this.deps.storage.aiChat.getThread(
        userId,
        threadId,
      );
      if (!entities) return entities;

      const loadedEntityIds = new Set(entities.map((entity) => entity.id));
      const citationIds = yield* Effect.try({
        try: () => getCitationIds(entities, loadedEntityIds),
        catch: (error) => error,
      });
      if (citationIds.length === 0) return entities;

      const citations =
        yield* this.deps.storage.aiChat.getContentEntitiesByAnyIds(
          userId,
          citationIds,
        );
      return [
        ...entities,
        ...citations.filter((entity) => !loadedEntityIds.has(entity.id)),
      ];
    });
  }

  isDebugAskAIEnabled(): Promise<boolean> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        this.deps.preferencesStorage
          .readDebugAskAIFlag()
          .pipe(Effect.map((value) => value === true || value === "true")),
        signal,
      ),
    );
  }

  // Runs without the signal of the caller, which can close.
  startProviderRuntimeChat({
    references,
    execution,
  }: ProviderRuntimeChatStart): Promise<ProviderRuntimeChatStarted | null> {
    return runRpcRead(
      this.plugins.chatStart.start({
        execution,
        prepareReferences: this.prepareReferences(references, execution.userId),
      }),
      this.signal,
    );
  }

  async stopProviderRuntimeChat(executionId: string): Promise<boolean> {
    return this.plugins.chatStart.stop(executionId);
  }

  private prepareReferences(
    input: ProviderOwnedChatSourcePreparationInput,
    userId: string,
  ) {
    let hasEmittedTranscribing = false;
    const onTranscribingPostVideo = () => {
      if (hasEmittedTranscribing) return;
      hasEmittedTranscribing = true;
      this.events.emitDetached({
        type: "referencePreparationTranscribingPostVideo",
        preparationId: input.preparationId,
      });
    };
    return prepareReferences(
      { deps: this.deps, userId, onTranscribingPostVideo },
      input,
    );
  }

  getThreads(
    query: string,
    options: ChatThreadQueryOptions | null = {},
  ): Promise<ChatThreadHistoryItem[]> {
    // RPC turns omitted args into null, bypassing the default.
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.readThreads(query.trim(), options ?? {}), signal),
    );
  }

  private readThreads(
    trimmed: string,
    options: ChatThreadQueryOptions,
  ): Effect.Effect<ChatThreadHistoryItem[], unknown> {
    const { aiChat } = this.deps.storage;
    // Views may hold keyword rules, which only search-content resolves.
    if (!trimmed && !options.viewIds?.length) {
      return Effect.tryPromise({
        try: (signal) => aiChat.getThreads("", options, { signal }),
        catch: (error) => error,
      });
    }
    return this.searchThreads(trimmed, options).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          this.deps.services.errorHandling.captureError(error, {
            context: "AgentChatBackground.getThreads",
            errorClass: "red",
          }),
        ),
      ),
    );
  }

  private searchThreads(
    trimmed: string,
    { viewIds, referenceContentEntityId }: ChatThreadQueryOptions,
  ): Effect.Effect<ChatThreadHistoryItem[], unknown> {
    const { aiChat } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      const userId = yield* this.currentUserId();
      const contentEntityIds = referenceContentEntityId
        ? yield* Effect.tryPromise({
            try: (signal) =>
              aiChat.getReferencingThreadIds(userId, referenceContentEntityId, {
                signal,
              }),
            catch: (error) => error,
          })
        : undefined;
      if (contentEntityIds?.length === 0) return [];

      const response = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.services.cloudFunctions.callFunction(
            "search-content",
            {
              query: trimmed || undefined,
              parseQueryOperators: false,
              searchMode: "lexical",
              contentTypes: ["chatThread"],
              ...(contentEntityIds ? { contentEntityIds } : {}),
              ...(viewIds?.length ? { viewIds } : {}),
              sortBy: "date-desc",
              limit: 1000,
              raw: true,
              includeNotes: false,
              includeChunkContext: false,
            },
            { signal },
          ),
        catch: (error) => error,
      });
      if (
        "error" in response &&
        typeof response.error === "string" &&
        response.error
      ) {
        return yield* Effect.fail(new Error(response.error));
      }

      const threads = yield* Effect.try({
        try: () =>
          aiChat.mapSearchResultsToThreadHistory(
            Array.isArray(response.results) ? response.results : [],
          ),
        catch: (error) => error,
      });
      return yield* Effect.tryPromise({
        try: (signal) => aiChat.addFirstReferenceTitles(threads, { signal }),
        catch: (error) => error,
      });
    });
  }

  async saveThread(
    thread: Omit<AIChatThreadSaveInput, "created_at" | "updated_at">,
    isUpdate: boolean,
  ): Promise<{ id: string }> {
    return this.plugins.threadPersistence.saveThread(thread, isUpdate);
  }

  deleteThread(threadId: string): Promise<void> {
    return this.plugins.threadPersistence.deleteThread(threadId);
  }
}
