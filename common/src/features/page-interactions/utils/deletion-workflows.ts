import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";

export type DeletePageWorkflowResult = {
  pageContentId?: string;
  deletedAnnotationContentIds: string[];
  deletedSelectorContentIds: string[];
  deletedPageContentIds: string[];
};

export interface PageInteractionsDeletionPersistence {
  resolveContentEntityIdForUser(params: {
    userId: string;
    idOrContentId: string;
  }): Promise<string | undefined>;
  lookupUserLibraryRowByAnyId(params: {
    userId: string;
    idOrContentId: string;
  }): Promise<{ id: string; content_id: string } | null>;
  getUserOwnedAnnotationIdsForPage(params: {
    pageContentId: string;
    userId: string;
  }): Promise<string[]>;
  getUserOwnedSelectorIdsForDeletedAnnotations(params: {
    annotationContentIds: string[];
    userId: string;
  }): Promise<string[]>;
  deleteUserLibraryLinksForContentIds(params: {
    userId: string;
    contentIds: string[];
  }): Promise<void>;
  deleteUserOwnedContentEntityRows(params: {
    userId: string;
    contentIds: string[];
    type: ContentEntity["type"];
  }): Promise<void>;
  deletePageContentAndLibraryLink(params: {
    pageContentId: string;
    userId: string;
  }): Promise<string[]>;
}

function deleteOwnedContent(
  params: {
    userId: string;
    contentIds: string[];
    type: "annotation" | "selector";
  },
  persistence: PageInteractionsDeletionPersistence,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    yield* Effect.promise(() =>
      persistence.deleteUserLibraryLinksForContentIds(params),
    );
    yield* Effect.promise(() =>
      persistence.deleteUserOwnedContentEntityRows(params),
    );
  });
}

/**
 * Deletes annotations and the selectors that nothing else uses. Returns the
 * IDs of the selectors.
 *
 * Only the relationships of the annotations lead to the selectors. So the
 * selectors go first, and the foreign keys delete the relationships with the
 * content rows. After a stop at any point, a repeat finds what remains.
 */
function deleteAnnotationsWithSelectors(
  params: { annotationContentIds: string[]; userId: string },
  persistence: PageInteractionsDeletionPersistence,
): Effect.Effect<string[]> {
  const { annotationContentIds, userId } = params;
  return Effect.gen(function* () {
    const selectorContentIds = yield* Effect.promise(() =>
      persistence.getUserOwnedSelectorIdsForDeletedAnnotations(params),
    );
    yield* deleteOwnedContent(
      { userId, contentIds: selectorContentIds, type: "selector" },
      persistence,
    );
    yield* deleteOwnedContent(
      { userId, contentIds: annotationContentIds, type: "annotation" },
      persistence,
    );
    return selectorContentIds;
  });
}

export function deleteAnnotationsForPageWorkflow(
  params: { pageId: string; userId: string },
  persistence: PageInteractionsDeletionPersistence,
): Effect.Effect<{ ids: string[] }> {
  const { pageId, userId } = params;
  return Effect.gen(function* () {
    const pageContentId = yield* Effect.promise(() =>
      persistence.resolveContentEntityIdForUser({
        userId,
        idOrContentId: pageId,
      }),
    );
    if (!pageContentId) return { ids: [] };

    const annotationContentIds = yield* Effect.promise(() =>
      persistence.getUserOwnedAnnotationIdsForPage({ pageContentId, userId }),
    );
    yield* deleteAnnotationsWithSelectors(
      { annotationContentIds, userId },
      persistence,
    );
    return { ids: annotationContentIds };
  });
}

export function deletePageForUserWorkflow(
  params: { pageId: string; userId: string },
  persistence: PageInteractionsDeletionPersistence,
): Effect.Effect<DeletePageWorkflowResult> {
  const { pageId, userId } = params;
  return Effect.gen(function* () {
    const libraryRow = yield* Effect.promise(() =>
      persistence.lookupUserLibraryRowByAnyId({
        userId,
        idOrContentId: pageId,
      }),
    );
    if (!libraryRow) {
      return {
        deletedAnnotationContentIds: [],
        deletedSelectorContentIds: [],
        deletedPageContentIds: [],
      };
    }

    const pageContentId = libraryRow.content_id;
    const annotationContentIds = yield* Effect.promise(() =>
      persistence.getUserOwnedAnnotationIdsForPage({ pageContentId, userId }),
    );
    const selectorContentIds = yield* deleteAnnotationsWithSelectors(
      { annotationContentIds, userId },
      persistence,
    );
    const deletedPageContentIds = yield* Effect.promise(() =>
      persistence.deletePageContentAndLibraryLink({ pageContentId, userId }),
    );

    return {
      pageContentId,
      deletedAnnotationContentIds: annotationContentIds,
      deletedSelectorContentIds: selectorContentIds,
      deletedPageContentIds,
    };
  });
}

export function deleteSelectorWorkflow(
  params: { selectorId: string; userId: string },
  persistence: PageInteractionsDeletionPersistence,
): Effect.Effect<void> {
  return deleteOwnedContent(
    {
      userId: params.userId,
      contentIds: [params.selectorId],
      type: "selector",
    },
    persistence,
  );
}

export function deleteAnnotationWorkflow(
  params: { annotationContentId: string; userId: string },
  persistence: PageInteractionsDeletionPersistence,
): Effect.Effect<void> {
  return Effect.asVoid(
    deleteAnnotationsWithSelectors(
      {
        annotationContentIds: [params.annotationContentId],
        userId: params.userId,
      },
      persistence,
    ),
  );
}
