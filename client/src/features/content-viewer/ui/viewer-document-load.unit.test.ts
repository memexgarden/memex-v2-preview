// @vitest-environment happy-dom
import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import type { CachedContentViewerFile } from "../storage/types";
import type { PdfViewerDocument } from "../utils/pdf-resolve";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import type { ContentViewerPageInputs } from "./page-model";
import {
  createTestContentViewerInputs,
  createTestEntity,
} from "./test-content-viewer-page";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7");
const REMOTE_PDF = createTestEntity("pdf", {
  type: "pdf",
  url: "https://example.com/paper.pdf",
});
const LOCAL_PDF = createTestEntity("pdf", {
  type: "pdf",
  url: "file:///home/me/paper.pdf",
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The real page Logic. The background, the file cache and the network are doubles. */
function setup({
  entity,
  ...inputs
}: Partial<ContentViewerPageInputs> & { entity?: ContentEntity }) {
  const page = createTestContentViewerInputs(inputs);
  const files = new Map<string, CachedContentViewerFile>();
  const reads = { contentOptions: [] as RpcCallOptions[], files: 0 };
  const answers = {
    content: async (): Promise<ContentEntity[]> => (entity ? [entity] : []),
    sourceUrl: async (): Promise<{ sourceUrl: string | null }> => ({
      sourceUrl: null,
    }),
    download: (): Effect.Effect<Uint8Array, unknown> =>
      Effect.succeed(PDF_BYTES),
  };
  const { context } = page.initialInputs;
  Object.assign(context.bgModules.pageInteractions, {
    getContentEntities: (_params: unknown, options: RpcCallOptions) => {
      reads.contentOptions.push(options);
      return answers.content();
    },
    getPdfViewerSourceUrl: () => answers.sourceUrl(),
  });
  Object.assign(context, {
    storage: {
      contentViewerFiles: {
        getFile: async (keys: string[]) => {
          reads.files += 1;
          const key = keys.find((candidate) => files.has(candidate));
          return key ? files.get(key) : null;
        },
        saveFile: async (file: CachedContentViewerFile) =>
          void files.set(file.cacheKey, file),
      },
    },
  });
  Object.assign(context.services, {
    pdfSource: { fetchPdfSource: () => answers.download() },
  });
  const logic = new ContentViewerPageLogic({
    initialInputs: page.initialInputs,
  });
  onTestFinished(() => logic.cleanup());
  const whenLoaded = () =>
    vi.waitFor(() => expect(logic.state.loadState).not.toBe("running"));
  return { ...page, answers, files, logic, reads, whenLoaded };
}

describe("loading the document of the viewer", () => {
  it("shows a remote PDF and keeps its file", async () => {
    const page = setup({ contentId: "pdf", entity: REMOTE_PDF });
    await page.logic.initialize();
    await page.whenLoaded();

    const resolved = page.logic.state.resolution?.resolvedDocument;
    expect(page.logic.state.loadState).toBe("success");
    expect(resolved?.entity).toEqual(REMOTE_PDF);
    const document = resolved?.document as PdfViewerDocument;
    expect(await document.getBytes()).toBe(PDF_BYTES);
    expect([...page.files.values()]).toEqual([
      expect.objectContaining({ sourceUrl: REMOTE_PDF.url, bytes: PDF_BYTES }),
    ]);
    expect(page.reports).toEqual([]);
  });

  it("ends the content read when the viewer closes", async () => {
    const page = setup({ contentId: "pdf" });
    page.answers.content = () => new Promise(() => undefined);
    await page.logic.initialize();
    await vi.waitFor(() => expect(page.reads.contentOptions).toHaveLength(1));
    const [options] = page.reads.contentOptions;
    expect(options?.signal?.aborted).toBe(false);

    await page.logic.cleanup();

    expect(options?.signal?.aborted).toBe(true);
    expect(page.reports).toEqual([]);
  });

  it("starts no later step after the viewer closes", async () => {
    const page = setup({ contentId: "pdf", entity: REMOTE_PDF });
    const source = Promise.withResolvers<{ sourceUrl: string }>();
    const asked = vi.fn(() => source.promise);
    page.answers.sourceUrl = asked;
    await page.logic.initialize();
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());

    await page.logic.cleanup();
    source.resolve({ sourceUrl: "https://files.example.com/paper.pdf" });
    await settle();

    expect(page.reads.files).toBe(0);
    expect(page.files.size).toBe(0);
    expect(page.reports).toEqual([]);
  });

  it("asks for a local PDF, and keeps the chosen file after the viewer closes", async () => {
    const page = setup({ contentId: "pdf", entity: LOCAL_PDF });
    await page.logic.initialize();
    await page.whenLoaded();
    expect(page.logic.state.fileRequest?.message).toBe(
      'Choose "paper.pdf" to load this local PDF.',
    );

    const content = Promise.withResolvers<ArrayBuffer>();
    const file = new File([PDF_BYTES], "paper.pdf");
    const read = vi.spyOn(file, "arrayBuffer").mockReturnValue(content.promise);
    page.logic.setSelectedLocalFile(file);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    await page.logic.cleanup();
    content.resolve(PDF_BYTES.slice().buffer);

    await vi.waitFor(() =>
      expect([...page.files.values()]).toEqual([
        expect.objectContaining({ sourceUrl: LOCAL_PDF.url, bytes: PDF_BYTES }),
      ]),
    );
  });

  it("shows and reports a failed download once", async () => {
    const page = setup({ contentId: "pdf", entity: REMOTE_PDF });
    const error = new Error("download is broken");
    page.answers.download = () => Effect.fail(error);
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state).toMatchObject({
      loadState: "error",
      loadError: error.message,
      resolution: null,
    });
    expect(page.reports).toEqual([
      {
        type: "captureError",
        error,
        options: { context: "content-viewer:load-document", errorClass: "red" },
      },
    ]);
  });

  it("shows and reports a PDF whose stored file has no address", async () => {
    const page = setup({ contentId: "pdf", entity: REMOTE_PDF });
    const error = new Error("offline");
    page.answers.sourceUrl = () => Promise.reject(error);
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.resolution?.resolvedDocument.sourceUrl).toBe(
      REMOTE_PDF.url,
    );
    expect(page.reports).toEqual([
      {
        type: "captureError",
        error,
        options: {
          context: "content-viewer:pdf-source-url",
          errorClass: "yellow",
        },
      },
    ]);
  });

  it("shows and reports a saved page that has no source", async () => {
    const page = setup({
      contentId: "web",
      entity: createTestEntity("web", { type: "chatgpt", url: undefined }),
    });
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.loadState).toBe("error");
    expect(page.reports).toHaveLength(1);
  });
});
