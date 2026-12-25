import { expect, it, vi } from "vitest";
import type {
  PdfContentEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type {
  PdfSourceStorageReference,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { PdfRendererContext } from "../utils/pdf-renderer-types";
import { saveEmbedPdfPaintedAnnotationSelector } from "../utils/embedpdf-selector-save";
import {
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
} from "../utils/test-fixtures/embedpdf-fakes";
import { setCurrentPdfUnsavedReferenceForViewer } from "./page-document-helpers";

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7");
const UPLOAD_URL = "https://storage.example/pdf-upload";
const STORED_FILE = {
  bucket: "pdf-assets",
  temporaryUploadId: "55555555-5555-4555-8555-555555555555",
  storagePath: "pending/paper.pdf",
} satisfies PdfSourceStorageReference;

type SaveRequest = {
  data: Partial<PdfContentEntity> | TextSelectorEntity;
  sourceContentId?: string;
  pdfSourceStorage?: PdfSourceStorageReference;
  unsavedReferences?: SaveContentUnsavedReference[];
};

/**
 * The real app with a PDF from the disk that is open and not saved. Only the
 * cloud functions and the file server are doubles, so these tests check the
 * requests and the page. They do not check the stored rows.
 */
async function openLocalPdf() {
  const uploads: Uint8Array[] = [];
  // The background takes the network when it starts.
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const file = (await request.formData()).get("");
      if (request.url !== UPLOAD_URL || !(file instanceof Blob)) {
        return new Response(null, { status: 400 });
      }
      uploads.push(new Uint8Array(await file.arrayBuffer()));
      return new Response(null, { status: 200 });
    },
  );
  const app = await setupSharedReadApp();
  const { bgModules, cloud, globalLogic } = app;
  cloud.setMockResponse("prepare-pdf-source-upload", {
    ...STORED_FILE,
    signedUploadUrl: UPLOAD_URL,
  });
  const saves = holdCloudCalls<SaveRequest>(cloud, "save-content-entity");

  const web = createResolvedDocument();
  const url = "file:///papers/paper.pdf";
  const entity = { ...web.entity, url, unsaved: true };
  const resolvedDocument = {
    ...web,
    entity,
    sourceUrl: url,
    document: { ...web.document, getBytes: async () => PDF_BYTES },
  };
  globalLogic.addContentEntitiesToCache([entity]);
  globalLogic.setCurrentContentEntity(PDF_ID);
  setCurrentPdfUnsavedReferenceForViewer({
    globalLogic,
    pageInteractions: bgModules.pageInteractions,
    resolvedDocument,
  });
  return { ...app, resolvedDocument, saves, uploads };
}

it("saves a PDF from the disk with its uploaded file", async () => {
  const { globalLogic, saves, uploads } = await openLocalPdf();
  const saving = globalLogic.saveCurrentPage();

  const { input, reply } = await saves.next();
  const savedId: string = crypto.randomUUID();
  const saved = { ...input.data, id: savedId };
  reply.resolve({ entity: saved, entities: [saved], isNew: true });
  await saving;

  expect(uploads).toEqual([PDF_BYTES]);
  expect(input.pdfSourceStorage).toEqual({
    ...STORED_FILE,
    sourceFileName: "paper.pdf",
  });
  expect(globalLogic.state.currentContentEntity).toBe(savedId);
}, 30_000);

it("links the first highlight of a PDF from the disk to the PDF", async () => {
  const { bgModules, globalLogic, resolvedDocument, saves } =
    await openLocalPdf();
  const saving = saveEmbedPdfPaintedAnnotationSelector({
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

  const { input, reply } = await saves.next();
  reply.resolve({ entity: input.data, entities: [input.data], isNew: true });
  await saving;

  // The server replaces this ID everywhere with the ID of the stored PDF.
  expect(
    input.unsavedReferences?.map((reference) => reference.clientReferenceId),
  ).toEqual([PDF_ID]);
  expect(input.data).toMatchObject({ target_id: PDF_ID });
  expect(input.sourceContentId).toBe(PDF_ID);
}, 30_000);

it.each(["page", "highlight"] as const)(
  "does not upload a PDF from the disk to the account of another tab (%s)",
  async (kind) => {
    const { globalLogic, resolvedDocument, uploads, ...app } =
      await openLocalPdf();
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

    expect(uploads).toEqual([]);
    expect(app.saves.calls).toEqual([]);
  },
  30_000,
);
