import {
  createFunctionHandler,
  type WrapperDeps,
  type WrapperOptions,
} from "../_shared/wrapper.ts";
import { backgroundWorkerServiceAuth } from "~/features/core/handlers/background-worker-service-auth.ts";
import {
  PdfEmbeddingSweepLogic,
  type SweepPdfEmbeddingJobsInput,
  type SweepPdfEmbeddingJobsOutput,
} from "./pdf-embedding-sweep-logic.ts";
import { PdfEmbeddingDispatchService } from "./pdf-embedding-dispatch-service.ts";
import { PdfEmbeddingJobStorage } from "./pdf-embedding-job-storage.ts";

const options: WrapperOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};

async function sweepPdfEmbeddingJobs(
  input: SweepPdfEmbeddingJobsInput,
  deps: WrapperDeps,
): Promise<SweepPdfEmbeddingJobsOutput> {
  const storage = new PdfEmbeddingJobStorage(deps.db);
  const dispatchService = new PdfEmbeddingDispatchService(
    fetch.bind(globalThis),
    deps.getApiUrl(),
    process.env.MEMEX_FUNCTIONS_URL,
  );
  const logic = new PdfEmbeddingSweepLogic(
    storage,
    dispatchService,
    console.error.bind(console),
  );

  return logic.execute(input, {
    workerToken:
      deps.request.headers.get(backgroundWorkerServiceAuth.headerName) ??
      undefined,
  });
}

const handler = createFunctionHandler(options, sweepPdfEmbeddingJobs);

export default handler;
