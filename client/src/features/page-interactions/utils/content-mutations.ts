import { assertUserCanWrite } from "@app/common/features/demo-mode/read-only-error";
import type {
  AddNoteToContentInput,
  AddNoteToContentOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { requireCurrentUserId } from "./require-current-user-id";

export async function addNoteToContent(
  ctx: OperationContext,
  params: AddNoteToContentInput,
): Promise<AddNoteToContentOutput> {
  return ctx.deps.services.cloudFunctions.callFunction(
    "add-note-to-content",
    params,
  );
}

export async function patchContentEntityMetadata(
  ctx: OperationContext,
  params: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  },
): Promise<void> {
  await requireCurrentUserId(ctx.deps);
  await ctx.deps.services.cloudFunctions.callFunction(
    "patch-content-entity-metadata",
    params,
  );
}

export async function updateAnnotation(
  ctx: OperationContext,
  {
    annotationContentId,
    updates,
  }: {
    annotationContentId: string;
    updates: Partial<Omit<AnnotationEntity, "created_at" | "updated_at">>;
  },
): Promise<void> {
  const annotationEntity =
    await ctx.deps.storage.pageInteractions.updateAnnotationEntity(
      annotationContentId,
      updates as AnnotationEntity,
    );

  ctx.events.emitDetached({
    type: "entityUpdated",
    entity: {
      ...annotationEntity,
    } as AnnotationEntity,
  });
}

export async function indexAnnotation(
  ctx: OperationContext,
  {
    annotationContentId,
  }: {
    annotationContentId: string;
  },
): Promise<void> {
  await ctx.deps.services.cloudFunctions.callFunction("index-content", {
    content_entity_id: annotationContentId,
    force: true,
  });
}

async function saveExistingContentToUserLibrary(
  ctx: OperationContext,
  params: {
    userId: string;
    contentId: string;
  },
): Promise<ContentEntity> {
  try {
    const { libraryId } = await ctx.deps.services.cloudFunctions.callFunction(
      "save-user-library-entry",
      {
        contentEntityId: params.contentId,
      },
    );
    const [updatedEntity] =
      await ctx.deps.storage.pageInteractions.getContentEntitiesByIds(
        [params.contentId],
        { user_id: params.userId },
      );
    if (!updatedEntity) {
      throw new Error(
        `Content entity not found for library entry ${libraryId}`,
      );
    }
    const entity = normalizeContentEntityForClient(updatedEntity);

    ctx.events.emitDetached({
      type: "entityUpdated",
      entity,
    });

    return entity;
  } catch (error) {
    ctx.deps.services.errorHandling.captureError(error, {
      context: "page-interactions:save-user-library-entry",
      errorClass: "red",
    });
    throw error;
  }
}

export async function saveContentEntityToUserLibrary(
  ctx: OperationContext,
  params: {
    contentId: string;
  },
): Promise<ContentEntity> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    throw new Error("User ID is required");
  }

  assertUserCanWrite(userId);

  return saveExistingContentToUserLibrary(ctx, {
    userId,
    contentId: params.contentId,
  });
}

export async function deleteAnnotation(
  ctx: OperationContext,
  {
    annotationContentId,
  }: {
    annotationContentId: string;
  },
): Promise<void> {
  await requireCurrentUserId(ctx.deps);
  await ctx.deps.services.cloudFunctions.callFunction("delete-content-entity", {
    kind: "annotation",
    annotationId: annotationContentId,
  });
  ctx.events.emitDetached({
    type: "entityDeleted",
    entityId: annotationContentId,
  });
}

export async function deleteSelector(
  ctx: OperationContext,
  {
    selectorContentId,
  }: {
    selectorContentId: string;
  },
): Promise<void> {
  await requireCurrentUserId(ctx.deps);
  await ctx.deps.services.cloudFunctions.callFunction("delete-content-entity", {
    kind: "selector",
    selectorId: selectorContentId,
  });
  ctx.events.emitDetached({
    type: "entityDeleted",
    entityId: selectorContentId,
  });
}

export async function deletePage(
  ctx: OperationContext,
  { pageId }: { pageId: string },
): Promise<void> {
  await requireCurrentUserId(ctx.deps);
  const deletedPage = await ctx.deps.services.cloudFunctions.callFunction(
    "delete-content-entity",
    {
      kind: "page",
      pageId,
    },
  );

  for (const annotationId of deletedPage.deletedAnnotationContentIds) {
    ctx.events.emitDetached({
      type: "entityDeleted",
      entityId: annotationId,
    });
  }
  for (const selectorId of deletedPage.deletedSelectorContentIds) {
    ctx.events.emitDetached({
      type: "entityDeleted",
      entityId: selectorId,
    });
  }
  ctx.events.emitDetached({ type: "entityDeleted", entityId: pageId });
}

export async function setAnnotationPrivate(
  ctx: OperationContext,
  params: {
    annotationId: string;
    isPrivate: boolean;
  },
): Promise<void> {
  await requireCurrentUserId(ctx.deps);
  await ctx.deps.services.cloudFunctions.callFunction(
    "set-annotation-private",
    params,
  );
}
