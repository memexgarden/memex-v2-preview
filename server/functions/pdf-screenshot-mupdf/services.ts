import * as mupdf from "mupdf";
import type { RenderedPdfPage } from "./types.ts";

export interface PdfSourceServiceInterface {
  readFile(path: string): Promise<Uint8Array>;
}

export class PdfSourceService implements PdfSourceServiceInterface {
  constructor(
    private readonly readFileFromPlatform: (
      path: string,
    ) => Promise<Uint8Array>,
  ) {}

  readFile(path: string): Promise<Uint8Array> {
    return this.readFileFromPlatform(path);
  }
}

export interface PdfDocumentInterface {
  readonly pageCount: number;
  renderPage(pageNumber: number, scale: number): RenderedPdfPage;
  destroy(): void;
}

export interface PdfRenderServiceInterface {
  openDocument(bytes: Uint8Array): PdfDocumentInterface;
}

export class MupdfService implements PdfRenderServiceInterface {
  openDocument(bytes: Uint8Array): PdfDocumentInterface {
    const document = mupdf.Document.openDocument(bytes);

    try {
      return {
        pageCount: document.countPages(),
        renderPage: (pageNumber, scale) =>
          renderPage(document, pageNumber, scale),
        destroy: () => document.destroy(),
      };
    } catch (error) {
      document.destroy();
      throw error;
    }
  }
}

function renderPage(
  document: mupdf.Document,
  pageNumber: number,
  scale: number,
): RenderedPdfPage {
  const page = document.loadPage(pageNumber - 1);
  let pixmap: mupdf.Pixmap | undefined;
  try {
    pixmap = page.toPixmap(
      mupdf.Matrix.scale(scale, scale),
      mupdf.ColorSpace.DeviceRGB,
    );
    return {
      bytes: new Uint8Array(pixmap.asPNG()),
      width: pixmap.getWidth(),
      height: pixmap.getHeight(),
    };
  } finally {
    pixmap?.destroy();
    page.destroy();
  }
}
