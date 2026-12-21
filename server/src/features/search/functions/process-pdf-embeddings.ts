import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'
import type { ProcessPdfEmbeddingsInput } from '../logic/process-pdf-embeddings-logic'

export type { ProcessPdfEmbeddingsInput }

export async function processPdfEmbeddings(
    input: ProcessPdfEmbeddingsInput,
    deps: Pick<FunctionHandlerDeps, 'pdfEmbeddingsWorkflow' | 'userId'>,
): ReturnType<FunctionHandlerDeps['pdfEmbeddingsWorkflow']> {
    return deps.pdfEmbeddingsWorkflow(input, { userId: deps.userId })
}

export const processPdfEmbeddingsOptions: FunctionHandlerOptions = {
    requiresAuth: false,
    serviceAuth: backgroundWorkerServiceAuth,
}
