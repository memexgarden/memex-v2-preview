import { createObjectStorageAccess } from "../../../server/src/features/core/live/object-storage.ts";
import { setupDatabaseDeps } from "../../../server/src/features/core/live/setup-deps.ts";
import { SafeOutboundRequestService } from "../../../server/src/features/core/services/safe-outbound-request-service.ts";
import { createTestBackendServices } from "../../../server/src/features/core/tests/test-services.ts";
import { runBoundaryEffect } from "../../../server/src/features/core/utils/boundary-effect.ts";
import { PdfIngestionLogic } from "../../../server/src/features/pdf-ingestion/logic/pdf-ingestion-logic.ts";
import { PdfNativeDocumentService } from "../../../server/src/features/pdf-ingestion/services/pdf-native-document-service.ts";
import { PdfIngestionStorage } from "../../../server/src/features/pdf-ingestion/storage/pdf-ingestion-storage.ts";
import { TestPdfIngestionStorage } from "../../../server/src/features/pdf-ingestion/storage/test-pdf-ingestion-storage.ts";
import type { PdfIngestionInitializeInput } from "../../../server/src/features/pdf-ingestion/types.ts";
import {
  createLogRecorder,
  createTestPdfIngestionDeps,
} from "../../../server/src/features/pdf-ingestion/utils/test-pdf-ingestion-deps.ts";

/**
 * The start of the PDF worker, which stores the PDF and its job. The work on
 * the pages needs a model, so it does not run.
 */
export function initializePdfSource(payload: PdfIngestionInitializeInput) {
  const logger = createLogRecorder();
  const { db } = setupDatabaseDeps({ services: createTestBackendServices() });
  const { deps } = createTestPdfIngestionDeps({
    storage: new TestPdfIngestionStorage(),
    logger,
    nativeDocuments: new PdfNativeDocumentService({ logger }),
  });
  const { objectStorage } = createObjectStorageAccess({ logger, fetch });
  const logic = new PdfIngestionLogic({
    ...deps,
    storage: { pdfIngestion: new PdfIngestionStorage({ db, objectStorage }) },
    services: {
      ...deps.services,
      safeOutboundRequests: new SafeOutboundRequestService((input, init) =>
        fetch(input, init),
      ),
    },
  });
  return runBoundaryEffect(
    logic.initializePdfSource({ payload, startIngestion: () => {} }),
  );
}
