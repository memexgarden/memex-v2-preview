import { Cause, Effect, Exit } from "effect";
import type { QueuedSaveRequest } from "@/features/save-outbox/storage/types";
import type { PageInteractionsBackgroundDeps } from "./operation-context";
import { reportFailure, withAnnotationWrite } from "./save-outbox";

function withPrivacy(
  row: QueuedSaveRequest,
  isPrivate: boolean,
): QueuedSaveRequest {
  if (row.functionName !== "save-content-entity" || !("data" in row.payload))
    return row;
  const data: Record<string, unknown> = { ...row.payload.data };
  if (isPrivate) data.private = true;
  else delete data.private;
  return {
    ...row,
    payload: { ...row.payload, data } as typeof row.payload,
  };
}

/**
 * Changes the privacy of a note, its queued save and its draft. Each save
 * replaces the stored privacy, so an older save could make the note public.
 */
export function setNotePrivacy(
  deps: PageInteractionsBackgroundDeps,
  params: {
    userId: string;
    annotationId: string;
    isPrivate: boolean;
    send: Effect.Effect<unknown, unknown>;
  },
) {
  const { userId, annotationId, isPrivate, send } = params;
  const queue = (row: QueuedSaveRequest) =>
    deps.storage.saveOutbox.enqueueSaveRequest({ ...row, now: row.createdAt });
  return withAnnotationWrite(deps, { userId, annotationId }, ([queued]) =>
    Effect.gen(function* () {
      if (queued) yield* queue(withPrivacy(queued, isPrivate));
      yield* send.pipe(
        Effect.tapError(() =>
          queued
            ? queue(queued).pipe(
                Effect.catchCause((cause) =>
                  Effect.sync(() =>
                    reportFailure(
                      deps,
                      "page-interactions:restore-queued-privacy",
                      Cause.squash(cause),
                    ),
                  ),
                ),
              )
            : Effect.void,
        ),
      );
      // The server has the new privacy, so a draft error must not fail it.
      const updated = yield* Effect.exit(
        deps.annotationBackups.setDraftPrivacy({
          userId,
          annotationId,
          isPrivate,
        }),
      );
      if (Exit.isFailure(updated))
        reportFailure(
          deps,
          "page-interactions:update-draft-privacy",
          Cause.squash(updated.cause),
        );
    }),
  );
}
