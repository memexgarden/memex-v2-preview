import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { GetContentReferencesLogic } from '../logic/get-content-references-logic'

export { GetContentReferencesLogic }

export async function getReferencesForContentId(
    input: Parameters<GetContentReferencesLogic['getReferences']>[0]['input'],
    deps: FunctionHandlerDeps,
): ReturnType<GetContentReferencesLogic['getReferences']> {
    return deps.pageInteractionsRuntimeWorkflow.getReferencesForContentId({
        input,
        userId: deps.userId,
    })
}

export async function getReferencedContentForContentId(
    input: Parameters<
        GetContentReferencesLogic['getReferencedContent']
    >[0]['input'],
    deps: FunctionHandlerDeps,
): ReturnType<GetContentReferencesLogic['getReferencedContent']> {
    return deps.pageInteractionsRuntimeWorkflow.getReferencedContentForContentId(
        { input, userId: deps.userId },
    )
}

export const getContentReferencesOptions: FunctionHandlerOptions = {
    demoAccess: 'read',
    anonymousAccessAllowed: true,
}
