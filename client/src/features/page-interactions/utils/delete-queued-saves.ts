import { Cause, Effect, Exit } from "effect";
import { isRejectedCloudRequest } from "@/features/core/utils/is-rejected-cloud-request";
import type { QueuedSaveRequest } from "@/features/save-outbox/storage/types";
import type { DeleteContentEntityOutput } from "@app/common/features/page-interactions/handlers/types";
import type { PageInteractionsBackgroundDeps } from "./operation-context";
import {
  clearSavedAnnotation,
  reportFailure,
  withAnnotationWrite,
} from "./save-outbox";

type Deps = PageInteractionsBackgroundDeps;
type Send = Effect.Effect<DeleteContentEntityOutput, unknown>;

function annotationIdOf({ payload }: QueuedSaveRequest) {
  return "data" in payload && "id" in payload.data
    ? payload.data.id
    : undefined;
}

function refersTo({ payload }: QueuedSaveRequest, contentId: string) {
  return (
    "relatedContentIds" in payload &&
    Boolean(payload.relatedContentIds?.includes(contentId))
  );
}

/**
 * Removes the queued saves before the delete is sent. They come back if the
 * delete was not sent or the server refused it. After a lost answer they stay
 * away, because the delete can have worked.
 */
function sendWithoutQueuedSaves(
  deps: Deps,
  { rows, send }: { rows: QueuedSaveRequest[]; send: Send },
) {
  const outbox = deps.storage.saveOutbox;
  const removed = new Map<string | undefined, QueuedSaveRequest>();
  const restore = Effect.suspend(() =>
    Effect.forEach(removed.values(), (row) =>
      outbox.enqueueSaveRequest({ ...row, now: row.createdAt }),
    ),
  ).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        reportFailure(deps, "page-interactions:restore-queued-saves", error),
      ),
    ),
  );
  return Effect.gen(function* () {
    // The oldest save of a note goes first, so the map keeps the newest one.
    yield* Effect.forEach(rows.toReversed(), (row) =>
      Effect.gen(function* () {
        const annotationId = annotationIdOf(row);
        removed.delete(annotationId);
        yield* outbox.deleteSaveRequest(row.id, true);
        removed.set(annotationId, row);
      }),
    ).pipe(Effect.tapError(() => restore));
    return yield* send.pipe(
      Effect.tapError((error) =>
        isRejectedCloudRequest(error) ? restore : Effect.void,
      ),
    );
  });
}

function removeDrafts(
  deps: Deps,
  params: { userId: string; annotationIds: string[]; pageId?: string },
) {
  return Effect.gen(function* () {
    // The note is gone on the server, so a draft error must not fail the delete.
    const removed = yield* Effect.exit(
      deps.annotationBackups.removeDeletedDrafts(params),
    );
    if (Exit.isFailure(removed))
      reportFailure(
        deps,
        "page-interactions:clear-deleted-drafts",
        Cause.squash(removed.cause),
      );
  });
}

/** Deletes a note so that no queued save or draft can bring it back. */
export function deleteNoteAndQueuedSaves(
  deps: Deps,
  params: { userId: string; annotationId: string; send: Send },
) {
  const { userId, annotationId, send } = params;
  return withAnnotationWrite(deps, { userId, annotationId }, (rows) =>
    Effect.gen(function* () {
      const result = yield* sendWithoutQueuedSaves(deps, { rows, send });
      yield* removeDrafts(deps, { userId, annotationIds: [annotationId] });
      return result;
    }),
  );
}

/** Deletes a page so that no queued save or draft of its notes can come back. */
export function deletePageAndQueuedSaves(
  deps: Deps,
  params: { userId: string; pageId: string; send: Send },
) {
  const { userId, pageId, send } = params;
  const list = () =>
    deps.storage.saveOutbox.listAnnotationRequests({
      userId,
      publicOrigin: deps.services.runtimeConfig.publicOrigin,
    });
  const deletePage = Effect.gen(function* () {
    const rows = yield* list();
    const ofPage = rows.filter((row) => refersTo(row, pageId));
    const result = yield* sendWithoutQueuedSaves(deps, { rows: ofPage, send });
    const deletedIds = new Set(result.deletedAnnotationContentIds);
    for (const row of rows) {
      const id = annotationIdOf(row);
      if (id !== undefined && deletedIds.has(id) && !ofPage.includes(row))
        yield* clearSavedAnnotation(deps, row.id);
    }
    const queuedIds = ofPage.flatMap((row) => annotationIdOf(row) ?? []);
    yield* removeDrafts(deps, {
      userId,
      pageId,
      annotationIds: [...deletedIds, ...queuedIds],
    });
    return result;
  });
  return Effect.gen(function* () {
    // Only the server knows all notes of the page, so no queued note may be
    // replayed until it answers. The sorted order prevents a deadlock.
    const ids = new Set(
      (yield* list()).flatMap((row) => annotationIdOf(row) ?? []),
    );
    return yield* [...ids]
      .sort()
      .reduce<Send>(
        (work, annotationId) =>
          withAnnotationWrite(deps, { userId, annotationId }, () => work),
        deletePage,
      );
  });
}
