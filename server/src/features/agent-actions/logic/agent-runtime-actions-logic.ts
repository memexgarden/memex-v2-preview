import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ChatThreadEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { hydrateContentEntityBodies } from "../../core/utils/hydrate-content-entity-bodies";
import type { AgentThreadListOptions } from "../types";
import { invokeRead } from "../utils/action-input";

export class AgentRuntimeActionsLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  private get userId(): string {
    if (!this.deps.userId) {
      throw new Error("User is not authenticated");
    }
    return this.deps.userId;
  }

  listThreads(
    options: AgentThreadListOptions = {},
  ): Effect.Effect<ChatThreadEntity[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const { aiChat } = this.deps.storage;
      const offset = Math.max(0, options.offset ?? 0);
      const limit = Math.max(0, options.limit ?? 100);
      const trimmedQuery = options.query?.trim() ?? "";
      const { referenceContentEntityId } = options;

      // A saved view may hold a keyword rule, which only the search function
      // can resolve, so a list filtered by a view goes through it too.
      if (!trimmedQuery && !options.viewIds?.length) {
        const threads = yield* Effect.tryPromise({
          try: () =>
            aiChat.getThreads("", {
              referenceContentEntityId,
              viewIds: options.viewIds,
            }),
          catch: (error) => error,
        });
        return threads.slice(offset, offset + limit);
      }

      let referencingThreadIds: string[] | undefined;
      if (referenceContentEntityId) {
        referencingThreadIds = yield* Effect.tryPromise({
          try: async () =>
            aiChat.getReferencingThreadIds(
              this.userId,
              referenceContentEntityId,
            ),
          catch: (error) => error,
        });
        if (referencingThreadIds.length === 0) {
          return [];
        }
      }

      const rawResult = (yield* invokeRead({
        deps: this.deps,
        name: "search-content",
        input: {
          query: trimmedQuery || undefined,
          parseQueryOperators: false,
          searchMode: "lexical",
          contentTypes: ["chatThread"],
          ...(referencingThreadIds
            ? { contentEntityIds: referencingThreadIds }
            : {}),
          ...(options.viewIds?.length ? { viewIds: options.viewIds } : {}),
          sortBy: "date-desc",
          limit: 1000,
          raw: true,
          includeNotes: false,
          includeChunkContext: false,
        },
      })) as { results?: unknown[]; error?: string } | null;

      if (rawResult?.error) {
        return yield* Effect.fail(new Error(rawResult.error));
      }

      const threads = aiChat.mapSearchResultsToThreadHistory(
        Array.isArray(rawResult?.results) ? rawResult.results : [],
      );
      return threads.slice(offset, offset + limit);
    });
  }

  getThread(threadId: string): Effect.Effect<ChatThreadEntity | null, unknown> {
    return Effect.tryPromise({
      try: async () =>
        this.deps.storage.aiChat.getThreadEntityForUser(this.userId, threadId),
      catch: (error) => error,
    });
  }

  listThreadReferences(
    threadId: string,
  ): Effect.Effect<ContentEntity[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const entities = yield* Effect.tryPromise({
        try: async () =>
          this.deps.storage.aiChat.getThreadReferencesForUser({
            userId: this.userId,
            threadId,
          }),
        catch: (error) => error,
      });
      // References carry their transcripts and the page text derived from
      // the stored HTML.
      return yield* Effect.tryPromise({
        try: () =>
          hydrateContentEntityBodies({
            contentBodies: this.deps.storage.contentBodies,
            entities,
            bodies: { html: true, transcripts: true },
          }),
        catch: (error) => error,
      });
    });
  }

  async deleteThread(threadId: string): Promise<{ deleted: boolean }> {
    const userId = this.userId;
    const thread = await this.deps.storage.aiChat.getThreadEntityForUser(
      userId,
      threadId,
    );
    if (!thread) {
      return { deleted: false };
    }

    const summarySelectorIds =
      await this.deps.storage.aiChat.getThreadSummarySelectorIds({
        userId,
        threadId: thread.id,
      });
    const contentIdsToDelete = [...new Set([thread.id, ...summarySelectorIds])];

    await this.deps.storage.aiChat.deleteUserLibraryLinksForContentIds({
      userId,
      contentIds: contentIdsToDelete,
    });
    await this.deps.storage.aiChat.deleteRelationshipsBySourceIds(
      contentIdsToDelete,
    );
    await this.deps.storage.aiChat.deleteRelationshipsByTargetIds(
      contentIdsToDelete,
    );

    if (summarySelectorIds.length > 0) {
      await this.deps.storage.aiChat.deleteSummarySelectors({
        userId,
        selectorIds: summarySelectorIds,
      });
    }

    await this.deps.storage.aiChat.deleteThreadEntity({
      userId,
      threadId: thread.id,
    });

    try {
      await Promise.all(
        contentIdsToDelete.map((contentId) =>
          this.deps.searchWorkflow.deleteSearchContentPoints({
            deps: this.deps,
            contentId,
          }),
        ),
      );
    } catch (error) {
      this.deps.services.backendSentry.captureException(error, {
        context: "agent-runtime-actions:delete-thread:qdrant-sync",
        extras: {
          userId,
          threadId: thread.id,
          contentCount: contentIdsToDelete.length,
        },
      });
      throw error;
    }

    return { deleted: true };
  }
}
