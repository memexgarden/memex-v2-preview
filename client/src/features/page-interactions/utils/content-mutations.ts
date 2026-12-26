import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Cause, Effect } from "effect";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import type {
  AddNoteToContentInput,
  AddNoteToContentOutput,
  DeleteContentEntityInput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  deleteNoteAndQueuedSaves,
  deletePageAndQueuedSaves,
} from "./delete-queued-saves";
import { setNotePrivacy } from "./note-privacy";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import {
  requireCurrentUserId,
  requireWriteAccount,
} from "./require-current-user-id";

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

export function updateAnnotation(
  ctx: OperationContext,
  {
    annotationContentId,
    updates,
  }: {
    annotationContentId: string;
    updates: Partial<Omit<AnnotationEntity, "created_at" | "updated_at">>;
  },
): Promise<void> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const annotationEntity =
        yield* ctx.deps.storage.pageInteractions.updateAnnotationEntity(
          annotationContentId,
          updates as AnnotationEntity,
        );
      ctx.events.emitDetached({
        type: "entityUpdated",
        entity: { ...annotationEntity },
      });
    }),
  );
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

export function saveContentEntityToUserLibrary(
  ctx: OperationContext,
  { contentId, expectedUserId }: { contentId: string; expectedUserId?: string },
): Promise<ContentEntity> {
  const { services, storage } = ctx.deps;
  const request = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (error) => error });
  const saveForUser = (userId: string, accessToken: string) =>
    Effect.gen(function* () {
      const { libraryId } = yield* request(() =>
        services.cloudFunctions.callFunction(
          "save-user-library-entry",
          { contentEntityId: contentId },
          { accessToken },
        ),
      );
      const [savedEntity] = yield* request(() =>
        storage.pageInteractions.getContentEntitiesByIds([contentId], {
          user_id: userId,
        }),
      );
      if (!savedEntity) {
        return yield* Effect.fail(
          new Error(`Content entity not found for library entry ${libraryId}`),
        );
      }
      const entity = normalizeContentEntityForClient(savedEntity);
      ctx.events.emitDetached({ type: "entityUpdated", entity });
      return entity;
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          services.errorHandling.captureError(Cause.squash(cause), {
            context: "page-interactions:save-user-library-entry",
            errorClass: "red",
          }),
        ),
      ),
    );
  return runBoundaryEffect(
    Effect.gen(function* () {
      const { userId, accessToken } = yield* requireWriteAccount(
        ctx.deps,
        expectedUserId,
      );
      yield* Effect.try({
        try: () => assertUserCanWrite(userId),
        catch: (error) => error,
      });
      return yield* saveForUser(userId, accessToken);
    }),
  );
}

function sendDelete(
  ctx: OperationContext,
  input: DeleteContentEntityInput,
  accessToken: string,
) {
  return Effect.tryPromise({
    try: () =>
      ctx.deps.services.cloudFunctions.callFunction(
        "delete-content-entity",
        input,
        { accessToken },
      ),
    catch: (error) => error,
  });
}

export function deleteAnnotation(
  ctx: OperationContext,
  {
    annotationContentId,
    expectedUserId,
  }: {
    annotationContentId: string;
    expectedUserId?: string;
  },
): Promise<void> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const { userId, accessToken } = yield* requireWriteAccount(
        ctx.deps,
        expectedUserId,
      );
      yield* deleteNoteAndQueuedSaves(ctx.deps, {
        userId,
        annotationId: annotationContentId,
        send: sendDelete(
          ctx,
          { kind: "annotation", annotationId: annotationContentId },
          accessToken,
        ),
      });
      ctx.events.emitDetached({
        type: "entityDeleted",
        entityId: annotationContentId,
      });
    }),
  );
}

export function deleteSelector(
  ctx: OperationContext,
  {
    selectorContentId,
    expectedUserId,
  }: {
    selectorContentId: string;
    expectedUserId?: string;
  },
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const { accessToken } = yield* requireWriteAccount(
        ctx.deps,
        expectedUserId,
      );
      yield* sendDelete(
        ctx,
        { kind: "selector", selectorId: selectorContentId },
        accessToken,
      );
      ctx.events.emitDetached({
        type: "entityDeleted",
        entityId: selectorContentId,
      });
    }),
  );
}

export function deletePage(
  ctx: OperationContext,
  { pageId, expectedUserId }: { pageId: string; expectedUserId?: string },
): Promise<void> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const { userId, accessToken } = yield* requireWriteAccount(
        ctx.deps,
        expectedUserId,
      );
      const deleted = yield* deletePageAndQueuedSaves(ctx.deps, {
        userId,
        pageId,
        send: sendDelete(ctx, { kind: "page", pageId }, accessToken),
      });
      for (const entityId of [
        ...deleted.deletedAnnotationContentIds,
        ...deleted.deletedSelectorContentIds,
        pageId,
      ]) {
        ctx.events.emitDetached({ type: "entityDeleted", entityId });
      }
    }),
  );
}

export function setAnnotationPrivate(
  ctx: OperationContext,
  {
    expectedUserId,
    ...params
  }: {
    annotationId: string;
    isPrivate: boolean;
    expectedUserId?: string;
  },
): Promise<void> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const { userId, accessToken } = yield* requireWriteAccount(
        ctx.deps,
        expectedUserId,
      );
      yield* setNotePrivacy(ctx.deps, {
        ...params,
        userId,
        send: Effect.tryPromise({
          try: () =>
            ctx.deps.services.cloudFunctions.callFunction(
              "set-annotation-private",
              params,
              { accessToken },
            ),
          catch: (error) => error,
        }),
      });
    }),
  );
}
