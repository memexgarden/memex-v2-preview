import { getCurrentPDFViewerApplication } from "../anchoring/pdf-viewer-context";
import type { PageSelector } from "../types/api";
import type { PDFPageView, PDFViewer, TextLayer } from "../types/pdfjs";

/**
 * Enum values for page rendering states (IRenderableView#renderingState)
 * in PDF.js. Taken from web/pdf_rendering_queue.js in the PDF.js library.
 *
 * Reproduced here because this enum is not exported consistently across
 * different versions of PDF.js
 */
export const RenderingStates = {
  INITIAL: 0,
  RUNNING: 1,
  PAUSED: 2,
  FINISHED: 3,
};

function getSyntheticPageView(pageIndex: number): PDFPageView | null {
  const page = document.querySelector(
    `.page[data-page-number="${pageIndex + 1}"]`,
  ) as HTMLElement | null;
  if (!page) {
    return null;
  }

  const textLayer = page.querySelector(".textLayer") as HTMLElement | null;
  const pageWidth = page.clientWidth;
  const pageHeight = page.clientHeight;
  const pageLabel =
    page.getAttribute("data-page-label") ??
    page.getAttribute("data-page-number") ??
    `${pageIndex + 1}`;

  return {
    div: page,
    pageLabel,
    renderingState: RenderingStates.FINISHED,
    textLayer: textLayer
      ? {
          div: textLayer,
          renderingDone: true,
        }
      : null,
    viewport: {
      viewBox: [0, 0, pageWidth, pageHeight],
      userUnit: 1,
      width: pageWidth,
      height: pageHeight,
      convertToViewportPoint: (x: number, y: number) => [x, pageHeight - y],
      convertToPdfPoint: (x: number, y: number) => [x, pageHeight - y],
    },
    pdfPage: {
      rotate: 0,
      view: [0, 0, pageWidth, pageHeight],
      getViewport: ({ scale = 1 }) => ({
        viewBox: [0, 0, pageWidth, pageHeight],
        userUnit: 1,
        width: pageWidth * scale,
        height: pageHeight * scale,
        convertToViewportPoint: (x: number, y: number) => [
          x * scale,
          pageHeight * scale - y * scale,
        ],
        convertToPdfPoint: (x: number, y: number) => [
          x / scale,
          pageHeight - y / scale,
        ],
      }),
      getTextContent: async () => ({
        items: textLayer
          ? Array.from(textLayer.querySelectorAll("span")).map((span) => ({
              str: span.textContent ?? "",
            }))
          : [],
      }),
      render: () =>
        ({
          promise: Promise.resolve(),
        }) as { promise: Promise<void> },
    },
    getPagePoint: (x: number, y: number) => [x, pageHeight - y],
  };
}

function getSyntheticPDFViewer(): PDFViewer | null {
  const pages = Array.from(
    document.querySelectorAll(".page[data-page-number]"),
  ) as HTMLElement[];

  if (pages.length === 0) {
    return null;
  }

  const viewerRoot = pages[0]?.parentElement ?? document.body;

  if (!viewerRoot) {
    return null;
  }

  return {
    currentScaleValue: "page-width",
    pagesCount: pages.length,
    viewer: viewerRoot,
    eventBus: {
      on: () => undefined,
      off: () => undefined,
    },
    getPageView: (pageIndex: number) => getSyntheticPageView(pageIndex),
    update: () => undefined,
  };
}

/**
 * Get the PDF.js viewer application.
 */
export function getPDFViewer(): PDFViewer {
  const pdfViewerApplication = getCurrentPDFViewerApplication();

  if (pdfViewerApplication?.pdfViewer) {
    return pdfViewerApplication.pdfViewer;
  }

  const syntheticViewer = getSyntheticPDFViewer();
  if (syntheticViewer) {
    return syntheticViewer;
  }

  throw new Error("PDFViewerApplication is not available");
}

/**
 * Returns the view into which a PDF page is drawn.
 *
 * If called while the PDF document is still loading, this will delay until
 * the document loading has progressed far enough for a `PDFPageView` and its
 * associated `PDFPage` to be ready.
 */
export async function getPageView(pageIndex: number): Promise<PDFPageView> {
  const pdfViewer = getPDFViewer();
  let pageView = pdfViewer.getPageView(pageIndex);

  if (!pageView || !pageView.pdfPage) {
    // If the document is still loading, wait for the `pagesloaded` event.
    //
    // Note that loading happens in several stages. Initially the page view
    // objects do not exist (`pageView` will be nullish), then after the
    // "pagesinit" event, the page view exists but it does not have a `pdfPage`
    // property set, then finally after the "pagesloaded" event, it will have
    // a "pdfPage" property.
    pageView = await new Promise((resolve) => {
      const onPagesLoaded = () => {
        if (pdfViewer.eventBus) {
          pdfViewer.eventBus.off("pagesloaded", onPagesLoaded);
        } else {
          document.removeEventListener("pagesloaded", onPagesLoaded);
        }

        resolve(pdfViewer.getPageView(pageIndex));
      };

      if (pdfViewer.eventBus) {
        pdfViewer.eventBus.on("pagesloaded", onPagesLoaded);
      } else {
        // Old PDF.js versions (< 1.6.210) use DOM events.
        document.addEventListener("pagesloaded", onPagesLoaded);
      }
    });
  }

  return pageView!;
}

export function getTextLayerFromPoint(
  x: number,
  y: number,
): HTMLElement | undefined {
  return document
    .elementsFromPoint(x, y)
    .find((el) => el.classList.contains("textLayer")) as
    HTMLElement | undefined;
}

/**
 * Determines if provided text layer is done rendering.
 * It works on older PDF.js versions which expose a public `renderingDone` prop,
 * and newer versions as well
 */
export function isTextLayerRenderingDone(textLayer: TextLayer): boolean {
  if (textLayer.renderingDone !== undefined) {
    return textLayer.renderingDone;
  }

  if (!textLayer.div) {
    return false;
  }

  // When a Page is rendered, the div gets an element with the class
  // endOfContent appended to it. If that element exists, we can consider the
  // text layer is done rendering.
  // See https://github.com/mozilla/pdf.js/blob/1ab9ab67eed886f27127bd801bc349949af5054e/web/text_layer_builder.js#L103-L107
  return textLayer.div.querySelector(".endOfContent") !== null;
}

export function getContainingPageIndex(el: Element): number {
  const page = el.closest(".page");

  // `data-page-number` contains the 1-based page number. If the visible page
  // number is not numeric (eg. "i"), that will be stored in `data-page-label`.
  const pageNumber = parseInt(page?.getAttribute("data-page-number") ?? "");

  /* istanbul ignore next */
  if (!Number.isInteger(pageNumber)) {
    throw new Error("Unable to get page number from element");
  }

  return pageNumber - 1;
}

export function createPageSelector(
  view: PDFPageView,
  pageIndex: number,
): PageSelector {
  return {
    type: "PageSelector",
    index: pageIndex,
    label: view.pageLabel ?? `${pageIndex + 1}`,
  };
}
