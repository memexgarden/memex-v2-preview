import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { ProcessPdfEmbeddingsInput } from "../logic/types";

export type { ProcessPdfEmbeddingsInput };

export async function processPdfEmbeddings(
  input: ProcessPdfEmbeddingsInput,
  deps: Pick<FunctionHandlerDeps, "pdfEmbeddingsWorkflow" | "userId">,
) {
  return runBoundaryEffect(
    deps.pdfEmbeddingsWorkflow(input, { userId: deps.userId }),
  );
}

export const processPdfEmbeddingsOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};
