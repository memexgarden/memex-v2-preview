import type {
    SaveContentInput,
    SaveContentOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { OpenRouterServiceInterface } from '~/features/open-router/types'

export type PdfOpenRouterChat = Pick<OpenRouterServiceInterface, 'chat'>
export type PdfSaveContentEntity = (
    payload: SaveContentInput,
    deps: FunctionHandlerDeps,
) => Promise<SaveContentOutput>
export type PdfIndexContentDispatch = (input: {
    contentEntityId: string
}) => Promise<void>
export type PdfAutoTagContentDispatch = (input: {
    contentEntityId: string
    userId: string
    processingRequestId?: string
}) => Promise<void>
