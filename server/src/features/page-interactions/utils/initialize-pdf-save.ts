import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { PageInteractionsRuntimeWorkflow } from "../../core/handlers/types";
import { getPdfMetadataPublishedAt } from "./get-pdf-metadata-published-at";
import type {
  FunctionHandlerDeps,
  PdfContentEntity,
} from "./save-content-entity-shared";
import { PDF_INDEXING_STARTED_STATUS } from "./save-content-entity-shared";
import type { SaveContentInputInternal } from "../logic/types";

export type InitializedPdfSave = Awaited<
  ReturnType<
    PageInteractionsRuntimeWorkflow["preparation"]["initializePdfContentForSave"]
  >
>;

export function initializePdfSave(params: {
  pdfData: Partial<PdfContentEntity>;
  payload: SaveContentInputInternal;
  deps: Pick<FunctionHandlerDeps, "pageInteractionsRuntimeWorkflow">;
  authUserId: string;
  processingRequestId?: string;
}): Effect.Effect<InitializedPdfSave, unknown> {
  const { pdfData, payload, deps, authUserId, processingRequestId } = params;
  const { preparation, saveBilling } = deps.pageInteractionsRuntimeWorkflow;
  const pdfPublishedAt = getPdfMetadataPublishedAt(pdfData);
  const pdfEntityData: Partial<PdfContentEntity> & { status: string } = {
    ...pdfData,
    type: "pdf",
    ...(pdfPublishedAt ? { published_at: pdfPublishedAt } : {}),
    source_urls:
      pdfData.source_urls ??
      (typeof pdfData.url === "string" && pdfData.url.trim().length > 0
        ? [pdfData.url.trim()]
        : []),
    status: PDF_INDEXING_STARTED_STATUS,
  };
  return Effect.gen(function* () {
    const pageLimit =
      payload.skipUserLibrary || payload.skipBilling || authUserId.length === 0
        ? {}
        : {
            maxBillablePages:
              yield* saveBilling.getMaxBillablePdfPages(authUserId),
          };
    return yield* attempt(() =>
      preparation.initializePdfContentForSave({
        userId: authUserId,
        payload,
        entity: pdfEntityData,
        processingRequestId,
        ...pageLimit,
      }),
    );
  });
}
