// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { readFileSync } from "node:fs";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { PdfViewerDocument } from "../utils/pdf-resolve";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import {
  createTestContentViewerInputs,
  createTestEntity,
  createTestResolution,
} from "./test-content-viewer-page";
import { createRegistry } from "../utils/test-fixtures/embedpdf-fakes";
import { PdfDocumentRendererLogic } from "./pdf-document-renderer-logic";

const PDF_BYTES = new Uint8Array(
  readFileSync(
    "../server/src/features/page-interactions/testing/pdf-fixtures/2406.00693v2/source.pdf",
  ),
);
function createPdfRendererHarness(getBytes: () => Promise<Uint8Array>) {
  const events = new EventEmitter<ExtUIEvent>();
  const capturedErrors: unknown[] = [];
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  let urlCount = 0;

  const browserFile = {
    createObjectUrl: vi.fn(() => {
      const url = `blob:pdf-${++urlCount}`;
      createdUrls.push(url);
      return url;
    }),
    revokeObjectUrl: vi.fn((url: string) => {
      revokedUrls.push(url);
    }),
    triggerDownload: vi.fn(),
  };

  const context = {
    events,
    services: { logger: new MemoryLoggerService() },
    bgModules: {
      errorHandling: {
        events: {
          emitDetached: vi.fn((event: unknown) => capturedErrors.push(event)),
        },
      },
    },
    globalLogic: {
      registerReaderDocumentPagePart: vi.fn(() => () => undefined),
    },
  };

  const entity = {
    id: "pdf-entity-1",
    type: "pdf",
    url: "https://docs.example.test/doc.pdf",
    created_at: 1,
    updated_at: 1,
  } as const;

  const makeDocument = (
    loader: () => Promise<Uint8Array>,
    fingerprint: string,
  ): PdfViewerDocument => ({
    fingerprint,
    pageCount: 1,
    getBytes: loader,
    getMetadata: async () => ({
      info: {},
      metadata: { get: () => undefined },
    }),
    destroy: async () => undefined,
  });

  const firstDoc = makeDocument(getBytes, "fp-a");
  const initialInputs = {
    context,
    resolvedDocument: {
      entity,
      sourceUrl: entity.url,
      document: firstDoc,
    },
    document: firstDoc,
    browserFile,
    onPdfToolbarControlsChanged: vi.fn(),
    onDocumentRendered: vi.fn(),
    onPdfAnnotationStyleMenuRequested: undefined,
    pdfZoomPercent: 100,
    pdfAnnotationEditorMode: "none" as const,
    pdfConfirmTextMarkupAnnotations: false,
  };

  const handleReady = vi.fn();
  const logic = new PdfDocumentRendererLogic({
    viewerActions: {
      handleReady,
      handleKeyDown: vi.fn(),
      handleViewerEvent: vi.fn(),
    },
    initialInputs: initialInputs as never,
  });

  return {
    logic,
    handleReady,
    initialInputs,
    makeDocument,
    browserFile,
    createdUrls,
    revokedUrls,
    capturedErrors,
  };
}

describe("PdfDocumentRendererLogic Effect document reads", () => {
  it("keeps the latest PDF when switching documents rapidly", async () => {
    const firstBytes = Promise.withResolvers<Uint8Array>();
    const secondBytes = Promise.withResolvers<Uint8Array>();
    const harness = createPdfRendererHarness(() => firstBytes.promise);

    await harness.logic.initialize();
    expect(harness.logic.state.loadDocumentState).toBe("running");

    const secondDoc = harness.makeDocument(() => secondBytes.promise, "fp-b");
    harness.logic.receiveInputs({
      ...harness.initialInputs,
      document: secondDoc,
      resolvedDocument: {
        ...harness.initialInputs.resolvedDocument,
        document: secondDoc,
      },
    } as never);

    secondBytes.resolve(PDF_BYTES);
    await vi.waitFor(() => {
      expect(harness.logic.state.loadDocumentState).toBe("success");
    });
    expect(harness.logic.state.pdfObjectUrl).toBe(harness.createdUrls[0]);

    // First document resolves late: must be ignored without creating a second blob URL.
    firstBytes.resolve(PDF_BYTES);
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.logic.state.pdfObjectUrl).toBe(harness.createdUrls[0]);
    expect(harness.createdUrls).toHaveLength(1);
    expect(harness.capturedErrors).toEqual([]);

    await harness.logic.cleanup();
    expect(harness.revokedUrls).toEqual(harness.createdUrls);
  });

  it("discards late bytes and errors when the PDF viewer closes during load", async () => {
    const pendingBytes = Promise.withResolvers<Uint8Array>();
    const harness = createPdfRendererHarness(() => pendingBytes.promise);

    await harness.logic.initialize();
    await harness.logic.cleanup();

    pendingBytes.resolve(PDF_BYTES);
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.createdUrls).toEqual([]);
    expect(harness.capturedErrors).toEqual([]);
  });
});

it("finishes a requested PDF download and revokes its URL after close", async () => {
  const page = createTestContentViewerInputs();
  const logic = new ContentViewerPageLogic({
    initialInputs: page.initialInputs,
  });
  await logic.initialize();
  await vi.waitFor(() => expect(logic.state.loadState).not.toBe("running"));
  const bytes = Promise.withResolvers<Uint8Array>();
  const paper = createTestEntity("2406.00693v2", { type: "pdf" });
  logic.setResolution(
    createTestResolution(paper, { getBytes: () => bytes.promise }),
  );
  const download = logic.downloadOriginalPdfFromViewer();
  await logic.cleanup();
  bytes.resolve(PDF_BYTES);
  await download;
  expect(page.calls.downloads).toHaveLength(1);
  await vi.waitFor(() => expect(page.calls.revokedUrls).toHaveLength(1));
});

it.each(["document", "registry", "cleanup", "current"])(
  "only reports the live PDF render after %s",
  async (change) => {
    const { logic, initialInputs, makeDocument, handleReady } =
      createPdfRendererHarness(async () => PDF_BYTES);
    await logic.initialize();
    await vi.waitFor(() => expect(logic.state.pdfObjectUrl).toBeTruthy());
    const url = logic.state.pdfObjectUrl;
    const registry = createRegistry({});
    logic.handleEmbedPdfReady(registry, url);
    expect(handleReady).toHaveBeenCalledOnce();
    handleReady.mockClear();
    vi.useFakeTimers();
    try {
      logic.scheduleDocumentRendered(
        registry,
        initialInputs.onDocumentRendered,
      );
      if (change === "document") {
        const document = makeDocument(async () => PDF_BYTES, "fp-b");
        logic.receiveInputs({
          ...initialInputs,
          document,
          resolvedDocument: { ...initialInputs.resolvedDocument, document },
        } as never);
      } else if (change === "registry") {
        logic.handleEmbedPdfReady(createRegistry({}), url);
      } else if (change === "cleanup") {
        await logic.cleanup();
      }
      if (change === "cleanup" || change === "document") {
        logic.handleEmbedPdfReady(registry, url);
        expect(handleReady).not.toHaveBeenCalled();
      }
      if (change !== "current") {
        logic.scheduleDocumentRendered(
          registry,
          initialInputs.onDocumentRendered,
        );
        expect(vi.getTimerCount()).toBe(0);
      }
      vi.runAllTimers();
      expect(initialInputs.onDocumentRendered).toHaveBeenCalledTimes(
        change === "current" ? 1 : 0,
      );
    } finally {
      vi.useRealTimers();
      await logic.cleanup();
    }
  },
);
