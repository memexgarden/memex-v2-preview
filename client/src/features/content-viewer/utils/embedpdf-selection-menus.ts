import type { PluginRegistry, UICapability } from "@embedpdf/react-pdf-viewer";
import type { CommandsCapability } from "@embedpdf/plugin-commands";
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
import { getEmbedPdfCapability } from "./embedpdf-capabilities";
import { createEmbedPdfMemexSelectionCommands } from "./embedpdf-selection-commands";
import {
  PDF_MEMEX_SELECTION_COMMAND_IDS,
  PDF_MEMEX_SELECTION_MENU_ITEM_IDS,
} from "./embedpdf-selection-menu-items";

export function configureEmbedPdfNativeSelectionMenus(params: {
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
}): void {
  const ui = getEmbedPdfCapability<UICapability>(params.registry, "ui");
  const commands = getEmbedPdfCapability<CommandsCapability>(
    params.registry,
    "commands",
  );
  const schema = ui?.getSchema();
  if (
    !ui ||
    !commands ||
    !schema ||
    Object.keys(schema.selectionMenus).length === 0
  ) {
    return;
  }

  for (const command of createEmbedPdfMemexSelectionCommands({
    confirmAction: params.confirmAction,
    registry: params.registry,
    containerRef: params.containerRef,
    context: params.context,
    resolvedDocument: params.resolvedDocument,
    activeSelectionRef: params.activeSelectionRef,
    latestSelectionRef: params.latestSelectionRef,
    pendingNativePdfTextSelectionActionRef:
      params.pendingNativePdfTextSelectionActionRef,
    nativeAnnotationSavePromisesRef: params.nativeAnnotationSavePromisesRef,
    pendingAnnotationAppearancePatchesRef:
      params.pendingAnnotationAppearancePatchesRef,
    pendingPdfImageSelectionsRef: params.pendingPdfImageSelectionsRef,
    onPdfAnnotationStyleMenuRequested: params.onPdfAnnotationStyleMenuRequested,
    getShiftKeyDown: params.getShiftKeyDown,
  })) {
    commands.registerCommand(command);
  }

  ui.mergeSchema({
    selectionMenus: Object.fromEntries(
      Object.entries(schema.selectionMenus).map(([menuId, menu]) => [
        menuId,
        {
          ...menu,
          visibilityDependsOn: {
            itemIds: [
              PDF_MEMEX_SELECTION_MENU_ITEM_IDS.highlight,
              PDF_MEMEX_SELECTION_MENU_ITEM_IDS.note,
              PDF_MEMEX_SELECTION_MENU_ITEM_IDS.ai,
              PDF_MEMEX_SELECTION_MENU_ITEM_IDS.style,
              PDF_MEMEX_SELECTION_MENU_ITEM_IDS.delete,
            ],
          },
          items: [
            {
              type: "group",
              id: `${menuId}-memex-actions`,
              items: [
                {
                  type: "command-button",
                  id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.highlight,
                  commandId: PDF_MEMEX_SELECTION_COMMAND_IDS.highlight,
                  variant: "icon-text",
                },
                {
                  type: "command-button",
                  id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.note,
                  commandId: PDF_MEMEX_SELECTION_COMMAND_IDS.note,
                  variant: "icon-text",
                },
                {
                  type: "command-button",
                  id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.ai,
                  commandId: PDF_MEMEX_SELECTION_COMMAND_IDS.ai,
                  variant: "icon-text",
                },
                {
                  type: "command-button",
                  id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.style,
                  commandId: PDF_MEMEX_SELECTION_COMMAND_IDS.style,
                  variant: "icon",
                },
                {
                  type: "command-button",
                  id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.delete,
                  commandId: PDF_MEMEX_SELECTION_COMMAND_IDS.delete,
                  variant: "icon",
                },
              ],
            },
          ],
        },
      ]),
    ),
  });
}
