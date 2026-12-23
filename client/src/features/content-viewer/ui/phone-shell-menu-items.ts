import type { PhoneShellMenuItem } from "@/features/in-page-ui/ui/phone-shell/types";
import type { PdfToolbarControls } from "../types";
import { canOpenOriginalSourceUrl } from "./page-document-helpers";
import type { ViewerResolution } from "./page-model";
import {
  PDF_SPREAD_MODE_OPTIONS,
  PDF_SCROLL_STRATEGY_OPTIONS,
  type PdfToolbarPlugin,
} from "./pdf-toolbar-plugin";

/**
 * The PDF options of the phone "…" sheet: the actions of the desktop "More"
 * menu, with the Zoom, Export and Page Settings submenus as plain items.
 */
function buildPhonePdfMenuItems(params: {
  pdfToolbar: PdfToolbarPlugin;
  pdfToolbarControls: PdfToolbarControls;
  pdfNavigationLocked: boolean;
  canDownloadOriginalPdf: boolean;
  onDownloadOriginalPdf: () => void;
}): PhoneShellMenuItem[] {
  const { pdfToolbar, pdfToolbarControls, pdfNavigationLocked } = params;
  const items: PhoneShellMenuItem[] = [
    {
      id: "pdf-chapters",
      label: "Chapters",
      onSelect: () => pdfToolbarControls.toggleChapters(),
    },
    {
      id: "pdf-search",
      label: "Search in PDF",
      onSelect: () => pdfToolbar.togglePdfSearchPanel(),
    },
  ];

  // Zoom needs navigation; an active edit tool locks it.
  if (!pdfNavigationLocked) {
    items.push(
      {
        id: "pdf-zoom-in",
        label: "Zoom in",
        onSelect: () => pdfToolbar.stepPdfZoom(1, pdfNavigationLocked),
      },
      {
        id: "pdf-zoom-out",
        label: "Zoom out",
        onSelect: () => pdfToolbar.stepPdfZoom(-1, pdfNavigationLocked),
      },
      ...pdfToolbarControls.zoomPresets
        .filter((preset) => typeof preset.value === "string")
        .map((preset) => ({
          id: `pdf-zoom-${preset.name}`,
          label: `Zoom: ${preset.name}`,
          onSelect: () =>
            pdfToolbar.applyPdfZoomPreset(preset.value, pdfNavigationLocked),
        })),
    );
  }

  items.push(
    {
      id: "pdf-open",
      label: "Open",
      onSelect: () => pdfToolbar.openPdfFileDialog(),
    },
    {
      id: "pdf-close",
      label: "Close",
      onSelect: () => pdfToolbar.runPdfViewerOption("closeDocument"),
    },
    {
      id: "pdf-print",
      label: "Print",
      onSelect: () => pdfToolbar.runPdfViewerOption("openPrintDialog"),
    },
    {
      id: "pdf-security",
      label: "Security",
      onSelect: () => pdfToolbar.runPdfViewerOption("openSecurityDialog"),
    },
    {
      id: "pdf-screenshot",
      label: "Screenshot",
      onSelect: () => pdfToolbar.runPdfViewerOption("toggleScreenshotCapture"),
    },
  );

  if (params.canDownloadOriginalPdf) {
    items.push({
      id: "download-original-pdf",
      label: "Download original PDF",
      onSelect: params.onDownloadOriginalPdf,
    });
  }

  for (const [mode, label] of PDF_SPREAD_MODE_OPTIONS) {
    if (pdfToolbarControls.pageSettings.spreadMode !== mode) {
      items.push({
        id: `pdf-spread-${mode}`,
        label: `Page layout: ${label}`,
        onSelect: () => pdfToolbarControls.setSpreadMode(mode),
      });
    }
  }
  for (const [strategy, label] of PDF_SCROLL_STRATEGY_OPTIONS) {
    if (pdfToolbarControls.pageSettings.scrollStrategy !== strategy) {
      items.push({
        id: `pdf-scroll-${strategy}`,
        label: `Scroll layout: ${label}`,
        onSelect: () => pdfToolbarControls.setScrollStrategy(strategy),
      });
    }
  }

  items.push({
    id: "pdf-fullscreen",
    label: "Fullscreen",
    onSelect: () => pdfToolbar.runPdfViewerOption("toggleFullscreen"),
  });

  return items;
}

export function buildPhoneShellMenuItems(params: {
  isPdfDocument: boolean;
  isTwitterDocument: boolean;
  resolution: ViewerResolution | null;
  pdfToolbar: PdfToolbarPlugin;
  pdfToolbarControls: PdfToolbarControls | null;
  pdfNavigationLocked: boolean;
  onOpenOriginal: (sourceUrl: string) => void;
  onDownloadOriginalPdf: () => void;
}): PhoneShellMenuItem[] {
  const sourceUrl = params.resolution?.resolvedDocument.sourceUrl;

  if (params.isPdfDocument) {
    if (params.pdfToolbarControls != null) {
      return buildPhonePdfMenuItems({
        pdfToolbar: params.pdfToolbar,
        pdfToolbarControls: params.pdfToolbarControls,
        pdfNavigationLocked: params.pdfNavigationLocked,
        canDownloadOriginalPdf: canDownloadPdfFromViewer(params.resolution),
        onDownloadOriginalPdf: params.onDownloadOriginalPdf,
      });
    }
    return canDownloadPdfFromViewer(params.resolution)
      ? [
          {
            id: "download-original-pdf",
            label: "Download original PDF",
            onSelect: params.onDownloadOriginalPdf,
          },
        ]
      : [];
  }

  if (
    !params.isTwitterDocument &&
    sourceUrl &&
    canOpenOriginalSourceUrl(sourceUrl)
  ) {
    return [
      {
        id: "open-original",
        label: "Open original",
        onSelect: () => params.onOpenOriginal(sourceUrl),
      },
    ];
  }

  return [];
}

function canDownloadPdfFromViewer(
  resolution: ViewerResolution | null | undefined,
): boolean {
  return resolution != null;
}
