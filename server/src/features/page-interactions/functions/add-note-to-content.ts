import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { PageInteractionsLogic } from '../logic/page-interactions-logic'

export { PageInteractionsLogic }

export async function addNoteToContent(
    input: Parameters<PageInteractionsLogic['addNoteToContent']>[0],
    deps: FunctionHandlerDeps,
): ReturnType<PageInteractionsLogic['addNoteToContent']> {
    return new PageInteractionsLogic(deps).addNoteToContent(input)
}

export const addNoteToContentOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
