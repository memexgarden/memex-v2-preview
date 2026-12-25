import { trackAccount } from "@/features/core/utils/track-account";
import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  AnnotationCapability,
  PluginRegistry,
} from "@embedpdf/react-pdf-viewer";
import type { Command } from "@embedpdf/plugin-commands";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type {
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfImageSelection,
} from "./pdf-renderer-types";
import {
  PDF_MEMEX_SELECTION_COMMAND_IDS,
  PDF_MEMEX_SELECTION_ICONS,
} from "./embedpdf-selection-menu-items";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";
import { getSelectedMemexPdfSelectorIds } from "./embedpdf-selector-ids";
import {
  doesEmbedPdfNoteOnlyContainSelectedSelectorReferences,
  doSelectedEmbedPdfAnnotationsBelongToCurrentUserNotes,
  getCurrentUserNotesForEmbedPdfSelector,
  getEmbedPdfNotesForSelector,
  isCurrentUserNote,
  removeEmbedPdfSelectorReferencesFromNote,
} from "./embedpdf-selector-notes";
import {
  getSelectedPendingEmbedPdfAnnotation,
  getSelectedPendingEmbedPdfImageAnnotation,
  hasSelectedEmbedPdfAnnotations,
} from "./embedpdf-selected-annotation";
import { reportPdfViewerError } from "./pdf-viewer-error-report";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** Removes the selected highlights from the user's own notes. */
export function createEmbedPdfDeleteSelectionCommand(params: {
  confirmAction: (message: string) => Promise<boolean>;
  registry: PluginRegistry | null;
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  pendingPdfImageSelectionsRef?: PdfRendererRef<
    Map<string, PendingEmbedPdfImageSelection>
  >;
}): Command {
  return {
    id: PDF_MEMEX_SELECTION_COMMAND_IDS.delete,
    label: "Delete",
    icon: PDF_MEMEX_SELECTION_ICONS.delete,
    action: ({ documentId }) => {
      const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        "annotation",
      );
      if (!annotation) {
        return;
      }

      const selectedSelectorIds = getSelectedMemexPdfSelectorIds({
        annotation: annotation.forDocument(documentId),
        contentEntities: params.context.globalLogic.state.contentEntities,
      });
      const currentUserNotes = new Map<
        AnnotationEntity["id"],
        { note: AnnotationEntity; selectorIds: Set<string> }
      >();
      for (const selectorId of selectedSelectorIds) {
        for (const note of getCurrentUserNotesForEmbedPdfSelector({
          selectorId,
          context: params.context,
        })) {
          const existing = currentUserNotes.get(note.id);
          if (existing) {
            existing.selectorIds.add(selectorId);
          } else {
            currentUserNotes.set(note.id, {
              note,
              selectorIds: new Set([selectorId]),
            });
          }
        }
      }
      if (currentUserNotes.size === 0) {
        return;
      }

      const isSharedWithOtherNotes = selectedSelectorIds.some((selectorId) =>
        getEmbedPdfNotesForSelector({
          selectorId,
          context: params.context,
        }).some(
          (note) =>
            !isCurrentUserNote({
              annotation: note,
              context: params.context,
            }),
        ),
      );
      const isSameAccount = trackAccount(
        () => params.context.globalLogic.state,
      );
      void runBoundaryEffect(
        Effect.gen(function* () {
          if (
            isSharedWithOtherNotes &&
            !(yield* attempt(() =>
              params.confirmAction(
                "This highlight is also used in other notes. It will be kept and removed from your own notes.",
              ),
            ))
          ) {
            return;
          }
          // The confirmation can stay open while another account signs in.
          if (!isSameAccount()) return;
          const contentEntities =
            params.context.globalLogic.state.contentEntities;
          yield* Effect.forEach(
            currentUserNotes.values(),
            ({ note, selectorIds }) =>
              attempt(async () => {
                if (
                  doesEmbedPdfNoteOnlyContainSelectedSelectorReferences({
                    note: note.content,
                    selectorIds,
                  })
                ) {
                  return params.context.globalLogic.deleteAnnotation(note.id);
                }

                const targetSelector = [...selectorIds]
                  .map((selectorId) => contentEntities[selectorId])
                  .find((entity) => entity?.type === "selector");
                if (!targetSelector) {
                  throw new Error(
                    "Selected PDF highlight could not be resolved",
                  );
                }

                return params.context.globalLogic.saveNoteToPage(
                  removeEmbedPdfSelectorReferencesFromNote({
                    note: note.content,
                    selectorIds,
                  }),
                  targetSelector.target_id,
                  note.id,
                  true,
                  { excludedReferenceIds: [...selectorIds] },
                );
              }),
            { concurrency: "unbounded", discard: true },
          );
          if (!isSameAccount()) return;

          for (const selectorId of selectedSelectorIds) {
            if (
              getEmbedPdfNotesForSelector({
                selectorId,
                context: params.context,
              }).length === 0
            ) {
              params.context.events.emitDetached({
                type: "removeHighlight",
                contentId: selectorId,
              });
            }
          }
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              const error = Cause.squash(cause);
              reportPdfViewerError({
                context: params.context,
                error,
                operation: "pdf-viewer:remove-highlight-from-notes",
                message:
                  "Failed to remove PDF highlight from your notes: " +
                  (error as Error).message,
                isSameAccount,
              });
            }),
          ),
        ),
      );
    },
    visible: ({ documentId }) => {
      const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        "annotation",
      );
      if (!annotation) {
        return false;
      }

      const annotationScope = annotation.forDocument(documentId);
      const pendingAnnotation =
        getSelectedPendingEmbedPdfImageAnnotation({
          annotation: annotationScope,
          contentEntities: {
            ...params.context.globalLogic.state.contentEntities,
            ...params.context.globalLogic.state.contentEntities,
          },
        }) ??
        getSelectedPendingEmbedPdfAnnotation({
          annotation: annotationScope,
          pendingSelections: params.pendingPdfImageSelectionsRef?.current,
        });
      if (pendingAnnotation) {
        return false;
      }

      return (
        hasSelectedEmbedPdfAnnotations({
          annotation: annotationScope,
        }) &&
        doSelectedEmbedPdfAnnotationsBelongToCurrentUserNotes({
          annotation: annotationScope,
          context: params.context,
        })
      );
    },
  };
}
