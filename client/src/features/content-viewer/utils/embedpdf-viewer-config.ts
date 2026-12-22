import { type PDFViewerConfig, ZoomMode } from "@embedpdf/react-pdf-viewer";
import embedPdfWasmUrl from "@embedpdf/snippet/dist/pdfium.wasm?url";
import { PDF_ZOOM_MAX_PERCENT, PDF_ZOOM_MIN_PERCENT } from "./pdf-zoom-percent";

const PDF_DISABLED_CATEGORIES = ["redaction", "form"];

export function createEmbedPdfViewerConfig(
  pdfObjectUrl: string,
): PDFViewerConfig {
  return {
    src: pdfObjectUrl,
    wasmUrl: embedPdfWasmUrl,
    worker: false,
    tabBar: "never",
    disabledCategories: PDF_DISABLED_CATEGORIES,
    fonts: {
      ui: null,
      signature: null,
    },
    theme: {
      preference: "system",
    },
    zoom: {
      defaultZoomLevel: ZoomMode.FitWidth,
      minZoom: PDF_ZOOM_MIN_PERCENT / 100,
      maxZoom: PDF_ZOOM_MAX_PERCENT / 100,
      zoomStep: 0.1,
    },
    annotations: {
      annotationAuthor: "Memex",
      autoCommit: true,
      tools: [
        {
          id: "highlight",
          behavior: {
            deactivateToolAfterCreate: false,
          },
        },
        {
          id: "circle",
          clickBehavior: {
            enabled: false,
            defaultSize: { width: 100, height: 100 },
          },
        },
        {
          id: "square",
          clickBehavior: {
            enabled: false,
            defaultSize: { width: 100, height: 100 },
          },
        },
        {
          id: "line",
          clickBehavior: {
            enabled: false,
            defaultLength: 100,
          },
        },
        {
          id: "lineArrow",
          clickBehavior: {
            enabled: false,
            defaultLength: 100,
          },
        },
      ],
    },
    pan: {
      defaultMode: "mobile",
    },
  };
}
