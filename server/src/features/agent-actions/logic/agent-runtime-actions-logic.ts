import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ChatThreadEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { hydrateContentEntityBodies } from "../../core/utils/hydrate-content-entity-bodies";
import type { AgentThreadListOptions } from "../types";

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

  async listThreads(
    options: AgentThreadListOptions = {},
  ): Promise<ChatThreadEntity[]> {
    const offset = Math.max(0, options.offset ?? 0);
    const limit = Math.max(0, options.limit ?? 100);
    const trimmedQuery = options.query?.trim() ?? "";

    // A saved view may hold a keyword rule, which only the search function
    // can resolve, so a list filtered by a view goes through it too.
    if (!trimmedQuery && !options.viewIds?.length) {
      const threads = await this.deps.storage.aiChat.getThreads("", {
        referenceContentEntityId: options.referenceContentEntityId,
        viewIds: options.viewIds,
      });
      return threads.slice(offset, offset + limit);
    }

    let referencingThreadIds: string[] | undefined;
    if (options.referenceContentEntityId) {
      referencingThreadIds =
        await this.deps.storage.aiChat.getReferencingThreadIds(
          this.userId,
          options.referenceContentEntityId,
        );
      if (referencingThreadIds.length === 0) {
        return [];
      }
    }

    if (!this.deps.invokeRegisteredFunction) {
      throw new Error("Action execution is unavailable in this runtime");
    }

    const rawResult = (await this.deps.invokeRegisteredFunction(
      "search-content",
      {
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
    )) as { results?: unknown[]; error?: string } | null;

    if (rawResult?.error) {
      throw new Error(rawResult.error);
    }

    const threads = this.deps.storage.aiChat.mapSearchResultsToThreadHistory(
      Array.isArray(rawResult?.results) ? rawResult.results : [],
    );
    return threads.slice(offset, offset + limit);
  }

  getThread(threadId: string): Promise<ChatThreadEntity | null> {
    return this.deps.storage.aiChat.getThreadEntityForUser(
      this.userId,
      threadId,
    );
  }

  async listThreadReferences(threadId: string): Promise<ContentEntity[]> {
    // References carry their transcripts and the page text derived from
    // the stored HTML.
    return hydrateContentEntityBodies({
      contentBodies: this.deps.storage.contentBodies,
      entities: await this.deps.storage.aiChat.getThreadReferencesForUser({
        userId: this.userId,
        threadId,
      }),
      bodies: { html: true, transcripts: true },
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
