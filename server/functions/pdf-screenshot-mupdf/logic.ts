import { basename } from "node:path";
import { Effect } from "effect";
import type {
  PdfDocumentInterface,
  PdfRenderServiceInterface,
  PdfSourceServiceInterface,
} from "./services.ts";
import type { PdfScreenshotStorageInterface } from "./storage.ts";
import type {
  PdfScreenshotInput,
  PdfScreenshotOutput,
  PdfScreenshotUpload,
} from "./types.ts";

export const SCREENSHOT_BUCKET = "images";
const DEFAULT_DPI = 200;

export function normalizePageNumbers(
  values: number[] | undefined,
): number[] | undefined {
  if (values == null) {
    return undefined;
  }

  const normalized = [...new Set(values)]
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= 1)
    .sort((a, b) => a - b);

  return normalized.length > 0 ? normalized : undefined;
}

export function normalizePdfPath(value: string | undefined): string {
  const candidate = value?.trim();
  if (!candidate) {
    throw new Error('Missing "pdfPath" in request body');
  }
  if (!candidate.toLowerCase().endsWith(".pdf")) {
    throw new Error('"pdfPath" must point to a .pdf file');
  }

  return candidate;
}

export function normalizeMaxPages(
  value: number | undefined,
): number | undefined {
  if (value == null) {
    return undefined;
  }

  const normalized = Number(value);
  if (!Number.isInteger(normalized) || normalized <= 0) {
    throw new Error('"maxPages" must be a positive integer');
  }

  return normalized;
}

export function normalizeDpi(value: number | undefined): number {
  if (value == null) {
    return DEFAULT_DPI;
  }

  const normalized = Number(value);
  if (!Number.isFinite(normalized) || normalized <= 0) {
    throw new Error('"dpi" must be a positive number');
  }

  return normalized;
}

export function buildStoragePrefix(input: {
  providedPrefix: string | undefined;
  source: string;
}): string {
  if (input.providedPrefix?.trim()) {
    return input.providedPrefix.trim().replace(/^\/+|\/+$/g, "");
  }

  const stem = basename(input.source, ".pdf").replace(/[^a-zA-Z0-9-_]/g, "-");
  const timestamp = Date.now();
  return `pdf-screenshots/${stem}-${timestamp}`;
}

export async function resolvePdfSourceWithService(
  input: Pick<PdfScreenshotInput, "pdfPath" | "pdfBase64">,
  sourceService: PdfSourceServiceInterface,
): Promise<{ source: string; bytes: Uint8Array }> {
  const pdfBase64 = input.pdfBase64?.trim();
  if (pdfBase64 != null && pdfBase64.length > 0) {
    const decoded = Uint8Array.from(atob(pdfBase64), (char) =>
      char.charCodeAt(0),
    );
    return { source: "inline-base64.pdf", bytes: decoded };
  }

  const pdfPath = normalizePdfPath(input.pdfPath);
  const bytes = await sourceService.readFile(pdfPath);
  return { source: pdfPath, bytes };
}

const attempt = <Value>(run: () => Value) =>
  Effect.try({ try: run, catch: (error) => error });

export class PdfScreenshotLogic {
  constructor(
    private readonly storage: PdfScreenshotStorageInterface,
    private readonly sourceService: PdfSourceServiceInterface,
    private readonly renderService: PdfRenderServiceInterface,
  ) {}

  execute(
    input: PdfScreenshotInput,
  ): Effect.Effect<PdfScreenshotOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { pageNumbers, maxPages, dpi } = yield* attempt(() => ({
        pageNumbers: normalizePageNumbers(input.pageNumbers),
        maxPages: normalizeMaxPages(input.maxPages),
        dpi: normalizeDpi(input.dpi),
      }));
      const { source, bytes } = yield* Effect.tryPromise({
        try: () => resolvePdfSourceWithService(input, this.sourceService),
        catch: (error) => error,
      });
      const storagePrefix = yield* attempt(() =>
        buildStoragePrefix({ providedPrefix: input.storagePrefix, source }),
      );
      // The memory of the renderer is not freed by itself after a request.
      const uploads = yield* Effect.acquireUseRelease(
        attempt(() => this.renderService.openDocument(bytes)),
        (document) =>
          this.uploadPages({
            document,
            pageNumbers,
            maxPages,
            scale: dpi / 72,
            storagePrefix,
          }),
        (document) => Effect.sync(() => document.destroy()),
      );

      return {
        source,
        bucket: SCREENSHOT_BUCKET,
        storagePrefix,
        pagesProcessed: uploads.length,
        uploads,
      };
    });
  }

  private uploadPages({
    document,
    pageNumbers,
    maxPages,
    scale,
    storagePrefix,
  }: {
    document: PdfDocumentInterface;
    pageNumbers: number[] | undefined;
    maxPages: number | undefined;
    scale: number;
    storagePrefix: string;
  }): Effect.Effect<PdfScreenshotUpload[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const targetPages =
        pageNumbers ??
        Array.from({ length: document.pageCount }, (_, index) => index + 1);
      const selectedPages =
        maxPages == null ? targetPages : targetPages.slice(0, maxPages);
      if (selectedPages.length === 0) {
        return yield* Effect.fail(
          new Error("No pages selected for screenshotting"),
        );
      }

      const uploads = yield* Effect.forEach(
        selectedPages.filter((pageNumber) => pageNumber <= document.pageCount),
        (pageNumber) =>
          this.uploadPage(document, pageNumber, scale, storagePrefix),
      );
      if (uploads.length === 0) {
        return yield* Effect.fail(
          new Error("No screenshots were generated from the provided PDF"),
        );
      }
      return uploads;
    });
  }

  private uploadPage(
    document: PdfDocumentInterface,
    pageNumber: number,
    scale: number,
    storagePrefix: string,
  ): Effect.Effect<PdfScreenshotUpload, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { bytes, width, height } = yield* attempt(() =>
        document.renderPage(pageNumber, scale),
      );
      const storagePath = `${storagePrefix}/page-${String(pageNumber).padStart(4, "0")}.png`;
      yield* Effect.tryPromise({
        try: () =>
          this.storage.uploadScreenshot({
            bucket: SCREENSHOT_BUCKET,
            pageNumber,
            storagePath,
            imageBytes: bytes,
          }),
        catch: (error) => error,
      });
      return {
        pageNumber,
        width,
        height,
        byteLength: bytes.byteLength,
        storagePath,
      };
    });
  }
}
