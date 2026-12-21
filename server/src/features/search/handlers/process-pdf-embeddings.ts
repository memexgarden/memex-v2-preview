import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { backgroundWorkerServiceAuth } from "../../core/handlers/background-worker-service-auth";
import type { ProcessPdfEmbeddingsInput } from "../logic/process-pdf-embeddings-logic";

export type { ProcessPdfEmbeddingsInput };

export async function processPdfEmbeddings(
  input: ProcessPdfEmbeddingsInput,
  deps: Pick<FunctionHandlerDeps, "pdfEmbeddingsWorkflow" | "userId">,
): ReturnType<FunctionHandlerDeps["pdfEmbeddingsWorkflow"]> {
  return deps.pdfEmbeddingsWorkflow(input, { userId: deps.userId });
}

export const processPdfEmbeddingsOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};
