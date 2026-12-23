import type {
  DocumentManagerCapability,
  PluginRegistry,
  UICapability,
} from "@embedpdf/react-pdf-viewer";
import { readPdfNativeMenuPreference } from "../storage/pdf-native-menu-preference-storage";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "./embedpdf-capabilities";

const PDF_NATIVE_MENU_BAR_TOOLBAR_PLACEMENT = "top";
const PDF_NATIVE_MENU_BAR_TOOLBAR_SLOT = "main";
const PDF_NATIVE_MENU_BAR_QUERY_PARAM = "showEmbedPdfNativeMenuBar";
const PDF_SHOW_EMBEDPDF_NATIVE_MENU_BAR = false;

export function shouldShowEmbedPdfNativeMenuBar(): boolean {
  if (PDF_SHOW_EMBEDPDF_NATIVE_MENU_BAR) {
    return true;
  }

  if (typeof window === "undefined") {
    return false;
  }

  try {
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get(PDF_NATIVE_MENU_BAR_QUERY_PARAM) === "1") {
      return true;
    }

    return readPdfNativeMenuPreference(window);
  } catch {
    return false;
  }
}

export function closeEmbedPdfNativeMenuBarForDocument(params: {
  documentId: string;
  ui: UICapability | null;
}): void {
  params.ui
    ?.forDocument(params.documentId)
    .closeToolbarSlot(
      PDF_NATIVE_MENU_BAR_TOOLBAR_PLACEMENT,
      PDF_NATIVE_MENU_BAR_TOOLBAR_SLOT,
    );
}

// EmbedPDF's default page counter sits 1.5rem above the viewer's bottom edge.
const EMBED_PDF_PAGE_CONTROLS_OVERLAY_ID = "page-controls";
const EMBED_PDF_PAGE_CONTROLS_DEFAULT_OFFSET = "1.5rem";

/** Lifts EmbedPDF's page counter above a bar that covers the bottom edge. */
export function liftEmbedPdfPageControls(
  registry: PluginRegistry | null,
  bottomInset: string,
): void {
  const ui = getEmbedPdfCapability<UICapability>(registry, "ui");
  const overlay =
    ui?.getSchema().overlays?.[EMBED_PDF_PAGE_CONTROLS_OVERLAY_ID];
  if (!ui || !overlay) {
    return;
  }
  ui.mergeSchema({
    overlays: {
      [EMBED_PDF_PAGE_CONTROLS_OVERLAY_ID]: {
        ...overlay,
        position: {
          ...overlay.position,
          offset: {
            ...overlay.position.offset,
            bottom: `calc(${EMBED_PDF_PAGE_CONTROLS_DEFAULT_OFFSET} + ${bottomInset})`,
          },
        },
      },
    },
  });
}

export function hideEmbedPdfNativeMenuBar(
  registry: PluginRegistry | null,
): void {
  const ui = getEmbedPdfCapability<UICapability>(registry, "ui");
  const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
    registry,
    "document-manager",
  );
  const documentIds = new Set(
    documentManager
      ?.getOpenDocuments()
      .map((documentState) => documentState.id),
  );
  const activeDocumentId = getEmbedPdfActiveDocumentId({ documentManager });
  if (activeDocumentId) {
    documentIds.add(activeDocumentId);
  }

  for (const documentId of documentIds) {
    closeEmbedPdfNativeMenuBarForDocument({ documentId, ui });
  }
}
