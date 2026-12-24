// @vitest-environment happy-dom
import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { RpcCallOptions } from "@/features/web-extension-rpc/types";
import { openTestContentViewerFilesStorage } from "../storage/open-test-content-viewer-files-storage";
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

/** The real page Logic and file Storage. The background and the network are doubles. */
async function setup({
  entity,
  ...inputs
}: Partial<ContentViewerPageInputs> & { entity?: ContentEntity }) {
  const page = createTestContentViewerInputs(inputs);
  const files = await openTestContentViewerFilesStorage();
  const contentReads: RpcCallOptions[] = [];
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
      contentReads.push(options);
      return answers.content();
    },
    getPdfViewerSourceUrl: () => answers.sourceUrl(),
  });
  Object.assign(context, { storage: { contentViewerFiles: files.storage } });
  Object.assign(context.services, {
    pdfSource: { fetchPdfSource: () => answers.download() },
  });
  const logic = new ContentViewerPageLogic({
    initialInputs: page.initialInputs,
  });
  onTestFinished(() => logic.cleanup());
  const whenLoaded = () =>
    vi.waitFor(() => expect(logic.state.loadState).not.toBe("running"));
  return { ...page, answers, contentReads, files, logic, whenLoaded };
}

describe("loading the document of the viewer", () => {
  it("shows a remote PDF and keeps its file", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    await page.logic.initialize();
    await page.whenLoaded();

    const resolved = page.logic.state.resolution?.resolvedDocument;
    expect(page.logic.state.loadState).toBe("success");
    expect(resolved?.entity).toEqual(REMOTE_PDF);
    const document = resolved?.document as PdfViewerDocument;
    expect(await document.getBytes()).toBe(PDF_BYTES);
    expect(await page.files.rows()).toEqual([
      expect.objectContaining({ sourceUrl: REMOTE_PDF.url, bytes: PDF_BYTES }),
    ]);
    expect(page.reports).toEqual([]);
  });

  it("ends the content read when the viewer closes", async () => {
    const page = await setup({ contentId: "pdf" });
    page.answers.content = () => new Promise(() => undefined);
    await page.logic.initialize();
    await vi.waitFor(() => expect(page.contentReads).toHaveLength(1));
    const [options] = page.contentReads;
    expect(options?.signal?.aborted).toBe(false);

    await page.logic.cleanup();

    expect(options?.signal?.aborted).toBe(true);
    expect(page.reports).toEqual([]);
  });

  it("starts no later step after the viewer closes", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
    const source = Promise.withResolvers<{ sourceUrl: string }>();
    const asked = vi.fn(() => source.promise);
    page.answers.sourceUrl = asked;
    await page.logic.initialize();
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());

    await page.logic.cleanup();
    source.resolve({ sourceUrl: "https://files.example.com/paper.pdf" });
    await settle();

    expect(page.files.reads()).toBe(0);
    expect(await page.files.rows()).toEqual([]);
    expect(page.reports).toEqual([]);
  });

  it("asks for a local PDF", async () => {
    const page = await setup({ contentId: "pdf", entity: LOCAL_PDF });
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.fileRequest?.message).toBe(
      'Choose "paper.pdf" to load this local PDF.',
    );
  });

  it.each(["cache read", "file read"])(
    "keeps the chosen file when the viewer closes during the %s",
    async (step) => {
      const page = await setup({ contentId: "pdf", entity: LOCAL_PDF });
      await page.logic.initialize();
      await page.whenLoaded();
      const file = new File([PDF_BYTES], "paper.pdf");
      const held = Promise.withResolvers<void>();
      const { getFile } = page.files.storage;
      const read =
        step === "cache read"
          ? vi
              .spyOn(page.files.storage, "getFile")
              .mockImplementation((keys) =>
                held.promise.then(() => getFile(keys)),
              )
          : vi
              .spyOn(file, "arrayBuffer")
              .mockImplementation(() =>
                held.promise.then(() => PDF_BYTES.slice().buffer),
              );
      page.logic.setSelectedLocalFile(file);
      await vi.waitFor(() => expect(read).toHaveBeenCalled());

      const closed = page.logic.cleanup();
      held.resolve();
      await closed;

      await vi.waitFor(async () =>
        expect(await page.files.rows()).toEqual([
          expect.objectContaining({
            sourceUrl: LOCAL_PDF.url,
            bytes: PDF_BYTES,
          }),
        ]),
      );
    },
  );

  it("shows and reports a failed download once", async () => {
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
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
    const page = await setup({ contentId: "pdf", entity: REMOTE_PDF });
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
    const page = await setup({
      contentId: "web",
      entity: createTestEntity("web", { type: "chatgpt", url: undefined }),
    });
    await page.logic.initialize();
    await page.whenLoaded();

    expect(page.logic.state.loadState).toBe("error");
    expect(page.reports).toHaveLength(1);
  });
});
