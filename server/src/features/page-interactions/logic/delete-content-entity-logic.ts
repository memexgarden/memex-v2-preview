import { Effect } from "effect";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  DeleteContentEntityInput,
  DeleteContentEntityOutput,
} from "@app/common/features/page-interactions/handlers/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { PageInteractionsRuntimeWorkflow } from "~/features/core/handlers/page-interactions-workflow-types";

const EMPTY_DELETE_RESULT: DeleteContentEntityOutput = {
  deletedAnnotationContentIds: [],
  deletedSelectorContentIds: [],
  deletedPageContentIds: [],
};

type DeleteContentEntityDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "pageInteractions" | "searchQdrant" | "search"
  >;
  pageInteractionsRuntimeWorkflow: Pick<
    PageInteractionsRuntimeWorkflow,
    "deleteSearchContentPoints" | "syncSearchContentUserIds"
  >;
};

export class DeleteContentEntityLogic extends Logic<
  DeleteContentEntityDeps,
  Record<string, never>
> {
  constructor(deps: DeleteContentEntityDeps) {
    super({ deps, initialState: {} });
  }

  async execute({
    input,
    userId,
  }: {
    input: DeleteContentEntityInput;
    userId: string | null;
  }): Promise<DeleteContentEntityOutput> {
    if (!userId) {
      throw new Error("Authentication required");
    }

    if (!input || typeof input !== "object") {
      throw new Error("Invalid delete content entity payload");
    }

    switch (input.kind) {
      case "page":
        return this.deletePage(input.pageId, userId);
      case "annotation":
        return this.deleteAnnotation(input.annotationId, userId);
      case "selector":
        return this.deleteSelector(input.selectorId, userId);
      case "chatThread":
        return runBoundaryEffect(this.deleteChatThread(input.threadId, userId));
      default:
        throw new Error("Unsupported delete content entity kind");
    }
  }

  private async deletePage(
    rawPageId: string,
    userId: string,
  ): Promise<DeleteContentEntityOutput> {
    const pageId = typeof rawPageId === "string" ? rawPageId.trim() : "";
    if (!pageId) {
      throw new Error("pageId is required");
    }

    const result = await this.deps.storage.pageInteractions.deletePageForUser(
      pageId,
      {
        user_id: userId,
      },
    );

    const deletedEntityIds = new Set([
      ...result.deletedAnnotationContentIds,
      ...result.deletedSelectorContentIds,
      ...result.deletedPageContentIds,
    ]);

    await Promise.all([
      ...[...deletedEntityIds].map((contentId) =>
        this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints({
          deps: this.deps,
          contentId,
        }),
      ),
      ...(result.pageContentId && !deletedEntityIds.has(result.pageContentId)
        ? [
            this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
              deps: this.deps,
              contentId: result.pageContentId,
            }),
          ]
        : []),
    ]);

    return result;
  }

  private async deleteAnnotation(
    rawAnnotationId: string,
    userId: string,
  ): Promise<DeleteContentEntityOutput> {
    const annotationId =
      typeof rawAnnotationId === "string" ? rawAnnotationId.trim() : "";
    if (!annotationId) {
      throw new Error("annotationId is required");
    }

    const storage = this.deps.storage.pageInteractions;
    const libraryRow = await storage.lookupUserLibraryRowByAnyId({
      userId,
      idOrContentId: annotationId,
    });
    const candidateId =
      libraryRow?.content_id ??
      (isUuidString(annotationId) ? annotationId : undefined);
    if (!candidateId) {
      return EMPTY_DELETE_RESULT;
    }

    const entity = await storage.getStoredContentEntity({
      contentEntityId: candidateId,
    });

    if (!entity) {
      if (libraryRow) {
        await storage.deleteUserLibraryLinksForContentIds({
          userId,
          contentIds: [candidateId],
        });
        await this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds(
          {
            deps: this.deps,
            contentId: candidateId,
          },
        );
      }
      return EMPTY_DELETE_RESULT;
    }

    if (entity.type === "annotation" && entity.user_id === userId) {
      const referencedSelectorIds =
        await storage.getUserOwnedSelectorIdsReferencedByAnnotation({
          annotationContentId: entity.id,
          userId,
        });

      await storage.deleteAnnotationByContentId(entity.id, {
        user_id: userId,
      });

      const remainingSelectorIds =
        referencedSelectorIds.length > 0
          ? new Set(
              (
                await runBoundaryEffect(
                  storage.listContentEntityLookupRows(referencedSelectorIds),
                )
              ).map((row) => row.id),
            )
          : new Set<string>();
      const deletedSelectorContentIds = referencedSelectorIds.filter(
        (selectorId) => !remainingSelectorIds.has(selectorId),
      );

      await Promise.all([
        this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints({
          deps: this.deps,
          contentId: entity.id,
        }),
        ...deletedSelectorContentIds.map((contentId) =>
          this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints({
            deps: this.deps,
            contentId,
          }),
        ),
      ]);

      return {
        deletedAnnotationContentIds: [entity.id],
        deletedSelectorContentIds,
        deletedPageContentIds: [],
      };
    }

    if (libraryRow) {
      await storage.deleteUserLibraryLinksForContentIds({
        userId,
        contentIds: [entity.id],
      });
      await this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
        deps: this.deps,
        contentId: entity.id,
      });
    }

    return EMPTY_DELETE_RESULT;
  }

  private async deleteSelector(
    rawSelectorId: string,
    userId: string,
  ): Promise<DeleteContentEntityOutput> {
    const selectorId =
      typeof rawSelectorId === "string" ? rawSelectorId.trim() : "";
    if (!selectorId) {
      throw new Error("selectorId is required");
    }

    const storage = this.deps.storage.pageInteractions;
    const libraryRow = await storage.lookupUserLibraryRowByAnyId({
      userId,
      idOrContentId: selectorId,
    });
    const candidateId =
      libraryRow?.content_id ??
      (isUuidString(selectorId) ? selectorId : undefined);
    if (!candidateId) {
      return EMPTY_DELETE_RESULT;
    }

    const entity = await storage.getStoredContentEntity({
      contentEntityId: candidateId,
    });

    if (entity && entity.type === "selector" && entity.user_id === userId) {
      await storage.deleteSelectorByContentId(entity.id, {
        user_id: userId,
      });
      await this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints(
        {
          deps: this.deps,
          contentId: entity.id,
        },
      );
      return {
        deletedAnnotationContentIds: [],
        deletedSelectorContentIds: [entity.id],
        deletedPageContentIds: [],
      };
    }

    if (libraryRow) {
      await storage.deleteUserLibraryLinksForContentIds({
        userId,
        contentIds: [candidateId],
      });
      await this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
        deps: this.deps,
        contentId: candidateId,
      });
    }

    return EMPTY_DELETE_RESULT;
  }

  /**
   * Only the links of the thread lead to its summary selectors. So the
   * selectors go first, and the foreign keys delete the links with the
   * content rows. After a stop at any point, a repeat finds what remains.
   */
  private deleteChatThread(
    rawThreadId: string,
    userId: string,
  ): Effect.Effect<DeleteContentEntityOutput, Error> {
    return Effect.gen({ self: this }, function* () {
      const threadId =
        typeof rawThreadId === "string" ? rawThreadId.trim() : "";
      if (!threadId) {
        return yield* Effect.fail(new Error("threadId is required"));
      }

      const storage = this.deps.storage.pageInteractions;
      const workflow = this.deps.pageInteractionsRuntimeWorkflow;
      const libraryRow = yield* Effect.promise(() =>
        storage.lookupUserLibraryRowByAnyId({
          userId,
          idOrContentId: threadId,
        }),
      );
      const candidateId =
        libraryRow?.content_id ??
        (isUuidString(threadId) ? threadId : undefined);
      if (!candidateId) return EMPTY_DELETE_RESULT;

      const entity = yield* Effect.promise(() =>
        storage.getStoredContentEntity({ contentEntityId: candidateId }),
      );

      if (entity && entity.type === "chatThread" && entity.user_id === userId) {
        const summarySelectorIds = yield* Effect.promise(() =>
          storage.getThreadSummarySelectorIds({ userId, threadId: entity.id }),
        );
        for (const content of [
          { contentIds: summarySelectorIds, type: "selector" as const },
          { contentIds: [entity.id], type: "chatThread" as const },
        ]) {
          yield* Effect.promise(() =>
            storage.deleteUserLibraryLinksForContentIds({
              userId,
              contentIds: content.contentIds,
            }),
          );
          yield* Effect.promise(() =>
            storage.deleteUserOwnedContentEntityRows({ userId, ...content }),
          );
        }

        yield* Effect.forEach(
          [entity.id, ...summarySelectorIds],
          (contentId) =>
            Effect.promise(() =>
              workflow.deleteSearchContentPoints({
                deps: this.deps,
                contentId,
              }),
            ),
          { concurrency: "unbounded", discard: true },
        );

        return {
          deletedAnnotationContentIds: [],
          deletedSelectorContentIds: summarySelectorIds,
          deletedPageContentIds: [],
          deletedChatThreadContentIds: [entity.id],
        };
      }

      if (libraryRow && (!entity || entity.type === "chatThread")) {
        yield* Effect.promise(() =>
          storage.deleteUserLibraryLinksForContentIds({
            userId,
            contentIds: [candidateId],
          }),
        );
        yield* Effect.promise(() =>
          workflow.syncSearchContentUserIds({
            deps: this.deps,
            contentId: candidateId,
          }),
        );
      }

      return EMPTY_DELETE_RESULT;
    });
  }
}
