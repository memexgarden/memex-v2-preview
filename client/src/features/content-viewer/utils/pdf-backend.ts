import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import type { ViewerBackend } from "../types";
import { PdfDocumentRenderer } from "../ui/pdf-renderer";
import {
  type PdfViewerDocument,
  type PdfViewerPageInteractions,
  type PdfViewerServices,
  resolvePdfViewerDocument,
} from "./pdf-resolve";

export const pdfViewerBackend: ViewerBackend<
  PdfContentEntity,
  PdfViewerDocument,
  PdfViewerPageInteractions,
  PdfViewerServices
> = {
  key: "pdf",
  supportedContentTypes: ["pdf"],
  capabilities: {
    textHighlights: true,
    areaHighlights: false,
  },
  matches: ({ contentType, contentEntity }) =>
    contentType === "pdf" || contentEntity?.type === "pdf",
  resolveDocument: resolvePdfViewerDocument,
  DocumentRenderer: PdfDocumentRenderer,
};
export { type PdfViewerDocument } from "./pdf-resolve";
export {
  PDF_EDIT_SHAPE_TOOLS,
  PDF_EDIT_TEXT_TOOLS,
  PdfToolsSheet,
  type PdfToolsSheetColorOption,
} from "../ui/tools-sheet";
