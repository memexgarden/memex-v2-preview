import type {
  DocumentManagerCapability,
  PluginRegistry,
  ScrollCapability,
  TilingCapability,
} from "@embedpdf/react-pdf-viewer";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";

/** How long the reader waits for the first page image once the pages are laid out. */
const PDF_FIRST_PAGE_RENDER_WAIT_MS = 2_000;

/** Reports once that the reader can show the document. */
export function trackEmbedPdfDocumentRendered(params: {
  registry: PluginRegistry;
  scroll: ScrollCapability | null;
  documentManager: DocumentManagerCapability | null;
  onRendered: () => void;
}): { cleanups: Array<() => void>; reportDocumentRendered: () => void } {
  const { registry, scroll, documentManager } = params;
  const cleanups: Array<() => void> = [];
  // The reader shows its loading state until the first page image is
  // rendered (a tile is ready), or until EmbedPDF shows its error for a
  // document that fails to open. EmbedPDF reports no failed page render, so
  // once the pages are laid out the viewer shows after a bounded wait even
  // without a rendered tile. The emitters replay their last event, so a page
  // rendered before this callback still reports.
  let hasReportedDocumentRendered = false;
  const reportDocumentRendered = () => {
    if (hasReportedDocumentRendered) {
      return;
    }
    hasReportedDocumentRendered = true;
    params.onRendered();
  };
  const tiling = getEmbedPdfCapability<TilingCapability>(registry, "tiling");
  const tileRenderingCleanup = tiling?.onTileRendering((event) => {
    const hasRenderedTile = Object.values(event.tiles).some((tiles) =>
      tiles.some((tile) => tile.status === "ready"),
    );
    if (hasRenderedTile) {
      reportDocumentRendered();
    }
  });
  if (tileRenderingCleanup) {
    cleanups.push(tileRenderingCleanup);
  }
  let firstPageRenderWaitTimeout: number | null = null;
  const layoutReadyCleanup = scroll?.onLayoutReady((event) => {
    if (!event.isInitial || hasReportedDocumentRendered) {
      return;
    }
    if (!tiling) {
      reportDocumentRendered();
      return;
    }
    firstPageRenderWaitTimeout ??= window.setTimeout(
      reportDocumentRendered,
      PDF_FIRST_PAGE_RENDER_WAIT_MS,
    );
  });
  if (layoutReadyCleanup) {
    cleanups.push(layoutReadyCleanup);
  }
  cleanups.push(() => {
    if (firstPageRenderWaitTimeout != null) {
      window.clearTimeout(firstPageRenderWaitTimeout);
    }
  });
  const documentErrorCleanup = documentManager?.onDocumentError(
    reportDocumentRendered,
  );
  if (documentErrorCleanup) {
    cleanups.push(documentErrorCleanup);
  }
  return { cleanups, reportDocumentRendered };
}
