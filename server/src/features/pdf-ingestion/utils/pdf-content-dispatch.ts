import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";

type PdfContentDispatchDeps = Pick<
  PdfIngestionOperationContext,
  "logger" | "pdfIngestion"
>;

export async function triggerIndexContentBestEffort(
  deps: PdfContentDispatchDeps,
  {
    contentEntityId,
  }: {
    contentEntityId: string;
  },
) {
  await deps.pdfIngestion.dispatchIndexContent(contentEntityId);
}

export async function triggerAutoTagContentBestEffort(
  deps: PdfContentDispatchDeps,
  {
    contentEntityId,
    userId,
    processingRequestId,
  }: {
    contentEntityId: string;
    userId?: string | undefined;
    processingRequestId?: string | undefined;
  },
) {
  const normalizedUserId = userId?.trim();
  if (!normalizedUserId) {
    deps.logger.warn(
      "[pdf-ingestion-runner] Skipping auto-tag-content dispatch because user ID is missing",
      { contentEntityId },
    );
    return;
  }
  await deps.pdfIngestion.dispatchAutoTagContent({
    contentEntityId,
    userId: normalizedUserId,
    processingRequestId,
  });
}
