import { Effect, Result } from "effect";
import {
  getContentEntityReferenceIds,
  type AnnotationEntity,
} from "@app/common/features/page-interactions/types";
import {
  buildAnnotationCopyText,
  buildAnnotationsHtmlExport,
  buildAnnotationsMarkdownExport,
  copyAnnotationExportToClipboard,
  type AnnotationExportFormat,
} from "@/features/core/utils/annotation-export";
import type { NotesListOperationCore } from "./notes-list-operation-core";

const EXPORT_COPIED_FEEDBACK_DURATION_MS = 2500;

/** Stops the timer that hides the copy feedback of the notes export. */
export function clearNotesExportCopiedFeedback(
  feedback: NotesListOperationCore["exportFeedback"],
): void {
  if (feedback.timeout == null) {
    return;
  }

  clearTimeout(feedback.timeout);
  feedback.timeout = null;
}

function showNotesExportCopiedFeedback(
  core: Pick<NotesListOperationCore, "setState" | "exportFeedback">,
): void {
  clearNotesExportCopiedFeedback(core.exportFeedback);
  core.setState({ isExportCopied: true });
  core.exportFeedback.timeout = setTimeout(() => {
    core.exportFeedback.timeout = null;
    core.setState({ isExportCopied: false });
  }, EXPORT_COPIED_FEEDBACK_DURATION_MS);
}

/**
 * Copies the text of the notes in the export format and shows the copy
 * feedback for a short time. The copy finishes also after the notes list
 * closes. Returns false when no note has text or the copy fails.
 */
export async function exportNotesListNotes(
  core: Pick<
    NotesListOperationCore,
    | "deps"
    | "getSignal"
    | "setState"
    | "executeTask"
    | "resolveContentEntity"
    | "exportQueue"
    | "exportFeedback"
  >,
  format: AnnotationExportFormat,
  notes: AnnotationEntity[],
): Promise<boolean> {
  const contentEntitiesById = core.deps.globalLogic.state.contentEntities;
  const referencesByContentEntityId =
    core.deps.globalLogic.state.referencesByContentEntityId;
  const userId = core.deps.globalLogic.state.user?.id;

  const blocks = notes
    .map((note) =>
      buildAnnotationCopyText({
        entity: note,
        runtimeConfig: core.deps.services.runtimeConfig,
        contentEntitiesById,
        relatedContentIds: getContentEntityReferenceIds(
          referencesByContentEntityId[note.id]?.contentEntityIds,
        ),
        userId,
        getParentEntity: (id) => core.resolveContentEntity(id) ?? undefined,
        getRelatedContentIds: (id) =>
          getContentEntityReferenceIds(
            referencesByContentEntityId[id]?.contentEntityIds,
          ),
      }),
    )
    .filter((block): block is string => block != null);

  const markdown = buildAnnotationsMarkdownExport(blocks);
  const html = buildAnnotationsHtmlExport(blocks);
  if (markdown == null || html == null) {
    return false;
  }

  let copied = false;
  await core.exportQueue.run(async () => {
    const copy = Effect.uninterruptible(
      Effect.gen(function* () {
        const result = yield* Effect.result(
          Effect.tryPromise({
            try: () =>
              copyAnnotationExportToClipboard({
                format,
                markdown,
                html,
                clipboardService: core.deps.services.clipboard,
              }),
            catch: (error) => error,
          }),
        );
        if (Result.isFailure(result)) {
          const error = result.failure;
          yield* Effect.promise(async () =>
            core.deps.services.logger.error("Error exporting notes", { error }),
          );
          return yield* Effect.fail(error);
        }
        copied = true;
        if (core.getSignal().aborted) return;
        showNotesExportCopiedFeedback(core);
      }),
    );
    if (core.getSignal().aborted) {
      await Effect.runPromise(Effect.ignore(copy));
      return;
    }
    await core.executeTask("exportNotes", () => copy);
  });
  return copied;
}
