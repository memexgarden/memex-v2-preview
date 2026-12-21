import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { GetPdfSearchSnippetsLogic } from '../logic/get-pdf-search-snippets-logic'

export { GetPdfSearchSnippetsLogic }

export async function getPdfSearchSnippets(
    input: Parameters<GetPdfSearchSnippetsLogic['execute']>[0]['input'],
    deps: FunctionHandlerDeps,
): ReturnType<GetPdfSearchSnippetsLogic['execute']> {
    return deps.pageInteractionsRuntimeWorkflow.getPdfSearchSnippets({
        input,
        userId: deps.userId,
    })
}

export const getPdfSearchSnippetsOptions: FunctionHandlerOptions = {
    demoAccess: 'read',
    requiresAuth: true,
}
