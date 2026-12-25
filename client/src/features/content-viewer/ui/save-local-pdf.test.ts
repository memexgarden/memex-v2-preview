import { expect, it } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { newPdf } from "@/features/global-ui-state/ui/test-fixtures/test-pdf";
import type { PdfRendererContext } from "../utils/pdf-renderer-types";
import { saveEmbedPdfPaintedAnnotationSelector } from "../utils/embedpdf-selector-save";
import {
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
} from "../utils/test-fixtures/embedpdf-fakes";
import { setCurrentPdfUnsavedReferenceForViewer } from "./page-document-helpers";

runOnTestServer();

/** The real app with its server and a PDF from the disk that is open and not saved. */
async function openLocalPdf() {
  const app = await setupSharedReadApp();
  const { bgModules, globalLogic } = app;
  const { calls, saved, storedFiles } = watchCloudCalls(app);
  const bytes = await newPdf();

  const web = createResolvedDocument();
  const url = "file:///papers/paper.pdf";
  const entity = { ...web.entity, url, unsaved: true };
  const resolvedDocument = {
    ...web,
    entity,
    sourceUrl: url,
    document: { ...web.document, getBytes: async () => bytes },
  };
  globalLogic.addContentEntitiesToCache([entity]);
  globalLogic.setCurrentContentEntity(PDF_ID);
  setCurrentPdfUnsavedReferenceForViewer({
    globalLogic,
    pageInteractions: bgModules.pageInteractions,
    resolvedDocument,
  });
  return {
    ...app,
    resolvedDocument,
    requests: calls,
    /** The library of the reader, as the database has it. */
    library: () => saved(app.first.user.id),
    libraryOfOtherAccount: () => saved(app.second.user.id),
    /** The server has the bytes of the PDF from the disk for this content. */
    hasPdfFile: async (contentId: string) =>
      (await storedFiles(contentId)).some(({ bytes: stored }) =>
        Buffer.from(stored, "base64").equals(bytes),
      ),
  };
}

it("saves a PDF from the disk with its uploaded file", async () => {
  const { globalLogic, hasPdfFile, library } = await openLocalPdf();

  await globalLogic.saveCurrentPage();

  const [pdf, ...others] = await library();
  expect(others).toEqual([]);
  expect(pdf.type).toBe("pdf");
  expect(await hasPdfFile(pdf.id)).toBe(true);
  expect(globalLogic.state.currentContentEntity).toBe(pdf.id);
}, 30_000);

it("links the first highlight of a PDF from the disk to the PDF", async () => {
  const { bgModules, globalLogic, hasPdfFile, library, resolvedDocument } =
    await openLocalPdf();

  await saveEmbedPdfPaintedAnnotationSelector({
    annotation: highlightAnnotation({ id: crypto.randomUUID() }),
    render: null,
    documentId: DOCUMENT_ID,
    context: {
      bgModules,
      events: globalLogic.events,
      globalLogic,
    } as unknown as PdfRendererContext,
    resolvedDocument,
  });

  const stored = await library();
  expect(stored.map(({ type }) => type)).toEqual(["pdf", "selector"]);
  const [pdf, selector] = stored;
  expect(await hasPdfFile(pdf.id)).toBe(true);
  expect(selector.metadata).toMatchObject({ target_id: pdf.id });
}, 30_000);

it.each(["page", "highlight"] as const)(
  "does not upload a PDF from the disk to the account of another tab (%s)",
  async (kind) => {
    const { globalLogic, resolvedDocument, ...app } = await openLocalPdf();
    // The viewer does not know the new account yet.
    await app.switchTo(app.second);

    const saving =
      kind === "page"
        ? globalLogic.saveCurrentPage()
        : saveEmbedPdfPaintedAnnotationSelector({
            annotation: highlightAnnotation({ id: crypto.randomUUID() }),
            render: null,
            documentId: DOCUMENT_ID,
            context: {
              bgModules: app.bgModules,
              events: globalLogic.events,
              globalLogic,
            } as unknown as PdfRendererContext,
            resolvedDocument,
          });
    // The page save shows its failure itself, and the highlight save rejects.
    await Promise.allSettled([saving]);

    expect(app.requests).not.toContain("prepare-pdf-source-upload");
    expect(app.requests).not.toContain("save-content-entity");
    expect(await app.libraryOfOtherAccount()).toEqual([]);
  },
  30_000,
);
