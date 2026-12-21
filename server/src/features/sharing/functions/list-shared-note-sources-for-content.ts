import type {
    ListSharedNoteSourcesForContentInput,
    ListSharedNoteSourcesForContentOutput,
} from '@app/common/features/sharing/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'
import { SharingLogic } from '../logic/sharing-logic'

export const listSharedNoteSourcesForContentOptions: FunctionHandlerOptions = {
    demoAccess: 'read',
    requiresAuth: true,
}

export async function listSharedNoteSourcesForContent(
    input: ListSharedNoteSourcesForContentInput,
    deps: FunctionHandlerDeps,
): Promise<ListSharedNoteSourcesForContentOutput> {
    return new SharingLogic(deps).listSharedNoteSourcesForContent(input)
}
