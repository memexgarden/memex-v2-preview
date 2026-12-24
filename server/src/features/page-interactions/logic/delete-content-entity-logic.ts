import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  DeleteContentEntityInput,
  DeleteContentEntityOutput,
} from "@app/common/features/page-interactions/handlers/types";
import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { PageInteractionsRuntimeWorkflow } from "~/features/core/handlers/page-interactions-workflow-types";

const LOOKUP_BATCH_SIZE = 100;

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

function requireId(rawId: string, name: string): Effect.Effect<string, Error> {
  const id = typeof rawId === "string" ? rawId.trim() : "";
  return id
    ? Effect.succeed(id)
    : Effect.fail(new Error(`${name} is required`));
}

export class DeleteContentEntityLogic extends Logic<
  DeleteContentEntityDeps,
  Record<string, never>
> {
  constructor(deps: DeleteContentEntityDeps) {
    super({ deps, initialState: {} });
  }

  execute({
    input,
    userId,
  }: {
    input: DeleteContentEntityInput;
    userId: string | null;
  }): Effect.Effect<DeleteContentEntityOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!userId) {
        return yield* Effect.fail(new Error("Authentication required"));
      }
      if (!input || typeof input !== "object") {
        return yield* Effect.fail(
          new Error("Invalid delete content entity payload"),
        );
      }

      switch (input.kind) {
        case "page":
          return yield* this.deletePage(input.pageId, userId);
        case "annotation":
          return yield* this.deleteAnnotation(input.annotationId, userId);
        case "selector":
          return yield* this.deleteSelector(input.selectorId, userId);
        case "chatThread":
          return yield* this.deleteChatThread(input.threadId, userId);
        default:
          return yield* Effect.fail(
            new Error("Unsupported delete content entity kind"),
          );
      }
    });
  }

  private deletePage(
    rawPageId: string,
    userId: string,
  ): Effect.Effect<DeleteContentEntityOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const pageId = yield* requireId(rawPageId, "pageId");
      const storage = this.deps.storage.pageInteractions;
      const libraryRow = yield* Effect.promise(() =>
        storage.lookupUserLibraryRowByAnyId({ userId, idOrContentId: pageId }),
      );
      const noteIds = libraryRow
        ? yield* this.findNoteIds(libraryRow.content_id, userId)
        : [];
      const result = yield* this.deleteWithIndexSelectors(
        noteIds,
        Effect.promise(() =>
          storage.deletePageForUser(pageId, { user_id: userId }),
        ),
      );

      const { pageContentId } = result;
      const deletedEntityIds = new Set([
        ...result.deletedAnnotationContentIds,
        ...result.deletedSelectorContentIds,
        ...result.deletedPageContentIds,
      ]);
      yield* Effect.all(
        [
          this.deleteSearchPoints([...deletedEntityIds]),
          pageContentId && !deletedEntityIds.has(pageContentId)
            ? this.syncSearchUserIds(pageContentId)
            : Effect.void,
        ],
        { concurrency: "unbounded", discard: true },
      );

      return result;
    });
  }

  private deleteAnnotation(
    rawAnnotationId: string,
    userId: string,
  ): Effect.Effect<DeleteContentEntityOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const annotationId = yield* requireId(rawAnnotationId, "annotationId");
      const { contentId, entity, isInLibrary } = yield* this.findContent(
        annotationId,
        userId,
      );
      if (!contentId) return EMPTY_DELETE_RESULT;

      if (entity?.type === "annotation" && entity.user_id === userId) {
        const storage = this.deps.storage.pageInteractions;
        const referencedSelectorIds = yield* Effect.promise(() =>
          storage.getUserOwnedSelectorIdsReferencedByAnnotation({
            annotationContentId: contentId,
            userId,
          }),
        );
        yield* this.deleteWithIndexSelectors(
          [contentId],
          Effect.promise(() =>
            storage.deleteAnnotationByContentId(contentId, { user_id: userId }),
          ),
        );

        const remainingSelectorIds = new Set(
          referencedSelectorIds.length > 0
            ? (yield* storage.listContentEntityLookupRows(
                referencedSelectorIds,
              )).map((row) => row.id)
            : [],
        );
        const deletedSelectorContentIds = referencedSelectorIds.filter(
          (selectorId) => !remainingSelectorIds.has(selectorId),
        );
        yield* this.deleteSearchPoints([
          contentId,
          ...deletedSelectorContentIds,
        ]);

        return {
          deletedAnnotationContentIds: [contentId],
          deletedSelectorContentIds,
          deletedPageContentIds: [],
        };
      }

      if (isInLibrary) yield* this.removeFromLibrary(contentId, userId);
      return EMPTY_DELETE_RESULT;
    });
  }

  private deleteSelector(
    rawSelectorId: string,
    userId: string,
  ): Effect.Effect<DeleteContentEntityOutput, Error> {
    return Effect.gen({ self: this }, function* () {
      const selectorId = yield* requireId(rawSelectorId, "selectorId");
      const { contentId, entity, isInLibrary } = yield* this.findContent(
        selectorId,
        userId,
      );
      if (!contentId) return EMPTY_DELETE_RESULT;

      if (entity?.type === "selector" && entity.user_id === userId) {
        yield* Effect.promise(() =>
          this.deps.storage.pageInteractions.deleteSelectorByContentId(
            contentId,
            { user_id: userId },
          ),
        );
        yield* this.deleteSearchPoints([contentId]);
        return {
          deletedAnnotationContentIds: [],
          deletedSelectorContentIds: [contentId],
          deletedPageContentIds: [],
        };
      }

      if (isInLibrary) yield* this.removeFromLibrary(contentId, userId);
      return EMPTY_DELETE_RESULT;
    });
  }

  /**
   * Only the links of the thread lead to its summary selectors. So the
   * selectors go first, and the foreign keys delete the links with the
   * content rows. After a stop at any point, a repeat finds what remains.
   */
  private deleteChatThread(
    rawThreadId: string,
    userId: string,
  ): Effect.Effect<DeleteContentEntityOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const threadId = yield* requireId(rawThreadId, "threadId");
      const { contentId, entity, isInLibrary } = yield* this.findContent(
        threadId,
        userId,
      );
      if (!contentId) return EMPTY_DELETE_RESULT;

      if (entity?.type === "chatThread" && entity.user_id === userId) {
        const storage = this.deps.storage.pageInteractions;
        const summarySelectorIds = yield* Effect.promise(() =>
          storage.getThreadSummarySelectorIds({ userId, threadId: contentId }),
        );
        const deleteRows = Effect.gen(function* () {
          for (const content of [
            { contentIds: summarySelectorIds, type: "selector" as const },
            { contentIds: [contentId], type: "chatThread" as const },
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
        });
        yield* this.deleteWithIndexSelectors([contentId], deleteRows);
        yield* this.deleteSearchPoints([contentId, ...summarySelectorIds]);

        return {
          deletedAnnotationContentIds: [],
          deletedSelectorContentIds: summarySelectorIds,
          deletedPageContentIds: [],
          deletedChatThreadContentIds: [contentId],
        };
      }

      if (isInLibrary && (!entity || entity.type === "chatThread")) {
        yield* this.removeFromLibrary(contentId, userId);
      }
      return EMPTY_DELETE_RESULT;
    });
  }

  /**
   * Deletes content rows and the selectors that indexing made from their text.
   * The selectors go first, while a repeat still finds the content. The second
   * cleanup removes what an indexing job wrote in between. Later jobs cannot
   * write, because the foreign key refuses a link to deleted content.
   */
  private deleteWithIndexSelectors<Result>(
    contentIds: string[],
    deleteRows: Effect.Effect<Result>,
  ): Effect.Effect<Result, unknown> {
    return Effect.gen({ self: this }, function* () {
      const rows = yield* this.lookUpContent(contentIds);
      const externalIds = [
        ...contentIds,
        ...rows.flatMap((row) => row.external_id?.trim() || []),
      ];
      const deleteSelectors = Effect.promise(() =>
        this.deps.storage.search.deleteContentIndexSelectors({
          contentIds,
          externalIds,
        }),
      );
      yield* deleteSelectors;
      const result = yield* deleteRows;
      yield* deleteSelectors;
      return result;
    });
  }

  /** The notes that go with the page when the user deletes it. */
  private findNoteIds(pageContentId: string, userId: string) {
    return Effect.promise(() =>
      this.deps.storage.search.getRelationshipSources(pageContentId),
    ).pipe(
      Effect.flatMap((sourceIds) => this.lookUpContent(sourceIds)),
      Effect.map((rows) =>
        rows
          .filter((row) => row.type === "annotation" && row.user_id === userId)
          .map((row) => row.id),
      ),
    );
  }

  private lookUpContent(contentIds: string[]) {
    return Effect.forEach(
      chunkArray([...new Set(contentIds)], LOOKUP_BATCH_SIZE),
      (ids) =>
        this.deps.storage.pageInteractions.listContentEntityLookupRows(ids),
    ).pipe(Effect.map((batches) => batches.flat()));
  }

  private findContent(id: string, userId: string) {
    const storage = this.deps.storage.pageInteractions;
    return Effect.gen(function* () {
      const libraryRow = yield* Effect.promise(() =>
        storage.lookupUserLibraryRowByAnyId({ userId, idOrContentId: id }),
      );
      const contentId =
        libraryRow?.content_id ?? (isUuidString(id) ? id : undefined);
      const entity = contentId
        ? yield* Effect.promise(() =>
            storage.getStoredContentEntity({ contentEntityId: contentId }),
          )
        : null;
      return { contentId, entity, isInLibrary: Boolean(libraryRow) };
    });
  }

  private removeFromLibrary(
    contentId: string,
    userId: string,
  ): Effect.Effect<void> {
    return Effect.promise(() =>
      this.deps.storage.pageInteractions.deleteUserLibraryLinksForContentIds({
        userId,
        contentIds: [contentId],
      }),
    ).pipe(Effect.andThen(this.syncSearchUserIds(contentId)));
  }

  private deleteSearchPoints(contentIds: string[]): Effect.Effect<void> {
    return Effect.forEach(
      contentIds,
      (contentId) =>
        Effect.promise(() =>
          this.deps.pageInteractionsRuntimeWorkflow.deleteSearchContentPoints({
            deps: this.deps,
            contentId,
          }),
        ),
      { concurrency: "unbounded", discard: true },
    );
  }

  private syncSearchUserIds(contentId: string): Effect.Effect<void> {
    return Effect.promise(() =>
      this.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
        deps: this.deps,
        contentId,
      }),
    );
  }
}
