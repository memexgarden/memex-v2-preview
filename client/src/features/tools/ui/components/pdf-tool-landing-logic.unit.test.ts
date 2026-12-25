import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { importUrlToLibrary } from "@/features/content-viewer/utils/import-url-to-library";
import type { ToolWebPlatform } from "../../types";
import { PdfToolLandingLogic } from "./pdf-tool-landing-logic";
import { openToolPage } from "./test-tool-session";

const TOOL_PATH = "/tools/pdf-annotate-export";
// The arXiv paper of the shared PDF fixture.
const PDF_URL = "https://arxiv.org/pdf/2406.00693v2";
const readPdf = () =>
  readFile(
    resolve(
      "../server/src/features/page-interactions/testing/pdf-fixtures/2406.00693v2/source.pdf",
    ),
  );

async function openPdfTool(
  waitForPlatform: () => Promise<unknown> = async () => undefined,
) {
  const page = await openToolPage(TOOL_PATH);
  const imports: ReturnType<typeof importUrlToLibrary>[] = [];
  const logic = new PdfToolLandingLogic({
    initialInputs: {
      window: page.window,
      loadWebPlatform: async (): Promise<ToolWebPlatform> => {
        await waitForPlatform();
        return page.loadWebPlatform();
      },
      importPdfUrl: (params) => {
        const run = importUrlToLibrary({ ...params, forcePdf: true });
        imports.push(run);
        return run;
      },
    },
  });
  await logic.initialize();
  logic.setUrl(PDF_URL);
  return { page, logic, imports };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PdfToolLandingLogic", () => {
  it("stores the PDF of a link and opens the reader", async () => {
    const pdf = await readPdf();
    const { page, logic } = await openPdfTool();
    page.answerPdfRequest(() => new Response(new Uint8Array(pdf)));

    logic.submitUrl();
    await expect
      .poll(() => logic.state.importState, { timeout: 10000 })
      .toBe("success");

    const library = await page.library();
    expect(library).toEqual([
      { id: expect.any(String), type: "pdf", url: PDF_URL },
    ]);
    const stored = await page.storedFiles();
    const file = stored.find(({ mimeType }) => mimeType === "application/pdf");
    expect(file && pdf.equals(Buffer.from(file.bytes, "base64"))).toBe(true);
    expect(page.window.location.pathname).toBe(`/read/${library[0].id}`);
  }, 30000);

  it("shows and reports why the import failed and stores nothing", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const { page, logic } = await openPdfTool();
    page.answerPdfRequest(
      () => new Response(null, { status: 404, statusText: "Not Found" }),
    );

    logic.submitUrl();
    await expect
      .poll(() => logic.state.importState, { timeout: 10000 })
      .toBe("error");

    expect(logic.state.importError).toBe("Failed to fetch PDF (404 Not Found)");
    expect(page.capturedErrors).toMatchObject([
      {
        type: "captureError",
        options: { context: "Failed to import a PDF in the PDF tool" },
      },
    ]);
    expect(await page.library()).toEqual([]);
    expect(page.window.location.pathname).toBe(TOOL_PATH);
  }, 30000);

  it("finishes a started import after the page closes, without opening the reader", async () => {
    const pdf = await readPdf();
    const platform = Promise.withResolvers<void>();
    const { page, logic, imports } = await openPdfTool(() => platform.promise);
    page.answerPdfRequest(() => new Response(new Uint8Array(pdf)));

    logic.submitUrl();
    await logic.cleanup();
    platform.resolve();
    await expect.poll(() => imports.length, { timeout: 10000 }).toBe(1);
    const { libraryEntryId } = await imports[0];
    await new Promise((done) => setTimeout(done));

    expect(await page.library()).toEqual([
      { id: libraryEntryId, type: "pdf", url: PDF_URL },
    ]);
    expect(page.window.location.pathname).toBe(TOOL_PATH);
  }, 30000);
});
