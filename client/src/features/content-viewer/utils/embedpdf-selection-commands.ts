import type {
  AnnotationCapability,
  PluginRegistry,
} from "@embedpdf/react-pdf-viewer";
import type { Command } from "@embedpdf/plugin-commands";
import type {
  ActiveEmbedPdfTextSelection,
  CachedEmbedPdfTextSelection,
  PdfDocumentRendererProps,
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfAnnotationAppearancePatch,
  PendingEmbedPdfImageSelection,
  PendingEmbedPdfNativeTextSelectionAction,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import {
  PDF_MEMEX_SELECTION_COMMAND_IDS,
  PDF_MEMEX_SELECTION_ICONS,
} from "./embedpdf-selection-menu-items";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";
import {
  getSelectedEmbedPdfAnnotation,
  getSelectedPendingEmbedPdfAnnotation,
  getSelectedPendingEmbedPdfImageAnnotation,
  hasSelectedEmbedPdfAnnotations,
} from "./embedpdf-selected-annotation";
import { saveSelectedEmbedPdfAnnotationAndOpenReference } from "./embedpdf-saved-selector";
import {
  createEmbedPdfHighlightForCurrentSelection,
  getEmbedPdfTextSelectionRequest,
} from "./embedpdf-text-selection";
import { createEmbedPdfDeleteSelectionCommand } from "./embedpdf-delete-selection-command";

export function createEmbedPdfMemexSelectionCommands(params: {
  confirmAction: (message: string) => Promise<boolean>;
  registry: PluginRegistry | null;
  containerRef: PdfRendererRef<HTMLDivElement | null>;
  context: Pick<
    PdfRendererContext,
    "bgModules" | "events" | "globalLogic" | "services"
  >;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  activeSelectionRef: PdfRendererRef<ActiveEmbedPdfTextSelection | null>;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
  pendingNativePdfTextSelectionActionRef: PdfRendererRef<PendingEmbedPdfNativeTextSelectionAction | null>;
  nativeAnnotationSavePromisesRef: PdfRendererRef<
    Map<string, Promise<PersistedEmbedPdfSelector | null>>
  >;
  pendingAnnotationAppearancePatchesRef?: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
  pendingPdfImageSelectionsRef?: PdfRendererRef<
    Map<string, PendingEmbedPdfImageSelection>
  >;
  onPdfAnnotationStyleMenuRequested?: () => void;
  getShiftKeyDown?: () => boolean;
}): Command[] {
  return [
    {
      id: PDF_MEMEX_SELECTION_COMMAND_IDS.highlight,
      label: "Highlight",
      icon: PDF_MEMEX_SELECTION_ICONS.highlight,
      action: ({ documentId }) => {
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
          params.registry,
          "annotation",
        );
        const pendingAnnotation = annotation
          ? (getSelectedPendingEmbedPdfImageAnnotation({
              annotation: annotation.forDocument(documentId),
              contentEntities: {
                ...params.context.globalLogic.state.contentEntities,
                ...params.context.globalLogic.state.contentEntities,
              },
            }) ??
            getSelectedPendingEmbedPdfAnnotation({
              annotation: annotation.forDocument(documentId),
              pendingSelections: params.pendingPdfImageSelectionsRef?.current,
            }))
          : null;
        if (pendingAnnotation) {
          void saveSelectedEmbedPdfAnnotationAndOpenReference({
            annotation: pendingAnnotation,
            documentId,
            registry: params.registry,
            container: params.containerRef.current,
            latestSelectionRef: params.latestSelectionRef,
            nativeAnnotationSavePromisesRef:
              params.nativeAnnotationSavePromisesRef,
            pendingAnnotationAppearancePatchesRef:
              params.pendingAnnotationAppearancePatchesRef,
            pendingPdfImageSelectionsRef: params.pendingPdfImageSelectionsRef,
            context: params.context,
            resolvedDocument: params.resolvedDocument,
            event: {},
          }).catch((error) => {
            params.context.services.logger.error(
              "Failed to save PDF annotation selector",
              { error },
            );
            params.context.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Failed to save PDF highlight",
            });
          });
          return;
        }

        const activeSelection = getEmbedPdfTextSelectionRequest({
          documentId,
          activeSelectionRef: params.activeSelectionRef,
          latestSelectionRef: params.latestSelectionRef,
        });
        if (!activeSelection) {
          return;
        }

        params.pendingNativePdfTextSelectionActionRef.current = null;
        if (
          !createEmbedPdfHighlightForCurrentSelection({
            registry: params.registry,
            documentId: activeSelection.documentId,
            latestSelectionRef: params.latestSelectionRef,
          })
        ) {
          params.context.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: "Failed to create PDF highlight",
          });
        }
      },
      visible: ({ documentId }) => {
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
          params.registry,
          "annotation",
        );
        if (annotation) {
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
            return true;
          }
        }
        if (
          annotation &&
          hasSelectedEmbedPdfAnnotations({
            annotation: annotation.forDocument(documentId),
          })
        ) {
          return false;
        }

        return (
          getEmbedPdfTextSelectionRequest({
            documentId,
            activeSelectionRef: params.activeSelectionRef,
            latestSelectionRef: params.latestSelectionRef,
          }) != null
        );
      },
    },
    {
      id: PDF_MEMEX_SELECTION_COMMAND_IDS.note,
      label: "Note",
      icon: PDF_MEMEX_SELECTION_ICONS.note,
      action: ({ documentId }) => {
        const shiftKey = params.getShiftKeyDown?.() === true;
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
          params.registry,
          "annotation",
        );
        const selectedAnnotation = annotation
          ? getSelectedEmbedPdfAnnotation(annotation.forDocument(documentId))
          : null;
        if (selectedAnnotation) {
          void saveSelectedEmbedPdfAnnotationAndOpenReference({
            annotation: selectedAnnotation,
            documentId,
            registry: params.registry,
            container: params.containerRef.current,
            latestSelectionRef: params.latestSelectionRef,
            nativeAnnotationSavePromisesRef:
              params.nativeAnnotationSavePromisesRef,
            pendingAnnotationAppearancePatchesRef:
              params.pendingAnnotationAppearancePatchesRef,
            pendingPdfImageSelectionsRef: params.pendingPdfImageSelectionsRef,
            context: params.context,
            resolvedDocument: params.resolvedDocument,
            event: {
              openEditor: true,
              ...(shiftKey ? { shiftKey } : {}),
            },
          }).catch((error) => {
            params.context.services.logger.error(
              "Failed to save PDF annotation selector",
              { error },
            );
            params.context.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Failed to save PDF highlight",
            });
          });
          return;
        }

        const activeSelection = getEmbedPdfTextSelectionRequest({
          documentId,
          activeSelectionRef: params.activeSelectionRef,
          latestSelectionRef: params.latestSelectionRef,
        });
        if (activeSelection) {
          params.pendingNativePdfTextSelectionActionRef.current = {
            selectionId: activeSelection.selectionId,
            documentId: activeSelection.documentId,
            openEditor: true,
            ...(shiftKey ? { shiftKey } : {}),
          };
          if (
            !createEmbedPdfHighlightForCurrentSelection({
              registry: params.registry,
              documentId: activeSelection.documentId,
              latestSelectionRef: params.latestSelectionRef,
            })
          ) {
            params.pendingNativePdfTextSelectionActionRef.current = null;
            params.context.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Failed to create PDF highlight",
            });
          }
          return;
        }
      },
      visible: ({ documentId }) => {
        if (
          getEmbedPdfTextSelectionRequest({
            documentId,
            activeSelectionRef: params.activeSelectionRef,
            latestSelectionRef: params.latestSelectionRef,
          }) != null
        ) {
          return true;
        }
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
          params.registry,
          "annotation",
        );
        return (
          !!annotation &&
          hasSelectedEmbedPdfAnnotations({
            annotation: annotation.forDocument(documentId),
          })
        );
      },
    },
    {
      id: PDF_MEMEX_SELECTION_COMMAND_IDS.ai,
      label: "Ask",
      icon: PDF_MEMEX_SELECTION_ICONS.ai,
      action: ({ documentId }) => {
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
          params.registry,
          "annotation",
        );
        const selectedAnnotation = annotation
          ? getSelectedEmbedPdfAnnotation(annotation.forDocument(documentId))
          : null;
        if (selectedAnnotation) {
          void saveSelectedEmbedPdfAnnotationAndOpenReference({
            annotation: selectedAnnotation,
            documentId,
            registry: params.registry,
            container: params.containerRef.current,
            latestSelectionRef: params.latestSelectionRef,
            nativeAnnotationSavePromisesRef:
              params.nativeAnnotationSavePromisesRef,
            pendingAnnotationAppearancePatchesRef:
              params.pendingAnnotationAppearancePatchesRef,
            pendingPdfImageSelectionsRef: params.pendingPdfImageSelectionsRef,
            context: params.context,
            resolvedDocument: params.resolvedDocument,
            event: {
              addToAi: true,
            },
          }).catch((error) => {
            params.context.services.logger.error(
              "Failed to save PDF annotation selector",
              { error },
            );
            params.context.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Failed to save PDF highlight",
            });
          });
          return;
        }

        const activeSelection = getEmbedPdfTextSelectionRequest({
          documentId,
          activeSelectionRef: params.activeSelectionRef,
          latestSelectionRef: params.latestSelectionRef,
        });
        if (activeSelection) {
          params.pendingNativePdfTextSelectionActionRef.current = {
            selectionId: activeSelection.selectionId,
            documentId: activeSelection.documentId,
            addToAi: true,
          };
          if (
            !createEmbedPdfHighlightForCurrentSelection({
              registry: params.registry,
              documentId: activeSelection.documentId,
              latestSelectionRef: params.latestSelectionRef,
            })
          ) {
            params.pendingNativePdfTextSelectionActionRef.current = null;
            params.context.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Failed to create PDF highlight",
            });
          }
        }
      },
      visible: ({ documentId }) => {
        if (
          getEmbedPdfTextSelectionRequest({
            documentId,
            activeSelectionRef: params.activeSelectionRef,
            latestSelectionRef: params.latestSelectionRef,
          }) != null
        ) {
          return true;
        }
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
          params.registry,
          "annotation",
        );
        return (
          !!annotation &&
          hasSelectedEmbedPdfAnnotations({
            annotation: annotation.forDocument(documentId),
          })
        );
      },
    },
    {
      id: PDF_MEMEX_SELECTION_COMMAND_IDS.style,
      label: "Style",
      icon: PDF_MEMEX_SELECTION_ICONS.style,
      action: ({ documentId }) => {
        const activeSelection = getEmbedPdfTextSelectionRequest({
          documentId,
          activeSelectionRef: params.activeSelectionRef,
          latestSelectionRef: params.latestSelectionRef,
        });
        if (activeSelection) {
          params.pendingNativePdfTextSelectionActionRef.current = null;
          if (
            !createEmbedPdfHighlightForCurrentSelection({
              registry: params.registry,
              documentId: activeSelection.documentId,
              latestSelectionRef: params.latestSelectionRef,
            })
          ) {
            params.context.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Failed to create PDF highlight",
            });
            return;
          }
        }

        params.onPdfAnnotationStyleMenuRequested?.();
      },
      visible: ({ documentId }) => {
        if (
          getEmbedPdfTextSelectionRequest({
            documentId,
            activeSelectionRef: params.activeSelectionRef,
            latestSelectionRef: params.latestSelectionRef,
          }) != null
        ) {
          return true;
        }
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
          params.registry,
          "annotation",
        );
        return (
          !!annotation &&
          hasSelectedEmbedPdfAnnotations({
            annotation: annotation.forDocument(documentId),
          })
        );
      },
    },
    createEmbedPdfDeleteSelectionCommand({
      confirmAction: params.confirmAction,
      registry: params.registry,
      context: params.context,
      pendingPdfImageSelectionsRef: params.pendingPdfImageSelectionsRef,
    }),
  ];
}
