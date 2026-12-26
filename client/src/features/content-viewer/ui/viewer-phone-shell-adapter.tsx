import type {
  PhoneShellActionId,
  PhoneShellHostAdapter,
} from "@/features/in-page-ui/ui/phone-shell/types";
import { PdfToolsSheet } from "../utils/pdf-backend";
import type { PdfToolbarControls } from "../types";
import type { ContentViewerPageLogic } from "./content-viewer-page-logic";
import { buildPhoneShellMenuItems } from "./phone-shell-menu-items";
import type { ViewerResolution } from "./page-model";
import type { PdfToolbarPlugin } from "./pdf-toolbar-plugin";
import type { getHighlightColorOptions } from "./viewer-highlight-colors";
import { openOriginalSourceUrl } from "./viewer-back-navigation";

const PHONE_READER_WEB_ACTION_IDS: PhoneShellActionId[] = [
  "ask",
  "notes",
  "search",
  "tags",
  "savePage",
];

const PHONE_READER_PDF_ACTION_IDS: PhoneShellActionId[] = [
  "ask",
  "notes",
  "tools",
  "search",
  "tags",
];

type HighlightColorOptions = ReturnType<typeof getHighlightColorOptions>;

export function buildViewerPhoneShellAdapter({
  isMobilePhone,
  isPdfDocument,
  isTwitterDocument,
  isPdfViewerIntent,
  mobileYoutubeReader,
  resolution,
  pdfToolbarLogic,
  pdfToolbarControls,
  pdfNavigationLocked,
  pdfDrawingColorId,
  pdfColorSelectionError,
  isPdfDialogOpen,
  isTouchDevice,
  highlightColorOptions,
  selectedPdfDrawingColor,
  documentTitle,
  viewerNotesContentEntityId,
  viewerNotesSource,
  logic,
  handleHeaderBack,
  handleOriginalPdfDownload,
}: {
  isMobilePhone: boolean;
  isPdfDocument: boolean;
  isTwitterDocument: boolean;
  isPdfViewerIntent: boolean;
  mobileYoutubeReader: boolean;
  resolution: ViewerResolution | null;
  pdfToolbarLogic: PdfToolbarPlugin;
  pdfToolbarControls: PdfToolbarControls | null;
  pdfNavigationLocked: boolean;
  pdfDrawingColorId: number;
  pdfColorSelectionError: string | null;
  isPdfDialogOpen: boolean;
  isTouchDevice: boolean;
  highlightColorOptions: HighlightColorOptions;
  selectedPdfDrawingColor: HighlightColorOptions[number] | undefined;
  documentTitle: string | null | undefined;
  viewerNotesContentEntityId: string | null;
  viewerNotesSource: ReturnType<ContentViewerPageLogic["getViewerNotesSource"]>;
  logic: ContentViewerPageLogic;
  handleHeaderBack: () => void;
  handleOriginalPdfDownload: () => Promise<void> | void;
}): PhoneShellHostAdapter | undefined {
  const { applyPdfToolbarColorSelection } = pdfToolbarLogic;
  const phoneShellMenuItems = isMobilePhone
    ? buildPhoneShellMenuItems({
        isPdfDocument,
        isTwitterDocument,
        resolution,
        pdfToolbar: pdfToolbarLogic,
        pdfToolbarControls,
        pdfNavigationLocked,
        onOpenOriginal: openOriginalSourceUrl,
        onDownloadOriginalPdf: () => {
          void handleOriginalPdfDownload();
        },
      })
    : [];
  return isMobilePhone
    ? {
        title: documentTitle ?? null,
        canGoBack: true,
        onBack: handleHeaderBack,
        actionIds: mobileYoutubeReader
          ? ["notes", "ask", "tags", "transcript", "savePage"]
          : isPdfViewerIntent
            ? PHONE_READER_PDF_ACTION_IDS
            : PHONE_READER_WEB_ACTION_IDS,
        openSummary: mobileYoutubeReader ? logic.openMobileSummary : undefined,
        menuItems:
          phoneShellMenuItems.length > 0 ? phoneShellMenuItems : undefined,
        openNotes:
          viewerNotesContentEntityId == null
            ? undefined
            : () =>
                logic.openMobileViewerSidebar(
                  viewerNotesContentEntityId,
                  viewerNotesSource.context,
                ),
        renderToolsSheet: isPdfViewerIntent
          ? () => (
              <PdfToolsSheet
                pdfToolbarControls={pdfToolbarControls}
                colors={highlightColorOptions}
                selectedColorId={Number(
                  selectedPdfDrawingColor?.id ?? pdfDrawingColorId,
                )}
                isTouchDevice={isTouchDevice}
                onSelectTool={(toolConfig) =>
                  pdfToolbarLogic.selectPdfEditTool(toolConfig, isTouchDevice)
                }
                onClearTool={() => {
                  pdfToolbarControls?.setAnnotationTool(null);
                }}
                onSelectColor={applyPdfToolbarColorSelection}
                colorError={pdfColorSelectionError}
              />
            )
          : undefined,
        defaultSearchScope: "page",
        // EmbedPDF's dialogs fill the screen on phones; the bars would cover them.
        barsPlacement: isPdfDialogOpen ? "none" : "shell",
      }
    : undefined;
}
